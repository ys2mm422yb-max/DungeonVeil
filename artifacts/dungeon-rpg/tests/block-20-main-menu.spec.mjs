import { test, expect } from '@playwright/test';
import { waitForLiveMenuPaint, waitForPaintedCanvas } from './visual-render-readiness.mjs';

const APP_URL = process.env.DUNGEON_VEIL_URL || 'https://ys2mm422yb-max.github.io/DungeonVeil/';
const STANDARD_LOADOUT = Object.freeze({ bow: 'ash-bow', quiver: 'ranger-quiver', armor: 'ranger-cloak' });
const ALTERNATE_LOADOUT = Object.freeze({ bow: 'ember-bow', quiver: 'warden-quiver', armor: 'warden-armor' });
const KNOWN_EQUIPMENT = Object.freeze([...Object.values(STANDARD_LOADOUT), ...Object.values(ALTERNATE_LOADOUT)]);
test.use({ video: 'on' });

const COMPANION_MATRIX = Object.freeze([
  ['single-target', 'veil-lynx'],
  ['critical-support', 'ember-raven'],
  ['shield', 'rune-sentinel'],
  ['loot-comfort', 'lantern-wisp'],
  ['distraction', 'dusk-drake'],
]);

function attachRuntimeMonitor(page) {
  const issues = [];
  const appOrigin = new URL(APP_URL).origin;
  page.on('pageerror', error => issues.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/favicon|supabase.*401|supabase.*403/i.test(text)) return;
    if (/^Failed to load resource:/i.test(text)) return;
    if (/TypeError|ReferenceError|Cannot read|room build failed|failed to initialize|failed to load|module script failed/i.test(text)) issues.push(`console: ${text}`);
  });
  page.on('response', response => {
    if (response.url().startsWith(appOrigin) && response.status() >= 400) issues.push(`http ${response.status()}: ${response.url()}`);
  });
  return issues;
}

async function seedBlock20State(page, { activeCompanion = null, loadout = STANDARD_LOADOUT, quiverVisible = true } = {}) {
  await page.addInitScript(({ companion, companionMatrix, equipment, equipped, showQuiver }) => {
    const marker = 'dungeon-veil-block20-main-menu-seeded-v1';
    if (sessionStorage.getItem(marker) === 'true') return;
    localStorage.clear();
    const owned = Object.fromEntries(equipment.map(id => [id, { level: id === equipped.bow ? 3 : 2, copies: 1 }]));
    const companions = companion
      ? Object.fromEntries(companionMatrix.map(([role]) => [role, { level: role === companion ? 3 : 2, unlockedAt: Date.now() }]))
      : {};
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    localStorage.setItem('dungeon-veil-accessibility-v1', JSON.stringify({ version: 2, contrast: 'standard', textSize: 'standard', updatedAt: Date.now() }));
    localStorage.setItem('dungeon-veil-seen-unlocks-v1', JSON.stringify({
      version: 2,
      initialized: true,
      equipment,
      relics: ['ash-eye', 'marked-claw', 'veil-heart'],
      announcedEquipment: equipment,
      announcedRelics: ['ash-eye', 'marked-claw', 'veil-heart'],
    }));
    localStorage.setItem('dungeon-veil-meta', JSON.stringify({
      version: 4,
      rank: 18,
      xp: 0,
      dust: 2542,
      gold: 15914,
      owned,
      equipped,
      rewardLedger: [],
      currentRunId: '',
    }));
    localStorage.setItem('dungeon-veil-optional-equipment-v1', JSON.stringify({
      version: 1,
      equipped: { quiver: showQuiver },
      updatedAt: Date.now(),
    }));
    localStorage.setItem('dungeon-veil-companion-collection-v5', JSON.stringify({
      version: 1,
      activeId: companion,
      companions,
      updatedAt: Date.now(),
    }));
    localStorage.setItem('dungeon-veil-relics-v2', JSON.stringify({
      version: 2,
      owned: ['ash-eye', 'marked-claw', 'veil-heart'],
      equipped: 'marked-claw',
      consumedHeartRuns: [],
      activatedWorldCoreRuns: [],
      relicMisses: { hunt: 0, boss: 0 },
      crownRunStacks: {},
    }));
    sessionStorage.setItem(marker, 'true');
  }, {
    companion: activeCompanion,
    companionMatrix: COMPANION_MATRIX,
    equipment: KNOWN_EQUIPMENT,
    equipped: loadout,
    showQuiver: quiverVisible,
  });
}

