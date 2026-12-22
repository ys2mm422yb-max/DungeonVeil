"""Pure local Ready decision + original-byte verifier. Never calls GitHub or changes gates.
All API/current checkout/plan/lineage inputs must be gathered independently by a trusted
adapter, never taken from PR body/producer claims. No transport adapter or admission wiring.
"""
from datetime import datetime,timezone
from contextlib import contextmanager
from product_proof import *
from producer import REGISTRY, BROWSERS, TARGET, WORKFLOW, stage_names, negative_descriptor

OWNER=300157794
REPO_ID=1290214151
ISSUE='https://api.github.com/repos/'+REPO+'/issues/481'
REVIEW_MARK='<!-- dungeon-veil-product-reuse-acceptance:v1 -->'
LINEAGE_MARK='<!-- dungeon-veil-product-reuse-lineage:v1 -->'
CAPS={'descriptor':(4*MIB,16*MIB),'report':(4*MIB,16*MIB),'composition':(4*MIB,4*MIB),'original':(110*MIB,100*MIB),'negative':(110*MIB,100*MIB),'partition':(32*MIB,80*MIB),'build':(180*MIB,512*MIB)}
def safe_id(x):return exact_int(x) and x>0
def time(s):
    require(type(s) is str,'missing timestamp')
    t=datetime.fromisoformat(s.replace('Z','+00:00'))
    require(t.tzinfo is not None,'missing timezone')
    return t
def repo(x):return x.get('id')==REPO_ID and x.get('full_name')==REPO
def paginate(pages,key):
    require(type(pages) is list and pages,'missing raw pages')
    count=pages[0]['total_count'];require(exact_int(count) and 0<=count<1000,'bad total_count')
    out=[]
    for p in pages:
        require(p['total_count']==count and type(p[key]) is list and len(p[key])<=100,'bad page envelope')
        out.extend(p[key])
    require(len(out)==count and all(safe_id(x['id']) for x in out) and len({x['id'] for x in out})==count,'incomplete/duplicate pages')
    return out
def one(items,key,value):
    q=[x for x in items if x.get(key)==value];require(len(q)==1,'missing or ambiguous '+key);return q[0]
def raw_run(r,ident,current=False):
    require(r['workflow_id']==WORKFLOW_ID and r['path']==WORKFLOW and r['event']=='pull_request' and r['run_attempt']==1 and repo(r['repository']) and repo(r['head_repository']) and r['head_sha']==ident['head'] and r['head_branch']==ident['branch'],'run source identity')
    require(len(r['pull_requests'])==1,'ambiguous run PR');p=r['pull_requests'][0]
    require(p['number']==ident['pr'] and p['head']['ref']==ident['branch'] and p['head']['repo']['id']==REPO_ID and p['base']['ref']==TARGET and p['base']['repo']['id']==REPO_ID,'run PR association')
    if current:require(p['head']['sha']==ident['head'] and p['base']['sha']==ident['base'],'current PR drift')
def run_core(r,current=False):
    keys=['id','workflow_id','path','event','run_attempt','head_sha','head_branch','created_at']
    if not current:keys+=['status','conclusion','updated_at']
    return {k:r[k] for k in keys}
