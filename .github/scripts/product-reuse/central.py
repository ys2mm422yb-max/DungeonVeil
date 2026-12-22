"""One central source-only verification. No current browser runner or browser execution here."""
import os,sys,json
from pathlib import Path
from product_proof import *
from producer import REGISTRY,BROWSERS,build_fingerprint,run
from consumer import (source_context,archive,build_verified,lane,claims_meta,owner_record,record,successful_steps,one,paginate,time,REVIEW_MARK,LINEAGE_MARK,OWNER,ISSUE)
from adapter import (collect_metadata,source_context_inputs,make_artifact_loader,plans,rest,ROOT,raw_git)
from source_seal import MEMBERS,verify_seal_files
CURRENT_KIND='verified-product-source-only-matrix-candidate'
def mandatory_paths(project):
    chapter=[f'chapter-evidence-room-{r:02d}-{project}.png' for r in TABLET_CHAPTER_ROOMS]+[f'chapter-evidence-room-11-after-{n}s-{project}.png' for n in (4,8)]
    return sorted(chapter+[f'armor-cloud-restore-painted-{project}.{ext}' for ext in ('png','webm')]+[f'autopilot-guild-raid-language-portals-{direction}-{project}.{ext}' for direction in ('de-to-en','en-to-de') for ext in ('png','webm')]+[f'player-death-{mode}-{project}.{ext}' for mode in ('solo','duo-de','duo-en') for ext in ('png','webm','trace.json')]+[f'autopilot-spectator-death-state-{project}.png'])
def owner_review_paths(comments,source_run,project):
    """Owner-authenticated original review contains explicit independently inspected paths."""
    matches=[]
    for c in comments:
        if c.get('issue_url')!=ISSUE or c.get('user',{}).get('id')!=OWNER or c.get('user',{}).get('type')!='User' or c.get('author_association')!='OWNER':continue
        body=c.get('body','')
        if not body.startswith(REVIEW_MARK+'\n'):continue
        r=strict_json(body[len(REVIEW_MARK)+1:])
        if r.get('sourceRun')==source_run and r.get('workflowId')==WORKFLOW_ID and r.get('project')==project:matches.append(r)
    require(len(matches)==1,'missing unique original review paths')
    r=matches[0];paths=r['requiredOriginals'];require(type(paths) is list and paths==sorted(set(paths)) and all(safe_path(p) for p in paths),'noncanonical independent reviewed paths')
    require(set(mandatory_paths(project))<=set(paths),'mandatory full original evidence not independently reviewed')
    equal(r['requiredOriginalsDigest'],object_digest(paths),'review path digest')
    return paths
def proof_archive(open_artifact,m,project):
    scopes=['product']+(['negative'] if project in PHONES else [])
    files={'producer-receipt.json','discovery.json','source-event.json'}|{s+'-'+n for s in scopes for n in MEMBERS}
    with archive(open_artifact,m,'descriptor') as a:
        equal(set(a.entries),files,'source descriptor+seal exact members')
        result={n:a.read(n,capture=8*MIB if n=='discovery.json' else 2*MIB if n=='source-event.json' else 4*MIB if n=='producer-receipt.json' else 64*1024)['data'] for n in sorted(files)};a.finish()
    return result
def validate_plan(root,event_raw,current_body,env):
    p=strict_json(event_raw)['pull_request'];body=p['body']
    equal(plans(body),plans(current_body),'exact accepted source/current raw plan')
    # Actual independent repository policy validator, not merely raw body text.
    for b in (body,current_body):
        run(['node','scripts/validate-adaptive-test-plan.mjs'],root,env={**env,'PR_NUMBER':str(p['number']),'PR_BODY':b},timeout=15)
def static_catalogs(root,ctx,env,out):
    specs=Path(env['RUNNER_TEMP'],'product-autopilot-selected-specs.txt').read_text().split();equal(specs,REGISTRY,'current contracts did not select exact full Product')
    g=ctx['gitInputs'];build,index=build_fingerprint(root);current={}
    for p in sorted(PROFILES):
        disc=out/(p+'-discovery.json');require(not disc.exists(),'stale central discovery')
        args=['pnpm','--dir','artifacts/dungeon-rpg','exec','playwright','test',*REGISTRY,'--config=playwright.regression.config.mjs','--project='+p,'--list','--reporter=json']
        run(args,root,env={**env,'BROWSER_PROJECT':p,'SELECTED_PRODUCT_SPECS':' '.join(REGISTRY),'PLAYWRIGHT_JSON_OUTPUT_FILE':str(disc)},timeout=30)
        require(0<disc.stat().st_size<=8*MIB,'central list cap');cat=strict_json(disc.read_bytes());keys=set(cases(cat,p,catalog=True));check_tablet_topology(p,keys)
        require(len(keys)==(47 if p==TABLET else 46),'current full exact profile case count')
        current[p]={'catalog':cat,'orderedSpecs':REGISTRY,**{k:g[k] for k in ('changedFiles','changedFilesDigest','selectorDigest','testsDigest','lockfileDigest')},'buildDigest':build,'indexSha256':index}
    return current
