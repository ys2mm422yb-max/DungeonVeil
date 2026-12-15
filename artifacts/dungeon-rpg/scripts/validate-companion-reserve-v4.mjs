#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import assertStrict from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const read = relative => readFile(new URL(relative, import.meta.url), 'utf8');
const [balance, reserve, collection, selection, runtime, scene, readability, chip, management, profileSummary, stage, equipment, ownProfile, publicProfile, spectatorStage, duo, worldBoss, progression] = await Promise.all([
  read('../src/game/buildBalanceV4.ts'),
  read('../src/game/companionReserveV4.ts'),
  read('../src/game/companionCollectionV5.ts'),
  read('../src/game/companionSelectionV4.ts'),
  read('../src/components/CompanionRuntimeBridge.tsx'),
  read('../src/components/CompanionScene3D.tsx'),
  read('../src/components/companionVisualReadability3D.ts'),
  read('../src/components/CompanionStatusChip.tsx'),
  read('../src/components/CompanionManagementPanel.tsx'),
  read('../src/components/CompanionProfileSummary.tsx'),
  read('../src/components/CombatStage.tsx'),
  read('../src/components/screens/VeilChamberScreenV4.tsx'),
  read('../src/components/PlayerProfilePanel.tsx'),
  read('../src/components/PlayerProfileCard.tsx'),
  read('../src/components/SpectatorPlaybackStage.tsx'),
  read('../src/game/coopDuoBalanceV4.ts'),
  read('../src/components/WorldBossBattleScreenV4.tsx'),
  read('./ten-item-relic-grind-simulator.mjs'),
]);
const assert = (condition, message) => { if (!condition) throw new Error(`Companion collection V5: ${message}`); };

assert(balance.includes('maxVisiblePerPlayer: 1') && balance.includes('duoVisibleCap: 2'), 'solo or Duo visible cap missing');
assert(balance.includes('projectileBudgetPerCompanion: 2') && balance.includes('particleBudgetPerCompanion: 12') && balance.includes('aiUpdatesPerSecond: 10'), 'performance budgets missing');
assert(balance.includes('blocksPlayers: false') && balance.includes('reviveTarget: false'), 'collision or revive contract unsafe');
assert(reserve.includes("'single-target' | 'critical-support' | 'shield' | 'loot-comfort' | 'distraction'"), 'five bounded companion roles are incomplete');
assert(reserve.includes('blocksEnemies: false') && reserve.includes('reviveTarget: false'), 'companions can block or revive');
assert(reserve.includes('perOwner.has(companion.ownerPlayerId)') && reserve.includes('duoVisibleCap'), 'one companion per owner or Duo cap not enforced');
assert(reserve.includes('companionDamageAttributionV4') && worldBoss.includes('WORLD_BOSS_BALANCE_V4'), 'damage attribution reserve missing');
assert(duo.includes('DUO_MOBILE_ENEMY_CAP') && balance.includes('duoVisibleCap: 2'), 'Duo mobile reserve not bounded');

for (const species of ['veil-lynx', 'ember-raven', 'rune-sentinel', 'lantern-wisp', 'dusk-drake']) {
  assert(collection.includes(`'${species}'`), `distinct ${species} definition missing`);
}
for (const chapter of [2, 4, 6, 8, 10]) assert(collection.includes(`unlockChapter: ${chapter}`), `chapter ${chapter} companion find missing`);
assert(collection.includes('COMPANION_MAX_LEVEL_V5 = 5') && collection.includes('COMPANION_UPGRADE_COSTS_V5') && collection.includes('upgradeCompanionV5'), 'five-level dust upgrade path missing');
assert(collection.includes('unlockCompanionV5') && collection.includes('selectCompanionV5') && collection.includes('activeId: null'), 'locked collection or explicit pre-run selection missing');
assert(collection.includes('companionEffectivePowerV5') && collection.includes('companionAttackIntervalV5'), 'level power or attack cadence scaling missing');

