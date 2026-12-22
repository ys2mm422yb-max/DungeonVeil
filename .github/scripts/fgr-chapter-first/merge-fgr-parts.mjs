import fs from 'node:fs';
import assert from 'node:assert/strict';
const chapter='kaykit-chapter-evidence.spec.mjs', project='android-tablet-chromium';
const CHAPTER_TITLES = ['compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 1–59)','compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 60–100)'].sort();
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const same=(a,b,msg)=>assert.deepEqual(a,b,msg);
function configWithoutReportNoise(config, compareCatalog=false){
 assert(config&&typeof config==='object','missing Playwright config');
 const {reporter:_reporter,metadata,projects,...core}=config;
 const stableMeta=m=>{
  const {actualWorkers,...rest}=m??{};
  if(actualWorkers!==undefined)assert.equal(actualWorkers,1,'unexpected actual workers');
  if(!compareCatalog)return rest;
  // Playwright's --list does not run the Git metadata setup plugin.
  const {ci,gitCommit,gitDiff,...configured}=rest;
  return configured;
 };
 assert.equal(core.workers,1,'unexpected workers');
 assert.equal(core.shard??null,null,'unexpected shard');
 assert(Array.isArray(projects),'missing project config');
 const tablet=projects.find(p=>p.name===project);
 assert(tablet&&tablet.retries===0&&tablet.repeatEach===1,'unexpected tablet retries/repeat');
 return {...core,metadata:stableMeta(metadata),projects:projects.map(({metadata,...p})=>({...p,metadata:stableMeta(metadata)}))};
}
function verifyHostedProvenance(config,env){
 if(env.GITHUB_ACTIONS!=='true')return;
 const event=read(env.GITHUB_EVENT_PATH);
 const hasPR=env.GITHUB_EVENT_NAME==='pull_request';
 const pr=event.pull_request;
 const sha=env.GITHUB_SHA,base=pr?.base?.sha;
 const slug=env.GITHUB_REPOSITORY,run=env.GITHUB_RUN_ID, server=env.GITHUB_SERVER_URL;
 assert(/^[a-f0-9]{40}$/.test(sha??'')&&/^\d+$/.test(run??'')&&
  /^https:\/\//.test(server??'')&&/^[^/]+\/[^/]+$/.test(slug??''),'missing exact hosted provenance');
 if(hasPR)assert(/^[a-f0-9]{40}$/.test(base??'')&&Number.isInteger(pr?.number),'missing exact PR provenance');
 else assert(!pr&&['push','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME),'unexpected hosted event');
 const url=server+'/'+slug;
 for(const {metadata} of [config,...config.projects]){
  const ci=metadata?.ci,git=metadata?.gitCommit;
  assert(ci&&git,'missing recorded CI/Git provenance');
  assert.equal(ci.commitHash,sha,'wrong CI merge SHA');
  assert.equal(git.hash,sha,'wrong checked-out merge SHA');
  assert.equal(ci.buildHref,url+'/actions/runs/'+run,'wrong Actions run');
  assert.equal(ci.prBaseHash,hasPR?base:undefined,'wrong PR base SHA');
  assert.equal(ci.prHref,hasPR?url+'/pull/'+pr.number:undefined,'wrong pull request');
 }
}
function enumerate(report,checkRuns){
 assert(Array.isArray(report?.suites)&&Array.isArray(report.errors)&&report.stats,'invalid report');
 const out=new Map();
 function visit(suites){
  for(const s of suites) {
   for(const sp of s.specs??[]){
    for(const test of sp.tests??[]){
     assert.equal(test.projectName,project,'wrong project');
     const file=sp.file??s.file;
     assert(typeof sp.id==='string'&&sp.id&&typeof file==='string'&&file,'unstable case identity');
     assert(typeof sp.title==='string'&&Number.isInteger(sp.line)&&Number.isInteger(sp.column),'missing case coordinates');
     const id=JSON.stringify([file,sp.id,test.projectName,sp.title]);assert(!out.has(id),'duplicate case');
     if(checkRuns){assert(Array.isArray(test.results)&&test.results.length===1,'missing result or retry');assert.equal(test.results[0].retry,0,'retry occurred');}
     out.set(id,{file,title:sp.title,test});
    }
   }
   visit(s.suites??[]);
  }
 }
 visit(report.suites);assert(out.size,'no cases');return out;
}
export function combine(canonical,first,rest,env=process.env){
 const cfg=configWithoutReportNoise(canonical.config,true);
 same(configWithoutReportNoise(first.config,true),cfg,'chapter configuration differs');
 same(configWithoutReportNoise(rest.config,true),cfg,'complement configuration differs');
 same(configWithoutReportNoise(first.config),configWithoutReportNoise(rest.config),'execution configuration or Git metadata differs');
 verifyHostedProvenance(first.config,env);
 const frozen=enumerate(canonical,false),a=enumerate(first,true),b=enumerate(rest,true);
 assert(canonical.errors.length===0,'canonical discovery has errors');
 assert.deepEqual([canonical.stats.expected,canonical.stats.skipped,canonical.stats.unexpected,canonical.stats.flaky],[0,frozen.size,0,0],'canonical must be list-only');
 for(const {test} of frozen.values()){ assert.deepEqual(test.results,[],'canonical contains execution results');assert.equal(test.expectedStatus,'passed','canonical expected status drift'); }
 assert(a.size===2&&[...a.values()].every(x=>x.file===chapter)&&![...b.values()].some(x=>x.file===chapter),'partition membership drift');
 same([...a.values()].map(x=>x.title).sort(),CHAPTER_TITLES,'tablet chapter title drift');
 same([...frozen.values()].filter(x=>x.file===chapter).map(x=>x.title).sort(),CHAPTER_TITLES,'canonical tablet chapter scope drift');
 assert([...a.keys()].every(k=>!b.has(k)),'overlapping case sets');
 same([...a.keys(),...b.keys()].sort(),[...frozen.keys()].sort(),'missing/extra cases');
 const sum=k=>[first,rest].reduce((n,r)=>{assert(Number.isFinite(r.stats[k])&&r.stats[k]>=0,'invalid stats');return n+r.stats[k]},0);
 const statuses={expected:0,skipped:0,unexpected:0,flaky:0};
 for(const {file,title,test} of [...a.values(),...b.values()]){
  const permittedSkip=file==='block-20-main-menu.spec.mjs' && title==='Block 20 installed iPhone menu preserves portrait and touch through lifecycle';
  if(test.status==='skipped') { assert(permittedSkip,'unexpected skip'); assert.equal(test.expectedStatus,'skipped'); assert.equal(test.results[0].status,'skipped'); }
  else { assert(!permittedSkip,'required platform skip missing'); assert.equal(test.expectedStatus,'passed'); if(test.status==='expected'){assert.equal(test.results[0].status,'passed');assert.deepEqual(test.results[0].errors,[],'expected case errors');} }

  assert(Object.hasOwn(statuses,test.status),'invalid Playwright status');statuses[test.status]++;
 }
 for(const [k,n] of Object.entries(statuses))assert.equal(sum(k),n,'status totals mismatch');
 const errors=[...first.errors,...rest.errors];
 return {config:first.config,suites:[...first.suites,...rest.suites],errors,
  stats:{startTime:first.stats.startTime,duration:sum('duration'),...statuses}};
}
export function splitFixture(report){
 const one=report.suites.filter(s=>s.file===chapter),other=report.suites.filter(s=>s.file!==chapter);
 assert.equal(one.length,1);
 function part(suites){
  const next={...report,suites};const stats={expected:0,skipped:0,unexpected:0,flaky:0};
  for(const {test} of enumerate(next,true).values())stats[test.status]++;
  return {...next,stats:{...report.stats,...stats,duration:0}};
 }
 return [part(one),part(other)];
}
if(process.argv[2]==='--self-test'){
 const report=read(process.argv[3]),[a,b]=splitFixture(report);
 const catalog=structuredClone(report);
 const discovered=enumerate(catalog,false);
 for(const {test} of discovered.values()){test.results=[];test.status='skipped';test.expectedStatus='passed';}
 catalog.stats={...catalog.stats,expected:0,skipped:discovered.size,unexpected:0,flaky:0};
 const merged=combine(catalog,a,b);assert.equal(merged.stats.expected,77);assert.equal(merged.stats.skipped,1);assert.equal(merged.stats.unexpected,1);assert.equal(merged.stats.flaky,0);
 const clone=structuredClone;
 assert.throws(()=>combine(catalog,a,{...b,suites:[...b.suites,a.suites[0]]}));
 assert.throws(()=>combine(catalog,a,{...b,suites:b.suites.slice(1)}));
 const forged=clone(a);forged.suites[0].specs[0].tests[0].results[0].retry=1;assert.throws(()=>combine(catalog,forged,b));
 const fake=clone(a);fake.stats.unexpected=0;assert.throws(()=>combine(catalog,fake,b));
 const diff=clone(a);diff.config.workers=2;assert.throws(()=>combine(catalog,diff,b));
 const damaged=clone(a);damaged.suites[0].specs[0].tests[0].results=[];assert.throws(()=>combine(catalog,damaged,b));
 const phantom=clone(a);phantom.suites[0].specs[0].id='unlisted';assert.throws(()=>combine(catalog,phantom,b));
 assert.throws(()=>combine(report,a,b));
 console.log('6-rejection fixture plus overlapping case rejected; exact hosted red retained with 77 passes + 1 skip + 1 failure, all result attachments preserved.');
}else if(process.argv.length>2){
 const [, ,c,a,b,out]=process.argv; const report=combine(read(c),read(a),read(b));fs.writeFileSync(out,JSON.stringify(report,null,2));
 if(report.errors.length||report.stats.unexpected||report.stats.flaky)process.exitCode=1;
}

