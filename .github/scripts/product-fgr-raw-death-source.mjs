#!/usr/bin/env node
// Source-only Product producer. Nothing in this module admits or reuses FGR rows.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {prepareEvidence} from '../../artifacts/dungeon-rpg/scripts/prepare-player-death-success-evidence.mjs';
import {verifyTerminal} from './fgr-terminal-proof.mjs';

const REPO='ys2mm422yb-max/DungeonVeil', TARGET='fix/mobile-telegraphs-room-21-50-balance';
const PROJECT='android-tablet-chromium', WORKFLOW='.github/workflows/product-autopilot-qa.yml';
const CHAPTER='kaykit-chapter-evidence.spec.mjs', FILE='player-death-state.spec.mjs';
const TITLE='solo death uses an explicit visual death state before the final overlay';
const CAP=25*1024*1024, sha=b=>createHash('sha256').update(b).digest('hex');
const isSha=v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v);
const normalFlag=v=>v===undefined||v===''||v==='0';
const positive=v=>typeof v==='string'&&/^[1-9][0-9]*$/.test(v)&&Number.isSafeInteger(Number(v));

export function sourceAuthority(env,event,git,eventDigest){
 const pr=event?.pull_request;
 assert.equal(env.GITHUB_ACTIONS,'true');
 assert.equal(env.GITHUB_REPOSITORY,REPO);
 assert.equal(env.GITHUB_SERVER_URL,'https://github.com');
 assert.equal(env.GITHUB_EVENT_NAME,'pull_request');
 assert.equal(env.GITHUB_JOB,'automatic-product-journeys');
 assert.equal(env.BROWSER_PROJECT,PROJECT);
 assert.equal(env.GITHUB_RUN_ATTEMPT,'1');
 const flags={DV_OFFLINE_FIXTURE:env.DV_OFFLINE_FIXTURE??null,DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE:env.DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE??null};
 assert(normalFlag(env.DV_OFFLINE_FIXTURE)&&normalFlag(env.DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE),'non-normal runtime flag');
 assert(positive(env.GITHUB_RUN_ID));
 assert(['opened','synchronize','reopened','ready_for_review'].includes(event.action));
 assert.equal(event.repository?.full_name,REPO);
 assert.equal(event.number,pr?.number);
 assert(Number.isSafeInteger(pr?.number)&&pr.number>0&&typeof pr.draft==='boolean');
 assert.equal(pr.base?.repo?.full_name,REPO);
 assert.equal(pr.head?.repo?.full_name,REPO);
 assert.equal(pr.base.ref,TARGET);
 assert(isSha(pr.head.sha)&&isSha(pr.base.sha)&&isSha(env.GITHUB_SHA)&&isSha(git.tree));
 assert.equal(env.GITHUB_REF,'refs/pull/'+pr.number+'/merge');
 assert.equal(env.GITHUB_WORKFLOW_REF,REPO+'/'+WORKFLOW+'@'+env.GITHUB_REF);
 assert.equal(env.GITHUB_WORKFLOW_SHA,env.GITHUB_SHA);
 assert.equal(git.checkout,env.GITHUB_SHA);
 assert.deepEqual(git.parents,[pr.base.sha,pr.head.sha]);
 assert(/^[a-f0-9]{64}$/.test(eventDigest));
 // Workflows cannot claim cross-workflow source authority via their own metadata.
 // This is a Product-source proposal; future admission still must verify actual
 // REST run/job/event/artifact identities and immutable producer/current inputs.
 return {schema:1,kind:'product-raw-death-source-not-admission',repo:REPO,
   workflow:WORKFLOW,workflowId:317531758,workflowRef:env.GITHUB_WORKFLOW_REF,workflowSha:env.GITHUB_WORKFLOW_SHA,
   jobName:env.GITHUB_JOB,jobDisplayName:'automatic-product-journeys (android-tablet-chromium, chromium)',project:PROJECT,flags,
   event:'pull_request',action:event.action,pr:pr.number,draft:pr.draft,
   head:pr.head.sha,base:pr.base.sha,checkout:git.checkout,tree:git.tree,
   parents:git.parents,run:Number(env.GITHUB_RUN_ID),attempt:1,eventSha256:eventDigest};
}

