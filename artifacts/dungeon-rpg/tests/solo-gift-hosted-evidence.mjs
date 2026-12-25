import { expect } from '@playwright/test';
import { createHash } from 'node:crypto';

// Only invoked for the existing deterministic legacy pending-gift case.
export async function installPendingGiftEvidence(page, fixture) {
  const origin = new URL(process.env.DUNGEON_VEIL_URL || 'http://127.0.0.1:4173/DungeonVeil/').origin;
  // This fixture must never seed a real public account or an embedded frame.
  if (!['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname)) {
    throw new Error('Pending-gift evidence requires authorized loopback build');
  }
  const traffic = { unexpected:[], publicFonts:[] };
  await page.context().route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.origin === origin) return route.fallback();
    if (u.protocol === 'https:' && ['fonts.googleapis.com','fonts.gstatic.com'].includes(u.hostname)) {
      traffic.publicFonts.push(u.origin + u.pathname);
      return route.fallback();
    }
    traffic.unexpected.push(u.origin + u.pathname);
    return route.abort('blockedbyclient');
  });
  await page.addInitScript(({ save, meta, origin }) => {
    if (window !== window.top || location.origin !== origin) return;
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    const marker = 'solo-legacy-pending-gift-seeded-v1';
    const seededThisDocument = !sessionStorage.getItem(marker);
    if (seededThisDocument) {
      const n = Number(sessionStorage.getItem(marker+'-count') || 0);
      if (n !== 0) throw new Error('Pending-gift fixture reseed forbidden');
      sessionStorage.setItem(marker+'-count', '1');
      localStorage.setItem('dungeon-veil-language', 'de');
      localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
      localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
      localStorage.setItem('dungeon-veil-save', JSON.stringify(save));
      sessionStorage.setItem(marker, '1');
    }
    const proof = window.__dvPendingGiftProof = {
      documentId: String(performance.timeOrigin) + ':' + Math.random(),
      timeOrigin: performance.timeOrigin, seededThisDocument,
      seedCount: Number(sessionStorage.getItem(marker+'-count') || 0),
      armed: false, wrapped: 0, suppressed: 0, native: [], events: [], restoreAttempts: 0,
      extensionQueries: [], pointerEvents: [], saveWrites: [],
    };
    const setItem=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      const result=setItem.call(this,key,value);
      if(this===localStorage&&key==='dungeon-veil-save'){
        try {
          const s=JSON.parse(String(value));
          proof.saveWrites.push({at:performance.now(),saveReason:s.saveReason,floor:s.floor,chapter:s.chapter,playerName:s.playerName,playerClass:s.playerClass,level:s.level,maxHp:s.maxHp,attack:s.attack,defense:s.defense,attackRange:s.attackRange,runSkills:s.runSkills,savedAt:s.savedAt});
        } catch { proof.saveWrites.push({at:performance.now(),invalid:true}); }
        if(proof.saveWrites.length>100)proof.saveWrites.shift();
      }
      return result;
    };
    document.addEventListener('pointerdown', event => {
      if (!proof.armed) return;
      const target = event.target instanceof Element ? event.target : null;
      proof.pointerEvents.push({ trusted:event.isTrusted, pointerType:event.pointerType,
        x:event.clientX,y:event.clientY,target:target?.closest('[data-testid]')?.getAttribute('data-testid') ?? target?.tagName ?? null,
        giftCard:Boolean(target?.closest('[data-testid^="gift-choice-"]')) });
    }, true);
    const ids = new WeakMap(); let uid = 0;
    const objectId = object => { if (!object) return null; if (!ids.has(object)) ids.set(object, ++uid); return ids.get(object); };
    const add = HTMLCanvasElement.prototype.addEventListener;
    const remove = HTMLCanvasElement.prototype.removeEventListener;
    const wrapped = new WeakMap();
    HTMLCanvasElement.prototype.addEventListener = function (name, fn, options) {
      // Only current GameCanvas native recovery owner; the actual Three and
      // global native watchdog listeners still execute normally.
      if (name === 'webglcontextlost' && typeof fn === 'function' &&
          String(fn).includes('game-canvas-recovery')) {
        let map = wrapped.get(this);
        if (!map) { map = new Map(); wrapped.set(this, map); }
        if (!map.has(fn)) {
          map.set(fn, function (event) {
            if (proof.armed && this === proof.lostCanvas) { proof.suppressed++; return; }
            return fn.call(this, event);
          });
          proof.wrapped++;
        }
        return add.call(this, name, map.get(fn), options);
      }
      return add.call(this, name, fn, options);
    };
    HTMLCanvasElement.prototype.removeEventListener = function (name, fn, options) {
      return remove.call(this, name, wrapped.get(this)?.get(fn) ?? fn, options);
    };
    for (const name of ['dungeon-veil-room-preparing', 'dungeon-veil-room-ready',
      'dungeon-veil-solo-gift-recovery-painted', 'dungeon-veil-renderer-lost']) {
      window.addEventListener(name, event => {
        const d = event.detail ?? {};
        proof.events.push({ name, at: performance.now(), key: d.key ?? null,
          floor: d.floor ?? null, failed: d.failed ?? null, owner: d.owner ?? null,
          recovered: d.recovered ?? null, fallback: d.fallback ?? null, reason: d.reason ?? null,
          canvasId: d.canvas instanceof HTMLCanvasElement ? objectId(d.canvas) : null });
        if (proof.events.length > 100) proof.events.shift();
      });
    }
    const inspect = node => {
      if (!node) return null;
      let opacity = 1, visible = true; const animations = [];
      for (let q = node; q; q = q.parentElement) {
        const style = getComputedStyle(q);
        opacity *= Number(style.opacity);
        visible &&= style.display !== 'none' && style.visibility === 'visible';
        for (const a of q.getAnimations()) {
          animations.push({ state: a.playState, currentTime: Number(a.currentTime),
            endTime: a.effect?.getComputedTiming().endTime ?? null });
        }
      }
      const r = node.getBoundingClientRect();
      return { id: node.getAttribute('data-testid'), objectId:objectId(node), opacity, visible,
        rect: { x:r.x, y:r.y, w:r.width, h:r.height }, animations };
    };
    const showing = x => !!x && x.visible && x.opacity > 0 && x.rect.w > 0 && x.rect.h > 0;
    const settled = x => showing(x) && x.opacity >= .99 &&
      x.animations.every(a => a.state === 'finished' ||
        (a.endTime != null && a.currentTime >= a.endTime));
    proof.read = () => {
      const host = document.querySelector('[data-testid="run-three-host"]');
      const c = host?.querySelector('canvas'), s = window.__dungeonVeilRuntimeEvidence?.snapshot(), d = document.documentElement.dataset;
      const title = [...document.querySelectorAll('h1')].find(x => x.textContent?.trim() === 'WÄHLE DEINE GABE');
      const cards = [...document.querySelectorAll('[data-testid^="gift-choice-"]')].map(inspect);
      const owner = host?.closest('[data-solo-gift-recovery-owner="active"]');
      const stored = JSON.parse(localStorage.getItem('dungeon-veil-save') || '{}');
      const identityMatches = ['playerName','playerClass','chapter','floor','level'].every(k => stored[k] === save[k]);
      const activeOwner = document.querySelectorAll('[data-testid="run-three-host"]').length === 1 &&
        document.querySelectorAll('[data-solo-gift-recovery-owner="active"]').length === 1 &&
        !!host?.isConnected && !!owner?.isConnected && host.parentElement?.matches('[data-testid="run-canvas-host"]') === true &&
        !host.closest('[data-testid="spectator-playback-stage"]') &&
        (d.dungeonVeilRunMode === undefined || d.dungeonVeilRunMode === 'solo') &&
        s?.runMode === 'solo' && sessionStorage.getItem('dungeon-veil-active-run-session') === '1' && identityMatches && localStorage.getItem('dungeon-veil-supabase-session-v1')===null;
      const ownerReceipt = {active:activeOwner,ownerId:objectId(owner),hostId:objectId(host),
        mode:d.dungeonVeilRunMode ?? null,bridgeMode:s?.runMode ?? null,
        activeSession:sessionStorage.getItem('dungeon-veil-active-run-session'),identityMatches,
        playerName:stored.playerName ?? null,playerClass:stored.playerClass ?? null,chapter:stored.chapter ?? null,floor:stored.floor ?? null,level:stored.level ?? null};
      const readyKey = host?.dataset.roomPaintReadyKey;
      const gl = c?.isConnected && readyKey &&
        readyKey === host.dataset.roomPaintExpectedKey && d.dungeonVeilRoomBuildState === 'ready'
        ? (c.getContext('webgl2') ?? c.getContext('webgl')) : null;
      return { documentId: proof.documentId, timeOrigin: proof.timeOrigin,
        seedCount:proof.seedCount, seededThisDocument:proof.seededThisDocument,
        owner:ownerReceipt,
        state: s && { floor: s.floor, chapter:s.chapter, status: s.status, maxHp: s.maxHp, runMode:s.runMode },
        title: inspect(title), cards,
        buildState: d.dungeonVeilRoomBuildState ?? null,
        buildFloor: Number(d.dungeonVeilRoomBuildFloor || 0),
        roomLoading: d.dungeonVeilRoomLoading ?? null,
        loaders: ['app-boot-loading-screen','new-run-loading-screen','run-room-loading-screen'].map(k => inspect(document.querySelector('[data-testid="' + k + '"]'))),
        orientation: d.dungeonVeilOrientation ?? null,
        renderer: d.dungeonVeilRendererState ?? null,
        host: host && { expected: host.dataset.roomPaintExpectedKey ?? null,
          ready: host.dataset.roomPaintReadyKey ?? null, canvasId: objectId(c),
          connected: !!c?.isConnected, width:c?.width ?? 0, height:c?.height ?? 0,
          healthy: !!gl && !gl.isContextLost() },
        events: proof.events.slice(),
      };
    };
    proof.isReady = r => {
      const key = r.host?.expected;
      return r.owner.active && r.state?.status === 'levelup' && r.state.floor === 11 && r.state.chapter===1 && r.state.maxHp === 9999 &&
        r.buildState === 'ready' && r.buildFloor === 11 && /^1:11:[0-9]+x[0-9]+$/.test(key ?? '') &&
        r.host.ready === key && r.host.connected && r.host.healthy && r.host.width > 0 && r.host.height > 0 &&
        r.orientation !== 'blocked' && r.renderer !== 'recovering' && r.roomLoading !== '1' &&
        !r.loaders.some(showing) && settled(r.title) && r.cards.length === 3 &&
        new Set(r.cards.map(c => c.id)).size === 3 && r.cards.every(settled) &&
        r.events.some(e => (e.name === 'dungeon-veil-room-ready' || e.name === 'dungeon-veil-solo-gift-recovery-painted') &&
          e.key === key && e.floor === 11 && !e.failed);
    };
    proof.stable = (a,b) => {
      if (!proof.isReady(a) || !proof.isReady(b) || a.documentId !== b.documentId ||
          a.host.canvasId !== b.host.canvasId || a.host.expected !== b.host.expected || a.owner.ownerId !== b.owner.ownerId || a.owner.hostId !== b.owner.hostId) return false;
      const same = (x,y) => x.id === y.id && Number.isInteger(x.objectId) && x.objectId>0 && x.objectId===y.objectId && ['x','y','w','h'].every(k => Math.abs(x.rect[k]-y.rect[k]) <= 1);
      return same(a.title,b.title) && a.cards.every((x,i) => same(x,b.cards[i]));
    };
    // waitForFunction predicates must be synchronous: Playwright 1.55 tests
    // raw Promise truthiness before resolving it. Count actual scheduled RAF
    // callbacks, not polls; first stable sample + two distinct stable frames.
    proof.nativeRecoveryEvidence = (r, c) => {
      if (!c) return true;
      if (r.documentId!==c.id || r.owner.ownerId!==c.ownerId || r.owner.hostId!==c.hostId ||
          r.host?.canvasId!==c.canvasId || r.host.expected!==c.key) return false;
      const native=proof.native.find(e=>e.type==='webglcontextrestored'&&!e.lost&&e.at>=c.releaseAt);
      const generic=proof.events.find(e=>native&&e.at>=c.armedAt&&e.at>=native.at&&e.name==='dungeon-veil-room-ready'&&e.fallback===true&&e.recovered===true&&!e.key&&e.floor===null&&!e.failed);
      const painted=proof.events.find(e=>generic&&e.at>=generic.at&&e.name==='dungeon-veil-solo-gift-recovery-painted'&&e.key===c.key&&e.floor===11&&e.canvasId===c.canvasId&&!e.failed);
      return !!painted;
    };
    proof.observeStableGiftFrames = (token, constraint=null) => {
      if (proof.giftFrameWait?.token!==token) proof.giftFrameWait={token,pending:false,baseline:null,times:[],lastAt:-Infinity,error:null};
      const w=proof.giftFrameWait;
      if(w.error) throw w.error;
      const qualifies=r=>proof.isReady(r)&&proof.nativeRecoveryEvidence(r,constraint);
      const reset=()=>{w.baseline=null;w.times=[];};
      const current=proof.read();
      if(!qualifies(current)) reset();
      else if(w.baseline&&!proof.stable(w.baseline,current)) reset();
      if(w.times.length===3&&w.baseline&&qualifies(current)&&proof.stable(w.baseline,current))
        return {snapshot:current,frameTimes:w.times.slice()};
      if(!w.pending) {
        w.pending=true;
        requestAnimationFrame(at=>{
          if(proof.giftFrameWait!==w) return;
          w.pending=false;
          try {
            if(!Number.isFinite(at)||at<=w.lastAt) return;
            w.lastAt=at;
            const r=proof.read();
            if(!qualifies(r)){reset();return;}
            if(!w.baseline||!proof.stable(w.baseline,r)){reset();w.baseline=r;}
            w.times.push(at);
          } catch(error) {w.error=error;}
        });
      }
      return false;
    };
  }, {...fixture,origin});
  return traffic;
}

