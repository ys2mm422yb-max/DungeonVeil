"""Bounded read-only Product REST adapter. Local prototype, never changes workflow or runs tests."""
import io,os,subprocess,re,json,hashlib
from pathlib import Path
from datetime import datetime,timezone
from urllib.parse import quote
# Consumer implementation shared, not duplicated in eventual repo paths.
from product_proof import require_tablet_originals
from consumer import (REPO,REPO_ID,OWNER,ISSUE,TARGET,WORKFLOW,WORKFLOW_ID,PROFILES,BROWSERS,
  REGISTRY,REVIEW_MARK,LINEAGE_MARK,CAPS,require,equal,sha,digest,gitsha,safe_id,safe_path,strict_json,
  object_digest,repo,time,raw_run,run_core,paginate,one,claims_meta,source_context,owner_record,decide)
ROOT='repos/'+REPO
SOURCE_EVENT_MARK='<!-- dungeon-veil-product-source-event:v1 -->'
MAX_JSON=12*1024**2
MAX_PAGES=10
MAX_LEDGER_COMMENTS=5000
MAX_LEDGER_PAGES=50
MIB=1024**2
def rest(endpoint):
    require(type(endpoint) is str and endpoint.startswith(ROOT+'/') and not re.search(r'[\r\n\x00]',endpoint),'foreign endpoint')
    # Bounded before materializing response, subprocess stdout streamed. Never expose token/stderr.
    args=['gh','api','--hostname','github.com','--method','GET','--header','Accept: application/vnd.github+json','--header','X-GitHub-Api-Version: 2022-11-28',endpoint]
    return strict_json(read_process(args,MAX_JSON,30))
def read_process(args,cap,seconds):
    # Timeout as subprocess deadline including reads, GNU timeout kills child without waiting indefinitely.
    cmd=['timeout','--signal=TERM','--kill-after=2s',str(seconds)+'s',*args]
    p=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    try:
        # max+1 forces bounded output memory; terminate on overflow.
        b=p.stdout.read(cap+1);require(len(b)<=cap,'process byte cap')
        require(p.wait(timeout=seconds+3)==0,'authenticated process failed');return b
    finally:
        if p.poll() is None:p.kill();p.wait()
def pages(read,endpoint,key):
    out=[]
    for page in range(1,MAX_PAGES+1):
        p=read(endpoint+('&' if '?' in endpoint else '?')+'per_page=100&page='+str(page));out.append(p)
        n=p.get('total_count');require(type(n) is int and 0<=n<1000 and type(p.get(key)) is list and len(p[key])<=100,'raw page envelope')
        if len(p[key])<100 or sum(len(a[key]) for a in out)==n:break
    paginate(out,key);return out
def comments(read):
    issue=read(ROOT+'/issues/481');require(issue['number']==481 and type(issue['comments']) is int and 0<=issue['comments']<=MAX_LEDGER_COMMENTS,'owner ledger count')
    count=issue['comments'];rows=[]
    for i in range(1,MAX_LEDGER_PAGES+1):
        r=read(ROOT+'/issues/481/comments?per_page=100&page='+str(i));require(type(r) is list and len(r)<=100,'comment page')
        require(len(r)==min(100,count-len(rows)),'ledger page size/position mismatch')
        rows.extend(r)
        if len(rows)==count:break
    end=read(ROOT+'/issues/481');require(end['comments']==count and end['updated_at']==issue['updated_at'],'ledger moved during pagination')
    require(len(rows)==count and all(safe_id(r['id']) for r in rows) and len({r['id'] for r in rows})==count,'ledger incomplete')
    return rows,count,issue['updated_at']
