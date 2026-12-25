import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {execFileSync} from 'node:child_process';
const saved=process.env.BROWSER_PROJECT;process.env.BROWSER_PROJECT='iphone-webkit';
const C=await import('./fgr-tablet-cohorts.mjs');
if(saved===undefined)delete process.env.BROWSER_PROJECT;else process.env.BROWSER_PROJECT=saved;
const repo='ys2mm422yb-max/DungeonVeil',branch='fix/mobile-telegraphs-room-21-50-balance',ref='refs/heads/'+branch;
const checkout='a'.repeat(40),base='b'.repeat(40),head='c'.repeat(40),tree='d'.repeat(40),build='e'.repeat(64),other='f'.repeat(40);
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_SHA:checkout,GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'1',GITHUB_JOB:'iphone-fgr-pilot-shards',GITHUB_EVENT_NAME:'pull_request',GITHUB_REF:'refs/pull/42/merge'};
const pr={number:42,draft:false,base:{ref:branch,sha:base,repo:{full_name:repo}},head:{sha:head,repo:{full_name:repo}}};
const event={repository:{full_name:repo},pull_request:pr},identity={checkout,parents:[base,head],tree,subject:'Merge PR'};
const ready={schema_version:1,event_name:'pull_request',draft:false,resolved_mode:'full',head_sha:head,base_sha:base,adaptive_plan:{status:'valid'},binding_history:{status:'clear'}};
const raw=r=>Buffer.from(JSON.stringify(r)+'\n');
const a={...C.bindIphoneReadyReceipt(raw(ready),env,event,identity),build};
test('iPhone Ready exact selector/merge/project authority, reject Draft and binding drift',()=>{
 assert.equal(a.project,'iphone-webkit');assert.equal(a.selectorSha256,createHash('sha256').update(raw(ready)).digest('hex'));
 for(const d of [{draft:true},{head_sha:other},{resolved_mode:'smoke'},{binding_history:{status:'binding'}}])assert.throws(()=>C.bindIphoneReadyReceipt(raw({...ready,...d}),env,event,identity));
 for(const d of [{GITHUB_JOB:'tablet-fgr-pilot-shards'},{GITHUB_RUN_ATTEMPT:'0'},{GITHUB_REPOSITORY:'other/repo'},{GITHUB_REF:'refs/pull/99/merge'}])assert.throws(()=>C.bindIphoneReadyReceipt(raw(ready),{...env,...d},event,identity));
 assert.throws(()=>C.bindIphoneReadyReceipt(raw(ready),env,{...event,pull_request:{...pr,draft:true}},identity));
 assert.throws(()=>C.bindIphoneReadyReceipt(raw(ready),env,event,{...identity,parents:[head,base]}));
});
test('iPhone push requires exact full receipt, fixed actual two parent merge and iPhone job',()=>{
 const pe={...env,GITHUB_EVENT_NAME:'push',GITHUB_REF:ref,GITHUB_SERVER_URL:'https://github.com',GITHUB_WORKFLOW_REF:repo+'/.github/workflows/full-game-regression.yml@'+ref,GITHUB_WORKFLOW_SHA:checkout};
 const ev={ref,repository:{full_name:repo},forced:false,deleted:false,created:false,before:base,after:checkout,head_commit:{id:checkout}};
 const r={schema_version:1,event_name:'push',base_sha:null,head_sha:checkout,draft:null,requested_mode:null,resolved_mode:'full',reasons:['non_pull_request_full'],adaptive_plan:{status:'not_applicable',risk:null,domains:null},binding_history:{status:'not_applicable',conclusions:[]},changed_file_count:0,changed_files_sha256:createHash('sha256').update('\n').digest('hex'),changed_files:[]};
 const q=C.bindTargetPushReceipt(raw(r),pe,ev,identity);assert.equal(q.project,'iphone-webkit');
 for(const d of [{forced:true},{created:true},{deleted:true},{before:other}])assert.throws(()=>C.authorizeTargetPush(r,pe,{...ev,...d},identity));
 assert.throws(()=>C.authorizeTargetPush(r,{...pe,GITHUB_JOB:'tablet-fgr-pilot-shards'},ev,identity));
 assert.throws(()=>C.authorizeTargetPush(r,pe,ev,{...identity,parents:[base]}));
 assert.throws(()=>C.authorizeTargetPush({...r,resolved_mode:'smoke'},pe,ev,identity));
 const m={ci:{commitHash:checkout,commitHref:'https://github.com/'+repo+'/commit/'+checkout,buildHref:'https://github.com/'+repo+'/actions/runs/123'},gitCommit:{hash:checkout,subject:identity.subject,branch}};
 assert.doesNotThrow(()=>C.proof({config:{metadata:m,projects:[{metadata:m}]}},q));
 assert.throws(()=>C.proof({config:{metadata:{...m,ci:{...m.ci,prBaseHash:base}},projects:[{metadata:m}]}},q));
});
// A generated synthetic all-black PNG only tests byte integrity, NOT gameplay image acceptance.
const crc=b=>{let r=0xffffffff;for(const byte of b){r^=byte;for(let i=0;i<8;i++)r=(r>>>1)^((r&1)?0xedb88320:0);}return (r^0xffffffff)>>>0};
function chunk(type,payload){const b=Buffer.alloc(payload.length+12);b.writeUInt32BE(payload.length);b.write(type,4);payload.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,b.length-4)),b.length-4);return b;}
function png(){const w=1179,h=2556,ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.alloc((w*3+1)*h))),chunk('IEND',Buffer.alloc(0))]).toString('base64');}
const meta={actualWorkers:1,ci:{commitHash:checkout,prBaseHash:base,prHref:'https://github.com/'+repo+'/pull/42',buildHref:'https://github.com/'+repo+'/actions/runs/123'},gitCommit:{hash:checkout,subject:'Merge '+head+' into '+base}};
const config={version:'1.55.0',workers:1,metadata:meta,projects:[{name:'iphone-webkit',metadata:meta,retries:0,repeatEach:1}]};
function fixture(group,count){
 const rows=[...group].map((stem,i)=>({stem,title:'fixture '+stem,line:i+1}));
 const add=(stem,title,line)=>rows.push({stem,title,line});
 if(group===C.A){
 add('block-20-main-menu','Block 20 Settings header and back button clear the portrait top safe area',500);
 add('block-20-main-menu','Block 20 installed iPhone menu preserves portrait and touch through lifecycle',404);
 add('visual-room-chunks','critical room visual evidence covers iOS and Android tablets',193);
 add('worldboss-block1','world boss loads the original FBX and accepts movement plus dash',67);
 }else add('solo-equipment-resume','Solo loads audio only after interaction and plays confirmed dash and hits',500);
 while(rows.length<count)add([...group][0],'additional fixture '+rows.length,1000+rows.length);
 const specs=rows.map(({stem,title,line},i)=>{
 const skip=title==='critical room visual evidence covers iOS and Android tablets';
 const r={retry:0,errors:[],parallelIndex:0,workerIndex:0,duration:1,status:skip?'skipped':'passed',attachments:[]};
 if(title==='world boss loads the original FBX and accepts movement plus dash')r.attachments.push({name:'worldboss-block1-ready.png',contentType:'image/png',body:png()});
 return {id:(group===C.A?'A':'B')+i,file:stem+'.spec.mjs',title,line,column:1,tests:[{projectId:'iphone-webkit',projectName:'iphone-webkit',expectedStatus:skip?'skipped':'passed',status:skip?'skipped':'expected',results:[r]}]};
 });
 const skipped=group===C.A?1:0;return {config:structuredClone(config),errors:[],suites:[{specs}],stats:{startTime:'2026-01-01T00:00:00.000Z',duration:count,expected:count-skipped,skipped,unexpected:0,flaky:0}};
}
const ar=fixture(C.A,43),br=fixture(C.B,35),cat=structuredClone(ar);cat.suites.push(...structuredClone(br.suites));
for(const r of C.enumerate(cat)){r.t.results=[];r.t.status='skipped';r.t.expectedStatus='passed';}cat.stats={...cat.stats,expected:0,skipped:78};
const ra={...a,group:'A'},rb={...a,group:'B'};
const doJoin=(x=ar,y=br,z=cat,rr=ra,ss=rb)=>C.join(z,x,y,a,rr,ss,{expectSoloAudio:true});
test('canonical iPhone A43/B35 exact union and one tablet-only skip; reject drift/current attempt/media',()=>{
 const j=doJoin();assert.equal(j.stats.expected,77);assert.equal(j.stats.skipped,1);assert.equal(C.enumerate(j).length,78);
 assert.equal(C.enumerate(ar).find(r=>r.title.startsWith('Block 20 installed iPhone')).t.status,'expected');
 assert.throws(()=>doJoin(ar,br,cat,ra,{...rb,attempt:'2'}));
 assert.throws(()=>doJoin(ar,br,cat,{...ra,selectorSha256:'0'.repeat(64)},rb));
 for(const modify of [
 x=>x.suites[0].specs.pop(),
 x=>x.suites[0].specs[0].line++,
 x=>x.suites[0].specs[0].tests[0].projectId='android-chromium',
 x=>x.suites[0].specs[0].tests[0].results[0].retry=1,
 x=>C.enumerate(x).find(r=>r.title.startsWith('Block 20 installed iPhone')).t.status='skipped',
 x=>C.enumerate(x).find(r=>r.title.startsWith('world boss loads')).t.results[0].attachments=[],
 x=>C.enumerate(x).find(r=>r.title.startsWith('world boss loads')).t.results[0].attachments[0].body='aQ==',
 ]){const x=structuredClone(ar);modify(x);assert.throws(()=>doJoin(x));}
});
const workflow=readFileSync(new URL('../workflows/full-game-regression.yml',import.meta.url),'utf8');
function stepRun(name){const token='      - name: '+name+'\n';const start=workflow.indexOf(token);assert(start>=0);const tail=workflow.slice(start+token.length);const stop=tail.search(/\n(?:      - |  [\w-]+:)/);const step=stop<0?tail:tail.slice(0,stop);const run=step.split('        run: |\n')[1];assert(run);return run.split('\n').map(l=>l.replace(/^          /,'')).join('\n');}
test('actual workflow static ownership and stock fresh fallback, valid reuse never duplicates iPhone',()=>{
 const block=stepRun('Choose canonical browser ownership after verified bundle upload');
 const terminal=stepRun('Require actual browser success or fresh verified reuse');
 const dir=mkdtempSync(pathJoin(tmpdir(),'iphone-route-fixture-'));try{
 const output=pathJoin(dir,'out');
 for(const tablet of ['true','false'])for(const ipad of ['true','false'])for(const phone of ['true','false'])for(const iphone of ['true','false'])for(const valid of [true,false]){
 const e={...process.env,TABLET_PILOT:tablet,IPAD_PILOT:ipad,PHONE_PILOT:phone,IPHONE_PILOT:iphone,PREP_OUTCOME:'success',UPLOAD_OUTCOME:valid?'success':'failure',BUNDLE_PROFILES:'android-chromium,ipad-portrait-webkit,iphone-webkit',BUNDLE_ID:'42',BUNDLE_HASH:'a'.repeat(64),GITHUB_OUTPUT:output};
 writeFileSync(output,'');execFileSync('bash',['-c',block],{env:e});const got=Object.fromEntries(readFileSync(output,'utf8').trim().split('\n').map(x=>x.split('=')));
 assert.deepEqual(got,{tablet,ipad:valid?'false':ipad,phone:valid?'false':phone,iphone:valid?'false':iphone});
 }
 const exec=(real,commit,verified)=>execFileSync('bash',['-c',terminal],{env:{...process.env,REAL_OUTCOME:real,COMMIT_OUTCOME:commit,VERIFIED_REUSE:verified},stdio:'pipe'});
 assert.doesNotThrow(()=>exec('success','failure',''));assert.doesNotThrow(()=>exec('skipped','success','accepted'));assert.throws(()=>exec('skipped','failure','accepted'));assert.throws(()=>exec('skipped','success',''));
 }finally{rmSync(dir,{recursive:true,force:true});}
 const stock=workflow.slice(workflow.indexOf('\n  browser-regression:'),workflow.indexOf('\n  tablet-fgr-pilot-shards:'));
 for(const line of stock.split('\n').filter(l=>l.includes('if:')&&l.includes('phone-route')))assert(line.includes("(needs.static-regression.outputs.iphone-route != 'true' || matrix.project != 'iphone-webkit')"));
 assert(stock.includes('stock iPhone inactive for pilot'));assert(stock.includes("!(steps.commit-reuse.outcome == 'success' && steps.commit-reuse.outputs.reuse == 'accepted')"));
});

