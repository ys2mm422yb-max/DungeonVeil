"""Current Ready lane assurance primitive. No workflow activation; fail closed to stock.
All central manifest transport and current runner/checkout inputs independently trusted.
"""
import io,os,sys,json,subprocess,re
from pathlib import Path
from datetime import datetime,timezone
from contextlib import contextmanager
from product_proof import *
from producer import REGISTRY,BROWSERS,TARGET,WORKFLOW,build_fingerprint,hash_file,run
from consumer import OWNER,REPO_ID,ISSUE,REVIEW_MARK,LINEAGE_MARK,owner_record,record,claims_meta,paginate,one,safe_id,time,run_core,raw_run
from adapter import collect_metadata,git_inputs,plans,verify_event,freshness,rest,ROOT,SOURCE_EVENT_MARK
from verify_session import verify as verify_serving
MAX_META=4*MIB
def read_file(p,cap=MAX_META):
    p=Path(p);require(p.is_file() and not p.is_symlink() and 0<p.stat().st_size<=cap,'bounded proof file')
    with p.open('rb') as f:b=f.read(cap+1)
    require(0<len(b)<=cap,'proof file bound');return b
def atomic(p,x):
    p=Path(p);require(not p.exists(),'stale assurance path')
    with p.open('xb') as f:f.write(json.dumps(x,separators=(',',':'),sort_keys=True,ensure_ascii=False).encode())
def exact(o,keys):equal(set(o),set(keys),'exact assurance schema')
def current_source(meta,event,env,root):
    i=meta['identity'];ident,plan=verify_event(event,i['pr'],True)
    equal(ident,{k:i[k] for k in ('pr','head','base','checkout','branch')},'current triggering event identity')
    equal(plan,plans(meta['currentPullRequest']['body']),'current event vs API plan drift')
    require(plan['decision']=='accepted' and env['GITHUB_REPOSITORY']==REPO and env['GITHUB_EVENT_NAME']=='pull_request' and env['GITHUB_WORKFLOW']=='Product Autopilot QA' and env['GITHUB_RUN_ATTEMPT']=='1' and env['GITHUB_RUN_ID']==str(meta['currentRun']['id']) and env['GITHUB_SHA']==i['checkout'],'current runtime event/attempt identity')
    return {**i,'currentRun':meta['currentRun']['id'],'planDigest':plan['acceptedPlanDigest'],'adaptivePlanSha256':plan['adaptivePlanSha256'],'risk':plan['risk'],**git_inputs(root,i,lambda root,*a:run(['git',*a],root,timeout=10).decode())}
def capture_current(root,meta,event,env,out,current_job_id):
    """Actual current named matrix runner only; no browser test, no source rerun."""
    project=env['BROWSER_PROJECT'];require(project in PROFILES and env['GITHUB_JOB']=='automatic-product-journeys' and env['SELECTED_PRODUCT_SPECS'].split()==REGISTRY and safe_id(current_job_id),'current full exact Product scope')
    src=current_source(meta,event,env,root);build,index=build_fingerprint(root)
    app='artifacts/dungeon-rpg';runner=strict_json(run(['node','.github/scripts/fgr-reuse/capture-runner.mjs',app,BROWSERS[project]],root,timeout=45))
    import shutil
    tools={}
    for name in ('ffmpeg','ffprobe','python3'):
        exe=shutil.which(name);require(exe,'missing current media tool')
        tools[name]={'file':hash_file(Path(exe).resolve(),200*MIB),'version':run([name,'-version' if name!='python3' else '--version'],root,timeout=10).decode().strip()}
    runner['productTools']=tools
    discovery=out/'discovery.json';require(not discovery.exists(),'stale current discovery')
    args=['pnpm','--dir',app,'exec','playwright','test',*REGISTRY,'--config=playwright.regression.config.mjs','--project='+project,'--list','--reporter=json']
    run(args,root,env={**env,'PLAYWRIGHT_JSON_OUTPUT_FILE':str(discovery)},timeout=30)
    raw=read_file(discovery,8*MIB);cat=strict_json(raw);case=set(cases(cat,project,catalog=True));check_tablet_topology(project,case);cfg=object_digest(config_shape(cat['config']))
    return {'source':src,'captureJobId':current_job_id,'captureJobKey':env['GITHUB_JOB'],'captureRun':meta['currentRun']['id'],'project':project,'orderedSpecs':REGISTRY,'runner':runner,'buildDigest':build,'indexSha256':index,'configDigest':cfg,'caseDigest':object_digest(sorted(case)),'catalogSha256':sha(raw),'catalog':cat}