def plans(body):
    """Same normalized plan algorithm as shared FGR helper, plus exact raw adaptive block hash."""
    require(type(body) is str and len(body.encode())<=256*1024,'plan unavailable/oversized')
    def block(s,name,include=False):
        a='<!-- '+name+':start -->';b='<!-- '+name+':end -->'
        require(s.count(a)==s.count(b)==1 and s.index(a)<s.index(b),'ambiguous plan block')
        prefix=s.index(a);last=s.index(b)
        return s[prefix:last+len(b)] if include else '\n'.join(l.rstrip() for l in s[prefix+len(a):last].split('\n')).strip()
    raw=block(body,'adaptive-test-plan',True)
    clean=body.replace('\r\n','\n');adaptive=block(clean,'adaptive-test-plan');split='\n### Verifier decision\n'
    require(adaptive.count(split)==1,'ambiguous verifier decision')
    criteria,decision=adaptive.split(split)
    require(not re.search(r'\n### ',decision) and re.match(r'^\x60(?:pending|accepted|expanded)\x60(?:\n|$)',decision.strip()),'invalid decision')
    risk=re.findall(r'(?mi)^### Risk Level\s*\n\s*\x60(low|medium|high)\x60\s*$',raw)
    require(len(risk)==1 and len(re.findall(r'(?mi)^### Risk Level\s*$',raw))==1,'risk unknown/critical')
    normalized=json.dumps({'adaptiveCriteria':criteria.strip(),'fgr':block(clean,'full-game-regression-selection')},separators=(',',':'),ensure_ascii=False).encode()
    return {'adaptivePlanSha256':sha(raw.encode()),'acceptedPlanDigest':sha(normalized),'decision':decision.strip().split('\n')[0].replace(chr(96),''),'risk':risk[0].lower()}
def pr_identity(p,n,ready):
    require(p['number']==n and p['state']=='open' and p['draft'] is (not ready) and p['base']['ref']==TARGET and repo(p['base']['repo']) and repo(p['head']['repo']),'wrong PR/Draft/Ready')
    require(all(gitsha(v) for v in (p['head']['sha'],p['base']['sha'],p['merge_commit_sha'])) and type(p['head']['ref']) is str and 0<len(p['head']['ref'])<=250 and p['head']['ref'] not in (TARGET,'main'),'wrong PR refs')
    return {'pr':n,'head':p['head']['sha'],'base':p['base']['sha'],'checkout':p['merge_commit_sha'],'branch':p['head']['ref']}
def compact(p):return {**pr_identity(p,p['number'],True),**plans(p['body'])}
def validate_git_commit(commit,identity):
    require(commit['sha']==identity['checkout'] and gitsha(commit['tree']['sha']) and [q['sha'] for q in commit['parents']]==[identity['base'],identity['head']],'exact synthetic commit/tree/parents')
    return commit['tree']['sha']
def raw_git(root,*args):
    return read_process(['git','-C',str(root),*args],MAX_JSON,15).decode()
def git_inputs(root,i,git):
    equal(git(root,'rev-parse','HEAD').strip(),i['checkout'],'local checkout moved')
    equal(git(root,'rev-parse','HEAD^{tree}').strip(),i['tree'],'local tree moved')
    parents=[line[7:] for line in git(root,'cat-file','-p','HEAD').split('\n\n',1)[0].splitlines() if line.startswith('parent ')]
    equal(parents,[i['base'],i['head']],'local raw synthetic parent pair')
    require(all(f=='artifacts/dungeon-rpg/package.json' for f in git(root,'diff','--name-only','HEAD','--').splitlines()),'tracked checkout modified')
    workflow=git(root,'rev-parse','HEAD:'+WORKFLOW).strip();selector=git(root,'rev-parse','HEAD:.github/scripts/select-product-autopilot-specs.mjs').strip()
    require(gitsha(workflow) and gitsha(selector),'workflow/selector blob missing')
    q=git(root,'diff','--name-only','-z',i['base'],i['head']).split('\0');require(q[-1]=='' and len(q)>1,'invalid local git diff')
    changed=sorted(q[:-1]);require(len(set(changed))==len(changed)<300,'ambiguous/large git diff')
    for f in changed:
        safe_path(f);require(not f.startswith(('.github/','docs/','supabase/migrations/')) and f not in ('package.json','pnpm-lock.yaml','pnpm-workspace.yaml'),'policy/shared critical changes')
    app='artifacts/dungeon-rpg'
    tests=git(root,'ls-tree','-r','HEAD','--',app+'/tests',app+'/playwright.regression.config.mjs',app+'/scripts','.github/scripts',WORKFLOW)
    lock=git(root,'ls-tree','-r','HEAD','--','pnpm-lock.yaml','pnpm-workspace.yaml','package.json',app+'/package.json','.npmrc')
    require(tests and 'pnpm-lock.yaml' in lock,'current source inventory absent')
    return {'workflowBlob':workflow,'selectorBlob':selector,'changedFiles':changed,'changedFilesDigest':object_digest(changed),'selectorDigest':object_digest({'blob':selector,'orderedSpecs':REGISTRY,'changedFiles':changed}),'testsDigest':sha(tests.encode()),'lockfileDigest':sha(lock.encode())}
