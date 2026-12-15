import { test, expect } from '@playwright/test';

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