assert(selection.includes('COMPANION_COLLECTION_STORAGE_KEY') && selection.includes('selectCompanionV5'), 'legacy selection compatibility is not routed through the collection');
assert(stage.includes('activeCompanionV5') && stage.includes('captured once') && !stage.includes('saveCompanionRoleV4') && !stage.includes('changeCompanionRole'), 'run companion is not frozen before combat');
assert(chip.includes("import './companionVisualReadability3D'") && chip.includes('read-only-companion-status') && chip.includes('pointer-events-none') && !chip.includes('nextCompanionRoleV4') && !chip.includes('onRoleChange'), 'readability install or read-only in-run status is missing');

assert(runtime.includes('data-basic-attacks="true"') && runtime.includes('data-basic-attack-count="0"') && runtime.includes('basicAttackCountRef.current += 1') && runtime.includes('companionAttackIntervalV5') && runtime.includes('localCompanionOrigin'), 'every companion does not produce measurable visible paced basic attacks');
assert(runtime.includes('data-selection="pre-run-frozen"') && runtime.includes('data-level={level}') && runtime.includes('companionEffectivePowerV5'), 'runtime level or frozen selection diagnostics missing');
assert(runtime.includes("activeRole === 'shield'") && runtime.includes("activeRole === 'loot-comfort'") && runtime.includes("activeRole === 'distraction'"), 'role-specific guard, collection or distraction effects missing');
assert(runtime.includes('data-revive-target="false"') && runtime.includes('data-blocks-players="false"') && runtime.includes('data-blocks-enemies="false"'), 'runtime collision or revive diagnostics unsafe');

assert(scene.includes('data-model-source="procedural-distinct-companion-v5"') && scene.includes('data-animation-source="articulated-locomotion-and-attacks"'), 'distinct animated scene contract missing');
for (const part of ['VeilLynxLeg', 'EmberRavenWing', 'RuneSentinelLeg', 'LanternWispShard', 'DuskDrakeWing']) {
  assert(scene.includes(part), `articulated ${part} rig missing`);
}
assert(scene.includes('CompanionV5AttackTrail') && scene.includes('CompanionV5AttackRing') && scene.includes('triggerAction(detail?.kind'), 'visible attack trail or action event binding missing');
assert(scene.includes('maxSpeed = 5.8 + binding.level * 0.42') && scene.includes('speed > 0.025'), 'bounded locomotion speed contract is missing');
assert(scene.includes('COMPANION_MOVEMENT_PROFILES_V5'), 'role-aware companion movement profiles are missing');
const movementProfileKeys = {
  'single-target': "'single-target':",
  'critical-support': "'critical-support':",
  shield: 'shield:',
  'loot-comfort': "'loot-comfort':",
  distraction: 'distraction:',
};
for (const [role, profileKey] of Object.entries(movementProfileKeys)) {
  assert(scene.includes(profileKey), `movement profile for ${role} is missing`);
}
assert(scene.includes('roamRadius') && scene.includes('minPlayerDistance') && scene.includes('leashRadius'), 'bounded roam, player separation or leash contract is missing');
assert(scene.includes('movementTarget') && scene.includes('roamPhase'), 'independent companion target selection is missing');
assert(scene.includes('isWalkable('), 'movement targets do not reject non-walkable map tiles');
assert(scene.includes('collidesWithRoomProp('), 'movement targets do not reject visible room-prop colliders');
assert(scene.includes('movementPathBlockedByRoomProp('), 'movement path does not reject visible room-prop blockers');
assert(scene.includes('acceleration') && scene.includes('deceleration'), 'role movement profiles do not define acceleration/deceleration');
assert(scene.includes('velocityX') && scene.includes('velocityZ'), 'smooth companion velocity state is missing');
assert(scene.includes("matchMedia('(prefers-reduced-motion: reduce)')"), 'Reduced Motion does not follow the browser/OS motion preference');
assert(scene.includes('REDUCED_MOTION_ROAM_SCALE = 0.58'), 'Reduced Motion decorative roam scaling is missing or changed unexpectedly');
assert(scene.includes('REDUCED_MOTION_REPLAN_SCALE = 2.2'), 'Reduced Motion replan throttling is missing or changed unexpectedly');
assert(scene.includes('effectiveRoamRadius') && scene.includes('effectiveReplanMs'), 'Reduced Motion is not applied to decorative target radius and replanning');
assert(scene.includes('profile.leashRadius'), 'Reduced Motion must preserve the hard leash rather than replacing it');
assert(scene.includes('profile.minPlayerDistance'), 'Reduced Motion must preserve minimum player separation');
assert(scene.includes('data-reduced-motion={PREFERS_REDUCED_MOTION'), 'scene marker does not expose Reduced Motion mode for runtime evidence');
assert(scene.includes('data-follow-placement="role-aware-roam"') && scene.includes("marker.dataset.followPlacement = 'role-aware-roam'"), 'runtime does not advertise role-aware free movement');
assert(!scene.includes("marker.dataset.followPlacement = 'inward-side'"), 'legacy fixed inward-side formation is still active');
assert(scene.includes('data-shared-renderer="true"') && scene.includes('data-extra-canvas="false"') && scene.includes('THREE.Object3D.prototype.add'), 'companion renderer must reuse the active run scene');
assert(readability.includes('root.scale.multiplyScalar(IS_MOBILE ? 1.34 : 1.2)') && readability.includes("light.name = 'CompanionReadabilityLightV5'") && readability.includes("core.name = 'CompanionReadabilityCoreV5'"), 'dark-room companion scale, local light or readable core is missing');
assert(readability.includes('companionOnlyLight = true') && readability.includes('material.emissiveIntensity') && readability.includes('node.frustumCulled = false'), 'bounded companion-only readability treatment is incomplete');

