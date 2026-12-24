import { mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { waitForPaintedCanvas } from './visual-render-readiness.mjs';

const APP_URL = process.env.DUNGEON_VEIL_URL || 'https://ys2mm422yb-max.github.io/DungeonVeil/';
const OUTPUT = 'test-results/complete-runtime-evidence';

function worldBossQaUrl() {
  const url = new URL(APP_URL);
  url.searchParams.set('qa', 'worldboss');
  return url.toString();
}

function runtimeDuoQaUrl() {
  const url = new URL(APP_URL);
  url.searchParams.set('qa', 'runtime-duo');
  return url.toString();
}

function numericAttribute(locator, name) {
  return locator.getAttribute(name).then(value => Number(value || 0));
}

async function movementProbeSnapshot(page) {
  return page.evaluate(() => window.__dungeonVeilWorldBossMovementProbe?.snapshot());
}

async function resetMovementProbe(page, diagnostics) {
  await expect(diagnostics).toHaveAttribute('data-movement-probe', 'available');
  await expect.poll(() => page.evaluate(() => Boolean(window.__dungeonVeilWorldBossMovementProbe)), { timeout: 20_000 }).toBe(true);
  return page.evaluate(() => window.__dungeonVeilWorldBossMovementProbe.reset());
}

async function driveMovementProbeUntil(page, start, x, y, axis, sign, targetDistance) {
  await page.evaluate(({ x, y }) => window.__dungeonVeilWorldBossMovementProbe.setInput(x, y), { x, y });
  try {
    await expect.poll(async () => {
      const current = await movementProbeSnapshot(page);
      const primary = axis === 'x' ? current.x - start.x : current.y - start.y;
      return primary * sign;
    }, { timeout: 12_000, intervals: [100, 200, 400] }).toBeGreaterThan(targetDistance);
  } finally {
    await page.evaluate(() => window.__dungeonVeilWorldBossMovementProbe.stop());
  }
  return movementProbeSnapshot(page);
}

async function openWorldBossArena(page) {
  await page.goto(worldBossQaUrl(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('worldboss-dragon-loading')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId('worldboss-dragon-load-error')).toHaveCount(0);
  const joystick = page.getByTestId('run-joystick');
  const diagnostics = page.getByTestId('worldboss-runtime-diagnostics');
  const guard = page.getByTestId('worldboss-visible-arena-guard');
  await expect(joystick).toBeVisible();
  await expect(diagnostics).toHaveAttribute('data-contract', 'movement-dash-open-arena-v3');
  await expect(diagnostics).toHaveAttribute('data-arena-boundary-contract', 'visible-walkable-interior-v3');
  await expect(diagnostics).toHaveAttribute('data-movement-probe', 'available');
  await expect(guard).toHaveAttribute('data-boundary-contract', 'visible-walkable-interior-v3');
  await expect(guard).toHaveAttribute('data-half-width-tiles', '6.25');
  await expect(guard).toHaveAttribute('data-half-height-tiles', '11.25');
  await waitForPaintedCanvas(page);
  return { joystick, diagnostics };
}

test('world boss loads the original FBX and accepts movement plus dash', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  if (testInfo.project.name.includes('ipad')) await page.setViewportSize({ width: 820, height: 1180 });

  const runtimeErrors = [];
  const responses = [];
  page.on('pageerror', error => runtimeErrors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') runtimeErrors.push(`console: ${message.text()}`);
  });
  page.on('response', response => {
    const url = response.url();
    if (/Dragon\.fbx|FBXLoader\.js|fflate\.module\.js|NURBSCurve\.js|NURBSUtils\.js/.test(url)) {
      responses.push({ url, status: response.status(), contentType: response.headers()['content-type'] || '' });
    }
  });

  const orientationTraffic = await guardWorldBossQaTraffic(page); await page.goto(worldBossQaUrl(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('worldboss-visual-qa')).toBeVisible();
  await expect(page.getByTestId('worldboss-combat-band')).toBeVisible();
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('worldboss-dragon-load-error')).toHaveCount(0);
  await expect(page.getByTestId('worldboss-dragon-loading')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId('run-joystick')).toBeVisible();
  await expect(page.getByTestId('run-dash-button')).toBeVisible();

  const diagnostics = page.getByTestId('worldboss-runtime-diagnostics');
  await expect(diagnostics).toHaveAttribute('data-contract', 'movement-dash-open-arena-v3');
  await expect(diagnostics).toHaveAttribute('data-engine-status', 'playing', { timeout: 20_000 });
  await expect(diagnostics).toHaveAttribute('data-dragon-load-state', 'ready', { timeout: 20_000 });
  await expect(diagnostics).toHaveAttribute('data-boss-visual', 'original-black-fbx-dragon');
  await expect(diagnostics).toHaveAttribute('data-arena-boundary-contract', 'visible-walkable-interior-v3');
  const arenaGuard = page.getByTestId('worldboss-visible-arena-guard');
  await expect(arenaGuard).toHaveAttribute('data-boundary-contract', 'visible-walkable-interior-v3');
  await expect(arenaGuard).toHaveAttribute('data-half-width-tiles', '6.25');
  await expect(arenaGuard).toHaveAttribute('data-half-height-tiles', '11.25');
  await waitForPaintedCanvas(page, canvas, 60_000);

  const width = await numericAttribute(diagnostics, 'data-boss-width');
  const height = await numericAttribute(diagnostics, 'data-boss-height');
  const depth = await numericAttribute(diagnostics, 'data-boss-depth');
  const groundY = await numericAttribute(diagnostics, 'data-boss-ground-y');
  const topY = await numericAttribute(diagnostics, 'data-boss-top-y');
  expect(width).toBeGreaterThan(0.2);
  expect(height).toBeGreaterThan(0.2);
  expect(depth).toBeGreaterThan(0.2);
  expect(Math.max(width, height, depth)).toBeGreaterThan(3.15);
  expect(Math.max(width, height, depth)).toBeLessThan(3.35);
  expect(groundY).toBeGreaterThanOrEqual(-0.03);
  expect(groundY).toBeLessThanOrEqual(0.09);
  expect(topY).toBeGreaterThan(0.5);
  expect(await numericAttribute(diagnostics, 'data-map-width')).toBeGreaterThanOrEqual(20);
  expect(await numericAttribute(diagnostics, 'data-map-height')).toBeGreaterThanOrEqual(28);

  for (const required of ['Dragon.fbx', 'FBXLoader.js', 'fflate.module.js', 'NURBSCurve.js', 'NURBSUtils.js']) {
    const response = responses.find(item => item.url.includes(required));
    expect(response, `${required} was not requested by the live world-boss scene`).toBeTruthy();
    expect(response.status, `${required} returned ${response.status}`).toBeLessThan(400);
    expect(response.url, `${required} escaped the same-origin GitHub Pages runtime`).not.toMatch(/^https:\/\/cdn\.jsdelivr\.net/i);
  }
  const dragonResponse = responses.find(item => item.url.includes('Dragon.fbx'));
  expect(dragonResponse.contentType.toLowerCase()).not.toContain('text/html');

  const orientationProof = await test.step('active WorldBoss orientation freezes and resumes the same fight', () => beginWorldBossOrientation(page, testInfo, orientationTraffic)); const dashButton = page.getByTestId('run-dash-button');
  const dodgeBefore = await numericAttribute(diagnostics, 'data-player-last-dodge');
  await dashButton.click({ force: true });
  await expect.poll(() => numericAttribute(diagnostics, 'data-player-last-dodge'), {
    timeout: 10_000,
    intervals: [100, 200, 400],
  }).toBeGreaterThan(dodgeBefore);

  const startX = await numericAttribute(diagnostics, 'data-player-x');
  const startY = await numericAttribute(diagnostics, 'data-player-y');
  const joystick = page.getByTestId('run-joystick');
  const box = await joystick.boundingBox();
  expect(box).toBeTruthy();

  await page.evaluate(({ centerX, centerY, targetX, targetY }) => {
    const control = document.querySelector('[data-testid="run-joystick"]');
    control.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true,
      clientX: centerX, clientY: centerY,
    }));
    window.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true,
      clientX: targetX, clientY: targetY,
    }));
  }, {
    centerX: box.x + box.width / 2,
    centerY: box.y + box.height / 2,
    targetX: box.x + box.width * 0.82,
    targetY: box.y + box.height * 0.38,
  });

  await expect.poll(async () => {
    const x = await numericAttribute(diagnostics, 'data-player-x');
    const y = await numericAttribute(diagnostics, 'data-player-y');
    return Math.hypot(x - startX, y - startY);
  }, { timeout: 10_000, intervals: [100, 200, 400] }).toBeGreaterThan(4);

  await page.evaluate(() => {
    window.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, pointerId: 41, pointerType: 'touch', isPrimary: true,
    }));
  });
  await expect.poll(() => numericAttribute(diagnostics, 'data-joy-x')).toBe(0);
  await expect.poll(() => numericAttribute(diagnostics, 'data-joy-y')).toBe(0);

  // The orientation receipt uses the same real active-arena screenshot as
  // focused acceptance, without a second capture. The historical final paint
  // check and attachment below stay unchanged for every run.
  {
    async function activeSnapshot() {
      const probe = await movementProbeSnapshot(page);
      expect(probe?.status).toBe('playing');
      expect(probe?.hp).toBeGreaterThan(0);
      await expect(page.getByTestId('run-joystick')).toBeVisible();
      await expect(page.getByTestId('run-dash-button')).toBeVisible();
      await expect(page.getByText(/^(ERGEBNIS|RESULT|SCHADEN WIRD ÜBERTRAGEN|SUBMITTING DAMAGE)$/)).toHaveCount(0);
      await expect(page.getByTestId('worldboss-dragon-load-error')).toHaveCount(0);
      return probe;
    }
    const orientationAfter = await orientationProof.afterActions(startX, startY); const before = await activeSnapshot();
    const activeImage = await page.screenshot({ fullPage: false });
    const after = await activeSnapshot();
    await orientationProof.finish(orientationAfter, activeImage); if (process.env.DUNGEON_VEIL_FOCUSED_EVIDENCE === '1') { await testInfo.attach('worldboss-block1-active.png', { body: activeImage, contentType: 'image/png' });
    await testInfo.attach('worldboss-block1-active.json', {
      body: Buffer.from(JSON.stringify({version:1, before, after, sha256:createHash('sha256').update(activeImage).digest('hex')})),
      contentType: 'application/json',
    }); }
  }

  await expect(page.getByTestId('worldboss-dragon-load-error')).toHaveCount(0);
  await waitForPaintedCanvas(page, canvas, 60_000);
  await testInfo.attach('worldboss-block1-ready.png', {
    body: await page.screenshot({ fullPage: false }),
    contentType: 'image/png',
  });
  expect(orientationTraffic.unexpected).toEqual([]); expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
});

