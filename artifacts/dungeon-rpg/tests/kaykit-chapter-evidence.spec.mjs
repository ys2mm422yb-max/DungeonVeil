import { mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { test, expect } from '@playwright/test';
import { waitForPaintedCanvas } from './visual-render-readiness.mjs';

const APP_URL = process.env.DUNGEON_VEIL_URL || 'http://127.0.0.1:4173/DungeonVeil/';
const OUTPUT = 'test-results';
const EVIDENCE_ROOMS = [1, 10, 11, 20, 21, 30, 31, 40, 41, 50, 51, 59, 60, 61, 69, 70, 71, 79, 80, 81, 89, 90, 91, 99, 100];
const CHAPTER_ROOMS = 100;

function qaUrl() {
  const url = new URL(APP_URL);
  url.searchParams.set('qa', 'runtime');
  return url.toString();
}

async function seedRuntimeEvidence(page) {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    localStorage.setItem('dungeon-veil-accessibility-v1', JSON.stringify({ version: 3, contrast: 'standard', textSize: 'standard', updatedAt: Date.now() }));
    localStorage.setItem('dungeon-veil-meta', JSON.stringify({
      version: 4,
      rank: 20,
      xp: 0,
      dust: 5000,
      gold: 25000,
      owned: {
        'ash-bow': { level: 3, copies: 2 },
        'ranger-quiver': { level: 3, copies: 2 },
        'ranger-cloak': { level: 3, copies: 2 },
      },
      equipped: { bow: 'ash-bow', quiver: 'ranger-quiver', armor: 'ranger-cloak' },
      rewardLedger: [],
      currentRunId: '',
    }));
  });
}

async function pointer(locator) {
  await expect(locator).toBeVisible({ timeout: 60_000 });
  await locator.tap();
}

async function startSolo(page) {
  await seedRuntimeEvidence(page);
  await page.goto(qaUrl(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId('main-menu-control-stack')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('unlock-presentation-layer')).toHaveCount(0, { timeout: 30_000 });

  await pointer(page.getByRole('button', { name: /Spielen|Play/i }).first());
  await expect(page.getByText(/Spielmodus wählen|Choose game mode/i)).toBeVisible({ timeout: 30_000 });
  await pointer(page.getByRole('button', { name: /Solo-Run|Solo Run/i }).first());

  const runHud = page.getByTestId('run-hud');
  const namePrompt = page.getByTestId('run-name-prompt');
  await expect(namePrompt.or(runHud).first()).toBeVisible({ timeout: 60_000 });
  if (await namePrompt.isVisible()) {
    const input = page.getByTestId('run-name-input');
    const confirm = page.getByTestId('run-name-confirm');
    await expect(input).toBeVisible({ timeout: 30_000 });
    await input.fill('KayKit Chapter Evidence');
    await expect(confirm).toBeEnabled();
    await pointer(confirm);
  }

  await expect(runHud).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => Boolean(window.__dungeonVeilRuntimeEvidence)), { timeout: 60_000 }).toBe(true);
  await waitForPaintedCanvas(page);
}