const read = page => page.evaluate(() => window.__dvPendingGiftProof.read());
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('dungeon-veil-save')));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

let giftFrameWaitSerial=0;
async function waitForStableGiftFrames(page,timeout,constraint,label) {
  const token=++giftFrameWaitSerial;
  let handle;
  try {
    handle=await page.waitForFunction(({token,constraint})=>{
      const p=window.__dvPendingGiftProof;
      return p ? p.observeStableGiftFrames(token,constraint) : false;
    },{token,constraint},{polling:'raf',timeout});
    const result=await handle.jsonValue();
    expect(result?.frameTimes).toHaveLength(3);
    expect(result.frameTimes.every(Number.isFinite)).toBe(true);
    expect(result.frameTimes[0]<result.frameTimes[1]&&result.frameTimes[1]<result.frameTimes[2]).toBe(true);
    expect(result.snapshot?.owner?.active).toBe(true);
    return result;
  } catch(error) {
    // Diagnostic only; never extend the original gate or retry its outcome.
    let timer;
    try {
      const raw=await Promise.race([page.evaluate(()=>{const p=window.__dvPendingGiftProof;return p?{read:p.read(),native:p.native.slice(),frameTimes:p.giftFrameWait?.times.slice()??[]}:null;}),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),500)})]);
      console.error('GIFT_OWNER_STABLE_WAIT_FAILED '+JSON.stringify({label,timeout,constraint,error:String(error),raw}));
    } catch(diagnosticError) {console.error('GIFT_OWNER_STABLE_WAIT_FAILED '+JSON.stringify({label,error:String(error),diagnosticError:String(diagnosticError)}));}
    finally{clearTimeout(timer);}
    throw error;
  } finally {if(handle) await handle.dispose();}
}