def source_context(x):
    # Independent current checkout and historical source checkout/plan adapters.
    cur=x['current'];src=x['source'];now=time(x['now'])
    common=['repo','target','workflowId','pr','head','base','checkout','tree','parents','workflowBlob','selectorBlob','risk','adaptivePlanSha256']
    equal({k:cur[k] for k in common},{k:src[k] for k in common},'source/current exact provenance')
    require(cur['repo']==REPO and cur['target']==TARGET and cur['workflowId']==WORKFLOW_ID and safe_id(cur['pr']) and safe_id(cur['run']) and safe_id(src['run']) and cur['run']>src['run'] and src['draft'] is True and cur['draft'] is False and exact_int(cur['attempt'],1) and exact_int(src['attempt'],1),'source/current Draft/Ready identity')
    require(all(gitsha(cur[k]) for k in ('head','base','checkout','tree','workflowBlob','selectorBlob')) and cur['parents']==[cur['base'],cur['head']] and cur['risk'] in ('low','medium','high') and digest(cur['adaptivePlanSha256']),'synthetic source or risk')
    require(type(cur['branch']) is str and cur['branch'] and src['branch']==cur['branch'],'branch identity')
    require(x['currentPlanAccepted'] is True and x['sourcePlanAccepted'] is True and x['policyChange'] is False and x['externalDependencyChanged'] is False and x['mode']=='full' and digest(x['currentAcceptedPlanDigest']) and x['currentAcceptedPlanDigest']==x['sourceAcceptedPlanDigest'],'independent plan acceptance absent')
    p=x['currentPullRequest'];require(p['number']==cur['pr'] and p['state']=='open' and p['draft'] is False and p['merge_commit_sha']==cur['checkout'] and p['head']['sha']==cur['head'] and p['head']['ref']==cur['branch'] and p['base']['sha']==cur['base'] and p['base']['ref']==TARGET and repo(p['head']['repo']) and repo(p['base']['repo']),'current PR no longer exact Ready')
    s=x['sourceRun'];c=x['currentRun'];raw_run(s,src);raw_run(c,cur,True)
    require(s['id']==src['run'] and c['id']==cur['run'] and s['status']=='completed' and s['conclusion']=='success' and c['status'] in ('queued','in_progress') and c['conclusion'] is None,'source not success/current not pending')
    require(time(s['created_at'])<=time(s['updated_at'])<=time(c['created_at'])<=now,'run time ordering')
    for git in (x['sourceCommit'],x['currentCommit']):
        require(git['sha']==cur['checkout'] and git['tree']['sha']==cur['tree'] and [p['sha'] for p in git['parents']]==cur['parents'],'raw synthetic commit mismatch')
    require(x['historyQuery']=={'workflowId':WORKFLOW_ID,'branch':cur['branch'],'allEvents':True},'history not complete')
    runs=paginate(x['historyPages'],'workflow_runs')
    for r in runs:
        require(r['workflow_id']==WORKFLOW_ID and r['path']==WORKFLOW and repo(r['repository']) and repo(r['head_repository']) and r['head_branch']==cur['branch'],'foreign history')
        if r['id']==c['id']:
            raw_run(r,cur,True);equal(run_core(r,True),run_core(c,True),'current history drift');require(r['status'] in ('queued','in_progress') and r['conclusion'] is None,'current history changed')
        else:require(r['status']=='completed' and r['conclusion']=='success' and r['run_attempt']==1 and r['id']<c['id'] and time(r['updated_at'])<=time(c['created_at']),'binding failure/cancel/unknown/new history')
    one(runs,'id',c['id']);prior=one(runs,'id',s['id']);raw_run(prior,src);equal(run_core(prior),run_core(s),'source history drift')
    jobs=paginate(x['jobPages'],'jobs')
    wanted=['product-contracts']+['automatic-product-journeys ('+p+', '+BROWSERS[p]+')' for p in sorted(PROFILES)]
    require(set(j['name'] for j in jobs)==set(wanted) and len(jobs)==len(wanted),'incomplete/unknown source jobs')
    for j in jobs:
        require(j['run_id']==s['id'] and j['run_attempt']==1 and j['head_sha']==cur['head'] and j['status']=='completed' and j['conclusion']=='success' and time(s['created_at'])<=time(j['started_at'])<=time(j['completed_at'])<=time(s['updated_at']),'source job not exact terminal success')
        require(type(j['steps']) is list and len(j['steps'])>0,'source job steps missing')
    return cur,src,s,c,jobs,paginate(x['artifactPages'],'artifacts')
def successful_steps(job,names):
    for n in names:
        y=one(job['steps'],'name',n);require(y['status']=='completed' and y['conclusion']=='success','source required step not successful')
def claims_meta(a,src,s,now,kind,project):
    require(type(a['id']) is int and a['id']>0 and type(a['size_in_bytes']) is int and 0<a['size_in_bytes']<=CAPS[kind][0] and a['expired'] is False,'artifact cap/id/expiry')
    require(time(s['created_at'])<=time(a['created_at'])<=time(s['updated_at']) and time(a['expires_at'])>now,'artifact time/expiry')
    w=a['workflow_run'];require(w['head_branch']==src['branch'],'artifact branch identity')
    if kind in ('build','descriptor'):
        require(w['id']==src['run'] and w['repository_id']==w['head_repository_id']==REPO_ID and w['head_sha']==src['head'],'artifact foreign source')
        d=a['digest'];require(type(d) is str and d.startswith('sha256:') and digest(d[7:]),'artifact digest')
        return {'id':a['id'],'sha256':d[7:],'bytes':a['size_in_bytes'],'name':a['name'],'run':src['run'],'head':src['head']}
    return metadata_receipt(a,run=src['run'],head=src['head'],project=project,kind=kind)