def check_compare(read,i,changed):
    p=read(ROOT+'/compare/'+i['base']+'...'+i['head']+'?per_page=100')
    require(p['base_commit']['sha']==i['base'] and p['merge_base_commit']['sha']==i['base'] and p['status']=='ahead' and p['behind_by']==0 and type(p['ahead_by']) is int and p['ahead_by']>0,'compare diverges from exact two-dot source')
    files=p['files'];require(type(files) is list and 0<len(files)<300,'compare files absent or capped')
    names=[]
    for f in files:
        names.append(safe_path(f['filename']))
        # Default git diff --name-only lists destination for rename; reject when
        # exact two-path semantics aren't independently known.
        require(f['status'] in ('added','removed','modified','changed'),'ambiguous rename/copy compare')
    equal(sorted(names),changed,'REST compare missing/extra changed paths')
def verify_event(raw,n,ready):
    require(type(raw) is bytes and 0<len(raw)<=2*MIB,'event bytes bound')
    p=strict_json(raw)['pull_request'];i=pr_identity(p,n,ready);return i,plans(p['body'])
def named_artifacts(arts,identity):
    names=['dungeon-veil-product-build-'+identity['checkout']]
    for p in sorted(PROFILES):
        names+=['product-draft-reuse-lane-'+identity['head']+'-attempt-1-'+p,'product-autopilot-results-'+p,'product-autopilot-evidence-composition-'+p,'product-autopilot-evidence-'+p]
        if p in ('iphone-webkit','android-chromium'):names+=['runtime-monitor-negative-probe-evidence-'+p]
        if p=='android-tablet-chromium':names+=['dungeon-veil-product-partition-reports-'+p]
    return [one(arts,'name',n) for n in names]
def artifact_kind(name):
    if name.startswith('dungeon-veil-product-build-'):return 'build',None
    prefixes={'product-draft-reuse-lane-':'descriptor','product-autopilot-results-':'report','product-autopilot-evidence-composition-':'composition','product-autopilot-evidence-':'original','runtime-monitor-negative-probe-evidence-':'negative','dungeon-veil-product-partition-reports-':'partition'}
    for prefix,k in prefixes.items():
        if name.startswith(prefix):
            p=[p for p in PROFILES if name.endswith('-'+p)];require(len(p)==1,'artifact project suffix');return k,p[0]
    raise ValueError('unknown artifact name')
def artifact_core(a):
    w=a['workflow_run'];return {**{k:a[k] for k in ('id','name','digest','size_in_bytes','expired','created_at','expires_at')},'workflow_run':{k:w[k] for k in ('id','head_sha','head_branch','repository_id','head_repository_id')}}
def association_snapshot(r):
    # Mutable historical association SHAs are not execution identity; the PR,
    # head/base refs and repo identities must nevertheless remain exact.
    return [{'number':p['number'],'headRef':p['head']['ref'],'headRepo':p['head']['repo']['id'],'baseRef':p['base']['ref'],'baseRepo':p['base']['repo']['id']} for p in r['pull_requests']]