assert(management.includes('BEGLEITER-SAMMLUNG') && management.includes('FUND BEANSPRUCHEN') && management.includes('upgradeCompanionV5'), 'collection UI lacks finds or upgrades');
assert(management.includes('data-selection-surface="pre-run-only"') && management.includes('COMPANION_MAX_LEVEL_V5') && management.includes('SCHLEIERSTAUB'), 'pre-run-only level UI missing');
assert(management.includes('companionCanBeFoundV5') && management.includes('selectCompanionV5') && management.includes('unlockCompanionV5'), 'locked find and selection controls missing');
assert(equipment.includes("type ChamberTab = EquipmentTab | 'relic' | 'companion'") && equipment.includes('equipment-companion-section') && equipment.includes('<CompanionManagementPanel'), 'companion collection is not consolidated inside equipment');
assert(profileSummary.includes('COMPANION_DEFINITIONS_V5') && profileSummary.includes('data-companion-level') && !profileSummary.includes('companion-reserve-count') && !profileSummary.includes('4 / 4'), 'profiles still show fake tactic reserves');
assert(ownProfile.includes('own-player-profile-companion') && publicProfile.includes('public-player-profile-companion'), 'profile companion surfaces missing');
assert(spectatorStage.includes('<CompanionScene3D') || spectatorStage.includes('spectator-companion-contract'), 'spectator companion integration missing');

const hasSimulatorReserve = progression.includes('requiredWithoutCompanion: true')
  && ((progression.includes('average: 1.10') && progression.includes('maximum: 1.12'))
    || progression.includes('average: COMPANION_RESERVE_V4.averageEffectivePower'));
