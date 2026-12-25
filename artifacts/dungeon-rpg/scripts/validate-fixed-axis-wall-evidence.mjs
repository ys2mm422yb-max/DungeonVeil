import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

// Execute the actual test-driver declarations from the checked-out spec.
// Browser events and time are deterministic negative controls, not mounted QA.
const source = readFileSync(new URL('../tests/kaykit-chapter-evidence.spec.mjs', import.meta.url), 'utf8');
for (const name of ['installWallReleaseReceipt','installFixedWallReleaseSession','moveWallPlayer','moveWallPlayerBounded','moveWallAway']) {
  assert.equal((source.match(new RegExp('^async function '+name+'\\(', 'gm')) || []).length, 1, 'unique actual driver declaration '+name);
}
const candidate = source;
async function runDriver(source,config={}) {
 let t=0, x=config.initialX??5.95,z=13,install=0,ups=0,down=0,disposed=0,reads=0,freshReads=0;
 const listeners={keydown:new Set(),keyup:new Set()};
 const key='1:10:24x32', room=10;
 const wall=()=>({floor:room,key,playerX:x,playerZ:z});
 const run=()=>({floor:room,chapter:1,status:'playing',playerX:(x+11.5)*40-16,playerY:(z+15.5)*40-16});
 const frame=()=>({wall:wall(),run:run(),expected:key,ready:key,canvas:{width:640,height:1024}});
 const host={dataset:{roomPaintExpectedKey:key,roomPaintReadyKey:key},querySelector:()=>({width:640,height:1024,getBoundingClientRect:()=>({width:640,height:1024})})};
 const window={__dungeonVeilWallEvidence:wall,__dungeonVeilRuntimeEvidence:{snapshot:run},addEventListener:(k,fn)=>listeners[k].add(fn),removeEventListener:(k,fn)=>listeners[k].delete(fn)};
 const emit=(type,code,extra={})=>{for(const fn of [...listeners[type]])fn({code,isTrusted:true,defaultPrevented:true,repeat:false,...extra})};
 const page={evaluateHandle:async(fn,arg)=>{install++;t+=1639.331;if(config.afterInstallX!==undefined)x=config.afterInstallX;const state=fn(arg);return{evaluate:async(f,v)=>{if(String(f).includes('state.arm'))t+=config.armMs??0;return f(state,v)},dispose:async()=>{disposed++}}},keyboard:{down:async d=>{down++;t+=4.234;if(config.downReject)throw Error('down rejection');emit('keydown',d,config.badDown||{});if(config.interfere)emit('keydown',config.interfere.code,config.interfere.extra||{})},up:async d=>{ups++;t+=12.311;emit('keyup',config.badUpDirection||d,config.badUp||{})}},waitForFunction:async(fn,arg,opts)=>{reads++;if(config.timeout)throw Error('waitForFunction timeout');t+=(config.waits||[4581.923])[reads-1]??4581.923;x=(config.positions||[1.55])[reads-1]??1.55;const result=fn(arg);if(!result)throw Error('fixture no crossing');return{jsonValue:async()=>result,dispose:async()=>{disposed++}}}};
 const expect=(value,label)=>{const a={toBe:v=>assert.strictEqual(value,v,label),toBeLessThan:v=>assert.ok(value<v,label),toBeLessThanOrEqual:v=>assert.ok(value<=v,label),toBeGreaterThan:v=>assert.ok(value>v,label),toBeGreaterThanOrEqual:v=>assert.ok(value>=v,label),not:{toBeNull:()=>assert.notStrictEqual(value,null,label)}};return a;};
 const block=source.slice(source.indexOf('async function installWallReleaseReceipt'),source.indexOf('async function moveWallAway'));
 const context=vm.createContext({window,wallFrame:async()=>{freshReads++;return frame()},document:{querySelector:()=>host},localStorage:{getItem:()=>null},devicePixelRatio:1,performance:{now:()=>t},setTimeout,clearTimeout,expect,page});
 vm.runInContext(block,context);
 let result,error;
 const initial=frame();try{result=await context.moveWallPlayer(page,room,key,1,'playerX',initial)}catch(e){error=e.message}
 return {ok:!error,error,install,ups,down,disposed,reads,freshReads,t,x,listenerCount:listeners.keydown.size+listeners.keyup.size,result};
}
async function sessionHarness(source) {
 const listeners={keydown:new Set(),keyup:new Set()};
 const window={__dungeonVeilWallEvidence:()=>({floor:10,key:'k',playerX:1.55,playerZ:13}),__dungeonVeilRuntimeEvidence:{snapshot:()=>({floor:10,status:'playing'})},addEventListener:(k,fn)=>listeners[k].add(fn),removeEventListener:(k,fn)=>listeners[k].delete(fn)};
 const emit=(type,code,extra={})=>{for(const fn of [...listeners[type]])fn({code,isTrusted:true,defaultPrevented:true,repeat:false,...extra})};
 const page={evaluateHandle:async fn=>{const state=fn();return{evaluate:async(f,v)=>f(state,v),dispose:async()=>{}}}};
 const ctx=vm.createContext({window,document:{querySelector:()=>null},localStorage:{getItem:()=>null},devicePixelRatio:1,page});
 const block=source.slice(source.indexOf('async function installFixedWallReleaseSession'),source.indexOf('async function moveWallPlayer(page'));
 vm.runInContext(block,ctx);
 const session=await ctx.installFixedWallReleaseSession(page);
 return{session,emit,pair:(d)=>{emit('keydown',d);emit('keyup',d)},count:()=>listeners.keydown.size+listeners.keyup.size};
}
async function sessionControls(){
 let h=await sessionHarness(candidate);
 h.pair('ArrowLeft');assert.equal(await h.session.arm(0,'ArrowLeft'),false);assert.equal(await h.session.receipt(0,'ArrowLeft'),null);assert.equal(await h.session.dispose(),false);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);h.pair('ArrowLeft');assert.ok(await h.session.receipt(0,'ArrowLeft'));assert.equal(await h.session.receipt(0,'ArrowLeft'),null);assert.equal(await h.session.dispose(),false);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);h.pair('ArrowLeft');assert.ok(await h.session.receipt(0,'ArrowLeft'));assert.equal(await h.session.arm(1,'ArrowRight'),true);h.pair('ArrowRight');assert.ok(await h.session.receipt(1,'ArrowRight'));assert.equal(await h.session.dispose(),true);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);assert.equal(await h.session.arm(0,'ArrowLeft'),false);assert.equal(await h.session.dispose(),false);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);h.pair('ArrowLeft');assert.equal(await h.session.receipt(0,'ArrowRight'),null);assert.equal(await h.session.dispose(),false);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);h.emit('keydown','ArrowLeft');h.emit('keydown','ArrowLeft');h.emit('keyup','ArrowLeft');assert.equal(await h.session.receipt(0,'ArrowLeft'),null);assert.equal(await h.session.dispose(),false);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);const pending=h.session.receipt(0,'ArrowLeft');assert.equal(await h.session.dispose(),false);assert.equal(await pending,null);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.arm(0,'ArrowLeft'),true);h.pair('ArrowLeft');assert.ok(await h.session.receipt(0,'ArrowLeft'));h.pair('ArrowRight');assert.equal(await h.session.dispose(),false);assert.equal(h.count(),0);
 h=await sessionHarness(candidate);assert.equal(await h.session.dispose(),true);assert.equal(h.count(),0);
 console.log('9 direct session controls PASS');
}
(async()=>{
 await sessionControls();
 const fixed=await runDriver(candidate);assert.equal(fixed.ok,true);assert.equal(fixed.install,1);assert.equal(fixed.ups,1);assert.equal(fixed.listenerCount,0);assert.equal(fixed.x,1.55);
 const slow=await runDriver(candidate,{waits:[6100]});assert.equal(slow.ok,false);assert.equal(slow.ups,1);assert.equal(slow.listenerCount,0);
 const correction=await runDriver(candidate,{waits:[1000,1000],positions:[0,1.2]});assert.equal(correction.ok,true);assert.equal(correction.install,1);assert.equal(correction.ups,2);assert.equal(correction.listenerCount,0);
 const lateCorrection=await runDriver(candidate,{waits:[3000,3100],positions:[0,1.2]});assert.equal(lateCorrection.ok,false);assert.equal(lateCorrection.ups,2);assert.equal(lateCorrection.listenerCount,0);
 for(const fault of [{badDown:{isTrusted:false}},{badDown:{defaultPrevented:false}},{badDown:{repeat:true}},{badUp:{defaultPrevented:false}},{badUpDirection:'ArrowRight'}]){const r=await runDriver(candidate,fault);assert.equal(r.ok,false);assert.equal(r.ups,1);assert.equal(r.listenerCount,0)}
 const noMove=await runDriver(candidate,{initialX:1.1});assert.equal(noMove.ok,true);assert.equal(noMove.freshReads,1);assert.equal(noMove.down,0);assert.equal(noMove.ups,0);assert.equal(noMove.listenerCount,0);
 const staleInitial=await runDriver(candidate,{initialX:1.1,afterInstallX:5.95});assert.equal(staleInitial.ok,true);assert.equal(staleInitial.freshReads,1);assert.equal(staleInitial.down,1);assert.equal(staleInitial.listenerCount,0);
 for(const fault of [{timeout:true},{downReject:true},{interfere:{code:'ArrowRight',extra:{isTrusted:false}}},{interfere:{code:'KeyA'}},{interfere:{code:'ArrowLeft'}}]){const r=await runDriver(candidate,fault);assert.equal(r.ok,false);assert.equal(r.ups,1);assert.equal(r.listenerCount,0)}
 const nonmove=await runDriver(candidate,{interfere:{code:'KeyP'}});assert.equal(nonmove.ok,true);
 const lateArm=await runDriver(candidate,{armMs:6100});assert.equal(lateArm.ok,false);assert.equal(lateArm.down,0);assert.equal(lateArm.ups,0);assert.equal(lateArm.listenerCount,0);
 console.log('18 driver controls PASS',JSON.stringify({fixed,slow,correction,lateCorrection},(k,v)=>k==='result'?undefined:v));
})().catch(e=>{console.error(e);process.exitCode=1});
