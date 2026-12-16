import path from 'node:path';
import { test, expect } from '@playwright/test';

const APP_URL = process.env.DUNGEON_VEIL_URL || 'https://ys2mm422yb-max.github.io/DungeonVeil/';
const ROOM_LOADER = '[data-testid="run-room-loading-screen"]';

test('landscape menu guard never announces a fictitious Room 0', async ({ page }, testInfo) => {
  const capture = state => page.screenshot({
    path: path.join(path.dirname(testInfo.outputDir), `autopilot-menu-turn-${state}-${testInfo.project.name}.png`),
  });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  if (process.env.DV_OFFLINE_FIXTURE === '1') {
    const origin = new URL(APP_URL).origin;
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  }
  await page.addInitScript(() => {
    localStorage.setItem('dungeon-veil-language', 'de');
    localStorage.setItem('dungeon-veil-tutorial-completed-v1', '1');
  });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('app-boot-loading-screen')).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId('main-menu-settings-button')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('run-room-loading-screen')).toHaveCount(0);

  const portrait = page.viewportSize();
  expect(portrait.height).toBeGreaterThan(portrait.width);
  await page.evaluate(selector => {
    const history = { sentinel: [], titles: [] };
    const seen = new Set();
    function record() {
      const room = document.querySelector(selector);
      const text = room?.textContent?.replace(/\s+/g,' ').trim();
      if (text && !seen.has(text)) { seen.add(text); history.titles.push(text); }
    }
    const observer = new MutationObserver(record);
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    const onSentinel = event => {
      if (event.detail?.key === 'orientation:blocked') history.sentinel.push(event.detail.floor);
    };
    addEventListener('dungeon-veil-room-preparing', onSentinel);
    window.__dvMenuTurnEvidence = () => {
      record();
      observer.disconnect();
      removeEventListener('dungeon-veil-room-preparing', onSentinel);
      return history;
    };
  }, ROOM_LOADER);

  await page.setViewportSize({ width: portrait.height, height: portrait.width });
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeVisible();
  expect(await page.locator('#root').evaluate(element => element.inert)).toBe(true);
  // Exercise the product's delayed loader, not merely the frame immediately after rotation.
  await page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 1100)));
  await capture('landscape-blocked');
  await page.setViewportSize(portrait);
  await expect(page.getByTestId('portrait-orientation-blocker')).toBeHidden();
  expect(await page.locator('#root').evaluate(element => element.inert)).toBe(false);

  const evidence = await page.evaluate(() => window.__dvMenuTurnEvidence());
  await test.info().attach('room0-menu-turn.json', { body: JSON.stringify({ portrait, ...evidence, pageErrors }), contentType: 'application/json' });
  expect(evidence.sentinel).toContain(0);
  expect(evidence.titles, 'Orientation overlay must never create a room transition in the menu').toEqual([]);
  await page.getByTestId('main-menu-settings-button').tap();
  await expect(page.getByTestId('main-menu-options-panel')).toBeVisible();
  expect(pageErrors).toEqual([]);
  await capture('portrait-options');
});