function rows(report,count,authority){
 assert.deepEqual(report.errors,[]);
 assert.deepEqual([report.stats.expected,report.stats.skipped,report.stats.unexpected,report.stats.flaky],[count,0,0,0]);
 const config=report.config;
 assert(config?.workers===1&&config.shard==null&&Array.isArray(config.projects));
 assert.deepEqual(config.projects.map(p=>p.name).sort(),['android-chromium','android-tablet-chromium','ipad-portrait-webkit','iphone-webkit']);
 const selected=config.projects.find(p=>p.name===PROJECT);
 assert(selected?.retries===0&&selected.repeatEach===1);
 for(const {metadata} of [config,...config.projects]){
   assert.equal(metadata?.actualWorkers,1);
   assert.equal(metadata?.ci?.commitHash,authority.checkout);
   assert.equal(metadata?.gitCommit?.hash,authority.checkout);
   assert.equal(metadata?.ci?.buildHref,'https://github.com/'+REPO+'/actions/runs/'+authority.run);
   assert.equal(metadata?.ci?.prHref,'https://github.com/'+REPO+'/pull/'+authority.pr);
   assert.equal(metadata?.ci?.prBaseHash,authority.base);
 }
 const result=new Map(),caseIds=new Set();
 function visit(suites,ancestry=[]){
   assert(Array.isArray(suites));
   for(const s of suites){
     const trail=[...ancestry,s.title];
     for(const spec of s.specs??[]){
       assert(typeof spec.id==='string'&&spec.id&&typeof spec.file==='string'&&Number.isInteger(spec.line)&&Number.isInteger(spec.column));
       assert(!caseIds.has(spec.id),'duplicate raw case ID');caseIds.add(spec.id);
       assert(Array.isArray(spec.tests)&&spec.tests.length===1);
       const t=spec.tests[0];
       assert(t.projectName===PROJECT&&t.projectId===PROJECT&&t.expectedStatus==='passed'&&t.status==='expected');
       assert(Array.isArray(t.results)&&t.results.length===1);
       const run=t.results[0];
       assert(run.status==='passed'&&run.retry===0);
       assert.deepEqual(run.errors,[]);assert(run.error==null,'unexpected singular result error');
       const key=JSON.stringify([spec.file,spec.id,spec.title,spec.line,spec.column,t.projectName,trail]);
       assert(!result.has(key),'duplicate report row');
       result.set(key,{spec,trail});
     }
     if(s.suites)visit(s.suites,trail);
   }
 }
 visit(report.suites);
 assert.equal(result.size,count);
 return result;
}

export function validateReports(merged,complement,last,authority){
 assert.deepEqual(last,{status:'passed',failedTests:[]});
 const all=rows(merged,47,authority),rest=rows(complement,45,authority);
 for(const [key,value] of rest){
   assert.notEqual(value.spec.file,CHAPTER);
   assert.deepEqual(all.get(key),value,'raw complement row drift');
 }
 const remaining=[...all].filter(([key])=>!rest.has(key)).map(([,v])=>v.spec);
 assert.equal(remaining.length,2);
 assert(remaining.every(x=>x.file===CHAPTER));
 assert.deepEqual(remaining.map(x=>x.title).sort(),[
   'compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 1–59)',
   'compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 60–100)'
 ].sort());
 const deaths=[...rest.values()].filter(x=>x.spec.file===FILE&&x.spec.title===TITLE);
 assert.equal(deaths.length,1);
 const specFiles=[...new Set([...all.values()].map(x=>'tests/'+x.spec.file))].sort();
 assert.equal(specFiles.length,20,'unexpected full source spec coverage');
 return {spec:deaths[0].spec,specFiles};
}

