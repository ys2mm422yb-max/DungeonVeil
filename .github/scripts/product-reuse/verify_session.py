"""Strict local session receipt; caller independently authenticates exact original CI artifact."""
import json,re,sys
from pathlib import Path,PurePosixPath
from seal_preview import read,sha,need,digest,MAX_BYTES,MAX_ENTRIES
def exact_keys(o,keys):
    need(type(o) is dict and set(o)==set(keys),'receipt exact schema')
def positive_int(x):return type(x) is int and x>0
def decimal(x):return type(x) is str and re.fullmatch('[1-9][0-9]*',x) is not None
def namespace(x,kind):return type(x) is str and re.fullmatch(re.escape(kind)+r':\[[1-9][0-9]*\]',x) is not None
def clean_path(value):
    need(type(value) is str and value.startswith('/') and value!='/','nonabsolute mount path')
    need(all(x not in ('','.','..') for x in value[1:].split('/')) and '\\' not in value and '\x00' not in value,'ambiguous mount path')
    return value
def names(a):
    need(type(a) is list and all(type(v) is str and v for v in a) and len(set(a))==len(a),'mount options shape')
    return set(a)
def mount_row(row,expected_path=None):
    exact_keys(row,('id','device','root','path','flags','optional','fs','super'))
    need(decimal(row['id']) and type(row['device']) is str and re.fullmatch(r'[0-9]+:[0-9]+',row['device']) is not None,'mount id/device')
    need(row['root']=='/' and row['fs']=='tmpfs','not tmpfs root')
    path=clean_path(row['path']);need(expected_path is None or path==expected_path,'unexpected build mount path')
    flags=names(row['flags']);superopts=names(row['super']);optional=names(row['optional'])
    need({'ro','nosuid','nodev','noexec'}<=flags and 'rw' not in flags and 'ro' in superopts and 'rw' not in superopts and not any(v.startswith(('shared:','master:')) for v in optional),'not private read-only mount')
    return row
def process_row(r,mnt,listener=False):
    exact_keys(r,('pid','startTicks','namespace','socketInode') if listener else ('pid','startTicks','namespace'))
    need(positive_int(r['pid']) and decimal(r['startTicks']) and r['namespace']==mnt,'invalid exact process identity')
    if listener:need(decimal(r['socketInode']),'invalid listener inode')
