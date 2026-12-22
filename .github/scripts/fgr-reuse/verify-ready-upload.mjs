import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {ghRead} from './provenance-adapter/collect-rest.mjs';
import {verifySourceFreshness} from './source-freshness.mjs';
import {ghDownloadArtifact,readZipMembers} from './provenance-adapter/read-artifact.mjs';
const repo='ys2mm422yb-max/DungeonVeil',repoId=1290214151,target='fix/mobile-telegraphs-room-21-50-balance',workflow=313456184,workflowPath='.github/workflows/full-game-regression.yml',root='repos/'+repo;
const reusableProfiles=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
const cap=128*1024, limits={maxCompressed:256*1024,maxMembers:1,maxMemberBytes:cap,maxTotalUncompressed:cap,maxSelectedBytes:cap};
const sha1=s=>typeof s==='string'&&/^[a-f0-9]{40}$/.test(s);
const sha256=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=n=>Number.isSafeInteger(n)&&n>0;
const hash=b=>createHash('sha256').update(b).digest('hex');
const time=v=>typeof v==='string'?Date.parse(v):NaN;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const repository=r=>r?.id===repoId&&r.full_name===repo;
const need=v=>{if(!v)throw Error('reuse upload readback rejected')};
function prIdentity(p,{number,head,base,branch,checkout}){
 need(p?.number===number&&p.state==='open'&&p.draft===false&&p.merge_commit_sha===checkout&&repository(p.head?.repo)&&repository(p.base?.repo)&&p.head.sha===head&&p.base.sha===base&&p.head.ref===branch&&p.base.ref===target);
}
function runIdentity(r,{run,number,head,base,branch},now){
 need(r?.id===run&&r.workflow_id===workflow&&r.path===workflowPath&&r.event==='pull_request'&&r.run_attempt===1&&r.status==='in_progress'&&r.conclusion===null&&repository(r.repository)&&repository(r.head_repository)&&r.head_sha===head&&r.head_branch===branch&&time(r.created_at)<=now);
 need(Array.isArray(r.pull_requests)&&r.pull_requests.length===1);
 const p=r.pull_requests[0];
 need(p.number===number&&p.head?.sha===head&&p.base?.sha===base&&p.head?.ref===branch&&p.base?.ref===target&&p.head?.repo?.id===repoId&&p.base?.repo?.id===repoId);
 return r.created_at;
}
function artifactIdentity(a,{artifact,run,head,branch,project,digest,runCreated},now){
 need(a?.id===artifact&&a.name==='fgr-ready-reused-'+head+'-attempt-1-'+project&&a.digest===digest&&a.expired===false&&id(a.size_in_bytes)&&a.size_in_bytes<=limits.maxCompressed&&time(a.created_at)>=time(runCreated)&&time(a.created_at)<=now&&time(a.expires_at)>now&&time(a.expires_at)>time(a.created_at));
 const r=a.workflow_run;
 need(r?.id===run&&r.repository_id===repoId&&r.head_repository_id===repoId&&r.head_sha===head&&r.head_branch===branch);
 return [a.id,a.name,a.digest,a.size_in_bytes,a.created_at,a.expires_at,r.id,r.repository_id,r.head_repository_id,r.head_sha,r.head_branch];
}
export async function verifyReadyUpload({receiptBytes,artifactId,artifactDigest,runId,head,base,branch,prNumber,checkout,project,attempt,expectedBundleManifestDigest,githubRepository,githubEvent,githubRef,read=ghRead,download=ghDownloadArtifact,now=()=>Date.now()}){
 try{
  const artifact=Number(artifactId),run=Number(runId),number=Number(prNumber);
  const digest=sha256(artifactDigest)?'sha256:'+artifactDigest:artifactDigest;
  need(Buffer.isBuffer(receiptBytes)&&receiptBytes.length>0&&receiptBytes.length<=cap&&id(artifact)&&id(run)&&id(number)&&attempt===1&&sha1(head)&&sha1(base)&&sha1(checkout)&&typeof branch==='string'&&branch.length>0&&branch!==target&&branch!=='main'&&githubRepository===repo&&githubEvent==='pull_request'&&githubRef==='refs/pull/'+number+'/merge'&&/^sha256:[a-f0-9]{64}$/.test(digest??'')&&sha256(expectedBundleManifestDigest));
  const receipt=JSON.parse(receiptBytes.toString('utf8'));
  need(reusableProfiles.includes(project)&&receipt?.schema===2&&same(receipt.reusableProfiles,reusableProfiles)&&receipt.accepted===true&&receipt.kind==='fresh-ready-lane-assurance'&&receipt.currentRun===run&&id(receipt.sourceRun)&&receipt.sourceRun<run&&receipt.sourceAttempt===1&&receipt.project===project&&receipt.checkout===checkout&&sha1(receipt.tree)&&receipt.bundleManifestSha256===expectedBundleManifestDigest);
  const context={artifact,run,number,head,base,branch,checkout,project,digest};
  const endpoints={pr:root+'/pulls/'+number,run:root+'/actions/runs/'+run,artifact:root+'/actions/artifacts/'+artifact,commit:root+'/git/commits/'+checkout};
  prIdentity(await read(endpoints.pr),context);
  context.runCreated=runIdentity(await read(endpoints.run),context,now());
  const c=await read(endpoints.commit);
  need(c?.sha===checkout&&c.tree?.sha===receipt.tree&&same(c.parents?.map(p=>p.sha),[base,head]));
  const first=artifactIdentity(await read(endpoints.artifact),context,now());
  const zip=await download(artifact,limits.maxCompressed);
  need(Buffer.isBuffer(zip)&&zip.length===first[3]&&'sha256:'+hash(zip)===digest);
  const files=readZipMembers(zip,['receipt.json'],limits,true);
  need(Buffer.isBuffer(files['receipt.json'])&&files['receipt.json'].equals(receiptBytes));
  const last=artifactIdentity(await read(endpoints.artifact),context,now());
  need(same(first,last)&&runIdentity(await read(endpoints.run),context,now())===context.runCreated);
  prIdentity(await read(endpoints.pr),context);
  need(await verifySourceFreshness({snapshot:receipt.sourceFreshness,receipt,context,read,now}));
  need(time(last[5])>now());
  return true;
 }catch{return false}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const receiptBytes=await fs.readFile(process.argv[2]),event=JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH,'utf8')),p=event.pull_request;
  if(p?.draft!==false||p.base?.ref!==target||!repository(p.head?.repo)||!repository(p.base?.repo))throw Error('not exact Ready event');
  if(!await verifyReadyUpload({receiptBytes,artifactId:process.env.ASSURANCE_ARTIFACT_ID,artifactDigest:process.env.ASSURANCE_ARTIFACT_DIGEST,runId:process.env.GITHUB_RUN_ID,head:p.head.sha,base:p.base.sha,branch:p.head.ref,prNumber:p.number,checkout:process.env.GITHUB_SHA,project:process.env.BROWSER_PROJECT,attempt:Number(process.env.GITHUB_RUN_ATTEMPT),expectedBundleManifestDigest:process.env.EXPECTED_BUNDLE_MANIFEST_DIGEST,githubRepository:process.env.GITHUB_REPOSITORY,githubEvent:process.env.GITHUB_EVENT_NAME,githubRef:process.env.GITHUB_REF}))throw Error('not verified');
  await fs.appendFile(process.env.GITHUB_OUTPUT,'reuse=accepted\n');
 }catch{console.error('Reuse assurance not committed; run ordinary test.');process.exitCode=1}
}
