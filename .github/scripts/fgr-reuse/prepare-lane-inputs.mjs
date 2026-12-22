import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {fingerprintTree} from './fingerprint-tree.mjs';
import {normalizedPlanDigest} from './normalized-plan-digest.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const isSha=s=>/^[a-f0-9]{40}$/.test(s??'');
const portraits={'android-chromium':'chromium','android-tablet-chromium':'chromium','iphone-webkit':'webkit','ipad-portrait-webkit':'webkit'};
const REPO='ys2mm422yb-max/DungeonVeil',TARGET='fix/mobile-telegraphs-room-21-50-balance';
const GREP_INVERT='rooms 1-50 produce stable visual evidence across the full run|full room visual evidence';
const need=(v,msg)=>{if(!v)throw Error(msg)};
const id=n=>Number.isSafeInteger(n)&&n>0;
export function bindSource({env,event,git,project}){
 const p=event?.pull_request;
 need(env.GITHUB_REPOSITORY===REPO&&env.GITHUB_EVENT_NAME==='pull_request'&&p?.head?.repo?.full_name===REPO&&p?.base?.repo?.full_name===REPO&&p.base.ref===TARGET&&typeof p.draft==='boolean'&&project!=='android-tablet-chromium'&&Object.hasOwn(portraits,project),'not exact supported PR');
 const checkout=git(['rev-parse','HEAD']).trim(),tree=git(['rev-parse','HEAD^{tree}']).trim();
 const parents=git(['cat-file','-p','HEAD']).split('\n\n',1)[0].split('\n').filter(l=>l.startsWith('parent ')).map(l=>l.slice(7));
 const runId=Number(env.GITHUB_RUN_ID),attempt=Number(env.GITHUB_RUN_ATTEMPT);
 need(checkout===env.GITHUB_SHA&&[checkout,tree,p.head.sha,p.base.sha].every(isSha)&&parents.length===2&&parents[0]===p.base.sha&&parents[1]===p.head.sha&&id(runId)&&attempt===1&&id(p.number),'checkout/attempt/parents differ');
 const normalized=normalizedPlanDigest(p.body);
 const workflowBlob=git(['rev-parse','HEAD:.github/workflows/full-game-regression.yml']).trim();
 // Exact tree and tracked tests/config/workflow inventory, no untrusted paths.
 const tests=git(['ls-tree','-r','HEAD','--','artifacts/dungeon-rpg/tests','artifacts/dungeon-rpg/playwright.regression.config.mjs','artifacts/dungeon-rpg/scripts','.github/scripts','.github/workflows/full-game-regression.yml']);
 const lock=git(['ls-tree','-r','HEAD','--','pnpm-lock.yaml','pnpm-workspace.yaml','package.json','artifacts/dungeon-rpg/package.json','.npmrc']);
 const changed=git(['diff','--name-only','HEAD','--']).trim().split('\n').filter(Boolean);
 need(changed.every(f=>f==='artifacts/dungeon-rpg/package.json'),'unexpected tracked worktree changes');
 need(isSha(workflowBlob)&&tests.length>0&&lock.includes('pnpm-lock.yaml'),'source inventory incomplete');
 return {repo:REPO,target:TARGET,workflowId:313456184,event:env.GITHUB_EVENT_NAME,draft:p.draft,attempt,runId,pr:p.number,head:p.head.sha,base:p.base.sha,checkout,tree,parents,workflowBlob,planDigest:normalized.digest,testsDigest:sha(tests),lockfileDigest:sha(lock),environmentPolicyDigest:sha(JSON.stringify({workflowBlob,project,browser:portraits[project],playwright:'1.55.0',grepInvert:GREP_INVERT,basePath:'/DungeonVeil/'})),mode:'full',project};
}
export async function prepareLaneInputs({root,project,out,expectedBuildDigest,buildArtifactId,buildArtifactDigest,env=process.env}){
 const event=JSON.parse(await fs.readFile(env.GITHUB_EVENT_PATH,'utf8'));
 const git=args=>execFileSync('git',['-C',root,...args],{encoding:'utf8',maxBuffer:20*1024*1024,timeout:10000});
 const source=bindSource({env,event,git,project});
 const app=path.join(root,'artifacts/dungeon-rpg'),buildRoot=path.join(app,'dist/public');
 const fingerprint=await fingerprintTree(buildRoot);
 const index=await fs.readFile(path.join(buildRoot,'index.html'));
 need(fingerprint.digest===expectedBuildDigest&&id(buildArtifactId)&&/^sha256:[a-f0-9]{64}$/.test(buildArtifactDigest),'fresh build fingerprint/artifact mismatch');
 await fs.mkdir(out,{recursive:true});
 const runner=JSON.parse(execFileSync(process.execPath,[path.join(here,'capture-runner.mjs'),app,portraits[project]],{encoding:'utf8',maxBuffer:1024*1024,timeout:30000}));
 const discovery=path.resolve(out,'discovery.json');
 execFileSync('pnpm',['--dir',app,'exec','playwright','test','--config=playwright.regression.config.mjs','--project='+project,'--grep-invert',GREP_INVERT,'--list','--reporter=json'],{env:{...env,PLAYWRIGHT_JSON_OUTPUT_FILE:discovery},stdio:['ignore','pipe','pipe'],maxBuffer:8*1024*1024,timeout:30000});
 const result={source,runner,build:{expectedDigest:expectedBuildDigest,actualDigest:fingerprint.digest,artifactId:buildArtifactId,artifactDigest:buildArtifactDigest,indexSha256:sha(index)}};
 await fs.writeFile(path.join(out,'inputs.json'),JSON.stringify(result,null,2));return result;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [root,project,out]=process.argv.slice(2);
 try{await prepareLaneInputs({root,project,out,expectedBuildDigest:process.env.EXPECTED_BUILD_DIGEST,buildArtifactId:Number(process.env.BUILD_ARTIFACT_ID),buildArtifactDigest:/^[a-f0-9]{64}$/.test(process.env.BUILD_ARTIFACT_DIGEST??'')?'sha256:'+process.env.BUILD_ARTIFACT_DIGEST:process.env.BUILD_ARTIFACT_DIGEST});console.log('Prepared exact current reuse inputs.');}
 catch(e){console.error('Reuse inputs unavailable; ordinary test required.');process.exitCode=1;}
}
