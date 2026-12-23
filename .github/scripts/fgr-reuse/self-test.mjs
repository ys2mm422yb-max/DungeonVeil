import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {normalizedPlanDigest} from './normalized-plan-digest.mjs';
import {planReadyReuse,routeFullMatrix} from './plan-ready-reuse.mjs';
import {verifyReadyUpload} from './verify-ready-upload.mjs';
import {makeSourceFreshness} from './source-freshness.mjs';
import {bindSource} from './prepare-lane-inputs.mjs';
const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40),d='d'.repeat(40),e='e'.repeat(40);
const repo='ys2mm422yb-max/DungeonVeil',target='fix/mobile-telegraphs-room-21-50-balance',profiles=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
const body='<!-- adaptive-test-plan:start -->\n### Risk level\n`high`\n### Acceptance-criterion mapping\nOne exact criterion\n### Verifier decision\n`pending`\n<!-- adaptive-test-plan:end -->\n<!-- full-game-regression-selection:start -->\n### Requested Full Game Regression mode\n`full`\n<!-- full-game-regression-selection:end -->';
assert.equal(normalizedPlanDigest(body).digest,normalizedPlanDigest(body.replace('`pending`','`accepted`')).digest);
assert.notEqual(normalizedPlanDigest(body).digest,normalizedPlanDigest(body.replace('One exact criterion','Changed criterion')).digest);
assert.throws(()=>normalizedPlanDigest(body+body));
const event={pull_request:{number:1,draft:false,head:{sha:a,repo:{full_name:repo}},base:{sha:b,ref:target,repo:{full_name:repo}},body}};
const plan={event_name:'pull_request',draft:false,resolved_mode:'full',requested_mode:'full',head_sha:a,base_sha:b,adaptive_plan:{status:'valid',risk:'high'},binding_history:{status:'clear',conclusions:['success']},changed_files:['artifacts/dungeon-rpg/src/Example.tsx']};
const candidate={kind:'raw-metadata-candidate-not-admission',expected:{head:a,base:b,checkout:c,currentRun:20,sourceRun:10},sourceArtifactPages:[{artifacts:profiles.map((p,i)=>({name:'fgr-draft-reuse-lane-'+a+'-attempt-1-'+p,expired:false,id:i+1,digest:'sha256:'+'1'.repeat(64),workflow_run:{id:10}}))}]};
const inputs={plan,event,runId:20,checkout:c,collect:async()=>candidate};
const routed=await planReadyReuse(inputs);
assert.deepEqual(routed.reusableProfiles,profiles);
assert(routed.candidate);
assert(!(await planReadyReuse({...inputs,plan:{...plan,binding_history:{status:'binding',conclusions:['failure']}}})).candidate);
assert(!(await planReadyReuse({...inputs,plan:{...plan,adaptive_plan:{status:'valid',risk:'critical'}}})).candidate);
assert(!(await planReadyReuse({...inputs,collect:async()=>{throw Error('API unavailable')}})).candidate);
assert.deepEqual(routeFullMatrix({tablet:true,ipad:true,phone:true,iphone:true},{candidate:false}),{tablet:true,ipad:true,phone:true,iphone:true,stockReuseCandidate:false});
const env={GITHUB_REPOSITORY:repo,GITHUB_EVENT_NAME:'pull_request',GITHUB_SHA:c,GITHUB_RUN_ID:'20',GITHUB_RUN_ATTEMPT:'1'};
const git=args=>{let k=args.join(' ');if(k.startsWith('ls-tree'))return args.includes('pnpm-lock.yaml')?'100644 blob x pnpm-lock.yaml':'100644 blob x tests';return {'rev-parse HEAD':c,'rev-parse HEAD^{tree}':d,'cat-file -p HEAD':'tree '+d+'\nparent '+b+'\nparent '+a+'\n\nmessage','rev-parse HEAD:.github/workflows/full-game-regression.yml':e,'diff --name-only HEAD --':''}[k]??''};
assert.deepEqual(bindSource({env,event,git,project:profiles[0]}).parents,[b,a]);
assert.throws(()=>bindSource({env:{...env,GITHUB_RUN_ATTEMPT:'2'},event,git,project:profiles[0]}));
const bundle={prepareOutcome:'success',uploadOutcome:'success',artifactId:100,manifestDigest:'a'.repeat(64),reusableProfiles:profiles};
for(const tablet of [true,false])for(const ipad of [true,false])for(const phone of [true,false])for(const iphone of [true,false]){
 const pilot={tablet,ipad,phone,iphone};
 assert.deepEqual(routeFullMatrix(pilot,routed,bundle),{tablet,ipad:false,phone:false,iphone:false,stockReuseCandidate:true});
 for(const bad of [{...bundle,reusableProfiles:[...profiles,'android-tablet-chromium']},{...bundle,reusableProfiles:[...profiles].reverse()},{...bundle,artifactId:0},{...bundle,uploadOutcome:'failure'}])
  assert.deepEqual(routeFullMatrix(pilot,routed,bad),{...pilot,stockReuseCandidate:false});
}
assert.throws(()=>bindSource({env,event,git,project:'android-tablet-chromium'}));
console.log('PASS: exact plan/source, fail-closed routing, fresh assurance identity.');
{
const checkout=c,tree=d,bundle='e'.repeat(64),repoId=1290214151,branch='fix/demo',project=profiles[0],number=91,run=1234,artifactId=5678,now=Date.parse('2026-12-22T11:00:00Z');
const zipOf=(b,kind='valid')=>execFileSync('python3',['-c',"import zipfile,io,sys; b=sys.stdin.buffer.read(); o=io.BytesIO(); z=zipfile.ZipFile(o,'w',zipfile.ZIP_DEFLATED); kind=sys.argv[1]; z.writestr('receipt.json' if kind!='wrongname' else 'wrong.json',b); kind=='extra' and z.writestr('extra.json',b); kind=='duplicate' and z.writestr('receipt.json',b); z.close();sys.stdout.buffer.write(o.getvalue())",kind],{input:b,stdio:['pipe','pipe','ignore']});
const hashZip=b=>'sha256:'+createHash('sha256').update(b).digest('hex');
function uploadFixture(){
 const repoRec={id:repoId,full_name:repo},owner={id:300157794,login:'ys2mm422yb-max',type:'User'},issueUrl='https://api.github.com/repos/'+repo+'/issues/481',issue={id:481,number:481,url:issueUrl,comments:1,updated_at:'2026-12-22T10:52:00Z'};
 const p={number,state:'open',draft:false,body:body.replace('`pending`','`accepted`'),merge_commit_sha:checkout,head:{sha:a,ref:branch,repo:repoRec},base:{sha:b,ref:target,repo:repoRec}};
 const r={id:run,workflow_id:313456184,path:'.github/workflows/full-game-regression.yml',event:'pull_request',run_attempt:1,status:'in_progress',conclusion:null,repository:repoRec,head_repository:repoRec,head_sha:a,head_branch:branch,created_at:'2026-12-22T10:55:00Z',pull_requests:[p]};
 const source={...r,id:run-1,status:'completed',conclusion:'success',created_at:'2026-12-22T10:00:00Z',updated_at:'2026-12-22T10:45:00Z'},prior={...source,id:run-2,event:'push',head_sha:e,pull_requests:[],created_at:'2026-12-22T09:00:00Z',updated_at:'2026-12-22T09:30:00Z'};
 const names=['full-game-regression-selection-'+a,'dungeon-veil-pages-build-'+checkout,...profiles.flatMap(q=>['full-game-regression-results-'+q,'fgr-draft-reuse-lane-'+a+'-attempt-1-'+q]),...['proof','video'].map(k=>'player-death-success-'+k+'-'+a+'-android-chromium')];
 const artifacts=names.map((name,i)=>({id:900+i,name,digest:'sha256:'+String(i).repeat(64),size_in_bytes:100,expired:false,created_at:'2026-12-22T10:40:00Z',expires_at:'2026-12-25T10:40:00Z',workflow_run:{id:source.id,repository_id:repoId,head_repository_id:repoId,head_sha:a,head_branch:branch}}));
 const comments=[{id:55,issue_url:issueUrl,author_association:'OWNER',user:owner,created_at:'2026-12-22T10:50:00Z',updated_at:'2026-12-22T10:50:00Z',body:'owner accepted review'}];
 const candidate={expected:{currentRun:run,sourceRun:source.id,pr:number,head:a,base:b,branch},now:'2026-12-22T10:56:00Z',sourceRun:source,currentRun:r,historyPages:[{workflow_runs:[source,prior,r]}]};
 const snapshot=makeSourceFreshness({candidate,rows:artifacts,apiAdmission:{artifacts:artifacts.map(({id,name,digest})=>({id,name,digest}))},ledger:{owner,issue:{id:issue.id,number:481,comments:1,updated_at:issue.updated_at},comments},planDigest:normalizedPlanDigest(p.body).digest});
 const receipt={accepted:true,schema:2,reusableProfiles:profiles,kind:'fresh-ready-lane-assurance',currentRun:run,sourceRun:run-1,sourceAttempt:1,project,checkout,tree,bundleManifestSha256:bundle,sourceArtifactIds:[900],sourceFreshness:snapshot};
 const receiptBytes=Buffer.from(JSON.stringify(receipt,null,2)),zip=zipOf(receiptBytes),art={id:artifactId,name:'fgr-ready-reused-'+a+'-attempt-1-'+project,digest:hashZip(zip),size_in_bytes:zip.length,expired:false,created_at:'2026-12-22T10:59:00Z',expires_at:'2026-12-25T10:59:00Z',workflow_run:{id:run,repository_id:repoId,head_repository_id:repoId,head_sha:a,head_branch:branch}},commit={sha:checkout,tree:{sha:tree},parents:[{sha:b},{sha:a}]};
 let calls={artifact:0,run:0,pr:0,download:0};let f={art,p,r,commit,zip,receipt,receiptBytes,calls,source,prior,artifacts,comments,issue,owner,repoRec};
 f.x={receiptBytes,artifactId,artifactDigest:art.digest,runId:run,head:a,base:b,branch,prNumber:number,checkout,project,attempt:1,expectedBundleManifestDigest:bundle,githubRepository:repo,githubEvent:'pull_request',githubRef:'refs/pull/'+number+'/merge',now:()=>now,read:async ep=>{if(ep.endsWith('/artifacts/'+artifactId)){calls.artifact++;return structuredClone(f.art)}if(ep.endsWith('/runs/'+run)){calls.run++;return structuredClone(f.r)}if(ep.endsWith('/pulls/'+number)){calls.pr++;return structuredClone(f.p)}if(ep.endsWith('/commits/'+checkout))return structuredClone(f.commit);
 if(ep.endsWith('/runs/'+source.id))return structuredClone(f.source);
 if(ep.endsWith('/runs/'+source.id+'/artifacts?per_page=100'))return {total_count:f.artifacts.length,artifacts:structuredClone(f.artifacts)};
 if(ep.includes('/actions/workflows/313456184/runs?branch='))return {total_count:3,workflow_runs:structuredClone([f.source,f.prior,f.r])};
 if(ep==='repos/'+repo)return {...f.repoRec,owner:f.owner};
 if(ep.endsWith('/issues/481'))return structuredClone(f.issue);
 if(ep.includes('/issues/481/comments?since='))return structuredClone(f.comments);
 throw Error('wrong endpoint')},download:async(id,cap)=>{assert.equal(id,artifactId);assert.equal(cap,256*1024);calls.download++;return f.zip}};return f;}
let goodUpload=uploadFixture();assert(await verifyReadyUpload(goodUpload.x));assert.deepEqual(goodUpload.calls,{artifact:2,run:2,pr:3,download:1});
const replaceZip=(f,z)=>{f.zip=z;f.art.digest=hashZip(z);f.art.size_in_bytes=z.length;f.x.artifactDigest=f.art.digest};
for(const mutate of [f=>f.x.download=async()=>undefined,f=>f.x.download=async()=>{throw Error('unavailable')},f=>f.x.artifactDigest='sha256:'+'1'.repeat(64),f=>f.zip=Buffer.from(f.zip).fill(0),f=>f.art.size_in_bytes++,f=>replaceZip(f,zipOf(Buffer.from(JSON.stringify(f.receipt)))),f=>replaceZip(f,zipOf(Buffer.from(JSON.stringify({...f.receipt,sourceRun:100})))),f=>replaceZip(f,zipOf(f.receiptBytes,'wrongname')),f=>replaceZip(f,zipOf(f.receiptBytes,'extra')),f=>replaceZip(f,zipOf(f.receiptBytes,'duplicate')),f=>f.art.expired=true,f=>f.art.expires_at='2026-12-22T10:59:30Z',f=>f.art.created_at='2026-12-22T10:50:00Z',f=>f.art.workflow_run.head_branch='other',f=>f.r.run_attempt=2,f=>f.r.status='completed',f=>f.r.pull_requests[0].number=42,f=>f.r.pull_requests.push(f.p),f=>f.p.draft=true,f=>f.p.head.sha='f'.repeat(40),f=>f.commit.tree.sha='f'.repeat(40),f=>f.commit.parents.reverse(),f=>f.x.expectedBundleManifestDigest='f'.repeat(64),f=>f.x.project='android-tablet-chromium',f=>{const rd=f.x.read;f.x.read=async e=>{const v=await rd(e);if(e.endsWith('/artifacts/'+artifactId)&&f.calls.artifact===2)v.size_in_bytes++;return v}},f=>{const rd=f.x.read;f.x.read=async e=>{const v=await rd(e);if(e.endsWith('/pulls/'+number)&&f.calls.pr===2)v.merge_commit_sha='f'.repeat(40);return v}},f=>{const rd=f.x.read;f.x.read=async e=>{const v=await rd(e);if(e.endsWith('/runs/'+run)&&f.calls.run===2)v.status='completed';return v}}]){const f=uploadFixture();mutate(f);assert(!(await verifyReadyUpload(f.x)));}
for(const mutate of [f=>f.artifacts.pop(),f=>f.artifacts[0].expired=true,f=>f.artifacts[0].expires_at='2026-12-22T10:59:00Z',f=>f.artifacts[0].size_in_bytes++,f=>f.artifacts[0].digest='sha256:'+'f'.repeat(64),f=>f.artifacts[0].name='wrong',f=>f.artifacts[0].workflow_run.id=run,f=>f.artifacts[0].workflow_run.head_branch='wrong',f=>f.source.run_attempt=2,f=>f.prior.conclusion='failure',f=>f.prior.updated_at='2026-12-22T09:31:00Z',f=>f.source.updated_at='2026-12-22T10:46:00Z',f=>f.issue.comments++,f=>f.comments[0].body='edited',f=>f.comments[0].updated_at='2026-12-22T10:51:00Z',f=>f.comments.push({...f.comments[0],id:99,body:'contradictory'}),f=>f.comments.pop(),f=>f.p.body=f.p.body.replace('One exact criterion','Changed criterion'),f=>f.owner.id=42]){const f=uploadFixture();mutate(f);assert(!(await verifyReadyUpload(f.x)));}
{const f=uploadFixture();f.x.now=()=>f.calls.pr>=3?Date.parse('2026-12-25T10:45:00Z'):now;assert(!(await verifyReadyUpload(f.x)));}
console.log('PASS actual ZIP readback +27 negatives and 20 final source freshness negatives');
}