async function loadRoom(page, room, markPhase) {
  await page.evaluate(nextRoom => window.__dungeonVeilRuntimeEvidence.loadRoom(nextRoom, 'solo'), room);
  markPhase('loadRequest');
  await expect.poll(() => page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot()?.floor), { timeout: 30_000 }).toBe(room);
  markPhase('floorReady');
  await expect.poll(
    () => page.evaluate(expectedRoom => {
      const state = document.documentElement.dataset;
      return state.dungeonVeilRoomBuildState === 'ready' && Number(state.dungeonVeilRoomBuildFloor || 0) === expectedRoom;
    }, room),
    { timeout: 60_000 },
  ).toBe(true);
  markPhase('rendererReady');
  await expect(page.getByText(`RAUM ${room}/${CHAPTER_ROOMS}`, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
  markPhase('roomLabel');

  await waitForPaintedCanvas(page);
  markPhase('paintedCanvas');
  return respawnActiveRoom(page, room, markPhase);
}

async function waitForChapterActorDraw(page, room) {
  if (room !== 10 && room !== 11) return;
  await expect.poll(() => page.evaluate(expected => {
    const evidence = window.__dungeonVeilChapterActorDrawEvidence?.();
    const snapshot = window.__dungeonVeilRuntimeEvidence?.snapshot();
    if (!evidence || evidence.floor !== expected || evidence.consecutiveFrames < 2
      || !snapshot || snapshot.floor !== expected || snapshot.status !== 'playing'
      || snapshot.livingEnemies < 1) return false;
    const ids = snapshot.livingEnemyPositions.map(actor => actor.id).sort();
    const drawn = evidence.actors.map(actor => actor.id).sort();
    return expected === 10
      ? ids.length === 1 && drawn.length === 1 && ids[0] === drawn[0]
      : drawn.length > 0 && drawn.every(id => ids.includes(id));
  }, room), { timeout: 15_000, intervals: [100, 200, 300] }).toBe(true);
}

async function respawnActiveRoom(page, room, markPhase) {
  const respawned = await page.evaluate(nextRoom => window.__dungeonVeilRuntimeEvidence.loadRoom(nextRoom, 'solo'), room);
  expect(respawned?.livingEnemies, `Room ${room} did not respawn an active encounter`).toBeGreaterThan(0);
  markPhase('respawn');
  await page.waitForTimeout(220);
  markPhase('postRespawnWarmup');

  const snapshot = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
  expect(snapshot?.livingEnemies, `Room ${room} has no active encounter after renderer warmup`).toBeGreaterThan(0);
  markPhase('activeEncounter');
  await waitForChapterActorDraw(page, room);
  if (room === 10 || room === 11) markPhase('actorDrawReady');
  return snapshot;
}

async function captureRoom11StallSequence(page, projectName, markPhase) {
  await page.waitForTimeout(4_100);
  markPhase('room11FirstDelay');
  await page.screenshot({
    path: `${OUTPUT}/chapter-evidence-room-11-after-4s-${projectName}.png`,
    fullPage: false,
  });
  markPhase('room11FirstScreenshot');
  await page.waitForTimeout(4_100);
  markPhase('room11SecondDelay');
  await page.screenshot({
    path: `${OUTPUT}/chapter-evidence-room-11-after-8s-${projectName}.png`,
    fullPage: false,
  });
  markPhase('room11SecondScreenshot');
}

// Keep this added journey in the canonical FGR case (and local focused QA).
// Product still captures every existing chapter image but does not repeat it.
const focusedWallJourney = !process.env.GITHUB_WORKFLOW || process.env.GITHUB_WORKFLOW === 'Full Game Regression';

async function wallFrame(page, room) {
  const frame = await page.evaluate(() => {
    const wall = window.__dungeonVeilWallEvidence?.();
    const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
    const host = document.querySelector('[data-testid="run-three-host"]');
    const canvas = host?.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    const impact = canvas?.closest('.dv-light-impact, .dv-heavy-impact');
    let perf = null;
    try { perf = JSON.parse(localStorage.getItem('dungeon-veil-performance') || 'null'); } catch {}
    return { wall, run, expected: host?.dataset.roomPaintExpectedKey, ready: host?.dataset.roomPaintReadyKey,
      canvas: canvas && rect ? { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height, dpr: devicePixelRatio } : null,
      impactActive: Boolean(impact), perf };
  });
  expect(frame.wall?.floor).toBe(room);
  expect(frame.run?.floor).toBe(room);
  expect(frame.run?.status).toBe('playing');
  expect(frame.wall.key).toBe(frame.expected);
  expect(frame.ready).toBe(frame.expected);
  expect(frame.canvas?.width).toBeGreaterThan(0);
  expect(frame.canvas?.height).toBeGreaterThan(0);
  return frame;
}

async function pressWallDirection(page, key, ms) {
  await page.keyboard.down(key);
  try { await page.waitForTimeout(ms); } finally { await page.keyboard.up(key); }
}

// Read-only trusted release receipt. Registration happens after mounted game
// input handlers. The game prevents default only after clearing the actual
// key and refreshing movement. A reordered/unhandled event fails closed.
async function installWallReleaseReceipt(page, direction) {
  const capture = await page.evaluateHandle(direction => {
    let finish;
    let down = false;
    let done = false;
    const promise = new Promise(resolve => { finish = resolve; });
    const cleanup = () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
    const complete = value => {
      if (done) return;
      done = true;
      cleanup();
      finish(value);
    };
    const onDown = event => {
      if (event.code !== direction || !event.isTrusted) return;
      if (down || event.repeat || !event.defaultPrevented) {
        complete(null);
        return;
      }
      down = true;
    };
    const onUp = event => {
      if (event.code !== direction || !event.isTrusted) return;
      if (!down || event.repeat || !event.defaultPrevented) {
        complete(null);
        return;
      }
      const wall = window.__dungeonVeilWallEvidence?.();
      const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
      const host = document.querySelector('[data-testid="run-three-host"]');
      const canvas = host?.querySelector('canvas');
      const rect = canvas?.getBoundingClientRect();
      let perf = null;
      try { perf = JSON.parse(localStorage.getItem('dungeon-veil-performance') || 'null'); } catch {}
      complete({ wall, run, expected: host?.dataset.roomPaintExpectedKey, ready: host?.dataset.roomPaintReadyKey,
        canvas: canvas && rect ? { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height, dpr: devicePixelRatio } : null,
        perf });
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return { promise, cancel: () => complete(null) };
  }, direction);
  // This pending read subscribes before the real key is sent and does not
  // schedule a second renderer evaluate after releasing it.
  const receipt = capture.evaluate(state => state.promise).catch(() => null);
  return { capture, receipt };
}
async function boundedWallReleaseResult(observed, release, deadline, label) {
  expect(performance.now(), label).toBeLessThanOrEqual(deadline);
  const available = Math.floor(deadline - performance.now());
  expect(available, label).toBeGreaterThan(0);
  let timer;
  try {
    const result = await Promise.race([
      Promise.all([observed.jsonValue(), release.receipt]),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), available); }),
    ]);
    expect(result, 'bounded post-keyup wall receipt').not.toBeNull();
    return result;
  } finally { clearTimeout(timer); }
}
async function disposeWallReleaseReceipt(release, observed) {
  try {
    await release.capture.evaluate(state => state.cancel());
  } finally {
    try { await release.capture.dispose(); } finally { if (observed) await observed.dispose(); }
  }
}
function verifyReleasedWallFrame(frame, room, key) {
  expect(frame?.wall?.floor).toBe(room);
  expect(frame?.run?.floor).toBe(room);
  expect(frame?.run?.status).toBe('playing');
  expect(frame.wall.key).toBe(key);
  expect(frame.expected).toBe(key);
  expect(frame.ready).toBe(key);
  expect(frame.canvas?.width).toBeGreaterThan(0);
  expect(frame.canvas?.height).toBeGreaterThan(0);
}
// Camera evidence is a renderer-frame sample, whereas runtime snapshot is
// the actual engine position. Convert the actual player origin with the
// exact renderer map transform and camera center offset (+0.4 tiles).
function engineWallPosition(frame, room, key) {
  const match = /^(\d+):(\d+):(\d+)x(\d+)(?::restart-\d+)?$/.exec(key);
  expect(match, 'exact committed room map dimensions').not.toBeNull();
  const [,chapter,floor,width,height] = match.map((v,i)=>i===0?v:Number(v));
  expect(floor).toBe(room);
  expect(frame?.run?.chapter).toBe(chapter);
  expect(frame?.run?.floor).toBe(floor);
  expect(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0).toBe(true);
  expect(Number.isFinite(frame.run.playerX) && Number.isFinite(frame.run.playerY)).toBe(true);
  return { playerX: (frame.run.playerX + 16) / 40 - width / 2 + 0.5,
    playerZ: (frame.run.playerY + 16) / 40 - height / 2 + 0.5 };
}
async function installFixedWallReleaseSession(page) {
  const capture = await page.evaluateHandle(() => {
    const arrows = new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown']);
    const movementKeys = new Set([...arrows,'KeyW','KeyS','KeyA','KeyD']);
    const results = [];
    const waiters = new Map();
    const requested = new Set();
    let armed = null;
    let active = null;
    let failed = false;
    const cleanup = () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
    const cancel = () => {
      failed = true;
      armed = null;
      active = null;
      cleanup();
      for (const resolve of waiters.values()) resolve(null);
      waiters.clear();
    };
    const onDown = event => {
      if (!movementKeys.has(event.code)) return;
      if (!event.isTrusted || failed || !armed || active || armed.direction !== event.code || event.repeat || !event.defaultPrevented || results.length >= 20) return cancel();
      active = armed;
    };
    const onUp = event => {
      if (!movementKeys.has(event.code)) return;
      if (!event.isTrusted || failed || !armed || !active || active !== armed || active.direction !== event.code || event.repeat || !event.defaultPrevented) return cancel();
      const wall = window.__dungeonVeilWallEvidence?.();
      const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
      const host = document.querySelector('[data-testid="run-three-host"]');
      const canvas = host?.querySelector('canvas');
      const rect = canvas?.getBoundingClientRect();
      let perf = null;
      try { perf = JSON.parse(localStorage.getItem('dungeon-veil-performance') || 'null'); } catch {}
      const result = { ...active, frame: { wall, run, expected: host?.dataset.roomPaintExpectedKey, ready: host?.dataset.roomPaintReadyKey,
        canvas: canvas && rect ? { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height, dpr: devicePixelRatio } : null,
        perf } };
      armed = null;
      active = null;
      results.push(result);
      const resolve = waiters.get(result.index);
      if (resolve) {
        waiters.delete(result.index);
        resolve(result);
      }
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return {
      arm(index, direction) {
        if (failed || armed || active || !Number.isInteger(index) || index !== results.length || index !== requested.size || index >= 20 || !arrows.has(direction)) { cancel(); return false; }
        armed = Object.freeze({index, direction});
        return true;
      },
      async read(index, direction) {
        if (failed || !Number.isInteger(index) || index !== requested.size || index >= 20 || !arrows.has(direction) || index > results.length || results.length > index + 1 || waiters.has(index) || (index === results.length && (armed?.index !== index || armed.direction !== direction))) { cancel(); return null; }
        requested.add(index);
        const result = results[index] || await new Promise(resolve => waiters.set(index, resolve));
        if (failed || result?.index !== index || result.direction !== direction) { cancel(); return null; }
        return result.frame;
      },
      close() {
        const clean = !failed && !armed && !active && results.length === requested.size && waiters.size === 0;
        cancel();
        return clean;
      },
    };
  });
  return {
    arm: (index, direction) => capture.evaluate((state, value) => state.arm(value.index, value.direction), {index, direction}),
    receipt: (index, direction) => capture.evaluate((state, value) => state.read(value.index, value.direction), {index, direction}).catch(() => null),
    async dispose() {
      try { return await capture.evaluate(state => state.close()); }
      finally { await capture.dispose(); }
    },
  };
}

async function moveWallPlayer(page, room, key, target, axis, initial) {
  // Read-only transport setup precedes the timed travel, as in moveWallAway.
  // One observer for all corrections, with no reset of the movement deadline.
  const session = await installFixedWallReleaseSession(page);
  let result, clean;
  try { result = await moveWallPlayerBounded(page, room, key, target, axis, initial, session); }
  finally { clean = await session.dispose(); }
  expect(clean, 'exact fixed-axis trusted input session closed cleanly').toBe(true);
  return result;
}
async function moveWallPlayerBounded(page, room, key, target, axis, initial, session) {
  // Fixed-axis travel: hold a genuine key while the browser observes first
  // entry into the original ±0.6 band. Host pulse roundtrips exhausted the
  // same six-second budget on tablet AWAY and return despite clear movement.
  const deadline = performance.now() + 6_000;
  expect(Number.isFinite(target) && ['playerX', 'playerZ'].includes(axis)).toBe(true);
  // The caller supplies the immediately preceding, verified wallFrame.
  let frame = initial;
  const orth = axis === 'playerX' ? 'playerZ' : 'playerX';
  const orthOrigin = frame.wall[orth];
  const renderReached = sample => Math.abs(target-sample.wall[axis]) <= 0.6;
  const reached = sample => renderReached(sample) && Math.abs(target-engineWallPosition(sample, room, key)[axis]) <= 0.6;
  const verify = sample => {
    expect(sample.wall.floor).toBe(room);
    expect(sample.run.floor).toBe(room);
    expect(sample.run.status).toBe('playing');
    expect(sample.wall.key).toBe(key);
    expect(sample.expected).toBe(key);
    expect(sample.ready).toBe(key);
    expect(Number.isFinite(sample.wall[axis]) && Number.isFinite(sample.wall[orth])).toBe(true);
    expect(Math.abs(sample.wall[orth]-orthOrigin)).toBeLessThan(0.75);
    expect(Math.abs(engineWallPosition(sample, room, key)[orth]-orthOrigin)).toBeLessThan(0.75);
    expect(performance.now(), 'bounded fixed-axis input deadline').toBeLessThanOrEqual(deadline);
  };
  verify(frame);
  // An already-in-band initial frame cannot certify travel without a fresh read.
  if (renderReached(frame)) {
    frame = await wallFrame(page, room);
    verify(frame);
    if (reached(frame)) return frame;
  }
  for (let hold = 0; hold < 20 && performance.now() < deadline; hold++) {
    if (reached(frame)) return frame;
    const start = frame.wall[axis];
    const actualStart = engineWallPosition(frame, room, key)[axis];
    const sign = target > actualStart ? 1 : -1;
    // Both samples must be unambiguously on the same side of the original
    // band. A modest renderer lag never changes the correction direction.
    expect(sign*(target-actualStart), 'actual release outside target band').toBeGreaterThan(0.6);
    expect(sign*(target-start), 'rendered release agrees with actual direction').toBeGreaterThan(0.6);
    const direction = sign > 0 ? (axis === 'playerX' ? 'ArrowRight' : 'ArrowDown')
      : (axis === 'playerX' ? 'ArrowLeft' : 'ArrowUp');
    expect(await session.arm(hold, direction), 'exact fixed-axis leg armed before trusted input').toBe(true);
    const release = { receipt: session.receipt(hold, direction) };
    let observed;
    try {
      expect(performance.now(), 'bounded fixed-axis input deadline').toBeLessThan(deadline);
      try {
        await page.keyboard.down(direction);
        const available = Math.floor(deadline - performance.now());
        expect(available, 'bounded fixed-axis input deadline').toBeGreaterThan(0);
        observed = await page.waitForFunction(({ floor, key, target, axis, orth, orthOrigin, start, sign }) => {
          const wall = window.__dungeonVeilWallEvidence?.();
          const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
          const host = document.querySelector('[data-testid="run-three-host"]');
          if (!wall || !run || wall.floor !== floor || run.floor !== floor ||
            run.status !== 'playing' || wall.key !== key ||
            host?.dataset.roomPaintExpectedKey !== key || host?.dataset.roomPaintReadyKey !== key ||
            !Number.isFinite(wall[axis]) || !Number.isFinite(wall[orth]) ||
            Math.abs(wall[orth]-orthOrigin) >= 0.75 || sign*(wall[axis]-start) < -0.6) return 'invalid';
          // Stop for first band entry or a crossing. Keyup latency may move
          // another step, so only the real post-keyup frame can pass the band.
          return sign*(wall[axis]-target) >= -0.6 ? 'entered-or-crossed' : false;
        }, { floor: room, key, target, axis, orth, orthOrigin, start, sign }, { polling: 'raf', timeout: available });
      } finally {
        await page.keyboard.up(direction);
      }
      const [reachedResult, releasedFrame] = await boundedWallReleaseResult(observed, release, deadline, 'bounded fixed-axis input deadline');
      expect(reachedResult, 'bounded real-input movement reached target').toBe('entered-or-crossed');
      frame = releasedFrame;
      verifyReleasedWallFrame(frame, room, key);
      verify(frame);
      if (reached(frame)) return frame;
      // A real overshoot can be corrected only in the opposite direction
      // under the same deadline and hold cap. Stalled/wrong-way movement fails.
      const actual = engineWallPosition(frame, room, key);
      expect(sign*(frame.wall[axis]-target), 'fixed-axis input crossed target before correction').toBeGreaterThan(0.6);
      expect(sign*(actual[axis]-target), 'actual release crossed target before correction').toBeGreaterThan(0.6);
    } finally {
      if (observed) await observed.dispose();
    }
  }
  verify(frame);
  expect(reached(frame), 'bounded real-input movement reached target').toBe(true);
  return frame;
}

async function moveWallAway(page, room, key, x, z) {
  // Install a read-only one-shot listener before timing the real journey.
  // The already-mounted game window handler prevents default only after
  // clearing its actual movement key. A missing/early/stale receipt fails.
  const release = await installWallReleaseReceipt(page, 'ArrowRight');
  const deadline = performance.now() + 6_000;
  let observed;
  try {
    const initial = await page.evaluate(({ floor, key, x, z }) => {
      const wall = window.__dungeonVeilWallEvidence?.();
      const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
      const host = document.querySelector('[data-testid="run-three-host"]');
      const near = !!wall && !!run && wall.floor === floor && run.floor === floor &&
        run.status === 'playing' && wall.key === key &&
        host?.dataset.roomPaintExpectedKey === key && host?.dataset.roomPaintReadyKey === key &&
        Math.abs(wall.playerX-x) <= 0.6 && Math.abs(wall.playerZ-z) < 0.75;
      return { near, run };
    }, { floor: room, key, x, z });
    expect(initial.near, 'current near wall position before held input').toBe(true);
    const actualInitial = engineWallPosition(initial, room, key);
    expect(Math.abs(actualInitial.playerX-x), 'actual initial near X').toBeLessThanOrEqual(0.6);
    expect(Math.abs(actualInitial.playerZ-z), 'actual initial near Z').toBeLessThan(0.75);
    expect(performance.now(), 'bounded wall-away input deadline').toBeLessThan(deadline);
    try {
      await page.keyboard.down('ArrowRight');
      const available = Math.floor(deadline - performance.now());
      expect(available, 'bounded wall-away input deadline').toBeGreaterThan(0);
      observed = await page.waitForFunction(({ floor, key, x, z }) => {
        const wall = window.__dungeonVeilWallEvidence?.();
        const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
        const host = document.querySelector('[data-testid="run-three-host"]');
        if (!wall || !run || wall.floor !== floor || run.floor !== floor ||
          run.status !== 'playing' || wall.key !== key ||
          host?.dataset.roomPaintExpectedKey !== key || host?.dataset.roomPaintReadyKey !== key ||
          !Number.isFinite(wall.playerX) || !Number.isFinite(wall.playerZ) ||
          Math.abs(wall.playerZ-z) >= 0.75 || wall.playerX-x > 6.3 ||
          wall.playerX-x < -0.6) return 'invalid';
        return wall.playerX-x > 4.5 ? 'reached' : false;
      }, { floor: room, key, x, z }, { polling: 'raf', timeout: available });
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    const [reached, frame] = await boundedWallReleaseResult(observed, release, deadline, 'bounded wall-away proof deadline');
    expect(reached, 'bounded real-input movement reached target').toBe('reached');
    verifyReleasedWallFrame(frame, room, key);
    expect(frame.wall.playerX-x).toBeGreaterThan(4.5);
    expect(frame.wall.playerX-x).toBeLessThanOrEqual(6.3);
    expect(Math.abs(frame.wall.playerZ-z)).toBeLessThan(0.75);
    const actual = engineWallPosition(frame, room, key);
    expect(actual.playerX-x).toBeGreaterThan(4.5);
    expect(actual.playerX-x).toBeLessThanOrEqual(6.3);
    expect(Math.abs(actual.playerZ-z)).toBeLessThan(0.75);
    expect(performance.now(), 'bounded wall-away proof deadline').toBeLessThanOrEqual(deadline);
    return frame;
  } finally {
    await disposeWallReleaseReceipt(release, observed);
  }
}

// Room10's clear central approach corridor is x[-4,4], z[2.5,13].
// Authored coffins/graves/colliders sit beyond x±6.4 or behind z=-4.8.
// Return only a real direction toward a reachable live boss-center coordinate.
function chooseBossApproachInput(frame, boss) {
  const x = Math.max(-4, Math.min(4, (boss.x + 37 - 16 - 444) / 40));
  const z = Math.max(2.5, Math.min(13, (boss.y + 37 - 16 - 604) / 40));
  const dx = x - frame.wall.playerX, dz = z - frame.wall.playerZ;
  const axis = Math.abs(dx) >= Math.abs(dz) ? 'playerX' : 'playerZ';
  const remaining = axis === 'playerX' ? dx : dz;
  if (Math.abs(remaining) <= 0.275) return null;
  const direction = remaining > 0 ? (axis === 'playerX' ? 'ArrowRight' : 'ArrowDown')
    : (axis === 'playerX' ? 'ArrowLeft' : 'ArrowUp');
  return { direction, duration: Math.abs(remaining) > 3 ? 360 : Math.abs(remaining) > 1.5 ? 180 : 75 };
}

async function approachLiveRoom10Boss(page, room, key, initial, currentBoss, reached) {
  // One bounded optional approach. Keep the existing movement helper and
  // near/away/return proof unchanged, with no reset or collision bypass.
  const deadline = Date.now() + 6_000;
  let frame = initial;
  const verifyCorridor = sample => {
    expect(sample.wall.key).toBe(key);
    expect(sample.wall.playerX).toBeGreaterThanOrEqual(-4 - 1e-6);
    expect(sample.wall.playerX).toBeLessThanOrEqual(4 + 1e-6);
    expect(sample.wall.playerZ).toBeGreaterThanOrEqual(2.5 - 1e-6);
    expect(sample.wall.playerZ).toBeLessThanOrEqual(13 + 1e-6);
  };
  for (let pulse = 0; pulse < 20 && Date.now() < deadline; pulse++) {
    verifyCorridor(frame);
    if (reached(frame)) return frame;
    const input = chooseBossApproachInput(frame, currentBoss(frame));
    expect(input, 'clear lane cannot close boss range by another 0.55 step').toBeTruthy();
    const available = deadline - Date.now();
    if (available < 75) break;
    await pressWallDirection(page, input.direction, Math.min(input.duration, available));
    frame = await wallFrame(page, room);
    verifyCorridor(frame);
  }
  verifyCorridor(frame);
  expect(Date.now(), 'bounded live boss approach deadline').toBeLessThanOrEqual(deadline);
  expect(reached(frame), 'bounded live boss approach reached actual attack range or warning').toBe(true);
  return frame;
}

async function captureWallFrame(page, testInfo, room, phase, key) {
  const before = await wallFrame(page, room);
  expect(before.wall.key).toBe(key);
  const png = await page.screenshot({ fullPage: false, scale: 'css' });
  const after = await wallFrame(page, room);
  expect(after.wall.key).toBe(key);
  await testInfo.attach(`room-${room}-wall-${phase}.png`, { body: png, contentType: 'image/png' });
  return { before, after };
}

function frontPair(wall) {
  const ordered = wall.walls.filter(w => w.role === 'front-wall' && w.z > 0 && Math.abs(w.x - wall.playerX) <= 2.15)
    .sort((a,b) => Math.abs(a.x-wall.playerX)-Math.abs(b.x-wall.playerX));
  const distinct = [];
  for (const w of ordered) if (!distinct.some(p => Math.abs(p.x-w.x) < 0.5)) distinct.push(w);
  expect(distinct.length, 'two distinct overlapping front centers').toBeGreaterThanOrEqual(2);
  return distinct.slice(0,2).map(w => w.id);
}

function verifyWallPair(frame, ids, near) {
  const rows = ids.map(id => frame.wall.walls.find(w => w.id === id));
  expect(rows.every(Boolean)).toBe(true);
  for (const w of rows) {
    expect(w.materials.every(m => m.depthTest === true)).toBe(true);
    if (near) {
      expect(w.fade).toBeLessThan(0.2);
      expect(w.materials.every(m => m.depthWrite === false)).toBe(true);
    } else {
      expect(w.fade).toBeGreaterThan(0.95);
    }
  }
  const back = frame.wall.walls.filter(w => w.role === 'back-wall');
  expect(back.length).toBeGreaterThan(0);
  expect(back.every(w => w.fade > 0.99 && w.materials.every(m => m.depthTest === true))).toBe(true);
}

async function settleWallPair(page, room, key, ids, near) {
  await expect.poll(async () => {
    const frame = await wallFrame(page, room);
    if (frame.wall.key !== key) return false;
    return ids.every(id => {
      const row = frame.wall.walls.find(w => w.id === id);
      return row && (near ? row.fade < 0.2 : row.fade > 0.95);
    });
  }, { timeout: 3_000, intervals: [100, 200, 300] }).toBe(true);
}

async function focusedChapterJourney(page, testInfo, room) {
  await expect.poll(() => page.evaluate(expected => {
    const sample = window.__dungeonVeilWallEvidence?.();
    const run = window.__dungeonVeilRuntimeEvidence?.snapshot();
    return sample?.floor === expected && run?.floor === expected && run?.status === 'playing';
  }, room), { timeout: 3_000, intervals: [100, 200, 300] }).toBe(true);
  const baseline = await wallFrame(page, room);
  const { key } = baseline.wall;
  expect(baseline.run.maxHp).toBe(9999 + 44); // boosted QA base plus seeded lv3 ranger-cloak; not balance acceptance
  expect(baseline.run.livingEnemies).toBeGreaterThan(0);
  const receipt = { room, scope: 'forced QA room entry; boosted stats; trusted keyboard movement; no natural clear or portal claim', baseline };
  const bossId = room === 10 ? baseline.run.livingEnemyPositions[0]?.id : null;
  const matchesWarning = id => room === 10
    ? id.startsWith('telegraph-room10-range-') && !!bossId && id.endsWith('-' + bossId)
    : id.startsWith('telegraph-') || id.startsWith('mage-cast-');
  if (room === 10) {
    await expect(page.getByTestId('run-enemy-status')).toHaveText('BOSSRAUM');
    const ids = frontPair(baseline.wall);
    await settleWallPair(page, room, key, ids, true);
    receipt.near = await captureWallFrame(page, testInfo, room, 'near', key);
    verifyWallPair(receipt.near.before, ids, true);
    verifyWallPair(receipt.near.after, ids, true);
    const x = receipt.near.before.wall.playerX;
    const z = receipt.near.before.wall.playerZ;
    const reachedAway = frame => frame.wall.playerX-x > 4.5 && frame.wall.playerX-x <= 6.3;
    const away = await moveWallAway(page, room, key, x, z);
    expect(away.wall.playerX-x).toBeGreaterThan(4.5);
    expect(Math.abs(away.wall.playerZ-z)).toBeLessThan(0.75);
    await settleWallPair(page, room, key, ids, false);
    receipt.away = await captureWallFrame(page, testInfo, room, 'away', key);
    expect(reachedAway(receipt.away.before)).toBe(true);
    expect(reachedAway(receipt.away.after)).toBe(true);
    verifyWallPair(receipt.away.before, ids, false);
    verifyWallPair(receipt.away.after, ids, false);
    await moveWallPlayer(page, room, key, x, 'playerX', receipt.away.after);
    await settleWallPair(page, room, key, ids, true);
    receipt.returned = await captureWallFrame(page, testInfo, room, 'return', key);
    verifyWallPair(receipt.returned.before, ids, true);
    verifyWallPair(receipt.returned.after, ids, true);
    // The Room10 boss range is 72 game units. At low FPS the boss may
    // still be too far from the original approach, and at higher FPS it
    // may already be behind the player. Follow the actual live boss center
    // within the proven clear central corridor with bounded trusted inputs.
    expect(baseline.run.livingEnemies).toBe(1);
    expect(bossId).toBeTruthy();
    const currentBoss = frame => {
      expect(frame.run.livingEnemies).toBe(1);
      const boss = frame.run.livingEnemyPositions.find(enemy => enemy.id === bossId);
      expect(boss, 'same living Room10 boss').toBeTruthy();
      return boss;
    };
    const inBossRange = frame => {
      const boss = currentBoss(frame);
      // Live player size32 and boss size74 (top-left coordinates -> centers).
      return Math.hypot(
        frame.run.playerX + 16 - (boss.x + 37),
        frame.run.playerY + 16 - (boss.y + 37),
      ) <= 72;
    };
    const hasCurrentBossWarning = frame => {
      currentBoss(frame);
      return frame.run.effects.some(id => matchesWarning(id));
    };
    receipt.approachInitial = await moveWallPlayer(page, room, key, 7.5, 'playerZ', receipt.returned.after);
    receipt.approach = inBossRange(receipt.approachInitial) || hasCurrentBossWarning(receipt.approachInitial)
      ? receipt.approachInitial
      : await approachLiveRoom10Boss(page, room, key, receipt.approachInitial, currentBoss,
        frame => inBossRange(frame) || hasCurrentBossWarning(frame));
    expect(inBossRange(receipt.approach) || hasCurrentBossWarning(receipt.approach)).toBe(true);

  } else {
    // Room11's central chest and shrine are not a path; remain near the lower lane.
    const room11Across = await moveWallPlayer(page, room, key, baseline.wall.playerX + 2.5, 'playerX', baseline);
    await moveWallPlayer(page, room, key, 8.5, 'playerZ', room11Across);
  }
  const combat = room === 10 ? receipt.approach : await wallFrame(page, room);

  // Wait once for a current submitted render containing the actual warning.
  // Never poll state and then separately capture an already expired warning.
  const renderedWarning = await page.evaluate(({ floor, key }) =>
    window.__dungeonVeilCaptureChapterWarningFrame?.({ floor, key, timeoutMs: 8_000 }),
    { floor: room, key });
  expect(renderedWarning, 'actual warning render captured within 8s').toBeTruthy();
  const { pngDataUrl, ...warningProof } = renderedWarning;
  expect(warningProof.floor).toBe(room);
  expect(warningProof.key).toBe(key);
  expect(warningProof.run.floor).toBe(room);
  expect(warningProof.run.status).toBe('playing');
  expect(warningProof.run.livingEnemies).toBeGreaterThan(0);
  expect(warningProof.run.livingEnemyIds.length).toBe(warningProof.run.livingEnemies);
  expect(warningProof.actorIds.length).toBeGreaterThan(0);
  const runtimeActorIds = combat.run.livingEnemyPositions.map(enemy => enemy.id);
  expect(warningProof.actorIds.every(id => warningProof.run.livingEnemyIds.includes(id)
    && runtimeActorIds.includes(id))).toBe(true);
  if (room === 10) expect(warningProof.actorIds).toContain(bossId);
  expect(warningProof.effectIds.length).toBeGreaterThan(0);
  expect(warningProof.effectIds.every(id => {
    const owners = warningProof.run.livingEnemyIds.filter(actorId => id.endsWith('-' + actorId));
    return matchesWarning(id) && warningProof.run.effects.includes(id)
      && owners.length === 1 && warningProof.actorIds.includes(owners[0]);
  })).toBe(true);
  expect(Number.isInteger(warningProof.frame) && warningProof.frame > 0).toBe(true);
  expect(Number.isFinite(warningProof.renderedAt) && warningProof.renderedAt > 0).toBe(true);
  expect(warningProof.width).toBe(baseline.canvas.width);
  expect(warningProof.height).toBe(baseline.canvas.height);
  expect(pngDataUrl).toMatch(/^data:image\/png;base64,/);
  const warningPng = Buffer.from(pngDataUrl.slice('data:image/png;base64,'.length), 'base64');
  expect(warningPng.length).toBeGreaterThan(24);
  expect(warningPng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(warningPng.readUInt32BE(16)).toBe(warningProof.width);
  expect(warningPng.readUInt32BE(20)).toBe(warningProof.height);
  await testInfo.attach(`room-${room}-wall-warning.png`, { body: warningPng, contentType: 'image/png' });
  // Supplemental full-page context is not represented as the same warning frame.
  const context = await captureWallFrame(page, testInfo, room, 'warning-context', key);
  receipt.warning = { render: warningProof, sha256: createHash('sha256').update(warningPng).digest('hex'), context };
  await expect.poll(async () => {
    const frame = await wallFrame(page, room);
    return frame.wall.key === key && frame.run.playerLastAttackTime > combat.run.playerLastAttackTime
      && frame.run.damageNumbers.some(id => id.startsWith('dmg-'));
  }, { timeout: 6_000, intervals: [100, 200, 300] }).toBe(true);
  receipt.combat = await captureWallFrame(page, testInfo, room, 'combat', key);
  await expect.poll(async () => {
    const frame = await wallFrame(page, room);
    // getBoundingClientRect includes the deliberate 105/195ms combat-impact
    // transform. Keep the exact canvas invariant, but bind it to the same
    // quiescent frame that satisfies the current room/performance conditions.
    if (frame.impactActive || frame.wall.key !== key || frame.perf?.floor !== room
      || !(frame.perf.at > (baseline.perf?.at || 0)) || !isDeepStrictEqual(frame.canvas, baseline.canvas)) return false;
    receipt.final = frame;
    return true;
  }, { timeout: 3_000, intervals: [100, 200, 300] }).toBe(true);
  expect(receipt.final.impactActive).toBe(false);
  expect(receipt.final.canvas).toEqual(baseline.canvas);
  expect(receipt.final.perf?.floor).toBe(room);
  await testInfo.attach(`room-${room}-wall-receipt.json`, { body: Buffer.from(JSON.stringify(receipt)), contentType: 'application/json' });
}

async function chapterEvidence(page, testInfo, rooms) {
  test.setTimeout(480_000);
  const issues = [];
  page.on('pageerror', error => issues.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/favicon|supabase.*(?:401|403)|WebGL context was lost/i.test(text)) return;
    issues.push(`console: ${text}`);
  });

  const bootStarted = performance.now();
  await startSolo(page);
  await mkdir(OUTPUT, { recursive: true });
  console.log('[chapter-timing] ' + JSON.stringify({
    project: testInfo.project.name, phase: 'boot', elapsedMs: Math.round(performance.now() - bootStarted),
  }));
  const captureRooms = focusedWallJourney && rooms.includes(10) ? rooms.flatMap(room => room === 10 ? [9, 10] : [room]) : rooms;
  for (const room of captureRooms) {
    const roomStarted = performance.now();
    let last = roomStarted;
    const phases = {};
    let completed = false;
    const markPhase = (name) => {
      const now = performance.now();
      phases[name] = Math.round(now - last);
      last = now;
    };
    console.log('[chapter-timing] ' + JSON.stringify({ project: testInfo.project.name, room, state: 'start' }));
    try {
      await loadRoom(page, room, markPhase);
      if (room === 9) {
        const control = await wallFrame(page, room);
        expect(control.run.livingEnemies).toBeGreaterThan(0);
        const receipt = await captureWallFrame(page, testInfo, room, 'early-control', control.wall.key);
        await testInfo.attach('room-9-early-control.json', { body: Buffer.from(JSON.stringify(receipt)), contentType: 'application/json' });
      } else {
        await page.screenshot({
          path: `${OUTPUT}/chapter-evidence-room-${String(room).padStart(2, '0')}-${testInfo.project.name}.png`,
          fullPage: false,
        });
      }
      markPhase('screenshot');
      if (room === 11) {
        await captureRoom11StallSequence(page, testInfo.project.name, markPhase);
        if (focusedWallJourney) await respawnActiveRoom(page, room, phase => markPhase('focusedRoom11-' + phase));
      }
      if (focusedWallJourney && (room === 10 || room === 11)) {
        await focusedChapterJourney(page, testInfo, room);
        markPhase('focusedWallJourney');
      }
      completed = true;
    } finally {
      const now = performance.now();
      console.log('[chapter-timing] ' + JSON.stringify({
        project: testInfo.project.name, room, state: completed ? 'complete' : 'incomplete',
        elapsedMs: Math.round(now - roomStarted), phases, unmarkedMs: Math.round(now - last),
      }));
    }
  }

  expect(issues, issues.join('\n')).toEqual([]);
}

test('compact chapter and boss evidence stays readable on the supported portrait device', async ({ page }, testInfo) => {
  await chapterEvidence(page, testInfo, EVIDENCE_ROOMS);
});
test('compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 1–59)', async ({ page }, testInfo) => {
  await chapterEvidence(page, testInfo, EVIDENCE_ROOMS.slice(0, 12));
});
test('compact chapter and boss evidence stays readable on the supported portrait device (tablet rooms 60–100)', async ({ page }, testInfo) => {
  await chapterEvidence(page, testInfo, EVIDENCE_ROOMS.slice(12));
});