async function safeBytes(file,cap=16*1024*1024){
 const absolute=path.resolve(file),stat=await fs.lstat(absolute);
 assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0&&stat.size<=cap);
 assert.equal(await fs.realpath(absolute),absolute);
 const bytes=await fs.readFile(absolute);
 assert.equal(bytes.length,stat.size);
 return bytes;
}
async function preflightRawSize(spec,report,resultsRoot){
 const root=await fs.realpath(path.resolve(resultsRoot));
 const inside=(p)=>{const r=path.relative(root,p);return r!==''&&!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep);};
 const a=spec.tests[0].results[0].attachments.filter(x=>x.contentType==='video/webm'||x.path?.endsWith('.webm'));
 assert.equal(a.length,1);assert(typeof a[0].path==='string'&&a[0].path);
 const names=path.isAbsolute(a[0].path)?[a[0].path]:[path.resolve(process.cwd(),a[0].path),path.resolve(path.dirname(report),a[0].path)];
 const matches=new Set();
 for(const n of names){
   try{
     const abs=path.resolve(n),real=await fs.realpath(abs),st=await fs.lstat(abs);
     if(inside(real)&&st.isFile()&&!st.isSymbolicLink()&&real===abs)matches.add(real);
   }catch(error){if(error.code!=='ENOENT')throw error;}
 }
 assert.equal(matches.size,1,'original video must resolve uniquely inside test-results');
 const video=[...matches][0],prefix=path.join(path.dirname(video),'player-death-solo-'+PROJECT);
 let sum=0;
 for(const f of [video,prefix+'.png',prefix+'.trace.json']){
   assert(inside(f)&&await fs.realpath(f)===f);
   const st=await fs.lstat(f);
   assert(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=CAP-sum,'original raw proof exceeds cap before staging');
   sum+=st.size;
 }
}
function nulFields(raw){
 assert(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=65536&&raw.at(-1)===0,'malformed execution marker');
 const fields=new TextDecoder('utf-8',{fatal:true}).decode(raw).split('\0');
 assert.equal(fields.pop(),'');
 return fields;
}
export function validateExecution(startRaw,exitRaw,authority,env,partition){
 const fields=nulFields(startRaw),done=nulFields(exitRaw);
 const [magic,run,attempt,checkout,event,project,presentOffline,offline,presentNegative,negative,ci,basePath,url,pwVersion,selected,output,...argv]=fields;
 assert.equal(magic,'product-raw-exec-v1');
 assert.deepEqual([run,attempt,checkout,event,project],[String(authority.run),String(authority.attempt),authority.checkout,authority.event,authority.project]);
 const unpack=(present,value)=>{
   assert(present===''||present==='x');
   if(present===''){assert.equal(value,'');return null;}
   assert(normalFlag(value),'unexpected effective runtime flag');return value;
 };
 const flags={DV_OFFLINE_FIXTURE:unpack(presentOffline,offline),DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE:unpack(presentNegative,negative)};
 assert.deepEqual(flags,authority.flags,'execution flags differ from source authority');
 assert(ci==='true'||ci==='1');
 assert.deepEqual([ci,basePath,url,pwVersion,selected],[env.CI,env.BASE_PATH,env.DUNGEON_VEIL_URL,env.PLAYWRIGHT_VERSION,env.SELECTED_PRODUCT_SPECS]);
 assert.equal(basePath,'/DungeonVeil/');assert.equal(url,'http://127.0.0.1:4173/DungeonVeil/');assert.equal(pwVersion,'1.55.0');
 assert.equal(output,path.join(partition,'02-rest.json'));
 const specs=selected.trim().split(/\s+/),chapter='tests/'+CHAPTER;
 assert(specs.length===20&&new Set(specs).size===20&&specs.filter(x=>x===chapter).length===1);
 assert.deepEqual(argv,['pnpm','exec','playwright','test',...specs.filter(x=>x!==chapter),'--config=playwright.regression.config.mjs','--project='+PROJECT]);
 assert.deepEqual(done,['product-raw-exit-v1',run,attempt,checkout,project,'0'],'wrong actual complement result');
 return {startRaw,exitRaw,metadata:{flags,ci,basePath,url,pwVersion,selectedSpecs:specs,argv,exitCode:0,
   startSha256:sha(startRaw),exitSha256:sha(exitRaw)}};
}