async function gotoMenu(page) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.bringToFront();
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: /Spielen|Play/i }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('unlock-presentation-layer')).toHaveCount(0, { timeout: 30_000 });
}

async function reloadReadyMenu(page) {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.bringToFront();
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: /Spielen|Play/i }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('unlock-presentation-layer')).toHaveCount(0, { timeout: 30_000 });
  return waitForLiveMenuPaint(page);
}

async function assertNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(Math.max(overflow.document, overflow.body) - overflow.viewport, JSON.stringify(overflow)).toBeLessThanOrEqual(4);
}


async function assertCenterHitTarget(locator, label) {
  await expect(locator, `${label} is not visible before hit-test`).toBeVisible({ timeout: 30_000 });
  const diagnostic = await locator.evaluate((element, name) => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    const root = document.getElementById('root');
    return {
      label: name,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      viewport: {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        visualWidth: window.visualViewport?.width ?? null,
        visualHeight: window.visualViewport?.height ?? null,
        visualOffsetTop: window.visualViewport?.offsetTop ?? null,
        visualOffsetLeft: window.visualViewport?.offsetLeft ?? null,
      },
      bodyTop: document.body.getBoundingClientRect().top,
      rootInert: Boolean(root?.inert),
      hitTag: hit?.tagName ?? null,
      hitTestId: hit instanceof HTMLElement ? hit.dataset.testid ?? null : null,
      hitMatches: hit === element || Boolean(hit && element.contains(hit)),
    };
  }, label);
  expect(diagnostic.rootInert, JSON.stringify(diagnostic)).toBe(false);
  expect(diagnostic.hitMatches, JSON.stringify(diagnostic)).toBe(true);
}

async function assertPrimaryMenuHitTargets(page) {
  const targets = [
    ['profile', page.getByTestId('main-menu-profile-badge')],
    ['dust', page.getByTestId('main-menu-dust-button')],
    ['gold', page.getByTestId('main-menu-gold-button')],
    ['settings', page.getByTestId('main-menu-settings-button')],
    ['quests', page.getByTestId('npc-questmaster')],
    ['mail', page.getByTestId('npc-postmaster')],
    ['friends', page.getByTestId('npc-scout')],
    ['guild', page.getByTestId('npc-guildmaster')],
    ['play', page.getByRole('button', { name: /Spielen|Play/i }).first()],
    ['equipment', page.getByRole('button', { name: /Ausrüstung|Equipment/i }).first()],
    ['codex', page.getByRole('button', { name: /Kodex|Codex/i }).first()],
  ];
  for (const [label, locator] of targets) await assertCenterHitTarget(locator, label);
}

async function exerciseDynamicViewportRoundTrip(page) {
  const viewport = page.viewportSize();
  if (!viewport) return;
  const compactHeight = Math.max(viewport.width + 96, viewport.height - 260);
  if (compactHeight >= viewport.height) return;
  await page.setViewportSize({ width: viewport.width, height: compactHeight });
  const compactState = await page.evaluate(() => ({
    rootInert: Boolean(document.getElementById('root')?.inert),
    bodyTop: document.body.getBoundingClientRect().top,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }));
  expect(compactState.rootInert, JSON.stringify(compactState)).toBe(false);
  expect(Math.abs(compactState.bodyTop), JSON.stringify(compactState)).toBeLessThanOrEqual(1);
  expect(compactState.scrollX, JSON.stringify(compactState)).toBe(0);
  expect(compactState.scrollY, JSON.stringify(compactState)).toBe(0);
  await page.setViewportSize(viewport);
  await expect.poll(
    () => page.evaluate(() => Boolean(document.getElementById('root')?.inert)),
    { timeout: 10_000 },
  ).toBe(false);
  await assertPrimaryMenuHitTargets(page);
}

async function capture(page, name, projectName) {
  await assertNoHorizontalOverflow(page);
  await expect(page.getByTestId('unlock-presentation-layer')).toHaveCount(0, { timeout: 20_000 });
  return page.screenshot({ path: `test-results/block20-${name}-${projectName}.png`, fullPage: false });
}