def read_bundle(raw,expected_sha,source_candidate,current,meta):
    """Current trusted contracts job output SHA must be independently authenticated.
    This function is not itself a central source-admission verifier.
    """
    require(digest(expected_sha) and sha(raw)==expected_sha,'central bundle hash mismatch')
    b=strict_json(raw);exact(b,('schema','kind','sourceRun','sourceAttempt','currentRun','pr','head','base','checkout','tree','planDigest','adaptivePlanSha256','workflowBlob','selectorBlob','sourceEventReviewId','lineageReviewId','sourceImmutableServingDigest','profiles'))
    require(exact_int(b['schema'],2) and b['kind']=='verified-product-source-matrix-candidate' and exact_int(b['sourceAttempt'],1) and safe_id(b['sourceRun']) and safe_id(b['currentRun']) and b['sourceRun']<b['currentRun'] and safe_id(b['sourceEventReviewId']) and safe_id(b['lineageReviewId']) and digest(b['sourceImmutableServingDigest']),'source-bundle trust shape')
    equal((b['sourceRun'],b['currentRun']),(meta['sourceRun']['id'],meta['currentRun']['id']),'bundle current/source run mismatch')
    for k in ('pr','head','base','checkout','tree','planDigest','adaptivePlanSha256','workflowBlob','selectorBlob'):equal(b[k],current['source'][k],'source bundle exact current '+k)
    equal(set(b['profiles']),PROFILES,'missing source lane')
    equal(set(source_candidate['proofs']),PROFILES,'central candidate matrix missing')
    for project,v in b['profiles'].items():
        exact(v,('receipt','inputs','descriptorArtifact','producerReceiptSha256','requiredOriginalsDigest','requiredOriginals','ownerReviewId','immutableSessionDigests','previewAuditSha256','buildArtifact'))
        require(safe_id(v['ownerReviewId']) and digest(v['producerReceiptSha256']) and digest(v['requiredOriginalsDigest']),'source ledger proof missing')
        paths=v['requiredOriginals'];require(type(paths) is list and paths and len(set(paths))==len(paths) and all(safe_path(n) for n in paths),'independent reviewed original paths missing')
        equal(object_digest(sorted(paths)),v['requiredOriginalsDigest'],'independent reviewed original paths digest mismatch')
        require_tablet_originals(project,paths)
        r=v['receipt'];verify_product_lane_receipt(r,r) # structural only; authenticated central source validation still required below
        equal((r['project'],r['sourceRun'],r['sourceAttempt'],r['head'],r['base'],r['checkout'],r['tree']),(project,b['sourceRun'],1,b['head'],b['base'],b['checkout'],b['tree']),'source receipt binding')
        expected_stages={'product','negative'} if project in PHONES else {'product'}
        equal(set(v['immutableSessionDigests']),expected_stages,'source sealed serving proof missing')
        require(all(digest(x) for x in v['immutableSessionDigests'].values()) and digest(v['previewAuditSha256']),'source sealed serving proof invalid')
        equal(v['descriptorArtifact']['name'],'product-draft-reuse-lane-'+b['head']+'-attempt-1-'+project,'source descriptor name')
        equal(v['buildArtifact']['name'],'dungeon-veil-product-build-'+b['checkout'],'source build name')
        # A central manifest must never claim eligibility without authenticated
        # exact independently verified source candidate, not descriptor assertions.
        expected=source_candidate['proofs'][project];equal(r,expected,'source central validated proof mismatch')
    equal(object_digest({p:v['immutableSessionDigests'] for p,v in b['profiles'].items()}),b['sourceImmutableServingDigest'],'source immutable session aggregate not ledger-bound')
    require(source_candidate['kind']=='verified-product-source-only-matrix-candidate' and source_candidate['reuse'] is True and source_candidate['sourceRun']==b['sourceRun'] and source_candidate['currentRun']==b['currentRun'] and source_candidate['sourceAttempt']==1 and source_candidate['checkout']==b['checkout'] and source_candidate['lineageReviewId']==b['lineageReviewId'],'independent source central verifier result missing')
    require(len(source_candidate['reviewIds'])==4 and len(set(source_candidate['reviewIds']))==4,'source review IDs missing/duplicated')
    equal(set(source_candidate['reviewIds']),{v['ownerReviewId'] for v in b['profiles'].values()},'source central review IDs mismatch')
    return b
