import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { waitForPaintedCanvas } from './visual-render-readiness.mjs';

const APP_URL = process.env.DUNGEON_VEIL_URL || 'http://127.0.0.1:4173/DungeonVeil/';
const OUTPUT = 'test-results/complete-runtime-evidence';
const PLAYER_HAZARD_PREFIXES = ['rune-warning-', 'rune-impact-', 'forge-warn-', 'forge-hit-', 'arc-warn-', 'arc-charge-', 'arc-fire-', 'arc-source-'];

function qaUrl() {
  const url = new URL(APP_URL);
  url.searchParams.set('qa', 'runtime');
  return url.toString();
}

async function startSolo(page) {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    localStorage.setItem('dungeon-veil-seen-unlocks-v1', JSON.stringify({
      version: 2,
      initialized: true,
      equipment: ['ash-bow', 'ranger-quiver', 'ranger-cloak'],
      relics: ['ash-eye', 'marked-claw', 'veil-heart'],
      announcedEquipment: ['ash-bow', 'ranger-quiver', 'ranger-cloak'],
      announcedRelics: ['ash-eye', 'marked-claw', 'veil-heart'],
    }));
  });
  await page.goto(qaUrl(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: /Spielen|Play/i }).first().click({ force: true });
  await expect(page.getByText(/Spielmodus wählen|Choose game mode/i)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Solo-Run|Solo Run/i }).first().click({ force: true });
  const input = page.getByRole('textbox').first();
  await expect(input).toBeVisible({ timeout: 30_000 });
  await input.fill('Renderer Recovery');
  const confirm = page.getByTestId('run-name-confirm');
  if (await confirm.count()) await confirm.click({ force: true });
  else await page.getByRole('button', { name: /Run starten|Start Game/i }).first().click({ force: true });
  await expect(page.getByTestId('run-hud')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => Boolean(window.__dungeonVeilRuntimeEvidence)), { timeout: 60_000 }).toBe(true);
  await page.evaluate(() => {
    document.documentElement.dataset.dungeonVeilRoomBuildState = '';
    window.__dvRoom13AtomicReady = false;
    const handleReady = event => {
      const detail = event.detail ?? {};
      if (detail.floor !== 13 || detail.failed || detail.recovered) return;
      window.__dvRoom13AtomicReady = true;
      window.removeEventListener('dungeon-veil-room-ready', handleReady);
    };
    window.addEventListener('dungeon-veil-room-ready', handleReady);
    window.__dungeonVeilRuntimeEvidence.loadRoom(13, 'solo');
  });
  await expect.poll(() => page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot()?.floor), { timeout: 30_000 }).toBe(13);
  await expect.poll(() => page.evaluate(() => Boolean(window.__dvRoom13AtomicReady)), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState), { timeout: 30_000 }).toBe('ready');
  await waitForPaintedCanvas(page);
}

