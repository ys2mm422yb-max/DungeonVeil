import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { createJiti } = createRequire(import.meta.resolve('vite'))('jiti');
const jiti = createJiti(import.meta.url);
const { GameEngine } = jiti('../src/game/runEngine.ts');
const { loadGame } = jiti('../src/game/saveManager.ts');
const { synchronizeEquipmentLoadout } = jiti('../src/game/equipmentPlayerRuntimeV4.ts');
const { equipMetaItem, equipmentCombatModifiers } = jiti('../src/game/metaProgression.ts');
const { upgradeMetaItemBalanced } = jiti('../src/game/equipmentUpgradeEconomy.ts');
const { setOptionalEquipmentSlotEquipped, isOptionalEquipmentSlotEquipped } = jiti('../src/game/optionalEquipmentState.ts');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/solo-equipment/later-restart.json', import.meta.url), 'utf8'));
const records = new Map();
let denySaveWrite = false;
let denyQuiverWrite = false;
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => {
    if (denySaveWrite && key === 'dungeon-veil-save') throw new Error('test storage write declined');
    if (denyQuiverWrite && key === 'dungeon-veil-optional-equipment-v1') throw new Error('test optional setting write declined');
    records.set(key, String(value));
  },
} });
globalThis.window = new EventTarget();

function seed() {
  records.clear();
  const meta = structuredClone(fixture.meta);
  meta.gold = 20000; meta.dust = 2000;
  meta.owned['ash-bow'] = { level: 1, copies: 4 };
  meta.owned['ember-bow'] = { level: 1, copies: 0 };
  localStorage.setItem('dungeon-veil-save', JSON.stringify(fixture.save));
  localStorage.setItem('dungeon-veil-meta', JSON.stringify(meta));
}
function resume() {
  const engine = new GameEngine();
  engine.continueGame(loadGame(), synchronizeEquipmentLoadout);
  return engine;
}

seed();
const old = equipmentCombatModifiers().attackFlat;
equipMetaItem('ember-bow');
const expectedAfterSwap = fixture.save.attack + equipmentCombatModifiers().attackFlat - old;
const swapped = resume();
const actualAfterSwap = swapped.state.player.attack;
equipMetaItem('ash-bow');
synchronizeEquipmentLoadout(swapped);

seed();
const upgradedMeta = upgradeMetaItemBalanced('ash-bow', () => 0);
assert.equal(upgradedMeta.owned['ash-bow'].level, 2);
const expectedAfterUpgrade = fixture.save.attack + equipmentCombatModifiers().attackFlat - old;
const upgraded = resume();
const actual = [actualAfterSwap, swapped.state.player.attack, upgraded.state.player.attack];
const expected = [expectedAfterSwap, fixture.save.attack, expectedAfterUpgrade];
console.log(JSON.stringify({ actual, expected }));
assert.deepEqual(actual, expected);

seed();
setOptionalEquipmentSlotEquipped('quiver', false);
const withoutQuiver = resume();
assert.equal(withoutQuiver.state.player.attackRange, 520);
setOptionalEquipmentSlotEquipped('quiver', true);
synchronizeEquipmentLoadout(withoutQuiver);
assert.equal(withoutQuiver.state.player.attackRange, 560);
assert.equal(withoutQuiver.state.player.attack, fixture.save.attack);
console.log('quiver 560 → 520 → 560 without changing attack');

seed();
denySaveWrite = true;
assert.equal(equipMetaItem('ember-bow').equipped.bow, 'ash-bow');
assert.equal(upgradeMetaItemBalanced('ash-bow', () => 0).owned['ash-bow'].level, 1);
assert.equal(setOptionalEquipmentSlotEquipped('quiver', false).equipped.quiver, true);
denySaveWrite = false;
assert.equal(isOptionalEquipmentSlotEquipped('quiver'), true);
assert.equal(resume().state.player.attack, fixture.save.attack);
console.log('failed checkpoint write leaves item, upgrade, quiver and attack intact');

seed();
const events = [];
window.addEventListener('dungeon-veil-optional-equipment-changed', event => events.push(event.detail.equipped.quiver));
denyQuiverWrite = true;
const reported = setOptionalEquipmentSlotEquipped('quiver', false).equipped.quiver;
denyQuiverWrite = false;
assert.ok(loadGame().legacyLoadoutDeltaAnchor, 'checkpoint write succeeded before optional-state write failed');
const actualAfterFailure = [reported, isOptionalEquipmentSlotEquipped('quiver'), resume().state.player.attackRange, ...events];
console.log(JSON.stringify({ actualAfterFailure, expected: [true, true, 560] }));
assert.deepEqual(actualAfterFailure, [true, true, 560]);
assert.equal(setOptionalEquipmentSlotEquipped('quiver', false).equipped.quiver, false);
assert.deepEqual(events, [false]);
assert.equal(resume().state.player.attackRange, 520);
