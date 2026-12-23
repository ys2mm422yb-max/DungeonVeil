import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import * as cohort from './fgr-tablet-cohorts.mjs';
import * as terminal from './fgr-terminal-proof.mjs';
const repo='ys2mm422yb-max/DungeonVeil',baseRef='fix/mobile-telegraphs-room-21-50-balance',ref='refs/heads/'+baseRef;
const checkout='b6a6a101d2d4fbf3721a249d3e2825bb937d9cdd',base='f8e54404ab055fc300297b4db23822fe52c8bf1c',head='eeacabd26c78f3404933cb3f180c7c5127c001c6',tree='98d7d0954955b222f1079639dce89a427c4af4ac',other='a'.repeat(40);
const env={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'push',GITHUB_REPOSITORY:repo,GITHUB_REF:ref,GITHUB_SHA:checkout,GITHUB_SERVER_URL:'https://github.com',GITHUB_WORKFLOW_REF:repo+'/.github/workflows/full-game-regression.yml@'+ref,GITHUB_WORKFLOW_SHA:checkout,GITHUB_JOB:'fgr-plan',GITHUB_RUN_ID:'51177622602',GITHUB_RUN_ATTEMPT:'1'};
const event={ref,repository:{full_name:repo},forced:false,deleted:false,created:false,before:base,after:checkout,head_commit:{id:checkout}};
const identity={checkout,parents:[base,head],tree,subject:'Merge pull request #548 from ys2mm422yb-max/fix/ci-lean-proof-speed-v2'};
const receipt={schema_version:1,event_name:'push',base_sha:null,head_sha:checkout,draft:null,requested_mode:null,resolved_mode:'full',reasons:['non_pull_request_full'],adaptive_plan:{status:'not_applicable',risk:null,domains:null},binding_history:{status:'not_applicable',conclusions:[]},changed_file_count:0,changed_files_sha256:createHash('sha256').update('\n').digest('hex'),changed_files:[]};
const expected={event:'push',checkout,parents:[base,head],tree,subject:identity.subject,run:env.GITHUB_RUN_ID,attempt:env.GITHUB_RUN_ATTEMPT};
test('exact fixed-target merge push is admitted only as full tablet topology',()=>{
 assert.deepEqual(cohort.authorizeTargetPush(receipt,env,event,identity),expected);
 for(const job of ['tablet-fgr-pilot-shards','tablet-fgr-pilot-join']) assert.deepEqual(cohort.authorizeTargetPush(receipt,{...env,GITHUB_JOB:job},event,identity),expected);
});
test('reject other refs, repos, events, malformed or unsafe push SHA/merge ancestry',()=>{
 for(const delta of [{GITHUB_ACTIONS:'false'},{GITHUB_EVENT_NAME:'workflow_dispatch'},{GITHUB_REPOSITORY:'other/repo'},{GITHUB_REF:'refs/heads/main'},{GITHUB_SHA:other},{GITHUB_RUN_ID:'01'},{GITHUB_RUN_ID:'9007199254740992'},{GITHUB_RUN_ATTEMPT:'0'},{GITHUB_SERVER_URL:'https://other.invalid'},{GITHUB_WORKFLOW_REF:repo+'/.github/workflows/other.yml@'+ref},{GITHUB_WORKFLOW_SHA:other},{GITHUB_JOB:'other-job'}])assert.throws(()=>cohort.authorizeTargetPush(receipt,{...env,...delta},event,identity));
 for(const delta of [{ref:'refs/heads/main'},{repository:{full_name:'other/repo'}},{forced:true},{deleted:true},{created:true},{forced:undefined},{pull_request:null},{before:other},{after:other},{head_commit:{id:other}},{head_commit:undefined}])assert.throws(()=>cohort.authorizeTargetPush(receipt,env,{...event,...delta},identity));
 for(const delta of [{checkout:other},{parents:[head,base]},{parents:[base]},{parents:[base,head,other]},{parents:[base,base]},{parents:[base,'broken']},{tree:'bad'},{subject:''}])assert.throws(()=>cohort.authorizeTargetPush(receipt,env,event,{...identity,...delta}));
});
test('require exact full non-PR selector receipt, no fake PR/reuse/binding downgrade',()=>{
 for(const delta of [{event_name:'pull_request'},{head_sha:other},{resolved_mode:'smoke'},{reasons:['ready_pr_requires_full']},{binding_history:{status:'clear',conclusions:['success']}},{changed_files:['game.tsx']},{changed_file_count:1},{changed_files_sha256:'0'.repeat(64)},{base_sha:base},{draft:false}])assert.throws(()=>cohort.authorizeTargetPush({...receipt,...delta},env,event,identity));
});
const metadata={ci:{commitHash:checkout,commitHref:'https://github.com/'+repo+'/commit/'+checkout,buildHref:'https://github.com/'+repo+'/actions/runs/'+env.GITHUB_RUN_ID},gitCommit:{hash:checkout,subject:identity.subject,branch:baseRef}};
const report={config:{metadata,projects:[{metadata}]}};
test('push report proof binds the actual commit, subject, branch and run, never PR metadata',()=>{
 assert.doesNotThrow(()=>cohort.proof(report,expected));
 for(const delta of [{ci:{...metadata.ci,commitHash:other}},{ci:{...metadata.ci,commitHref:'https://github.com/'+repo+'/commit/'+other}},{ci:{...metadata.ci,buildHref:'https://github.com/'+repo+'/actions/runs/99'}},{ci:{...metadata.ci,prBaseHash:base}},{ci:{...metadata.ci,prHref:'https://github.com/'+repo+'/pull/548'}},{gitCommit:{...metadata.gitCommit,hash:other}},{gitCommit:{...metadata.gitCommit,subject:'fake'}},{gitCommit:{...metadata.gitCommit,branch:'main'}}])assert.throws(()=>cohort.proof({config:{...report.config,metadata:{...metadata,...delta}}},expected));
});
test('existing PR metadata remains exact; push terminal head is merged commit, PR remains parent head',()=>{
 const pr={checkout,parents:[base,head],run:env.GITHUB_RUN_ID,number:548};
 const m={ci:{commitHash:checkout,prBaseHash:base,prHref:'https://github.com/'+repo+'/pull/548',buildHref:'https://github.com/'+repo+'/actions/runs/'+env.GITHUB_RUN_ID},gitCommit:{hash:checkout,subject:'Merge '+head+' into '+base}};
 assert.doesNotThrow(()=>cohort.proof({config:{metadata:m,projects:[{metadata:m}]}},pr));
 assert.equal(terminal.terminalHeadForAuthority(expected,'android-tablet-chromium'),checkout);
 assert.equal(terminal.terminalHeadForAuthority(pr,'android-tablet-chromium'),head);
 assert.equal(terminal.terminalHeadForAuthority({...pr,event:'pull_request'},'android-tablet-chromium'),head);
 assert.equal(terminal.terminalHeadForAuthority({...pr,event:'pull_request'},'android-chromium'),head);
 assert.throws(()=>terminal.terminalHeadForAuthority({...pr,event:'workflow_dispatch'},'android-tablet-chromium'));
 assert.throws(()=>terminal.terminalHeadForAuthority(expected,'android-chromium'));
});

test('current-attempt push cohort proof binds exact selector bytes, not just inferred route',()=>{
 const raw=Buffer.from(JSON.stringify(receipt)+'\n');
 const a=cohort.bindTargetPushReceipt(raw,env,event,identity);
 assert.deepEqual(a,{...expected,selectorSha256:createHash('sha256').update(raw).digest('hex')});
 assert.throws(()=>cohort.bindTargetPushReceipt(Buffer.from(JSON.stringify({...receipt,resolved_mode:'smoke'})),env,event,identity));
 assert.throws(()=>cohort.bindTargetPushReceipt(Buffer.from('not JSON'),env,event,identity));
 assert.throws(()=>cohort.bindTargetPushReceipt(null,env,event,identity));
});
