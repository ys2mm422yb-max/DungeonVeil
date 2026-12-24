import { test, expect } from '@playwright/test';
import { waitForPaintedCanvas } from './visual-render-readiness.mjs';

async function waitForRoom(page) {
  await expect(page.getByTestId('run-hud')).toBeVisible({ timeout: 60_000 });
  await expect.poll(
    () => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState),
    { timeout: 60_000 },
  ).toBe('ready');
  await expect(page.getByTestId('run-health-panel')).toContainText('RAUM 1/100');
}

async function saveToMenu(page) {
  await page.getByTestId('run-pause-control').tap();
  await page.getByRole('button', { name: 'ZUM HAUPTMENÜ', exact: true }).tap();
  await expect(page.getByTestId('run-hud')).toBeHidden();
  await expect(page.getByRole('button', { name: /Fortsetzen/ }).first()).toBeVisible();
  return page.evaluate(() => {
    const save = JSON.parse(localStorage.getItem('dungeon-veil-save') || '{}');
    const meta = JSON.parse(localStorage.getItem('dungeon-veil-meta') || '{}');
    const { chapter, floor, maxHp, attack, defense, attackRange, runSkills } = save;
    return { chapter, floor, maxHp, attack, defense, attackRange, runSkills, equipped: meta.equipped };
  });
}

test('repeated Solo resume applies equipped modifiers exactly once', async ({ page }, testInfo) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
  });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: /Spielen/ }).first().tap();
  await page.getByRole('button', { name: /Solo-Run/ }).first().tap();
  await page.getByRole('textbox').first().fill('QA Speicherstand');
  await page.getByTestId('run-name-confirm').tap();
  await waitForRoom(page);
  await page.screenshot({ path: testInfo.outputPath('start.png'), scale: 'css' });
  const start = await saveToMenu(page);
  expect(start).toMatchObject({ chapter: 1, floor: 1, maxHp: 118, attack: 14, defense: 4, attackRange: 560, runSkills: {}, equipped: { bow: 'ash-bow', quiver: 'ranger-quiver', armor: 'ranger-cloak' } });

  for (const n of [1, 2]) {
    await page.getByRole('button', { name: /Fortsetzen/ }).first().tap();
    await waitForRoom(page);
    await page.screenshot({ path: testInfo.outputPath(`resume-${n}.png`), scale: 'css' });
    const checkpoint = await saveToMenu(page);
    expect.soft(checkpoint, `checkpoint ${n} must not regrant worn equipment bonuses`).toEqual(start);
  }
  expect(pageErrors).toEqual([]);
});