def verify(proof,*,expected):
    exact_keys(expected,('buildDigest','indexSha256','argvDigest','session','url','uid','gid','buildPath','testStartedMonoNs','testEndedMonoNs','testStartedUtcNs','testEndedUtcNs'))
    need(all(digest(expected[k]) for k in ('buildDigest','indexSha256','argvDigest')) and type(expected['session']) is str and re.fullmatch('[a-f0-9]{32}',expected['session']) is not None,'trusted launch contract missing')
    need(type(expected['url']) is str and re.fullmatch(r'http://127\.0\.0\.1:[0-9]{1,5}/DungeonVeil/',expected['url']) is not None and 1<=int(expected['url'].split(':')[-1].split('/')[0])<=65535,'trusted preview URL invalid')
    need(positive_int(expected['uid']) and positive_int(expected['gid']),'trusted original uid/gid missing')
    clean_path(expected['buildPath'])
    need(all(positive_int(expected[k]) for k in ('testStartedMonoNs','testEndedMonoNs','testStartedUtcNs','testEndedUtcNs')),'independent actual test interval absent')
    p=Path(proof);r=read(p/'ready.json');before=read(p/'before.json');after=read(p/'after.json')
    exact_keys(r,('schema','kind','id','buildDigest','indexSha256','bytes','files','url','mount','server','listener','argvDigest','monitor','readyMonotonicNs','readyUtcNs'))
    need(type(r['schema']) is int and r['schema']==1 and r['kind']=='private-ro-tmpfs-preview','ready schema')
    need(positive_int(r['readyMonotonicNs']) and positive_int(r['readyUtcNs']),'ready clocks missing')
    need(r['id']==expected['session'] and all(r[k]==expected[k] for k in ('buildDigest','indexSha256','argvDigest','url')),'ready differs from trusted launch contract')
    need(positive_int(r['bytes']) and r['bytes']<=MAX_BYTES and positive_int(r['files']) and r['files']<=MAX_ENTRIES,'snapshot byte/file limit')
    m=r['mount'];exact_keys(m,('namespace','userNamespace','uid','gid','buildMount','stageMount','caps'))
    need(namespace(m['namespace'],'mnt') and namespace(m['userNamespace'],'user'),'namespace identity malformed')
    need(positive_int(m['uid']) and positive_int(m['gid']) and m['uid']==expected['uid'] and m['gid']==expected['gid'],'snapshot execution identity mismatch')
    b=mount_row(m['buildMount'],expected['buildPath']);a=mount_row(m['stageMount'])
    need(b['id']!=a['id'] and b['device']==a['device'] and b['path']!=a['path'] and not a['path'].startswith(b['path']+'/') and not b['path'].startswith(a['path']+'/'),'tmpfs aliases not exact RO identity')
    exact_keys(m['caps'],('CapInh','CapPrm','CapEff','CapBnd','CapAmb','NoNewPrivs'))
    need(all(m['caps'][k]=='0000000000000000' for k in ('CapInh','CapPrm','CapEff','CapBnd','CapAmb')) and m['caps']['NoNewPrivs']=='1','privilege drop absent')
    process_row(r['server'],m['namespace']);process_row(r['listener'],m['namespace'],True);process_row(r['monitor'],m['namespace'])
    need(r['monitor']['pid'] not in (r['server']['pid'],r['listener']['pid']),'monitor/server identity collision')
    need(int(r['monitor']['startTicks'])<int(r['server']['startTicks'])<=int(r['listener']['startTicks']),'process start tick chronology')
    if r['server']['pid']==r['listener']['pid']:need(r['server']['startTicks']==r['listener']['startTicks'],'server reused PID')
    binding={'session':expected['session'],'readySha256':sha((p/'ready.json').read_bytes()),'server':r['server'],'listener':r['listener'],'mountNamespace':m['namespace'],'indexSha256':expected['indexSha256'],'monitor':r['monitor']}
    for stage,q in [('before',before),('after',after)]:
        exact_keys(q,set(binding)|{'nonce','stage','monotonicNs','utcNs'})
        need(positive_int(q['monotonicNs']) and positive_int(q['utcNs']),'challenge clocks missing')
        need(q['stage']==stage and type(q['nonce']) is str and re.fullmatch('[a-f0-9]{32}',q['nonce']) is not None and all(q[k]==v for k,v in binding.items()),'session challenge mismatch')
    need(before['nonce']!=after['nonce'],'same challenge reused')
    need(r['readyMonotonicNs']<before['monotonicNs']<expected['testStartedMonoNs']<=expected['testEndedMonoNs']<after['monotonicNs'],'actual test interval not bracketed monotonically')
    need(r['readyUtcNs']<before['utcNs']<expected['testStartedUtcNs']<=expected['testEndedUtcNs']<after['utcNs'],'actual test UTC interval not bracketed')
    return {'schema':1,'kind':'optional-sealed-preview-session','readySha256':binding['readySha256'],'beforeSha256':sha((p/'before.json').read_bytes()),'afterSha256':sha((p/'after.json').read_bytes()),'buildDigest':expected['buildDigest'],'indexSha256':expected['indexSha256'],'argvDigest':expected['argvDigest'],'session':expected['session'],'actualTestInterval':{k:expected[k] for k in ('testStartedMonoNs','testEndedMonoNs','testStartedUtcNs','testEndedUtcNs')}}
if __name__=='__main__':
    try:
        proof,build,index,argv,session,url,uid,gid,build_path,start_mono,end_mono,start_utc,end_utc=sys.argv[1:]
        contract={'buildDigest':build,'indexSha256':index,'argvDigest':argv,'session':session,'url':url,'uid':int(uid),'gid':int(gid),'buildPath':build_path,'testStartedMonoNs':int(start_mono),'testEndedMonoNs':int(end_mono),'testStartedUtcNs':int(start_utc),'testEndedUtcNs':int(end_utc)}
        print(json.dumps(verify(proof,expected=contract),sort_keys=True,separators=(',',':')))
    except Exception:sys.exit(1)
