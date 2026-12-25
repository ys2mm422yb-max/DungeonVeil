import { expect } from '@playwright/test';
import { createHash } from 'node:crypto';

// Dedicated existing armor evidence fixture only; ordinary Product monitor is unchanged.
async function installDraw(page){
 await page.evaluate(async()=>{
  const T=await import(new URL('assets/vendor/three/build/three.module.js',document.baseURI).href);
  const op=T.Object3D.prototype;
  const origAfter=op.onAfterRender;
  if(window.__armorRealDrawProof)throw new Error('Armor draw proof already installed');
  const proof=window.__armorRealDrawProof={rafTick:0,frames:[]};
  const ids=new WeakMap();let uid=0,tickHandle=0;
  const id=o=>{if(!ids.has(o))ids.set(o,++uid);return ids.get(o)};
  proof.objectId=id;
  const drawsByFrame=new Map();
  const host=()=>document.querySelector('[data-testid="run-three-host"]');
  const bodyFor=node=>{
   let body=null,root=null;for(let n=node;n;n=n.parent){
    if(n.name?.startsWith('KayKitPlayerBody_'))body=n;
    if(n.name==='KayKitRangerPlayer'){root=n;break;}
   }return body&&root?{body,root}:null;
  };
  const canvasFor=renderer=>{
   const cv=host()?.querySelector('canvas');return cv?.isConnected&&renderer.domElement===cv&&!renderer.getContext().isContextLost()?cv:null;
  };
  const after=function(renderer,scene,camera,geometry,material,group){
   origAfter.call(this,renderer,scene,camera,geometry,material,group);
   const cv=canvasFor(renderer);if(!cv)return;
   const frame=renderer.info.render.frame,canvasId=id(cv),k=canvasId+':'+frame;
   if((this.isMesh||this.isSkinnedMesh)&&geometry&&material){
    const actor=bodyFor(this),count=geometry.index?.count??geometry.attributes?.position?.count??0;
    if(!actor||count<=0)return;
    const d={name:actor.body.name,bodyId:id(actor.body),rootId:id(actor.root),meshId:id(this),geometryId:id(geometry),count,
      armor:actor.root.userData.equippedArmor,fallback:actor.root.userData.equippedArmorFallback};
    const bucket=drawsByFrame.get(k)??[];bucket.push(d);drawsByFrame.set(k,bucket);
   }else if(this.isScene){
    const draws=drawsByFrame.get(k)??[];drawsByFrame.delete(k);
    if(draws.length){proof.frames.push({frame,rafTick:proof.rafTick,canvasId,key:host()?.dataset.roomPaintReadyKey,armorMarker:host()?.dataset.equippedArmor,at:performance.now(),draws});
     if(proof.frames.length>200)proof.frames.shift();}
   }
  };
  op.onAfterRender=after;
  const tick=()=>{proof.rafTick++;tickHandle=requestAnimationFrame(tick)};tickHandle=requestAnimationFrame(tick);
  proof.cleanup=()=>{
   if(op.onAfterRender===after)op.onAfterRender=origAfter;
   cancelAnimationFrame(tickHandle);
  };
 });
}
async function readDraw(page,expected){
 return page.evaluate(expected=>{
  const p=window.__armorRealDrawProof,last=p.frames.at(-1),prior=p.frames.slice(0,-1).reverse().find(f=>f.rafTick!==last?.rafTick);
  const exact=f=>!!f&&f.armorMarker===expected&&f.draws.length>0&&f.draws.every(d=>d.name==='KayKitPlayerBody_'+expected&&d.armor===expected&&d.fallback===false&&d.count>0)&&new Set(f.draws.map(d=>d.rootId)).size===1;
  const host=document.querySelector('[data-testid="run-three-host"]'),cv=host?.querySelector('canvas'),d=document.documentElement.dataset;
  if(!host||!cv||!cv.isConnected||d.dungeonVeilRoomBuildState!=='ready'||!host.dataset.roomPaintExpectedKey||host.dataset.roomPaintExpectedKey!==host.dataset.roomPaintReadyKey||last?.key!==host.dataset.roomPaintReadyKey||last.canvasId!==p.objectId(cv)||performance.now()-last.at>1500)return null;
  const gl=cv.getContext('webgl2')??cv.getContext('webgl');if(!gl||gl.isContextLost())return null;
  return exact(last)&&exact(prior)&&last.frame>prior.frame&&last.canvasId===prior.canvasId&&last.key===prior.key&&last.draws[0].rootId===prior.draws[0].rootId?{prior,last}:null;
 },expected)
}