test('renderer recovery saves and freezes a real Solo run while the transition HUD is hidden', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await startSolo(page);

  const setup = await page.evaluate(() => {
    const hud = document.querySelector('[data-testid="run-hud"]');
    if (!(hud instanceof HTMLElement)) throw new Error('Run HUD missing');
    hud.style.display = 'none';
    document.documentElement.dataset.dungeonVeilRendererState = '';
    document.documentElement.dataset.dungeonVeilRendererRecoveredAt = '';
    const pageIdentity = `${Date.now()}-${Math.random()}`;
    const previousSave = JSON.parse(localStorage.getItem('dungeon-veil-save') || '{}');
    const readDiagnostics = () => {
      try { return JSON.parse(localStorage.getItem('dungeon-veil-runtime-diagnostics') || '{}'); }
      catch { return {}; }
    };
    const recordRecoveryEvent = (type, event) => {
      const detail = event.detail ?? {};
      window.__dvTransitionRecoveryEvidence.events.push({
        type,
        eventTimeStamp: event.timeStamp,
        performanceNow: performance.now(),
        dateNow: Date.now(),
        detail: { ...detail },
        rendererState: document.documentElement.dataset.dungeonVeilRendererState || '',
        rendererRecoveredAt: Number(document.documentElement.dataset.dungeonVeilRendererRecoveredAt || 0),
        roomBuildState: document.documentElement.dataset.dungeonVeilRoomBuildState || '',
        diagnostics: readDiagnostics(),
        connectedCanvasCount: document.querySelectorAll('[data-testid="run-three-host"] canvas').length,
      });
    };
    window.__dvTransitionRecoveryEvidence = { pageIdentity, preparing: 0, lost: 0, ready: 0, events: [] };
    window.addEventListener('dungeon-veil-room-preparing', event => {
      const detail = event.detail ?? {};
      const recoveryPreparing = detail.rendererRecovery || detail.owner === 'game-canvas-recovery' || detail.reason === 'webglcontextlost';
      if (!recoveryPreparing) return;
      window.__dvTransitionRecoveryEvidence.preparing += 1;
      recordRecoveryEvent('dungeon-veil-room-preparing', event);
    });
    window.addEventListener('dungeon-veil-renderer-lost', event => {
      window.__dvTransitionRecoveryEvidence.lost += 1;
      recordRecoveryEvent('dungeon-veil-renderer-lost', event);
    });
    window.addEventListener('dungeon-veil-room-ready', event => {
      if (!event.detail?.recovered) return;
      window.__dvTransitionRecoveryEvidence.ready += 1;
      recordRecoveryEvent('dungeon-veil-room-ready', event);
    });
    return { pageIdentity, savedAt: Number(previousSave.savedAt || 0) };
  });

  const supported = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="run-three-host"] canvas');
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!extension) return false;
    extension.loseContext();
    return true;
  });
  expect(supported).toBe(true);

  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRendererState), { timeout: 20_000 }).toBe('ready');
  await expect.poll(() => page.evaluate(() => Number(document.documentElement.dataset.dungeonVeilRendererRecoveredAt || 0)), { timeout: 20_000 }).toBeGreaterThan(0);

  const recovered = await page.evaluate(() => ({
    evidence: {
      ...window.__dvTransitionRecoveryEvidence,
      events: window.__dvTransitionRecoveryEvidence.events.map(event => ({ ...event, detail: { ...event.detail }, diagnostics: { ...event.diagnostics } })),
    },
    save: JSON.parse(localStorage.getItem('dungeon-veil-save') || '{}'),
    finalRendererState: document.documentElement.dataset.dungeonVeilRendererState || '',
    finalRendererRecoveredAt: Number(document.documentElement.dataset.dungeonVeilRendererRecoveredAt || 0),
    finalDiagnostics: (() => {
      try { return JSON.parse(localStorage.getItem('dungeon-veil-runtime-diagnostics') || '{}'); }
      catch { return {}; }
    })(),
  }));
  await mkdir(OUTPUT, { recursive: true });
  await writeFile(
    `${OUTPUT}/renderer-recovery-event-chronology-${testInfo.project.name}.json`,
    `${JSON.stringify(recovered, null, 2)}\n`,
    'utf8',
  );
  console.info('DUNGEON_VEIL_RENDERER_RECOVERY_CHRONOLOGY', JSON.stringify(recovered.evidence));
  expect(recovered.evidence.pageIdentity).toBe(setup.pageIdentity);
  expect(recovered.evidence.preparing, JSON.stringify(recovered.evidence)).toBe(1);
  expect(recovered.evidence.lost, JSON.stringify(recovered.evidence)).toBe(1);
  expect(recovered.evidence.ready, JSON.stringify(recovered.evidence)).toBe(1);
  expect(recovered.save.saveReason).toBe('dungeon-session');
  expect(Number(recovered.save.savedAt || 0)).toBeGreaterThanOrEqual(setup.savedAt);

  await page.evaluate(() => {
    const hud = document.querySelector('[data-testid="run-hud"]');
    if (hud instanceof HTMLElement) hud.style.display = '';
  });
  await expect(page.getByTestId('run-hud')).toBeVisible();
  await waitForPaintedCanvas(page);

  await page.evaluate(() => {
    window.__dungeonVeilRuntimeEvidence.loadRoom(13, 'solo');
    window.__dungeonVeilRuntimeEvidence.setPlayerStats(1, 5000);
  });
  await expect.poll(
    () => page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot()?.effects.some(id => id.startsWith('rune-warning-'))),
    { timeout: 8_000 },
  ).toBe(true);
  await page.evaluate(() => {
    const hud = document.querySelector('[data-testid="run-hud"]');
    if (hud instanceof HTMLElement) hud.style.display = 'none';
    document.documentElement.dataset.dungeonVeilRendererState = 'recovering';
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', { detail: { rendererRecovery: true, prolongedEvidence: true } }));
  });
  // The room-preparing listener freezes engine updates synchronously. Let one browser
  // frame flush any React snapshot that was already queued before that freeze, then take
  // the immutable baseline. This does not grant gameplay another update: the engine loop
  // sees roomVisualReady=false for the entire frame.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  const armed = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
  await page.waitForTimeout(1_400);
  const frozen = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
  expect(frozen.hp, JSON.stringify(frozen)).toBe(armed.hp);
  expect(frozen.effects.filter(id => PLAYER_HAZARD_PREFIXES.some(prefix => id.startsWith(prefix))), JSON.stringify(frozen)).toEqual([]);
  expect(frozen.damageNumbers.filter(id => id.startsWith('rune-hit-')), JSON.stringify(frozen)).toEqual([]);

  await page.evaluate(() => {
    document.documentElement.dataset.dungeonVeilRendererState = 'ready';
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: { recovered: true, prolongedEvidence: true } }));
    const hud = document.querySelector('[data-testid="run-hud"]');
    if (hud instanceof HTMLElement) hud.style.display = '';
  });
  await expect(page.getByTestId('run-hud')).toBeVisible();
  await waitForPaintedCanvas(page);
  await page.screenshot({ path: `${OUTPUT}/webgl-recovered-hidden-hud-${testInfo.project.name}.png`, fullPage: false });
});