test('world boss movement probe crosses the former invisible phone clamp', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const runtimeErrors = [];
  page.on('pageerror', error => runtimeErrors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') runtimeErrors.push(`console: ${message.text()}`);
  });

  const { diagnostics } = await openWorldBossArena(page);
  const start = await resetMovementProbe(page, diagnostics);
  const right = await driveMovementProbeUntil(page, start, 1, 0, 'x', 1, 205);
  expect(right.x - start.x).toBeGreaterThan(205);
  expect(Math.abs(right.y - start.y)).toBeLessThan(5);
  expect(right.hp).toBeGreaterThan(0);
  expect(right.status).toBe('playing');

  await mkdir(OUTPUT, { recursive: true });
  await page.screenshot({ path: `${OUTPUT}/worldboss-open-arena-${testInfo.project.name}.png`, fullPage: false });
  expect(runtimeErrors, runtimeErrors.join('\n')).toEqual([]);
});

test('world boss movement probe keeps every cardinal route direct', async ({ page }) => {
  test.setTimeout(180_000);
  const { diagnostics } = await openWorldBossArena(page);
  const directions = [
    { x: -1, y: 0, axis: 'x', sign: -1 },
    { x: 1, y: 0, axis: 'x', sign: 1 },
    { x: 0, y: -1, axis: 'y', sign: -1 },
    { x: 0, y: 1, axis: 'y', sign: 1 },
  ];

  for (const direction of directions) {
    const before = await resetMovementProbe(page, diagnostics);
    const after = await driveMovementProbeUntil(page, before, direction.x, direction.y, direction.axis, direction.sign, 35);
    const primary = direction.axis === 'x' ? after.x - before.x : after.y - before.y;
    const cross = direction.axis === 'x' ? after.y - before.y : after.x - before.x;
    expect(primary * direction.sign).toBeGreaterThan(35);
    expect(Math.abs(cross)).toBeLessThan(5);
    expect(after.hp).toBeGreaterThan(0);
    expect(after.status).toBe('playing');
  }
});