async function updateEquipment(page, loadout, quiverVisible) {
  await page.evaluate(({ equipped, showQuiver }) => {
    const meta = JSON.parse(localStorage.getItem('dungeon-veil-meta') || '{}');
    meta.equipped = equipped;
    meta.owned = {
      ...(meta.owned || {}),
      [equipped.bow]: { level: 3, copies: 1 },
      [equipped.quiver]: { level: 2, copies: 1 },
      [equipped.armor]: { level: 2, copies: 1 },
    };
    localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
    localStorage.setItem('dungeon-veil-optional-equipment-v1', JSON.stringify({
      version: 1,
      equipped: { quiver: showQuiver },
      updatedAt: Date.now(),
    }));
  }, { equipped: loadout, showQuiver: quiverVisible });
}

async function setCompanion(page, activeId) {
  await page.evaluate(({ id, matrix }) => {
    const companions = Object.fromEntries(matrix.map(([role]) => [role, { level: role === id ? 3 : 2, unlockedAt: Date.now() }]));
    localStorage.setItem('dungeon-veil-companion-collection-v5', JSON.stringify({
      version: 1,
      activeId: id,
      companions: id ? companions : {},
      updatedAt: Date.now(),
    }));
    window.dispatchEvent(new CustomEvent('dungeon-veil-companion-collection-v5'));
  }, { id: activeId, matrix: COMPANION_MATRIX });
}

async function rangerDiagnostics(page) {
  return page.evaluate(() => window.__DUNGEON_VEIL_MENU_RANGER__ || null);
}

function expectStableRangerIdle(diagnostics) {
  expect(diagnostics?.animationDriver).toBe('stable-root-idle-v1');
  expect(diagnostics?.stablePoseSource).toBe('Idle_A');
  expect(diagnostics?.skeletalPlayback).toBe('frozen-after-pose-sample');
  expect(diagnostics?.meshPipeline).toBe('baked-static-pose-v1');
  expect(diagnostics?.bakedMeshCount).toBeGreaterThan(0);
  expect(diagnostics?.skinnedMeshCount).toBe(0);
}

async function closeGenericOverlay(page) {
  const close = page.getByRole('button', { name: /SCHLIESSEN|CLOSE/i }).last();
  await expect(close).toBeVisible({ timeout: 20_000 });
  await close.tap();
  await expect(close).toHaveCount(0, { timeout: 20_000 });
}

test('Block 20 preserves animated Ranger, equipment combinations and companion states', async ({ page }, testInfo) => {
  test.setTimeout(360_000);
  const runtimeIssues = attachRuntimeMonitor(page);
  await seedBlock20State(page, { activeCompanion: null });
  await gotoMenu(page);

  const scene = await waitForLiveMenuPaint(page);
  const presentation = page.getByTestId('main-menu-scene-presentation');
  await expect(presentation).toHaveAttribute('data-webgl-state', 'ready');
  await expect(scene).toHaveAttribute('data-companion-species', 'none');
  await expect(page.locator('canvas')).toHaveCount(1);

  const standard = await rangerDiagnostics(page);
  expect(standard?.loadout).toEqual(STANDARD_LOADOUT);
  expect(standard?.visibleEquipment).toMatchObject({ bow: true, quiver: true, armor: true, arrows: 3 });
  expectStableRangerIdle(standard);
  await capture(page, 'no-companion-standard-loadout', testInfo.project.name);

  const firstFrames = Number(await scene.getAttribute('data-animation-frames') || 0);
  const frameA = await capture(page, 'animation-frame-a', testInfo.project.name);
  await expect.poll(
    async () => Number(await scene.getAttribute('data-animation-frames') || 0),
    { timeout: 20_000, intervals: [100, 200, 350, 500, 750] },
  ).toBeGreaterThan(firstFrames);
  const frameB = await capture(page, 'animation-frame-b', testInfo.project.name);
  expect(frameA.equals(frameB), 'Portal, light and Ranger evidence remained pixel-identical while frames advanced').toBe(false);

  const companionFrames = Number(await scene.getAttribute('data-animation-frames') || 0);
  await setCompanion(page, 'critical-support');
  await expect(scene).toHaveAttribute('data-companion-species', 'ember-raven', { timeout: 20_000 });
  await expect.poll(
    async () => Number(await scene.getAttribute('data-animation-frames') || 0),
    { timeout: 20_000, intervals: [100, 200, 350, 500, 750] },
  ).toBeGreaterThan(companionFrames);
  await waitForPaintedCanvas(page, page.getByTestId('live-hybrid-main-menu-canvas'), 60_000);
  await capture(page, 'active-companion-ember-raven', testInfo.project.name);

  await updateEquipment(page, ALTERNATE_LOADOUT, true);
  const alternateScene = await reloadReadyMenu(page);
  await expect(alternateScene).toHaveAttribute('data-companion-species', 'ember-raven');
  const alternate = await rangerDiagnostics(page);
  expect(alternate?.loadout).toEqual(ALTERNATE_LOADOUT);
  expect(alternate?.visibleEquipment).toMatchObject({ bow: true, quiver: true, armor: true, arrows: 3 });
  expectStableRangerIdle(alternate);
  await capture(page, 'alternate-loadout-with-quiver', testInfo.project.name);

  await updateEquipment(page, ALTERNATE_LOADOUT, false);
  await reloadReadyMenu(page);
  const withoutQuiver = await rangerDiagnostics(page);
  expect(withoutQuiver?.loadout).toEqual({ ...ALTERNATE_LOADOUT, quiver: null });
  expect(withoutQuiver?.visibleEquipment).toMatchObject({ bow: true, quiver: false, armor: true, arrows: 0 });
  expectStableRangerIdle(withoutQuiver);
  await capture(page, 'alternate-loadout-without-quiver', testInfo.project.name);

  expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);
});

