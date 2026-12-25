import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../src/game/soloGiftPresentation.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { canPresentSoloGift, canCommitSoloGift, soloGiftSelectionToken, createGiftChoiceLatch, createGiftRecoveryPaintTracker, isActiveSoloGiftRecoveryStatus, currentSoloGiftRecoveryHost } =
  await import('data:text/javascript;base64,' + Buffer.from(output).toString('base64'));
const canvas={},other={},gate={key:'1:11:24x32',floor:11,buildFloor:11,epoch:7,status:'levelup',receipt:{key:'1:11:24x32',canvas},currentCanvas:canvas,paintHealthy:true,roomReady:true,pending:false,portraitPending:false,loading:false,inGame:true};
const token=soloGiftSelectionToken(gate);
assert(token);assert(canCommitSoloGift(gate,token));
for(const [name,patch] of Object.entries({
 earlyPaint:{receipt:null},wrongKey:{key:'1:12:24x32'},staleCanvas:{currentCanvas:other},contextLoss:{paintHealthy:false},failedReady:{roomReady:false},pendingEntry:{pending:true},portrait:{portraitPending:true},lateVeil:{loading:true},wrongBuildFloor:{buildFloor:10},genericFallbackNoProof:{receipt:null,buildFloor:0,roomReady:true},safetyHiddenWithoutPaint:{loading:false,receipt:null},notInGame:{inGame:false},notGift:{status:'playing'}
})){
 const bad={...gate,...patch};assert(!canPresentSoloGift(bad),name);assert(!canCommitSoloGift(bad,token),name);assert.equal(soloGiftSelectionToken(bad),null,name)
}
const newEpoch={...gate,epoch:8};assert(canPresentSoloGift(newEpoch));assert(!canCommitSoloGift(newEpoch,token));assert(canCommitSoloGift(newEpoch,soloGiftSelectionToken(newEpoch)));
let scheduled=[],cancelled=[],starts=0,writes=0,rejections=0,allowed=false,commit=true;
const latch=createGiftChoiceLatch((fn,ms)=>{assert.equal(ms,390);scheduled.push(fn);return scheduled.length},id=>cancelled.push(id));
const choose=()=>latch.choose('iceArrow',()=>allowed,()=>starts++,()=>{if(!commit)return false;writes++;return true},()=>rejections++);
assert(!choose());assert.equal(scheduled.length,0);
allowed=true;assert(choose());assert(!choose());assert.equal(starts,1);
allowed=false;scheduled[0]();assert.equal(writes,0);assert.equal(rejections,1);
allowed=true;commit=false;assert(choose());scheduled[1]();assert.equal(rejections,2);assert.equal(writes,0);
commit=true;assert(choose());latch.cancel();assert.deepEqual(cancelled,[3]);scheduled[2]();assert.equal(writes,0);
assert(choose());scheduled[3]();assert.equal(writes,1);assert(!choose());scheduled[3]();assert.equal(writes,1);
console.log('Solo gift: exact receipt/loader/selection/latch controls PASS');

// Ordinary fallback's generic ready must not itself grant a gift token.
const generic={...gate,receipt:null,buildFloor:0,roomReady:true};
assert(!canPresentSoloGift(generic));
const request={key:gate.key,floor:11,canvas,generation:4};
const frame={...request,attached:true,paintReady:true,portrait:true,contextLive:true,pendingRoom:false,activeSoloRoom:true};
for(const patch of [{floor:10},{key:'1:12:24x32'},{canvas:other},{generation:5},{attached:false},{paintReady:false},{portrait:false},{contextLive:false},{pendingRoom:true},{activeSoloRoom:false}]){
 const tracker=createGiftRecoveryPaintTracker(request);
 assert(!tracker.observe(frame));assert(!tracker.observe({...frame,...patch}));assert(!tracker.observe(frame));assert(tracker.observe(frame));assert(!tracker.observe(frame));
}
const tracker=createGiftRecoveryPaintTracker(request);assert(!tracker.observe(frame));tracker.reset();assert(!tracker.observe(frame));assert(tracker.observe(frame));
const afterActual={...gate,receipt:{key:gate.key,canvas},buildFloor:11};
assert(canPresentSoloGift(afterActual));assert(!canPresentSoloGift({...afterActual,currentCanvas:other}));
console.log('Ordinary fallback: no generic proof, wrong floor, stale canvas and interrupted actual-frame controls PASS');