class CapturedArchive(Archive):
    def __init__(self,*args,**kwargs):super().__init__(*args,**kwargs);self.hashes={}
    def read(self,p,*,capture=0):
        b=super().read(p,capture=capture);self.hashes[p]={k:b[k] for k in ('bytes','sha256')};return b
@contextmanager
def archive(open_artifact,meta,kind):
    # Contract: adapter authenticates artifact id/URL and limits download before materialization.
    # This layer additionally verifies exact compressed size/digest and all expanded members.
    cap,expanded=CAPS[kind]
    with open_artifact(meta['id'],min(cap,meta['bytes'])) as f:
        a=CapturedArchive(f,meta['sha256'],max_bytes=expanded,archive_limit=min(cap,meta['bytes']),max_entries=8192 if kind=='build' else 2048)
        try:
            require(a.compressed_bytes==meta['bytes'],'artifact size mismatch')
            yield a
            require(a.closed and not a.poisoned and a.seen==a.entries.keys(),'archive member verification incomplete')
        finally:
            if not a.closed:a.close()
def record(meta):return {'id':meta['id'],'name':meta['name'],'digest':'sha256:'+meta['sha256']}
def owner_record(comments,marker,identity,want,source_done,ready_created):
    matches=[]
    for c in comments:
        if c.get('issue_url')!=ISSUE or c.get('user',{}).get('id')!=OWNER or c.get('user',{}).get('type')!='User' or c.get('author_association')!='OWNER':continue
        body=c.get('body')
        if not isinstance(body,str) or not body.startswith(marker+'\n'):continue
        r=strict_json(body[len(marker)+1:])
        if not all(r.get(k)==v for k,v in identity.items()):continue
        require(safe_id(c['id']) and c['created_at']==c['updated_at'] and source_done<time(c['created_at'])<ready_created,'review edited or outside source-before-Ready')
        equal({k:v for k,v in r.items() if k!='reviewNoteDigest'},want,'review not exact accepted source/artifacts')
        require(digest(r.get('reviewNoteDigest')),'independent review evidence digest missing')
        matches.append(c['id'])
    require(len(matches)==1,'missing/duplicate owner review');return matches[0]
def build_verified(open_artifact,meta,curbuild,curindex):
    with archive(open_artifact,meta,'build') as a:
        require('index.html' in a.entries,'source build index missing')
        entries=[];index=None
        for path in sorted(a.entries):
            q=a.read(path);entries.append({'path':path,'size':q['bytes'],'sha256':q['sha256']})
            if path=='index.html':index=q['sha256']
        a.finish()
    # Exact shared fingerprint-tree.mjs algorithm: ordered array, insertion-ordered keys, compact JSON.
    actual=sha(json.dumps(entries,separators=(',',':'),ensure_ascii=False).encode())
    equal((actual,index),(curbuild,curindex),'downloaded source build not current exact bytes')
    return actual
def expected_source(src):
    return {k:src[k] for k in ('repo','target','workflowId','run','attempt','pr','draft','head','base','checkout','tree','parents','workflowBlob','selectorBlob','risk','adaptivePlanSha256')}
