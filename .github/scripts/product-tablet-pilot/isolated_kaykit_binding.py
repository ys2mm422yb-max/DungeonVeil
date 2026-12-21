"""Local three-cohort expected GitHub metadata binding; archive ingestion is separate."""
from admit_draft import REPO, REPO_ID, WORKFLOW_ID, WORKFLOW_PATH
from build_bind import bind_build
from helper import _SHA, _authority, _require, MAX_RAW_BYTES

GROUPS={'A','B','C'}

def attest_three(auth,run,build_upload,build_metadata,build_receipts,uploads,records):
    _authority(auth)
    _require(auth['repo']==REPO and auth['number']==527 and auth['attempt']==1 and
             type(run) is dict and type(run.get('id')) is int and run['id']==auth['run'] and
             type(run.get('run_attempt')) is int and run['run_attempt']==1 and
             run.get('workflow_id')==WORKFLOW_ID and run.get('path')==WORKFLOW_PATH and
             run.get('head_sha')==auth['source'] and run.get('event')=='pull_request' and
             all(type(run.get(k)) is dict and type(run[k].get('id')) is int and
                 run[k]['id']==REPO_ID for k in ('repository','head_repository')),
             'wrong dedicated Draft workflow run or attempt')
    _require(all(type(m) is dict and set(m)==GROUPS for m in (uploads,records,build_receipts)),
             'three current cohort outputs required')
    build=bind_build(auth,build_upload,build_metadata)['receipt']
    _require(build['digest']==auth['build'],'build differs from joined authority')
    seen={build['id']};found={}
    prefix=f'https://api.github.com/repos/{REPO}/actions/artifacts/'
    for g in 'ABC':
        receipt=build_receipts[g]
        _require(type(receipt) is dict and receipt==dict(group=g,artifact_id=build['id'],
                 artifact_sha256=build['digest'],run=auth['run'],attempt=auth['attempt'],
                 checkout=auth['checkout'],admission=auth['admission']) and
                 all(type(receipt[k]) is int for k in ('artifact_id','run','attempt')),
                 'cohort did not confirm the admitted current build')
        u,m=uploads[g],records[g]
        _require(type(u) is dict and set(u)=={'id','digest'} and type(u.get('id')) is int and
                 u['id']>0 and u['id'] not in seen and type(u['digest']) is str and
                 _SHA.fullmatch(u['digest']),'bad or duplicate upload output')
        n,d=u['id'],u['digest'];seen.add(n)
        _require(type(m) is dict and type(m.get('id')) is int and m['id']==n and
                 m.get('name')=='product-tablet-raw-v2-'+auth['admission']+'-'+g and
                 m.get('archive_download_url')==f'{prefix}{n}/zip' and m.get('expired') is False and
                 m.get('digest')=='sha256:'+d and
                 type(m.get('size_in_bytes')) is int and 0<m['size_in_bytes']<=MAX_RAW_BYTES+4*1024**2,
                 'bad independently fetched archive metadata')
        origin=m.get('workflow_run')
        _require(type(origin) is dict and origin.get('head_sha')==auth['source'] and
                 all(type(origin.get(k)) is int and origin[k]==v for k,v in
                 (('id',auth['run']),('repository_id',REPO_ID),('head_repository_id',REPO_ID))),
                 'stale archive producer')
        found[g]=(m['size_in_bytes'],d)
    _require(sum(length for length,_ in found.values())<=MAX_RAW_BYTES+4*1024**2,
             'combined original transfer exceeds unchanged cap')
    return found