export async function captureSettledGift(page, testInfo, fileName) {
  const waited=await waitForStableGiftFrames(page,60_000,null,fileName);
  const before = await read(page);
  if(!await page.evaluate(({a,b})=>window.__dvPendingGiftProof.stable(a,b),{a:waited.snapshot,b:before})) {
    console.error('GIFT_OWNER_CAPTURE_UNSTABLE '+JSON.stringify({fileName,phase:'before-screenshot',waited,before}));
    throw new Error('Pending gift changed after qualifying RAFs and before screenshot');
  }
  console.log('GIFT_OWNER_CAPTURE_START '+JSON.stringify({fileName,documentId:before.documentId,owner:before.owner,host:before.host,state:before.state}));
  const bytes = await page.screenshot({path:testInfo.outputPath(fileName),scale:'css',animations:'allow'});
  const after = await read(page);
  const stable=await page.evaluate(({a,b}) => window.__dvPendingGiftProof.stable(a,b), {a:before,b:after});
  if(!stable) console.error('GIFT_OWNER_CAPTURE_UNSTABLE '+JSON.stringify({fileName,phase:'after-screenshot',waited,before,after}));
  expect(stable).toBe(true);
  return {before,after,frameTimes:waited.frameTimes,sha256:digest(bytes)};
}

