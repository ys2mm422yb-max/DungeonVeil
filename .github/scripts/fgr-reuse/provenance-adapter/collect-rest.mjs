import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {completePages} from './validate.mjs';
const REPO='ys2mm422yb-max/DungeonVeil', REPO_ID=1290214151, BASE='fix/mobile-telegraphs-room-21-50-balance', WORKFLOW_ID=313456184;
const WORKFLOW_PATH='.github/workflows/full-game-regression.yml';
const ROOT=`repos/${REPO}`;
const SHA=/^[a-f0-9]{40}$/;
const need=(condition,message)=>assert(condition,message);
const validId=n=>Number.isSafeInteger(n)&&n>0;
const repo=r=>r?.id===REPO_ID&&r?.full_name===REPO;
const validSha=s=>typeof s==='string'&&SHA.test(s);
const date=s=>{need(typeof s==='string'&&Number.isFinite(Date.parse(s)),'missing/invalid API timestamp');return Date.parse(s)};
function asNumber(s,label){need(/^\d+$/.test(String(s)),`invalid ${label}`);const n=Number(s);need(validId(n),`invalid ${label}`);return n;}
// All endpoint construction is internal, URLs cannot be supplied by PR content.
// This helper intentionally captures/sanitizes subprocess errors and never prints
// request headers, environment, GH_TOKEN, raw error output or HTML/API bodies.
export function ghRead(endpoint,{paginate=false}={}){
 need((endpoint===ROOT||endpoint.startsWith(ROOT+'/'))&&!endpoint.includes('\n'),'outside repository');
 const args=['api','--method','GET','--header','Accept: application/vnd.github+json','--header','X-GitHub-Api-Version: 2022-11-28'];
 if(paginate)args.push('--paginate','--slurp');args.push(endpoint);
 try{return JSON.parse(execFileSync('gh',args,{encoding:'utf8',maxBuffer:24*1024*1024,timeout:60000,stdio:['ignore','pipe','pipe']}));}
 catch{throw Error('GitHub REST read failed or returned invalid JSON: '+endpoint.split('?')[0]);}
}
function identity(r,pending=false){return {id:r.id,head_sha:r.head_sha,head_branch:r.head_branch,workflow_id:r.workflow_id,path:r.path,run_attempt:r.run_attempt,event:r.event,created_at:r.created_at,repository_id:r.repository?.id,head_repository_id:r.head_repository?.id,association:r.pull_requests?.map(p=>({number:p.number,headRef:p.head?.ref,headRepo:p.head?.repo?.id,baseRef:p.base?.ref,baseRepo:p.base?.repo?.id})),...(pending?{}:{status:r.status,conclusion:r.conclusion,updated_at:r.updated_at})};}
function checkPr(p,number){
 need(p?.number===number&&p.state==='open'&&p.draft===false,'current PR not open Ready');
 need(repo(p.head?.repo)&&repo(p.base?.repo)&&p.base?.ref===BASE,'wrong current PR repo/base');
 need(validSha(p.head?.sha)&&validSha(p.base?.sha)&&validSha(p.merge_commit_sha),'missing exact PR head/base/merge');
 need(typeof p.head.ref==='string'&&p.head.ref.length>0&&p.head.ref!==BASE&&p.head.ref!=='main','invalid working branch');
}
function checkRun(r,p,id){
 need(r?.id===id&&r.workflow_id===WORKFLOW_ID&&r.path===WORKFLOW_PATH&&r.event==='pull_request','wrong PR workflow run');
 need(repo(r.repository)&&repo(r.head_repository)&&r.head_sha===p.head.sha&&r.head_branch===p.head.ref,'wrong run repo/head');
 need(r.run_attempt===1,'run retry forbidden');
 need(Array.isArray(r.pull_requests)&&r.pull_requests.length===1,'ambiguous run PR association');
 const a=r.pull_requests[0];need(a.number===p.number&&a.head?.ref===p.head.ref&&a.head?.repo?.id===REPO_ID&&a.base?.ref===BASE&&a.base?.repo?.id===REPO_ID&&a.head?.sha===p.head.sha&&a.base?.sha===p.base.sha,'wrong run PR association');
}
function checkCommit(c,p){need(c?.sha===p.merge_commit_sha&&validSha(c.tree?.sha),'missing exact synthetic checkout/tree');assert.deepEqual(c.parents?.map(x=>x.sha),[p.base.sha,p.head.sha],'wrong synthetic merge parent pair');}
function compactPr(p){return {number:p.number,state:p.state,draft:p.draft,merge_commit_sha:p.merge_commit_sha,head:{sha:p.head.sha,ref:p.head.ref,repo:{id:p.head.repo.id,full_name:p.head.repo.full_name}},base:{sha:p.base.sha,ref:p.base.ref,repo:{id:p.base.repo.id,full_name:p.base.repo.full_name}}};}
// Source selection is based on complete trusted repository history. Never use a
// source run ID from the PR body. Any endpoint/pagination/identity uncertainty
// throws, so caller runs ordinary full regression instead. Metadata alone does
// not make a release eligible and no artifact bytes are downloaded here.
export async function collectReadyReuse({prNumber,currentRunId,checkoutSha,read=ghRead,now=new Date().toISOString()}){
 const pr=asNumber(prNumber,'PR number'),runId=asNumber(currentRunId,'current run ID');need(validSha(checkoutSha),'missing trusted checkout SHA');date(now);
 const currentPullRequest=await read(`${ROOT}/pulls/${pr}`);checkPr(currentPullRequest,pr);
 need(currentPullRequest.merge_commit_sha===checkoutSha,'live PR merge differs from trusted checkout');
 const currentRun=await read(`${ROOT}/actions/runs/${runId}`);checkRun(currentRun,currentPullRequest,runId);
 need(['queued','in_progress'].includes(currentRun.status)&&currentRun.conclusion===null,'current run not pending');
 need(date(currentRun.created_at)<=date(now),'current run in future');
 const branch=currentPullRequest.head.ref;
 const historyEndpoint=`${ROOT}/actions/workflows/${WORKFLOW_ID}/runs?branch=${encodeURIComponent(branch)}&per_page=100`;
 const historyPages=await read(historyEndpoint,{paginate:true});const history=completePages(historyPages,'workflow_runs');
 const currentEntries=history.filter(r=>r.id===runId);need(currentEntries.length===1,'current run missing from complete history');checkRun(currentEntries[0],currentPullRequest,runId);need(['queued','in_progress'].includes(currentEntries[0].status)&&currentEntries[0].conclusion===null&&date(currentEntries[0].updated_at)>=date(currentEntries[0].created_at) ,'current history row no longer pending');assert.deepEqual(identity(currentEntries[0],true),identity(currentRun,true),'current immutable run drift between API reads');
 // All events are queried. A historical push red, prior failed/cancelled PR or
 // unevaluable lineage is never converted into a success. Additional cross-PR
 // blob lineage review is still required by validate.mjs.
 for(const row of history){
  need(row.workflow_id===WORKFLOW_ID&&repo(row.repository)&&repo(row.head_repository)&&row.head_branch===branch,'foreign/incomplete history row');
  if(row.id===runId)continue;
  need(row.status==='completed'&&row.conclusion==='success'&&row.run_attempt===1,'binding failure/unknown/retry in branch history');
  need(row.id<runId&&date(row.created_at)<=date(row.updated_at)&&date(row.updated_at)<date(currentRun.created_at),'invalid prior chronology');
  if(row.event==='pull_request'&&row.head_sha===currentPullRequest.head.sha)checkRun(row,currentPullRequest,row.id);
 }
 const candidates=history.filter(r=>r.id!==runId&&r.id<runId&&r.event==='pull_request'&&r.head_sha===currentPullRequest.head.sha&&r.run_attempt===1&&r.status==='completed'&&r.conclusion==='success'&&date(r.updated_at)<date(currentRun.created_at)&&Array.isArray(r.pull_requests)&&r.pull_requests.length===1&&r.pull_requests[0].number===pr);
 need(candidates.length===1,'no unique prior successful exact-head candidate');
 const sourceRun=await read(`${ROOT}/actions/runs/${candidates[0].id}`);checkRun(sourceRun,currentPullRequest,candidates[0].id);assert.deepEqual(identity(sourceRun),identity(candidates[0]),'source run drift');
 need(sourceRun.status==='completed'&&sourceRun.conclusion==='success'&&date(sourceRun.updated_at)<date(currentRun.created_at),'source no longer earlier successful');
 const sourceJobPages=await read(`${ROOT}/actions/runs/${sourceRun.id}/attempts/1/jobs?per_page=100`,{paginate:true});const jobs=completePages(sourceJobPages,'jobs');
 need(jobs.every(j=>j.run_id===sourceRun.id&&j.run_attempt===1&&j.head_sha===currentPullRequest.head.sha),'job provenance drift');
 const sourceArtifactPages=await read(`${ROOT}/actions/runs/${sourceRun.id}/artifacts?per_page=100`,{paginate:true});const artifacts=completePages(sourceArtifactPages,'artifacts');
 need(artifacts.every(a=>a.workflow_run?.id===sourceRun.id&&a.workflow_run?.repository_id===REPO_ID&&a.workflow_run?.head_repository_id===REPO_ID&&a.workflow_run?.head_sha===currentPullRequest.head.sha),'artifact provenance drift');
 const currentCommit=await read(`${ROOT}/git/commits/${checkoutSha}`);checkCommit(currentCommit,currentPullRequest);
 // The immutable producer receipt must independently name the same checkout.
 // Do not infer the original producer checkout solely from current PR or the
 // mutable association. Caller validates the downloaded receipt and uses this
 // helper below to fetch/verify the source commit separately.
 const finalPr=await read(`${ROOT}/pulls/${pr}`);checkPr(finalPr,pr);assert.deepEqual(compactPr(finalPr),compactPr(currentPullRequest),'PR moved while collecting');
 return {version:1,kind:'raw-metadata-candidate-not-admission',now,currentPullRequest:finalPr,currentRun,sourceRun,currentCommit,historyQuery:{workflowId:WORKFLOW_ID,branch,allEvents:true},historyPages,sourceJobPages,sourceArtifactPages,expected:{pr,head:finalPr.head.sha,base:finalPr.base.sha,checkout:checkoutSha,tree:currentCommit.tree.sha,branch,currentRun:runId,sourceRun:sourceRun.id}};
}
// Must be called only after an original producer receipt is downloaded and
// checked. An exact matching synthetic SHA is intentionally required initially.
export async function collectSourceCommit(candidate,producerCheckout,{read=ghRead}={}){
 need(candidate?.kind==='raw-metadata-candidate-not-admission'&&validSha(producerCheckout)&&producerCheckout===candidate.expected.checkout,'producer checkout missing/differs');
 const c=await read(`${ROOT}/git/commits/${producerCheckout}`);checkCommit(c,candidate.currentPullRequest);need(c.tree.sha===candidate.expected.tree,'producer tree differs');return c;
}
