import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const REPO='ys2mm422yb-max/DungeonVeil', REPO_ID=1290214151, BASE='fix/mobile-telegraphs-room-21-50-balance', WORKFLOW_ID=313456184;
const WORKFLOW_PATH='.github/workflows/full-game-regression.yml';
const SHA=/^[0-9a-f]{40}$/, DIGEST=/^sha256:[0-9a-f]{64}$/;
const need=(b,msg)=>assert(b,msg);
const safeId=n=>Number.isSafeInteger(n)&&n>0;
const date=s=>{need(typeof s==='string'&&Number.isFinite(Date.parse(s)),'bad timestamp');return Date.parse(s)};
const repo=r=>r?.id===REPO_ID&&r?.full_name===REPO;
const hash=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
// Only accept raw, fully paginated authenticated response envelopes. The projected
// connector response lacks total_count and required fields, and must fail closed.
export function completePages(pages,key){
 need(Array.isArray(pages)&&pages.length>0,`${key}: missing pages`);
 const total=pages[0]?.total_count;need(Number.isSafeInteger(total)&&total>=0&&total<1000,`${key}: incomplete/overlarge history`);
 const rows=[];for(const p of pages){need(p?.total_count===total&&Array.isArray(p[key])&&p[key].length<=100,`${key}: malformed page`); rows.push(...p[key]);}
 need(rows.length===total&&new Set(rows.map(r=>r.id)).size===total&&rows.every(r=>safeId(r.id)),`${key}: missing/duplicate rows`);return rows;
}
function exactPrAssociation(run,w,isCurrent=false){
 need(run.event==='pull_request'&&run.workflow_id===WORKFLOW_ID&&run.path===WORKFLOW_PATH,'wrong source event/workflow');
 need(repo(run.repository)&&repo(run.head_repository),'fork/wrong repository');
 need(run.head_sha===w.head&&run.head_branch===w.branch,'wrong head/branch');
 need(Array.isArray(run.pull_requests)&&run.pull_requests.length===1,'ambiguous PR association');
 const p=run.pull_requests[0];need(p.number===w.pr&&p.head?.ref===w.branch&&p.head?.repo?.id===REPO_ID,'wrong source PR head association');
 need(p.base?.ref===BASE&&p.base?.repo?.id===REPO_ID,'wrong source PR base association');
 // GitHub updates historical run.pull_requests association SHAs when the PR moves.
 // Historical association drift is conservatively denied by all eligible
 // same-head callers, in addition to immutable run and original proof.
 if(isCurrent)need(p.head?.sha===w.head&&p.base?.sha===w.base,'current PR association moved');
 need(run.run_attempt===1,'run retry/unknown attempt');
}
function relevantRunFields(r,pending=false){
 // List-vs-single REST representations can contain different mutable URLs,
 // actor/display metadata and current progress timestamps. Compare only the
 // exact immutable execution identity plus source completion state/time.
 const association=r.pull_requests?.map(p=>({number:p.number,headRef:p.head?.ref,headRepo:p.head?.repo?.id,baseRef:p.base?.ref,baseRepo:p.base?.repo?.id}));
 return {id:r.id,workflow_id:r.workflow_id,path:r.path,head_sha:r.head_sha,head_branch:r.head_branch,event:r.event,run_attempt:r.run_attempt,created_at:r.created_at,repository:{id:r.repository?.id,full_name:r.repository?.full_name},head_repository:{id:r.head_repository?.id,full_name:r.head_repository?.full_name},association,...(pending?{}:{status:r.status,conclusion:r.conclusion,updated_at:r.updated_at})};
}
function exactCommit(c,w){
 need(c?.sha===w.checkout&&c.tree?.sha===w.tree,'wrong synthetic checkout/tree');
 assert.deepEqual(c.parents?.map(p=>p.sha),[w.base,w.head],'wrong synthetic parent order');
}
export function validate(x){
 const w=x.expected;need(w&&safeId(w.pr)&&safeId(w.currentRun)&&safeId(w.sourceRun)&&w.currentRun!==w.sourceRun,'invalid run selection');
 need([w.base,w.head,w.checkout,w.tree].every(s=>SHA.test(s))&&typeof w.branch==='string','invalid exact identity');
 const p=x.currentPullRequest;
 need(p?.number===w.pr&&p.state==='open'&&p.draft===false&&p.merge_commit_sha===w.checkout,'current PR not open Ready/exact merge');
 need(p.head?.sha===w.head&&p.head?.ref===w.branch&&repo(p.head?.repo)&&p.base?.sha===w.base&&p.base?.ref===BASE&&repo(p.base?.repo),'current PR head/base/repo drift');
 const now=date(x.now),s=x.sourceRun,c=x.currentRun;
 need(s?.id===w.sourceRun&&c?.id===w.currentRun&&s.id<c.id,'source must be earlier distinct run');
 exactPrAssociation(s,w,true);exactPrAssociation(c,w,true);
 need(s.status==='completed'&&s.conclusion==='success','source not completed successful');
 need(['queued','in_progress'].includes(c.status)&&c.conclusion===null,'current verifier not pending');
 need(date(s.created_at)<=date(s.updated_at)&&date(s.updated_at)<date(c.created_at)&&date(c.created_at)<=now,'stale/future source timing');
 exactCommit(x.sourceCommit,w);exactCommit(x.currentCommit,w);
 const plans=[x.sourcePlan,x.currentPlan];
 for(const [i,p] of plans.entries()){
  need(p?.schema_version===1&&p.event_name==='pull_request'&&p.head_sha===w.head&&p.base_sha===w.base&&p.draft===(i===0),'wrong exact plan');
  need(p.adaptive_plan?.status==='valid'&&['low','medium','high'].includes(p.adaptive_plan.risk),'critical/unknown risk: full checks required');
  need(p.binding_history?.status==='clear'&&Array.isArray(p.binding_history.conclusions)&&p.binding_history.conclusions.every(v=>v==='success'),'binding history present/unknown');
  need(p.resolved_mode==='full'&&p.requested_mode==='full'&&Array.isArray(p.changed_files)&&p.changed_files.length===p.changed_file_count&&p.changed_files.length>0&&SHA.test(w.head),'invalid full plan selection');
  need(p.changed_files.every(f=>typeof f==='string'&&f===f.trim()&&f.length>0&&!f.startsWith('/')&&!f.includes('../'))&&new Set(p.changed_files).size===p.changed_files.length,'unsafe/duplicate paths');
  assert.deepEqual(p.changed_files,[...p.changed_files].sort(),'uncanonical paths');
  assert.deepEqual(p.changed_files,w.changedFiles,'trusted exact git diff mismatch');
  need(p.changed_files_sha256===createHash('sha256').update(p.changed_files.join('\n')+'\n').digest('hex'),'bad changed-files digest');
  need(!p.changed_files.some(f=>/^\.github\/|^docs\/ADAPTIVE_TEST_POLICY\.md$|^scripts\/validate-adaptive-test-plan\.mjs$/.test(f)),'workflow/policy change ineligible');
 }
 assert.deepEqual(plans[0].changed_files,plans[1].changed_files,'changed-files drift');
 assert.deepEqual(plans[0].adaptive_plan,plans[1].adaptive_plan,'adaptive-plan drift');
 need(plans[0].changed_files_sha256===plans[1].changed_files_sha256&&/^[a-f0-9]{64}$/.test(plans[0].changed_files_sha256),'changed-files digest drift');
 // The caller must compute full normalized plan digests from current accepted
 // task acceptance/criteria/scope, not rely on the v1 selection receipt alone.
 need(DIGEST.test(x.sourceAcceptedPlanDigest)&&x.sourceAcceptedPlanDigest===x.currentAcceptedPlanDigest,'accepted plan differs or missing');
 need(x.historyQuery?.workflowId===WORKFLOW_ID&&x.historyQuery?.branch===w.branch&&x.historyQuery?.allEvents===true,'history query incomplete');
 // A relevant failed cross-PR/blob lineage is sourced separately from the trusted
 // gate/history review, not from arbitrary PR-body claims. No proof = no reuse.
 need(x.lineageReview?.status==='clear'&&DIGEST.test(x.lineageReview?.digest),'binding lineage unknown/red');
 const runs=completePages(x.historyPages,'workflow_runs');
 for(const r of runs){
  need(r.workflow_id===WORKFLOW_ID&&repo(r.repository)&&repo(r.head_repository)&&r.head_branch===w.branch,'foreign/incomplete history row');
  if(r.id===c.id){exactPrAssociation(r,w,true);need(['queued','in_progress'].includes(r.status)&&r.conclusion===null&&date(r.updated_at)>=date(r.created_at) ,'current history row no longer pending');assert.deepEqual(relevantRunFields(r,true),relevantRunFields(c,true),'current run immutable metadata drift');continue;}
  need(r.status==='completed'&&r.conclusion==='success','prior binding red, incomplete or cancelled run');
  need(r.run_attempt===1,'historical retry');
  need(r.id<c.id&&date(r.created_at)<=date(r.updated_at)&&date(r.updated_at)<date(c.created_at),'invalid prior chronology');
  if(r.event==='pull_request'&&r.head_sha===w.head)exactPrAssociation(r,w,true);
  if(r.id===s.id){exactPrAssociation(r,w,true);assert.deepEqual(relevantRunFields(r),relevantRunFields(s),'source run immutable metadata drift');}
 }
 need(runs.some(r=>r.id===s.id)&&runs.some(r=>r.id===c.id),'source/current missing from history');
 const jobs=completePages(x.sourceJobPages,'jobs');
 const required=['fgr-plan','static-regression','browser-regression (iphone-webkit, webkit)','browser-regression (android-chromium, chromium)','browser-regression (ipad-portrait-webkit, webkit)','browser-regression (android-tablet-chromium, chromium)'];
 for(const name of required){const hits=jobs.filter(j=>j.name===name);need(hits.length===1,'required source job absent/ambiguous: '+name);const j=hits[0];need(j.run_id===s.id&&j.run_attempt===1&&j.head_sha===w.head&&j.status==='completed'&&j.conclusion==='success','source job not exact successful: '+name);}
 const arts=completePages(x.sourceArtifactPages,'artifacts');
 const profiles=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
 const extra=x.additionalRequiredArtifactNames??[];
 // Additional original evidence (e.g. plan-selected WebKit media) is derived
 // from the trusted accepted plan, never from untrusted PR-body artifact hints.
 need(Array.isArray(extra)&&extra.every(n=>typeof n==='string'&&/^[a-zA-Z0-9._-]{1,240}$/.test(n)),'invalid plan-selected artifact names');
 const names=['full-game-regression-selection-'+w.head,'dungeon-veil-pages-build-'+w.checkout,...profiles.map(p=>'full-game-regression-results-'+p),...['android-chromium'].flatMap(p=>['proof','video'].map(kind=>'player-death-success-'+kind+'-'+w.head+'-'+p)),...profiles.map(p=>'fgr-draft-reuse-lane-'+w.head+'-attempt-1-'+p),...extra];
 need(new Set(names).size===names.length,'duplicate required artifact name');
 need(Array.isArray(x.expectedArtifacts)&&x.expectedArtifacts.length===names.length,'missing expected artifact claims');
 const matched=[];
 for(const name of names){const candidate=arts.filter(a=>a.name===name),claims=x.expectedArtifacts.filter(a=>a.name===name);need(candidate.length===1&&claims.length===1,'artifact absent/ambiguous '+name);const a=candidate[0],claim=claims[0];
  need(a.id===claim.id&&DIGEST.test(a.digest)&&a.digest===claim.digest&&a.expired===false,'wrong digest/id/expired '+name);
  need(date(a.expires_at)>now&&date(a.created_at)>=date(s.created_at)&&date(a.created_at)<=date(s.updated_at),'artifact time mismatch '+name);
  const ar=a.workflow_run;need(ar?.id===s.id&&ar.repository_id===REPO_ID&&ar.head_repository_id===REPO_ID&&ar.head_branch===w.branch&&ar.head_sha===w.head,'artifact not source run '+name);
  // claim.sha256Verified is not a PR-controlled input: caller must hash downloaded
  // original ZIP bytes and bind this trusted digest; metadata alone cannot pass.
  need(claim.downloadedZipDigest===a.digest,'artifact bytes not verified '+name);
  matched.push({id:a.id,name,digest:a.digest});
 }
 return {version:2,kind:'metadata-eligible-only',reusableProfiles:profiles,sourceRun:s.id,currentRun:c.id,sourceAttempt:1,repo:REPO,pr:w.pr,head:w.head,base:w.base,checkout:w.checkout,tree:w.tree,artifacts:matched,metadataDigest:hash(JSON.stringify({s,c,jobs,matched}))};
}