// Run exact UI helper + dedicated lifecycle listener in an isolated source
// fixture. A stale same-key replacement MUST NOT have getContext called.
const gameSource=readFileSync(new URL('../src/pages/game.tsx',import.meta.url),'utf8');
const start=gameSource.indexOf('function readSoloGiftPaint('), end=gameSource.indexOf('function normalizeMove(',start);
assert(start>=0&&end>start,'exact helper source available');
const helper=gameSource.slice(start,end);
const guardSource=readFileSync(new URL('../src/game/roomReadyFailureGuard.ts',import.meta.url),'utf8');
let glCalls=0,liveCanvas,glLost=false;
const proved={isConnected:true,width:738,height:1062,dataset:{},getContext(){glCalls++;return {isContextLost:()=>glLost}}};
const unproved={...proved,getContext(){throw Error('arbitrary replacement GL touched')}};
const paintKey='1:11:24x32',host={dataset:{roomPaintReadyKey:paintKey,roomPaintExpectedKey:paintKey},querySelector:()=>liveCanvas};
liveCanvas=unproved;
const lifecycle={dungeonVeilRoomBuildState:'ready',dungeonVeilRendererState:'ready',dungeonVeilRunMode:'solo',dungeonVeilRoomBuildFloor:''};
const ownerMarker='[data-solo-gift-recovery-owner="active"]';
const spectatorMarker='[data-testid="spectator-playback-stage"]';
const wrapperMarker='[data-testid="run-canvas-host"]';
const makeOwnerHost=(h)=>{
 const wrapper={matches:s=>s===wrapperMarker};
 const owner={isConnected:true};
 return Object.assign(h,{isConnected:true,parentElement:wrapper,closest:s=>s===ownerMarker?owner:null});
};
makeOwnerHost(host);
let hosts=[host];
const document={querySelector:()=>host,querySelectorAll:()=>hosts,documentElement:{dataset:lifecycle}};
assert.equal(typeof currentSoloGiftRecoveryHost,'function','new real Solo host ownership contract');
assert.equal(currentSoloGiftRecoveryHost(document),host);

const listeners={}; const window={addEventListener:(name,fn)=>(listeners[name]??=[]).push(fn)};
const context=vm.createContext({document,window,currentSoloGiftRecoveryHost});
const compile=src=>ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
vm.runInContext(compile(helper),context);
assert.equal(context.readSoloGiftPaint(paintKey,proved).healthy,false);
assert.equal(glCalls,0);
liveCanvas=proved;host.dataset.roomPaintExpectedKey='wrong';
assert.equal(context.readSoloGiftPaint(paintKey,proved).healthy,false);assert.equal(glCalls,0);
host.dataset.roomPaintExpectedKey=paintKey;
assert.equal(context.readSoloGiftPaint(paintKey,proved).healthy,true);assert.equal(glCalls,1);
const guardFixture=guardSource.replace(/^import .*?;\n\n/,'const SOLO_GIFT_RECOVERY_PAINT_EVENT = "dungeon-veil-solo-gift-recovery-painted";\n').replace('export function installRoomReadyFailureGuard','function installRoomReadyFailureGuard');
vm.runInContext(compile(guardFixture),context);context.installRoomReadyFailureGuard();
const emit=(name,detail)=>(listeners[name]??[]).forEach(fn=>fn({detail,stopImmediatePropagation(){}}));
emit('dungeon-veil-room-ready',{fallback:true,recovered:true});assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'');
const beforeGl=glCalls;
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:unproved});assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'');assert.equal(glCalls,beforeGl);
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:10,canvas:proved});assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'');assert.equal(glCalls,beforeGl);
lifecycle.dungeonVeilRoomBuildFloor='10';emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'10');
lifecycle.dungeonVeilRoomBuildFloor='';emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'11');
console.log('Exact UI canvas-before-GL and actual dedicated floor listener controls PASS');

