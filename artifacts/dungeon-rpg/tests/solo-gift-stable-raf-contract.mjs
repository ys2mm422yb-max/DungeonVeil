import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
let state,queue=[],oldCalls=0;
const requestAnimationFrame=f=>queue.push(f);
const key='1:11:24x32',id='doc',c={id,ownerId:1,hostId:2,canvasId:3,key,armedAt:10,releaseAt:20};
const element=(id,objectId)=>({id,objectId,rect:{x:1,y:2,w:30,h:40}});
const valid=()=>({documentId:id,owner:{active:true,ownerId:1,hostId:2},host:{canvasId:3,expected:key},title:element('title',10),cards:[element('a',11),element('b',12),element('c',13)],ready:true});
const proof={read:()=>structuredClone(state),isReady:r=>r.ready&&r.owner.active,native:[],events:[]};
const helperSource=readFileSync(new URL('./solo-gift-hosted-evidence.mjs',import.meta.url),'utf8');
assert.doesNotMatch(helperSource,/waitForFunction\s*\(\s*async\b/,'all waitForFunction predicates must be synchronous');
assert.equal((helperSource.match(/page\.waitForFunction\s*\(/g)??[]).length,2);
assert.match(helperSource,/export async function assertSelectedGiftReload[\s\S]*?await expect\.poll\(\(\) => page\.evaluate\(\(\) => \{[\s\S]*?r\.state\.status==='playing'[\s\S]*?r\.cards\.length===0[\s\S]*?\{timeout:60_000\}\)\.toBe\(true\)/);
const markers=['    proof.stable =','    proof.nativeRecoveryEvidence =','    proof.observeStableGiftFrames =','\n  }, {...fixture,origin});'];
for(const marker of markers)assert.equal(helperSource.split(marker).length,2,'missing/duplicate actual helper marker '+marker);
const indexes=markers.map(marker=>helperSource.indexOf(marker));
assert.ok(indexes.every((i,n)=>i>=0&&(n===0||i>indexes[n-1])),'actual helper marker order');
const [start,,,end]=indexes;
assert.match(helperSource,/objectId:objectId\(node\)/,'actual DOM identity must originate from WeakMap-backed node identity');
new Function('proof','requestAnimationFrame',helperSource.slice(start,end))(proof,requestAnimationFrame);
const tick=at=>{const batch=queue.splice(0);assert.equal(batch.length,1);batch[0](at);};
const poll=(token,condition=null)=>proof.observeStableGiftFrames(token,condition);
const reset=()=>{state=valid();queue=[];proof.giftFrameWait=null;proof.native=[];proof.events=[];};
const fakePwPredicate=predicate=>{const success=predicate();if(success)return {fulfilled:true,result:success};return {fulfilled:false};};
state={...valid(),ready:false};
const window={__dvPendingGiftProof:proof};
const old=async () => {
    const p = window.__dvPendingGiftProof, a = p.read();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return p.stable(a,p.read());
  };
const oldResult=fakePwPredicate(()=>{oldCalls++;return old();});assert.equal(oldResult.fulfilled,true);tick(1);tick(2);assert.equal(await oldResult.result,false);assert.equal(oldCalls,1);console.log('OLD RED: actual Playwright truthiness stops on first false Promise');
reset();state.ready=false;assert.equal(fakePwPredicate(()=>poll(1)).fulfilled,false);tick(1);state.ready=true;assert.equal(poll(1),false);tick(2);assert.equal(poll(1),false);tick(3);assert.equal(poll(1),false);tick(4);assert.deepEqual(poll(1).frameTimes,[2,3,4]);
reset();assert.equal(poll(2),false);tick(10);assert.equal(poll(2),false);tick(10);assert.equal(poll(2),false);tick(11);assert.equal(poll(2),false);tick(12);assert.deepEqual(poll(2).frameTimes,[10,11,12]);
reset();assert.equal(poll(3),false);tick(1);assert.equal(poll(3),false);state.ready=false;tick(2);state.ready=true;assert.equal(poll(3),false);tick(3);assert.equal(poll(3),false);tick(4);assert.equal(poll(3),false);tick(5);assert.deepEqual(poll(3).frameTimes,[3,4,5]);
reset();assert.equal(poll(4),false);tick(1);assert.equal(poll(4),false);state.host.canvasId=4;tick(2);assert.equal(poll(4),false);tick(3);assert.equal(poll(4),false);tick(4);assert.deepEqual(poll(4).frameTimes,[2,3,4]);
reset();assert.equal(poll(5),false);const prior=queue.shift();assert.equal(poll(6),false);prior(1);assert.equal(proof.giftFrameWait.times.length,0);tick(2);assert.equal(poll(6),false);tick(3);assert.equal(poll(6),false);tick(4);assert.deepEqual(poll(6).frameTimes,[2,3,4]);

// Identical test IDs and rectangles cannot hide actual remounts.
reset();assert.equal(poll(8),false);tick(1);assert.equal(poll(8),false);state.title.objectId=20;tick(2);assert.equal(poll(8),false);tick(3);assert.equal(poll(8),false);tick(4);assert.deepEqual(poll(8).frameTimes,[2,3,4]);
reset();assert.equal(poll(9),false);tick(1);assert.equal(poll(9),false);state.cards[1].objectId=22;tick(2);assert.equal(poll(9),false);tick(3);assert.equal(poll(9),false);tick(4);assert.deepEqual(poll(9).frameTimes,[2,3,4]);const previous=proof.read();state.cards[1].objectId=23;assert.equal(proof.stable(previous,state),false);
reset();const priorTitle=proof.read();delete state.title.objectId;assert.equal(proof.stable(priorTitle,state),false);

const native={type:'webglcontextrestored',lost:false,at:21},generic={name:'dungeon-veil-room-ready',at:22,fallback:true,recovered:true,key:null,floor:null,failed:null},paint={name:'dungeon-veil-solo-gift-recovery-painted',at:23,key,floor:11,canvasId:3,failed:null};
reset();proof.native=[native];proof.events=[generic,paint];assert.equal(proof.nativeRecoveryEvidence(state,c),true);assert.equal(poll(7,c),false);tick(30);assert.equal(poll(7,c),false);tick(31);assert.equal(poll(7,c),false);tick(32);assert.deepEqual(poll(7,c).frameTimes,[30,31,32]);state.host.canvasId=4;assert.equal(poll(7,c),false);
const negatives=[
 ()=>{proof.native=[];},
 ()=>{proof.native=[{...native,at:19}];},
 ()=>{proof.native=[{...native,lost:true}];},
 ()=>{proof.events=[{...generic,at:20},paint];},
 ()=>{proof.events=[{...generic,key},paint];},
 ()=>{proof.events=[generic,{...paint,at:20}];},
 ()=>{proof.events=[generic,{...paint,canvasId:4}];},
 ()=>{proof.events=[generic,{...paint,floor:0}];},
 ()=>{proof.events=[generic,{...paint,failed:true}];},
 ()=>{state.documentId='new-doc';},
 ()=>{state.owner.ownerId=4;},
 ()=>{state.owner.hostId=4;},
 ()=>{state.host.expected='other';},
];
for(let i=0;i<negatives.length;i++){reset();proof.native=[native];proof.events=[generic,paint];negatives[i]();assert.equal(proof.nativeRecoveryEvidence(state,c),false);assert.equal(poll(100+i,c),false);tick(40);assert.equal(poll(100+i,c),false);tick(41);assert.equal(poll(100+i,c),false);tick(42);assert.equal(poll(100+i,c),false);}
console.log('V4 GREEN: 8 positive sequences incl reset, duplicate frame, stale token, real DOM title/card remount resets, actual owner chronology; 15 fail-closed native/identity negatives');
