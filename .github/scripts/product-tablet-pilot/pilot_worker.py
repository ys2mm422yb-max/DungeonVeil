"""One cohort stages the exact shared build in its own job workspace."""
import argparse
import json
import os
from pathlib import Path
import subprocess

from build_bind import bind_build
from build_extract import stage_build_worker
from helper import _require


def stage_for_job(authority, runtime, group, upload, metadata, source, private_root, destination):
    _require(authority.get('project')=='android-tablet-chromium' and authority.get('attempt')==1
             and runtime.get('GITHUB_EVENT_NAME')=='pull_request'
             and runtime.get('GITHUB_REPOSITORY')==authority.get('repo')
             and runtime.get('GITHUB_RUN_ID')==str(authority.get('run'))
             and runtime.get('GITHUB_RUN_ATTEMPT')=='1'
             and runtime.get('GITHUB_SHA')==authority.get('checkout'),
             'runner does not match the admitted tablet test build')
    expected=bind_build(authority,upload,metadata)
    return stage_build_worker(private_root,destination,authority,expected,group,source)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--plan',type=Path,required=True)
    parser.add_argument('--cohort',choices=['A','B','C'],required=True)
    parser.add_argument('--build-id',type=int,required=True)
    parser.add_argument('--build-digest',required=True)
    parser.add_argument('--build-metadata',type=Path,required=True)
    parser.add_argument('--build-zip',type=Path,required=True)
    parser.add_argument('--private-root',type=Path,required=True)
    parser.add_argument('--destination',type=Path,required=True)
    args=parser.parse_args()
    sha,tree,*parents=subprocess.check_output(
        ['git','show','-s','--format=%H %T %P','HEAD'],text=True).split()
    authority=json.loads(args.plan.read_bytes())['authority']
    _require((sha,tree,parents)==(authority.get('checkout'),authority.get('tree'),authority.get('parents')),
             'job did not check out the admitted merge tree and parents')
    receipt=stage_for_job(authority,os.environ,args.cohort,
        dict(id=args.build_id,digest=args.build_digest.removeprefix('sha256:')),
        json.loads(args.build_metadata.read_bytes()),lambda:args.build_zip.open('rb'),
        args.private_root,args.destination)
    print(json.dumps(receipt,separators=(',',':')))


if __name__=='__main__':
    main()
