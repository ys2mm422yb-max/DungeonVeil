import { mkdir } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { waitForPaintedCanvas } from './visual-render-readiness.mjs';

const APP_URL = process.env.DUNGEON_VEIL_URL || 'http://127.0.0.1:4173/DungeonVeil/';
const OUTPUT = 'test-results/complete-runtime-evidence';
const ROOMS = [13, 14, 21, 41, 50];
const PLAYER_HAZARD_PREFIXES = ['rune-warning-', 'rune-impact-', 'forge-warn-', 'forge-hit-', 'arc-warn-', 'arc-charge-', 'arc-fire-', 'arc-source-'];

function qaUrl() {
  const url = new URL(APP_URL);
  url.searchParams.set('qa', 'runtime-duo');
  return url.toString();
}

async function waitForRoomReady(page, room) {
  await expect.poll(
    () => page.evaluate(expectedRoom => {
      const root = document.documentElement.dataset;
      return root.dungeonVeilRoomBuildState === 'ready'
        && Number(root.dungeonVeilRoomBuildFloor || 0) === expectedRoom;
    }, room),
    { timeout: 60_000 },
  ).toBe(true);
}

async function startEvidence(page) {
  await page.addInitScript(() => {
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
  });
  await page.goto(qaUrl(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('runtime-duo-evidence-qa')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => Boolean(window.__dungeonVeilRuntimeEvidence)), { timeout: 60_000 }).toBe(true);
  await waitForRoomReady(page, 1);
  await waitForPaintedCanvas(page);
  await page.evaluate(() => {
    window.__dvAtomicRoomEvidence = { preparing: 0, ready: 0, readyFloors: [] };
    window.addEventListener('dungeon-veil-room-preparing', event => {
      if (event.detail?.rendererRecovery) return;
      window.__dvAtomicRoomEvidence.preparing += 1;
    });
    window.addEventListener('dungeon-veil-room-ready', event => {
      if (event.detail?.recovered || event.detail?.failed) return;
      window.__dvAtomicRoomEvidence.ready += 1;
      window.__dvAtomicRoomEvidence.readyFloors.push(Number(event.detail?.floor || 0));
    });
  });
}

function resetEvidence(page) {
  return page.evaluate(() => {
    window.__dvAtomicRoomEvidence.preparing = 0;
    window.__dvAtomicRoomEvidence.ready = 0;
    window.__dvAtomicRoomEvidence.readyFloors = [];
  });
}

test('complex room transitions expose exactly one atomic ready signal', async ({ page }, testInfo) => {
  test.setTimeout(720_000);
  await startEvidence(page);

  for (const room of ROOMS) {
    await resetEvidence(page);
    await page.evaluate(nextRoom => window.__dungeonVeilRuntimeEvidence.loadRoom(nextRoom, 'duo'), room);
    await expect.poll(() => page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot()?.floor), { timeout: 30_000 }).toBe(room);
    await expect.poll(() => page.evaluate(() => window.__dvAtomicRoomEvidence.ready), { timeout: 60_000 }).toBe(1);
    await waitForRoomReady(page, room);
    await page.waitForTimeout(650);
    const evidence = await page.evaluate(() => ({ ...window.__dvAtomicRoomEvidence }));
    expect(evidence.preparing, JSON.stringify(evidence)).toBeGreaterThanOrEqual(1);
    expect(evidence.ready, JSON.stringify(evidence)).toBe(1);
    expect(evidence.readyFloors, JSON.stringify(evidence)).toEqual([room]);
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRendererState !== 'recovering')).toBe(true);
    await waitForPaintedCanvas(page);
    await mkdir(OUTPUT, { recursive: true });
    await page.screenshot({ path: `${OUTPUT}/atomic-ready-room-${room}-${testInfo.project.name}.png`, fullPage: false });
  }
});

