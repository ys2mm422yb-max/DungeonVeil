"""Bind separate, trusted upload outputs to authenticated GitHub REST metadata."""
from helper import _SHA, _authority, _require

def attest_pair(auth,repo_id,run,upload,metadata):
    _authority(auth)
    _require(type(repo_id) is int and repo_id>0,'repo identity missing')
    _require(type(run) is dict and type(run.get('id')) is int and
             type(run.get('run_attempt')) is int and run['id']==auth['run'] and
             run['run_attempt']==auth['attempt'] and run.get('head_sha')==auth['source'] and
             run.get('event')==auth['event'] and
             all(type(run.get(k)) is dict and type(run[k].get('id')) is int and
                 run[k]['id']==repo_id for k in ('repository','head_repository')),
             'wrong workflow attempt or repository')
    _require(all(type(groupmap) is dict and set(groupmap)=={'A','B'}
                 for groupmap in (upload,metadata)), 'two authenticated metadata rows required')
    prefix='https://api.github.com/repos/'+auth['repo']+'/actions/artifacts/'
    trusted={}; seen=set()
    for group in ('A','B'):
        up,record=upload[group],metadata[group]
        _require(type(up) is dict and set(up)=={'id','digest'} and type(up['id']) is int and
                 up['id']>0 and up['id'] not in seen and type(up['digest']) is str and
                 _SHA.fullmatch(up['digest']), 'bad trusted upload result')
        artifact_id=up['id'];seen.add(artifact_id)
        name='product-tablet-raw-v1-'+auth['admission']+'-'+group
        _require(type(record) is dict and type(record.get('id')) is int and record['id']==artifact_id and
                 record.get('name')==name and record.get('expired') is False and
                 record.get('archive_download_url')==prefix+str(artifact_id)+'/zip' and
                 record.get('digest')=='sha256:'+up['digest'] and
                 type(record.get('size_in_bytes')) is int and record['size_in_bytes']>0,
                 'bad independently fetched artifact metadata')
        origin=record.get('workflow_run')
        _require(type(origin) is dict and all(type(origin.get(k)) is int and origin[k]==v
                 for k,v in (('id',auth['run']),('repository_id',repo_id),('head_repository_id',repo_id))) and
                 origin.get('head_sha')==auth['source'],'wrong artifact producer')
        trusted[group]=record['size_in_bytes'],up['digest']
    return trusted