def review_fresh(b,meta):
    """Revalidate all original source artifact summaries and owner records from fresh API."""
    source=meta['sourceRun'];cur=meta['currentRun'];done=time(source['updated_at']);ready=time(cur['created_at']);now=time(meta['now'])
    comments=meta['issueComments'];arts=paginate(meta['artifactPages'],'artifacts');jobs=paginate(meta['jobPages'],'jobs')
    common={'schema':1,'worker':'verifier','sourceRun':b['sourceRun'],'sourceAttempt':1,'checkout':b['checkout'],'planDigest':b['planDigest'],'adaptivePlanSha256':b['adaptivePlanSha256'],'workflowId':WORKFLOW_ID}
    lineage={**common,'kind':'independent-product-reuse-lineage','decision':'clear','pr':b['pr'],'head':b['head'],'base':b['base'],'tree':b['tree'],'externalDependencyChanged':False,'immutableSourceServingDigest':b['sourceImmutableServingDigest']}
    lid=owner_record(comments,LINEAGE_MARK,{'sourceRun':b['sourceRun'],'workflowId':WORKFLOW_ID},lineage,done,ready)
    equal(lid,b['lineageReviewId'],'source lineage review changed')
    identity={**meta['identity'],'run':source['id']}
    event=one(comments,'id',b['sourceEventReviewId']);require(event['issue_url']==ISSUE and event['user']['id']==OWNER and event['user']['type']=='User' and event['author_association']=='OWNER' and event['created_at']==event['updated_at'] and done<time(event['created_at'])<ready and event['body'].startswith(SOURCE_EVENT_MARK+'\n'),'source event owner review changed')
    ev=strict_json(event['body'][len(SOURCE_EVENT_MARK)+1:]);event_expected={'schema':1,'kind':'independent-product-source-event','worker':'verifier','decision':'accepted','workflowId':WORKFLOW_ID,'sourceRun':b['sourceRun'],'sourceAttempt':1,'pr':b['pr'],'head':b['head'],'base':b['base'],'checkout':b['checkout'],'tree':b['tree'],'adaptivePlanSha256':b['adaptivePlanSha256'],'planDigest':b['planDigest']}
    require(digest(ev.get('eventBytesSha256')) and digest(ev.get('reviewNoteDigest')),'source event proof digest absent')
    for k,val in event_expected.items():equal(ev[k],val,'source event review identity')
    descriptors=[]
    for project,v in b['profiles'].items():
        r=v['receipt'];job=one(jobs,'name','automatic-product-journeys ('+project+', '+BROWSERS[project]+')');equal(job['id'],r['sourceJob'],'source job id drift')
        expected={**r['artifacts'],'build':v['buildArtifact'],'descriptor':v['descriptorArtifact']}
        for role,claim in expected.items():
            direct=one(arts,'id',claim['id']);equal(claims_meta(direct,identity,source,now,role,project),claim,'source artifact drift')
        descriptors.append(record(v['descriptorArtifact']))
        review={**common,'kind':'independent-product-original-reuse-review','decision':'accepted','project':project,'sourceJob':job['id'],'producerReceiptSha256':v['producerReceiptSha256'],'originals':[record(expected[k]) for k in sorted(expected)],'requiredOriginals':v['requiredOriginals'],'requiredOriginalsDigest':v['requiredOriginalsDigest']}
        equal(owner_record(comments,REVIEW_MARK,{'sourceRun':b['sourceRun'],'workflowId':WORKFLOW_ID,'project':project},review,done,ready),v['ownerReviewId'],'source original review drift')
    equal(ev['descriptors'],sorted(descriptors,key=lambda a:a['name']),'source event descriptor ledger mismatch')
    require(len([c for c in comments if c.get('issue_url')==ISSUE and c.get('user',{}).get('id')==OWNER and c.get('body','').startswith(SOURCE_EVENT_MARK+'\n') and strict_json(c['body'][len(SOURCE_EVENT_MARK)+1:]).get('sourceRun')==b['sourceRun']])==1,'duplicate source event proof')