test('Block 20 genuine touch taps open and close only the intended menu surface', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const runtimeIssues = attachRuntimeMonitor(page);
  await seedBlock20State(page, { activeCompanion: 'single-target' });
  await gotoMenu(page);
  await waitForLiveMenuPaint(page);
  await assertPrimaryMenuHitTargets(page);
  await exerciseDynamicViewportRoundTrip(page);

  await page.getByTestId('main-menu-profile-badge').tap();
  await expect(page.getByTestId('player-profile-panel')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Profil schließen|Close profile/i }).tap();
  await expect(page.getByTestId('player-profile-panel')).toHaveCount(0);

  await page.getByTestId('main-menu-dust-button').tap();
  await expect(page.getByTestId('main-menu-shop-panel')).toBeVisible();
  await expect(page.getByTestId('main-menu-options-panel')).toHaveCount(0);
  await page.getByRole('button', { name: /Shop schließen|Close shop/i }).tap();
  await expect(page.getByTestId('main-menu-shop-panel')).toHaveCount(0);

  await page.getByTestId('main-menu-settings-button').tap();
  await expect(page.getByTestId('main-menu-options-panel')).toBeVisible();
  await expect(page.getByTestId('main-menu-shop-panel')).toHaveCount(0);
  await page.getByRole('button', { name: /Optionsmenü schließen|Close options menu/i }).tap();
  await expect(page.getByTestId('main-menu-options-panel')).toHaveCount(0);

  const socialRoutes = [
    ['npc-questmaster', /Aktive Aufträge|Active Quests/i],
    ['npc-postmaster', /Nachrichten aus dem Schleier|Messages from the Veil/i],
    ['npc-scout', /Gefährten im Schleier|Companions in the Veil/i],
  ];
  for (const [testId, visibleText] of socialRoutes) {
    await page.getByTestId(testId).tap();
    await expect(page.getByText(visibleText).first()).toBeVisible({ timeout: 30_000 });
    await closeGenericOverlay(page);
  }

  await page.getByTestId('npc-guildmaster').tap();
  await expect(page.getByTestId('guild-social-panel')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('guild-close-button').tap();
  await expect(page.getByTestId('guild-social-panel')).toHaveCount(0, { timeout: 20_000 });

  await capture(page, 'touch-navigation-returned-to-menu', testInfo.project.name);
  await expect(page.locator('canvas')).toHaveCount(1);
  expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);
});