def lane(open_artifact,meta,src,cur,proposal,current,job,project,required_paths,*,source_only=False):
    source=expected_source(src);a=proposal['inputs'];receipt=proposal['receipt']
    equal(set(proposal),{'schema','kind','receipt','inputs','servedIndexSha256','buildArtifact','reportBytes','manifestBytes','budgetBytes','partitionOriginalFiles','negativeOriginalFiles','negativeControl','buildCheckpoints'}|({'sourceEventSha256','servingProofs'} if source_only else set()),'descriptor shape')
    require(exact_int(proposal['schema'],PRODUCT_RECEIPT_SCHEMA) and proposal['kind']=='product-draft-producer-descriptor','descriptor type')
    equal(a['source'],source,'descriptor source not independent source')
    catalog=current['catalog'];expected=set(cases(catalog,project,catalog=True));check_tablet_topology(project,expected);cfg=object_digest(config_shape(catalog['config']))
    equal((current['currentRun'],current['checkout'],current['project']),(cur['run'],cur['checkout'],project),'current lane capture not fresh exact')
    equal(current['orderedSpecs'],REGISTRY,'current registry not full')
    changed=current['changedFiles'];require(type(changed) is list and changed and changed==sorted(set(changed)),'current changed paths absent')
    for f in changed:
        safe_path(f);require(not f.startswith(('.github/','docs/','supabase/migrations/')) and f not in ('package.json','pnpm-lock.yaml','pnpm-workspace.yaml'),'policy/shared critical changes')
    equal(current['changedFilesDigest'],object_digest(changed),'independent current changed path digest')
    equal(current['selectorDigest'],object_digest({'blob':cur['selectorBlob'],'orderedSpecs':REGISTRY,'changedFiles':changed}),'independent current exact selector digest')
    runner=a['runner'] if source_only else current['runner'];require(runner.get('browser')==BROWSERS[project] and runner.get('playwright')=='1.55.0' and re.fullmatch(r'v22\.\d+\.\d+',runner.get('node','')) and re.fullmatch(r'10\.\d+\.\d+',runner.get('pnpm','')) and runner.get('imageOS') and runner.get('imageVersion') and digest(runner.get('browserExecutableDigest')) and digest(runner.get('runtimeInputsDigest')),'independent current runner incomplete')
    require(set(runner.get('productTools',{}))=={'ffmpeg','ffprobe','python3'},'current media tools absent')
    for v in runner['productTools'].values():
        require(type(v.get('version')) is str and v['version'] and type(v['file']['bytes']) is int and v['file']['bytes']>0 and digest(v['file']['sha256']),'current media tool identity absent')
    equal(a['orderedSpecs'],REGISTRY,'source selected registry differs')
    require(set(k[1] for k in expected)<=set(x[6:] for x in REGISTRY),'unexpected scope in current independent catalog')
    equal(a['project'],project,'source project differs')
    equal(a['configDigest'],cfg,'current normalized config differs');equal(a['caseDigest'],object_digest(sorted(expected)),'current independent catalog differs')
    for k in ('changedFilesDigest','selectorDigest','testsDigest','lockfileDigest','buildDigest','indexSha256'):
        require(digest(current[k]),'current independent digest missing');equal(a[k],current[k],'current fingerprint mismatch '+k)
    if not source_only:equal(a['runner'],current['runner'],'current runner differs')
    equal(proposal['servedIndexSha256'],current['indexSha256'],'source served index differs')
    if not source_only:
        equal(current['servedIndexSha256'],current['indexSha256'],'current served bytes differ')
        require(current['immutableServingVerified'] is True and digest(current['immutableServingEvidenceDigest']),'current/source immutable served root assurance missing')
    else:require(digest(current.get('independentlyVerifiedSourceServingDigest')),'independently verified actual source seal proof missing') # adapter must establish for both
    checkpoints=proposal['buildCheckpoints'];equal(set(checkpoints),set(stage_names(project)),'missing stage checkpoint')
    for k,v in checkpoints.items():equal(v,{'stage':k,'source':source,'project':project,'buildDigest':current['buildDigest'],'indexSha256':current['indexSha256']},'stage fingerprint differs')
    equal(proposal['buildArtifact'],meta['build'],'build artifact mismatch')
    sid='https://github.com/'+REPO
    identity={'checkout':src['checkout'],'base':src['base'],'prUrl':sid+'/pull/'+str(src['pr']),'runUrl':sid+'/actions/runs/'+str(src['run'])}
    with archive(open_artifact,meta['report'],'report') as ar:
        equal(set(ar.entries),{'full-game-results.json'},'report artifact members')
        r=ar.read('full-game-results.json',capture=16*MIB);ar.finish();equal(ar.hashes['full-game-results.json'],proposal['reportBytes'],'report original local hash mismatch')
    report=strict_json(r['data']);actual=verify_report(report,project,expected,cfg,identity)
    with archive(open_artifact,meta['composition'],'composition') as ar:
        m,rows=composition(ar,project);equal(ar.hashes[f'product-evidence-file-manifest-{project}.json'],proposal['manifestBytes'],'manifest original hash mismatch');equal(ar.hashes[f'product-artifact-budget-manifest-{project}.json'],proposal['budgetBytes'],'budget original hash mismatch')
    require(type(required_paths) is list and required_paths and len(set(required_paths))==len(required_paths) and all(safe_path(p) for p in required_paths),'required media selection not independent')
    require_tablet_originals(project,required_paths)
    with archive(open_artifact,meta['original'],'original') as ar:verified=verify_media(ar,project,m,rows,required_paths=required_paths)
    partition=None; negative=None
    if project=='android-tablet-chromium':
        names=['canonical.json','01-chapter.json','02-rest.json','chapter-last-run.json','complement-last-run.json']
        with archive(open_artifact,meta['partition'],'partition') as ar:
            equal(set(ar.entries),set(names),'partition exact original members')
            r=[strict_json(ar.read(n,capture=16*MIB)['data']) for n in names];ar.finish();equal(ar.hashes,proposal['partitionOriginalFiles'],'partition original hashes differ')
        partition=verify_partition(*r[:3],report,*r[3:],project,expected,cfg,identity)
    else:equal(proposal['partitionOriginalFiles'],{},'unexpected partition')
    if project in PHONES:
        cmd=negative_descriptor(project);d=object_digest(cmd)
        equal(proposal['negativeControl'],{'project':project,'exit':1,'command':cmd,'commandDigest':d,'servedIndexSha256':current['indexSha256']},'negative execution descriptor mismatch')
        with archive(open_artifact,meta['negative'],'negative') as ar:
            negative=verify_negative(ar,project,trusted_exit=1,command_digest=d,expected_command_digest=d);equal(ar.hashes,proposal['negativeOriginalFiles'],'negative original local hashes mismatch')
    else:
        equal(proposal['negativeControl'],None,'unexpected negative descriptor');equal(proposal['negativeOriginalFiles'],{},'unexpected negative hashes')
    proof={'schema':PRODUCT_RECEIPT_SCHEMA,'topology':PRODUCT_TOPOLOGY,'kind':'product-stock-success','workflowId':WORKFLOW_ID,'project':project,'head':cur['head'],'base':cur['base'],'checkout':cur['checkout'],'tree':cur['tree'],'sourceRun':src['run'],'sourceJob':job['id'],'sourceAttempt':1,'sourceDraft':True,'mode':'full','orderedSpecs':REGISTRY,'changedFilesDigest':current['changedFilesDigest'],'selectorDigest':current['selectorDigest'],'caseManifestDigest':object_digest(sorted(expected)),'configDigest':cfg,'runnerDigest':object_digest(runner),'buildDigest':current['buildDigest'],'artifacts':{k:v for k,v in meta.items() if k not in ('descriptor','build')},'proof':{'passed':len(actual),'skipped':0,'retries':0,'flaky':0,'errors':0,'negativeExit':1 if negative else None,'partitionChapter':partition['chapter'] if partition else None,'partitionRest':partition['rest'] if partition else None,'originalBytes':verified['totalBytes'],'originalMediaCount':verified['mediaCount']}}
    verify_product_lane_receipt(receipt,proof)
    return proof