assert(hasSimulatorReserve, 'base-game completeness reserve missing');
console.log(JSON.stringify({ companions: 5, firstFindChapter: 2, maxLevel: 5, preRunSelection: true, inRunSwitching: false, basicAttacks: true, articulatedMotion: true, freeRoleAwareMovement: true, readableInDarkRooms: true, soloCap: 1, duoCap: 2, aiHz: 10, sharedRunRenderer: true }, null, 2));
const root = fileURLToPath(new URL('../', import.meta.url));
const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
try {
  const { GameEngine } = await server.ssrLoadModule('/src/game/runEngine.ts');
  const reserveModule = await server.ssrLoadModule('/src/game/companionReserveV4.ts');
  const shootAtPrimary = (lethal, withSecondTarget = true, multishot = false) => {
    const engine = new GameEngine();
    engine.spawnRoom();
    const [primary, second] = engine.state.enemies;
    assertStrict.ok(primary && second, 'Fresh room must have two enemies for the target identity contract');
    const { player } = engine.state;
    const px = player.x + 16;
    const py = player.y + 16;
    Object.assign(primary, { x: px - primary.width / 2, y: py - primary.height / 2 - 60, hp: lethal ? 1 : 300 });
    Object.assign(second, { x: px + 60 - second.width / 2, y: py - second.height / 2 - 100, hp: 300 });
    engine.state.enemies = withSecondTarget ? [primary, second] : [primary];
    if (multishot) engine.state.runSkills.multishot = 1;
    // Isolate target choice from room geometry; the browser test covers draw and release.
    engine.shotPathBlocked = () => false;
    const shotAt = performance.now() + 10;
    engine.autoShoot(shotAt);
    assertStrict.equal(player.lastAttackTime, shotAt, 'The real engine must fire a shot');
    assertStrict.equal(player.lastAttackTargetId, primary.id, 'Record the actual primary target of that arrow, even if it dies');
    assertStrict.equal(primary.hp <= 0, lethal, 'Validate that the fixture crosses the intended kill boundary');
    return { engine, player, enemies: engine.state.enemies, primary, second, shotAt };
  };

  const lethal = shootAtPrimary(true);
  const resolveTarget = reserveModule.resolveCompanionCriticalTargetV4;
  assertStrict.equal(typeof resolveTarget, 'function', 'Use the shared runtime Khar target resolver');
  assert(runtime.includes('resolveCompanionCriticalTargetV4(state.player.lastAttackTargetId, state.enemies)'), 'Khar must use the tested resolver and actual bow target');
  assertStrict.equal(resolveTarget(lethal.player.lastAttackTargetId, lethal.enemies), undefined, 'Do not mark a corpse or retarget to the healthy second enemy');
  assertStrict.equal(lethal.second.hp, 300, 'The arrow must not damage the unrelated control enemy');

  const lone = shootAtPrimary(true, false);
  assertStrict.equal(resolveTarget(lone.player.lastAttackTargetId, lone.enemies), undefined, 'Last-enemy kill cannot emit a critical support target');
  const alive = shootAtPrimary(false);
  assertStrict.equal(resolveTarget(alive.player.lastAttackTargetId, [alive.second, alive.primary]), alive.primary, 'The actual target wins after the enemy list reorders');
  assertStrict.equal(resolveTarget(alive.player.lastAttackTargetId, [alive.second]), undefined, 'Never fall back when the target is removed');
  assertStrict.equal(resolveTarget(alive.player.lastAttackTargetId, [{ ...alive.primary, isDead: true }, alive.second]), undefined, 'Death flag blocks expired visual actors even with positive HP');
  assertStrict.equal(resolveTarget(undefined, alive.enemies), undefined, 'No confirmed arrow target means no support');
  const multi = shootAtPrimary(true, true, true);
  assertStrict.ok(multi.second.hp > 0 && multi.second.hp < 300, 'Multishot secondary must actually be hit and survive');
  assertStrict.equal(resolveTarget(multi.player.lastAttackTargetId, multi.enemies), undefined, 'Multishot must not substitute a surviving secondary for a dead primary');
  multi.engine.autoShoot(multi.shotAt + 1);
  assertStrict.equal(multi.player.lastAttackTime, multi.shotAt + 1, 'Latest shot must replace the old timestamp');
  assertStrict.equal(resolveTarget(multi.player.lastAttackTargetId, multi.enemies), multi.second, 'Latest shot owns the support target');

  const realDateNow = Date.now;
  try {
    // Force the collision boundary without publishing test-only clock behavior.
    Date.now = () => 1_800_000_000_000;
    const restart = shootAtPrimary(false);
    const targetId = restart.primary.id;
    restart.engine.saveNow = () => true; // Persistence is outside this engine-only fixture.
    restart.engine.restartCurrentRoom();
    assertStrict.ok(restart.engine.state.enemies.some(enemy => enemy.id === targetId), 'The fixture must exercise same-ID respawn within one millisecond');
    assertStrict.equal(restart.player.lastAttackTime, restart.shotAt, 'Restart preserves the shared animation and proc timestamp contract');
    assertStrict.equal(resolveTarget(restart.player.lastAttackTargetId, restart.engine.state.enemies), undefined, 'Restart must not carry a pending shot into a respawned target');
  } finally {
    Date.now = realDateNow;
  }
  console.log('Khar arrow target: live, lethal, last enemy, reordered, removed and expired target scenarios passed.');
} finally {
  await server.close();
}

console.log('Companion collection V5 passed: rare unlocks, dust upgrades, fixed run selection, free role-aware movement and five distinct readable animated allies are present.');
