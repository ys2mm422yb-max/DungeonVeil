"""Authenticated original source static serving/session proof pack and strict source validation."""
import json,re,os,tempfile
from pathlib import Path
from datetime import datetime
from product_proof import *
from verify_session import verify as verify_session
APP='artifacts/dungeon-rpg'
ARGV=['pnpm','--dir',APP,'exec','vite','preview','--config','vite.config.ts','--host','127.0.0.1','--port','4173']
ARGV_SHA=sha(json.dumps(ARGV,separators=(',',':')).encode())
MEMBERS=('ready.json','before.json','after.json','expected.json','complete.json','audit.json')
def bytes_file(p,cap=64*1024):
    p=Path(p);require(p.is_file() and not p.is_symlink() and 0<p.stat().st_size<=cap,'bounded source seal file')
    with p.open('rb') as f:b=f.read(cap+1)
    require(0<len(b)<=cap,'seal file cap');return b
def static_audit(raw):
    a=strict_json(raw);equal(set(a),{'schema','kind','version','base','outDir','appType','host','port','proxy','https','previewHooks','plugins'},'preview audit schema')
    require(exact_int(a['schema'],1) and a['kind']=='ordinary-static-vite-preview' and isinstance(a['version'],str) and re.fullmatch(r'7\.\d+\.\d+',a['version']) and a['base']=='/DungeonVeil/' and a['outDir']=='dist/public' and a['appType']=='spa' and a['host']=='127.0.0.1' and exact_int(a['port'],4173) and a['proxy'] is False and a['https'] is False and a['previewHooks']==[] and isinstance(a['plugins'],list) and a['plugins'] and all(isinstance(p,str) and p for p in a['plugins']),'not ordinary static preview')
    return sha(raw)
def interval_check(expected,step):
    def ns(t):
        d=datetime.fromisoformat(t.replace('Z','+00:00'));require(d.tzinfo is not None,'source step timestamp')
        return int(d.timestamp()*1_000_000_000)
    require(step['status']=='completed' and step['conclusion']=='success','source actual test step not successful')
    # GitHub API timestamps have second precision; interval within whole step
    # (end may include final fractional second), exact original clock order is
    # separately verified by verify_session.
    require(ns(step['started_at'])<=expected['testStartedUtcNs']<=expected['testEndedUtcNs']<ns(step['completed_at'])+1_000_000_000,'source actual test interval not inside authentic GitHub step')
def verify_seal_files(data,build,index,expected_root=None,step=None):
    equal(set(data),set(MEMBERS),'source seal exact members')
    expected=strict_json(data['expected.json'])
    require(expected['buildDigest']==build and expected['indexSha256']==index and expected['argvDigest']==ARGV_SHA and expected['url']=='http://127.0.0.1:4173/DungeonVeil/','source exact preview build/argv/URL')
    if expected_root is not None:equal(expected['buildPath'],expected_root,'source actual served build root')
    with tempfile.TemporaryDirectory() as d:
        path=Path(d)
        for n,b in data.items():(path/n).write_bytes(b)
        proof=verify_session(path,expected=expected)
    equal(strict_json(data['complete.json']),proof,'source complete seal proof mismatch')
    ready=strict_json(data['ready.json']);before=strict_json(data['before.json']);after=strict_json(data['after.json'])
    if step is not None:
        interval_check(expected,step)
        # actual challenge timestamps also fit original source step's UTC bounds
        interval_check({'testStartedUtcNs':ready['readyUtcNs'],'testEndedUtcNs':after['utcNs']},step)
    audit=static_audit(data['audit.json'])
    return {'files':{n:sha(b) for n,b in sorted(data.items())},'sessionDigest':object_digest({n:sha(b) for n,b in sorted(data.items())}),'previewAuditSha256':audit}
def source_pack(root,out,env,a):
    project=a['project'];scopes=['product']+(['negative'] if project in PHONES else [])
    result={}
    for s in scopes:
        src=out/('sealed-'+s);data={n:bytes_file(src/n) for n in MEMBERS}
        result[s]=verify_seal_files(data,a['buildDigest'],a['indexSha256'],str(root/APP/'dist/public'))
        for n,b in data.items():(out/(s+'-'+n)).write_bytes(b)
    if len(scopes)==2:equal(result['product']['previewAuditSha256'],result['negative']['previewAuditSha256'],'source preview config differs between tests')
    event=bytes_file(env['GITHUB_EVENT_PATH'],2*MIB);(out/'source-event.json').write_bytes(event)
    return sha(event),result