test('a failed atomic build cannot resume hazards before a successful retry', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await startEvidence(page);
  await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.loadRoom(13, 'duo'));
  await expect.poll(() => page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot()?.floor), { timeout: 30_000 }).toBe(13);
  await waitForRoomReady(page, 13);
  await waitForPaintedCanvas(page);
  await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.setPlayerStats(1, 5000));
  await expect.poll(
    () => page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot()?.effects.some(id => id.startsWith('rune-warning-'))),
    { timeout: 8_000 },
  ).toBe(true);
  await resetEvidence(page);

  const guardEvidence = await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', { detail: { floor: 13, key: 'evidence-failed-build', owner: 'atomic-test' } }));
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: { floor: 13, key: 'evidence-failed-build', failed: true, owner: 'atomic-test' } }));
    const api = window.__dungeonVeilRuntimeEvidence;
    const baseline = Number(api.snapshot()?.hp ?? 0);
    const probe = { baseline, minimum: baseline, samples: [baseline], active: true };
    window.__dvAtomicHpProbe = probe;
    const sample = () => {
      if (!probe.active) return;
      const hp = Number(api.snapshot()?.hp ?? 0);
      if (probe.samples.length < 240) probe.samples.push(hp);
      probe.minimum = Math.min(probe.minimum, hp);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    return { baseline };
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState)).toBe('retrying');
  await page.waitForTimeout(1_500);

  const blocked = await page.evaluate(() => {
    window.__dvAtomicHpProbe.active = false;
    return {
      runtime: window.__dungeonVeilRuntimeEvidence.snapshot(),
      evidence: { ...window.__dvAtomicRoomEvidence },
      hpProbe: window.__dvAtomicHpProbe,
    };
  });
  expect(blocked.evidence.preparing, JSON.stringify(blocked.evidence)).toBe(1);
  expect(blocked.evidence.ready, JSON.stringify(blocked.evidence)).toBe(0);
  expect(blocked.hpProbe.minimum, JSON.stringify({ guardEvidence, blocked })).toBeGreaterThanOrEqual(blocked.hpProbe.baseline);
  expect(blocked.runtime.effects.filter(id => PLAYER_HAZARD_PREFIXES.some(prefix => id.startsWith(prefix))), JSON.stringify(blocked.runtime)).toEqual([]);
  expect(blocked.runtime.damageNumbers.filter(id => id.startsWith('rune-hit-')), JSON.stringify(blocked.runtime)).toEqual([]);

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: { floor: 13, key: 'evidence-failed-build', owner: 'atomic-test' } }));
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState)).toBe('ready');
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildFloor)).toBe('13');
  await expect.poll(() => page.evaluate(() => window.__dvAtomicRoomEvidence.ready)).toBe(1);
  await waitForPaintedCanvas(page);
  await mkdir(OUTPUT, { recursive: true });
  await page.screenshot({ path: `${OUTPUT}/failed-build-guard-room-13-${testInfo.project.name}.png`, fullPage: false });
});