export async function stageRawProof({report,complement,lastRun,resultsRoot,authority,eventRaw,execution=null}){
 assert(Buffer.isBuffer(eventRaw)&&eventRaw.length>0&&eventRaw.length<=1024*1024&&sha(eventRaw)===authority.eventSha256,'original event bytes differ');
 const inputs={};
 for(const [key,file] of Object.entries({report,complement,lastRun})){
   const raw=await safeBytes(file); inputs[key]={raw,data:JSON.parse(raw)};
 }
 const {spec,specFiles}=validateReports(inputs.report.data,inputs.complement.data,inputs.lastRun.data,authority);
 if(execution)assert.deepEqual([...execution.metadata.selectedSpecs].sort(),specFiles,'recorded actual executed selection differs from original report specs');
 await preflightRawSize(spec,report,resultsRoot);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'product-raw-death-source-'));
 const proof=path.join(root,'player-death-success-evidence-product');
 try{
   // Use the unmodified FGR helper against the original pre-curation Product
   // report and its actual report-relative video/trace/PNG path; never relabel.
   await prepareEvidence({report,'results-root':resultsRoot,'output-root':proof,
      project:PROJECT,'head-sha':authority.head,'checkout-sha':authority.checkout,
      'run-id':String(authority.run),'run-attempt':String(authority.attempt)});
   // Use exported terminal verifier with real Product origin (not its FGR group-B CLI).
   const terminal=verifyTerminal({evidence:path.join(proof,'evidence'),video:path.join(proof,'video'),authority,project:PROJECT});
   // These reports must be quiescent between initial read and raw proof creation.
   for(const [key,file] of Object.entries({report,complement,lastRun}))assert.deepEqual(await safeBytes(file),inputs[key].raw,'source report changed during staging');
   const manifest={
     ...authority,
     ...(execution?{execution:execution.metadata}:{}),
     originalReportSha256:sha(inputs.report.raw),
     originalComplementReportSha256:sha(inputs.complement.raw),
     originalComplementLastRunSha256:sha(inputs.lastRun.raw),
     row:{id:spec.id,file:spec.file,title:spec.title,line:spec.line,column:spec.column},
     originalVideoManifestSha256:sha(await safeBytes(path.join(proof,'video','manifest.json'))),
     originalEvidenceManifestSha256:sha(await safeBytes(path.join(proof,'evidence','manifest.json'))),
     files:terminal.files,
   };
   const output=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
   const executionBytes=execution?execution.startRaw.length+execution.exitRaw.length:0;
   assert(terminal.total+output.length+eventRaw.length+executionBytes<=CAP,'raw Product proof exceeds 25 MiB');
   await fs.writeFile(path.join(root,'source-authority.json'),output,{flag:'wx'});
   await fs.writeFile(path.join(root,'source-event.json'),eventRaw,{flag:'wx'});
   if(execution){
     await fs.writeFile(path.join(root,'source-execution.nul'),execution.startRaw,{flag:'wx'});
     await fs.writeFile(path.join(root,'source-exit.nul'),execution.exitRaw,{flag:'wx'});
   }
   return {root,proof,manifest};
 }catch(error){await fs.rm(root,{recursive:true,force:true});throw error;}
}

export function checkoutIdentity(workspace){
 const git=(...args)=>execFileSync('git',['-C',workspace,...args],{encoding:'utf8'}).trim();
 const checkout=git('rev-parse','HEAD');
 // A default Actions checkout is shallow. rev-list suppresses recorded parents
 // at shallow boundaries; raw commit object headers remain authoritative.
 const raw=git('cat-file','-p',checkout),header=raw.split('\n\n',1)[0].split('\n');
 const parents=header.filter(l=>l.startsWith('parent ')).map(l=>l.slice(7));
 const trees=header.filter(l=>l.startsWith('tree ')).map(l=>l.slice(5));
 assert(isSha(checkout)&&parents.length===2&&parents.every(isSha)&&trees.length===1&&isSha(trees[0]));
 assert.equal(git('rev-parse','HEAD^{tree}'),trees[0]);
 return {checkout,parents,tree:trees[0]};
}
async function main(){
 const e=process.env,workspace=path.resolve(e.GITHUB_WORKSPACE??'');
 const eventRaw=await safeBytes(e.GITHUB_EVENT_PATH,1024*1024);
 const authority=sourceAuthority(e,JSON.parse(eventRaw),checkoutIdentity(workspace),sha(eventRaw));
 const resultsRoot=path.join(workspace,'artifacts/dungeon-rpg/test-results');
 const partition=path.join(e.RUNNER_TEMP,'product-partition-proof-'+PROJECT);
 const execution=validateExecution(await safeBytes(path.join(partition,'raw-source-execution.nul'),65536),
   await safeBytes(path.join(partition,'raw-source-exit.nul'),65536),authority,e,partition);
 const result=await stageRawProof({report:path.join(resultsRoot,'full-game-results.json'),
    complement:path.join(partition,'02-rest.json'),lastRun:path.join(partition,'complement-last-run.json'),resultsRoot,authority,eventRaw,execution});
 try{
   execFileSync(process.execPath,[path.join(workspace,'artifacts/dungeon-rpg/scripts/assert-artifact-budget.mjs'),
     '--max-mb','25','--label','raw Product terminal source proof',result.root],{stdio:'inherit'});
   assert(e.GITHUB_OUTPUT,'missing GitHub step output');
   await fs.appendFile(e.GITHUB_OUTPUT,'source_root='+result.root+'\n');
 }catch(error){await fs.rm(result.root,{recursive:true,force:true});throw error;}
 console.log('Prepared raw original Product terminal proof only. No FGR admission.');
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await main();