def verify_source_matrix(meta,ctx,current,descriptors,open_artifact):
    # Source context still requires independent current accepted policy, all raw
    # history/artifacts/job success. It does NOT need a current browser runner.
    cur,src,s,c,jobs,arts=source_context(ctx);t=time(ctx['now']);done=time(s['updated_at']);ready=time(c['created_at'])
    common={'schema':1,'worker':'verifier','sourceRun':src['run'],'sourceAttempt':1,'checkout':src['checkout'],'planDigest':ctx['sourceAcceptedPlanDigest'],'adaptivePlanSha256':src['adaptivePlanSha256'],'workflowId':WORKFLOW_ID}
    contracts=one(jobs,'name','product-contracts')
    successful_steps(contracts,['Validate adaptive Product selection before expensive work','Build GitHub Pages output once','Prepare optional exact Product contracts producer inputs','Upload shared production output'])
    build=claims_meta(one(arts,'name','dungeon-veil-product-build-'+src['checkout']),src,s,t,'build',None)
    equal(set(current),PROFILES,'missing current independent central catalog')
    values={(v['buildDigest'],v['indexSha256']) for v in current.values()};require(len(values)==1,'current build differs by profile')
    build_digest,index=next(iter(values));build_verified(open_artifact,build,build_digest,index)
    all_ids={build['id']};profiles={};review_ids=[];proofs={}
    for p in sorted(PROFILES):
        job=one(jobs,'name','automatic-product-journeys ('+p+', '+BROWSERS[p]+')')
        steps=['Prepare optional exact Product source lane inputs','Download shared production output','Run portrait-mobile product journeys','Prove every selected Product spec executed','Upload compact product result manifest','Generate deterministic evidence file manifest','Enforce successful product evidence budget','Prove product evidence composition manifests exist','Upload product evidence composition manifests','Upload successful portrait screenshots and review video','Emit optional original Product Draft evidence descriptor','Preserve optional immutable Product Draft evidence descriptor']
        if p in PHONES:steps+=['Prove post-rearm runtime monitor fails closed','Package post-rearm runtime monitor evidence','Upload post-rearm runtime monitor evidence']
        elif p==TABLET:steps+=['Preserve tablet partition report originals']
        successful_steps(job,steps)
        names={'descriptor':'product-draft-reuse-lane-'+src['head']+'-attempt-1-'+p,'report':'product-autopilot-results-'+p,'composition':'product-autopilot-evidence-composition-'+p,'original':'product-autopilot-evidence-'+p}
        if p in PHONES:names['negative']='runtime-monitor-negative-probe-evidence-'+p
        elif p==TABLET:names['partition']='dungeon-veil-product-partition-reports-'+p
        metas={k:claims_meta(one(arts,'name',name),src,s,t,k,p) for k,name in names.items()}
        for v in metas.values():require(v['id'] not in all_ids,'cross-lane artifact collision');all_ids.add(v['id'])
        metas['build']=build
        data=descriptors[p];proposal=strict_json(data['producer-receipt.json']);cat=strict_json(data['discovery.json'])
        equal(sha(data['source-event.json']),proposal['sourceEventSha256'],'original source event byte hash')
        equal(sha(data['discovery.json']),proposal['inputs']['discoverySha256'],'original discovery byte hash')
        equal(set(cases(cat,p,catalog=True)),set(cases(current[p]['catalog'],p,catalog=True)),'independent current vs original source catalog')
        equal(object_digest(config_shape(cat['config'])),object_digest(config_shape(current[p]['catalog']['config'])),'independent source/current config')
        scope=['product']+(['negative'] if p in PHONES else []);sessions={}
        for q in scope:
            step=one(job['steps'],'name','Run portrait-mobile product journeys' if q=='product' else 'Prove post-rearm runtime monitor fails closed')
            proof=verify_seal_files({n:data[q+'-'+n] for n in MEMBERS},build_digest,index,'/home/runner/work/DungeonVeil/DungeonVeil/artifacts/dungeon-rpg/dist/public',step)
            equal(proof,proposal['servingProofs'][q],'actual source sealed original bytes differ')
            sessions[q]=proof['sessionDigest']
        require(len({proposal['servingProofs'][q]['previewAuditSha256'] for q in scope})==1,'source preview config differs')
        paths=owner_review_paths(ctx['issueComments'],src['run'],p)
        review={**common,'kind':'independent-product-original-reuse-review','decision':'accepted','project':p,'sourceJob':job['id'],'producerReceiptSha256':sha(data['producer-receipt.json']),'originals':[record(metas[k]) for k in sorted(metas)],'requiredOriginals':paths,'requiredOriginalsDigest':object_digest(paths)}
        review_id=owner_record(ctx['issueComments'],REVIEW_MARK,{'sourceRun':src['run'],'workflowId':WORKFLOW_ID,'project':p},review,done,ready)
        profile={**current[p],'independentlyVerifiedSourceServingDigest':object_digest(sessions)}
        proofs[p]=lane(open_artifact,metas,src,cur,proposal,profile,job,p,paths,source_only=True)
        profiles[p]={'receipt':proofs[p],'inputs':proposal['inputs'],'descriptorArtifact':metas['descriptor'],'producerReceiptSha256':sha(data['producer-receipt.json']),'requiredOriginals':paths,'requiredOriginalsDigest':object_digest(paths),'ownerReviewId':review_id,'immutableSessionDigests':sessions,'previewAuditSha256':proposal['servingProofs']['product']['previewAuditSha256'],'buildArtifact':build}
        review_ids.append(review_id)
    agg=object_digest({p:v['immutableSessionDigests'] for p,v in profiles.items()})
    lineage={**common,'kind':'independent-product-reuse-lineage','decision':'clear','pr':src['pr'],'head':src['head'],'base':src['base'],'tree':src['tree'],'externalDependencyChanged':False,'immutableSourceServingDigest':agg}
    lineage_id=owner_record(ctx['issueComments'],LINEAGE_MARK,{'sourceRun':src['run'],'workflowId':WORKFLOW_ID},lineage,done,ready)
    bundle={'schema':2,'kind':'verified-product-source-matrix-candidate','sourceRun':src['run'],'sourceAttempt':1,'currentRun':cur['run'],'pr':src['pr'],'head':src['head'],'base':src['base'],'checkout':src['checkout'],'tree':src['tree'],'planDigest':ctx['sourceAcceptedPlanDigest'],'adaptivePlanSha256':src['adaptivePlanSha256'],'workflowBlob':cur['workflowBlob'],'selectorBlob':cur['selectorBlob'],'sourceEventReviewId':ctx['sourceEventReviewId'],'lineageReviewId':lineage_id,'sourceImmutableServingDigest':agg,'profiles':profiles}
    candidate={'reuse':True,'kind':CURRENT_KIND,'sourceRun':src['run'],'sourceAttempt':1,'currentRun':cur['run'],'checkout':cur['checkout'],'lineageReviewId':lineage_id,'reviewIds':review_ids,'proofs':proofs}
    return bundle,candidate
