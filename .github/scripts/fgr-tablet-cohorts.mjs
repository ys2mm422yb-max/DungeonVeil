import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const project = process.env.BROWSER_PROJECT || 'android-tablet-chromium';
assert(['android-tablet-chromium','ipad-portrait-webkit','android-chromium'].includes(project));
const baseRef = 'fix/mobile-telegraphs-room-21-50-balance';
const repo = 'ys2mm422yb-max/DungeonVeil';
const grepInvert = 'rooms 1-50 produce stable visual evidence across the full run|full room visual evidence';
const A = new Set('visual-room-chunks visual-audit block-20-main-menu guild-mail-equipment-visual companion-free-movement-evidence worldboss-block1 new-run-preload-deadline companion-runtime armor-cloud-restore-render full-game-smoke upgrade-prestige-mobile-hotfix loading-continuity autopilot-outside-guild menu-turn-sentinel account-profile-smoke codex-visual-library armor-balance-smoke'.split(' '));
const B = new Set('kaykit-chapter-evidence upgrade-prestige-visual autopilot-product-journeys spectator-performance player-death-state solo-equipment-legacy guild-raid-lobby-mobile run-gift-authority visible-upgrade-prestige guild-raid-language-portals main-menu-reference solo-equipment-resume mobile-resource-upgrade transient-ui-visual-audit spectator-death-state reduced-motion-menu equipment-responsive profile-layout'.split(' '));
const ipad=project==='ipad-portrait-webkit';
const phone=project==='android-chromium';
if(ipad){ const transfer='companion-free-movement-evidence'; assert(A.delete(transfer)); assert(!B.has(transfer)); B.add(transfer); }
if(phone){ const transfer='autopilot-product-journeys'; assert(B.delete(transfer)); assert(!A.has(transfer)); A.add(transfer); }
const skipTitle = 'Block 20 installed iPhone menu preserves portrait and touch through lifecycle';
const soloAudioTitle = 'Solo loads audio only after interaction and plays confirmed dash and hits';
const soloAudioFile = 'solo-equipment-resume.spec.mjs';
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
function authority(build){
 const e=process.env;
 const pr=read(e.GITHUB_EVENT_PATH).pull_request;
 const checkout=git('rev-parse','HEAD');
 const parents=git('show','-s','--format=%P','HEAD').split(' ');
 assert(e.GITHUB_EVENT_NAME==='pull_request' && e.GITHUB_REPOSITORY===repo && pr);
 assert(pr.base.ref===baseRef && pr.head.repo.full_name===repo);
 const draftPilot=pr.draft===true && pr.base.sha===target && /^fix\/ci-fgr-tablet-pilot-\d+$/.test(pr.head.ref)
   && typeof pr.body==='string' && pr.body.split(/\r?\n/).includes('<!-- dungeon-veil-fgr-tablet-pilot -->');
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
 assert(ready || (phone ? phoneDraft : ipad ? ipadDraft : draftPilot));
 assert(e.GITHUB_REF===`refs/pull/${pr.number}/merge` && checkout===e.GITHUB_SHA);
 assert.deepEqual(parents,[pr.base.sha,pr.head.sha]);
 assert(digest.test(build));
 return {...(ipad||phone?{project}:{}),checkout,parents,tree:git('rev-parse','HEAD^{tree}'),build,run:e.GITHUB_RUN_ID,attempt:e.GITHUB_RUN_ATTEMPT,number:pr.number};
}
function enumerate(j){
 const rows=[];
 function visit(suites){ for(const s of suites){for(const x of s.specs??[]){
  assert.equal(x.tests.length,1);
  const t=x.tests[0]; const file=path.basename(x.file);
  assert(/^[a-z0-9-]+\.spec\.mjs$/.test(file)); assert(x.id && x.title && t.projectName===project);
  const stem=file.replace(/\.spec\.mjs$/,''); assert(A.has(stem)!==B.has(stem));
  rows.push({id:x.id,file,title:x.title,...(phone?{line:x.line,column:x.column}:{}),group:A.has(stem)?'A':'B',t});
 } visit(s.suites??[]);}}
 visit(j.suites); assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);
 assert.equal(new Set(rows.map(x=>JSON.stringify([x.file,x.title]))).size,rows.length);
 assert.equal(j.errors?.length,0); return rows;
}
const key=r=>JSON.stringify([r.id,r.file,r.title,r.group,...(phone?[r.line,r.column]:[])]);
const keys=rows=>rows.map(key).sort();
function proof(j,a){
 const m=j.config.metadata;
 assert.equal(m.ci.commitHash,a.checkout); assert.equal(m.gitCommit.hash,a.checkout);
 assert.equal(m.ci.prBaseHash,a.parents[0]);
 assert.equal(m.gitCommit.subject,`Merge ${a.parents[1]} into ${a.parents[0]}`);
 assert.equal(m.ci.prHref,`https://github.com/${repo}/pull/${a.number}`);
 assert.equal(m.ci.buildHref,`https://github.com/${repo}/actions/runs/${a.run}`);
}
function validateShard(j,a,g,expected){
 proof(j,a); const rows=enumerate(j);
 assert(rows.every(x=>x.group===g));
 assert.deepEqual(keys(rows),keys(expected.filter(x=>x.group===g)));
 for(const {file,title,t,line,column} of rows){
  const skip=(file==='block-20-main-menu.spec.mjs' && title===skipTitle && (!phone || (line===404 && column===1)))
   || (phone && file==='visual-room-chunks.spec.mjs' && title==='critical room visual evidence covers iOS and Android tablets' && line===193 && column===1);
  assert.equal(t.results.length,1); assert.equal(t.results[0].retry,0);
  assert.equal(t.results[0].status,skip?'skipped':'passed');
  assert.equal(t.expectedStatus,skip?'skipped':'passed'); assert.equal(t.status,skip?'skipped':'expected');
 }
 const skips=rows.filter(r=>r.t.status==='skipped').length;
 assert.equal(skips,g==='A'?(phone?2:1):0);
 assert.deepEqual([j.stats.expected,j.stats.skipped,j.stats.unexpected,j.stats.flaky],[rows.length-skips,skips,0,0]);
}
function join(cat,ar,br,a,ra,rb,{expectSoloAudio=false}={}){
 const rows=enumerate(cat);
 // The Settings safe-area regression is a required Cohort A case on every profile.
 const settingsRows=rows.filter(x=>x.file==='block-20-main-menu.spec.mjs' && x.title==='Block 20 Settings header and back button clear the portrait top safe area');
 assert.equal(settingsRows.length,1);
 assert.equal(settingsRows[0].group,'A');
 const audioRows=rows.filter(x=>x.file===soloAudioFile && x.title===soloAudioTitle);
 assert.equal(audioRows.length,expectSoloAudio?1:0);
 if(expectSoloAudio) assert.equal(audioRows[0].group,'B');
 const expectedCounts=phone?[46,31]:ipad?[35,41]:[43,34];
 if(expectSoloAudio) expectedCounts[1]++;

 assert.equal(rows.length,expectedCounts[0]+expectedCounts[1]);
 assert.deepEqual([rows.filter(x=>x.group==='A').length,rows.filter(x=>x.group==='B').length],expectedCounts);
 for(const [receipt,group] of [[ra,'A'],[rb,'B']]) assert.deepEqual(receipt,{...a,group});
 validateShard(ar,a,'A',rows);validateShard(br,a,'B',rows);
 const reports=[ar,br];
 const start=Math.min(...reports.map(j=>Date.parse(j.stats.startTime)));
 const end=Math.max(...reports.map(j=>Date.parse(j.stats.startTime)+j.stats.duration));
 assert(Number.isFinite(start)&&Number.isFinite(end)&&end>start);
 return {...ar,suites:[...ar.suites,...br.suites],stats:{...ar.stats,startTime:new Date(start).toISOString(),duration:end-start,expected:rows.length-(phone?2:1),skipped:phone?2:1}};
}
function publish(target,report){
 // A complete file appears atomically, and an existing canonical result cannot be replaced accidentally.
 const dir=fs.mkdtempSync(path.join(path.dirname(target),'.fgr-join-'));
 try{ const temp=path.join(dir,'report.json');fs.writeFileSync(temp,JSON.stringify(report),{flag:'wx'});fs.linkSync(temp,target);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
}
export {A,B,configuration,enumerate,join,requiresSoloAudioCase};
if(process.argv[1]===new URL(import.meta.url).pathname){
 const [mode,...args]=process.argv.slice(2);
 if(mode==='args') {
  const [g]=args;assert(['A','B','ALL'].includes(g));
  for(const x of [...configuration,...(g==='ALL'?[]:[...(g==='A'?A:B)].map(s=>`tests/${s.replaceAll('-','[-]')}[.]spec[.]mjs$`))])console.log(x);
 }else if(mode==='receipt'){
  const [g,build]=args;assert(['A','B'].includes(g));const report=fs.readFileSync(args[2]); const a=authority(build); proof(JSON.parse(report),a); console.log(JSON.stringify({...a,group:g,reportSha256:fingerprint(report),...(g==='A'?{catalogSha256:fingerprint(fs.readFileSync(args[3]))}:{})}));
 }else if(mode==='join'){
  const [catalog,aReport,bReport,receiptA,receiptB,build,out]=args;
  const ar=fs.readFileSync(aReport),br=fs.readFileSync(bReport);const ra=read(receiptA),rb=read(receiptB);
  const cat=fs.readFileSync(catalog);assert.equal(ra.catalogSha256,fingerprint(cat));assert(!Object.hasOwn(rb,'catalogSha256'));delete ra.catalogSha256;
  assert.equal(ra.reportSha256,fingerprint(ar));assert.equal(rb.reportSha256,fingerprint(br));
  delete ra.reportSha256;delete rb.reportSha256;
  const a=authority(build);
  const expectSoloAudio=requiresSoloAudioCase(git('show',`${a.checkout}:artifacts/dungeon-rpg/tests/${soloAudioFile}`));
  publish(out,join(JSON.parse(cat),JSON.parse(ar),JSON.parse(br),a,ra,rb,{expectSoloAudio}));
 }else throw new Error('usage: args ALL|A|B; receipt A|B BUILD_SHA256 REPORT [CATALOG]; join CATALOG A B RECEIPT_A RECEIPT_B BUILD_SHA256 NEW_REPORT');
}