test('Solo loads audio only after interaction and plays confirmed dash and hits', async ({page:p}, testInfo)=>{
  test.setTimeout(150000);
  const requests=[], errors=[];
  await p.addInitScript(()=>{
    window.__qaSfx=[];
    const a=AudioBufferSourceNode.prototype;
    const start=a.start, stop=a.stop;
    const take=(action,node)=>{if(node.buffer)window.__qaSfx.push({action,length:node.buffer.duration,loop:node.loop})};
    a.start=function(...args){const result=start.apply(this,args);take('start',this);return result};
    a.stop=function(...args){const result=stop.apply(this,args);take('stop',this);return result};
    localStorage.setItem('dungeon-veil-language','de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1','1');
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1','1');
  });
  p.on('response',x=>{if(x.url().includes('/audio/'))requests.push([x.status(),x.url().split('/').at(-1)])});
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto('./',{waitUntil:'domcontentloaded'});
  await expect(p.getByTestId('app-boot-loading-screen')).toBeHidden({timeout:60000});
  const events=()=>p.evaluate(()=>window.__qaSfx);
  expect(await events()).toEqual([]);
  expect(requests).toEqual([]);
  await p.getByRole('button',{name:/Spielen/}).first().tap();
  await p.getByRole('button',{name:/Solo[- ]Run/i}).first().tap();
  await p.getByRole('textbox').first().fill('QA Audio');
  await p.getByTestId('run-name-confirm').tap();
  const state=()=>p.evaluate(()=>window.__dungeonVeilRuntimeEvidence?.snapshot());
  await expect.poll(async()=>(await state())?.status,{timeout:60000}).toBe('playing');
  await expect.poll(()=>p.evaluate(()=>document.documentElement.dataset.dungeonVeilRoomBuildState),{timeout:60000}).toBe('ready');
  const size=p.viewportSize();
  await p.touchscreen.tap(Math.round(size.width/2),Math.round(size.height*.52));
  await expect.poll(()=>requests.filter(x=>x[0]===200).length,{timeout:15000}).toBe(4);
  await expect.poll(async()=>(await events()).some(x=>x.action==='start'&&x.loop),{timeout:10000}).toBe(true);
  await p.getByTestId('run-dash-button').tap();
  await expect.poll(async()=>(await events()).some(x=>x.action==='start'&&x.length>.23&&x.length<.35),{timeout:7000}).toBe(true);
  await expect.poll(async()=>(await events()).some(x=>x.action==='start'&&!x.loop&&x.length>.12&&x.length<.24),{timeout:12000}).toBe(true);
  await p.getByTestId('run-pause-control').tap();
  await expect.poll(async()=>(await events()).some(x=>x.action==='stop'&&x.loop),{timeout:5000}).toBe(true);
  await p.getByRole('button',{name:/Einstellungen/}).tap();
  const effects=p.getByTestId('audio-effects'),music=p.getByTestId('audio-music');
  await expect(effects).toHaveAttribute('aria-pressed','true');await expect(music).toHaveAttribute('aria-pressed','true');
  await effects.tap();await expect(effects).toHaveAttribute('aria-pressed','false');
  await expect(music).toHaveAttribute('aria-pressed','true');
  expect(await p.evaluate(()=>JSON.parse(localStorage.getItem('dungeon-veil-audio-v1')).effects)).toBe(false);
  expect(errors).toEqual([]);
  await testInfo.attach('confirmed-audio-events', {body:JSON.stringify({requests,events:await events(),state:await state(),errors}),contentType:'application/json'});
});