def verified_lanes(x,open_artifact):
    cur,src,s,c,jobs,arts=source_context(x);now=time(x['now'])
    comments=x['issueComments'];require(type(comments) is list and exact_int(x['issueCommentCount']) and len(comments)==x['issueCommentCount'] and len({q['id'] for q in comments})==len(comments) and all(safe_id(q['id']) for q in comments),'incomplete immutable review ledger')
    source_done=time(s['updated_at']);ready_created=time(c['created_at'])
    common={'schema':1,'worker':'verifier','sourceRun':src['run'],'sourceAttempt':1,'checkout':src['checkout'],'planDigest':x['sourceAcceptedPlanDigest'],'adaptivePlanSha256':src['adaptivePlanSha256'],'workflowId':WORKFLOW_ID}
    lineage_identity={'sourceRun':src['run'],'workflowId':WORKFLOW_ID}
    lineage={**common,'kind':'independent-product-reuse-lineage','decision':'clear','pr':src['pr'],'head':src['head'],'base':src['base'],'tree':src['tree'],'externalDependencyChanged':False,'immutableSourceServingDigest':x['immutableSourceServingDigest']}
    require(digest(x['immutableSourceServingDigest']),'source immutable/transient serving proof absent')
    lineage_id=owner_record(comments,LINEAGE_MARK,lineage_identity,lineage,source_done,ready_created)
    contracts=one(jobs,'name','product-contracts')
    successful_steps(contracts,['Validate adaptive Product selection before expensive work','Build GitHub Pages output once','Prepare optional exact Product contracts producer inputs','Upload shared production output'])
    build_name='dungeon-veil-product-build-'+src['checkout'];build=claims_meta(one(arts,'name',build_name),src,s,now,'build',None)
    current=x['profiles'];require(set(current)==PROFILES,'missing current independent profile')
    values={(v['buildDigest'],v['indexSha256']) for v in current.values()};require(len(values)==1,'current profile builds differ')
    build_digest,index=next(iter(values))
    require(digest(build_digest) and digest(index),'current exact build absent')
    build_verified(open_artifact,build,build_digest,index)
    reviewed=[]; proofs={}
    all_ids={build['id']}
    for project in sorted(PROFILES):
        job=one(jobs,'name','automatic-product-journeys ('+project+', '+BROWSERS[project]+')')
        steps=['Prepare optional exact Product source lane inputs','Download shared production output','Run portrait-mobile product journeys','Prove every selected Product spec executed','Upload compact product result manifest','Generate deterministic evidence file manifest','Enforce successful product evidence budget','Prove product evidence composition manifests exist','Upload product evidence composition manifests','Upload successful portrait screenshots and review video']
        if project in PHONES:steps+=['Prove post-rearm runtime monitor fails closed','Package post-rearm runtime monitor evidence','Upload post-rearm runtime monitor evidence']
        elif project=='android-tablet-chromium':steps+=['Preserve tablet partition report originals']
        steps+=['Emit optional original Product Draft evidence descriptor','Preserve optional immutable Product Draft evidence descriptor']
        successful_steps(job,steps)
        names={'descriptor':'product-draft-reuse-lane-'+src['head']+'-attempt-1-'+project,'report':'product-autopilot-results-'+project,'composition':'product-autopilot-evidence-composition-'+project,'original':'product-autopilot-evidence-'+project}
        if project in PHONES:names['negative']='runtime-monitor-negative-probe-evidence-'+project
        elif project=='android-tablet-chromium':names['partition']='dungeon-veil-product-partition-reports-'+project
        meta={k:claims_meta(one(arts,'name',name),src,s,now,k,project) for k,name in names.items()}
        for v in meta.values():require(v['id'] not in all_ids,'cross-lane artifact ID collision');all_ids.add(v['id'])
        meta['build']=build
        with archive(open_artifact,meta['descriptor'],'descriptor') as a:
            equal(set(a.entries),{'producer-receipt.json','discovery.json'},'descriptor archive member set')
            raw=a.read('producer-receipt.json',capture=4*MIB)['data'];discovery=a.read('discovery.json',capture=12*MIB)['data'];a.finish()
        proposal=strict_json(raw);cat=strict_json(discovery)
        equal(sha(discovery),proposal['inputs']['discoverySha256'],'discovery bytes not descriptor-bound')
        check_tablet_topology(project,cases(cat,project,catalog=True));check_tablet_topology(project,cases(current[project]['catalog'],project,catalog=True));equal(set(cases(cat,project,catalog=True)),set(cases(current[project]['catalog'],project,catalog=True)),'independent current vs source original discovery')
        equal(object_digest(config_shape(cat['config'])),object_digest(config_shape(current[project]['catalog']['config'])),'source discovery vs current config')
        required=x['requiredOriginals'][project]
        review={**common,'kind':'independent-product-original-reuse-review','decision':'accepted','project':project,'sourceJob':job['id'],'producerReceiptSha256':sha(raw),'originals':[record(meta[k]) for k in sorted(meta)],'requiredOriginalsDigest':object_digest(sorted(required))}
        review_id=owner_record(comments,REVIEW_MARK,{'sourceRun':src['run'],'workflowId':WORKFLOW_ID,'project':project},review,source_done,ready_created)
        proofs[project]=lane(open_artifact,meta,src,cur,proposal,current[project],job,project,required)
        reviewed.append(review_id)
    return {'reuse':True,'kind':'local-verified-product-matrix-candidate','sourceRun':src['run'],'sourceAttempt':1,'currentRun':cur['run'],'checkout':cur['checkout'],'lineageReviewId':lineage_id,'reviewIds':reviewed,'proofs':proofs}
def decide(x,open_artifact):
    try:return verified_lanes(x,open_artifact)
    except Exception as e:
        # No partial authorization or raw source data. Actual workflow fallback must run stock.
        return {'reuse':False,'reason':'exact original Product assurance unavailable','failureType':type(e).__name__}