async function clearExactRangerCache(page,RANGER){
 const keys=await page.evaluate(ranger=>{
  const base=document.baseURI;return import(new URL('assets/vendor/three/build/three.module.js',base).href).then(T=>{
   const keys=Object.keys(T.Cache.files??{}).filter(k=>k.startsWith('file:')&&new URL(k.slice(5),base).href===ranger);
   for(const k of keys)T.Cache.remove(k);return keys;
  });
 },RANGER);
 return keys;
}

export async function proveBoundedArmorBodyRecovery(page,testInfo,appUrl,testStarted){
 const url=new URL(appUrl);
 if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.pathname!=='/DungeonVeil/'||url.search||url.hash||page.url()!==url.href)
   throw new Error('Exact isolated loopback armor fixture required');
 const RANGER=new URL('assets/kaykit/adventurers/KayKit_Adventurers_2.0_FREE/Characters/gltf/Ranger.glb',url).href;
 const receipt={version:1,profile:testInfo.project.name,route:RANGER,requests:[],failures:[],responses:[],errors:[],captures:[],events:[]};
 const started=performance.now(),deadline=Math.min(started+60000, testStarted+testInfo.timeout-2000);
 const remain=()=>{const n=deadline-performance.now();if(n<=0)throw new Error('Armor recovery proof deadline exhausted');return Math.min(n,20000)};
 const poll=async(fn,expected)=>expect.poll(fn,{timeout:remain(),intervals:[50,100,250]}).toEqual(expected);
 const actualDraw=async armor=>{await poll(async()=>!!(await readDraw(page,armor)),true);const proof=await readDraw(page,armor);expect(proof).not.toBeNull();return proof};
 const log=(event,detail={})=>receipt.events.push({event,at:Date.now(),...detail});
 const capture=async (armor,name)=>{
  const before=await actualDraw(armor);
  const c={name,before,phase:'before-screenshot'};receipt.captures.push(c);
  const bytes=await page.screenshot({path:'test-results/autopilot-armor-fault-'+name+'-'+testInfo.project.name+'.png',fullPage:false,scale:'css',animations:'allow',timeout:remain()});
  c.sha256=createHash('sha256').update(bytes).digest('hex');c.bytes=bytes.length;c.phase='screenshot-written';
  await poll(async()=>{const r=await readDraw(page,armor);return !!r&&r.last.frame>before.last.frame&&r.last.rafTick!==before.last.rafTick},true);
  c.after=await readDraw(page,armor);expect(c.after).not.toBeNull();
  expect(c.after.last.canvasId).toBe(before.last.canvasId);expect(c.after.last.key).toBe(before.last.key);expect(c.after.last.draws[0].rootId).toBe(before.last.draws[0].rootId);
  c.phase='actual-later-frame-confirmed';
  return c;
 };
 const host=page.getByTestId('run-three-host');
 const error=e=>receipt.errors.push({type:'pageerror',at:performance.now(),text:e.message});
 const consoleError=m=>{if(m.type()==='error')receipt.errors.push({type:'console',at:performance.now(),url:m.location().url,text:m.text()})};
 let firstAbortedRequest=null,secondHeldRequest=null,abortStarted=null,releaseStarted=null;
 const failed=r=>{if(r.url()===RANGER&&r===firstAbortedRequest)receipt.failures.push({at:performance.now(),error:r.failure()?.errorText});else receipt.errors.push({type:'unexpected-request-failed',at:performance.now(),url:r.url(),text:r.failure()?.errorText})};
 const response=r=>{if(r.url()===RANGER&&r.request()===secondHeldRequest)receipt.responses.push({at:performance.now(),status:r.status()});else if(r.url()===RANGER||new URL(r.url()).origin===url.origin&&r.status()>=400)receipt.errors.push({type:'unexpected-http',at:performance.now(),url:r.url(),status:r.status()})};
 const external=r=>{if(new URL(r.url()).origin!==url.origin)receipt.errors.push({type:'unexpected-external-request',url:r.url()})};
 const navigation=f=>{if(f===page.mainFrame())receipt.errors.push({type:'unexpected-main-navigation',url:f.url()})};
 const crash=()=>receipt.errors.push({type:'page-crash'});
 const listeners=[['pageerror',error],['console',consoleError],['requestfailed',failed],['response',response],['request',external],['framenavigated',navigation],['crash',crash]];
 for(const [event,listener] of listeners)page.on(event,listener);
 let release;const gate=new Promise(r=>{release=r});
 let installed=false,routeInstalled=false,offlineInstalled=false,closing=false;
 const offline=async route=>{if(new URL(route.request().url()).origin===url.origin)return route.fallback();receipt.errors.push({type:'blocked-external',url:route.request().url()});return route.abort('blockedbyclient')};
 const handler=async route=>{
  const r=route.request(),n=receipt.requests.length+1;
  receipt.requests.push({n,at:performance.now(),url:r.url(),method:r.method(),mainFrame:r.frame()===page.mainFrame()});
  if(closing||r.url()!==RANGER||r.method()!=='GET'||r.frame()!==page.mainFrame()||n>2){receipt.errors.push({type:'unexpected-fault-route',n});return route.abort('failed')}
  if(n===1){firstAbortedRequest=r;abortStarted=performance.now();receipt.abortStarted=abortStarted;return route.abort('failed')}
  secondHeldRequest=r;await gate;return route.continue();
 };
 const checkReceipts=()=>{
  expect(receipt.requests).toHaveLength(2);expect(receipt.failures).toHaveLength(1);
  expect(receipt.responses.map(r=>r.status)).toEqual([200]);
  // Browser's own transport failure is the only allowed error, and must be
  // attributed to exactly the injected resource. No app terminal/pageerror waiver.
  expect(receipt.failures[0].at).toBeGreaterThanOrEqual(abortStarted);
  expect(receipt.failures[0].at).toBeLessThan(releaseStarted);
  expect(receipt.responses[0].at).toBeGreaterThanOrEqual(releaseStarted);
  const attributable=x=>x.type==='console'&&x.url===RANGER&&Number.isFinite(x.at)&&x.at>=abortStarted&&x.at<releaseStarted&&x.at<receipt.responses[0].at&&/failed to load resource|load failed|connection terminated|net::ERR_FAILED/i.test(x.text);
  expect(receipt.errors.filter(attributable).length).toBeLessThanOrEqual(1);
  expect(receipt.errors.filter(x=>!attributable(x))).toEqual([]);

 };
 try{
  await installDraw(page);installed=true;
  const old=await actualDraw('warden-armor');receipt.initial=old;
  receipt.cacheKeys=await clearExactRangerCache(page,RANGER);
  await page.route('**/*',offline);offlineInstalled=true;
  await page.route(RANGER,handler);routeInstalled=true;
  await page.evaluate(()=>{
   const meta=JSON.parse(localStorage.getItem('dungeon-veil-meta'));
   if(meta.equipped?.armor!=='warden-armor')throw new Error('Expected real restored Warden');
   localStorage.setItem('dungeon-veil-meta',JSON.stringify({...meta,equipped:{...meta.equipped,armor:null}}));
   window.dispatchEvent(new Event('dungeon-veil-meta-changed'));
  });
  await poll(()=>receipt.requests.length,2);
  await poll(()=>receipt.failures.length,1);
  expect(receipt.responses).toEqual([]);
  const held=await capture('warden-armor','old-warden-held');
  expect(held.after.last.draws[0].rootId).toBe(old.last.draws[0].rootId);
  releaseStarted=performance.now();receipt.releaseStarted=releaseStarted;
  log('release-second-real-ranger-request');release();
  await poll(()=>receipt.responses.filter(r=>r.status===200).length,1);
  await expect(host).toHaveAttribute('data-equipped-armor','ranger-cloak',{timeout:remain()});
  await expect(host).toHaveAttribute('data-equipped-armor-fallback','false',{timeout:remain()});
  const fresh=await capture('ranger-cloak','new-ranger-recovered');
  expect(fresh.after.last.draws[0].rootId).not.toBe(old.last.draws[0].rootId);
  expect(fresh.after.last.canvasId).toBe(old.last.canvasId);expect(fresh.after.last.key).toBe(old.last.key);
  checkReceipts();
  log('proof-complete-awaiting-cleanup');
 }catch(e){receipt.result='HOLD';receipt.failure=String(e.stack||e);throw e}
 finally{
  closing=true;release();
  const cleanupErrors=[];
  if(routeInstalled)try{await page.unroute(RANGER,handler)}catch(e){cleanupErrors.push(String(e))}
  if(offlineInstalled)try{await page.unroute('**/*',offline)}catch(e){cleanupErrors.push(String(e))}
  if(installed)try{
   if(page.isClosed())throw new Error('Armor proof page closed during cleanup');
   await page.evaluate(()=>window.__armorRealDrawProof?.cleanup());
  }catch(e){cleanupErrors.push(String(e))}
  for(const [event,listener] of listeners)page.off(event,listener);
  receipt.cleanupErrors=cleanupErrors;
  try{
   if(receipt.result!=='HOLD'){
    expect(cleanupErrors).toEqual([]);
    checkReceipts(); // Also catches late errors observed during cleanup.
    remain(); // Explicit aggregate elapsed check immediately before PASS.
    receipt.elapsedMs=performance.now()-started;receipt.result='PASS';
   }
  }catch(e){receipt.result='HOLD';receipt.failure=String(e.stack||e);throw e}
  finally{console.log('ARMOR_BOUNDED_RECOVERY_RECEIPT '+JSON.stringify(receipt));}
 }
}
