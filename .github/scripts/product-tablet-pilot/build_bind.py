"""Private pilot contract for the shared immutable GitHub build archive."""
from hashlib import sha256
from admit_draft import REPO, REPO_ID
from helper import _SHA, _require

def _positive(v):
    return type(v) is int and v>0

def _digest(v):
    return type(v) is str and _SHA.fullmatch(v) is not None

def _scope(a):
    return a['run'],a['attempt'],a['source'],a['checkout'],a['admission']

def bind_build(admission,upload,record):
    _require(admission.get('repo')==REPO and type(upload) is dict and
             set(upload)=={'id','digest'} and _positive(upload['id']) and _digest(upload['digest']) and
             type(record) is dict, 'invalid trusted build upload')
    n,d=upload['id'],upload['digest']
    origin=record.get('workflow_run')
    _require(_positive(record.get('id')) and record['id']==n and
             record.get('name')=='dungeon-veil-product-build-'+admission['checkout'] and
             record.get('digest')=='sha256:'+d and record.get('expired') is False and
             _positive(record.get('size_in_bytes')) and record['size_in_bytes']<=512*1024**2 and
             record.get('archive_download_url')==f'https://api.github.com/repos/{REPO}/actions/artifacts/{n}/zip' and
             type(origin) is dict and
             all(type(origin.get(k)) is int and origin[k]==v for k,v in
                 (('id',admission['run']),('repository_id',REPO_ID),('head_repository_id',REPO_ID))) and
             origin.get('head_sha')==admission['source'],
             'build artifact does not match exact hosted run and checkout')
    return dict(scope=_scope(admission),receipt=dict(id=n,digest=d,size=record['size_in_bytes']))

def measure_build(expected,stream):
    """Call on each actual held archive before unpacking it; never on metadata alone."""
    r=expected['receipt']; remaining=r['size']; h=sha256()
    while remaining:
        chunk=stream.read(min(remaining,1024**2))
        _require(type(chunk) is bytes and 0<len(chunk)<=remaining,'truncated build archive')
        remaining-=len(chunk)
        h.update(chunk)
    _require(stream.read(1)==b'' and h.hexdigest()==r['digest'],'wrong build bytes or trailing data')
    return dict(r)

def verify_pair_build(admission,expected,measured):
    _require(expected.get('scope')==_scope(admission) and
             type(measured) is dict and set(measured)=={'A','B'},
             'stale build binding or missing cohort')
    r=expected['receipt']
    _require(all(type(m) is dict and m==r and _positive(m['id']) and _positive(m['size'])
                 for m in measured.values()), 'cohorts did not verify the same immutable build')
    return dict(admission,build=r['digest'])
