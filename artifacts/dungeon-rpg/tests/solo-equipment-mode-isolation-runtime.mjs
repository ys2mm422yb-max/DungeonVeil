import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { createJiti } = createRequire(import.meta.resolve('vite'))('jiti');
const jiti = createJiti(import.meta.url);
const { GameEngine } = jiti('../src/game/runEngine.ts');
const { equipmentCombatModifiers } = jiti('../src/game/metaProgression.ts');
const { createEquipmentRuntimeBalanceState, updateEquipmentRuntimeBalance } = jiti('../src/game/equipmentRuntimeBalance.ts');
const { synchronizeEquipmentLoadout } = jiti('../src/game/equipmentPlayerRuntimeV4.ts');
const { save, meta } = JSON.parse(readFileSync(new URL('./fixtures/solo-equipment/later-restart.json', import.meta.url), 'utf8'));
const records = new Map([['dungeon-veil-meta', JSON.stringify(meta)]]);
globalThis.localStorage = { getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, String(value)) };
globalThis.window = new EventTarget();
globalThis.fetch = () => { throw new Error('Offline test must not make any network request'); };

const bonuses = equipmentCombatModifiers();
const stats = engine => [engine.state.player.maxHp, engine.state.player.attack, engine.state.player.defense];
const stored = [save.maxHp, save.attack, save.defense];
const legacyOnlineTotals = [save.maxHp + bonuses.maxHp, save.attack + bonuses.attackFlat, save.defense + bonuses.defense];

const world = new GameEngine();
// The world boss forwards saved Solo metadata, but shares the default engine entry.
const worldSave = { ...save, floor: 50, hp: save.maxHp, equipmentV4Applied: true,
  appliedEquipmentStats: { maxHp: bonuses.maxHp, attackFlat: bonuses.attackFlat, defense: bonuses.defense, attackRange: bonuses.attackRange } };
world.continueGame(worldSave);
updateEquipmentRuntimeBalance(world, createEquipmentRuntimeBalanceState());
assert.deepEqual(stats(world), legacyOnlineTotals, 'Do not change established World Boss equipment totals in a Solo-only PR');

const duo = new GameEngine();
duo.continueGame({ ...save, saveReason: 'duo-rejoin', equipmentV4Applied: undefined, appliedEquipmentStats: undefined });
updateEquipmentRuntimeBalance(duo, createEquipmentRuntimeBalanceState());
assert.deepEqual(stats(duo), legacyOnlineTotals, 'Duo rejoin starts unchanged');
duo.restartCurrentRoom();
assert.deepEqual(stats(duo), stored, 'Duo restart must not persist the extra rejoin bonus');

const solo = new GameEngine();
solo.continueGame(worldSave, synchronizeEquipmentLoadout);
assert.deepEqual(stats(solo), stored, 'Solo resume does not apply the same bonus twice');
solo.restartCurrentRoom();
assert.deepEqual(stats(solo), stored, 'Solo restart preserves the legitimate original bonus');
solo.continueGame({ ...save, saveReason: 'duo-rejoin', equipmentV4Applied: undefined, appliedEquipmentStats: undefined });
assert.equal(solo.usesSoloEquipmentReconciliation, false, 'A reused Solo engine explicitly resets scope on Duo rejoin');
updateEquipmentRuntimeBalance(solo, createEquipmentRuntimeBalanceState());
assert.deepEqual(stats(solo), legacyOnlineTotals, 'Reused engine follows legacy Duo entry');
solo.restartCurrentRoom();
assert.deepEqual(stats(solo), stored, 'Reused engine follows unchanged Duo restart');
solo.startNewGame('Solo mode switch fixture', 'archer', 'solo');
assert.equal(solo.usesSoloEquipmentReconciliation, true);
solo.startNewGame('Duo mode switch fixture', 'archer');
assert.equal(solo.usesSoloEquipmentReconciliation, false, 'Fresh Duo also resets the mode');
assert.equal(JSON.parse(localStorage.getItem('dungeon-veil-save')).equipmentV4Applied, undefined);

console.log('Solo-only loadout contract: World Boss totals and Duo restart unchanged; Solo reconciles once.');
