"""Optional raw Product source staging only. No FGR admission or required gate changes."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib, json, os, re, subprocess, sys, tempfile, time, shutil
REPO='ys2mm422yb-max/DungeonVeil'
PROJECT='android-tablet-chromium'
JOB='automatic-product-journeys (android-tablet-chromium, chromium)'
NANO=10**9
JOB_SECONDS=65*60
START_GUARD=120
PACKAGING_RESERVE=20*60
CAPTURE_SECONDS=15
KILL_GRACE=2
API_SECONDS=3
UPLOAD_RESERVE=180
MAX_DRIFT=2*NANO

def need(v,m):
    if not v:raise ValueError(m)
def boot_id():return Path('/proc/sys/kernel/random/boot_id').read_text().strip()
def sha(b):return hashlib.sha256(b).hexdigest()
def raw(p,cap=4096):
    p=Path(p);need(p.is_file() and not p.is_symlink() and p.resolve()==p.absolute() and 0<p.stat().st_size<=cap,'invalid raw-source marker')
    with p.open('rb') as f:b=f.read(cap+1)
    need(0<len(b)<=cap,'marker cap');return b
def parse(b):
    def pairs(xs):
        a={}
        for k,v in xs:need(k not in a,'duplicate marker key');a[k]=v
        return a
    return json.loads(b,object_pairs_hook=pairs,parse_constant=lambda x:(_ for _ in ()).throw(ValueError('nonfinite marker')))
def identity(env):
    need(env.get('GITHUB_ACTIONS')=='true' and env.get('GITHUB_REPOSITORY')==REPO and env.get('GITHUB_EVENT_NAME')=='pull_request' and env.get('GITHUB_JOB')=='automatic-product-journeys' and env.get('BROWSER_PROJECT')==PROJECT and env.get('GITHUB_RUN_ATTEMPT')=='1','not an ordinary exact Product source lane')
    run=env.get('GITHUB_RUN_ID','');checkout=env.get('GITHUB_SHA','')
    need(bool(re.fullmatch(r'[1-9][0-9]*',run)) and bool(re.fullmatch(r'[0-9a-f]{40}',checkout)),'missing exact run/checkout')
    return {'runId':run,'attempt':'1','checkout':checkout}

def validate_clock(clock,ident,mono,wall,boot):
    need(set(clock)=={'schema','runnerStartNs','wallNs','bootId',*ident} and type(clock['schema']) is int and clock['schema']==1 and all(clock[k]==v for k,v in ident.items()) and clock['bootId']==boot,'stale clock')
    need(type(clock['runnerStartNs']) is int and type(clock['wallNs']) is int and 0<clock['runnerStartNs']<=mono and 0<clock['wallNs']<=wall,'clock drift')
    need(abs((wall-clock['wallNs'])-(mono-clock['runnerStartNs']))<=MAX_DRIFT,'wall/monotonic drift')
    return clock['runnerStartNs']+(JOB_SECONDS-START_GUARD)*NANO

def started_ns(s):
    need(type(s) is str and bool(re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ',s)),'invalid job started_at')
    d=datetime.strptime(s,'%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    return int(d.timestamp())*NANO

def exact_job(data,ident,pr_head):
    need(type(data.get('total_count')) is int and isinstance(data.get('jobs'),list) and len(data['jobs'])==data['total_count']<=100,'partial job listing')
    matches=[j for j in data['jobs'] if j.get('name')==JOB]
    need(len(matches)==1,'ambiguous actual producer job')
    job=matches[0]
    need(type(job.get('id')) is int and job['id']>0 and job.get('run_id')==int(ident['runId']) and job.get('run_attempt')==1 and job.get('head_sha')==pr_head and job.get('status')=='in_progress' and job.get('conclusion') is None,'wrong actual producer job')
    started_ns(job.get('started_at'))
    return {'jobId':job['id'],'startedAt':job['started_at']}

def deadline(clock,job,preliminary):
    delta=clock['wallNs']-started_ns(job['startedAt'])
    need(0<=delta<=15*60*NANO,'unverified setup duration')
    return min(preliminary,clock['runnerStartNs']+(JOB_SECONDS-START_GUARD)*NANO-delta)

def enough(d,now,seconds):
    need(type(d) is int and d-now>=seconds*NANO,'optional raw source too late; no change to required Product coverage')

def event_head(env):
    e=parse(raw(env['GITHUB_EVENT_PATH'],1024*1024));p=e['pull_request']
    need(e['repository']['full_name']==REPO and p['base']['repo']['full_name']==REPO and p['head']['repo']['full_name']==REPO and p['base']['ref']=='fix/mobile-telegraphs-room-21-50-balance' and bool(re.fullmatch(r'[a-f0-9]{40}',p['head']['sha'])),'noncanonical PR event')
    return p['head']['sha']

def context(env,clock_path):
    ident=identity(env);mono=time.monotonic_ns();wall=time.time_ns();boot=boot_id()
    b=raw(clock_path);clock=parse(b)
    preliminary=validate_clock(clock,ident,mono,wall,boot)
    return ident,b,clock,preliminary,mono

def calibration(env,clock_path,calibration_path,create):
    ident,b,clock,preliminary,mono=context(env,clock_path)
    if create:
        enough(preliminary,mono,PACKAGING_RESERVE+CAPTURE_SECONDS+KILL_GRACE+API_SECONDS)
        # One bounded authenticated read. Actual job time, not first-step wall only.
        q=subprocess.run(['gh','api','--method','GET',f'repos/{REPO}/actions/runs/{ident["runId"]}/jobs','-f','filter=latest','-f','per_page=100'],check=True,capture_output=True,timeout=API_SECONDS)
        need(0<len(q.stdout)<=2*1024*1024,'job lookup cap')
        job=exact_job(parse(q.stdout),ident,event_head(env))
        ident,b,clock,preliminary,mono=context(env,clock_path)
        d=deadline(clock,job,preliminary)
        enough(d,mono,PACKAGING_RESERVE+CAPTURE_SECONDS+KILL_GRACE)
        c={'schema':1,'clockSha256':sha(b),'job':job,'deadlineNs':d}
        with Path(calibration_path).open('x') as f:json.dump(c,f,sort_keys=True,separators=(',',':'))
    else:
        c=parse(raw(calibration_path))
        need(set(c)=={'schema','clockSha256','job','deadlineNs'} and c['schema']==1 and c['clockSha256']==sha(b) and type(c['job']['jobId']) is int and c['job']['jobId']>0,'wrong raw-source calibration')
        d=deadline(clock,c['job'],preliminary)
        need(c['deadlineNs']==d,'reset/tampered deadline')
    return d

def valid_root(s):
    p=Path(s);parent=Path(tempfile.gettempdir()).resolve()
    need(p.is_absolute() and p.parent==parent and p.name.startswith('product-raw-death-source-') and p.is_dir() and not p.is_symlink() and p.resolve()==p,'invalid staged source root')
    return p

def stage(env,clock_path,calibration_path):
    d=calibration(env,clock_path,calibration_path,True)
    result_root=None
    fd,output=tempfile.mkstemp(prefix='product-raw-source-output-',dir=env['RUNNER_TEMP'])
    os.close(fd)
    try:
        # Adapter writes only to a private per-step output file. Nothing becomes
        # eligible for upload until child success and the remaining reserve hold.
        q=subprocess.run(['timeout','--signal=TERM','--kill-after='+str(KILL_GRACE)+'s',str(CAPTURE_SECONDS)+'s','node','.github/scripts/product-fgr-raw-death-source.mjs'],env={**env,'GITHUB_OUTPUT':output})
        content=Path(output).read_text()
        if re.fullmatch(r'source_root=[^\n\r]+\n',content):
            result_root=valid_root(content.split('=',1)[1].strip())
        need(q.returncode==0 and result_root is not None,'optional source capture failed')
        enough(d,time.monotonic_ns(),PACKAGING_RESERVE)
        with Path(env['GITHUB_OUTPUT']).open('a') as f:f.write('source_root='+str(result_root)+'\n')
    except BaseException:
        if result_root is not None:shutil.rmtree(result_root)
        raise
    finally:
        Path(output).unlink(missing_ok=True)

def upload(env,clock_path,calibration_path):
    d=calibration(env,clock_path,calibration_path,False)
    enough(d,time.monotonic_ns(),UPLOAD_RESERVE)
    root=valid_root(env.get('RAW_PRODUCT_SOURCE_ROOT',''))
    a=parse(raw(root/'source-authority.json',1024*1024))
    ident=identity(env)
    need(a.get('kind')=='product-raw-death-source-not-admission' and a.get('run')==int(ident['runId']) and a.get('attempt')==1 and a.get('checkout')==ident['checkout'] and a.get('project')==PROJECT,'wrong staged producer')
    need(all((root/f).is_file() and not (root/f).is_symlink() for f in ['source-event.json','source-execution.nul','source-exit.nul']),'source proof missing')
    return True

def main():
    try:
        mode,clock_path,calibration_path=sys.argv[1:]
        if mode=='stage':stage(os.environ,clock_path,calibration_path)
        elif mode=='upload':upload(os.environ,clock_path,calibration_path)
        else:raise ValueError('unknown raw source budget operation')
    except Exception as e:
        print('Optional raw Product source unavailable; required Product gates unchanged: '+type(e).__name__,file=sys.stderr)
        sys.exit(1)
if __name__=='__main__':main()
