import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/components/kaykitPlayerRigRefresh.ts', import.meta.url), 'utf8');
const out = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {createLatestArmorRefresh}=await import('data:text/javascript;base64,'+Buffer.from(out).toString('base64'));
const id=x=>({armorId:x,usedFallback:false});
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
function setup(faults={}){
 let desired=id('ranger-cloak'),mounted=id('warden-armor'),available=true;const jobs=[],waits=[],reports=[],commits=[],discarded=[],retired=[];
 const refresh=createLatestArmorRefresh({available:()=>available,desired:()=>desired,mounted:()=>mounted,identify:r=>{if(faults.identify)throw new Error('identify failure');return r},
  load:()=>{const job=defer();jobs.push(job);return job.promise},discard:r=>{discarded.push(r.armorId);if(faults.discard)throw new Error('discard failure')},
  commit:r=>{if(faults.commit)throw new Error('commit failure before publication');const previous=mounted;commits.push(r.armorId);mounted=r;return previous},retire:r=>{retired.push(r.armorId);if(faults.retire)throw new Error('retire failure')},report:e=>reports.push(String(e)),
  wait:ms=>{assert.equal(ms,150);const w=defer();waits.push(w);return w.promise}});
 return {refresh,jobs,waits,reports,commits,discarded,retired,set:x=>{desired=id(x)},unmount:()=>{available=false},get:()=>mounted.armorId};
}
const tick=async()=>{await Promise.resolve();await Promise.resolve();};
{
const x=setup(),a=x.refresh();await x.refresh();assert.equal(x.jobs.length,1);x.jobs[0].reject(new TypeError('Load failed'));await tick();assert.equal(x.waits.length,1);assert.equal(x.get(),'warden-armor');await x.refresh();assert.equal(x.jobs.length,1);x.waits[0].resolve();await tick();assert.equal(x.jobs.length,2);x.jobs[1].resolve(id('ranger-cloak'));await a;assert.equal(x.get(),'ranger-cloak');assert.deepEqual(x.commits,['ranger-cloak']);assert.deepEqual(x.reports,[]);
}
{
const x=setup(),a=x.refresh();x.jobs[0].reject(new TypeError('Load failed'));await tick();x.waits[0].resolve();await tick();x.jobs[1].reject(new TypeError('Load failed'));await a;await x.refresh();assert.equal(x.jobs.length,2);assert.equal(x.get(),'warden-armor');assert.equal(x.reports.length,1);assert.deepEqual(x.commits,[]);
}
{
const x=setup(),a=x.refresh();x.set('warden-armor');await x.refresh();x.jobs[0].resolve(id('ranger-cloak'));await a;assert.deepEqual(x.discarded,['ranger-cloak']);assert.deepEqual(x.commits,[]);assert.equal(x.get(),'warden-armor');
}
{
const x=setup(),a=x.refresh();x.set('ash-armor');const b=x.refresh();x.jobs[1].resolve(id('ash-armor'));await b;x.jobs[0].resolve(id('ranger-cloak'));await a;assert.deepEqual(x.commits,['ash-armor']);assert.deepEqual(x.discarded,['ranger-cloak']);
}
{
const x=setup(),a=x.refresh();x.jobs[0].reject(new TypeError('Load failed'));await tick();x.set('ash-armor');const b=x.refresh();x.waits[0].resolve();await a;assert.equal(x.jobs.length,2);x.jobs[1].resolve(id('ash-armor'));await b;assert.deepEqual(x.commits,['ash-armor']);assert.deepEqual(x.reports,[]);
}
{
const x=setup(),a=x.refresh();x.unmount();x.jobs[0].resolve(id('ranger-cloak'));await a;assert.deepEqual(x.discarded,['ranger-cloak']);assert.deepEqual(x.commits,[]);
}
{
const x=setup(),a=x.refresh();x.jobs[0].resolve(id('ash-armor'));await a;assert.equal(x.get(),'warden-armor');assert.deepEqual(x.discarded,['ash-armor']);assert.equal(x.reports.length,1);assert.deepEqual(x.commits,[]);
}
{
const x=setup(),a=x.refresh();x.jobs[0].reject(new SyntaxError('invalid GLB'));await a;assert.equal(x.jobs.length,1);assert.equal(x.waits.length,0);assert.equal(x.reports.length,1);assert.equal(x.get(),'warden-armor');
}
{
const x=setup(),a=x.refresh();x.set('ash-armor');const b=x.refresh();x.jobs[0].reject(new TypeError('Load failed'));await a;x.jobs[1].resolve(id('ash-armor'));await b;assert.equal(x.waits.length,0);assert.deepEqual(x.reports,[]);assert.equal(x.get(),'ash-armor');
}

{
const x=setup({identify:true}),a=x.refresh();x.jobs[0].resolve(id('ranger-cloak'));await a;await x.refresh();assert.equal(x.get(),'warden-armor');assert.deepEqual(x.discarded,['ranger-cloak']);assert.equal(x.reports.length,1);assert.equal(x.jobs.length,1);assert.deepEqual(x.retired,[]);
}
{
const x=setup({commit:true}),a=x.refresh();x.jobs[0].resolve(id('ranger-cloak'));await a;await x.refresh();assert.equal(x.get(),'warden-armor');assert.deepEqual(x.discarded,['ranger-cloak']);assert.equal(x.reports.length,1);assert.deepEqual(x.retired,[]);assert.equal(x.jobs.length,1);
}
{
const x=setup({identify:true,discard:true}),a=x.refresh();x.jobs[0].resolve(id('ranger-cloak'));await a;assert.equal(x.get(),'warden-armor');assert.deepEqual(x.discarded,['ranger-cloak']);assert.equal(x.reports.length,1);assert.match(x.reports[0],/disposal failed/);
}
{
const x=setup({discard:true}),a=x.refresh();x.set('ash-armor');const b=x.refresh();x.jobs[0].resolve(id('ranger-cloak'));await a;x.jobs[1].resolve(id('ash-armor'));await b;assert.equal(x.get(),'ash-armor');assert.deepEqual(x.discarded,['ranger-cloak']);assert.equal(x.reports.length,1);assert.deepEqual(x.retired,['warden-armor']);
}
{
const x=setup({retire:true}),a=x.refresh();x.jobs[0].resolve(id('ranger-cloak'));await a;await x.refresh();assert.equal(x.get(),'ranger-cloak');assert.deepEqual(x.discarded,[]);assert.deepEqual(x.retired,['warden-armor']);assert.equal(x.reports.length,1);assert.equal(x.jobs.length,1);
}
{
const x=setup(),a=x.refresh();x.set('ash-armor');const b=x.refresh();x.set('ranger-cloak');const c=x.refresh();x.jobs[2].resolve(id('ranger-cloak'));await c;x.jobs[1].resolve(id('ash-armor'));await b;x.jobs[0].resolve(id('ranger-cloak'));await a;assert.deepEqual(x.commits,['ranger-cloak']);assert.deepEqual(x.discarded,['ash-armor','ranger-cloak']);assert.deepEqual(x.retired,['warden-armor']);assert.equal(x.get(),'ranger-cloak');
}

console.log('Latest armor refresh: transient retry, latest-generation controls, one terminal report and disposal PASS (15 adversarial controls)');