// Dedicated localhost-only fixture. It never writes an engine or reward, and
// is installed only by this isolated Playwright case before the app starts.
function installHuntMountedFixture() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
  if (localStorage.length !== 0 || sessionStorage.length !== 0) throw new Error('Hunt fixture requires empty anonymous storage');
  const RET = 'dungeon-veil-retention-v2', META = 'dungeon-veil-meta', MARKER = 'dungeon-veil-runtime-evidence-v1';
  localStorage.setItem('dungeon-veil-language', 'de');
  localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
  sessionStorage.setItem(MARKER, '1');
  const RealDate = Date, nativeRandom = Math.random, nativeSet = Storage.prototype.setItem;
  const offset = new RealDate(2026, 11, 23, 12).getTime() - RealDate.now();
  function FixtureDate(...args) {
    if (!new.target) return new RealDate(RealDate.now() + offset).toString();
    return Reflect.construct(RealDate, args.length ? args : [RealDate.now() + offset], new.target);
  }
  Object.setPrototypeOf(FixtureDate, RealDate);
  FixtureDate.prototype = RealDate.prototype;
  FixtureDate.now = () => RealDate.now() + offset;
  window.Date = FixtureDate; // date identity fixed; timestamp/actor IDs keep advancing.
  let roll = null, denial = null, dropMiss = null, misses = 0;
  let lastRoll = null;
  const allowed = () => ['localhost','127.0.0.1'].includes(location.hostname)
    && sessionStorage.getItem(MARKER) === '1' && !localStorage.getItem('dungeon-veil-supabase-session-v1');
  const parse = key => JSON.parse(localStorage.getItem(key) || '{}');
  const snap = () => window.__dungeonVeilRuntimeEvidence?.snapshot();
  const disarmRoll = () => {
    if (roll) lastRoll = { floor: roll.floor, count: roll.count, complete: roll.complete };
    roll = null;
  };
  Math.random = function () {
    if (!allowed()) return nativeRandom();
    if (dropMiss) { dropMiss = null; misses++; return 0.99; }
    if (!roll) return nativeRandom();
    if (performance.now() > roll.deadline || roll.count >= 64) { disarmRoll(); return nativeRandom(); }
    const current = snap(), data = document.documentElement.dataset;
    if (current?.floor === roll.floor && current.status === 'playing'
        && data.dungeonVeilRunMode === 'solo' && data.dungeonVeilRoomBuildState === 'ready'
        && Number(data.dungeonVeilRoomBuildFloor) === roll.floor
        && parse(META).currentRunId === roll.runId
        && Number(parse(RET).huntSchedule?.lastEvaluated || 0) < roll.floor) {
      roll.count++; return 0;
    }
    return nativeRandom();
  };
  Storage.prototype.setItem = function (key, value) {
    if (this !== localStorage || !allowed()) return nativeSet.call(this, key, value);
    if (denial?.active && key === RET) {
      denial.denied++;
      throw new DOMException('Hunt fixture retention-only denial', 'QuotaExceededError');
    }
    const result = nativeSet.call(this, key, value);
    if (roll && key === RET) {
      const schedule = JSON.parse(String(value)).huntSchedule;
      if (schedule?.runId === roll.runId && schedule.lastEvaluated === roll.floor) {
        roll.complete = true; disarmRoll();
      }
    }
    if (denial && key === META) {
      const state = JSON.parse(String(value)), receipt = state.huntRewardReceipt;
      if (state.currentRunId === denial.runId && receipt?.runId === denial.runId
          && receipt.chapter === 1 && receipt.floors?.includes(8)) denial.active = true;
    }
    return result;
  };
  // Suppress only the unrelated rare-drop chance immediately following a
  // confirmed hunt completion toast. It is not a kill or reward substitute.
  const huntToast = event => {
    if (!allowed() || event.detail?.title !== 'JAGD ABGESCHLOSSEN' || roll) return;
    const current = snap(), receipt = parse(META).huntRewardReceipt;
    if (!current || ![8,15].includes(current.floor) || current.chapter !== 1
        || receipt?.runId !== parse(META).currentRunId || !receipt.floors?.includes(current.floor)) return;
    const token = {}; dropMiss = token;
    queueMicrotask(() => { if (dropMiss === token) dropMiss = null; });
  };
  window.addEventListener('dungeon-veil-retention-toast', huntToast);
  window.__huntMountedFixture = Object.freeze({
    armRoll(floor, runId) {
      if (!allowed() || ![8,15].includes(floor) || parse(META).currentRunId !== runId
          || document.querySelector('[data-testid="run-hud"]')) throw new Error('Unsafe hunt roll arm');
      roll = { floor, runId, count: 0, complete: false, deadline: performance.now()+35000 }; lastRoll = null;
    },
    armDenial(runId) {
      const current = snap();
      if (!allowed() || current?.floor !== 8 || current.status !== 'playing'
          || parse(META).currentRunId !== runId || parse(META).huntRewardReceipt?.floors?.includes(8))
        throw new Error('Unsafe hunt denial arm');
      denial = { runId, active: false, denied: 0 };
    },
    finishDenial() { const n = denial?.denied || 0; denial = null; return n; },
    status() { return { lastRoll: lastRoll && {...lastRoll}, misses, denial: denial && {...denial} }; },
    dispose() {
      disarmRoll(); denial = dropMiss = null; Math.random = nativeRandom;
      Storage.prototype.setItem = nativeSet; window.Date = RealDate;
      window.removeEventListener('dungeon-veil-retention-toast', huntToast);
    },
  });
}

