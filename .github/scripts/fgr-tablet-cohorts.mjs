import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const project = process.env.BROWSER_PROJECT || 'android-tablet-chromium';
assert(['android-tablet-chromium','ipad-portrait-webkit','android-chromium','iphone-webkit'].includes(project));
const baseRef = 'fix/mobile-telegraphs-room-21-50-balance';
const repo = 'ys2mm422yb-max/DungeonVeil';
const grepInvert = 'rooms 1-50 produce stable visual evidence across the full run|full room visual evidence';
const A = new Set('visual-room-chunks visual-audit block-20-main-menu guild-mail-equipment-visual companion-free-movement-evidence worldboss-block1 new-run-preload-deadline companion-runtime armor-cloud-restore-render full-game-smoke upgrade-prestige-mobile-hotfix loading-continuity autopilot-outside-guild menu-turn-sentinel account-profile-smoke codex-visual-library armor-balance-smoke'.split(' '));
const B = new Set('kaykit-chapter-evidence upgrade-prestige-visual autopilot-product-journeys spectator-performance player-death-state solo-equipment-legacy guild-raid-lobby-mobile run-gift-authority visible-upgrade-prestige guild-raid-language-portals main-menu-reference solo-equipment-resume mobile-resource-upgrade transient-ui-visual-audit spectator-death-state reduced-motion-menu equipment-responsive profile-layout'.split(' '));
const ipad=project==='ipad-portrait-webkit';
const phone=project==='android-chromium';
const iphone=project==='iphone-webkit';
const tablet=!phone&&!ipad&&!iphone;
const CHAPTER_TITLES=['compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 1–59)','compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 60–100)'].sort();
const CHAPTER_ROOMS=[1,10,11,20,21,30,31,40,41,50,51,59,60,61,69,70,71,79,80,81,89,90,91,99,100];
const CHAPTER_MEDIA=[...CHAPTER_ROOMS.map(r=>`chapter-evidence-room-${String(r).padStart(2,'0')}-${project}.png`),...['4','8'].map(t=>`chapter-evidence-room-11-after-${t}s-${project}.png`)].sort();
if(ipad){ const transfer='companion-free-movement-evidence'; assert(A.delete(transfer)); assert(!B.has(transfer)); B.add(transfer); }
if(phone){ const transfer='autopilot-product-journeys'; assert(B.delete(transfer)); assert(!A.has(transfer)); A.add(transfer); }
const skipTitle = 'Block 20 installed iPhone menu preserves portrait and touch through lifecycle';
const soloAudioTitle = 'Solo loads audio only after interaction and plays confirmed dash and hits';
const soloAudioFile = 'solo-equipment-resume.spec.mjs';
const soloHuntTitle = 'Solo hunt resume and daily wallet receipt remain one-time';
function requiresSoloHuntCase(specSource){
 const declarations=[...specSource.matchAll(/\btest\s*\(\s*(['"])([^'"\r\n]+)\1\s*,/g)].filter(m=>m[2]===soloHuntTitle).length;
 assert(declarations<=1); return declarations===1;
}
function assertHuntCatalog(rows,expected){const found=rows.filter(x=>x.title===soloHuntTitle);assert.equal(found.length,expected?1:0);if(expected){assert.equal(found[0].file,soloAudioFile);assert.equal(found[0].group,'B');}}
function registeredHuntSkip(file,title){return !phone && file===soloAudioFile && title===soloHuntTitle;}
function requiresSoloAudioCase(specSource){
 // The new Ready catalog entry is bound to the exact tracked spec, not to the reports being joined.
 const declarations = [...specSource.matchAll(/\btest\s*\(\s*(['"])([^'"\r\n]+)\1\s*,/g)]
   .filter(match => match[2]===soloAudioTitle).length;
 assert(declarations<=1);
 return declarations===1;
}

const configuration = ['--config=playwright.regression.config.mjs','--project='+project,'--grep-invert',grepInvert];
const target = '69c0a8b41a057274e227a766a7ec82c0c0d5e362';
const fingerprint=b=>createHash('sha256').update(b).digest('hex');
const digest = /^[a-f0-9]{64}$/;
function read(p){return JSON.parse(fs.readFileSync(p,'utf8'))}
function git(...args){return execFileSync('git',args,{encoding:'utf8'}).trim()}
function fixedTargetPushAuthority(event,e=process.env,identity=null){
 const fixedRef='refs/heads/'+baseRef;
 assert((tablet||iphone)&&e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='push'&&e.GITHUB_REPOSITORY===repo);
 assert(e.GITHUB_REF===fixedRef&&event?.ref===fixedRef&&event.repository?.full_name===repo);
 assert(e.GITHUB_SERVER_URL==='https://github.com'&&e.GITHUB_WORKFLOW_REF===repo+'/.github/workflows/full-game-regression.yml@'+fixedRef&&e.GITHUB_WORKFLOW_SHA===e.GITHUB_SHA);
 assert((iphone?['fgr-plan','iphone-fgr-pilot-shards','iphone-fgr-pilot-join']:['fgr-plan','tablet-fgr-pilot-shards','tablet-fgr-pilot-join']).includes(e.GITHUB_JOB));
 assert(event.forced===false&&event.deleted===false&&event.created===false&&!Object.hasOwn(event,'pull_request'));
 const hex=/^[a-f0-9]{40}$/;
 assert(hex.test(e.GITHUB_SHA)&&hex.test(event.before)&&event.after===e.GITHUB_SHA&&event.head_commit?.id===e.GITHUB_SHA);
 const positive=v=>typeof v==='string'&&/^[1-9][0-9]*$/.test(v)&&Number.isSafeInteger(Number(v));
 assert(positive(e.GITHUB_RUN_ID)&&positive(e.GITHUB_RUN_ATTEMPT));
 const checkout=identity?.checkout??git('rev-parse','HEAD');
 const parents=identity?.parents??git('cat-file','-p','HEAD').split('\n\n',1)[0].split('\n').filter(l=>l.startsWith('parent ')).map(l=>l.slice(7));
 const tree=identity?.tree??git('rev-parse','HEAD^{tree}');
 const subject=identity?.subject??git('show','-s','--format=%s','HEAD');
 assert(checkout===e.GITHUB_SHA&&hex.test(tree)&&parents.length===2&&parents.every(x=>hex.test(x))&&parents[0]===event.before&&parents[0]!==parents[1]&&typeof subject==='string'&&subject.length>0);
 return {...(iphone?{project}:{}),event:'push',checkout,parents,tree,subject,run:e.GITHUB_RUN_ID,attempt:e.GITHUB_RUN_ATTEMPT};
}
function authorizeTargetPush(receipt,e=process.env,event=read(e.GITHUB_EVENT_PATH),identity=null){
 const a=fixedTargetPushAuthority(event,e,identity);
 assert.deepEqual(receipt,{schema_version:1,event_name:'push',base_sha:null,head_sha:a.checkout,draft:null,requested_mode:null,resolved_mode:'full',reasons:['non_pull_request_full'],adaptive_plan:{status:'not_applicable',risk:null,domains:null},binding_history:{status:'not_applicable',conclusions:[]},changed_file_count:0,changed_files_sha256:fingerprint(Buffer.from('\n')),changed_files:[]});
 return a;
}
function bindTargetPushReceipt(raw,e=process.env,event=read(e.GITHUB_EVENT_PATH),identity=null){
 assert(Buffer.isBuffer(raw));
 return {...authorizeTargetPush(JSON.parse(raw.toString('utf8')),e,event,identity),selectorSha256:fingerprint(raw)};
}
function bindIphoneReadyReceipt(raw,e,event,identity){
 assert(iphone&&Buffer.isBuffer(raw));
 const pr=event?.pull_request;
 const hex=/^[a-f0-9]{40}$/;
 assert(e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='pull_request'&&e.GITHUB_REPOSITORY===repo&&event.repository?.full_name===repo);
 assert(['iphone-fgr-pilot-shards','iphone-fgr-pilot-join'].includes(e.GITHUB_JOB));
 assert(pr?.draft===false&&Number.isSafeInteger(pr.number)&&pr.number>0&&pr.base.ref===baseRef&&pr.base.repo.full_name===repo&&pr.head.repo.full_name===repo);
 assert(hex.test(pr.base.sha)&&hex.test(pr.head.sha)&&hex.test(e.GITHUB_SHA)&&hex.test(identity.tree));
 assert(e.GITHUB_REF===`refs/pull/${pr.number}/merge`&&identity.checkout===e.GITHUB_SHA);
 assert.deepEqual(identity.parents,[pr.base.sha,pr.head.sha]);
 assert(/^[1-9][0-9]*$/.test(e.GITHUB_RUN_ID)&&/^[1-9][0-9]*$/.test(e.GITHUB_RUN_ATTEMPT));
 const receipt=JSON.parse(raw.toString('utf8'));
 assert(receipt.schema_version===1&&receipt.event_name==='pull_request'&&receipt.draft===false&&receipt.resolved_mode==='full'&&receipt.base_sha===pr.base.sha&&receipt.head_sha===pr.head.sha);
 assert(receipt.adaptive_plan?.status==='valid'&&receipt.binding_history?.status==='clear');
 return {project,checkout:identity.checkout,parents:identity.parents,tree:identity.tree,run:e.GITHUB_RUN_ID,attempt:e.GITHUB_RUN_ATTEMPT,number:pr.number,selectorSha256:fingerprint(raw)};
}
function bindOrdinaryDraftTabletReceipt(raw,e,event,identity){
 assert(tablet&&Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=128*1024);
 const pr=event?.pull_request,hex=/^[a-f0-9]{40}$/;
 assert(e.GITHUB_ACTIONS==='true'&&e.GITHUB_EVENT_NAME==='pull_request'&&e.GITHUB_REPOSITORY===repo&&event.repository?.full_name===repo);
 assert(['fgr-plan','tablet-fgr-pilot-shards','tablet-fgr-pilot-join'].includes(e.GITHUB_JOB));
 assert(pr?.draft===true&&Number.isSafeInteger(pr.number)&&pr.number>0&&pr.base.ref===baseRef&&pr.base.repo?.full_name===repo&&pr.head.repo?.full_name===repo);
 assert(hex.test(pr.base.sha)&&hex.test(pr.head.sha)&&pr.base.sha!==pr.head.sha&&hex.test(e.GITHUB_SHA)&&hex.test(identity.tree));
 const ref='refs/pull/'+pr.number+'/merge';
 assert(e.GITHUB_REF===ref&&e.GITHUB_SERVER_URL==='https://github.com');
 assert(e.GITHUB_WORKFLOW_REF===repo+'/.github/workflows/full-game-regression.yml@'+ref&&e.GITHUB_WORKFLOW_SHA===e.GITHUB_SHA);
 assert(identity.merge===e.GITHUB_SHA&&identity.checkout===(e.GITHUB_JOB==='fgr-plan'?pr.head.sha:e.GITHUB_SHA));
 assert.deepEqual(identity.parents,[pr.base.sha,pr.head.sha]);
 assert(typeof e.GITHUB_RUN_ID==='string'&&/^[1-9][0-9]*$/.test(e.GITHUB_RUN_ID)&&Number.isSafeInteger(Number(e.GITHUB_RUN_ID))&&e.GITHUB_RUN_ATTEMPT==='1');
 const receipt=JSON.parse(raw.toString('utf8'));
 assert.deepEqual(Object.keys(receipt).sort(),['schema_version','event_name','base_sha','head_sha','draft','requested_mode','resolved_mode','reasons','adaptive_plan','binding_history','changed_file_count','changed_files_sha256','changed_files'].sort());
 assert(receipt.schema_version===1&&receipt.event_name==='pull_request'&&receipt.draft===true&&receipt.requested_mode==='full'&&receipt.resolved_mode==='full'&&receipt.base_sha===pr.base.sha&&receipt.head_sha===pr.head.sha);
 assert(receipt.adaptive_plan?.status==='valid'&&['low','medium','high','critical'].includes(receipt.adaptive_plan.risk)&&typeof receipt.adaptive_plan.domains==='string'&&receipt.adaptive_plan.domains.trim());
 const history=receipt.binding_history;
 assert(Array.isArray(history?.conclusions)&&history.conclusions.length>0);
 if(history.status==='clear'){
  assert.deepEqual(receipt.reasons,['explicit_full']);
  assert(history.conclusions.every(x=>x==='success'));
 }else{
  // Exactly the known binding-full synchronize recovery may change fresh
  // tablet topology. Same full canonical tests and exact join; no reuse.
  assert(event.action==='synchronize'&&history.status==='binding');
  assert.deepEqual(receipt.reasons,['explicit_full','binding_history_binding_full']);
  const binding=['action_required','cancelled','failure','stale','timed_out'];
  assert(history.conclusions.every(x=>x==='success'||binding.includes(x))&&history.conclusions.some(x=>binding.includes(x)));
 }
 const files=receipt.changed_files;
 assert(Array.isArray(files)&&files.length>0&&files.length===receipt.changed_file_count&&new Set(files).size===files.length);
 assert(files.every(x=>typeof x==='string'&&x.length>0&&x.trim()===x&&!x.startsWith('/')&&!x.includes('\\')&&!x.includes('../')&&!/[\r\n\0]/.test(x)));
 assert.deepEqual(files,[...files].sort());assert.equal(receipt.changed_files_sha256,fingerprint(Buffer.from(files.join('\n')+'\n')));
 if(e.GITHUB_JOB==='fgr-plan')assert.deepEqual(files,identity.changedFiles);
 return {checkout:identity.merge,parents:identity.parents,tree:identity.tree,run:e.GITHUB_RUN_ID,attempt:e.GITHUB_RUN_ATTEMPT,number:pr.number,selectorSha256:fingerprint(raw)};
}

function authority(build){
 const e=process.env;
 const event=read(e.GITHUB_EVENT_PATH);
 if(e.GITHUB_EVENT_NAME==='push'){
  assert(digest.test(build)&&digest.test(e.FGR_PUSH_SELECTOR_SHA));
  const bound=bindTargetPushReceipt(fs.readFileSync(e.FGR_PUSH_SELECTION),e,event);
  assert.equal(bound.selectorSha256,e.FGR_PUSH_SELECTOR_SHA);
  return {...bound,build};
 }
 const pr=event.pull_request;
 const checkout=git('rev-parse','HEAD');
 const parents=git('show','-s','--format=%P','HEAD').split(' ');
 assert(e.GITHUB_EVENT_NAME==='pull_request' && e.GITHUB_REPOSITORY===repo && pr);
 assert(pr.base.ref===baseRef && pr.head.repo.full_name===repo);
 const draftPilot=pr.draft===true && pr.base.sha===target && /^fix\/ci-fgr-tablet-pilot-\d+$/.test(pr.head.ref)
   && typeof pr.body==='string' && pr.body.split(/\r?\n/).includes('<!-- dungeon-veil-fgr-tablet-pilot -->');
 if(iphone){assert(digest.test(build)&&digest.test(e.FGR_IPHONE_SELECTOR_SHA));const bound=bindIphoneReadyReceipt(fs.readFileSync(e.FGR_IPHONE_SELECTION),e,event,{checkout,parents,tree:git('rev-parse','HEAD^{tree}')});assert.equal(bound.selectorSha256,e.FGR_IPHONE_SELECTOR_SHA);return {...bound,build};}
 if(tablet&&e.FGR_DRAFT_TABLET_SELECTOR_SHA){
  assert(digest.test(build)&&digest.test(e.FGR_DRAFT_TABLET_SELECTOR_SHA));
  const bound=bindOrdinaryDraftTabletReceipt(fs.readFileSync(e.FGR_DRAFT_TABLET_SELECTION),e,event,{checkout,merge:checkout,parents,tree:git('rev-parse','HEAD^{tree}')});
  assert.equal(bound.selectorSha256,e.FGR_DRAFT_TABLET_SELECTOR_SHA);return {...bound,build};
 }
 const ready=pr.draft===false && pr.base.repo?.full_name===repo && Number.isSafeInteger(pr.number) && pr.number>0
   && /^[a-f0-9]{40}$/.test(pr.base.sha) && /^[a-f0-9]{40}$/.test(pr.head.sha) && /^[a-f0-9]{40}$/.test(e.GITHUB_SHA);
 const ipadDraft=pr.draft===true && pr.base.repo?.full_name===repo && Number.isSafeInteger(pr.number) && pr.number>0
   && /^[a-f0-9]{40}$/.test(pr.base.sha) && /^[a-f0-9]{40}$/.test(pr.head.sha) && /^[a-f0-9]{40}$/.test(e.GITHUB_SHA)
   && /^fix\/ci-fgr-ipad-pilot-\d+$/.test(pr.head.ref)
   && typeof pr.body==='string' && pr.body.split(/\r?\n/).includes('<!-- dungeon-veil-fgr-ipad-pilot -->');
 const phoneDraft=pr.draft===true && pr.base.repo?.full_name===repo && Number.isSafeInteger(pr.number) && pr.number>0
   && pr.base.sha==='48b6a3169f856b1ccb592b15c92cbbe6b4238b4a'
   && /^[a-f0-9]{40}$/.test(pr.head.sha) && /^[a-f0-9]{40}$/.test(e.GITHUB_SHA)
   && /^fix\/ci-fgr-phone-pilot-\d+$/.test(pr.head.ref)
   && typeof pr.body==='string' && pr.body.split(/\r?\n/).filter(line=>line==='<!-- dungeon-veil-fgr-phone-pilot -->').length===1;
 assert(ready || (iphone ? false : phone ? phoneDraft : ipad ? ipadDraft : draftPilot));
 assert(e.GITHUB_REF===`refs/pull/${pr.number}/merge` && checkout===e.GITHUB_SHA);
 assert.deepEqual(parents,[pr.base.sha,pr.head.sha]);
 assert(digest.test(build));
 return {...(ipad||phone||iphone?{project}:{}),checkout,parents,tree:git('rev-parse','HEAD^{tree}'),build,run:e.GITHUB_RUN_ID,attempt:e.GITHUB_RUN_ATTEMPT,number:pr.number};
}
function enumerate(j){
 const rows=[];
 function visit(suites){ for(const s of suites){for(const x of s.specs??[]){
  assert.equal(x.tests.length,1);
  const t=x.tests[0]; const file=path.basename(x.file);
  if(x.title===soloHuntTitle) assert.equal(x.file,soloAudioFile);
  if(iphone&&x.id===ACCOUNT_PROFILE_LOCATION.id&&x.title===ACCOUNT_PROFILE_LOCATION.title)assert.equal(x.file,ACCOUNT_PROFILE_LOCATION.file);
  assert(/^[a-z0-9-]+\.spec\.mjs$/.test(file)); assert(x.id && x.title && t.projectName===project); if(tablet||iphone)assert.equal(t.projectId,project);
  const stem=file.replace(/\.spec\.mjs$/,''); assert(A.has(stem)!==B.has(stem));
  rows.push({id:x.id,file,title:x.title,...(phone||iphone?{line:x.line,column:x.column}:{}),group:A.has(stem)?'A':'B',t});
 } visit(s.suites??[]);}}
 visit(j.suites); assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);
 assert.equal(new Set(rows.map(x=>JSON.stringify([x.file,x.title]))).size,rows.length);
 assert.equal(j.errors?.length,0); return rows;
}
const key=r=>JSON.stringify([r.id,r.file,r.title,r.group,...(phone||iphone?[r.line,r.column]:[])]);
const keys=rows=>rows.map(key).sort();
// Playwright 1.55.0 can report the raw Babel-generated declaration instead of
// its source-mapped location. #567 iPhone push proved original 21:1 -> 38:1
// for this one unchanged source; preserve all other identity/location gates.
const ACCOUNT_PROFILE_LOCATION={
 file:'account-profile-smoke.spec.mjs',
 title:'restored collections, account entry and weekly elite contracts are visible',
 id:'7dfda34bce0b54cf29b4-4756fd67fabb660b220c',
 playwrightVersion:'1.55.0',
 sourceSha256:'91a1b29ac5ce2178493b487c893f311f22e9bbdf8c84657062acb49aa5321f02',
 original:21,generated:38,column:1,
};
function isAccountProfileCase(row){
 const c=ACCOUNT_PROFILE_LOCATION;
 return row.id===c.id&&row.file===c.file&&row.title===c.title&&row.group==='A'&&row.column===c.column&&row.t.projectId==='iphone-webkit'&&row.t.projectName==='iphone-webkit';
}
function shardComparisonKeys(rows,expected,a,g,source,reportVersion,catalogVersion){
 if(!iphone||a.project!=='iphone-webkit'||g!=='A')return keys(rows);
 const c=ACCOUNT_PROFILE_LOCATION;
 const reported=rows.filter(isAccountProfileCase),listed=expected.filter(isAccountProfileCase);
 if(reported.length!==1||listed.length!==1)return keys(rows);
 // The pinned declaration must anchor the catalog even if both reports happen
 // to agree on a bad line. Changed source leaves the existing strict default.
 const sourceMatches=Buffer.isBuffer(source)&&fingerprint(source)===c.sourceSha256;
 if(sourceMatches)assert.equal(listed[0].line,c.original,'account profile catalog declaration drift');
 if(reported[0].line!==c.generated||listed[0].line!==c.original)return keys(rows);
 // No general line tolerance: wrong source/identity/coordinates still fail.
 assert(sourceMatches,'account profile source location alias not authorized');
 assert(reportVersion===c.playwrightVersion&&catalogVersion===c.playwrightVersion,'account profile Playwright version location alias not authorized');
 const lines=source.toString('utf8').split(/\r?\n/);
 const declaration=`test('${c.title}', async ({ page }, testInfo) => {`;
 assert.equal(lines[c.original-1],declaration);assert.equal(lines.filter(line=>line===declaration).length,1);
 return keys(rows.map(row=>row===reported[0]?{...row,line:c.original}:row));
}
function proof(j,a){
 for(const c of (tablet||iphone?[j.config,...j.config.projects]:[j.config])) {
 const m=c.metadata;
 assert.equal(m.ci.commitHash,a.checkout); assert.equal(m.gitCommit.hash,a.checkout);
 if(a.event==='push'){
  assert(tablet||iphone);
  assert.equal(m.ci.prBaseHash,undefined);assert.equal(m.ci.prHref,undefined);
  assert.equal(m.ci.commitHref,`https://github.com/${repo}/commit/${a.checkout}`);
  assert.equal(m.gitCommit.subject,a.subject);assert.equal(m.gitCommit.branch,baseRef);
 }else{
  assert.equal(m.ci.prBaseHash,a.parents[0]);
  assert.equal(m.gitCommit.subject,`Merge ${a.parents[1]} into ${a.parents[0]}`);
  assert.equal(m.ci.prHref,`https://github.com/${repo}/pull/${a.number}`);
 }
 assert.equal(m.ci.buildHref,`https://github.com/${repo}/actions/runs/${a.run}`);
 }
}
function validateShard(j,a,g,expected,accountProfileSource,catalogVersion){
 proof(j,a); const rows=enumerate(j);
 assert(rows.every(x=>x.group===g));
 assert.deepEqual(shardComparisonKeys(rows,expected,a,g,accountProfileSource,j.config.version,catalogVersion),keys(expected.filter(x=>x.group===g)));
 for(const {file,title,t,line,column} of rows){
  const skip=(!iphone && file==='block-20-main-menu.spec.mjs' && title===skipTitle && (!phone || (line===404 && column===1)))
   || ((phone||iphone) && file==='visual-room-chunks.spec.mjs' && title==='critical room visual evidence covers iOS and Android tablets' && line===193 && column===1) || registeredHuntSkip(file,title);
  assert.equal(t.results.length,1); assert.equal(t.results[0].retry,0);
  if(tablet||iphone){assert.deepEqual(t.results[0].errors,[]); assert(!t.results[0].error); assert.equal(t.results[0].parallelIndex,0); assert(Number.isSafeInteger(t.results[0].workerIndex)&&t.results[0].workerIndex>=0); assert(Number.isFinite(t.results[0].duration)&&t.results[0].duration>=0);}
  assert.equal(t.results[0].status,skip?'skipped':'passed');
  assert.equal(t.expectedStatus,skip?'skipped':'passed'); assert.equal(t.status,skip?'skipped':'expected');
 }
 if(iphone&&g==='A'){
   const t=rows.find(x=>x.file==='worldboss-block1.spec.mjs'&&x.title==='world boss loads the original FBX and accepts movement plus dash')?.t;
   assert(t);const images=t.results[0].attachments.filter(x=>x.name==='worldboss-block1-ready.png'&&x.contentType==='image/png');
   assert.equal(images.length,1);const encoded=images[0].body;
   assert(typeof encoded==='string'&&encoded.length<=24*1024*1024);
   const img=Buffer.from(encoded,'base64');assert.equal(img.toString('base64'),encoded);
   assert(img.length>=33&&img.length<=16*1024*1024);validateTabletPng(img,1179,2556);
 }
 const skips=rows.filter(r=>r.t.status==='skipped').length;
 assert.equal(skips,g==='A'?(phone?2:1):expected.filter(x=>registeredHuntSkip(x.file,x.title)).length);
 assert.deepEqual([j.stats.expected,j.stats.skipped,j.stats.unexpected,j.stats.flaky],[rows.length-skips,skips,0,0]);
}
function normalizedTabletConfig(config,{catalog=false}={}){
 const {metadata,reporter,projects,...core}=config;assert.equal(core.workers,1);assert.equal(core.shard??null,null);
 const strip=m=>{const {actualWorkers,...rest}=m??{};if(catalog){assert(actualWorkers===undefined||actualWorkers===1);const {ci,gitCommit,gitDiff,...configured}=rest;return configured}assert.equal(actualWorkers,1);return rest;};
 assert(Array.isArray(projects));assert.equal(projects.filter(p=>p.name===project).length,1);for(const p of projects){assert.equal(p.retries,0);assert.equal(p.repeatEach,1);}
 return {...core,metadata:strip(metadata),projects:projects.map(({metadata,...p})=>({...p,metadata:strip(metadata)}))};
}
function join(cat,ar,br,a,ra,rb,{expectSoloAudio=false,expectSoloHunt=false,accountProfileSource=null}={}){
 const rows=enumerate(cat);
 if(tablet||iphone){
  assert.deepEqual([cat.stats.expected,cat.stats.skipped,cat.stats.unexpected,cat.stats.flaky],[0,rows.length,0,0]);
  for(const x of rows){assert.deepEqual(x.t.results,[]);assert.equal(x.t.expectedStatus,'passed');}
  const cfg=normalizedTabletConfig(cat.config,{catalog:true});
  assert.deepEqual(normalizedTabletConfig(ar.config,{catalog:true}),cfg);assert.deepEqual(normalizedTabletConfig(br.config,{catalog:true}),cfg);assert.deepEqual(normalizedTabletConfig(ar.config),normalizedTabletConfig(br.config));
  if(tablet){const chapterRows=rows.filter(x=>x.file==='kaykit-chapter-evidence.spec.mjs');
  assert.deepEqual(chapterRows.map(x=>x.title).sort(),CHAPTER_TITLES,'tablet chapter exact scope drift');assert(chapterRows.every(x=>x.group==='B'),'chapter cohort drift');}
 }
 // The Settings safe-area regression is a required Cohort A case on every profile.
 const settingsRows=rows.filter(x=>x.file==='block-20-main-menu.spec.mjs' && x.title==='Block 20 Settings header and back button clear the portrait top safe area');
 assert.equal(settingsRows.length,1);
 assert.equal(settingsRows[0].group,'A');
 const audioRows=rows.filter(x=>x.file===soloAudioFile && x.title===soloAudioTitle);
 assert.equal(audioRows.length,expectSoloAudio?1:0);
 if(expectSoloAudio) assert.equal(audioRows[0].group,'B');
 const expectedCounts=phone?[46,31]:ipad?[35,41]:iphone?[43,34]:[43,35];
 if(expectSoloAudio) expectedCounts[1]++;
 assertHuntCatalog(rows,expectSoloHunt);
 if(expectSoloHunt) expectedCounts[1]++;
 const huntSkip=expectSoloHunt&&!phone?1:0;

 assert.equal(rows.length,expectedCounts[0]+expectedCounts[1]);
 assert.deepEqual([rows.filter(x=>x.group==='A').length,rows.filter(x=>x.group==='B').length],expectedCounts);
 for(const [receipt,group] of [[ra,'A'],[rb,'B']]) assert.deepEqual(receipt,{...a,group});
 validateShard(ar,a,'A',rows,accountProfileSource,cat.config.version);validateShard(br,a,'B',rows,accountProfileSource,cat.config.version);
 const reports=[ar,br];
 const start=Math.min(...reports.map(j=>Date.parse(j.stats.startTime)));
 const end=Math.max(...reports.map(j=>Date.parse(j.stats.startTime)+j.stats.duration));
 assert(Number.isFinite(start)&&Number.isFinite(end)&&end>start);
 return {...ar,suites:[...ar.suites,...br.suites],stats:{...ar.stats,startTime:new Date(start).toISOString(),duration:end-start,expected:rows.length-(phone?2:1)-huntSkip,skipped:(phone?2:1)+huntSkip}};
}
function publish(target,report){
 // A complete file appears atomically, and an existing canonical result cannot be replaced accidentally.
 const dir=fs.mkdtempSync(path.join(path.dirname(target),'.fgr-join-'));
 try{ const temp=path.join(dir,'report.json');fs.writeFileSync(temp,JSON.stringify(report),{flag:'wx'});fs.linkSync(temp,target);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function lastRunProof(dir){const raw=fs.readFileSync(path.join(dir,'last-run.json'));assert.deepEqual(JSON.parse(raw),{status:'passed',failedTests:[]},'last-run marker not passed');return fingerprint(raw);}
const CRC_TABLE=Uint32Array.from({length:256},(_,i)=>{let r=i;for(let k=0;k<8;k++)r=(r>>>1)^((r&1)?0xedb88320:0);return r>>>0;});
function pngCrc(b){let crc=0xffffffff;for(const byte of b)crc=(crc>>>8)^CRC_TABLE[(crc^byte)&255];return (crc^0xffffffff)>>>0;}
function validateTabletPng(b,expectedWidth=1600,expectedHeight=2560){
 assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');let off=8,width,height,channels,pngDone=false,hadHeader=false,hadData=false,dataEnded=false;const data=[];
 while(off<b.length){assert(off+12<=b.length,'truncated PNG chunk');const len=b.readUInt32BE(off),end=off+12+len;assert(end<=b.length,'truncated PNG data');const type=b.toString('ascii',off+4,off+8),payload=b.subarray(off+8,end-4);assert(/^[A-Za-z]{4}$/.test(type),'bad PNG chunk name');assert.equal(pngCrc(b.subarray(off+4,end-4)),b.readUInt32BE(end-4),'PNG CRC mismatch');
  if(!hadHeader){assert.equal(type,'IHDR');assert.equal(len,13);width=payload.readUInt32BE(0);height=payload.readUInt32BE(4);assert.equal(width,expectedWidth);assert.equal(height,expectedHeight);assert.equal(payload[8],8);assert([2,6].includes(payload[9]),'unexpected screenshot color type');channels=payload[9]===2?3:4;assert.deepEqual([...payload.subarray(10)], [0,0,0]);hadHeader=true;}
  else if(type==='IDAT'){assert(!dataEnded);hadData=true;data.push(payload);}
  else if(type==='IEND'){assert(hadData&&len===0&&end===b.length,'incomplete PNG IEND');pngDone=true;break;}
  else{assert(type!=='IHDR'&&(type==='PLTE'||type[0]===type[0].toLowerCase()),'unknown critical PNG chunk');if(hadData)dataEnded=true;}
  off=end;
 }
 assert(pngDone&&hadData,'missing complete image');const compressed=Buffer.concat(data),stride=width*channels+1,expected=stride*height;
 const decoded=inflateSync(compressed,{maxOutputLength:expected+1,info:true});assert.equal(decoded.buffer.length,expected,'PNG image size');assert.equal(decoded.engine.bytesWritten,compressed.length,'PNG trailing deflate bytes');for(let y=0;y<height;y++)assert(decoded.buffer[y*stride]<=4,'invalid scanline filter');return {width,height};
}
function chapterManifest(dir){
 const d=path.join(dir,'chapter-media');assert(fs.lstatSync(d).isDirectory()&&!fs.lstatSync(d).isSymbolicLink());
 assert.deepEqual(fs.readdirSync(d).sort(),CHAPTER_MEDIA,'chapter original membership drift');
 const entries=CHAPTER_MEDIA.map(name=>{const f=path.join(d,name);const st=fs.lstatSync(f);assert(st.isFile()&&!st.isSymbolicLink()&&st.size>=33&&st.size<=16*1024*1024,'invalid chapter PNG size');const b=fs.readFileSync(f);const {width,height}=validateTabletPng(b);return {name,bytes:b.length,sha256:fingerprint(b),width,height};});
 return Buffer.from(JSON.stringify({version:1,project,entries})+'\n');
}
function createTabletProof(g,reportPath){const dir=path.dirname(reportPath);const lastRunSha256=lastRunProof(dir);if(g==='A')return {lastRunSha256};const raw=chapterManifest(dir);fs.writeFileSync(path.join(dir,'chapter-media-manifest.json'),raw,{flag:'wx'});return {lastRunSha256,chapterMediaManifestSha256:fingerprint(raw)};}
function verifyTabletProof(g,reportPath,receipt){const dir=path.dirname(reportPath);assert.equal(receipt.lastRunSha256,lastRunProof(dir));delete receipt.lastRunSha256;if(g==='B'){const raw=fs.readFileSync(path.join(dir,'chapter-media-manifest.json'));assert.equal(receipt.chapterMediaManifestSha256,fingerprint(raw));assert.deepEqual(raw,chapterManifest(dir));delete receipt.chapterMediaManifestSha256;}else assert(!Object.hasOwn(receipt,'chapterMediaManifestSha256'));}
export {A,B,configuration,enumerate,join,requiresSoloAudioCase,requiresSoloHuntCase,assertHuntCatalog,registeredHuntSkip,chapterManifest,lastRunProof,validateTabletPng,fixedTargetPushAuthority,authorizeTargetPush,bindTargetPushReceipt,bindIphoneReadyReceipt,bindOrdinaryDraftTabletReceipt,proof};
if(process.argv[1]===new URL(import.meta.url).pathname){
 const [mode,...args]=process.argv.slice(2);
 if(mode==='authorize-target-push'){assert.equal(args.length,1);authorizeTargetPush(read(args[0]));}
 else if(mode==='authorize-draft-tablet'){
  assert.equal(args.length,3);
  const event=read(process.env.GITHUB_EVENT_PATH),merge=read(args[1]);
  assert(process.env.GITHUB_JOB==='fgr-plan');
  const bound=bindOrdinaryDraftTabletReceipt(fs.readFileSync(args[0]),process.env,event,{checkout:git('rev-parse','HEAD'),merge:merge.sha,parents:merge.parents?.map(p=>p.sha),tree:merge.tree?.sha,changedFiles:fs.readFileSync(args[2],'utf8').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).sort()});
  console.log(bound.selectorSha256);
 }
 else if(mode==='args') {
  const [g]=args;assert(['A','B','ALL'].includes(g));
  for(const x of [...configuration,...(g==='ALL'?[]:[...(g==='A'?A:B)].map(s=>`tests/${s.replaceAll('-','[-]')}[.]spec[.]mjs$`))])console.log(x);
 }else if(mode==='receipt'){
  const [g,build]=args;assert(['A','B'].includes(g));const report=fs.readFileSync(args[2]); const a=authority(build); proof(JSON.parse(report),a); console.log(JSON.stringify({...a,group:g,reportSha256:fingerprint(report),...(g==='A'?{catalogSha256:fingerprint(fs.readFileSync(args[3]))}:{}),...(tablet?createTabletProof(g,args[2]):iphone?{lastRunSha256:lastRunProof(path.dirname(args[2]))}:{})}));
 }else if(mode==='join'){
  const [catalog,aReport,bReport,receiptA,receiptB,build,out]=args;
  const ar=fs.readFileSync(aReport),br=fs.readFileSync(bReport);const ra=read(receiptA),rb=read(receiptB);
  const cat=fs.readFileSync(catalog);assert.equal(ra.catalogSha256,fingerprint(cat));assert(!Object.hasOwn(rb,'catalogSha256'));delete ra.catalogSha256;
  assert.equal(ra.reportSha256,fingerprint(ar));assert.equal(rb.reportSha256,fingerprint(br));
  delete ra.reportSha256;delete rb.reportSha256;
  if(tablet){verifyTabletProof('A',aReport,ra);verifyTabletProof('B',bReport,rb);}else if(iphone){for(const [receipt,reportPath] of [[ra,aReport],[rb,bReport]]){assert.equal(receipt.lastRunSha256,lastRunProof(path.dirname(reportPath)));delete receipt.lastRunSha256;assert(!Object.hasOwn(receipt,'chapterMediaManifestSha256'));}}
  const a=authority(build);
  const soloSpecSource=git('show',`${a.checkout}:artifacts/dungeon-rpg/tests/${soloAudioFile}`);
  const expectSoloAudio=requiresSoloAudioCase(soloSpecSource),expectSoloHunt=requiresSoloHuntCase(soloSpecSource);
  const accountProfileSource=iphone?execFileSync('git',['show',`${a.checkout}:artifacts/dungeon-rpg/tests/${ACCOUNT_PROFILE_LOCATION.file}`]):null;
  publish(out,join(JSON.parse(cat),JSON.parse(ar),JSON.parse(br),a,ra,rb,{expectSoloAudio,expectSoloHunt,accountProfileSource}));
 }else throw new Error('usage: args ALL|A|B; receipt A|B BUILD_SHA256 REPORT [CATALOG]; join CATALOG A B RECEIPT_A RECEIPT_B BUILD_SHA256 NEW_REPORT');
}