export async function forceRealPendingGiftWatchdogReload(page, testInfo, offer, originalSave, {sameDocumentRecovery=false}={}) {
  const before = await read(page), beforeSave = await saved(page);
  expect(before.seedCount).toBe(1); expect(before.seededThisDocument).toBe(true);
  expect(before.owner.active).toBe(true);
  console.log('GIFT_OWNER_NATIVE_START '+JSON.stringify({sameDocumentRecovery,documentId:before.documentId,owner:before.owner,host:before.host,state:before.state}));
  expect(beforeSave.saveReason).toBe('room-complete'); expect(beforeSave.runSkills).toEqual(originalSave.runSkills);
  // Wait only the actual production 5000ms grace after a recovered ready,
  // if any. initial ordinary ready does not set primary recovery grace.
  const snapshot = await page.evaluate(() => {
    const p = window.__dvPendingGiftProof, ready = p.events.filter(e => e.recovered && e.name === 'dungeon-veil-room-ready').at(-1);
    return {wrapped:p.wrapped, remaining:ready ? Math.max(0,5100-(performance.now()-ready.at)):0};
  });
  expect(snapshot.wrapped).toBeGreaterThanOrEqual(1);
  if (snapshot.remaining) await page.waitForTimeout(snapshot.remaining);
  const rect = await offer.boundingBox();
  expect(rect).not.toBeNull();
  const injected = await page.evaluate(() => {
    const p = window.__dvPendingGiftProof;
    const c = document.querySelector('[data-testid="run-three-host"] canvas');
    const gl = c?.getContext('webgl2') ?? c?.getContext('webgl');
    const ext = gl?.getExtension('WEBGL_lose_context');
    if (!gl || !ext || gl.isContextLost()) return false;
    p.armed = true; p.lostCanvas = c; p.lostGL = gl; p.lostExtension = ext;
    p.injectionStart=performance.now(); p.native=[]; p.pointerEvents=[]; p.extensionQueries=[];p.restoreAttempts=0;p.suppressed=0;
    const nativeRestore=ext.restoreContext.bind(ext),restoreOwn=Object.getOwnPropertyDescriptor(ext,'restoreContext'),queryOwn=Object.getOwnPropertyDescriptor(gl,'getExtension');
    p.nativeRestore=nativeRestore;
    const nativeLost=e=>p.native.push({type:e.type,lost:gl.isContextLost(),prevented:e.defaultPrevented,at:performance.now()});
    const nativeRestored=e=>p.native.push({type:e.type,lost:gl.isContextLost(),at:performance.now()});
    p.releaseNativeHooks=()=>{
      if(restoreOwn)Object.defineProperty(ext,'restoreContext',restoreOwn);else delete ext.restoreContext;
      if(queryOwn)Object.defineProperty(gl,'getExtension',queryOwn);else delete gl.getExtension;
      c.removeEventListener('webglcontextlost',nativeLost);c.removeEventListener('webglcontextrestored',nativeRestored);
      p.armed=false;delete p.nativeRestore;delete p.releaseNativeHooks;
    };
    // Controlled exhaustion of direct native restore. The extension's real
    // loseContext is invoked, gl.isContextLost is NEVER patched. A real
    // browser that does not supply the extension or cannot lose stays RED.
    // On Chromium an explicit restore may otherwise successfully recover;
    // suppress just this lost context's extension restore, not any other GL.
    Object.defineProperty(ext, 'restoreContext', { configurable: true, value: () => { p.restoreAttempts++; } });
    // Retain this actual native extension as in the proven WebKit mounted
    // fixture. Some engines return null from getExtension while lost; record
    // that outcome and expose only the same retained native object on this
    // exact context and name. Its restore method is deliberately suppressed.
    // No context health, ready event, navigation or actual loss is fabricated.
    const nativeGetExtension = gl.getExtension.bind(gl);
    Object.defineProperty(gl,'getExtension',{configurable:true,value:(name)=>{
      const result=nativeGetExtension(name);
      if(name!=='WEBGL_lose_context'||!gl.isContextLost())return result;
      p.extensionQueries.push({nativeResult:result===ext?'same':result==null?'null':'different',
        at:performance.now()});
      if(result!=null&&result!==ext) throw new Error('Unexpected lost-context extension identity');
      return ext;
    }});
    c.addEventListener('webglcontextlost', nativeLost);
    c.addEventListener('webglcontextrestored', nativeRestored);
    ext.loseContext();
    return true;
  });
  expect(injected).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const p = window.__dvPendingGiftProof;
    return p.events.some(e => e.at>=p.injectionStart && e.name === 'dungeon-veil-room-preparing' && e.fallback === true) &&
      p.events.some(e => e.at>=p.injectionStart && e.name === 'dungeon-veil-renderer-lost' && e.fallback === true) &&
      p.suppressed >= 1 && p.native.some(e => e.type === 'webglcontextlost' && e.lost);
  }), {timeout: 10_000}).toBe(true);
  await expect(page.locator('[data-testid^="gift-choice-"]').first()).toBeHidden({timeout:3000});
  const blocked = await page.evaluate(() => {
    const p = window.__dvPendingGiftProof;
    return {read:p.read(),injectionStart:p.injectionStart,native:p.native.slice(),suppressed:p.suppressed,lost:p.lostGL.isContextLost(),
      save:JSON.parse(localStorage.getItem('dungeon-veil-save'))};
  });
  expect(blocked.lost).toBe(true); expect(blocked.read.documentId).toBe(before.documentId);
  expect(blocked.read.owner.active).toBe(true); expect(blocked.read.owner.ownerId).toBe(before.owner.ownerId);
  expect(blocked.read.owner.hostId).toBe(before.owner.hostId);expect(blocked.read.host.canvasId).toBe(before.host.canvasId);
  expect(blocked.save).toMatchObject({floor:11,saveReason:'room-complete',runSkills:originalSave.runSkills});
  expect(blocked.native.some(e => e.type === 'webglcontextrestored')).toBe(false);
  await page.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2);
  // Cross actual 390ms selection animation: old card tap must not write ability.
  await page.waitForTimeout(450);
  const blockedAfterTap = await page.evaluate(() => {
    const p=window.__dvPendingGiftProof;
    return {read:p.read(),lost:p.lostGL?.isContextLost()===true,native:p.native.slice(),
      restoreAttempts:p.restoreAttempts,extensionQueries:p.extensionQueries.slice(),pointerEvents:p.pointerEvents.slice(),
      saveWrites:p.saveWrites.filter(w=>w.at>=p.injectionStart),
      save:JSON.parse(localStorage.getItem('dungeon-veil-save'))};
  });
  expect(blockedAfterTap.read.documentId).toBe(before.documentId);
  expect(blockedAfterTap.read.owner.active).toBe(true);expect(blockedAfterTap.read.owner.ownerId).toBe(before.owner.ownerId);
  expect(blockedAfterTap.read.owner.hostId).toBe(before.owner.hostId);expect(blockedAfterTap.read.host.canvasId).toBe(before.host.canvasId);
  expect(blockedAfterTap.read.seedCount).toBe(1); expect(blockedAfterTap.lost).toBe(true);
  expect(blockedAfterTap.native.some(e=>e.type==='webglcontextrestored')).toBe(false);
  expect(blockedAfterTap.restoreAttempts).toBeGreaterThanOrEqual(1);
  expect(blockedAfterTap.extensionQueries.length).toBeGreaterThanOrEqual(1);
  expect(blockedAfterTap.pointerEvents.some(e=>e.trusted&&e.pointerType==='touch'&&!e.giftCard&&!!e.target&&
    Math.abs(e.x-(rect.x+rect.width/2))<=2&&Math.abs(e.y-(rect.y+rect.height/2))<=2)).toBe(true);
  expect(blockedAfterTap.save).toMatchObject({floor:11,saveReason:'room-complete',runSkills:originalSave.runSkills,
    maxHp:beforeSave.maxHp,attack:beforeSave.attack,defense:beforeSave.defense});
  expect(blockedAfterTap.saveWrites.length).toBeGreaterThan(0);
  for(const write of blockedAfterTap.saveWrites)expect(write).toMatchObject({floor:beforeSave.floor,chapter:beforeSave.chapter,playerName:beforeSave.playerName,playerClass:beforeSave.playerClass,level:beforeSave.level,maxHp:beforeSave.maxHp,attack:beforeSave.attack,defense:beforeSave.defense,attackRange:beforeSave.attackRange,saveReason:'room-complete',runSkills:originalSave.runSkills});
  console.log('GIFT_OWNER_NATIVE_BLOCKED '+JSON.stringify({sameDocumentRecovery,owner:blockedAfterTap.read.owner,host:blockedAfterTap.read.host,native:blockedAfterTap.native,restoreAttempts:blockedAfterTap.restoreAttempts,saveWrites:blockedAfterTap.saveWrites}));
  if (sameDocumentRecovery) {
    // Release only the native method on the actual lost context, after the
    // real blocked-tap proof. No forged lifecycle events or health markers.
    const releaseAt=await page.evaluate(()=>{
      const p=window.__dvPendingGiftProof;
      if(!p.armed||!p.lostGL?.isContextLost()||typeof p.nativeRestore!=='function')throw new Error('Missing actual held context');
      const at=performance.now();p.nativeRestore();return at;
    });
    try {
      const constraint={id:before.documentId,ownerId:before.owner.ownerId,hostId:before.owner.hostId,canvasId:before.host.canvasId,key:before.host.expected,armedAt:blocked.injectionStart,releaseAt};
      const settledRecovery=await waitForStableGiftFrames(page,10000,constraint,'same-document-native-recovery');
      const recovered=await read(page), restoredSave=await saved(page);
      const recoveryStable=await page.evaluate(({a,b,c})=>{const p=window.__dvPendingGiftProof;return p.stable(a,b)&&p.nativeRecoveryEvidence(b,c);},{a:settledRecovery.snapshot,b:recovered,c:constraint});
      if(!recoveryStable)console.error('GIFT_OWNER_CAPTURE_UNSTABLE '+JSON.stringify({phase:'after-native-wait',settledRecovery,recovered,constraint}));
      expect(recoveryStable).toBe(true);
      expect(recovered.documentId).toBe(before.documentId);expect(recovered.owner.active).toBe(true);
      expect(recovered.owner.ownerId).toBe(before.owner.ownerId);expect(recovered.owner.hostId).toBe(before.owner.hostId);
      expect(recovered.host.canvasId).toBe(before.host.canvasId);expect(recovered.host.expected).toBe(before.host.expected);
      expect(restoredSave).toMatchObject({floor:11,saveReason:'room-complete',runSkills:originalSave.runSkills,maxHp:beforeSave.maxHp,attack:beforeSave.attack,defense:beforeSave.defense});
      const native=await page.evaluate(()=>window.__dvPendingGiftProof.native.slice());
      const displayed=await captureSettledGift(page,testInfo,'pending-gift-after-native-recover.png');
      expect(displayed.after.documentId).toBe(before.documentId);expect(displayed.after.owner.ownerId).toBe(before.owner.ownerId);
      expect(displayed.after.owner.hostId).toBe(before.owner.hostId);expect(displayed.after.host.canvasId).toBe(before.host.canvasId);
      return {before,blocked,blockedAfterTap,releaseAt,recovered,native,restoredSave,displayed};
    } finally {
      if(!page.isClosed())await page.evaluate(()=>window.__dvPendingGiftProof?.releaseNativeHooks?.());
    }
  }
  // No test navigation/reload here. Actual production watchdog's 5500ms
  // deadline must cause a real new document and preserve session marker.
  const nav = await page.waitForFunction(id => window.__dvPendingGiftProof?.documentId !== id &&
    !!window.__dvPendingGiftProof?.documentId, before.documentId, {timeout:15_000,polling:50});
  await nav.dispose();
  expect(await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type)).toBe('reload');
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({timeout:60_000});
  expect(await saved(page)).toMatchObject({floor:11,saveReason:'room-complete',runSkills:originalSave.runSkills});
  // Existing automatic active run resume; never extra Continue click.
  const reopened = await captureSettledGift(page,testInfo,'pending-gift-after-watchdog-reload.png');
  expect(reopened.after.documentId).not.toBe(before.documentId);
  expect(reopened.after.seedCount).toBe(1); expect(reopened.after.seededThisDocument).toBe(false);
  const fallback = blocked.read.events.find(e=>e.at>=blocked.injectionStart&&e.name==='dungeon-veil-room-preparing'&&e.fallback===true);
  expect(fallback).toBeTruthy();
  const fallbackToReloadMs = reopened.after.timeOrigin-(before.timeOrigin+fallback.at);
  expect(fallbackToReloadMs).toBeGreaterThanOrEqual(5500);
  expect(fallbackToReloadMs).toBeLessThanOrEqual(15000);
  return {before,blocked,blockedAfterTap,reopened,fallbackToReloadMs};
}

