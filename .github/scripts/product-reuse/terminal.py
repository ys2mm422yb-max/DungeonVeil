"""Final same required matrix job: explicit stock success or authenticated current reuse."""
import os,sys
from pathlib import Path
from datetime import datetime,timezone
from product_proof import *
from assurance import current_artifact,read_file
from adapter import rest,ROOT,plans,pages
from consumer import repo,time,safe_id,paginate,one
from producer import BROWSERS
def terminal(env,read=rest):
    stock=env['STOCK_OUTCOME']
    if stock=='success':
        # All existing stock gates remain required independently; no reuse claim.
        return 'original-browser-success'
    require(stock=='skipped' and env['COMMIT_OUTCOME']=='success' and env['REUSE']=='accepted','no authentic current coverage')
    for k in ('ASSURANCE_ARTIFACT_SHA256','ASSURANCE_RECEIPT_SHA256'):require(digest(env[k]),'missing authentic current assurance outputs')
    event=strict_json(read_file(env['GITHUB_EVENT_PATH'],2*MIB));p=event['pull_request']
    require(p['draft'] is False and env['GITHUB_EVENT_NAME']=='pull_request' and env['GITHUB_JOB']=='automatic-product-journeys' and env['GITHUB_RUN_ATTEMPT']=='1' and env['GITHUB_REPOSITORY']==REPO,'terminal current Ready identity')
    raw=read_file(Path(env['RUNNER_TEMP'])/('product-ready-'+env['BROWSER_PROJECT'])/'assurance.json')
    equal(sha(raw),env['ASSURANCE_RECEIPT_SHA256'],'terminal local receipt bytes drift');r=strict_json(raw)
    rid=int(env['GITHUB_RUN_ID']);aid=int(env['ASSURANCE_ARTIFACT_ID']);project=env['BROWSER_PROJECT']
    equal((r['kind'],r['currentRun'],r['project'],r['head'],r['base'],r['checkout'],r['workflowId'],r['currentBrowserExecuted']),('fresh-product-ready-lane-assurance',rid,project,p['head']['sha'],p['base']['sha'],env['GITHUB_SHA'],WORKFLOW_ID,False),'terminal assurance identity')
    run=read(ROOT+'/actions/runs/'+str(rid))
    require(run['id']==rid and run['workflow_id']==WORKFLOW_ID and run['run_attempt']==1 and run['head_sha']==r['head'] and run['status']=='in_progress' and run['conclusion'] is None,'terminal active current run differs')
    live=read(ROOT+'/pulls/'+str(p['number']));require(live['state']=='open' and live['draft'] is False and live['head']['sha']==r['head'] and live['base']['sha']==r['base'] and live['merge_commit_sha']==r['checkout'] and plans(live['body'])['adaptivePlanSha256']==r['adaptivePlanSha256'] and plans(live['body'])['acceptedPlanDigest']==r['planDigest'],'terminal PR changed')
    jobs=paginate(pages(read,ROOT+'/actions/runs/'+str(rid)+'/attempts/1/jobs','jobs'),'jobs')
    j=one(jobs,'name','automatic-product-journeys ('+project+', '+BROWSERS[project]+')')
    require(j['id']==r['currentJob'] and j['run_id']==rid and j['head_sha']==r['head'] and j['run_attempt']==1 and j['status']=='in_progress' and j['conclusion'] is None,'terminal original named job identity')
    for name in ('Verify actual current Product assurance upload readback',):
        step=one(j['steps'],'name',name);require(step['status']=='completed' and step['conclusion']=='success','terminal commit step not successful')
    step=one(j['steps'],'name','Run portrait-mobile product journeys')
    require(step['status']=='completed' and step['conclusion']=='skipped','terminal stock browser not genuinely replaced')
    a=read(ROOT+'/actions/artifacts/'+str(aid))
    current_artifact(a,artifact_id=aid,artifact_digest=env['ASSURANCE_ARTIFACT_SHA256'],name='product-ready-reused-'+r['head']+'-attempt-1-'+project,now=datetime.now(timezone.utc),run_id=rid,head=r['head'],branch=p['head']['ref'])
    return 'authenticated-current-reuse'
if __name__=='__main__':
    try:print(terminal(os.environ))
    except Exception:print('Required Product terminal coverage unavailable',file=sys.stderr);sys.exit(1)