def main():
    root=Path(sys.argv[1]).resolve();out=Path(sys.argv[2]).resolve();env=dict(os.environ)
    try:
        # Keep all old gates mandatory; this optional central step creates
        # reusable proof only on exact genuine source, never a source rerun.
        out.mkdir(parents=True,exist_ok=False)
        current_event=Path(env['GITHUB_EVENT_PATH']).read_bytes();event=strict_json(current_event)
        meta=collect_metadata(pr_number=event['pull_request']['number'],run_id=int(env['GITHUB_RUN_ID']),checkout_sha=env['GITHUB_SHA'])
        opener=make_artifact_loader(meta);arts=paginate(meta['artifactPages'],'artifacts');src=meta['sourceRun'];i=meta['identity']
        descriptors={}
        for p in sorted(PROFILES):
            m=claims_meta(one(arts,'name','product-draft-reuse-lane-'+i['head']+'-attempt-1-'+p),{**i,'run':src['id']},src,time(meta['now']),'descriptor',p)
            descriptors[p]=proof_archive(opener,m,p)
        source_event=descriptors[sorted(PROFILES)[0]]['source-event.json']
        require(all(v['source-event.json']==source_event for v in descriptors.values()),'source triggering event copies differ')
        ctx=source_context_inputs(meta,root=root,current_event=current_event,source_event=source_event)
        validate_plan(root,source_event,event['pull_request']['body'],env)
        # Exact source/current accepted policy derives from actual validator and
        # current existing Product contracts selector, source immutable producer
        # full selector and terminal contract step checked in verify_source_matrix.
        ctx['externalDependencyChanged']=False # only effective after owner exact lineage record checked below
        current=static_catalogs(root,ctx,env,out)
        bundle,candidate=verify_source_matrix(meta,ctx,current,descriptors,opener)
        from adapter import freshness
        freshness(ctx)
        for name,val in [('bundle.json',bundle),('validated-source-candidate.json',candidate)]:
            (out/name).write_text(json.dumps(val,sort_keys=True,separators=(',',':'),ensure_ascii=False))
        with open(env['GITHUB_OUTPUT'],'a') as f:f.write('bundle_sha='+sha((out/'bundle.json').read_bytes())+'\ncandidate_sha='+sha((out/'validated-source-candidate.json').read_bytes())+'\neligible=true\n')
    except Exception as e:
        print('Optional source-only Product proof unavailable; stock runs required. '+type(e).__name__,file=sys.stderr);sys.exit(1)
if __name__=='__main__':main()