export async function assertSelectedGiftReload(page,testInfo,expectedTotals) {
  expect(await saved(page)).toMatchObject({...expectedTotals,saveReason:'ability'});
  const prior = await read(page);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({timeout:60_000});
  await expect.poll(() => page.evaluate(() => {
    const r=window.__dvPendingGiftProof.read(), k=r.host?.expected;
    return r.owner.active && r.state?.floor===11 && r.state.status==='playing' && r.buildState==='ready' && r.buildFloor===11 &&
      /^1:11:[0-9]+x[0-9]+$/.test(k??'') && r.host.ready===k && r.host.connected && r.host.healthy &&
      r.cards.length===0 && r.roomLoading!=='1' && r.events.some(e=>e.name==='dungeon-veil-room-ready'&&e.key===k&&!e.failed);
  }), {timeout:60_000}).toBe(true);
  await expect(page.locator('[data-testid^="gift-choice-"]')).toHaveCount(0);
  const after = await read(page), final = await saved(page);
  expect(after.documentId).not.toBe(prior.documentId);
  expect(after.seedCount).toBe(1); expect(after.seededThisDocument).toBe(false);
  expect(await page.evaluate(()=>performance.getEntriesByType('navigation')[0]?.type)).toBe('reload');
  expect(final).toMatchObject(expectedTotals);
  const bytes=await page.screenshot({path:testInfo.outputPath('pending-gift-selected-no-duplicate.png'),scale:'css'});
  return {prior,after,save:final,sha256:digest(bytes)};
}