// Optional Hunt registration: exact source, catalog and profile contract.
{

const title = 'Solo hunt resume and daily wallet receipt remain one-time';
const file = 'solo-equipment-resume.spec.mjs';
const declaration = `test(${JSON.stringify(title)},async()=>{});`;
const profiles = ['android-tablet-chromium','ipad-portrait-webkit','android-chromium','iphone-webkit'];

for (const project of profiles) {
  test(`Hunt registration is exact and profile-scoped: ${project}`, async () => {
    const prior = process.env.BROWSER_PROJECT;
    process.env.BROWSER_PROJECT = project;
    let m;
    try {
      m = await import('./fgr-tablet-cohorts.mjs?hunt-profile='+project);
    } finally {
      if (prior === undefined) delete process.env.BROWSER_PROJECT;
      else process.env.BROWSER_PROJECT = prior;
    }
    const {requiresSoloHuntCase,assertHuntCatalog,registeredHuntSkip,enumerate,B} = m;
    assert.equal(requiresSoloHuntCase('test("other",async()=>{});'), false);
    assert.equal(requiresSoloHuntCase(declaration), true);
    assert.throws(() => requiresSoloHuntCase(declaration+'\n'+declaration));
    assert.equal(requiresSoloHuntCase(declaration.replace(title,title+' extra')), false);
    const row = {file,title,group:'B'};
    assertHuntCatalog([],false);
    assertHuntCatalog([row],true);
    for (const [rows, expected] of [
      [[],true], [[row],false], [[row,row],true],
      [[{...row,file:'companion-runtime.spec.mjs'}],true],
      [[{...row,group:'A'}],true],
      [[{...row,title:title+' extra'}],true],
    ]) assert.throws(() => assertHuntCatalog(rows,expected));
    assert.equal(registeredHuntSkip(file,title),project!=='android-chromium');
    assert.equal(registeredHuntSkip(file,title+' extra'),false);
    assert.equal(registeredHuntSkip('companion-runtime.spec.mjs',title),false);
    assert.equal(B.has('solo-equipment-resume'),true);
    const catalog = (name=testName, f=file, p=project) => ({suites:[{specs:[{
      file:f,title:name,id:'hunt-case',line:1,column:1,
      tests:[{projectName:p,projectId:p}]
    }]}],errors:[]});
    const testName=title;
    assertHuntCatalog(enumerate(catalog()),true);
    assert.throws(() => enumerate(catalog(title,'nested/'+file)));
    assert.throws(() => enumerate(catalog(title,'companion-runtime.spec.mjs')));
    assert.throws(() => enumerate(catalog(title,file,profiles.find(p=>p!==project))));
  });
}
}