test('Block 20 recovers one live canvas after WebGL loss and keeps reduced-motion static', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const runtimeIssues = attachRuntimeMonitor(page);
  await seedBlock20State(page, { activeCompanion: 'shield' });
  await gotoMenu(page);
  await waitForLiveMenuPaint(page);

  const presentation = page.getByTestId('main-menu-scene-presentation');
  await expect(presentation).toHaveAttribute('data-webgl-context-contract', 'captured-loss-remount-recovery');
  await expect(presentation).toHaveAttribute('data-webgl-state', 'ready');
  await expect(page.locator('canvas')).toHaveCount(1);
  await capture(page, 'webgl-before-loss', testInfo.project.name);

  const loss = await page.getByTestId('live-hybrid-main-menu-canvas').evaluate(canvas => {
    const lost = new Event('webglcontextlost', { bubbles: true, cancelable: true });
    const dispatchAccepted = canvas.dispatchEvent(lost);
    const restored = new Event('webglcontextrestored', { bubbles: true, cancelable: false });
    canvas.dispatchEvent(restored);
    return { defaultPrevented: lost.defaultPrevented, dispatchAccepted };
  });
  expect(loss.defaultPrevented || loss.dispatchAccepted === false).toBe(true);

  await expect(presentation).toHaveAttribute('data-webgl-recoveries', '1', { timeout: 30_000 });
  await expect(presentation).toHaveAttribute('data-renderer-generation', '1', { timeout: 30_000 });
  await expect(presentation).toHaveAttribute('data-webgl-state', 'ready', { timeout: 60_000 });
  await expect(page.locator('canvas')).toHaveCount(1, { timeout: 60_000 });
  await waitForPaintedCanvas(page, page.getByTestId('live-hybrid-main-menu-canvas'), 60_000);
  await capture(page, 'webgl-after-recovery', testInfo.project.name);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(presentation).toHaveAttribute('data-reduced-motion-active', 'true', { timeout: 20_000 });
  await expect(presentation).toHaveAttribute('data-webgl-state', 'reduced-motion');
  await expect(page.getByTestId('main-menu-reduced-motion-fallback')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await capture(page, 'reduced-motion-static', testInfo.project.name);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(presentation).toHaveAttribute('data-reduced-motion-active', 'false', { timeout: 20_000 });
  await expect(presentation).toHaveAttribute('data-webgl-state', 'ready', { timeout: 60_000 });
  await expect(page.locator('canvas')).toHaveCount(1, { timeout: 60_000 });
  await waitForPaintedCanvas(page, page.getByTestId('live-hybrid-main-menu-canvas'), 60_000);

  expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);
});


test('Block 20 installed iPhone menu preserves portrait and touch through lifecycle', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'webkit' || (page.viewportSize()?.width ?? 0) >= 600,
    'iPhone WebKit installed-mode contract (not a native compositor test)');
  test.setTimeout(300_000);
  const runtimeIssues = attachRuntimeMonitor(page);
  await seedBlock20State(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    const calls = [];
    Object.defineProperty(window, '__dvTestPortraitLocks', { value: calls });
    const orientation = new EventTarget();
    Object.defineProperty(screen, 'orientation', { configurable: true, value: orientation });
    Object.defineProperty(orientation, 'lock', {
      configurable: true,
      async value(mode) {
        calls.push(mode);
        if (mode === 'portrait-primary') throw new DOMException('Test fallback', 'NotSupportedError');
      },
    });
  });
  const assertLockCalls = async expected => {
    await expect.poll(() => page.evaluate(() => window.__dvTestPortraitLocks)).toEqual(expected);
  };
  const entry = await gotoInstalledEntry();
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"][content="black-translucent" i]')).toHaveCount(0);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  expect(entry.ok()).toBe(true);
  const lockSequence = ['portrait-primary', 'portrait'];
  await assertLockCalls(lockSequence);
  // Deterministic simulation of the browser foreground event, not real OS suspend.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await assertLockCalls([...lockSequence, ...lockSequence]);

  const portrait = page.viewportSize();
  await page.setViewportSize({ width: portrait.height, height: portrait.width });
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeVisible();
  await expect.poll(() => page.locator('#root').evaluate(element => element.inert)).toBe(true);
  await page.setViewportSize(portrait);
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeHidden();
  await expect.poll(() => page.locator('#root').evaluate(element => element.inert)).toBe(false);
  const restoredProfile = page.getByTestId('main-menu-profile-badge');
  await assertCenterHitTarget(restoredProfile, 'profile after portrait recovery');
  await restoredProfile.tap();
  await expect(page.getByTestId('player-profile-panel')).toBeVisible();
  await page.getByRole('button', { name: /Profil schließen|Close profile/i }).tap();
  await expect(page.getByTestId('player-profile-panel')).toHaveCount(0);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await assertLockCalls(lockSequence);
  await assertNoHorizontalOverflow(page);
  const surfaces = [
    ['main-menu-profile-badge', 'player-profile-panel', /Profil schließen|Close profile/i],
    ['main-menu-dust-button', 'main-menu-shop-panel', /Shop schließen|Close shop/i],
    ['main-menu-gold-button', 'main-menu-shop-panel', /Shop schließen|Close shop/i],
    ['main-menu-settings-button', 'main-menu-options-panel', /Optionsmenü schließen|Close options menu/i],
  ];
  for (const [buttonId, panelId, closeName] of surfaces) {
    const button = page.getByTestId(buttonId);
    await assertCenterHitTarget(button, buttonId);
    await button.tap();
    await expect(page.getByTestId(panelId)).toBeVisible();
    if (panelId === 'main-menu-options-panel') {
      const toggle = page.getByTestId('standalone-display-diagnostic-toggle');
      const report = page.getByTestId('standalone-display-diagnostic-values');
      await expect(report).toBeHidden();
      await toggle.tap();
      const heights = await page.evaluate(() => [window.innerHeight, window.visualViewport?.height, document.documentElement.clientHeight]
        .map(height => height === undefined ? '–' : Math.round(height * 10) / 10).join(' / '));
      await expect(report).toContainText('Innen / Sichtbar / Dokument ' + heights);
      await expect(report).toContainText(/Bundle index-[a-z0-9_-]+\.js · DPR [0-9.]+/i);
      await expect(report).toContainText('Keine Daten werden gesendet.');
      await capture(page, 'standalone-display-diagnostic', testInfo.project.name);
      await toggle.tap();
      await expect(report).toBeHidden();
    }
    await page.getByRole('button', { name: closeName }).tap();
    await expect(page.getByTestId(panelId)).toHaveCount(0);
  }
  expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);

  async function gotoInstalledEntry() {
    const response = await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    expect(response).not.toBeNull();
    await page.bringToFront();
    await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
    return response;
  }
});


