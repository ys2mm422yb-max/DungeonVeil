import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { createJiti } = createRequire(import.meta.resolve('vite'))('jiti');
const jiti = createJiti(import.meta.url);
const { GameEngine } = jiti('../src/game/runEngine.ts');
const { synchronizeEquipmentLoadout } = jiti('../src/game/equipmentPlayerRuntimeV4.ts');
const { shouldRestorePendingGift } = jiti('../src/game/runGiftProgression.ts');
const { saveEngineSession } = jiti('../src/game/sessionStore.ts');
const { prepareGiftChoices, applyGiftUpgrade } = jiti('../src/game/giftUpgradeController.ts');
const { loadMetaProgression } = jiti('../src/game/metaProgression.ts');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/solo-equipment/pending-gift.json', import.meta.url), 'utf8'));
const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, String(value)),
  removeItem: key => records.delete(key),
}});
globalThis.window = new EventTarget();
const load = () => JSON.parse(localStorage.getItem('dungeon-veil-save'));
const start = (save, solo = true) => {
  const engine = new GameEngine();
  // Exact mounted Game's authoritative choice preparation when it observes state.
  engine.onStateChange = () => prepareGiftChoices(engine.state);
  engine.continueGame(save, solo ? synchronizeEquipmentLoadout : undefined);
  return engine;
};
const seed = (patch = {}, solo = true) => {
  records.clear();
  const save = { ...fixture.save, ...patch };
  localStorage.setItem('dungeon-veil-save', JSON.stringify(save));
  localStorage.setItem('dungeon-veil-meta', JSON.stringify(fixture.meta));
  return start(save, solo);
};
let engine = seed();
assert.equal(engine.state.status, 'levelup');
assert.equal(engine.state.upgradeChoices.length, 3);
assert.equal(engine.state.player.maxHp, 9999);
assert.equal(engine.state.player.attack, 14);
assert(saveEngineSession(engine));
assert.equal(load().saveReason, 'room-complete');
assert(shouldRestorePendingGift(load()));
for (const reason of ['manual', 'session', 'dungeon-session', 'leave-run', 'equipment-loadout']) {
  assert(engine.saveNow(reason)); assert.equal(load().saveReason, 'room-complete');
}
engine = start(load());
assert.equal(engine.state.status, 'levelup');
assert.equal(engine.state.player.maxHp, 9999);
const choice = engine.state.upgradeChoices.find(k => !['goldCache','veilCache','heal','veilWard'].includes(k));
assert(choice);
assert(applyGiftUpgrade(engine, choice));
assert.equal(load().saveReason, 'ability');
assert(!shouldRestorePendingGift(load()));
assert(!applyGiftUpgrade(engine, choice));
assert(saveEngineSession(engine));
assert.equal(load().saveReason, 'dungeon-session');
engine = start(load());
assert.equal(engine.state.status, 'playing');
assert.equal(engine.state.runSkills[choice], 1);
for (const patch of [
  { floor: 12, chapter: 1, saveReason: 'room-complete' },
  { floor: 1, chapter: 2, saveReason: 'chapter-complete' },
  { floor: 4, chapter: 2, saveReason: 'room-complete' },
  { floor: 11, chapter: 1, saveReason: 'ability' },
  // Do not infer pending gift on damaged history (may have already consumed it).
  { floor: 11, chapter: 1, saveReason: 'dungeon-session' },
]) {
  engine = seed(patch);
  assert.equal(engine.state.status, 'playing');
  assert(saveEngineSession(engine));
  assert.equal(load().saveReason, 'dungeon-session');
  assert(!shouldRestorePendingGift(load()));
}
engine = seed({ floor: 11, chapter: 2 });
assert.equal(engine.state.status, 'levelup');
assert(saveEngineSession(engine));
assert.equal(load().saveReason, 'room-complete');
// Even a legacy engine marked levelup by its existing mounted bridge keeps its old reason.
engine = seed({}, false);
assert.equal(engine.state.status, 'playing');
engine.state.status = 'levelup';
assert(saveEngineSession(engine));
assert.equal(load().saveReason, 'dungeon-session');
engine = seed({ runSkills: { elementalStorm: 1, arrowStorm: 1, veilChain: 1, attack: 3, maxHp: 3, speed: 3, defense: 3, hunterBlessing: 3, vitalSpark: 3 } });
assert(engine.state.upgradeChoices.includes('goldCache'));
assert(saveEngineSession(engine));
engine = start(load());
const gold = loadMetaProgression().gold;
assert(applyGiftUpgrade(engine, 'goldCache'));
assert.equal(loadMetaProgression().gold, gold + 300);
assert(!applyGiftUpgrade(engine, 'goldCache'));
assert(saveEngineSession(engine));
engine = start(load());
assert.equal(engine.state.status, 'playing');
assert(!applyGiftUpgrade(engine, 'goldCache'));
assert.equal(loadMetaProgression().gold, gold + 300);
console.log('Pending Solo gift autosave/reload, consumed instant/persistent rewards, chapter/nonmilestone and legacy controls PASS');
