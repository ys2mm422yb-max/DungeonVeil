import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { installPendingGiftEvidence, captureSettledGift, forceRealPendingGiftWatchdogReload, assertSelectedGiftReload } from './solo-gift-hosted-evidence.mjs';

// Captured from local test sessions of b655001c before equipment-version stamps
// existed. The later room fixtures used accelerated combat, so their relative
// saved totals are deliberate. No personal save, profile or cloud session.
const variants = [
  { id: 'fresh-restart', floor: 1, reason: 'restart-room', hp: 118, attack: 14, pending: false },
  { id: 'old-renamed', fixtureId: 'later-restart', floor: 11, reason: 'player-name-change', hp: 9999, attack: 14, pending: false },
  { id: 'later-restart', floor: 11, reason: 'restart-room', hp: 9999, attack: 14, pending: false },
  { id: 'pending-gift', floor: 11, reason: 'room-complete', hp: 9999, attack: 14, pending: true },
];

for (const variant of variants) {
  test(`legacy Solo save keeps correct equipment: ${variant.id}`, async ({ page }, testInfo) => {
    const { save, meta } = JSON.parse(readFileSync(new URL(`./fixtures/solo-equipment/${variant.fixtureId ?? variant.id}.json`, import.meta.url), 'utf8'));
    if (variant.id === 'old-renamed') Object.assign(save, { hp: 17, saveReason: variant.reason });
    expect(save).toMatchObject({ saveVersion: 5, floor: variant.floor, saveReason: variant.reason });
    expect(save.equipmentV4Applied).toBeUndefined();
    const errors = [];
    let pendingReceipt,pendingTraffic;
    if (variant.pending) test.setTimeout(240_000);
    page.on('pageerror', err => errors.push(err.message));
    if (variant.pending) pendingTraffic = await installPendingGiftEvidence(page,{save,meta});
    else await page.addInitScript(({ save, meta }) => {
      localStorage.setItem('dungeon-veil-language', 'de');
      localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
      localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
      localStorage.setItem('dungeon-veil-save', JSON.stringify(save));
      sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    }, { save, meta });
    await page.goto('./', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
    await page.getByRole('button', { name: /Fortsetzen/ }).first().tap();
    const hud = page.getByTestId('run-hud');
    const readTotals = () => page.evaluate(() => JSON.parse(localStorage.getItem('dungeon-veil-save')));
    let key;
    let hp = variant.hp;
    let attack = variant.attack;
    let defense = save.defense;

    if (variant.pending) {
      const offer = page.locator('[data-testid^="gift-choice-"]:not([data-testid="gift-choice-heal"]):not([data-testid="gift-choice-veilCache"]):not([data-testid="gift-choice-goldCache"])').first();
      await expect(offer).toBeVisible({ timeout: 60_000 });
      const observed = await page.evaluate(() => window.__dungeonVeilRuntimeEvidence.snapshot());
      expect.soft(observed.maxHp, 'pending gift must not have applied the same worn gear again').toBe(hp);
      const initial = await captureSettledGift(page,testInfo,'pending-gift.png');
      const ownerRecovery = process.env.GITHUB_WORKFLOW === 'Product Autopilot QA'
        ? await forceRealPendingGiftWatchdogReload(page,testInfo,offer,save,{sameDocumentRecovery:true}) : null;
      const recovery = await forceRealPendingGiftWatchdogReload(page,testInfo,offer,save);
      pendingReceipt = {initial,ownerRecovery,recovery};
      key = (await offer.getAttribute('data-testid')).slice('gift-choice-'.length);
      // Stat gifts may change totals; the legacy snapshot must not. The runtime
      // reports the chosen rank, and the canonical deltas are asserted below.
      if (key === 'maxHp') hp += 20;
      if (key === 'attack') attack += 2;
      if (key === 'defense') defense += 1;
      await offer.tap();
      await expect(page.locator('[data-testid^="gift-choice-"]').first()).toBeHidden();
    }
    await expect(hud).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState), { timeout: 60_000 }).toBe('ready');
    await expect(page.getByTestId('run-health-panel')).toContainText(`RAUM ${variant.floor}/100`);
    await page.screenshot({ path: testInfo.outputPath('resumed.png'), scale: 'css' });
    if (variant.pending) {
      const expectedTotals = {maxHp:hp,attack,defense,attackRange:560,floor:variant.floor,
        runSkills:{...save.runSkills,[key]:1}};
      const selected = await assertSelectedGiftReload(page,testInfo,expectedTotals);
      await testInfo.attach('pending-gift-watchdog-reload-exactly-once', {
        body:JSON.stringify({ ...pendingReceipt, selected, traffic:pendingTraffic }),contentType:'application/json'
      });
    }
    await page.getByTestId('run-pause-control').tap();
    await page.getByRole('button', { name: 'ZUM HAUPTMENÜ', exact: true }).tap();
    await expect(hud).toBeHidden();
    const result = await readTotals();
    expect(result).toMatchObject({ maxHp: hp, attack, defense, attackRange: 560, floor: variant.floor, runSkills: key ? { ...save.runSkills, [key]: 1 } : save.runSkills });
    if (variant.pending) expect(pendingTraffic.unexpected).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('legacy Solo applies menu equipment change across reload before Continue', async ({ page }, testInfo) => {
  const { save, meta } = JSON.parse(readFileSync(new URL('./fixtures/solo-equipment/later-restart.json', import.meta.url), 'utf8'));
  expect(save).toMatchObject({ saveVersion: 5, floor: 11, saveReason: 'restart-room', maxHp: 9999, attack: 14 });
  expect(save.equipmentV4Applied).toBeUndefined();
  meta.owned['ash-bow'] = { level: 1, copies: 4 };
  meta.owned['ember-bow'] = { level: 1, copies: 0 };
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(({ save, meta }) => {
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    if (sessionStorage.getItem('solo-legacy-menu-fixture-set')) return;
    sessionStorage.setItem('solo-legacy-menu-fixture-set', '1');
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
    localStorage.setItem('dungeon-veil-save', JSON.stringify(save));
  }, { save, meta });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByTestId('main-menu-equipment-navigation').getByRole('button').tap();
  const ember = page.getByRole('button', { name: /Glutbogen/ }).first();
  await ember.tap();
  const equip = page.getByTestId('equipment-equip-button');
  await expect(equip).toHaveText('AUSRÜSTEN');
  await equip.tap();
  await expect(equip).toHaveText('AKTIV');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('dungeon-veil-meta')).equipped.bow)).toBe('ember-bow');
  await page.screenshot({ path: testInfo.outputPath('ember-equipped.png'), scale: 'css' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: /Fortsetzen/ }).first().tap();
  const hud = page.getByTestId('run-hud');
  await expect(hud).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState), { timeout: 60_000 }).toBe('ready');
  await expect(page.getByTestId('run-health-panel')).toContainText('RAUM 11/100');
  await page.screenshot({ path: testInfo.outputPath('resume-after-ember.png'), scale: 'css' });
  await page.getByTestId('run-pause-control').tap();
  await page.getByRole('button', { name: 'ZUM HAUPTMENÜ', exact: true }).tap();
  await expect(hud).toBeHidden();
  const result = await page.evaluate(() => JSON.parse(localStorage.getItem('dungeon-veil-save')));
  expect(result).toMatchObject({ floor: 11, maxHp: 9999, attack: 12, defense: save.defense, attackRange: 560, runSkills: save.runSkills });
  expect(errors).toEqual([]);
});