def collect_metadata(*,pr_number,run_id,checkout_sha,read=rest,now=None):
    """REST-only exact candidate. Never downloads bytes, trusts no PR-supplied run id."""
    require(safe_id(pr_number) and safe_id(run_id) and gitsha(checkout_sha),'trusted runtime inputs')
    now=now or datetime.now(timezone.utc).isoformat();t=time(now)
    p=read(ROOT+'/pulls/'+str(pr_number));i=pr_identity(p,pr_number,True);equal(i['checkout'],checkout_sha,'trusted current checkout differs')
    c=read(ROOT+'/actions/runs/'+str(run_id));raw_run(c,i,True)
    require(c['id']==run_id and c['status'] in ('queued','in_progress') and c['conclusion'] is None and time(c['created_at'])<=t,'current run unavailable')
    hp=pages(read,ROOT+'/actions/workflows/'+str(WORKFLOW_ID)+'/runs?branch='+quote(i['branch'],safe=''),'workflow_runs')
    runs=paginate(hp,'workflow_runs')
    for r in runs:
        require(r['workflow_id']==WORKFLOW_ID and r['path']==WORKFLOW and repo(r['repository']) and repo(r['head_repository']) and r['head_branch']==i['branch'],'foreign history')
        if r['id']==run_id:
            raw_run(r,i,True);equal(run_core(r,True),run_core(c,True),'current immutable history drift');equal(association_snapshot(r),association_snapshot(c),'current association drift');require(r['status'] in ('queued','in_progress') and r['conclusion'] is None,'current history no longer pending')
        else:
            require(r['id']<run_id and r['status']=='completed' and r['conclusion']=='success' and r['run_attempt']==1 and time(r['updated_at'])<=time(c['created_at']),'binding failure/cancel/unknown/new history')
            if r['head_sha']==i['head']:
                require(r['event'] in ('pull_request','push','workflow_dispatch'),'unknown same-head event')
            if r['head_sha']==i['head'] and r['event']=='pull_request':
                # Never silently ignore a same-head PR run with incomplete,
                # multiple or a foreign association while choosing the source.
                raw_run(r,i)
    one(runs,'id',run_id)
    matches=[r for r in runs if r['id']!=run_id and r['event']=='pull_request' and r['head_sha']==i['head'] and len(r['pull_requests'])==1 and r['pull_requests'][0]['number']==pr_number]
    require(len(matches)==1,'no unique prior exact successful source')
    s=read(ROOT+'/actions/runs/'+str(matches[0]['id']));raw_run(s,i);equal(run_core(s),run_core(matches[0]),'source run drift');equal(association_snapshot(s),association_snapshot(matches[0]),'source association drift')
    require(s['status']=='completed' and s['conclusion']=='success' and s['run_attempt']==1,'source no longer terminal success')
    jp=pages(read,ROOT+'/actions/runs/'+str(s['id'])+'/attempts/1/jobs','jobs')
    jobs=paginate(jp,'jobs');wanted=['product-contracts']+['automatic-product-journeys ('+q+', '+BROWSERS[q]+')' for q in sorted(PROFILES)]
    require(len(jobs)==len(wanted) and set(j['name'] for j in jobs)==set(wanted),'source jobs missing/ambiguous')
    for j in jobs:
        require(j['run_id']==s['id'] and j['run_attempt']==1 and j['head_sha']==i['head'] and j['status']=='completed' and j['conclusion']=='success' and time(s['created_at'])<=time(j['started_at'])<=time(j['completed_at'])<=time(s['updated_at']),'source job not exact success')
    ap=pages(read,ROOT+'/actions/runs/'+str(s['id'])+'/artifacts','artifacts');arts=paginate(ap,'artifacts')
    required=named_artifacts(arts,i)
    # List vs direct artifact GET: verify original metadata, no large archive downloads.
    for a in required:
        k,project=artifact_kind(a['name'])
        direct=read(ROOT+'/actions/artifacts/'+str(a['id']));equal(artifact_core(direct),artifact_core(a),'artifact list/direct metadata changed')
        claims_meta(direct,{**i,'run':s['id']},s,t,k,project)
    commit=read(ROOT+'/git/commits/'+checkout_sha);i['tree']=validate_git_commit(commit,i)
    cs,count,version=comments(read)
    final=read(ROOT+'/pulls/'+str(pr_number));equal(compact(final),compact(p),'current PR/plan changed during collection')
    return {'now':now,'currentPullRequest':final,'currentRun':c,'sourceRun':s,'currentCommit':commit,'historyQuery':{'workflowId':WORKFLOW_ID,'branch':i['branch'],'allEvents':True},'historyPages':hp,'jobPages':jp,'artifactPages':ap,'issueComments':cs,'issueCommentCount':count,'ledgerVersion':version,'identity':i}