async function huntMountedState(page) {
  return page.evaluate(() => {
    const read = key => JSON.parse(localStorage.getItem(key) || '{}');
    const meta = read('dungeon-veil-meta'), retention = read('dungeon-veil-retention-v2');
    const state = window.__dungeonVeilRuntimeEvidence?.snapshot();
    const relics = read('dungeon-veil-relics-v2');
    return { state, relicMisses: relics.relicMisses?.hunt ?? 0, schedule: retention.huntSchedule, daily: retention.daily,
      wallet: { runId: meta.currentRunId, dust: meta.dust, hunt: meta.huntRewardReceipt, daily: meta.dailyRewardReceipt, roomLedger: meta.rewardLedger },
      fixture: window.__huntMountedFixture?.status(), session: localStorage.getItem('dungeon-veil-supabase-session-v1') };
  });
}
function liveHunts(frame) {
  return frame.state?.livingEnemyPositions?.filter(x => /-hunt-[0-2]$/.test(x.id)) || [];
}
async function waitHuntRoom(page, floor) {
  await expect(page.getByTestId('run-hud')).toBeVisible({ timeout: 35000 });
  await expect(page.getByTestId('run-health-panel')).toContainText(`RAUM ${floor}/100`);
  await expect.poll(() => page.evaluate(() => {
    const d = document.documentElement.dataset;
    const host = document.querySelector('[data-testid="run-three-host"]');
    const c = host?.querySelector('canvas'), rect = c?.getBoundingClientRect();
    return d.dungeonVeilRoomBuildState === 'ready' && Number(d.dungeonVeilRoomBuildFloor) > 0
      && d.dungeonVeilRunMode === 'solo' && Boolean(c?.width && c?.height && rect?.width && rect?.height);
  }), { timeout: 35000 }).toBe(true);
  await expect.poll(async () => {
    const f = await huntMountedState(page);
    return f.state?.floor === floor && f.state?.chapter === 1 && f.state?.status === 'playing' && f.schedule?.lastEvaluated >= floor;
  }, {timeout: 10000}).toBe(true);
  await waitForPaintedCanvas(page, page.locator('[data-testid="run-three-host"] canvas'), 10000);
}
async function setHuntCheckpoint(page, floor, runId, seedThreshold = false) {
  await expect(page.getByTestId('run-hud')).toBeHidden();
  await page.evaluate(({floor, runId, seedThreshold}) => {
    if (!['localhost','127.0.0.1'].includes(location.hostname)
        || sessionStorage.getItem('dungeon-veil-runtime-evidence-v1') !== '1'
        || localStorage.getItem('dungeon-veil-supabase-session-v1')) throw new Error('Unsafe checkpoint fixture');
    const save = JSON.parse(localStorage.getItem('dungeon-veil-save') || '{}');
    const meta = JSON.parse(localStorage.getItem('dungeon-veil-meta') || '{}');
    if (!save.overworldMap || meta.currentRunId !== runId || save.chapter !== 1) throw new Error('Wrong checkpoint/run');
    // Explicit isolated start-floor and low damage/high survivability fixture,
    // preserving actual Solo gear reconciliation fields and the canonical run ID.
    Object.assign(save, { floor, inDungeon: false, saveReason: 'leave-run', hp: 9999, maxHp: 9999, attack: 1, defense: 5000 });
    localStorage.setItem('dungeon-veil-save', JSON.stringify(save));
    if (seedThreshold) {
      const profile = JSON.parse(localStorage.getItem('dungeon-veil-retention-v2') || '{}');
      if (profile.daily?.date !== '2026-12-23' || !profile.daily.selected.includes('hunts-2')
          || profile.daily.claimed.includes('hunts-2') || profile.daily.progress.hunts !== 0)
        throw new Error('Unexpected daily threshold fixture state');
      profile.daily.progress.hunts = 1;
      localStorage.setItem('dungeon-veil-retention-v2', JSON.stringify(profile));
    }
  }, {floor, runId, seedThreshold});
}
async function continueHuntRoom(page, floor) {
  await page.getByRole('button', { name: /Fortsetzen/ }).first().tap();
  await waitHuntRoom(page, floor);
}
async function huntEntryReceipt(page, floor, runId) {
  await expect.poll(async () => liveHunts(await huntMountedState(page)).length, {timeout: 10000}).toBe(1);
  const f = await huntMountedState(page), plan = f.schedule?.pending, actor = liveHunts(f)[0];
  expect(f.session).toBeNull();
  expect(f.wallet.runId).toBe(runId);
  expect(f.schedule).toMatchObject({ runId, chapter: 1, lastEvaluated: floor, closed: false });
  expect(plan).toMatchObject({ floor, claimed: false });
  expect(actor.id).toMatch(new RegExp(`^\\d+-${floor}-${plan.slot}-hunt-${plan.variant}$`));
  return { frame: f, plan: {...plan}, actorId: actor.id };
}
async function realHuntKill(page, targetId) {
  // Existing automatic archery always chooses nearest visible foe. Use genuine
  // movement and observed damage to find target; never set enemy HP or teleport.
  let observed = false, qualified = false;
  const aimEnd = Date.now()+18000;
  while (Date.now() < aimEnd) {
    const f = await huntMountedState(page), s = f.state, target = s?.livingEnemyPositions.find(x => x.id === targetId);
    expect(target, 'hunt target must be alive before actual-shot fixture').toBeTruthy();
    expect(s.livingEnemies).toBeGreaterThan(1);
    observed = s.damageNumbers.some(id => id.includes(`-${targetId}-`));
    const dx = target.x - (s.playerX+16), dy = target.y - (s.playerY+16);
    const dist = Math.hypot(dx, dy);
    const closest = Math.min(...s.livingEnemyPositions.filter(x => x.id !== targetId)
      .map(x => Math.hypot(x.x-s.playerX-16,x.y-s.playerY-16)));
    if (observed && dist < 240 && dist <= closest+15) {qualified=true; break;}
    const key = Math.abs(dx)>Math.abs(dy) ? (dx>0?'ArrowRight':'ArrowLeft') : (dy>0?'ArrowDown':'ArrowUp');
    await page.keyboard.down(key);
    try { await page.waitForTimeout(140); } finally { await page.keyboard.up(key); }
    await page.waitForTimeout(220);
  }
  expect(qualified, 'actual low-damage hit identified nearest target before higher-damage fixture').toBe(true);
  const before = await huntMountedState(page);
  const known = new Set(before.state.damageNumbers);
  // Only test-player stat setup; actual target remains untouched and dies only
  // from real game auto-shots or trusted key attack.
  await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.setPlayerStats(2000,5000));
  let newDamage = false;
  const end = Date.now()+12000;
  while (Date.now() < end) {
    const f = await huntMountedState(page), s=f.state;
    newDamage ||= s.damageNumbers.some(id => id.includes(`-${targetId}-`) && !known.has(id));
    if (!s.livingEnemyPositions.some(x => x.id===targetId)) {
      await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.setPlayerStats(1,5000));
      expect(newDamage, 'observed actual new target damage before death').toBe(true);
      expect(s.livingEnemies, 'proof must precede whole room clear').toBeGreaterThan(0);
      expect(s.roomClearReady).toBe(false);
      return;
    }
    await page.keyboard.press('Space'); await page.waitForTimeout(100);
  }
  throw new Error('Actual hunt kill not observed in bounded fixture');
}