test('legacy Solo keeps quiver equipped if the optional-state write fails', async ({ page }, testInfo) => {
  const { save, meta } = JSON.parse(readFileSync(new URL('./fixtures/solo-equipment/later-restart.json', import.meta.url), 'utf8'));
  expect(save).toMatchObject({ saveVersion: 5, floor: 11, attackRange: 560 });
  expect(save.equipmentV4Applied).toBeUndefined();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(({ save, meta }) => {
    sessionStorage.setItem('dungeon-veil-runtime-evidence-v1', '1');
    if (sessionStorage.getItem('solo-quiver-fixture-set')) return;
    sessionStorage.setItem('solo-quiver-fixture-set', '1');
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
    localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
    localStorage.setItem('dungeon-veil-save', JSON.stringify(save));
    window.quiverWriteProbe = { blocked: true, attempts: 0, events: [] };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key === 'dungeon-veil-optional-equipment-v1' && window.quiverWriteProbe.blocked) {
        window.quiverWriteProbe.attempts++;
        throw new DOMException('Test optional state quota failure', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    };
    addEventListener('dungeon-veil-optional-equipment-changed', event => window.quiverWriteProbe.events.push(event.detail.equipped.quiver));
  }, { save, meta });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByTestId('main-menu-equipment-navigation').getByRole('button').tap();
  await page.getByTestId('equipment-category-tabs').getByRole('button', { name: /Köcher/i }).tap();
  const unequip = page.getByTestId('equipment-unequip-button');
  await expect(unequip).toHaveText('ABLEGEN');
  await unequip.tap();
  await expect.poll(() => page.evaluate(() => window.quiverWriteProbe.attempts)).toBe(1);
  const observe = () => page.evaluate(() => ({
    events: window.quiverWriteProbe.events,
    stored: JSON.parse(localStorage.getItem('dungeon-veil-optional-equipment-v1'))?.equipped.quiver ?? true,
    anchor: Boolean(JSON.parse(localStorage.getItem('dungeon-veil-save')).legacyLoadoutDeltaAnchor),
  }));
  expect.soft(await observe()).toEqual({ events: [], stored: true, anchor: true });
  await page.screenshot({ path: testInfo.outputPath('quiver-after-failed-write.png'), scale: 'css' });
  await expect(unequip).toHaveText('ABLEGEN', { timeout: 3_000 });

  await page.evaluate(() => { window.quiverWriteProbe.blocked = false; });
  await unequip.tap();
  await expect(page.getByTestId('equipment-equip-button')).toHaveText('AUSRÜSTEN');
  expect(await observe()).toEqual({ events: [false], stored: false, anchor: true });
  await page.screenshot({ path: testInfo.outputPath('quiver-after-successful-write.png'), scale: 'css' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: /Fortsetzen/ }).first().tap();
  await expect(page.getByTestId('run-hud')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.dungeonVeilRoomBuildState), { timeout: 60_000 }).toBe('ready');
  await page.screenshot({ path: testInfo.outputPath('resumed-without-quiver.png'), scale: 'css' });
  await page.getByTestId('run-pause-control').tap();
  await page.getByRole('button', { name: 'ZUM HAUPTMENÜ', exact: true }).tap();
  await expect(page.getByTestId('run-hud')).toBeHidden();
  const result = await page.evaluate(() => JSON.parse(localStorage.getItem('dungeon-veil-save')));
  expect(result).toMatchObject({ floor: 11, maxHp: 9999, attack: 14, defense: save.defense, attackRange: 520, runSkills: save.runSkills });
  expect(errors).toEqual([]);
});
