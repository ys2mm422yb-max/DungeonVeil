import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {normalizedPlanDigest} from './normalized-plan-digest.mjs';
const ROOT='repos/ys2mm422yb-max/DungeonVeil',REPO='ys2mm422yb-max/DungeonVeil',REPO_ID=1290214151,WF=313456184,WF_PATH='.github/workflows/full-game-regression.yml',TARGET='fix/mobile-telegraphs-room-21-50-balance',ISSUE='https://api.github.com/repos/'+REPO+'/issues/481',OWNER_ID=300157794,CAP=100;
const need=(v,msg='freshness changed')=>assert(v,msg);
const id=n=>Number.isSafeInteger(n)&&n>0;
const time=v=>{const n=typeof v==='string'?Date.parse(v):NaN;need(Number.isFinite(n),'bad timestamp');return n};
const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const pref=s=>typeof s==='string'&&/^sha256:[a-f0-9]{64}$/.test(s);
const canonical=o=>Array.isArray(o)?o.map(canonical):o&&typeof o==='object'?Object.fromEntries(Object.keys(o).sort().map(k=>[k,canonical(o[k])])):o;
const hash=o=>createHash('sha256').update(JSON.stringify(canonical(o))).digest('hex');
const bytes=b=>createHash('sha256').update(b).digest('hex');
const same=(a,b)=>assert.deepEqual(canonical(a),canonical(b));
const repo=r=>r?.id===REPO_ID&&r.full_name===REPO;
const sorted=a=>[...a].sort((a,b)=>a.id-b.id);
const unique=a=>new Set(a.map(x=>x.id)).size===a.length&&a.every(x=>id(x.id));
function complete(raw,key){need(raw&&Number.isSafeInteger(raw.total_count)&&raw.total_count>=0&&raw.total_count<=CAP&&Array.isArray(raw[key])&&raw[key].length===raw.total_count&&unique(raw[key]),'incomplete/oversized current page');return raw[key];}
function runShape(r,context,current=false){
 need(r&&id(r.id)&&r.workflow_id===WF&&r.path===WF_PATH&&repo(r.repository)&&repo(r.head_repository)&&r.head_branch===context.branch&&r.run_attempt===1);
 const assoc=r.pull_requests??[];need(Array.isArray(assoc));
 if(current||r.event==='pull_request'&&r.head_sha===context.head){
  need(r.event==='pull_request'&&r.head_sha===context.head&&assoc.length===1);
  const p=assoc[0];need(p.number===context.number&&p.head?.sha===context.head&&p.base?.sha===context.base&&p.head?.ref===context.branch&&p.base?.ref===TARGET&&p.head?.repo?.id===REPO_ID&&p.base?.repo?.id===REPO_ID);
 }
 const out={id:r.id,workflow:r.workflow_id,path:r.path,attempt:r.run_attempt,event:r.event,head:r.head_sha,branch:r.head_branch,created:r.created_at,repo:r.repository.id,headRepo:r.head_repository.id,association:assoc.map(p=>({number:p.number,head:p.head?.sha,base:p.base?.sha,headRef:p.head?.ref,baseRef:p.base?.ref,headRepo:p.head?.repo?.id,baseRepo:p.base?.repo?.id}))};
 time(r.created_at);
 if(current){need(r.id===context.run&&['queued','in_progress'].includes(r.status)&&r.conclusion===null);return out;}
 need(r.id<context.run&&r.status==='completed'&&r.conclusion==='success'&&time(r.created_at)<=time(r.updated_at)&&time(r.updated_at)<time(context.currentCreated));
 return {...out,status:r.status,conclusion:r.conclusion,updated:r.updated_at};
}
function artifactShape(a,source,now){
 need(a&&id(a.id)&&typeof a.name==='string'&&pref(a.digest)&&id(a.size_in_bytes)&&a.expired===false&&time(a.created_at)>=time(source.created)&&time(a.created_at)<=time(source.updated)&&time(a.expires_at)>now);
 const r=a.workflow_run;need(r?.id===source.id&&r.repository_id===REPO_ID&&r.head_repository_id===REPO_ID&&r.head_sha===source.head&&r.head_branch===source.branch);
 return {id:a.id,name:a.name,digest:a.digest,size:a.size_in_bytes,created:a.created_at,expires:a.expires_at,run:r.id,repo:r.repository_id,headRepo:r.head_repository_id,head:r.head_sha,branch:r.head_branch};
}
function issueShape(i){need(i?.number===481&&i.url===ISSUE&&id(i.id)&&Number.isSafeInteger(i.comments)&&i.comments>=0&&i.comments<=5000);time(i.updated_at);return {id:i.id,number:i.number,comments:i.comments,updated_at:i.updated_at};}
function authored(c,owner){return c?.issue_url===ISSUE&&c.user?.id===owner.id&&c.user?.login===owner.login&&c.user?.type==='User'&&c.author_association==='OWNER'&&id(c.id);}
function commentShape(c){time(c.created_at);time(c.updated_at);need(typeof c.body==='string');return {id:c.id,issue:c.issue_url,association:c.author_association,owner:{id:c.user.id,login:c.user.login,type:c.user.type},created:c.created_at,updated:c.updated_at,bodyDigest:bytes(c.body)};}
function ownerWindow(rows,owner,since){need(Array.isArray(rows)&&unique(rows));return sorted(rows.filter(c=>authored(c,owner)&&time(c.updated_at)>time(since))).map(commentShape);}
function timeline(rows,context){
 need(Array.isArray(rows)&&rows.length<=CAP&&unique(rows));
 const current=rows.filter(r=>r.id===context.run);need(current.length===1);
 return {current:runShape(current[0],context,true),prior:sorted(rows.filter(r=>r.id!==context.run)).map(r=>runShape(r,context))};
}
export function makeSourceFreshness({candidate,rows,apiAdmission,ledger,planDigest}){
 const w=candidate.expected,context={run:w.currentRun,number:w.pr,head:w.head,base:w.base,branch:w.branch,currentCreated:candidate.currentRun.created_at};
 const now=time(candidate.now),source=runShape(candidate.sourceRun,context),current=runShape(candidate.currentRun,context,true);
 const h=timeline(candidate.historyPages.flatMap(p=>p.workflow_runs),context);same(h.current,current);need(h.prior.some(r=>r.id===source.id&&hash(r)===hash(source)));
 need(apiAdmission.artifacts.length>0&&apiAdmission.artifacts.length<=CAP&&unique(apiAdmission.artifacts));
 const artifacts=sorted(apiAdmission.artifacts).map(claim=>{const a=rows.find(x=>x.id===claim.id);need(a?.name===claim.name&&a.digest===claim.digest);return artifactShape(a,source,now)});
 const owner={id:ledger.owner.id,login:ledger.owner.login};need(owner.id===OWNER_ID&&typeof owner.login==='string'&&sha(planDigest));
 const since=new Date(time(source.updated)-1000).toISOString();
 const comments=ownerWindow(ledger.comments,owner,since);need(comments.length<CAP);
 return {schema:1,context,source,history:{count:h.prior.length+1,priorDigest:hash(h.prior),current},artifacts,owner,issue:ledger.issue,since,ownerWindow:{count:comments.length,digest:hash(comments)},planDigest};
}
export async function verifySourceFreshness({snapshot,receipt,context,read,now=()=>Date.now()}){
 try{
  need(snapshot?.schema===1&&snapshot.context.run===context.run&&snapshot.context.number===context.number&&snapshot.context.head===context.head&&snapshot.context.base===context.base&&snapshot.context.branch===context.branch&&snapshot.source.id===receipt.sourceRun&&sha(snapshot.planDigest));
  const ctx=snapshot.context;need(time(snapshot.source.updated)<time(ctx.currentCreated));
  const source=runShape(await read(ROOT+'/actions/runs/'+snapshot.source.id),ctx);same(source,snapshot.source);
  const ars=complete(await read(ROOT+'/actions/runs/'+source.id+'/artifacts?per_page=100'),'artifacts');
  need(Array.isArray(snapshot.artifacts)&&snapshot.artifacts.length>0&&snapshot.artifacts.length<=CAP&&unique(snapshot.artifacts));
  const profiles=['android-chromium','ipad-portrait-webkit','iphone-webkit'];
  const requiredNames=['full-game-regression-selection-'+context.head,'dungeon-veil-pages-build-'+context.checkout,...profiles.flatMap(p=>['full-game-regression-results-'+p,'fgr-draft-reuse-lane-'+context.head+'-attempt-1-'+p]),...['proof','video'].map(k=>'player-death-success-'+k+'-'+context.head+'-android-chromium')];
  need(Array.isArray(receipt.sourceArtifactIds)&&receipt.sourceArtifactIds.length>0&&receipt.sourceArtifactIds.every(n=>id(n)&&snapshot.artifacts.some(a=>a.id===n))&&requiredNames.every(n=>snapshot.artifacts.filter(a=>a.name===n).length===1));
  for(const a of snapshot.artifacts){const live=ars.find(x=>x.id===a.id);same(artifactShape(live,source,now()),a);}
  const hist=complete(await read(ROOT+'/actions/workflows/'+WF+'/runs?branch='+encodeURIComponent(context.branch)+'&per_page=100'),'workflow_runs'),h=timeline(hist,ctx);
  need(hist.length===snapshot.history.count&&hash(h.prior)===snapshot.history.priorDigest);same(h.current,snapshot.history.current);
  const ownerRepo=await read(ROOT);need(repo(ownerRepo)&&ownerRepo.owner?.id===OWNER_ID&&ownerRepo.owner?.login===snapshot.owner.login&&snapshot.owner.id===OWNER_ID);
  same(issueShape(await read(ROOT+'/issues/481')),snapshot.issue);
  need(snapshot.since===new Date(time(source.updated)-1000).toISOString());
  const comments=await read(ROOT+'/issues/481/comments?since='+encodeURIComponent(snapshot.since)+'&per_page=100');need(Array.isArray(comments)&&comments.length<CAP&&unique(comments));
  const scoped=ownerWindow(comments,snapshot.owner,snapshot.since);need(scoped.length===snapshot.ownerWindow.count&&hash(scoped)===snapshot.ownerWindow.digest);
  same(issueShape(await read(ROOT+'/issues/481')),snapshot.issue);
  const p=await read(ROOT+'/pulls/'+context.number),plan=normalizedPlanDigest(p.body);
  need(p.number===context.number&&p.state==='open'&&p.draft===false&&p.merge_commit_sha===context.checkout&&repo(p.head?.repo)&&repo(p.base?.repo)&&p.head.sha===context.head&&p.base.sha===context.base&&p.head.ref===context.branch&&p.base.ref===TARGET&&plan.verifierDecision==='accepted'&&plan.digest===snapshot.planDigest);
  need(snapshot.artifacts.every(a=>time(a.expires)>now()));
  return true;
 }catch{return false}
}