// Synthetic floor zero without a proven generic fallback + orientation
// sequence is untrusted. A conflicting positive floor is never replaced.
lifecycle.dungeonVeilRoomBuildFloor='0';
let before=glCalls;
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');assert.equal(glCalls,before);
emit('dungeon-veil-room-ready',{key:'orientation:resumed',floor:0});
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');
emit('dungeon-veil-room-ready',{fallback:true,recovered:true});
lifecycle.dungeonVeilRoomBuildFloor='0'; // not a real rotation sequence
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');
emit('dungeon-veil-room-ready',{fallback:true,recovered:true});
emit('dungeon-veil-room-preparing',{key:'orientation:blocked',floor:0});
emit('dungeon-veil-room-ready',{key:'orientation:resumed',floor:0});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');
before=glCalls;
emit('dungeon-veil-solo-gift-recovery-painted',{key:'1:12:24x32',floor:12,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');assert.equal(glCalls,before);
liveCanvas=unproved;
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');assert.equal(glCalls,before);
liveCanvas=proved;glLost=true;
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0');
glLost=false;
emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'11');
console.log('Synthetic orientation floor0: provenance only, stale key/canvas/context veto and exact proof PASS');

// Exact event-arm, actual-frame observation block and Game receipt listener.
// These are extracted from current source, not a second implementation.
const kaySource=readFileSync(new URL('../src/components/GameCanvasKayKit3D.tsx',import.meta.url),'utf8');
const section=(src,start,end)=>{
 const a=src.indexOf(start),b=src.indexOf(end,a);
 assert(a>=0&&b>a,start);return src.slice(a,b);
};
const arm=section(kaySource,'const handleGiftRecoveryPreparing =','window.addEventListener(\'dungeon-veil-room-preparing\'');
const observe=section(kaySource,'if (giftRecoveryPaintTracker && currentSoloGiftRecoveryHost(document) !== host)','updatePerformanceDiagnostics(gameNow);');
const adopt=section(gameSource,'const handleGiftRecoveryPaint =','window.addEventListener(\'dungeon-veil-room-preparing\'');
const exact=compile(arm+'\nfunction sample(){'+observe+'}\n'+adopt+'\n;globalThis.arm=handleGiftFallbackReady;globalThis.preparing=handleGiftRecoveryPreparing;globalThis.sample=sample;globalThis.adopt=handleGiftRecoveryPaint');
const runRecovery=(status,mode='solo')=>{
 const state={status,floor:11,key:gate.key};
 const canvas={isConnected:true,dataset:{}},scene={},root={parent:scene};
 const lifecycle={dungeonVeilRunMode:mode,dungeonVeilRoomBuildState:'ready',dungeonVeilRendererState:'ready',dungeonVeilRoomBuildFloor:'11'};
 const host=makeOwnerHost({querySelector:()=>canvas,dataset:{roomPaintExpectedKey:gate.key,roomPaintReadyKey:gate.key}});
 const ref=(current)=>({current});let receipts=0,events=0,lost=false;
 const receipt=ref(null);
 const cx=vm.createContext({
   stateRef:ref(state),engineRef:ref({state,usesSoloEquipmentReconciliation:mode!=='duo'}),runContextRef:ref(mode),
   isDuoRun:m=>m==='duo',isActiveSoloGiftRecoveryStatus,createGiftRecoveryPaintTracker,currentSoloGiftRecoveryHost,
   giftRecoveryPaintTracker:null,renderer:{domElement:canvas,getContext:()=>({isContextLost:()=>lost})},
   host,scene,roomRoot:root,roomGeneration:4,pendingRoomKey:'',roomPaintRoot:null,lastRoomKey:gate.key,
   document:{documentElement:{dataset:lifecycle},querySelectorAll:()=>[host]},runRoomPaintKey:s=>s.key,
   pendingSoloEntryEngineRef:ref(null),pendingSoloRestartKeyRef:ref(null),failedSoloGraphicsEntryRef:ref(false),
   isSoloPortraitPending:()=>false,roomVisualReadyRef:ref(true),soloGiftPaintRef:receipt,
   readSoloGiftPaint:(key,c)=>({canvas,healthy:key===gate.key&&c===canvas&&!lost}),
   refreshSoloGiftPresentation:()=>receipts++,
   SOLO_GIFT_RECOVERY_PAINT_EVENT:'gift-paint-proof',
   CustomEvent:class{constructor(type,init){this.type=type;this.detail=init.detail}},
   window:{dispatchEvent:e=>{events++;cx.adopt(e)}},
 });
 vm.runInContext(exact,cx);
 const giftNow=()=>canPresentSoloGift({...gate,status:state.status,receipt:receipt.current,currentCanvas:canvas});
 return {cx,state,canvas,receipt,giftNow,events:()=>events,receipts:()=>receipts,setLost:v=>lost=v,arm:()=>cx.arm({detail:{recovered:true,fallback:true}})};
};
for(const status of ['playing','paused','levelup']){
 const r=runRecovery(status);r.arm();
 assert(r.cx.giftRecoveryPaintTracker,status+' generic fallback must arm tracker');
 assert(!r.receipt.current);r.cx.sample();assert(!r.receipt.current);r.cx.sample();
 assert.equal(r.events(),1);assert.equal(r.receipts(),1);assert.equal(r.receipt.current.canvas,r.canvas);
 assert.equal(r.giftNow(),status==='levelup','active ordinary gameplay must not show/select gift');
 r.state.status='levelup';assert(r.giftNow(),'later gift may use earlier exact painted recovery');
 r.cx.sample();assert.equal(r.events(),1);
}
for(const [status,mode] of [['gameover','solo'],['playing','duo']]){
 const r=runRecovery(status,mode);r.arm();assert(!r.cx.giftRecoveryPaintTracker);r.cx.sample();r.cx.sample();assert(!r.receipt.current);
}
for(const disrupt of [
 r=>{r.state.floor=12;r.state.key='1:12:24x32';r.cx.roomGeneration=5},
 r=>{r.cx.renderer.domElement={isConnected:true,dataset:{}}},
 r=>{r.setLost(true)},
 r=>{r.state.status='gameover'},
 r=>{r.cx.document.documentElement.dataset.dungeonVeilRunMode='duo'},
]){
 const r=runRecovery('playing');r.arm();r.cx.sample();disrupt(r);r.cx.sample();r.cx.sample();assert.equal(r.events(),0);assert(!r.receipt.current);
}
const paused=runRecovery('paused');paused.arm();paused.cx.sample();paused.setLost(true);paused.cx.sample();paused.setLost(false);paused.cx.sample();assert(!paused.receipt.current);paused.cx.sample();assert(paused.receipt.current);paused.state.status='levelup';assert(paused.giftNow());
console.log('Exact source active-room arm/paint/adopt: playing and paused to later gift, levelup-only UI, inactive/Duo/transition/replacement/context controls PASS');


// The actual owner helper, event arm, frame observation and Game adoption
// must reject unrelated stage hosts even with stale Solo lifecycle datasets.
const ownerControls=[
 ['missing owner',h=>h.closest=()=>null],
 ['direct spectator',h=>{h.parentElement={matches:()=>false};h.closest=s=>s===spectatorMarker?{}:null}],
 ['wrong wrapper',h=>h.parentElement={matches:()=>false}],
 ['spectator nested',h=>{const closest=h.closest;h.closest=s=>s===spectatorMarker?{}:closest(s)}],
 ['detached host',h=>h.isConnected=false],
 ['mixed hosts',(h,d)=>d.querySelectorAll=()=>[h,makeOwnerHost({})]],
 ['stale solo mode but not engine-owned',(h,d)=>h.closest=()=>null],
];
for(const [name,mutate] of ownerControls){
 const r=runRecovery('levelup');mutate(r.cx.host,r.cx.document);
 assert.equal(currentSoloGiftRecoveryHost(r.cx.document),null,name);
 r.arm();assert(!r.cx.giftRecoveryPaintTracker,name);r.cx.sample();r.cx.sample();assert(!r.receipt.current,name);
 r.cx.adopt({detail:{key:gate.key,floor:11,canvas:r.canvas}});assert(!r.receipt.current,name);
}
const auto=runRecovery('levelup');delete auto.cx.document.documentElement.dataset.dungeonVeilRunMode;
auto.arm();auto.cx.sample();assert(!auto.receipt.current);auto.cx.sample();assert(auto.receipt.current,'real Solo auto-resume without dataset run mode');
const noEngineOwner=runRecovery('levelup');noEngineOwner.cx.engineRef.current.usesSoloEquipmentReconciliation=false;
noEngineOwner.arm();noEngineOwner.cx.sample();noEngineOwner.cx.sample();assert(!noEngineOwner.receipt.current,'non-Solo engine cannot adopt even if DOM marker present');
const detached=runRecovery('levelup');detached.arm();detached.cx.sample();detached.cx.host.isConnected=false;detached.cx.sample();
detached.cx.host.isConnected=true;detached.cx.sample();detached.cx.sample();assert(!detached.receipt.current,'ownership loss clears old arm');
const replacement=runRecovery('levelup');replacement.arm();replacement.cx.sample();replacement.cx.document.querySelectorAll=()=>[makeOwnerHost({querySelector:()=>replacement.canvas})];
replacement.cx.sample();replacement.cx.sample();assert(!replacement.receipt.current,'old arm cannot observe replacement host');
replacement.cx.adopt({detail:{key:gate.key,floor:11,canvas:{}}});assert(!replacement.receipt.current);
const prepare=()=>emit('dungeon-veil-room-preparing',{key:'orientation:blocked',floor:0});
const resumed=()=>emit('dungeon-veil-room-ready',{key:'orientation:resumed',floor:0});
const genericReady=()=>emit('dungeon-veil-room-ready',{fallback:true,recovered:true});
const adoptReal=()=>emit('dungeon-veil-solo-gift-recovery-painted',{key:paintKey,floor:11,canvas:proved});
hosts=[host];delete lifecycle.dungeonVeilRunMode;
genericReady();prepare();resumed();adoptReal();assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'11','same-host orientation auto-resume provenance');
const foreign=makeOwnerHost({dataset:host.dataset,querySelector:()=>proved});
genericReady();prepare();hosts=[foreign];resumed();adoptReal();assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'0','replacement during orientation denies old provenance');
hosts=[host];genericReady();hosts=[foreign];adoptReal();assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'','different host cannot adopt old provenance');
hosts=[host];const originalClosest=host.closest;host.closest=()=>null;genericReady();
assert.equal(lifecycle.dungeonVeilRoomBuildState,'ready','ordinary ready remains unchanged');
host.closest=originalClosest;adoptReal();assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'','stale mode/orphan generic ready cannot arm later restored owner');
lifecycle.dungeonVeilRunMode='duo';genericReady();adoptReal();assert.equal(lifecycle.dungeonVeilRoomBuildFloor,'','explicit Duo mode cannot grant Gift provenance');
delete lifecycle.dungeonVeilRunMode;
console.log('Real Solo owner marker/wrapper, stale mode, mixed and spectator hosts, strict engine, auto-resume, orientation host replacement: PASS');