test('Solo same-room restarts paint fresh actors before releasing Dash', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    window.__dvSoloRestartEvidence = [];
    for (const type of ['dungeon-veil-room-preparing', 'dungeon-veil-room-ready']) {
      window.addEventListener(type, event => {
        if (typeof event.detail?.key !== 'string') return;
        const host = document.querySelector('[data-testid="run-three-host"]');
        window.__dvSoloRestartEvidence.push({
          type, key: event.detail.key, failed: Boolean(event.detail.failed),
          recovered: Boolean(event.detail.recovered), at: performance.now(),
          paintKey: host?.getAttribute('data-room-paint-ready-key') ?? null,
          livingIds: window.__dungeonVeilRuntimeEvidence?.snapshot()?.livingEnemyPositions.map(enemy => enemy.id) ?? [],
        });
      });
    }
  });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: /Spielen|Play/i }).first().tap();
  await page.getByRole('button', { name: /Solo-Run|Solo Run/i }).first().tap();
  await page.getByRole('textbox').first().fill('Solo restart paint');
  await page.getByTestId('run-name-confirm').tap();
  const host = page.getByTestId('run-three-host');
  const dash = page.getByTestId('run-dash-button');
  await waitForRoomReady(page, 1);
  await waitForPaintedCanvas(page);
  await expect(host).toHaveAttribute('data-room-paint-ready-key', /^1:1:[0-9]+x[0-9]+$/, { timeout: 60_000 });
  const seedKey = await host.getAttribute('data-room-paint-ready-key');
  await expect(page.getByTestId('run-room-loading-screen')).toBeHidden();
  const readyEvents = key => page.evaluate(expected => window.__dvSoloRestartEvidence.filter(
    event => event.key === expected && event.type.endsWith('ready') && !event.failed && !event.recovered,
  ), key);
  // Capture the roster at paint release, not after screenshot readiness:
  // normal combat is live by then and may already have cleared Room 1.
  const baseline = (await readyEvents(seedKey)).find(event => event.livingIds.length > 0);
  expect(baseline, 'Initial healthy paint must have a living roster').toBeTruthy();
  let before = baseline.livingIds;

  await mkdir(OUTPUT, { recursive: true });
  for (const generation of [1, 2]) {
    const key = `${seedKey}:restart-${generation}`;
    if (generation === 2) {
      // Isolate this input from the genuine Dash used after the first restart.
      await expect(dash).toHaveAttribute('aria-label', /Dash bereit/i);
      await page.evaluate(currentKey => {
        const surface = document.querySelector('[data-testid="run-three-host"]');
        if (!(surface instanceof HTMLElement)) throw new Error('Expected the live room host');
        const oldKey = surface.dataset.roomPaintReadyKey;
        if (!oldKey || oldKey === currentKey) throw new Error('Expected the previous painted generation');
        const proof = { oldKey, captured: false, taps: [], cooldownLabels: [] };
        const watch = new MutationObserver(() => {
          if (surface.dataset.roomPaintExpectedKey === currentKey) {
            proof.captured = true;
            surface.dataset.roomPaintExpectedKey = oldKey;
          }
        });
        watch.observe(surface, { attributes: true, attributeFilter: ['data-room-paint-expected-key'] });
        const cooldownWatch = new MutationObserver(() => {
          const label = document.querySelector('[data-testid="run-dash-button"]')?.getAttribute('aria-label');
          if (label?.startsWith('Dash in')) proof.cooldownLabels.push(label);
        });
        const dashButton = document.querySelector('[data-testid="run-dash-button"]');
        if (!(dashButton instanceof HTMLButtonElement)) throw new Error('Expected the normal Dash control');
        cooldownWatch.observe(dashButton, { attributes: true, attributeFilter: ['aria-label'] });
        const recordTap = e => {
          if (e.target instanceof Element && e.target.closest('[data-testid="run-dash-button"]')) {
            proof.taps.push({ trusted: e.isTrusted, expected: surface.dataset.roomPaintExpectedKey, paint: surface.dataset.roomPaintReadyKey ?? null });
          }
        };
        window.addEventListener('pointerdown', recordTap, true);
        window.__dvStaleRestartPaint = {
          proof,
          release() { watch.disconnect(); surface.dataset.roomPaintExpectedKey = currentKey; },
          finish() { cooldownWatch.disconnect(); window.removeEventListener('pointerdown', recordTap, true); return proof; },
        };
      }, key);
    }
    await page.getByTestId('run-pause-control').tap();
    const restart = page.getByRole('button', { name: /RAUM NEU STARTEN|RESTART ROOM/i });
    await expect(restart).toBeVisible();
    const box = await restart.boundingBox();
    expect(box, 'Restart must have a visible touch target').toBeTruthy();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (testInfo.project.name === 'android-tablet-chromium') {
      // Uninterrupted real touches on the slower tablet. Observe the label at
      // trusted dispatch rather than inserting a separate DOM call while armed.
      await page.evaluate(() => {
        const touches = [];
        const record = event => {
          const button = event.target instanceof Element ? event.target.closest('button') : null;
          touches.push({
            text: button?.textContent?.trim() ?? '', trusted: event.isTrusted,
            pointerType: event.pointerType, x: event.clientX, y: event.clientY,
            at: performance.now(),
          });
        };
        window.addEventListener('pointerdown', record, true);
        window.__dvTabletRestartTouches = {
          finish() {
            window.removeEventListener('pointerdown', record, true);
            return touches;
          },
        };
      });
      await page.touchscreen.tap(point.x, point.y);
      await page.touchscreen.tap(point.x, point.y);
      const touches = await page.evaluate(() => window.__dvTabletRestartTouches.finish());
      await testInfo.attach(`tablet-restart-touches-${generation}`, {
        body: JSON.stringify(touches), contentType: 'application/json',
      });
      expect(touches, 'Both real tablet taps must reach the same restart control').toHaveLength(2);
      expect(touches.map(touch => [touch.trusted, touch.pointerType])).toEqual([[true, 'touch'], [true, 'touch']]);
      expect([touches[0].x, touches[0].y]).toEqual([touches[1].x, touches[1].y]);
      expect(Math.abs(touches[0].x - point.x)).toBeLessThan(2);
      expect(Math.abs(touches[0].y - point.y)).toBeLessThan(2);
      expect(touches[0].text).toMatch(/RAUM NEU STARTEN|RESTART ROOM/i);
      expect(touches[1].text, 'The same touch coordinate must still hit the armed confirmation')
        .toMatch(/NOCHMAL TIPPEN ZUM BESTÄTIGEN|TAP AGAIN TO CONFIRM/i);
    } else {
      await restart.tap();
      // Use the physical center as a player would for the second touch; the
      // animated :active state can otherwise consume the 2.2s confirmation window
      // during the second locator actionability wait on slower portrait profiles.
      const armed = await page.evaluate(({ x, y }) => {
        const button = document.elementFromPoint(x, y)?.closest('button');
        return button?.textContent?.trim() ?? '';
      }, point);
      expect(armed, 'The same touch coordinate must still hit the armed confirmation').toMatch(/NOCHMAL TIPPEN ZUM BESTÄTIGEN|TAP AGAIN TO CONFIRM/i);
      await page.touchscreen.tap(point.x, point.y);
    }
    if (generation === 2) {
      const previousKey = `${seedKey}:restart-1`;
      await expect.poll(() => page.evaluate(() => window.__dvStaleRestartPaint.proof.captured)).toBe(true);
      await expect(host).toHaveAttribute('data-room-paint-expected-key', previousKey);
      await expect(host).not.toHaveAttribute('data-room-paint-ready-key', key);
      expect(await readyEvents(key)).toEqual([]);
      // The visible built-in HUD remains the input path. No untrusted event,
      // scripting shortcuts, or CSS change makes the control clickable.
      await expect(dash).toBeEnabled();
      await dash.tap();
      const probe = await page.evaluate(() => window.__dvStaleRestartPaint.proof);
      expect(probe.taps).toEqual([{ trusted: true, expected: previousKey, paint: null }]);
      expect(probe.cooldownLabels).toEqual([]);
      expect(await readyEvents(key)).toEqual([]);
      await page.screenshot({ path: `${OUTPUT}/solo-early-dash-stale-paint-${testInfo.project.name}.png`, fullPage: false });
      await page.evaluate(() => window.__dvStaleRestartPaint.release());
    }
    await expect(host).toHaveAttribute('data-room-paint-ready-key', key, { timeout: 60_000 });
    await expect(page.getByTestId('run-room-loading-screen')).toBeHidden();
    if (generation === 2) {
      await page.evaluate(() => new Promise(resolve => {
        let frames = 0;
        const next = () => ++frames < 4 ? requestAnimationFrame(next) : resolve(undefined);
        requestAnimationFrame(next);
      }));
      const proof = await page.evaluate(() => window.__dvStaleRestartPaint.finish());
      await testInfo.attach('trusted-early-dash-after-stale-paint', { body: JSON.stringify(proof), contentType: 'application/json' });
      expect(proof.cooldownLabels, 'No early Dash may play after matching current paint').toEqual([]);
      expect(proof.taps).toHaveLength(1);
      await expect(dash).toHaveAttribute('aria-label', /Dash bereit/i);
    }
    const events = await page.evaluate(expected => window.__dvSoloRestartEvidence.filter(event => event.key === expected), key);
    const preparing = events.find(event => event.type.endsWith('preparing'));
    const ready = await readyEvents(key);
    expect(preparing, JSON.stringify(events)).toBeTruthy();
    expect(preparing.paintKey, JSON.stringify(events)).not.toBe(key);
    expect(ready, JSON.stringify(events)).toHaveLength(1);
    expect(ready[0].at).toBeGreaterThan(preparing.at);
    expect(ready[0].paintKey, JSON.stringify(events)).toBe(key);
    const after = ready[0].livingIds;
    expect(after.length).toBeGreaterThan(0);
    expect(after.every(id => !before.includes(id))).toBe(true);
    await expect(dash).toHaveAttribute('aria-label', /Dash bereit/i);
    await dash.tap();
    await expect(dash).toHaveAttribute('aria-label', /^Dash in/);
    await page.screenshot({ path: `${OUTPUT}/solo-restart-${generation}-${testInfo.project.name}.png`, fullPage: false });
    before = after;
  }
  expect(errors).toEqual([]);
});
