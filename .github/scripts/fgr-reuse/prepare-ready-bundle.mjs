import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {collectReadyReuse,collectSourceCommit,ghRead} from './provenance-adapter/collect-rest.mjs';
import {readArtifactMembers,futureFgrProofMembers} from './provenance-adapter/read-artifact.mjs';
import {completePages,validate} from './provenance-adapter/validate.mjs';
import {downloadAndVerifyBuild,validateBuildArtifact} from './verify-source-build-stream.mjs';
import {normalizedPlanDigest} from './normalized-plan-digest.mjs';
import {createLaneReceipt} from './create-lane-receipt.mjs';
import {readExactReview} from './review-record.mjs';
import {makeSourceFreshness} from './source-freshness.mjs';
const REPO='ys2mm422yb-max/DungeonVeil',ROOT=`repos/${REPO}`,REPO_ID=1290214151,OWNER_ID=300157794,ISSUE='https://api.github.com/repos/'+REPO+'/issues/481';
const PROFILES=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
const LINEAGE_MARKER='<!-- dungeon-veil-reuse-lineage:v1 -->';
const DIGEST=/^[a-f0-9]{64}$/,PREFIXED=/^sha256:[a-f0-9]{64}$/;
const need=(b,msg)=>assert(b,msg);
const hash=b=>createHash('sha256').update(b).digest('hex');
const parse=b=>JSON.parse(b.toString('utf8'));
const canonical=o=>Array.isArray(o)?o.map(canonical):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])])):o;
const same=(a,b)=>assert.deepEqual(canonical(a),canonical(b));
const validId=n=>Number.isSafeInteger(n)&&n>0;
const time=s=>typeof s==='string'?Date.parse(s):NaN;
const claim=a=>({id:a.id,name:a.name,digest:a.digest});
function compactIssue(i){need(i?.number===481&&i.url===ISSUE&&validId(i.id)&&Number.isSafeInteger(i.comments)&&i.comments>=0&&i.comments<=5000&&Number.isFinite(time(i.updated_at)),'issue ledger unavailable');return {id:i.id,number:i.number,comments:i.comments,updated_at:i.updated_at};}
function compactComment(c){return {id:c.id,issue_url:c.issue_url,author_association:c.author_association,user:{id:c.user?.id,login:c.user?.login,type:c.user?.type},created_at:c.created_at,updated_at:c.updated_at,bodyDigest:hash(c.body??'')};}
function ownerAuthored(c,owner){return c?.issue_url===ISSUE&&c.user?.id===owner.id&&c.user?.login===owner.login&&c.user?.type==='User'&&c.author_association==='OWNER'&&validId(c.id);}
function ownerComment(c,owner){return ownerAuthored(c,owner)&&c.created_at===c.updated_at&&Number.isFinite(time(c.created_at));}
// Issue comments endpoint returns arrays, not total_count. Count and issue
// metadata must be stable before/after complete pagination; no 'since' filter.
export async function collectOwnerLedger(read=ghRead){
 const repo=await read(ROOT);need(repo?.id===REPO_ID&&repo.full_name===REPO&&repo.owner?.id===OWNER_ID&&typeof repo.owner.login==='string','owner identity unavailable');
 const first=compactIssue(await read(`${ROOT}/issues/481`));
 const pages=await read(`${ROOT}/issues/481/comments?per_page=100`,{paginate:true});
 need(Array.isArray(pages)&&pages.length>0&&pages.every((p,i)=>Array.isArray(p)&&p.length<=100&&(i===pages.length-1||p.length===100)),'incomplete issue comment pagination');
 const rows=pages.flat();need(rows.length===first.comments&&new Set(rows.map(c=>c.id)).size===rows.length&&rows.every(c=>validId(c.id)&&c.issue_url===ISSUE),'missing/duplicate issue comments');
 same(first,compactIssue(await read(`${ROOT}/issues/481`)));
 return {owner:repo.owner,issue:first,comments:rows.filter(c=>ownerAuthored(c,repo.owner))};
}
async function recheckComment(ledger,id,read){
 const matches=ledger.comments.filter(c=>c.id===id);need(matches.length===1,'review record absent/ambiguous');
 const fresh=await read(`${ROOT}/issues/comments/${id}`);need(ownerComment(fresh,ledger.owner),'review author differs');same(compactComment(fresh),compactComment(matches[0]));return fresh;
}
// Explicit separate cross-PR/blob history and external-dependency disposition.
// This schema is not supplied from PR text. Unknown/absent review denies reuse.
export async function readClearLineage(ledger,candidate,planDigest,read=ghRead){
 const expected=candidate.expected,s=candidate.sourceRun,c=candidate.currentRun;
 const records=[];
 for(const row of ledger.comments){
  if(typeof row.body!=='string'||!row.body.startsWith(LINEAGE_MARKER+'\n'))continue;
  let r;try{r=JSON.parse(row.body.slice(LINEAGE_MARKER.length+1));}catch{continue;}
  if(r?.pr!==expected.pr||r.sourceRun!==s.id)continue;
  need(ownerComment(row,ledger.owner)&&time(s.updated_at)<time(row.created_at)&&time(row.created_at)<time(c.created_at),'lineage review edited or time not strictly between source and Ready');
  need(r.schema===1&&r.kind==='independent-reuse-lineage-review'&&r.worker==='verifier'&&r.sourceAttempt===1&&r.head===expected.head&&r.base===expected.base&&r.checkout===expected.checkout&&r.tree===expected.tree&&r.planDigest===planDigest,'contradictory matching lineage review');
  records.push({r,row});
 }
 need(records.length===1,'lineage review absent/ambiguous');const {r,row}=records[0];
 need(r.decision==='clear'&&r.externalDependencyChanged===false&&DIGEST.test(r.lineageEvidenceDigest)&&Array.isArray(r.additionalArtifacts),'lineage review red/unknown');
 for(const a of r.additionalArtifacts){need(validId(a.id)&&typeof a.name==='string'&&/^[a-zA-Z0-9._-]{1,240}$/.test(a.name)&&PREFIXED.test(a.digest)&&Array.isArray(a.members)&&a.members.length>0&&a.members.every(m=>typeof m==='string'&&m.length>0),'bad explicit additional original schema');}
 need(new Set(r.additionalArtifacts.map(a=>a.name)).size===r.additionalArtifacts.length,'duplicate additional original');
 const fresh=await recheckComment(ledger,row.id,read);
 return {status:'clear',digest:'sha256:'+hash(fresh.body),record:r,commentId:fresh.id};
}
export async function terminalCheck(evidence,video,source,project,helperUrl=new URL('../fgr-terminal-proof.mjs',import.meta.url)){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'fgr-reuse-terminal-'));
 try{
  const dirs=[];for(const [kind,members] of [['evidence',evidence],['video',video]]){const dir=path.join(tmp,kind);await fs.mkdir(dir,{mode:0o700});dirs.push(dir);for(const [name,b] of Object.entries(members)){need(name===path.basename(name),'unexpected terminal member path');await fs.writeFile(path.join(dir,name),b,{mode:0o600,flag:'wx'});}}
  const {verifyTerminal}=await import(helperUrl);
  verifyTerminal({evidence:dirs[0],video:dirs[1],authority:{parents:source.parents,checkout:source.checkout,run:source.runId,attempt:source.attempt,project},project});
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
}
export async function partitionCheck(parts,report,source,helperPath=fileURLToPath(new URL('../fgr-chapter-first/merge-fgr-parts.mjs',import.meta.url))){
 // The historical merge helper is CLI-oriented and has a top-level argv branch.
 // Do not import it into this CLI: invoke the exact repository implementation
 // in a private directory with the verified historical producer event identity.
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'fgr-reuse-partition-'));
 try{
  const names=['canonical.json','01-chapter.json','02-rest.json'];
  for(const name of names)await fs.writeFile(path.join(tmp,name),parts[name],{mode:0o600,flag:'wx'});
  const eventPath=path.join(tmp,'historical-event.json'),out=path.join(tmp,'merged.json');
  await fs.writeFile(eventPath,JSON.stringify({pull_request:{number:source.pr,base:{sha:source.base},head:{sha:source.head},draft:true}}),{mode:0o600,flag:'wx'});
  execFileSync(process.execPath,[helperPath,...names.map(n=>path.join(tmp,n)),out],{env:{...process.env,GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'pull_request',GITHUB_EVENT_PATH:eventPath,GITHUB_REPOSITORY:REPO,GITHUB_SERVER_URL:'https://github.com',GITHUB_SHA:source.checkout,GITHUB_RUN_ID:String(source.runId),GITHUB_RUN_ATTEMPT:String(source.attempt)},stdio:['ignore','pipe','pipe'],maxBuffer:1024*1024,timeout:30000});
  const merged=parse(await fs.readFile(out));same(merged,parse(report));
  for(const name of ['chapter-last-run.json','complement-last-run.json']){const r=parse(parts[name]);need(r.status==='passed'&&Array.isArray(r.failedTests)&&r.failedTests.length===0,'partition marker not successful');}
  need(merged.errors.length===0&&merged.stats.unexpected===0&&merged.stats.flaky===0,'partition report not green');
 }finally{await fs.rm(tmp,{recursive:true,force:true});}
}
function exactGitFiles(root,w){
 const git=args=>execFileSync('git',['-C',root,...args],{encoding:'utf8',maxBuffer:20*1024*1024,timeout:10000});
 need(git(['rev-parse','HEAD']).trim()===w.checkout&&git(['rev-parse','HEAD^{tree}']).trim()===w.tree,'current git checkout drift');
 same(git(['show','-s','--format=%P','HEAD']).trim().split(/\s+/),[w.base,w.head]);
 return git(['diff','--name-only',`${w.base}...${w.head}`]).split('\n').map(s=>s.trim()).filter(Boolean).sort();
}
function findArtifact(rows,name){const hits=rows.filter(a=>a.name===name);need(hits.length===1,'missing or ambiguous required artifact');return hits[0];}
function exactReadResult(a,r,members){need(r?.id===a.id&&r.name===a.name&&r.downloadedZipDigest===a.digest,'artifact reader result identity drift');same(Object.keys(r.members).sort(),[...members].sort());need(members.every(m=>Buffer.isBuffer(r.members[m])),'artifact members missing');return r.members;}
function assertProducer(p,w,project,planDigest,buildArtifact){
 const s=p?.source;need(p?.schema===1&&p.kind==='draft-lane-producer-receipt'&&s?.project===project&&s.pr===w.pr&&s.runId===w.sourceRun&&s.attempt===1&&s.head===w.head&&s.base===w.base&&s.checkout===w.checkout&&s.tree===w.tree&&s.planDigest===planDigest,'producer exact source identity mismatch');
 need(p.build?.artifactId===buildArtifact.id&&p.build?.artifactDigest===buildArtifact.digest,'producer build identity mismatch');
}
const reportMember='home/runner/work/DungeonVeil/DungeonVeil/artifacts/dungeon-rpg/test-results/full-game-results.json';
// Orchestrates only verified source originals. Current lane still independently
// checks fresh build, runner and discovery before deciding reuse or full test.
export async function prepareReadyBundle({root,out,event,currentPlan,currentRunId,checkout,expectedSourceRun,expectedCurrentBuildDigest,read=ghRead,collect=collectReadyReuse,collectCommit=collectSourceCommit,artifactRead=readArtifactMembers,buildRead=downloadAndVerifyBuild,gitFiles=exactGitFiles,verifyTerminal=terminalCheck,verifyPartition=partitionCheck}){
 need(validId(expectedSourceRun)&&DIGEST.test(expectedCurrentBuildDigest),'missing trusted static-job source/build identity');
 const p=event?.pull_request;need(p?.draft===false&&validId(p.number)&&currentPlan?.draft===false&&currentPlan.resolved_mode==='full'&&currentPlan.requested_mode==='full'&&currentPlan.adaptive_plan?.status==='valid'&&['low','medium','high'].includes(currentPlan.adaptive_plan.risk)&&currentPlan.binding_history?.status==='clear','current plan cannot reuse');
 const candidate=await collect({prNumber:p.number,currentRunId,checkoutSha:checkout,read});const w=candidate.expected;
 need(candidate.kind==='raw-metadata-candidate-not-admission'&&w.pr===p.number&&w.head===p.head.sha&&w.base===p.base.sha&&w.checkout===checkout&&w.sourceRun===expectedSourceRun,'current event/collector mismatch');
 const eventPlan=normalizedPlanDigest(p.body),livePlan=normalizedPlanDigest(candidate.currentPullRequest.body);
 need(eventPlan.verifierDecision==='accepted'&&livePlan.verifierDecision==='accepted'&&eventPlan.digest===livePlan.digest,'accepted current plan changed/unverified');
 const planDigest=livePlan.digest;w.changedFiles=gitFiles(root,w);same(w.changedFiles,currentPlan.changed_files);
 const ledger=await collectOwnerLedger(read),lineage=await readClearLineage(ledger,candidate,planDigest,read);
 const rows=completePages(candidate.sourceArtifactPages,'artifacts'),expectedArtifacts=[],seen=new Set();
 async function small(a,members,exactMembers=false){need(!seen.has(a.id),'duplicate source artifact read');seen.add(a.id);const r=await artifactRead({expected:a,source:candidate.sourceRun,members,now:candidate.now,read,exactMembers});const files=exactReadResult(a,r,members);expectedArtifacts.push({...claim(a),downloadedZipDigest:r.downloadedZipDigest});return files;}
 const sourcePlanArtifact=findArtifact(rows,'full-game-regression-selection-'+w.head);
 const sourcePlan=parse((await small(sourcePlanArtifact,['full-game-regression-selection-receipt.json'],true))['full-game-regression-selection-receipt.json']);
 need(sourcePlan.draft===true&&sourcePlan.event_name==='pull_request'&&sourcePlan.head_sha===w.head&&sourcePlan.base_sha===w.base&&sourcePlan.adaptive_plan?.status==='valid'&&['low','medium','high'].includes(sourcePlan.adaptive_plan.risk)&&sourcePlan.binding_history?.status==='clear'&&sourcePlan.resolved_mode==='full'&&sourcePlan.requested_mode==='full','source original plan ineligible');
 const buildArtifact=findArtifact(rows,'dungeon-veil-pages-build-'+w.checkout);
 const lanes=await Promise.all(PROFILES.map(async project=>{
  const laneArtifact=findArtifact(rows,`fgr-draft-reuse-lane-${w.head}-attempt-1-${project}`),laneFiles=await small(laneArtifact,futureFgrProofMembers(laneArtifact.name,w.head),true);
  const receiptBytes=laneFiles['producer-receipt.json'],discoveryBytes=laneFiles['discovery.json'],producer=parse(receiptBytes);assertProducer(producer,w,project,planDigest,buildArtifact);need(producer.build?.actualDigest===expectedCurrentBuildDigest,'fresh static build fingerprint differs from producer');
  const reportArtifact=findArtifact(rows,'full-game-regression-results-'+project),reportBytes=(await small(reportArtifact,[reportMember]))[reportMember];
  const artifactUploads=[claim(reportArtifact)];
  if(project.startsWith('android')){
   const prefix='player-death-solo-'+project,proof=findArtifact(rows,'player-death-success-proof-'+w.head+'-'+project),video=findArtifact(rows,'player-death-success-video-'+w.head+'-'+project);
   const proofFiles=await small(proof,['manifest.json','SHA256SUMS',prefix+'.png',prefix+'.trace.json'],true),videoFiles=await small(video,['manifest.json','SHA256SUMS',prefix+'.webm'],true);
   await verifyTerminal(proofFiles,videoFiles,producer.source,project);artifactUploads.push(claim(proof),claim(video));
  }
  const sourceInputs={source:producer.source,build:producer.build,runner:producer.runner,artifactUploads};
  const recomputed=createLaneReceipt({...sourceInputs,discoveryBytes,reportBytes});same(recomputed,producer);
  const independentReview=readExactReview(ledger.comments,{sourceRun:w.sourceRun,sourceAttempt:1,checkout:w.checkout,planDigest,project,producerReceiptSha256:hash(receiptBytes),originals:recomputed.artifacts,sourceCompletedAt:candidate.sourceRun.updated_at,readyCreatedAt:candidate.currentRun.created_at});
  need(independentReview?.independent===true&&independentReview.decision==='accepted','independent exact source review missing');await recheckComment(ledger,independentReview.commentId,read);
  return {project,sourceInputs,receiptBytes,reportBytes,discoveryBytes,independentReview};
 }));
 // Extra originals explicitly selected and accepted in immutable owner lineage
 // review are additive; bounded exact reads required, no PR-body filenames.
 for(const extra of lineage.record.additionalArtifacts){const a=findArtifact(rows,extra.name);same(claim(a),claim(extra));await small(a,extra.members);}
 const sourceCommit=await collectCommit(candidate,lanes[0].sourceInputs.source.checkout,{read});
 const expectedBuild={...claim(buildArtifact),checkout:w.checkout,sourceRun:w.sourceRun,head:w.head};
 const freshBuild=await read(`${ROOT}/actions/artifacts/${buildArtifact.id}`);validateBuildArtifact(freshBuild,expectedBuild,time(candidate.now));need(freshBuild.size_in_bytes===buildArtifact.size_in_bytes,'build artifact size drift');
 const built=await buildRead(freshBuild,expectedBuild);need(built?.id===buildArtifact.id&&built.digest===buildArtifact.digest&&built.size===buildArtifact.size_in_bytes,'streamed build digest mismatch');expectedArtifacts.push({...claim(buildArtifact),downloadedZipDigest:built.digest});
 const apiAdmission=validate({...candidate,expected:w,sourceCommit,sourcePlan,currentPlan,sourceAcceptedPlanDigest:'sha256:'+planDigest,currentAcceptedPlanDigest:'sha256:'+planDigest,lineageReview:{status:'clear',digest:lineage.digest},additionalRequiredArtifactNames:lineage.record.additionalArtifacts.map(a=>a.name),expectedArtifacts});
 apiAdmission.sourceFreshness=makeSourceFreshness({candidate,rows,apiAdmission,ledger,planDigest});
 // Last current PR recheck after all potentially long proof downloads, before
 // writing any bundle. Source inputs omit embedded report/discovery bytes.
 const latest=await read(`${ROOT}/pulls/${w.pr}`),finalPlan=normalizedPlanDigest(latest.body);need(latest.state==='open'&&latest.draft===false&&latest.head.sha===w.head&&latest.base.sha===w.base&&latest.merge_commit_sha===w.checkout&&latest.head.repo?.id===REPO_ID&&latest.base.repo?.id===REPO_ID&&finalPlan.digest===planDigest&&finalPlan.verifierDecision==='accepted','current PR moved during proof reads');
 same(ledger.issue,compactIssue(await read(`${ROOT}/issues/481`)));
 const output=path.resolve(out);await fs.mkdir(output,{mode:0o700});const files=[];
 try{
  for(const l of lanes){const dir=path.join(output,l.project);await fs.mkdir(dir,{mode:0o700});const values={'producer-receipt.json':l.receiptBytes,'discovery.json':l.discoveryBytes,'report.json':l.reportBytes,'source-inputs.json':Buffer.from(JSON.stringify(l.sourceInputs)),'api-admission.json':Buffer.from(JSON.stringify(apiAdmission)),'independent-review.json':Buffer.from(JSON.stringify(l.independentReview))};for(const [name,b] of Object.entries(values)){await fs.writeFile(path.join(dir,name),b,{mode:0o600,flag:'wx'});files.push({path:l.project+'/'+name,sha256:hash(b),size:b.length});}}
  const bundle={schema:2,kind:'exact-ready-reuse-bundle',reusableProfiles:PROFILES,currentRun:w.currentRun,checkout:w.checkout,tree:w.tree,sourceRun:w.sourceRun,files:files.sort((a,b)=>a.path.localeCompare(b.path))};await fs.writeFile(path.join(output,'bundle.json'),JSON.stringify(bundle),{mode:0o600,flag:'wx'});return bundle;
 }catch(e){await fs.rm(output,{recursive:true,force:true});throw e;}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{const [planFile,out]=process.argv.slice(2);const root=process.cwd();const event=JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH,'utf8'));const currentPlan=JSON.parse(await fs.readFile(planFile,'utf8'));await prepareReadyBundle({root,out,event,currentPlan,currentRunId:Number(process.env.GITHUB_RUN_ID),checkout:process.env.GITHUB_SHA,expectedSourceRun:Number(process.env.EXPECTED_SOURCE_RUN),expectedCurrentBuildDigest:process.env.EXPECTED_CURRENT_BUILD_DIGEST});console.log('Verified source bundle prepared; each current lane must independently validate.');}
 catch{console.error('Source reuse bundle unavailable; ordinary full browser coverage required.');process.exitCode=1;}
}
