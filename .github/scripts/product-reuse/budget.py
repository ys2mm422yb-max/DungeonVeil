"""One monotonic optional Ready lane budget; ordinary 55m stock command unchanged."""
from pathlib import Path
import hashlib,json,math,os,subprocess,sys,time
JOB_SECONDS=65*60
STOCK_SECONDS=55*60
POST_STOCK_RESERVE=5*60
RUNNER_START_GUARD=60
MAX_OPTIONAL_SECONDS=180
MIN_START_SECONDS=100
UPLOAD_SECONDS=60
COMMIT_MIN_SECONDS=15
KILL_GRACE_SECONDS=5
NANO=10**9
def need(v,m):
    if not v:raise ValueError(m)
def boot_id():return Path('/proc/sys/kernel/random/boot_id').read_text().strip()
def raw(p):
    p=Path(p);need(p.is_file() and not p.is_symlink() and 0<p.stat().st_size<=4096,'invalid monotonic marker')
    with p.open('rb') as f:b=f.read(4097)
    need(0<len(b)<=4096,'marker cap');return b
def parse(b):
    def pairs(xs):
        a={}
        for k,v in xs:need(k not in a,'duplicate clock key');a[k]=v
        return a
    return json.loads(b,object_pairs_hook=pairs,parse_constant=lambda x:(_ for _ in ()).throw(ValueError('nonfinite clock')))
def stamp(p,now=None,boot=None):
    now=time.monotonic_ns() if now is None else now;boot=boot_id() if boot is None else boot
    val={'schema':1,'runnerStartNs':now,'bootId':boot}
    with Path(p).open('x') as f:json.dump(val,f,sort_keys=True,separators=(',',':'))
def start_marker(p,now,boot):
    b=raw(p);s=parse(b)
    need(set(s)=={'schema','runnerStartNs','bootId'} and type(s['schema']) is int and s['schema']==1 and type(s['runnerStartNs']) is int and 0<s['runnerStartNs']<=now and s['bootId']==boot,'stale/invalid runner clock')
    return s,hashlib.sha256(b).hexdigest()
def begin(start,p,now=None,boot=None):
    now=time.monotonic_ns() if now is None else now;boot=boot_id() if boot is None else boot
    s,h=start_marker(start,now,boot)
    latest=s['runnerStartNs']+(JOB_SECONDS-STOCK_SECONDS-POST_STOCK_RESERVE-RUNNER_START_GUARD)*NANO
    deadline=min(now+MAX_OPTIONAL_SECONDS*NANO,latest)
    need(deadline-now>=MIN_START_SECONDS*NANO,'insufficient stock reserve; no optional work')
    val={'schema':1,'bootId':boot,'startSha256':h,'runnerStartNs':s['runnerStartNs'],'beganNs':now,'deadlineNs':deadline}
    with Path(p).open('x') as f:json.dump(val,f,sort_keys=True,separators=(',',':'))
def remaining(start,p,now=None,boot=None):
    now=time.monotonic_ns() if now is None else now;boot=boot_id() if boot is None else boot
    s,h=start_marker(start,now,boot);x=parse(raw(p))
    need(set(x)=={'schema','bootId','startSha256','runnerStartNs','beganNs','deadlineNs'} and type(x['schema']) is int and x['schema']==1 and x['bootId']==boot and x['startSha256']==h and x['runnerStartNs']==s['runnerStartNs'],'stale/copied optional deadline')
    for k in ('beganNs','deadlineNs'):need(type(x[k]) is int,'invalid optional deadline')
    latest=s['runnerStartNs']+(JOB_SECONDS-STOCK_SECONDS-POST_STOCK_RESERVE-RUNNER_START_GUARD)*NANO
    need(s['runnerStartNs']<=x['beganNs']<=now and x['deadlineNs']==min(x['beganNs']+MAX_OPTIONAL_SECONDS*NANO,latest) and x['deadlineNs']-x['beganNs']>=MIN_START_SECONDS*NANO,'optional deadline reset/tampered')
    return max(0,(x['deadlineNs']-now)//NANO)
def command_budget(start,p,cap,now=None,boot=None):
    need(type(cap) is int and 0<cap<=MAX_OPTIONAL_SECONDS,'invalid per-command cap')
    r=remaining(start,p,now,boot)
    # Reserve kill grace; timeout plus kill must not consume stock reserve.
    seconds=min(cap,r-KILL_GRACE_SECONDS)
    need(seconds>=1,'optional budget exhausted')
    return seconds
def upload_allowed(start,p,now=None,boot=None):
    # upload-artifact action has a 1-minute step timeout, plus reserve for
    # dispatch/cleanup and minimum final readback; never skip stock on failure.
    need(remaining(start,p,now,boot)>=UPLOAD_SECONDS+COMMIT_MIN_SECONDS+5,'cannot fit bounded upload+readback')
    return True
def run_command(start,p,cap,argv):
    seconds=command_budget(start,p,cap)
    q=subprocess.run(['timeout','--signal=TERM','--kill-after='+str(KILL_GRACE_SECONDS)+'s',str(seconds)+'s',*argv])
    # Even successful child output cannot qualify after shared deadline.
    need(q.returncode==0 and remaining(start,p)>0,'optional command failed or exhausted shared budget')
def main():
    mode,start,p,*rest=sys.argv[1:]
    try:
        if mode=='begin':begin(start,p)
        elif mode=='upload':upload_allowed(start,p)
        elif mode=='run':
            cap=int(rest[0]);need(rest[1]=='--' and len(rest)>2,'optional command missing');run_command(start,p,cap,rest[2:])
        else:raise ValueError('unknown budget mode')
    except Exception:
        print('Optional Product reuse budget unavailable/exhausted; original stock unchanged.',file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