test('mobile landscape blocks gameplay and the same portrait fight resumes', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
  });

  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto(runtimeDuoQaUrl(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('runtime-duo-evidence-qa')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('run-hud')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => Boolean(window.__dungeonVeilRuntimeEvidence)), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState), { timeout: 60_000 }).toBe('ready');
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation)).toBe('portrait');
  await waitForPaintedCanvas(page);

  const before = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
  await page.setViewportSize({ width: 900, height: 600 });
  const blocker = page.getByTestId('portrait-orientation-blocker');
  await expect(blocker).toBeVisible();
  await expect(blocker).toContainText(/GERÄT BITTE DREHEN|ROTATE YOUR DEVICE/i);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation)).toBe('blocked');
  expect(await page.evaluate(() => document.getElementById('root')?.inert)).toBe(true);

  await page.waitForTimeout(1_500);
  const blocked = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
  expect(blocked.floor).toBe(before.floor);
  expect(blocked.hp).toBe(before.hp);
  expect(blocked.effects).toEqual(before.effects);
  expect(blocked.damageNumbers).toEqual(before.damageNumbers);
  expect(blocked.orientation).toBe('blocked');

  await mkdir(OUTPUT, { recursive: true });
  await page.screenshot({ path: `${OUTPUT}/portrait-only-landscape-blocked-${testInfo.project.name}.png`, fullPage: false });

  await page.setViewportSize({ width: 600, height: 900 });
  await expect(blocker).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation)).toBe('portrait');
  expect(await page.evaluate(() => document.getElementById('root')?.inert)).toBe(false);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState), { timeout: 60_000 }).toBe('ready');
  await waitForPaintedCanvas(page);
  const resumed = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
  expect(resumed.floor).toBe(before.floor);
  expect(resumed.hp).toBe(before.hp);
  expect(resumed.orientation).toBe('portrait');
});