test('Solo reports renderer recovery only after a live portrait canvas returns', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await page.route('**/*', r => new URL(r.request().url()).origin === new URL(APP_URL).origin ? r.continue() : r.abort());
  await startSolo(page);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('Portrait viewport is required');
  const landscape = { width: viewport.height, height: viewport.width };
  const hostSelector = '[data-testid="run-three-host"]';
  await page.setViewportSize(landscape);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation)).toBe('blocked');
  const staleLayout = await page.addStyleTag({ content: `${hostSelector}{width:${landscape.width}px!important;height:${landscape.height}px!important}` });
  const canvas = page.locator(`${hostSelector} canvas`);
  await expect.poll(() => canvas.evaluate(el => el.width > el.height)).toBe(true);
  await page.setViewportSize(viewport);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilOrientation)).toBe('portrait');

  await page.evaluate(selector => {
    const canvases = [];
    const snapshots = [];
    const sample = () => {
      const host = document.querySelector(selector);
      const canvas = host?.querySelector('canvas');
      const gl = canvas?.getContext('webgl2');
      return {
        canvasIndex: canvases.indexOf(canvas),
        connected: Boolean(canvas?.isConnected),
        live: Boolean(gl && !gl.isContextLost()),
        portrait: Boolean(canvas?.width && canvas.height > canvas.width),
        visible: Boolean(canvas && getComputedStyle(canvas).visibility === 'visible'),
        painted: Boolean(host?.dataset.roomPaintReadyKey
          && host.dataset.roomPaintReadyKey === host.dataset.roomPaintExpectedKey),
      };
    };
    const lose = () => {
      const canvas = document.querySelector(selector + ' canvas');
      const extension = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
      if (!extension || canvases.includes(canvas)) throw new Error('Expected a new live WebGL canvas');
      canvases.push(canvas);
      const ordinal = canvases.length;
      canvas.addEventListener('webglcontextlost', () => snapshots.push({ kind: 'physical-loss', ordinal }), { once: true });
      extension.loseContext();
    };
    window.__dvPortraitRecoveryCheck = { sample, snapshots, lose, detached: () => canvases.every(el => !el.isConnected) };
    window.addEventListener('dungeon-veil-room-ready', event => {
      snapshots.push({ kind: event.detail?.recovered ? 'recovered' : 'paint-ready', ...sample() });
    });
    lose();
  }, hostSelector);
  const events = () => page.evaluate(() => window.__dvPortraitRecoveryCheck.snapshots);
  const finished = async () => (await events()).filter(row => row.kind === 'recovered');
  await expect.poll(async () => (await events()).some(row => row.kind === 'physical-loss' && row.ordinal === 1)).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const s = window.__dvPortraitRecoveryCheck.sample();
    return s.connected && s.canvasIndex === -1 && s.live && !s.portrait;
  }), { timeout: 60_000 }).toBe(true);
  await page.evaluate(() => window.__dvPortraitRecoveryCheck.lose());
  await expect.poll(async () => (await events()).some(row => row.kind === 'physical-loss' && row.ordinal === 2)).toBe(true);
  expect(await finished(), 'No recovery may be reported while layout is still landscape').toEqual([]);
  await staleLayout.evaluate(el => el.remove());
  await expect.poll(async () => (await finished()).length, { timeout: 30_000 }).toBe(1);
  const timeline = await events();
  await mkdir(OUTPUT, { recursive: true });
  const chronology = `${OUTPUT}/portrait-recovery-chronology-${testInfo.project.name}.json`;
  await writeFile(chronology, JSON.stringify(timeline, null, 2));
  await testInfo.attach('portrait-recovery-chronology', { path: chronology, contentType: 'application/json' });
  const afterSecondLoss = timeline.slice(timeline.findIndex(row => row.kind === 'physical-loss' && row.ordinal === 2) + 1);
  for (const ready of afterSecondLoss.filter(row => row.kind !== 'physical-loss')) {
    expect(ready).toMatchObject({ canvasIndex: -1, connected: true, live: true, portrait: true, visible: true, painted: true });
  }
  expect(await page.evaluate(() => window.__dvPortraitRecoveryCheck.detached())).toBe(true);
  await expect(page.getByTestId('run-room-loading-screen')).toBeHidden({ timeout: 30_000 });
  await expect(page.getByTestId('run-dash-button')).toBeEnabled();
  await page.getByTestId('run-dash-button').tap();
  await expect(page.getByTestId('run-dash-button')).toHaveAttribute('aria-label', /^Dash in/);
  const screenshot = `${OUTPUT}/portrait-recovered-room-${testInfo.project.name}.png`;
  await page.screenshot({ path: screenshot, scale: 'css' });
  await testInfo.attach('portrait-recovered-room', { path: screenshot, contentType: 'image/png' });
});

