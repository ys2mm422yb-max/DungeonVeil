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