def prepare_assurance(raw_bundle,bundle_sha,source_candidate_raw,current,meta,serving_dir,serving_expected,current_job_id,central_authority,current_capture_sha):
    require(type(source_candidate_raw) is bytes and sha(source_candidate_raw)==central_authority.get('candidateSha256'),'central candidate bytes not authority-bound')
    source_candidate=strict_json(source_candidate_raw)
    b=read_bundle(raw_bundle,bundle_sha,source_candidate,current,meta);review_fresh(b,meta)
    exact(central_authority,('id','sha256','bytes','name','createdAt','expiresAt','bundleSha256','candidateSha256'))
    require(safe_id(central_authority['id']) and digest(central_authority['sha256']) and type(central_authority['bytes']) is int and 0<central_authority['bytes']<=MAX_META and digest(central_authority['candidateSha256']),'authenticated central authority missing')
    equal(central_authority['name'],'product-ready-source-proof-'+b['head']+'-attempt-1','central artifact name')
    equal(central_authority['bundleSha256'],bundle_sha,'central bundle hash authority')
    require(time(meta['currentRun']['created_at'])<=time(central_authority['createdAt'])<=time(meta['now'])<time(central_authority['expiresAt']),'central artifact timing authority')
    p=current['project'];require(p in PROFILES and current['orderedSpecs']==REGISTRY and safe_id(current_job_id) and digest(current_capture_sha),'current exact lane')
    equal((current['captureJobId'],current['captureJobKey'],current['captureRun']),(current_job_id,'automatic-product-journeys',b['currentRun']),'current capture lane/run mismatch')
    src=b['profiles'][p];r=src['receipt'];a=src['inputs']
    for k in ('changedFilesDigest','selectorDigest','testsDigest','lockfileDigest'):equal(a[k],current['source'][k],'current exact checkout '+k)
    equal((r['changedFilesDigest'],r['selectorDigest']),(current['source']['changedFilesDigest'],current['source']['selectorDigest']),'current receipt selector')
    cfg=object_digest(config_shape(current['catalog']['config']));expected=set(cases(current['catalog'],p,catalog=True));check_tablet_topology(p,expected);case_digest=object_digest(sorted(expected))
    equal((cfg,case_digest),(current['configDigest'],current['caseDigest']),'current exact list/config')
    equal((r['configDigest'],r['caseManifestDigest'],r['runnerDigest'],r['buildDigest']),(cfg,case_digest,object_digest(current['runner']),current['buildDigest']),'current fresh runner/catalog/build differs')
    equal(a['indexSha256'],current['indexSha256'],'current index differs')
    equal(a['runner'],current['runner'],'current runner full metadata differs')
    # Dedicated sealed current preflight interval: not a browser run. Source
    # actual immutable serving/test proof authenticated in central source ledger.
    serving=verify_serving(serving_dir,expected=serving_expected)
    from source_seal import static_audit
    audit=static_audit(read_file(Path(serving_dir)/'audit.json',64*1024));equal(audit,src['previewAuditSha256'],'actual current static preview audit differs')
    equal((serving['buildDigest'],serving['indexSha256']),(current['buildDigest'],current['indexSha256']),'current sealed serving bytes differ')
    return {'schema':1,'kind':'fresh-product-ready-lane-assurance','currentRun':b['currentRun'],'currentJob':current_job_id,'attempt':1,'project':p,'pr':b['pr'],'head':b['head'],'base':b['base'],'checkout':b['checkout'],'tree':b['tree'],'workflowId':WORKFLOW_ID,'planDigest':b['planDigest'],'adaptivePlanSha256':b['adaptivePlanSha256'],'sourceRun':b['sourceRun'],'sourceJob':r['sourceJob'],'sourceAttempt':1,'sourceBundleSha256':bundle_sha,'centralSourceAuthority':central_authority,'sourceReceiptSha256':src['producerReceiptSha256'],'sourceReviewId':src['ownerReviewId'],'sourceLineageReviewId':b['lineageReviewId'],'sourceEventReviewId':b['sourceEventReviewId'],'sourceImmutableServingDigest':b['sourceImmutableServingDigest'],'sourceImmutableSessionDigests':src['immutableSessionDigests'],'sourceOriginalArtifacts':r['artifacts'],'sourceDescriptorArtifact':src['descriptorArtifact'],'sourceBuildArtifact':src['buildArtifact'],'sourceProof':r['proof'],'currentRunnerDigest':object_digest(current['runner']),'currentConfigDigest':cfg,'currentCaseDigest':case_digest,'currentBuildDigest':current['buildDigest'],'currentIndexSha256':current['indexSha256'],'currentCatalogSha256':current['catalogSha256'],'currentCaptureSha256':current_capture_sha,'currentServing':serving,'currentPreviewAuditSha256':audit,'currentBrowserExecuted':False,'broker':'fresh-current-assurance-before-stock'}