const rotated=runRecovery('levelup');rotated.arm();rotated.cx.sample();
rotated.cx.preparing({detail:{key:'orientation:blocked'}});
rotated.cx.document.documentElement.dataset.dungeonVeilOrientation='blocked';rotated.cx.sample();
delete rotated.cx.document.documentElement.dataset.dungeonVeilOrientation;
rotated.cx.arm({detail:{key:'orientation:resumed',floor:0}});rotated.cx.sample();assert(!rotated.receipt.current);
rotated.cx.sample();assert(rotated.receipt.current,'same owned tracker re-proves two frames after rotation');
const lostOwnerRotation=runRecovery('levelup');lostOwnerRotation.arm();lostOwnerRotation.cx.sample();
lostOwnerRotation.cx.host.isConnected=false;
lostOwnerRotation.cx.preparing({detail:{key:'orientation:blocked'}});
lostOwnerRotation.cx.host.isConnected=true;
lostOwnerRotation.cx.arm({detail:{key:'orientation:resumed',floor:0}});lostOwnerRotation.cx.sample();lostOwnerRotation.cx.sample();assert(!lostOwnerRotation.receipt.current);
const keyed=runRecovery('levelup');keyed.cx.arm({detail:{recovered:true,fallback:true,floor:11}});
assert(!keyed.cx.giftRecoveryPaintTracker,'non-generic floor cannot arm supplemental tracker');
const soloOwnerExpression='data-solo-gift-recovery-owner={uiState === \'game\' && !duoContext && engineRef.current?.usesSoloEquipmentReconciliation ? \'active\' : undefined}';
assert(gameSource.includes(soloOwnerExpression),'strict Game owner marker on exact component source');
console.log('Exact renderer orientation reset/same-owner resume, owner-loss and non-generic arm: PASS');