async function verifyAbandonedSoloSave({ page, context }, testInfo, delayed = false) {
  test.skip(testInfo.project.name !== 'android-chromium', 'Deterministic native-context watchdog injection is covered on Android Chromium.');
  const origin = new URL(APP_URL).origin;
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.fallback() : route.abort('blockedbyclient'));
  await page.addInitScript(() => {
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    const proof = window.soloEntryRecoveryProof = { rows: [], watchdogLoss: false, initial: null, replacement: null };
    window.addEventListener('dungeon-veil-renderer-lost', event => {
      if (event.detail?.fallback) { proof.watchdogLoss = true; proof.watchdogLossAt = performance.now(); }
    });
    function sample(ready = false) {
      const state = window.__dungeonVeilRuntimeEvidence?.snapshot();
      if (state?.floor !== 1 || state.status !== 'playing') return;
      const previous = proof.rows.at(-1);
      const hp = state.hp;
      const lastAttack = state.playerLastAttackTime;
      const painted = document.querySelector('[data-testid="run-three-host"]')?.getAttribute('data-room-paint-ready-key') ?? null;
      if (ready || !previous || previous.hp !== hp || previous.lastAttack !== lastAttack || previous.painted !== painted) {
        proof.rows.push({ ready, hp, lastAttack, painted });
      }
    }
    window.addEventListener('dungeon-veil-room-ready', event => {
      if (event.detail?.floor === 1 && !event.detail.failed) sample(true);
    });
    function frame() { sample(); requestAnimationFrame(frame); }
    requestAnimationFrame(frame);
    const observer = new MutationObserver(() => {
      const host = document.querySelector('[data-testid="run-three-host"]');
      const canvas = host?.querySelector('canvas');
      if (!canvas?.isConnected || host.hasAttribute('data-room-paint-ready-key')) return;
      const gl = canvas.getContext('webgl2');
      if (!gl) return;
      if (!proof.initial) {
        const extension = gl.getExtension('WEBGL_lose_context');
        if (!extension) return;
        proof.initial = canvas;
        // Suppress only the primary listener once; the GPU context actually becomes lost.
        canvas.addEventListener('webglcontextlost', event => {
          event.preventDefault();
          event.stopImmediatePropagation();
        }, { capture: true, once: true });
        extension.loseContext();
      } else if (canvas !== proof.initial) {
        proof.replacement = canvas;
        // Give the player time to abandon recovery before its replacement paints.
        // This stand-in affects only this one canvas, not the next run.
        Object.defineProperty(gl, 'isContextLost', { value: () => true });
        observer.disconnect();
      }
    });
    observer.observe(document, { subtree: true, childList: true });
  });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: /Spielen|Play/i }).first().tap();
  await page.getByRole('button', { name: /Solo-Run|Solo Run/i }).first().tap();
  await page.getByRole('textbox').first().fill('Recovery save boundary');
  await page.getByTestId('run-name-confirm').tap();
  await expect.poll(() => page.evaluate(() => {
    const proof = window.soloEntryRecoveryProof;
    return proof.watchdogLoss && Boolean(proof.replacement?.isConnected);
  }), { timeout: 40_000 }).toBe(true);
  await expect(page.getByTestId('run-three-host')).not.toHaveAttribute('data-room-paint-ready-key', /^1:/);
  await page.getByTestId('run-pause-control').tap();
  if (delayed) {
    await expect(page.getByRole('button', { name: /Hauptmenü|Main Menu/i }).first()).toBeVisible();
    // Cross the real emergency deadline while the user is still in Pause.
    // If the document reloads, the probe loses its original run identity.
    await expect.poll(() => page.evaluate(() => performance.now() -
      (window.soloEntryRecoveryProof.watchdogLossAt ?? Infinity)), { timeout: 15_000 }).toBeGreaterThan(6_500);
    expect(await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type)).toBe('navigate');
  }
  await page.getByRole('button', { name: /Hauptmenü|Main Menu/i }).first().tap();
  const next = await page.evaluate(() => {
    const proof = window.soloEntryRecoveryProof;
    const saveKey = 'dungeon-veil-save';
    const save = JSON.parse(localStorage.getItem(saveKey));
    if (!save || save.hp === 67) throw new Error('Expected the original run save with distinct HP');
    localStorage.setItem(saveKey, JSON.stringify({ ...save, hp: 67 }));
    return { startIndex: proof.rows.length, abandoned: !proof.replacement.isConnected };
  });
  expect(next.abandoned).toBe(true);
  await page.getByRole('button', { name: /Fortsetzen|Continue/i }).first().tap();
  await expect(page.getByTestId('run-three-host')).toHaveAttribute('data-room-paint-ready-key', /^1:1:[0-9]+x[0-9]+$/, { timeout: 60_000 });
  await expect.poll(() => page.evaluate(startIndex => window.soloEntryRecoveryProof.rows
    .slice(startIndex).some(row => row.lastAttack > 0), next.startIndex), { timeout: 12_000 }).toBe(true);
  const rows = await page.evaluate(startIndex => window.soloEntryRecoveryProof.rows.slice(startIndex), next.startIndex);
  const firstPaint = rows.findIndex(row => row.ready && row.painted);
  expect(firstPaint, JSON.stringify(rows)).toBeGreaterThanOrEqual(0);
  expect(rows.slice(0, firstPaint + 1).every(row => row.hp === 67 && row.lastAttack === 0), JSON.stringify(rows)).toBe(true);
  const dash = page.getByTestId('run-dash-button');
  await expect(dash).toHaveAttribute('aria-label', /Dash bereit/i);
  await dash.tap();
  await expect(dash).not.toHaveAttribute('aria-label', /Dash bereit/i);
  await testInfo.attach('solo-entry-recovery-save-boundary', { body: JSON.stringify(rows), contentType: 'application/json' });
}