def current_artifact(meta,*,artifact_id,artifact_digest,name,now,run_id,head,branch,cap=MAX_META):
    require(safe_id(artifact_id) and digest(artifact_digest) and meta['id']==artifact_id and meta['name']==name and meta['digest']=='sha256:'+artifact_digest and meta['expired'] is False,'current artifact identity')
    require(type(meta['size_in_bytes']) is int and 0<meta['size_in_bytes']<=cap and time(meta['expires_at'])>now,'current artifact size/expiry')
    w=meta['workflow_run'];equal((w['id'],w['head_sha'],w['head_branch'],w['repository_id'],w['head_repository_id']),(run_id,head,branch,REPO_ID,REPO_ID),'current artifact source identity')
    return {'id':artifact_id,'sha256':artifact_digest,'bytes':meta['size_in_bytes'],'name':name,'createdAt':meta['created_at'],'expiresAt':meta['expires_at']}
def artifact_bytes(artifact,names,opener):
    with opener(artifact['id'],artifact['bytes']) as f:
        ar=Archive(f,artifact['sha256'],max_bytes=MAX_META,archive_limit=artifact['bytes'])
        try:
            require(ar.compressed_bytes==artifact['bytes'] and set(ar.entries)==set(names),'current artifact ZIP bytes/member set')
            result={n:ar.read(n,capture=MAX_META)['data'] for n in names};ar.finish();return result
        finally:
            if not ar.closed:ar.close()