test('Solo hunt resume and daily wallet receipt remain one-time', async ({page, baseURL}, testInfo) => {
  // One representative nonvisual causal test, no duplicate room/device tour.
  test.skip(testInfo.project.name !== 'android-chromium', 'Focused Solo wallet causal journey');
  test.skip(!baseURL || !['localhost','127.0.0.1'].includes(new URL(baseURL).hostname), 'Local anonymous fixture only');
  test.setTimeout(180000);
  const errors = [], externalWrites = [], receipts = [];
  const origin = new URL(baseURL).origin;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (new URL(request.url()).origin === origin) return route.continue();
    if (!['GET','HEAD','OPTIONS'].includes(request.method())) externalWrites.push(new URL(request.url()).origin+new URL(request.url()).pathname);
    return route.abort();
  });
  await page.addInitScript(installHuntMountedFixture);
  try {
    await page.goto('./', {waitUntil:'domcontentloaded'});
    await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({timeout:35000});
    await page.getByRole('button',{name:/Spielen/}).first().tap();
    await page.getByRole('button',{name:/Solo-Run/}).first().tap();
    await page.getByRole('textbox').first().fill('QA Jagdbeleg');
    await page.getByTestId('run-name-confirm').tap();
    await waitHuntRoom(page,1);
    const start=await huntMountedState(page),runId=start.wallet.runId;
    expect(runId).toBeTruthy(); expect(start.session).toBeNull();
    expect(start.schedule).toMatchObject({runId,chapter:1,lastEvaluated:1,spawned:0,spawnedFloors:[],closed:false});
    expect(start.daily).toMatchObject({date:'2026-12-23',selected:['hunts-2','frost-20','rooms-25-gold']});
    await saveToMenu(page);
    await setHuntCheckpoint(page,8,runId);
    await page.evaluate(id=>window.__huntMountedFixture.armRoll(8,id),runId);
    await continueHuntRoom(page,8);
    const first=await huntEntryReceipt(page,8,runId);
    expect(first.frame.schedule.spawnedFloors).toEqual([8]);
    expect(first.frame.fixture.lastRoll).toMatchObject({floor:8,complete:true});
    expect(first.frame.fixture.lastRoll.count).toBeGreaterThan(0);
    expect(first.frame.wallet.dust).toBe(start.wallet.dust);
    await saveToMenu(page);
    await setHuntCheckpoint(page,8,runId,true);
    await continueHuntRoom(page,8);
    const pending=await huntEntryReceipt(page,8,runId);
    expect(pending.plan).toEqual(first.plan); expect(pending.actorId).not.toBe(first.actorId);
    expect(pending.frame.schedule.spawnedFloors).toEqual([8]);
    expect(pending.frame.wallet.dust).toBe(start.wallet.dust);
    await page.screenshot({path:testInfo.outputPath('hunt-pending-resume.png'),scale:'css'});
    receipts.push({phase:'pending',first,pending});
    await page.evaluate(id=>window.__huntMountedFixture.armDenial(id),runId);
    await realHuntKill(page,pending.actorId);
    await expect.poll(async () => (await huntMountedState(page)).wallet.daily?.taskIds?.includes('hunts-2'),{timeout:8000}).toBe(true);
    const paid=await huntMountedState(page);
    expect(paid.wallet.hunt).toEqual({runId,chapter:1,floors:[8]});
    expect(paid.wallet.dust-start.wallet.dust).toBe(77);
    expect(paid.wallet.roomLedger).toEqual(start.wallet.roomLedger);
    expect(paid.schedule.pending.claimed).toBe(false);
    expect(paid.fixture.denial.denied).toBeGreaterThan(0);
    await saveToMenu(page);
    expect(await page.evaluate(()=>window.__huntMountedFixture.finishDenial())).toBeGreaterThan(0);
    receipts.push({phase:'paid',paid});
    await setHuntCheckpoint(page,8,runId);
    await continueHuntRoom(page,8);
    await expect.poll(async () => (await huntMountedState(page)).schedule?.pending?.claimed,{timeout:8000}).toBe(true);
    const sealed=await huntMountedState(page);
    expect(sealed.schedule.pending.claimed).toBe(true);
    expect(liveHunts(sealed)).toEqual([]);
    expect(sealed.schedule.spawnedFloors).toEqual([8]);
    expect(sealed.wallet).toEqual(paid.wallet);
    await page.waitForTimeout(250);
    expect(liveHunts(await huntMountedState(page))).toEqual([]);
    await page.screenshot({path:testInfo.outputPath('hunt-paid-resume.png'),scale:'css'});
    receipts.push({phase:'sealed',sealed});
    await saveToMenu(page);
    await setHuntCheckpoint(page,15,runId);
    await page.evaluate(id=>window.__huntMountedFixture.armRoll(15,id),runId);
    await continueHuntRoom(page,15);
    const next=await huntEntryReceipt(page,15,runId);
    expect(next.frame.schedule.spawnedFloors).toEqual([8,15]);
    expect(next.frame.wallet.dust).toBe(paid.wallet.dust);
    expect(next.frame.fixture.lastRoll).toMatchObject({floor:15,complete:true});
    await realHuntKill(page,next.actorId);
    await expect.poll(async () => (await huntMountedState(page)).wallet.hunt?.floors,{timeout:8000}).toEqual([8,15]);
    const later=await huntMountedState(page);
    expect(later.wallet.dust-paid.wallet.dust).toBe(25);
    expect(later.wallet.daily).toEqual(paid.wallet.daily);
    expect(later.wallet.roomLedger).toEqual(start.wallet.roomLedger);
    expect(later.daily.progress.hunts).toBe(3);
    expect(later.fixture.misses).toBe(2);
    expect(later.relicMisses).toBe(2);
    expect(later.session).toBeNull();
    await page.screenshot({path:testInfo.outputPath('hunt-next-eligible.png'),scale:'css'});
    receipts.push({phase:'later',next,later});
    expect(errors).toEqual([]); expect(externalWrites).toEqual([]);
  } finally {
    await testInfo.attach('hunt-wallet-actual-receipts',{body:JSON.stringify({receipts,errors,externalWrites}),contentType:'application/json'});
    await page.evaluate(()=>window.__huntMountedFixture?.dispose()).catch(()=>{});
  }
});