test('abandoned Solo entry recovery cannot overwrite HP on Continue', async ({ page, context }, testInfo) => {
  await verifyAbandonedSoloSave({ page, context }, testInfo);
});

test('Solo Pause stays actionable after a renderer recovery deadline', async ({ page, context }, testInfo) => {
  await verifyAbandonedSoloSave({ page, context }, testInfo, true);
});

test.describe('initial Solo graphics allocation', () => {
  test.use({ serviceWorkers: 'block' });

  test('Solo renderer allocation failure preserves the pending room gift through lifecycle and retry', async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'android-chromium', 'Deterministic initial WebGL allocation failure and save lifecycle injection are covered on Android Chromium.');
    test.setTimeout(240_000);
    const origin = new URL(APP_URL).origin;
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.fallback() : route.abort('blockedbyclient'));
    const fixture = JSON.parse(await readFile(new URL('./fixtures/solo-equipment/pending-gift.json', import.meta.url), 'utf8'));
    const expectedRaw = JSON.stringify(fixture.save);
    expect(fixture.save.saveReason).toBe('room-complete');

    await page.addInitScript(({ save, meta }) => {
      const saveKey = 'dungeon-veil-save';
      localStorage.setItem('dungeon-veil-language', 'de');
      localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
      localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
      localStorage.setItem(saveKey, JSON.stringify(save));
      const snapshot = () => ({
        active: sessionStorage.getItem('dungeon-veil-active-run-session'),
        raw: localStorage.getItem(saveKey),
      });
      let preFailureTriggered = false;
      let failureDispatched = false;
      const proof = window.soloInitialGraphicsSaveProof = {
        allowWebgl: false,
        lifecycle: [],
        saveEvents: [],
        readyEvents: [],
        triggerLifecycle(phase) {
          window.dispatchEvent(new Event('pagehide'));
          Object.defineProperty(document, 'hidden', { value: true, configurable: true });
          try { document.dispatchEvent(new Event('visibilitychange')); }
          finally { delete document.hidden; }
          proof.lifecycle.push({ phase, ...snapshot() });
        },
        snapshot,
      };
      window.addEventListener('dungeon-veil-save-changed', () => proof.saveEvents.push(snapshot()));
      window.addEventListener('dungeon-veil-room-ready', event => proof.readyEvents.push(event.detail));
      window.addEventListener('dungeon-veil-solo-entry-graphics-unavailable', () => {
        failureDispatched = true;
        proof.triggerLifecycle('during-failure-before-cleanup');
      });

      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        if (!/^(experimental-)?webgl2?$/.test(type) || proof.allowWebgl) return getContext.call(this, type, ...args);
        // A detached renderer canvas can request more than one context type. Trigger
        // once, only while the real Solo entry is active, before returning null.
        if (!preFailureTriggered && !failureDispatched && document.querySelector('[data-testid="run-three-host"]')
          && snapshot().active === '1') {
          preFailureTriggered = true;
          proof.triggerLifecycle('during-allocation-before-failure');
        }
        return null;
      };
    }, fixture);

    await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
    const continueRun = page.getByRole('button', { name: /^Fortsetzen/i }).first();
    await continueRun.tap();
    await expect.poll(() => page.evaluate(() => window.soloInitialGraphicsSaveProof.lifecycle[0]?.phase),
      { timeout: 40_000 }).toBe('during-allocation-before-failure');
    const firstLifecycle = await page.evaluate(() => window.soloInitialGraphicsSaveProof.lifecycle[0]);
    expect(firstLifecycle.active).toBe('1');
    expect(firstLifecycle.raw === expectedRaw, 'lifecycle during initial allocation must not rewrite the checkpoint').toBe(true);

    const fallback = page.getByRole('heading', { name: '3D-Grafik konnte nicht starten' });
    const returnToMenu = page.getByRole('button', { name: 'ZUM HAUPTMENÜ', exact: true });
    await expect(fallback).toBeVisible({ timeout: 40_000 });
    await expect(returnToMenu).toBeFocused();
    await expect(page.getByTestId('run-hud')).toBeHidden();
    await page.evaluate(() => window.soloInitialGraphicsSaveProof.triggerLifecycle('on-failure-screen'));
    await returnToMenu.tap();
    await expect(continueRun).toBeVisible();
    const after = await page.evaluate(() => {
      const proof = window.soloInitialGraphicsSaveProof;
      return { ...proof.snapshot(), lifecycle: proof.lifecycle, saveEvents: proof.saveEvents, readyEvents: proof.readyEvents };
    });
    const lifecycleReceipt = after.lifecycle.map(({ phase, active, raw }) => ({ phase, active, unchanged: raw === expectedRaw }));
    await testInfo.attach('solo-startup-webgl-checkpoint', { body: JSON.stringify({
      lifecycle: lifecycleReceipt, saveEvents: after.saveEvents.length, readyEvents: after.readyEvents.length,
      afterReturnUnchanged: after.raw === expectedRaw,
    }, null, 2), contentType: 'application/json' });
    expect(lifecycleReceipt).toEqual([
      { phase: 'during-allocation-before-failure', active: '1', unchanged: true },
      { phase: 'during-failure-before-cleanup', active: null, unchanged: true },
      { phase: 'on-failure-screen', active: null, unchanged: true },
    ]);
    expect(after.active).toBeNull();
    expect(after.raw === expectedRaw, 'return to menu must not rewrite the checkpoint').toBe(true);
    expect(after.saveEvents).toHaveLength(0);
    expect(after.readyEvents).toHaveLength(0);

    await page.evaluate(() => { window.soloInitialGraphicsSaveProof.allowWebgl = true; });
    await continueRun.tap();
    await expect(page.getByTestId('run-three-host')).toHaveAttribute('data-room-paint-ready-key',
      /^1:11:[0-9]+x[0-9]+$/, { timeout: 60_000 });
    await expect(page.locator('[data-testid^="gift-choice-"]').first()).toBeVisible();
    await expect(fallback).toBeHidden();
  });
});
