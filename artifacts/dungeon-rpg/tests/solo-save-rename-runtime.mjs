import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { createJiti } = createRequire(import.meta.resolve('vite'))('jiti');

const jiti = createJiti(import.meta.url);
const { renameSavedPlayerName } = jiti('../src/game/saveManager.ts');
const { GameEngine } = jiti('../src/game/runEngine.ts');
const { shouldRestorePendingGift } = jiti('../src/game/runGiftProgression.ts');
const { synchronizeEquipmentLoadout } = jiti('../src/game/equipmentPlayerRuntimeV4.ts');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/solo-equipment/pending-gift.json', import.meta.url), 'utf8'));
const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => records.set(key, String(value)),
} });

const failures = [];
for (const checkpoint of [
  { saveReason: 'room-complete', chapter: 1, floor: 11, pending: true },
  { saveReason: 'chapter-complete', chapter: 2, floor: 1, pending: false },
]) {
  const { pending, ...location } = checkpoint;
  const prior = { ...fixture.save, ...location };
  localStorage.setItem('dungeon-veil-save', JSON.stringify(prior));
  localStorage.setItem('dungeon-veil-meta', JSON.stringify(fixture.meta));
  const result = renameSavedPlayerName('Verifier Test');
  const persisted = JSON.parse(localStorage.getItem('dungeon-veil-save'));
  const engine = new GameEngine();
  engine.continueGame(persisted, synchronizeEquipmentLoadout);
  const actual = { name: result.playerName, checkpoint: persisted.saveReason,
    pending: shouldRestorePendingGift(persisted), hp: engine.state.player.maxHp, attack: engine.state.player.attack };
  const expected = { name: 'Verifier Test', checkpoint: prior.saveReason, pending, hp: prior.maxHp, attack: prior.attack };
  console.log(JSON.stringify({ actual, expected }));
  try { assert.deepEqual(actual, expected); } catch (error) { failures.push(error.message); }
}
assert.deepEqual(failures, []);