// The historical landscape test above uses runtime-duo intentionally for Duo
// coverage. This subjourney uses only the already-mounted genuine WorldBoss
// VisualQa battle from the original FBX/load/movement/dash test. Its synthetic
// event has no account/reservation authority. Keep all four original test IDs.
async function guardWorldBossQaTraffic(page) {
  const origin = new URL(worldBossQaUrl()).origin;
  const unexpected = [];
  const allowlistedPublicFontRequests = [];
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const readOnly = request.method() === 'GET' || request.method() === 'HEAD';
    if (readOnly && (url.origin === origin || url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === origin))) return route.continue();
    // Preserve the original portrait/FBX evidence typography. These public GETs
    // are not backend calls; do not mock or replace the original font assets.
    if (readOnly && url.protocol === 'https:' && ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) {
      allowlistedPublicFontRequests.push(url.hostname);
      return route.continue();
    }
    unexpected.push({ method: request.method(), origin: url.origin, path: url.pathname });
    return route.abort();
  });
  return { unexpected, allowlistedPublicFontRequests };
}

async function beginWorldBossOrientation(page, testInfo, traffic) {
  const root = page.getByTestId('worldboss-battle-root');
  const blocker = page.getByTestId('portrait-orientation-blocker');
  const size = page.viewportSize();
  expect(size && size.height > size.width).toBe(true);
  await expect(page.getByTestId('worldboss-visual-qa')).toBeVisible();
  await expect(root).toBeVisible();
  // Read-only probe.snapshot(): never reset, setInput, or make the boss passive.
  const mount = await root.elementHandle();
  expect(mount).not.toBeNull();
  await page.evaluate(node => {
    const point = element => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const events = [];
    const record = event => {
      events.push({ type: event.type, trusted: event.isTrusted, pointerType: event.pointerType, target: event.target?.closest?.('[data-testid]')?.dataset.testid ?? null });
    };
    window.addEventListener('pointerdown', record, true);
    window.addEventListener('pointerup', record, true);
    const snapshot = () => {
      const battle = document.querySelector('[data-testid="worldboss-battle-root"]');
      const hud = document.querySelector('[data-testid="worldboss-compact-status"]');
      const diag = document.querySelector('[data-testid="worldboss-runtime-diagnostics"]');
      const block = document.querySelector('[data-testid="portrait-orientation-blocker"]');
      const stick = document.querySelector('[data-testid="run-joystick"]');
      const dodge = document.querySelector('[data-testid="run-dash-button"]');
      const timer = [...(hud?.querySelectorAll('*') ?? [])].map(element => element.textContent.trim()).find(text => /^\d+s$/.test(text));
      const hit = pt => !!pt && !!block?.contains(document.elementFromPoint(pt.x, pt.y));
      const stickPoint = point(stick), dashPoint = point(dodge);
      const result = [...(battle?.querySelectorAll('div') ?? [])].some(element => /^(ERGEBNIS|RESULT|SCHADEN WIRD ÜBERTRAGEN|SUBMITTING DAMAGE)$/.test(element.textContent.trim()));
      return {
        at: performance.now(), sameMount: battle === node, orientation: document.documentElement.dataset.dungeonVeilOrientation,
        inert: document.getElementById('root')?.inert === true,
        roomBuildState: document.documentElement.dataset.dungeonVeilRoomBuildState ?? null,
        roomBuildFloor: document.documentElement.dataset.dungeonVeilRoomBuildFloor ?? null,
        blockerVisible: !!block && getComputedStyle(block).display !== 'none' && block.getBoundingClientRect().width > 0,
        seconds: timer ? Number(timer.slice(0, -1)) : null,
        probe: window.__dungeonVeilWorldBossMovementProbe?.snapshot(),
        bossHp: diag?.dataset.bossHp ?? null, lastDodge: diag?.dataset.playerLastDodge ?? null,
        joyX: diag?.dataset.joyX ?? null, joyY: diag?.dataset.joyY ?? null,
        stickPoint, dashPoint, blockedStick: hit(stickPoint), blockedDash: hit(dashPoint),
        ready: diag?.dataset.dragonLoadState === 'ready', controls: !!stick && !!dodge,
        loading: !!document.querySelector('[data-testid="worldboss-dragon-loading"]'),
        loadError: !!document.querySelector('[data-testid="worldboss-dragon-load-error"]'), result,
        events: events.slice(-24),
      };
    };
    const ready = () => { window.__worldBossOrientationBoundary = snapshot(); };
    window.addEventListener('dungeon-veil-orientation-ready', ready);
    window.__worldBossOrientationSnapshot = snapshot;
    window.__worldBossOrientationCleanup = () => {
      window.removeEventListener('pointerdown', record, true);
      window.removeEventListener('pointerup', record, true);
      window.removeEventListener('dungeon-veil-orientation-ready', ready);
      delete window.__worldBossOrientationSnapshot;
      delete window.__worldBossOrientationBoundary;
      delete window.__worldBossOrientationCleanup;
    };
  }, mount);
  const snapshot = () => page.evaluate(() => window.__worldBossOrientationSnapshot());
  const twoFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const active = state => {
    // This fresh WorldBoss route never owns a dungeon room. The global
    // blocker must not create a Room 0 preparing marker at any sample.
    expect(state.roomBuildState ?? '').toBe('');
    expect(state.roomBuildFloor ?? '').toBe('');
    expect(state.sameMount).toBe(true);
    expect(state.probe?.status).toBe('playing');
    expect(state.probe?.hp).toBeGreaterThan(0);
    expect(Number.isFinite(state.probe?.x) && Number.isFinite(state.probe?.y)).toBe(true);
    expect(state.lastDodge).not.toBeNull();
    expect(Number(state.bossHp)).toBeGreaterThan(0);
    expect(state.seconds).toBeGreaterThan(0);
    expect(state.seconds).toBeLessThan(150);
    expect(state.ready && state.controls && !state.loading && !state.loadError && !state.result).toBe(true);
  };
  const neutral = state => {
    expect(state.joyX).not.toBeNull(); expect(state.joyY).not.toBeNull();
    expect(Number(state.joyX)).toBe(0); expect(Number(state.joyY)).toBe(0);
  };
  const frozen = (baseline, state) => {
    active(state);
    expect(state.orientation).toBe('blocked');
    expect(state.inert && state.blockerVisible && state.blockedStick && state.blockedDash).toBe(true);
    expect(state.seconds).toBe(baseline.seconds);
    expect(state.probe.hp).toBe(baseline.probe.hp);
    expect(state.bossHp).toBe(baseline.bossHp);
    expect(Math.abs(state.probe.x - baseline.probe.x)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(state.probe.y - baseline.probe.y)).toBeLessThanOrEqual(0.001);
    expect(state.lastDodge).toBe(baseline.lastDodge);
    neutral(state);
  };
  const sha256 = image => createHash('sha256').update(image).digest('hex');
  try {
    // The original case proved ready FBX geometry; rotate while health remains
    // available. The original dash/movement actions below will prove resumption.
    await expect.poll(async () => (await snapshot()).seconds ?? 150, { timeout: 3_000 }).toBeLessThan(150);
    const before = await snapshot(); active(before); neutral(before);
    expect(before.orientation).toBe('portrait'); expect(before.inert || before.blockerVisible).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem('dungeon-veil-supabase-session-v1'))).toBeNull();
    expect(page.context().serviceWorkers()).toHaveLength(0);
    await page.setViewportSize({ width: size.height, height: size.width });
    await expect(blocker).toBeVisible({ timeout: 5_000 });
    await expect(blocker).toContainText(/GERÄT BITTE DREHEN|ROTATE YOUR DEVICE/i);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation), { timeout: 5_000 }).toBe('blocked');
    // Diagnostics publish every 50ms. Wait one bounded real publication
    // interval after the gate so a last legitimate portrait hit cannot make
    // the blocked baseline stale (two RAFs alone can be <50ms).
    const blockedAt = await page.evaluate(() => performance.now());
    await page.waitForFunction(at => performance.now() - at >= 70, blockedAt, { polling: 'raf', timeout: 1_500 });
    await twoFrames();
    const blocked = await snapshot(); frozen(blocked, blocked);
    expect(blocked.stickPoint && blocked.dashPoint).toBeTruthy();
    await page.touchscreen.tap(blocked.stickPoint.x, blocked.stickPoint.y);
    await page.touchscreen.tap(blocked.dashPoint.x, blocked.dashPoint.y);
    await page.waitForTimeout(2_200); // >=2 HUD seconds: avoid a false pass from rounding.
    await twoFrames();
    const held = await snapshot();
    expect(held.at - blocked.at).toBeGreaterThanOrEqual(2_200);
    frozen(blocked, held);
    const blockedTouches = held.events.slice(blocked.events.length).filter(event => event.type === 'pointerdown' && event.trusted && event.pointerType === 'touch' && event.target === 'portrait-orientation-blocker');
    expect(blockedTouches).toHaveLength(2);
    const blockedImage = await page.screenshot({ fullPage: false, timeout: 10_000 });
    const blockedAfterImage = await snapshot(); frozen(blocked, blockedAfterImage);
    await testInfo.attach('worldboss-orientation-blocked.png', { body: blockedImage, contentType: 'image/png' });

    await page.setViewportSize(size);
    await expect(blocker).toBeHidden({ timeout: 5_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation), { timeout: 5_000 }).toBe('portrait');
    const boundary = await page.evaluate(() => window.__worldBossOrientationBoundary);
    expect(boundary).toBeTruthy(); active(boundary); neutral(boundary);
    expect(boundary.orientation).toBe('portrait'); expect(boundary.inert || boundary.blockerVisible).toBe(false);
    expect(boundary.seconds).toBe(blocked.seconds);
    expect(boundary.probe.hp).toBe(blocked.probe.hp);
    expect(boundary.bossHp).toBe(blocked.bossHp);
    await twoFrames();
    const resumed = await snapshot(); active(resumed); neutral(resumed);
    // Legitimate time may elapse during compositor/viewport recovery. Account
    // only for that measured post-ready wall time (+250ms HUD paint cadence).
    expect(resumed.seconds).toBeLessThanOrEqual(boundary.seconds);
    expect(boundary.seconds - resumed.seconds).toBeLessThanOrEqual(Math.ceil((resumed.at - boundary.at + 250) / 1000));

    return {
      async afterActions(startX, startY) {
        await expect.poll(async () => (await snapshot()).seconds, { timeout: 3_000 }).toBeLessThan(boundary.seconds);
        const after = await snapshot(); active(after); neutral(after);
        expect(after.orientation).toBe('portrait'); expect(after.inert || after.blockerVisible).toBe(false);
        expect(Number(after.lastDodge)).toBeGreaterThan(Number(resumed.lastDodge));
        expect(Math.hypot(after.probe.x - startX, after.probe.y - startY)).toBeGreaterThan(4);
        return after;
      },
      async finish(after, resumedImage) {
        const afterImage = await snapshot(); active(afterImage);
        expect(traffic.unexpected).toEqual([]);
        // Reuse the one existing active-arena capture, not a second screenshot.
        const resumedAttachment = process.env.DUNGEON_VEIL_FOCUSED_EVIDENCE === '1' ? 'worldboss-block1-active.png' : 'worldboss-orientation-resumed.png';
        if (resumedAttachment === 'worldboss-orientation-resumed.png') await testInfo.attach(resumedAttachment, { body: resumedImage, contentType: 'image/png' });
        await testInfo.attach('worldboss-orientation.json', {
          body: Buffer.from(JSON.stringify({ version: 1, scope: 'WorldBossVisualQa synthetic event; no reservation, server or native device proof', viewport: size, before, blocked, held, blockedAfterImage, boundary, resumed, after, afterImage,
            input: 'original forced trusted mouse dash and synthetic joystick PointerEvents; blocked trusted touch taps hit the real blocker', resumedAttachment,
            sha256: { blocked: sha256(blockedImage), resumed: sha256(resumedImage) }, traffic })),
          contentType: 'application/json',
        });
        await page.evaluate(() => window.__worldBossOrientationCleanup?.());
        await mount.dispose();
      },
    };
  } catch (error) {
    await page.evaluate(() => window.__worldBossOrientationCleanup?.());
    await mount.dispose();
    throw error;
  }
}