test('Block 20 upper-menu comparison is reversible and isolated to tall installed phones', async ({ page, browserName }, testInfo) => {
  const phoneWebKit = browserName === 'webkit' && page.viewportSize().width < 600;
  if (phoneWebKit) await page.setViewportSize({ width: 390, height: 844 });
  const size = page.viewportSize();
  const runtimeIssues = attachRuntimeMonitor(page);
  await seedBlock20State(page);
  await page.addInitScript(installed => {
    Object.defineProperty(navigator, 'standalone', {
      configurable: true, get: () => installed && sessionStorage.getItem('dv-test-block20-ordinary-safari') !== '1',
    });
  }, browserName === 'webkit');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  const locate = id => page.getByTestId('main-menu-' + id);
  const title = page.locator('header h1').filter({ hasText: 'DUNGEON VEIL' });
  const profile = locate('profile-badge');
  const settings = locate('settings-button');
  const dust = locate('dust-button');
  const gold = locate('gold-button');
  const stack = locate('control-stack');
  const rect = async locator => {
    await expect(locator).toBeVisible();
    return locator.boundingBox();
  };
  const geometry = async () => {
    await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
    return Promise.all([profile, settings, dust, gold, title, stack, page.locator('#root')].map(rect));
  };
  const openOptions = async () => {
    await assertCenterHitTarget(settings, 'settings');
    await settings.tap();
    await expect(locate('options-panel')).toBeVisible();
  };
  const closeOptions = () => page.getByRole('button', { name: 'Optionsmenü schließen' }).tap();
  const openDiagnostic = () => page.getByTestId('standalone-display-diagnostic-toggle').tap();
  const preview = page.getByTestId('standalone-display-header-preview');
  const first = await geometry();
  await openOptions();
  if (browserName === 'webkit') await openDiagnostic();
  if (!phoneWebKit) {
    await expect(preview).toBeHidden();
    await closeOptions();
    expect(await geometry()).toEqual(first);
    expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);
    return;
  }
  await expect(preview).toHaveAttribute('aria-pressed', 'true');
  await preview.tap();
  await expect(locate('options-panel')).toBeHidden();
  const before = await geometry();
  await openOptions();
  await openDiagnostic();
  await expect(preview).toHaveAttribute('aria-pressed', 'false');
  await preview.tap();
  await expect(locate('options-panel')).toBeHidden();
  const after = await geometry();
  expect(after).toEqual(first);
  for (let i = 0; i < 4; i++) {
    expect(after[i]).toEqual({ ...before[i], y: before[i].y + 33 });
  }
  expect(after[4].y - (after[0].y + after[0].height)).toBeGreaterThanOrEqual(8);
  expect(after.slice(5)).toEqual(before.slice(5));
  await assertNoHorizontalOverflow(page);
  await capture(page, 'standalone-header-comparison-shifted', testInfo.project.name);

  for (const [locator, panelId, closeName] of [
    [profile, 'player-profile-panel', 'Profil schließen'],
    [dust, 'main-menu-shop-panel', 'Shop schließen'],
    [gold, 'main-menu-shop-panel', 'Shop schließen'],
  ]) {
    await assertCenterHitTarget(locator, panelId);
    await locator.tap();
    await expect(page.getByTestId(panelId)).toBeVisible();
    await page.getByRole('button', { name: closeName }).tap();
  }
  await page.setViewportSize({ width: size.width, height: 730 });
  expect((await rect(profile)).y).toBe(before[0].y);
  await openOptions();
  await openDiagnostic();
  await expect(preview).toBeHidden();
  await closeOptions();
  await page.setViewportSize({ width: size.height, height: size.width });
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeVisible();
  await page.setViewportSize(size);
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeHidden();
  expect(await geometry()).toEqual(after);

  await openOptions();
  await openDiagnostic();
  await expect(preview).toHaveAttribute('aria-pressed', 'true');
  await preview.tap();
  expect(await geometry()).toEqual(before);
  await capture(page, 'standalone-header-comparison-original', testInfo.project.name);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(geometry).toEqual(first);
  await openOptions();
  await openDiagnostic();
  await expect(preview).toHaveAttribute('aria-pressed', 'true');
  await closeOptions();

  await page.evaluate(() => { sessionStorage.setItem('dv-test-block20-ordinary-safari', '1'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(geometry).toEqual(before);
  expect(await page.evaluate(() => navigator.standalone)).toBe(false);
  await openOptions();
  await expect(page.getByTestId('standalone-display-diagnostic-toggle')).toBeHidden();
  await expect(preview).toBeHidden();
  await closeOptions();
  expect(await geometry()).toEqual(before);
  expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);
});

test('Block 20 Settings header and back button clear the portrait top safe area', async ({ page, browserName }, testInfo) => {
  const simulatedInset = browserName === 'webkit' && page.viewportSize().width < 600 ? 47 : 0;
  if (simulatedInset) await page.setViewportSize({ width: 390, height: 797 });
  const appOrigin = new URL(APP_URL).origin;
  // Browser emulation has no hardware inset. Substitute just the CSS env value
  // on the app's own sheets and test the rendered controls, not iOS compositing.
  const emulateTopInset = async route => {
    const response = await route.fetch();
    const sheet = await response.text();
    await route.fulfill({ response, body: sheet.replace(/env\(safe-area-inset-top(?:,\s*0px)?\)/g, `${simulatedInset}px`) });
  };
  if (simulatedInset) await page.route(url => url.origin === appOrigin && url.pathname.endsWith('.css'), emulateTopInset);
  const runtimeIssues = attachRuntimeMonitor(page);
  await seedBlock20State(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoMenu(page);
  const oldViewport = await page.locator('#root').boundingBox();
  await page.getByTestId('main-menu-settings-button').tap();
  await page.getByTestId('main-menu-options-panel').getByRole('button', { name: 'Einstellungen' }).tap();
  const heading = page.getByRole('heading', { name: 'Einstellungen' });
  const back = page.getByRole('button', { name: 'Zurück', exact: true });
  await expect(heading).toBeVisible();
  expect((await back.boundingBox()).y).toBe(Math.max(24, simulatedInset + 12));
  expect((await heading.boundingBox()).y).toBeGreaterThanOrEqual(simulatedInset + 12);
  await expect(page.getByTestId('contrast-mode-standard')).toBeInViewport();
  const lowerSetting = page.getByTestId('joystick-mode-floating');
  await lowerSetting.scrollIntoViewIfNeeded();
  await expect(lowerSetting).toBeInViewport();
  await capture(page, 'settings-safe-top', testInfo.project.name);
  await back.tap();
  await expect(heading).toHaveCount(0);
  expect(await page.locator('#root').boundingBox()).toEqual(oldViewport);
  expect(runtimeIssues, runtimeIssues.join('\n')).toEqual([]);
});