def source_context_inputs(meta,*,root,current_event,source_event,read=rest,git=raw_git):
    """Independent source event bytes MUST be supplied via authenticated immutable capture.
    Existing historical PR bodies are mutable and deliberately never queried for source trust.
    Owner's independently verified source-event ledger binds capture SHA and descriptor artifacts.
    """
    i=meta['identity'];current_id,cp=verify_event(current_event,i['pr'],True)
    source_id,sp=verify_event(source_event,i['pr'],False)
    for ident in (current_id,source_id):equal(ident,{k:i[k] for k in ('pr','head','base','checkout','branch')},'exact event synthetic identity')
    equal(cp,plans(meta['currentPullRequest']['body']),'current event vs fresh PR plan drift')
    # Strictly accepted at each event; no source pending/expanded criteria ambiguity.
    require(cp['decision']==sp['decision']=='accepted' and cp==sp,'source/current exact accepted normalized/raw plan mismatch')
    g=git_inputs(root,i,git);check_compare(read,i,g['changedFiles'])
    sr=meta['sourceRun'];cr=meta['currentRun']
    descriptors=[a for a in named_artifacts(paginate(meta['artifactPages'],'artifacts'),i) if a['name'].startswith('product-draft-reuse-lane-')]
    records=[{'id':a['id'],'name':a['name'],'digest':a['digest']} for a in sorted(descriptors,key=lambda a:a['name'])]
    event_want={'schema':1,'kind':'independent-product-source-event','worker':'verifier','decision':'accepted','workflowId':WORKFLOW_ID,'sourceRun':sr['id'],'sourceAttempt':1,'pr':i['pr'],'head':i['head'],'base':i['base'],'checkout':i['checkout'],'tree':i['tree'],'eventBytesSha256':sha(source_event),'adaptivePlanSha256':sp['adaptivePlanSha256'],'planDigest':sp['acceptedPlanDigest'],'descriptors':records}
    event_review=owner_record(meta['issueComments'],SOURCE_EVENT_MARK,{'workflowId':WORKFLOW_ID,'sourceRun':sr['id']},event_want,time(sr['updated_at']),time(cr['created_at']))
    # Distinct exact API read after authenticated independently reviewed source event;
    # GitHub's historical run.pull_requests association SHA is never trusted.
    source_commit=read(ROOT+'/git/commits/'+source_id['checkout']);equal(validate_git_commit(source_commit,i),i['tree'],'source commit tree differs')
    shared={'repo':REPO,'target':TARGET,'workflowId':WORKFLOW_ID,**i,'attempt':1,'parents':[i['base'],i['head']],'workflowBlob':g['workflowBlob'],'selectorBlob':g['selectorBlob'],'risk':cp['risk'],'adaptivePlanSha256':cp['adaptivePlanSha256']}
    return {**meta,'current':{**shared,'run':cr['id'],'draft':False},'source':{**shared,'run':sr['id'],'draft':True},'sourceCommit':source_commit,'currentPlanAccepted':True,'sourcePlanAccepted':True,'currentAcceptedPlanDigest':cp['acceptedPlanDigest'],'sourceAcceptedPlanDigest':sp['acceptedPlanDigest'],'policyChange':False,'mode':'full','sourceEventReviewId':event_review,'gitInputs':g}