// Captured #567 target FGR iPhone report: Playwright 1.55 raw Babel declaration
// at 38:1 and original source declaration at 21:1 for exactly this case.
test('exact iPhone account-profile transformed location alias is source-bound and narrow',()=>{
 const source=readFileSync(new URL('../../artifacts/dungeon-rpg/tests/account-profile-smoke.spec.mjs',import.meta.url));
 const title='restored collections, account entry and weekly elite contracts are visible';
 const file='account-profile-smoke.spec.mjs';
 const id='7dfda34bce0b54cf29b4-4756fd67fabb660b220c';
 const x=structuredClone(ar), z=structuredClone(cat);
 const spec=(report,f=file)=>report.suites.flatMap(s=>s.specs).find(s=>s.file===f);
 const actual=spec(x), listed=spec(z);
 Object.assign(actual,{title,id,line:38,column:1});Object.assign(listed,{title,id,line:21,column:1});
 const joined=(ar=x,brArg=br,catArg=z,accountProfileSource=source,receiptA=ra,receiptB=rb)=>C.join(catArg,ar,brArg,a,receiptA,receiptB,{expectSoloAudio:true,accountProfileSource});
 assert.equal(C.enumerate(joined()).length,78);
 assert.equal(spec(joined()).line,38,'preserve raw original report location');
 const strict=structuredClone(x);spec(strict).line=21;assert.doesNotThrow(()=>joined(strict,br,z,Buffer.from('not matching source')));
 // Exact captured Playwright version is required for the single alias only.
 for(const versions of [
  ['1.56.0','1.56.0','1.56.0'],
  ['1.55.0','1.56.0','1.55.0'],
  ['1.56.0','1.56.0','1.55.0'],
  [undefined,undefined,undefined],
  ['1.55.0','1.55.0',undefined],
 ]){
  const [aa,bb,cc]=[x,br,z].map((r,i)=>{const copy=structuredClone(r);if(versions[i]===undefined)delete copy.config.version;else copy.config.version=versions[i];return copy});
  assert.throws(()=>joined(aa,bb,cc));
 }
 // Strict source-coordinate equality remains legal for other/even absent versions.
 for(const version of ['1.56.0',undefined]){
  const [aa,bb,cc]=[strict,br,z].map(r=>{const copy=structuredClone(r);if(version===undefined)delete copy.config.version;else copy.config.version=version;return copy});
  assert.doesNotThrow(()=>joined(aa,bb,cc));
 }
 for(const line of [20,38,39]){const y=structuredClone(x),w=structuredClone(z);spec(y).line=line;spec(w).line=line;assert.throws(()=>joined(y,br,w));}
 assert.throws(()=>joined(x,br,z,Buffer.concat([source,Buffer.from('\n')])));
 assert.throws(()=>joined(x,br,z,Buffer.alloc(0)));
 for(const field of [{line:37},{line:39},{line:40},{column:2},{id:id+'-other'},{title:title+' extra'},{file:'nested/'+file},{file:'armor-balance-smoke.spec.mjs'}]){
  const y=structuredClone(x);Object.assign(spec(y),field);assert.throws(()=>joined(y));
 }
 for(const field of [{line:20},{line:38},{column:2},{id:id+'-other'},{title:title+' extra'},{file:'nested/'+file}]){
  const y=structuredClone(z);Object.assign(spec(y),field);
  if(field.line===38){const actualDrift=structuredClone(x);Object.assign(spec(actualDrift),{line:21});assert.throws(()=>joined(actualDrift,br,y));}
  else assert.throws(()=>joined(x,br,y));
 }
 // Catalog and report sharing a different identity must not grant an alias.
 for(const field of [{id:'different-id'},{title:title+' extra'},{file:'nested/'+file},{file:'armor-balance-smoke.spec.mjs'},{column:2}]){
  const y=structuredClone(x), w=structuredClone(z);Object.assign(spec(y),field);Object.assign(spec(w),field);assert.throws(()=>joined(y,br,w));
 }
 const wrongProfile=structuredClone(x);spec(wrongProfile).tests[0].projectName='android-chromium';assert.throws(()=>joined(wrongProfile));
 const wrongReceipt=structuredClone(x);assert.throws(()=>joined(wrongReceipt,br,z,source,{...ra,group:'B'}));
 const other=structuredClone(x), otherCat=structuredClone(z);
 const otherRow=spec(other,'armor-balance-smoke.spec.mjs'), otherListed=spec(otherCat,'armor-balance-smoke.spec.mjs');
 Object.assign(otherRow,{title,line:38});Object.assign(otherListed,{title,line:21});assert.throws(()=>joined(other,br,otherCat));
 const duplicated=structuredClone(x);duplicated.suites[0].specs.push(structuredClone(spec(duplicated)));assert.throws(()=>joined(duplicated));
});
