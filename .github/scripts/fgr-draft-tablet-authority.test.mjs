import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
process.env.BROWSER_PROJECT='android-tablet-chromium';
const {bindOrdinaryDraftTabletReceipt}=await import('./fgr-tablet-cohorts.mjs');
const digest=b=>createHash('sha256').update(b).digest('hex');
const repo='ys2mm422yb-max/DungeonVeil',baseRef='fix/mobile-telegraphs-room-21-50-balance',base='1'.repeat(40),head='2'.repeat(40),merge='3'.repeat(40),tree='4'.repeat(40);
const ref='refs/pull/42/merge',files=['.github/scripts/fixture.mjs','artifacts/dungeon-rpg/src/fixture.ts'];
const mk=role=>{
 const e={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'pull_request',GITHUB_REPOSITORY:repo,GITHUB_SERVER_URL:'https://github.com',GITHUB_REF:ref,GITHUB_WORKFLOW_REF:repo+'/.github/workflows/full-game-regression.yml@'+ref,GITHUB_WORKFLOW_SHA:merge,GITHUB_SHA:merge,GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'1',GITHUB_JOB:role};
 const event={repository:{full_name:repo},pull_request:{number:42,draft:true,base:{ref:baseRef,sha:base,repo:{full_name:repo}},head:{sha:head,repo:{full_name:repo}}}};
 const identity={checkout:role==='fgr-plan'?head:merge,merge,parents:[base,head],tree,changedFiles:[...files]};
 const r={schema_version:1,event_name:'pull_request',base_sha:base,head_sha:head,draft:true,requested_mode:'full',resolved_mode:'full',reasons:['explicit_full'],adaptive_plan:{status:'valid',risk:'critical',domains:'workflow'},binding_history:{status:'clear',conclusions:['success']},changed_file_count:files.length,changed_files_sha256:digest(files.join('\n')+'\n'),changed_files:[...files]};
 return {e,event,identity,r};
};
const raw=r=>Buffer.from(JSON.stringify(r)+'\n');
const check=a=>bindOrdinaryDraftTabletReceipt(raw(a.r),a.e,a.event,a.identity);
test('ordinary full Draft head plan and current merge shard/join share exact authority',()=>{
 const roles=['fgr-plan','tablet-fgr-pilot-shards','tablet-fgr-pilot-join'],out=roles.map(role=>check(mk(role)));
 assert.deepEqual(out[0],out[1]);assert.deepEqual(out[1],out[2]);
 assert.deepEqual(out[0],{checkout:merge,parents:[base,head],tree,run:'123',attempt:'1',number:42,selectorSha256:digest(raw(mk('fgr-plan').r))});
});
const bindingRecovery=a=>{
 a.event.action='synchronize';
 a.r.reasons=['explicit_full','binding_history_binding_full'];
 a.r.binding_history={status:'binding',conclusions:['success','failure']};
 return a;
};
test('recognized full Draft synchronize binding recovery uses fresh tablet authority across plan/shard/join',()=>{
 for(const conclusion of ['action_required','cancelled','failure','stale','timed_out']){
  const roles=['fgr-plan','tablet-fgr-pilot-shards','tablet-fgr-pilot-join'];
  const cases=roles.map(role=>{const a=bindingRecovery(mk(role));a.r.binding_history.conclusions=['success',conclusion];return a;});
  const out=cases.map(check);
  assert.deepEqual(out[0],out[1]);assert.deepEqual(out[1],out[2]);
  assert.deepEqual(out[0],{checkout:merge,parents:[base,head],tree,run:'123',attempt:'1',number:42,selectorSha256:digest(raw(cases[0].r))});
 }
});
test('binding recovery fails closed for unknown, contradictory, stale or non-synchronize authority',()=>{
 for(const mut of [
  a=>delete a.event.action,
  a=>a.event.action='opened',
  a=>a.event.action='reopened',
  a=>a.r.binding_history.status='unknown',
  a=>a.r.binding_history.conclusions=['success','unknown','failure'],
  a=>a.r.binding_history.conclusions=['success','unrecognized','failure'],
  a=>a.r.binding_history.conclusions=['success'],
  a=>a.r.binding_history.conclusions=[],
  a=>a.r.reasons=['explicit_full'],
  a=>a.r.reasons.push('adaptive_plan_invalid_full'),
  a=>a.r.adaptive_plan.status='invalid',
  a=>a.r.requested_mode='smoke',
  a=>a.r.resolved_mode='focused',
  a=>a.e.GITHUB_RUN_ATTEMPT='2',
  a=>a.identity.parents.reverse(),
  a=>a.identity.changedFiles=['other.txt'],
 ]){
  const a=bindingRecovery(mk('fgr-plan'));mut(a);assert.throws(()=>check(a));
 }
});
const bad=[
 ['manual',a=>a.e.GITHUB_EVENT_NAME='workflow_dispatch'],
 ['other repo',a=>a.event.repository.full_name='other/repo'],
 ['foreign head',a=>a.event.pull_request.head.repo.full_name='other/repo'],
 ['foreign base',a=>a.event.pull_request.base.repo.full_name='other/repo'],
 ['wrong target',a=>a.event.pull_request.base.ref='main'],
 ['Ready',a=>a.event.pull_request.draft=false],
 ['wrong ref',a=>a.e.GITHUB_REF='refs/pull/43/merge'],
 ['wrong workflow',a=>a.e.GITHUB_WORKFLOW_REF='wrong'],
 ['wrong workflow SHA',a=>a.e.GITHUB_WORKFLOW_SHA=head],
 ['wrong server',a=>a.e.GITHUB_SERVER_URL='https://example.invalid'],
 ['attempt2',a=>a.e.GITHUB_RUN_ATTEMPT='2'],
 ['bad run',a=>a.e.GITHUB_RUN_ID='01'],
 ['wrong job',a=>a.e.GITHUB_JOB='iphone-fgr-pilot-join'],
 ['wrong plan checkout',a=>a.identity.checkout=merge],
 ['wrong authenticated merge',a=>a.identity.merge=head],
 ['reversed parents',a=>a.identity.parents.reverse()],
 ['invalid tree',a=>a.identity.tree='x'],
 ['invalid selector mode',a=>a.r.requested_mode='smoke'],
 ['wrong resolved mode',a=>a.r.resolved_mode='focused'],
 ['binding history',a=>a.r.binding_history={status:'binding',conclusions:['failure']}],
 ['contradictory history',a=>a.r.binding_history.conclusions=['failure']],
 ['invalid plan',a=>a.r.adaptive_plan.status='invalid'],
 ['stale selector head',a=>a.r.head_sha=base],
 ['stale selector base',a=>a.r.base_sha=head],
 ['extra reason',a=>a.r.reasons.push('binding_history_binding_full')],
 ['count drift',a=>a.r.changed_file_count=7],
 ['digest drift',a=>a.r.changed_files_sha256='0'.repeat(64)],
 ['unordered files',a=>{a.r.changed_files.reverse();a.r.changed_files_sha256=digest(a.r.changed_files.join('\n')+'\n')}],
 ['independent changed-files drift',a=>a.identity.changedFiles=['other.txt']],
 ['ambiguous receipt',a=>a.r.unexpected='x'],
];
for(const [label,mut] of bad)test('reject '+label,()=>{const a=mk('fgr-plan');mut(a);assert.throws(()=>check(a));});
test('shard refuses head-only checkout and join refuses wrong parent',()=>{let a=mk('tablet-fgr-pilot-shards');a.identity.checkout=head;assert.throws(()=>check(a));a=mk('tablet-fgr-pilot-join');a.identity.parents=[head,base];assert.throws(()=>check(a));});
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join as joinPath} from 'node:path';
import {execFileSync} from 'node:child_process';
const workflow=readFileSync(new URL('../workflows/full-game-regression.yml',import.meta.url),'utf8');
test('real extracted ordinary Draft plan route only changes tablet admission',()=>{
 const start=workflow.indexOf('          # Ordinary exact full Drafts can use the same tablet A/B topology, not reuse.');
 const end=workflow.indexOf('          # Only fixed-target, actual two-parent merge pushes may use the tablet topology.',start);
 assert(start>=0&&end>start);
 const route=workflow.slice(start,end);
 const temp=mkdtempSync(joinPath(tmpdir(),'fgr-draft-route-'));
 try{
   for(const [mode,event,draft,attempt,auth,want] of [['full','pull_request','true','1','yes','true'],['full','pull_request','true','1','no','false'],['full','pull_request','false','1','yes','false'],['smoke','pull_request','true','1','yes','false'],['full','pull_request','true','2','yes','false'],['full','push','true','1','yes','false']]){
     const shell='set -euo pipefail\npilot=false; tablet_draft_selector_sha=""; receipt=fixture; changed_files=paths; mode='+mode+'\nfunction timeout(){ shift 3; "$@"; }; function gh(){ echo "{}"; }; function node(){ if [[ "$AUTH" == yes ]]; then printf "%064d\\n" 0; else return 1; fi; };\n'+route+'\nprintf "RESULT:%s\\n" "$pilot"\n';
     const result=execFileSync('bash',['-c',shell],{encoding:'utf8',env:{...process.env,GITHUB_REPOSITORY:repo,GITHUB_SHA:merge,GITHUB_EVENT_NAME:event,PR_DRAFT:draft,GITHUB_RUN_ATTEMPT:attempt,RUNNER_TEMP:temp,AUTH:auth}});
     assert.match(result,new RegExp('RESULT:'+want+'\\n'));
   }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
