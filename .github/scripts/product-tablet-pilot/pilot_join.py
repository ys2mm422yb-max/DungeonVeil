"""Publish a verified paired Product result into the existing collector input."""
import json
import os
from pathlib import Path

from assemble import assemble
from build_bind import bind_build
from helper import _path, _require, MAX_RAW_BYTES
from report_join import _index


def join_to_results(private_root,destination,admission,build_upload,build_metadata,
                    build_receipts,repo_id,run,upload,metadata,sources,catalog,
                    files_a,producer_root,required,allowed,attachment_roles):
    # Only current, successful needs.<cohort>.outputs may feed these maps.
    # Neither the reports nor their uploader-supplied receipts authenticate a job.
    _require('build' not in admission,'unexpected pre-bound build')
    build=bind_build(admission,build_upload,build_metadata)['receipt']
    _require(type(build_receipts) is dict and set(build_receipts)=={'A','B','C'}
             and all(build_receipts[g]==dict(group=g,artifact_id=build['id'],
                     artifact_sha256=build['digest'],run=admission['run'],attempt=admission['attempt'],
                     checkout=admission['checkout'],admission=admission['admission']) for g in 'ABC'),
             'current hosted cohort job does not bind to the admitted build')
    destination=Path(destination)
    _require(destination.is_absolute() and destination.parent.is_dir()
             and not destination.parent.is_symlink() and not os.path.lexists(destination),
             'canonical collector requires a fresh results directory')
    auth=dict(admission,build=build['digest'])
    fd=os.open(private_root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        with assemble(fd,private_root,auth,repo_id,run,upload,metadata,sources,catalog,
                      files_a,producer_root,required,allowed,attachment_roles=attachment_roles,
                      transfer_cap=MAX_RAW_BYTES+4*1024**2,unwrap_cap=MAX_RAW_BYTES+2*1024**2,
                      evidence_cap=MAX_RAW_BYTES,build_upload=build_upload,
                      build_metadata=build_metadata,build_receipts=build_receipts) as (media,report):
            prefix=str(media)+'/'
            for _,test in _index(report)[0]:
                for attachment in test['results'][0]['attachments']:
                    if 'path' in attachment:
                        original=attachment['path']
                        _require(original.startswith(prefix),'verified attachment outside joined media directory')
                        relative=_path(original[len(prefix):])
                        _require((media/relative).is_file(),'verified attachment disappeared')
                        attachment['path']=str(destination/relative)
            with (media/'full-game-results.json').open('x') as out:
                json.dump(report,out,separators=(',',':'),ensure_ascii=False)
            _require(not os.path.lexists(destination),'canonical result destination changed')
            media.rename(destination)
    finally:
        os.close(fd)
    return dict(case_count=report['stats']['expected'],build_sha256=build['digest'])


def main():
    import argparse
    import subprocess
    from assemble import _parse
    from admit_draft import REPO_ID
    from pilot_entry import admit_plan
    from raw_policy import policy

    parser=argparse.ArgumentParser()
    parser.add_argument('--plan',type=Path,required=True)
    parser.add_argument('--resolved-specs',type=Path,required=True)
    parser.add_argument('--playwright-catalog',type=Path,required=True)
    parser.add_argument('--trusted-downloads',type=Path,required=True)
    parser.add_argument('--raw-reference',type=Path,required=True)
    parser.add_argument('--destination',type=Path,required=True)
    a=parser.parse_args()
    root=a.trusted_downloads
    def read(base,name):
        return _parse((base/name).read_bytes())
    run=read(root,'run.json')
    sha,tree,*parents=subprocess.check_output(
        ['git','show','-s','--format=%H %T %P','HEAD'],text=True).split()
    catalog=read(a.playwright_catalog.parent,a.playwright_catalog.name)
    rebuilt=admit_plan(event=read(Path(os.environ['GITHUB_EVENT_PATH']).parent,Path(os.environ['GITHUB_EVENT_PATH']).name),
                       run=run,checkout=dict(sha=sha,tree=tree,parents=parents),
                       selection=a.resolved_specs.read_text().split(),catalog=catalog,
                       event_name=os.environ['GITHUB_EVENT_NAME'],checkout_sha=os.environ['GITHUB_SHA'],
                       run_id=int(os.environ['GITHUB_RUN_ID']),attempt=int(os.environ['GITHUB_RUN_ATTEMPT']))
    _require(rebuilt==read(a.plan.parent,a.plan.name),'independent join plan/catalog differs from producer plan')
    req,roles,allow=policy(read(a.raw_reference.parent,a.raw_reference.name))
    artifacts=read(root,'uploads.json')
    _require(set(artifacts)=={'A','B','C','build'} and all(
             type(x) is dict and set(x)=={'id','digest'} and type(x['id']) is int
             and type(x['digest']) is str for x in artifacts.values()),'malformed trusted job upload outputs')
    for record in artifacts.values(): record['digest']=record['digest'].removeprefix('sha256:')
    files_a={f.removeprefix('tests/') for f in rebuilt['plan']['A']['specs']}
    result=join_to_results(
        root,a.destination,rebuilt['authority'],artifacts['build'],read(root,'build.json'),
        {g:read(root,f'build-{g}.json') for g in 'ABC'},REPO_ID,run,
        {g:artifacts[g] for g in 'ABC'},{g:read(root,f'meta-{g}.json') for g in 'ABC'},
        {g:(lambda group=g:(root/f'{group}.zip').open('rb')) for g in 'ABC'},
        catalog,files_a,str(a.destination)+'/',req,allow,roles)
    print(json.dumps(result,separators=(',',':')))


if __name__=='__main__':
    main()