@contextmanager
def gh_open(id,limit):
    """Only callers with independently exact current artifact metadata call this.
    Bound raw bytes before materialization; no untrusted URL, hostname fixed.
    """
    import tempfile
    require(safe_id(id) and type(limit) is int and 0<limit<=MAX_META,'current artifact transport cap')
    proc=subprocess.Popen(['timeout','--signal=TERM','--kill-after=2s','30s','gh','api','--hostname','github.com','--method','GET',ROOT+'/actions/artifacts/'+str(id)+'/zip'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    try:
        with tempfile.TemporaryFile() as f:
            n=0
            while b:=proc.stdout.read(min(MIB,limit+1-n)):
                n+=len(b);require(n<=limit,'current ZIP transport cap');f.write(b)
            require(n==limit and proc.wait(timeout=33)==0,'current ZIP transport failed')
            f.seek(0);yield f
    finally:
        if proc.poll() is None:proc.kill();proc.wait()
def central_artifact(meta,id,digest_value,read):
    i=meta['identity'];run=meta['currentRun']
    from_meta=read(ROOT+'/actions/artifacts/'+str(id))
    a=current_artifact(from_meta,artifact_id=id,artifact_digest=digest_value,name='product-ready-source-proof-'+i['head']+'-attempt-1',now=time(meta['now']),run_id=run['id'],head=i['head'],branch=i['branch'])
    require(time(run['created_at'])<=time(from_meta['created_at'])<=time(meta['now']),'central artifact current time')
    return a
def read_central(meta,*,id,digest_value,bundle_sha,candidate_sha,read=rest,opener=gh_open):
    a=central_artifact(meta,id,digest_value,read)
    data=artifact_bytes(a,('bundle.json','validated-source-candidate.json'),opener)
    equal(sha(data['bundle.json']),bundle_sha,'central bundle output SHA')
    equal(sha(data['validated-source-candidate.json']),candidate_sha,'central verified candidate output SHA')
    return data['bundle.json'],data['validated-source-candidate.json'],{**a,'bundleSha256':bundle_sha,'candidateSha256':candidate_sha}
def current_job(meta,project,read=rest,uploaded=False,capturing=False):
    from adapter import pages
    rid=meta['currentRun']['id'];i=meta['identity'];jobs=paginate(pages(read,ROOT+'/actions/runs/'+str(rid)+'/attempts/1/jobs','jobs'),'jobs')
    name='automatic-product-journeys ('+project+', '+BROWSERS[project]+')';job=one(jobs,'name',name)
    require(job['run_id']==rid and job['head_sha']==i['head'] and job['run_attempt']==1 and job['status']=='in_progress' and job['conclusion'] is None and safe_id(job['id']),'current original named matrix job not active')
    contracts=one(jobs,'name','product-contracts')
    require(contracts['run_id']==rid and contracts['head_sha']==i['head'] and contracts['run_attempt']==1 and contracts['status']=='completed' and contracts['conclusion']=='success','current stock contracts not successful')
    for sname in ('Validate adaptive Product selection before expensive work','Build GitHub Pages output once','Upload independently validated Product source proof'):
        step=one(contracts['steps'],'name',sname);require(step['status']=='completed' and step['conclusion']=='success','current source proof/stock contracts step not successful')
    # Source-proof and preflight require exact step success. Current browser
    # steps must not yet have started; no duplicate test or fabricated success.
    names=['Validate authenticated Product source proof metadata']
    if capturing:
        step=one(job['steps'],'name','Capture fresh Product Ready lane inputs');require(step['status']=='in_progress' and step['conclusion'] is None,'current actual capture step not active')
    else:names+=['Capture fresh Product Ready lane inputs']
    if uploaded:names+=['Prepare fresh Product Ready lane assurance','Upload fresh Product Ready lane assurance']
    for sname in names:
        step=one(job['steps'],'name',sname);require(step['status']=='completed' and step['conclusion']=='success','current preparation step failed/missing')
    # The required stock Product step must exist exactly once and still be queued.
    # An omitted API row is not evidence that the original browser never ran.
    stock=one(job['steps'],'name','Run portrait-mobile product journeys')
    require(stock['status']=='queued' and stock['conclusion'] is None,'stock Product browser already executed/started')
    negatives=[s for s in job['steps'] if s['name']=='Prove post-rearm runtime monitor fails closed']
    if project in PHONES:
        require(len(negatives)==1 and negatives[0]['status']=='queued' and negatives[0]['conclusion'] is None,'stock phone negative missing/duplicate/started')
    else:
        require(len(negatives)<=1 and all((s['status']=='queued' and s['conclusion'] is None) or (s['status']=='completed' and s['conclusion']=='skipped') for s in negatives),'unexpected non-phone negative state')
    return job['id']
def commit_assurance(*,prepared_bytes,expected_receipt,meta,upload_id,upload_digest,read=rest,opener=gh_open,refresh=None,clock=lambda:datetime.now(timezone.utc)):
    """Final current-lane commit only after authentic artifact byte readback.
    No release success inferred; the same named required job must still finish.
    """
    require(refresh is not None,'independent current freshness unavailable')
    parsed=strict_json(prepared_bytes);equal(parsed,expected_receipt,'local prepared receipt differs from independent recomputation')
    p=parsed['project'];rid=meta['currentRun']['id'];i=meta['identity']
    equal((parsed['kind'],parsed['currentRun'],parsed['workflowId'],parsed['head'],parsed['checkout'],parsed['attempt'],parsed['currentBrowserExecuted']),('fresh-product-ready-lane-assurance',rid,WORKFLOW_ID,i['head'],i['checkout'],1,False),'prepared current lane mismatch')
    equal(current_job(meta,p,read,uploaded=True),parsed['currentJob'],'current named lane identity moved')
    require(refresh() is True,'independent current freshness unavailable before readback') # no browser
    api=read(ROOT+'/actions/artifacts/'+str(upload_id))
    a=current_artifact(api,artifact_id=upload_id,artifact_digest=upload_digest,name='product-ready-reused-'+i['head']+'-attempt-1-'+p,now=time(meta['now']),run_id=rid,head=i['head'],branch=i['branch'])
    require(time(meta['currentRun']['created_at'])<=time(api['created_at'])<=time(meta['now']),'assurance current upload timestamp')
    b=artifact_bytes(a,('assurance.json',),opener);equal(b['assurance.json'],prepared_bytes,'actual assurance artifact readback differs')
    require(refresh() is True,'independent current freshness unavailable after readback')
    final_api=read(ROOT+'/actions/artifacts/'+str(upload_id))
    final=current_artifact(final_api,artifact_id=upload_id,artifact_digest=upload_digest,name='product-ready-reused-'+i['head']+'-attempt-1-'+p,now=clock(),run_id=rid,head=i['head'],branch=i['branch'])
    equal(final,a,'current assurance artifact changed after byte readback')
    return {'reuse':'accepted','currentRun':rid,'currentJob':parsed['currentJob'],'project':p,'assuranceArtifactId':upload_id,'assuranceArtifactSha256':upload_digest,'assuranceReceiptSha256':sha(prepared_bytes)}
def choose_before_stock(prepare,upload,commit,stock):
    """Executable one-invocation control-flow primitive. Upload/commit failure precedes stock.
    Do not wrap an actual stock failure and retry it; stock raises/returns unchanged.
    """
    try:
        p=prepare();u=upload(p);result=commit(p,u)
        require(result.get('reuse')=='accepted','current assurance not committed')
    except Exception:return {'mode':'stock','result':stock()}
    return {'mode':'reused','result':result}
def trusted_serving_contract(value,root,env,current):
    exact(value,('buildDigest','indexSha256','argvDigest','session','url','uid','gid','buildPath','testStartedMonoNs','testEndedMonoNs','testStartedUtcNs','testEndedUtcNs'))
    argv=['pnpm','--dir','artifacts/dungeon-rpg','exec','vite','preview','--config','vite.config.ts','--host','127.0.0.1','--port','4173']
    expected={'buildDigest':current['buildDigest'],'indexSha256':current['indexSha256'],'argvDigest':sha(json.dumps(argv,separators=(',',':')).encode()),'url':env['DUNGEON_VEIL_URL'],'uid':os.getuid(),'gid':os.getgid(),'buildPath':str((root/'artifacts/dungeon-rpg/dist/public').resolve())}
    for k,v in expected.items():equal(value[k],v,'current preview launch independently differs '+k)
    return value
def verify_capture(raw,catalog_raw,expected_sha,expected_catalog_sha,expected_job_id,env,meta,current_job_id):
    require(digest(expected_sha) and digest(expected_catalog_sha) and safe_id(expected_job_id) and expected_job_id==current_job_id,'authenticated current capture outputs missing')
    equal(sha(raw),expected_sha,'actual current capture SHA differs from successful capture step output')
    x=strict_json(raw)
    require(env['GITHUB_JOB']=='automatic-product-journeys' and env['BROWSER_PROJECT'] in PROFILES and env['SELECTED_PRODUCT_SPECS'].split()==REGISTRY and env['GITHUB_RUN_ID']==str(meta['currentRun']['id']),'current actual job/project/scope mismatch')
    equal((x['project'],x['captureJobId'],x['captureJobKey'],x['captureRun'],x['source']['currentRun'],x['orderedSpecs']),(env['BROWSER_PROJECT'],current_job_id,env['GITHUB_JOB'],meta['currentRun']['id'],meta['currentRun']['id'],REGISTRY),'current capture copied/stale lane')
    equal((sha(catalog_raw),x['catalogSha256']),(expected_catalog_sha,expected_catalog_sha),'current catalog raw hash differs from authenticated output')
    equal(strict_json(catalog_raw),x['catalog'],'current catalog contents differ')
    return x,expected_sha
def current_catalog(out,env,meta,current_job_id):
    return verify_capture(read_file(out/'current.json'),read_file(out/'discovery.json',8*MIB),env['PRODUCT_CURRENT_CAPTURE_SHA256'],env['PRODUCT_CURRENT_CAPTURE_CATALOG_SHA256'],int(env['PRODUCT_CURRENT_CAPTURE_JOB_ID']),env,meta,current_job_id)
def canonical_current_metadata(m):
    # Current run state may progress but immutable identity and all source/ledger
    # metadata remain exact. No need to re-download original archives.
    return {'identity':m['identity'],'currentRun':run_core(m['currentRun'],True),'sourceRun':run_core(m['sourceRun']),'history':sorted([run_core(r,r['id']==m['currentRun']['id']) for r in paginate(m['historyPages'],'workflow_runs')],key=lambda r:r['id']),'jobs':m['jobPages'],'artifacts':m['artifactPages'],'comments':m['issueComments'],'count':m['issueCommentCount'],'ledgerVersion':m['ledgerVersion'],'plan':plans(m['currentPullRequest']['body'])}
def accepted_output(result):
    require(result.get('reuse')=='accepted' and safe_id(result.get('assuranceArtifactId')) and digest(result.get('assuranceArtifactSha256')) and digest(result.get('assuranceReceiptSha256')),'partial readback outputs')
    return 'assurance_artifact_id='+str(result['assuranceArtifactId'])+'\nassurance_artifact_sha256='+result['assuranceArtifactSha256']+'\nassurance_receipt_sha256='+result['assuranceReceiptSha256']+'\nreuse=accepted\n'
def main():
    mode,rootdir,lane_dir,*extra=sys.argv[1:];root=Path(rootdir).resolve();out=Path(lane_dir).resolve();env=dict(os.environ)
    try:
        event=read_file(env['GITHUB_EVENT_PATH'],2*MIB);ev=strict_json(event)
        def meta():return collect_metadata(pr_number=ev['pull_request']['number'],run_id=int(env['GITHUB_RUN_ID']),checkout_sha=env['GITHUB_SHA'])
        m=meta()
        if mode=='preflight':
            i=int(env['PRODUCT_SOURCE_BUNDLE_ARTIFACT_ID']);d=env['PRODUCT_SOURCE_BUNDLE_ARTIFACT_DIGEST'].removeprefix('sha256:')
            require(digest(env['PRODUCT_SOURCE_BUNDLE_SHA256']) and digest(env['PRODUCT_SOURCE_CANDIDATE_SHA256']),'central outputs missing')
            central_artifact(m,i,d,rest)
            return
        if mode=='capture':
            out.mkdir(parents=True,exist_ok=True)
            p=env['BROWSER_PROJECT'];jid=current_job(m,p,capturing=True)
            atomic(out/'current.json',capture_current(root,m,event,env,out,jid))
            captured=read_file(out/'current.json');catalog=read_file(out/'discovery.json',8*MIB)
            with open(env['GITHUB_OUTPUT'],'a') as f:f.write('capture_job_id='+str(jid)+'\ncapture_catalog_sha256='+sha(catalog)+'\ncapture_sha256='+sha(captured)+'\n')
            return
        p=env['BROWSER_PROJECT'];jid=current_job(m,p,uploaded=(mode=='commit'))
        current,capture_sha=current_catalog(out,env,m,jid)
        equal(current_source(m,event,env,root),current['source'],'current independent source moved')
        serving_dir=Path(extra[0]).resolve();serving=trusted_serving_contract(strict_json(read_file(extra[1])),root,env,current)
        aid=int(env['PRODUCT_SOURCE_BUNDLE_ARTIFACT_ID']);ad=env['PRODUCT_SOURCE_BUNDLE_ARTIFACT_DIGEST'].removeprefix('sha256:');bs=env['PRODUCT_SOURCE_BUNDLE_SHA256'];cs=env['PRODUCT_SOURCE_CANDIDATE_SHA256']
        if mode=='prepare':
            raw,candidate_raw,authority=read_central(m,id=aid,digest_value=ad,bundle_sha=bs,candidate_sha=cs)
            for name,b in [('central-bundle.json',raw),('central-candidate.json',candidate_raw)]:
                with (out/name).open('xb') as f:f.write(b)
            receipt=prepare_assurance(raw,bs,candidate_raw,current,m,serving_dir,serving,jid,authority,capture_sha)
            atomic(out/'assurance.json',receipt)
            return
        require(mode=='commit','unknown assurance mode')
        authority={**central_artifact(m,aid,ad,rest),'bundleSha256':bs,'candidateSha256':cs} # reverify cached central artifact identity/expiry; no second archive read
        raw=read_file(out/'central-bundle.json');candidate_raw=read_file(out/'central-candidate.json');equal(sha(raw),bs,'cached central bundle changed');equal(sha(candidate_raw),cs,'cached central candidate changed')
        receipt=prepare_assurance(raw,bs,candidate_raw,current,m,serving_dir,serving,jid,authority,capture_sha)
        fresh_base=canonical_current_metadata(m);checked_build=False
        def refresh():
            nonlocal checked_build
            nowmeta=meta();equal(canonical_current_metadata(nowmeta),fresh_base,'source/current/ledger metadata moved after prepare')
            equal(current_source(nowmeta,event,env,root),current['source'],'current local checkout moved')
            if not checked_build:
                equal(build_fingerprint(root),(current['buildDigest'],current['indexSha256']),'current local build moved')
                checked_build=True
            equal(current_job(nowmeta,p,uploaded=True),jid,'current named lane moved')
            equal({**central_artifact(nowmeta,aid,ad,rest),'bundleSha256':bs,'candidateSha256':cs},authority,'central source artifact changed/expired')
            check,checked_sha=current_catalog(out,env,nowmeta,jid);equal((check,checked_sha),(current,capture_sha),'authenticated current capture moved')
            return True
        result=commit_assurance(prepared_bytes=read_file(out/'assurance.json'),expected_receipt=receipt,meta=m,upload_id=int(env['ASSURANCE_ARTIFACT_ID']),upload_digest=env['ASSURANCE_ARTIFACT_DIGEST'].removeprefix('sha256:'),refresh=refresh)
        require(result['reuse']=='accepted','not committed')
        # ONLY final successful verified actual current byte readback may expose output.
        with open(env['GITHUB_OUTPUT'],'a') as f:f.write(accepted_output(result))
    except Exception as e:
        print('Optional current Product assurance not committed; run ordinary stock tests. '+type(e).__name__,file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