def assemble(meta,*,root,current_event,source_event,profiles,required_originals,source_immutable_digest,external_dependency_changed,accepted_policy,read=rest,git=raw_git):
    """profiles, required paths and immutable lineage proof come from independent current trusted policy/runner adapters.
    No source-owned profile/discovery or ledger self-approval. No default positive attestation.
    """
    x=source_context_inputs(meta,root=root,current_event=current_event,source_event=source_event,read=read,git=git)
    require(set(profiles)==PROFILES and set(required_originals)==PROFILES and digest(source_immutable_digest) and external_dependency_changed is False,'independent current profiles/immutable lineage proof absent')
    authority=x['gitInputs']
    # This is independently produced by the actual accepted policy/selector
    # adapters; raw body decision alone cannot establish accepted full scope.
    require(type(accepted_policy) is dict and set(accepted_policy)=={'source','current'},'independent accepted policy receipts missing')
    for role in ('source','current'):
        expected={'run':x[role]['run'],'checkout':x[role]['checkout'],'planDigest':x[role+'AcceptedPlanDigest'],'adaptivePlanSha256':x[role]['adaptivePlanSha256'],'risk':x[role]['risk'],'mode':'full','orderedSpecs':REGISTRY,'changedFilesDigest':authority['changedFilesDigest'],'selectorDigest':authority['selectorDigest'],'bindingHistory':'clear','accepted':True}
        equal(accepted_policy[role],expected,'independent accepted '+role+' full policy differs')
    for p,v in profiles.items():
        require(v['project']==p and v['currentRun']==x['current']['run'] and v['checkout']==x['current']['checkout'] and v['orderedSpecs']==REGISTRY,'current lane not fresh exact')
        for k in ('changedFiles','changedFilesDigest','selectorDigest','testsDigest','lockfileDigest'):equal(v[k],authority[k],'current lane input not independent exact git '+k)
        require(type(required_originals[p]) is list and required_originals[p] and len(set(required_originals[p]))==len(required_originals[p]) and all(safe_path(a) for a in required_originals[p]),'plan-required paths missing')
        require_tablet_originals(p,required_originals[p])
    x.update(profiles=profiles,requiredOriginals=required_originals,immutableSourceServingDigest=source_immutable_digest,externalDependencyChanged=external_dependency_changed)
    source_context(x) # validate raw adapter, no consumer artifact opening
    return x
def freshness(x,read=rest):
    # Recollect all mutable identity/history/jobs/artifact/ledger facts, no original bytes.
    new=collect_metadata(pr_number=x['current']['pr'],run_id=x['current']['run'],checkout_sha=x['current']['checkout'],read=read)
    equal(new['identity'],x['identity'],'current source identity moved')
    equal(compact(new['currentPullRequest']),compact(x['currentPullRequest']),'current accepted plan moved')
    for k in ('sourceRun','jobPages','artifactPages','issueComments','issueCommentCount','ledgerVersion'):
        equal(new[k],x[k],'source/ledger metadata drift')
    equal(run_core(new['currentRun'],True),run_core(x['currentRun'],True),'current run immutable identity moved')
    def hc(m):
        return sorted([{**run_core(r,r['id']==x['current']['run']),**({'association':association_snapshot(r)} if r['event']=='pull_request' and r['head_sha']==x['current']['head'] else {})} for r in paginate(m['historyPages'],'workflow_runs')],key=lambda r:r['id'])
    equal(hc(new),hc(x),'complete history drift')
    return True
def make_artifact_loader(x):
    """Authenticated gh client GET by independently verified artifact IDs, bounded BEFORE staging.
    No calls by default: caller invokes only inside explicitly requested independently validated current pipeline.
    """
    import tempfile
    from contextlib import contextmanager
    allowed={a['id']:a for a in named_artifacts(paginate(x['artifactPages'],'artifacts'),x['identity'])}
    @contextmanager
    def load(artifact_id,limit):
        require(safe_id(artifact_id) and artifact_id in allowed and type(limit) is int and 0<limit<=180*MIB,'unapproved artifact read')
        a=allowed[artifact_id];require(limit==a['size_in_bytes'],'descriptor/API size cap drift')
        args=['timeout','--signal=TERM','--kill-after=2s','90s','gh','api','--hostname','github.com','--method','GET',ROOT+'/actions/artifacts/'+str(artifact_id)+'/zip']
        proc=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        try:
            with tempfile.TemporaryFile() as f:
                h=hashlib.sha256();n=0
                while b:=proc.stdout.read(min(MIB,limit+1-n)):
                    n+=len(b);require(n<=limit,'artifact transport exceeded exact bound')
                    h.update(b);f.write(b)
                require(proc.wait(timeout=93)==0 and n==limit and 'sha256:'+h.hexdigest()==a['digest'],'artifact transport bytes/digest mismatch')
                f.seek(0);yield f
        finally:
            if proc.poll() is None:proc.kill();proc.wait()
    return load
def decide_verified(x,*,read=rest,opener=None):
    """No gate changes. Only local candidate after complete proofs AND fresh pre/post metadata."""
    try:
        freshness(x,read)
        result=decide(x,opener or make_artifact_loader(x))
        require(result['reuse'] is True,'consumer rejected')
        freshness(x,read)
        return result
    except Exception as e:return {'reuse':False,'reason':'trusted Product adapter/evidence unavailable','failureType':type(e).__name__}
