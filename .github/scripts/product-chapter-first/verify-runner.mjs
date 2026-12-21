import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const runner=new URL('./run-chapter-first.sh',import.meta.url).pathname;
const chapter='tests/kaykit-chapter-evidence.spec.mjs', other='tests/demo.spec.mjs';
function run(name,{runStatus='ok', project='android-tablet-chromium', files=[other,chapter]}={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dv542-runner-'));
 try {
 const bin=path.join(tmp,'bin');fs.mkdirSync(bin);
 fs.writeFileSync(path.join(bin,'pnpm'),`#!/usr/bin/env node
 const fs=require('node:fs');const a=process.argv.slice(2);
 if(a.slice(0,3).join(' ')!=='exec playwright test'||!a.includes('--config=playwright.regression.config.mjs'))process.exit(31);
 const specs=a.filter(x=>x.startsWith('tests/')), project=a.find(x=>x.startsWith('--project=')).slice(10);
 const list=a.includes('--list');
 fs.appendFileSync('calls',JSON.stringify({list,specs,project})+'\\n');
 if(!list&&specs.length===1&&specs[0].includes('demo')&&process.env.PW_MOCK_MODE==='interrupted')Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8000);
 const suites=specs.map(f=>({file:f.slice(6),specs:[{file:f.slice(6),id:f,title:f,line:1,column:1,tests:[{projectName:project,results:list?[]:[{retry:0,attachments:[{path:process.cwd()+'/test-results/'+f.slice(6)+'.png'}]}],status:(!list&&f.includes('chapter')&&process.env.PW_MOCK_MODE==='red')?'unexpected':'expected'}]}]}));
 const n=suites.filter(x=>x.specs[0].tests[0].status==='unexpected').length;
 if(!list){fs.rmSync('test-results',{recursive:true,force:true});fs.mkdirSync('test-results');fs.writeFileSync('test-results/.last-run.json',JSON.stringify({specs}));
  for(const f of specs){const target=process.env.PW_MOCK_MODE==='collision'?'duplicate.png':f.slice(6)+'.png';fs.writeFileSync('test-results/'+target,f);}
 }
 const file=process.env.PLAYWRIGHT_JSON_OUTPUT_FILE??'test-results/full-game-results.json';
 fs.writeFileSync(file,JSON.stringify({config:{workers:1,projects:[{name:project,retries:0,repeatEach:1}]},suites,errors:[],stats:{expected:suites.length-n,unexpected:n,skipped:0,flaky:0,duration:1,startTime:'mock'}}));
 process.exit(n?1:0);
 `,{mode:0o755});
 const env={...process.env,PATH:bin+':'+process.env.PATH,RUNNER_TEMP:tmp,PW_MOCK_MODE:runStatus,BROWSER_PROJECT:project,SELECTED_PRODUCT_SPECS:files.join(' ')};
 const x=spawnSync(runStatus==='interrupted'?'timeout':'bash',runStatus==='interrupted'?['--signal=TERM','--kill-after=1s','1.5s','bash',runner]:[runner],{cwd:tmp,encoding:'utf8',env});
 const lines=fs.readFileSync(path.join(tmp,'calls'),'utf8').trim().split('\n').map(JSON.parse);
 const split=project==='android-tablet-chromium'&&files.includes(chapter);
 assert.deepEqual(lines.map(x=>[x.list,x.specs]),split&&files.includes(other)?[[true,files],[false,[chapter]],[false,[other]]]:[[false,files]],name);
 if(runStatus==='interrupted'){
  assert.equal(x.status,124,x.stderr);
  const proof=path.join(tmp,'product-partition-proof-android-tablet-chromium');
  for(const leaf of ['canonical.json','01-chapter.json','chapter-last-run.json'])assert(fs.existsSync(path.join(proof,leaf)));
  const localWorkflow=new URL('./workflow.candidate.yml',import.meta.url);
  const workflow=fs.readFileSync(fs.existsSync(localWorkflow)?localWorkflow:new URL('../../workflows/product-autopilot-qa.yml',import.meta.url),'utf8');
  const step=workflow.split('      - name: Recover stranded tablet chapter originals')[1].split('      - name:')[0].split('run: |\n')[1].trimEnd().split('\n').map(l=>l.slice(10)).join('\n');
  const recover=spawnSync('bash',['-c',step],{cwd:tmp,encoding:'utf8',env});
  assert.equal(recover.status,0,recover.stderr);
  assert(fs.existsSync(path.join(tmp,'artifacts/dungeon-rpg/test-results/chapter-interrupted/kaykit-chapter-evidence.spec.mjs.png')));
  assert(workflow.includes('artifacts/dungeon-rpg/test-results/**/chapter-evidence-*.png'));
  console.log(name+' PASS');return;
 }
 assert.equal(x.status,runStatus==='ok'?0:1,x.stderr);
 if(split&&files.includes(other)){
 for(const leaf of ['chapter-last-run.json','complement-last-run.json'])assert(fs.existsSync(path.join(tmp,'product-partition-proof-android-tablet-chromium',leaf)));
}
 if(runStatus==='collision'){
 assert(fs.existsSync(path.join(tmp,'product-partition-proof-android-tablet-chromium/01-chapter.json')));
 assert(fs.existsSync(path.join(tmp,'test-results/chapter-restore-failure/duplicate.png')));
}
 if(runStatus!=='collision'){
 const report=JSON.parse(fs.readFileSync(path.join(tmp,'test-results/full-game-results.json')));
 assert.equal(report.stats.unexpected,runStatus==='red'?1:0,name);
 assert.equal(report.suites.length,files.length,name);
 report.suites.flatMap(s=>s.specs[0].tests[0].results).forEach(r=>assert(fs.existsSync(r.attachments[0].path)));
 }
 console.log(name+' PASS');
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
run('tablet full green');
run('tablet red still executes complement',{runStatus:'red'});
run('tablet collision preserves failure',{runStatus:'collision'});
run('tablet adaptive chapter only',{files:[chapter]});
run('tablet adaptive without chapter',{files:[other]});
run('iPhone stock command',{project:'iphone-webkit'});

run('55m-equivalent forced complement cutoff preserves chapter originals',{runStatus:'interrupted'});
