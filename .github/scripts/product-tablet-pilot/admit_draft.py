"""Local preflight contract for the dedicated same-repo Draft pilot.

Inputs must come from the trusted Actions event, authenticated run API, checked-out
Git metadata, and the trusted planner. No archive or report may supply them.
This check alone does not authenticate the immutable build artifact.
"""
from hashlib import sha256
import json
import re
from helper import _require

REPO='ys2mm422yb-max/DungeonVeil'
REPO_ID=1290214151
BASE='fix/mobile-telegraphs-room-21-50-balance'
HEAD='fix/ci-product-tablet-pilot-1'
WORKFLOW_ID=317531758
WORKFLOW_PATH='.github/workflows/product-autopilot-qa.yml'

def _oid(v):
    return type(v) is str and re.fullmatch(r'[0-9a-f]{40}',v) is not None

def _repo(obj):
    return (type(obj) is dict and type(obj.get('id')) is int and
            obj['id']==REPO_ID and obj.get('full_name')==REPO)

def admit(event,run,checkout,opt_in,*,event_name,expected_checkout,runtime_run,runtime_attempt):
    _require(all(type(v) is dict for v in (event,run,checkout,opt_in)),
             'invalid authority inputs')
    pr=event.get('pull_request')
    _require(event_name=='pull_request' and event.get('action') in ('opened','synchronize','reopened') and
             _repo(event.get('repository')) and type(pr) is dict and
             pr.get('state')=='open' and pr.get('draft') is True and
             type(event.get('number')) is int and event['number']>0 and
             type(pr.get('number')) is int and pr['number']==event['number'],
             'not an open same-repository Draft pull request event')
    base=pr.get('base'); head=pr.get('head')
    _require(all(type(endpoint) is dict and _repo(endpoint.get('repo')) and
                 endpoint.get('ref')==ref and _oid(endpoint.get('sha'))
                 for endpoint,ref in ((base,BASE),(head,HEAD))),
             'wrong source/target repository, ref or commit')
    b=base['sha']; s=head['sha']; n=event['number']
    _require(b!=s and set(opt_in)=={'base','source','number','selection'} and
             type(opt_in['number']) is int and opt_in['number']==n and
             opt_in['base']==b and opt_in['source']==s and opt_in['selection']=='FULL_PRODUCT_AUTOPILOT',
             'planner did not pin the exact full Product Draft selection')
    # Initial pilot only admits the first attempt. Artifact REST provenance
    # supplies a run ID, not an attempt, so do not accept re-run artifacts.
    _require(type(runtime_run) is int and runtime_run>0 and
             type(runtime_attempt) is int and runtime_attempt==1 and
             run.get('workflow_id')==WORKFLOW_ID and run.get('path')==WORKFLOW_PATH and
             run.get('id')==runtime_run and run.get('run_attempt')==runtime_attempt and
             run.get('event')==event_name and run.get('head_sha')==s and
             all(_repo(run.get(k)) for k in ('repository','head_repository')) and
             all(type(run.get(k)) is int and run[k]>0 for k in ('id','run_attempt')),
             'wrong authenticated run identity')
    _require(_oid(expected_checkout) and checkout.get('sha')==expected_checkout and
             checkout.get('parents')==[b,s] and _oid(checkout.get('tree')),
             'wrong synthetic checkout or ordered parents')
    a=dict(repo=REPO,number=n,event=event_name,run=run['id'],attempt=run['run_attempt'],
           source=s,base=b,checkout=expected_checkout,parents=[b,s],tree=checkout['tree'],
           project='android-tablet-chromium')
    a['admission']=sha256(json.dumps(a,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    return a
