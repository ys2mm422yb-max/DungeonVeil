import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const files = {
  entry: await readFile(new URL('../src/components/WorldBossBattleScreen.tsx', import.meta.url), 'utf8'),
  battle: await readFile(new URL('../src/components/WorldBossBattleScreenV4.tsx', import.meta.url), 'utf8'),
  balance: await readFile(new URL('../src/game/buildBalanceV4.ts', import.meta.url), 'utf8'),
  proxyStage: await readFile(new URL('../src/components/WorldBossLiteStage.tsx', import.meta.url), 'utf8'),
  combatBand: await readFile(new URL('../src/components/WorldBossCombatBandStage.tsx', import.meta.url), 'utf8'),
  diagnostics: await readFile(new URL('../src/components/WorldBossRuntimeDiagnostics.tsx', import.meta.url), 'utf8'),
  arenaGuard: await readFile(new URL('../src/components/WorldBossMobileArenaGuard.tsx', import.meta.url), 'utf8'),
  cohesiveStage: await readFile(new URL('../src/components/WorldBossCohesiveStage.tsx', import.meta.url), 'utf8'),
  aggressiveStage: await readFile(new URL('../src/components/WorldBossAggressiveStage.tsx', import.meta.url), 'utf8'),
  stage: await readFile(new URL('../src/components/WorldBossPerspectiveStage.tsx', import.meta.url), 'utf8'),
  bossRig: await readFile(new URL('../src/components/worldBossMobileVisual3D.ts', import.meta.url), 'utf8'),
  joystick: await readFile(new URL('../src/components/VirtualJoystick.tsx', import.meta.url), 'utf8'),
  engine: await readFile(new URL('../src/game/runEngine.ts', import.meta.url), 'utf8'),
  vite: await readFile(new URL('../vite.config.ts', import.meta.url), 'utf8'),
  localThreeAudit: await readFile(new URL('./validate-local-three-runtime.mjs', import.meta.url), 'utf8'),
  browserConfig: await readFile(new URL('../playwright.regression.config.mjs', import.meta.url), 'utf8'),
  browserTest: await readFile(new URL('../tests/worldboss-block1.spec.mjs', import.meta.url), 'utf8'),
};
const dragon = await readFile(new URL('../public/assets/3d/Dragon.fbx', import.meta.url));
const dragonHeader = dragon.subarray(0, 64).toString('utf8');

const hasCanonicalHealth = files.battle.includes('boss.maxHp = WORLD_BOSS_BALANCE_V4.health');
const hasRotationHealthExpression = files.battle.includes('WORLD_BOSS_BALANCE_V4.health * profile.combat.healthMultiplier');
const hasRotationScaledHealth = hasRotationHealthExpression
  && files.battle.includes('boss.maxHp = health')
  && files.battle.includes('boss.hp = health');
const hasMobileFramePacing = files.stage.includes('if (!IS_MOBILE || qualityLevel === 0) return 0;')
  && files.stage.includes('return qualityLevel >= 2 ? 42 : 33;');
const hasMobileResolutionCap = files.stage.includes("return Math.min(ratio, IS_ANDROID ? 0.76 : 0.9)")
  && files.stage.includes('if (qualityLevel >= 2) return IS_ANDROID ? 0.56 : 0.64;')
  && files.stage.includes('if (qualityLevel >= 1) return IS_ANDROID ? 0.66 : 0.76;');

const checks = [
  [files.entry.includes("export { WorldBossBattleScreen } from './WorldBossBattleScreenV4';"), 'public battle entry is not routed through the canonical V4 controller'],
  [files.battle.includes('import { WorldBossLiteStage }') && files.battle.includes('<WorldBossLiteStage'), 'V4 battle screen is not using the dedicated world-boss stage'],
  [files.battle.includes('WORLD_BOSS_BALANCE_V4.timeLimitSeconds * 1000') && files.balance.includes('timeLimitSeconds: 150'), '150-second V4 attempt contract is missing'],
  [(hasCanonicalHealth || hasRotationScaledHealth) && files.balance.includes('health: 118000'), '118,000 HP V4 boss baseline or rotation-scaled health contract is missing'],
  [files.battle.includes('createEquipmentRuntimeBalanceState') && files.battle.includes('updateEquipmentRuntimeBalance(engine, equipmentRuntime)'), 'world boss does not apply current equipment, critical, speed and defense runtime'],
  [files.battle.includes('Math.round(localDamage)') && !files.battle.includes('localDamage * 6'), 'world-boss submission still distorts confirmed local damage'],
  [files.battle.includes('WORLD_BOSS_BALANCE_V4.balanceSeason') && files.balance.includes("balanceSeason: 'equipment-v4-s1'"), 'world-boss balance season is not visible/versioned'],
  [files.proxyStage.includes('WorldBossCombatBandStage as WorldBossLiteStage') && files.combatBand.includes('<WorldBossCohesiveStage') && files.combatBand.includes('<WorldBossMobileArenaGuard'), 'world-boss stage routing or arena guard is broken'],
  [files.arenaGuard.includes("WORLD_BOSS_ARENA_BOUNDARY_CONTRACT = 'visible-walkable-interior-v3'")
    && files.arenaGuard.includes('WORLD_BOSS_ARENA_HALF_WIDTH_TILES = 6.25')
    && files.arenaGuard.includes('WORLD_BOSS_ARENA_HALF_HEIGHT_TILES = 11.25')
    && files.arenaGuard.includes('Math.min(WORLD_BOSS_ARENA_HALF_WIDTH_TILES, mapHalfWidth)')
    && files.arenaGuard.includes('Math.min(WORLD_BOSS_ARENA_HALF_HEIGHT_TILES, mapHalfHeight)')
    && files.arenaGuard.includes('clampEntity(player')
    && files.arenaGuard.includes('clampEntity(boss')
    && !files.arenaGuard.includes('PHONE_ARENA_HALF_WIDTH_TILES')
    && !files.arenaGuard.includes('PHONE_ARENA_HALF_HEIGHT_TILES'), 'world-boss movement does not use the expanded camera-visible arena'],
  [files.cohesiveStage.includes('WorldBossAggressiveStage as WorldBossCohesiveStage') && files.aggressiveStage.includes('<WorldBossPerspectiveStage'), 'cohesive stage does not route through the aggressive controller'],
  [files.aggressiveStage.includes("const RELEASE_DELAY_MS = 320;") && files.aggressiveStage.includes("type AttackKind = 'breath' | 'claw' | 'slam'") && files.aggressiveStage.includes('const BREATH_HIT_RADIUS = 76;') && files.aggressiveStage.includes('const CLAW_RANGE = 158;') && files.aggressiveStage.includes('const SLAM_RANGE = 205;') && files.aggressiveStage.includes('boss-shot-breath-') && files.aggressiveStage.includes('boss-claw-impact-') && files.aggressiveStage.includes('boss-slam-impact-'), 'world-boss three-attack controller is missing or shares one generic hit profile'],
  [!files.stage.includes('buildKayKitDungeonRoom') && !files.stage.includes('buildKayKitRoomTheme') && !files.stage.includes('floor_tile_large.gltf'), 'generic high-call dungeon shell or repeated floor models remain'],
  [files.stage.includes("root.name = 'AshKingLowCostKayKitHall'") && files.stage.includes("lower.name = 'AshKingRaisedDais'") && files.stage.includes("'VeilGateArch'"), 'curated KayKit hall is missing'],
  [files.stage.includes('new THREE.CanvasTexture(canvas)') && files.stage.includes('new THREE.PlaneGeometry(24, 32, 1, 1)') && files.stage.includes("floor.name = 'AshKingDetailedSingleFloor'"), 'single detailed stone floor is missing'],
  [files.stage.includes('const MAX_PROJECTILES = IS_MOBILE ? 3 : 8;') && files.stage.includes('const EMBER_COUNT = IS_MOBILE ? 6 : 20;'), 'mobile effect budgets are too high'],
  [hasMobileFramePacing && hasMobileResolutionCap, 'mobile frame pacing or resolution is not performance safe'],
  [files.stage.includes('fps < 24 ? 2 : fps < 44') && files.stage.includes('IS_MOBILE ? 60 : 0'), 'adaptive 60-fps-first ladder is missing'],
  [files.stage.includes('camera.fov = phonePortrait ? 58') && files.stage.includes('cameraDistance = phonePortrait ? 23.6') && files.stage.includes('data-camera="calm-perspective-camera"'), 'calm phone-safe camera is missing'],
  [files.stage.includes('new THREE.CircleGeometry(1, 24)') && !files.stage.includes('new THREE.RingGeometry'), 'neon ring telegraphs remain'],
  [dragon.byteLength > 100_000 && dragonHeader.includes('Kaydara FBX Binary'), 'original Dragon.fbx is missing, incomplete or not a binary FBX'],
  [files.bossRig.includes("const DRAGON_ASSET_PATH = 'assets/3d/Dragon.fbx'") && files.bossRig.includes("root.name = 'VeilDragonWorldBoss'") && files.bossRig.includes("visual.name = 'DungeonVeilBlackDragon'") && files.bossRig.includes("dungeonVeilBossVisual = 'original-black-fbx-dragon'"), 'original black imported dragon identity is missing'],
  [files.bossRig.includes("cache: 'no-store'") && files.bossRig.includes('validatedFbxBuffer') && files.bossRig.includes('new FBXLoader().parse(buffer, basePath)') && files.bossRig.includes('DRAGON_ASSET_REVISION'), 'dragon asset loading is not protected from stale PWA cache, HTML fallbacks or wrong paths'],
  [files.bossRig.includes('attempt <= attempts') && files.bossRig.includes('dragonUrlCandidates()') && files.bossRig.includes('for (const url of urls)') && files.bossRig.includes('attempts = 3'), 'dragon model loading lacks bounded retries across safe URL candidates'],
  [!files.bossRig.includes('worldBossFallbackDragon3D') && !files.bossRig.includes('procedural-dragon-fallback') && !files.bossRig.includes('createWorldBossFallbackDragonRig'), 'red procedural dragon fallback remains active'],
  [!files.bossRig.includes('0x6f3b2c') && !files.bossRig.includes("emissive.set(0x120302)") && !files.bossRig.includes('.color.lerp('), 'original dragon materials are still being recolored red or brown'],
  [files.bossRig.includes('createNeutralLoadFailureRig') && files.bossRig.includes("dungeonVeilBossVisual = 'load-error-no-fallback'") && files.bossRig.includes('return createNeutralLoadFailureRig(THREE, error);'), 'permanent dragon loading failure still replaces the boss with another figure'],
  [files.bossRig.includes('getWorldBossLoadedVisual') && files.bossRig.includes('dungeonVeilDragonBounds') && files.bossRig.includes('width: final.size.x') && files.bossRig.includes('minY: final.bounds.min.y'), 'original dragon runtime identity or normalized bounds are not measurable'],
  [files.battle.includes('worldboss-dragon-loading') && files.battle.includes('worldboss-dragon-load-error') && files.battle.includes('SICHER ZURÜCK') && files.combatBand.includes('getWorldBossLoadFailure'), 'neutral dragon loading and safe failure UI are missing'],
  [files.vite.includes("'examples/jsm/loaders/FBXLoader.js'") && files.vite.includes("'examples/jsm/libs/fflate.module.js'") && files.vite.includes("'examples/jsm/curves/NURBSCurve.js'") && files.vite.includes("'examples/jsm/curves/NURBSUtils.js'"), 'local Three.js runtime does not ship the FBX loader dependency graph'],
  [files.localThreeAudit.includes("'assets/vendor/three/examples/jsm/loaders/FBXLoader.js', 100_000") && files.localThreeAudit.includes("'assets/vendor/three/examples/jsm/libs/fflate.module.js', 20_000"), 'built FBX runtime files are not size-validated'],
  [files.bossRig.includes('leftWing') && files.bossRig.includes('rightWing') && files.bossRig.includes('tailNodes') && files.bossRig.includes('attackRemaining'), 'original dragon procedural motion is incomplete'],
  [files.stage.includes("shadow.name = 'AshKingGroundShadow'") && files.stage.includes('bossRig.root.scale.setScalar(2.0'), 'dominant boss presentation is missing'],
  [files.stage.includes('antialias: !IS_MOBILE') && files.stage.includes('renderer.shadowMap.enabled = !IS_MOBILE'), 'mobile-safe renderer policy is missing'],
  [files.battle.includes('const TIMER_PAINT_MS = 250;') && files.battle.includes('if (!readyRef.current || loadErrorRef.current)'), 'timer throttling or ready/load gate is missing'],
  [files.battle.includes('function prepareArena') && files.battle.includes('edge ? TileType.WALL : TileType.FLOOR') && files.battle.includes('engine.ignoreRoomPropCollisions = true;'), 'world-boss arena still uses invisible room-50 collision props'],
  [files.battle.includes('data-input-contract="stable-ref-v2"') && files.battle.includes("phaseRef.current !== 'fighting'") && files.battle.includes("engine.state.status = 'playing';") && files.battle.includes('const move = useCallback') && files.battle.includes('}, []);'), 'world-boss input bridge still depends on stale React render state'],
  [files.joystick.includes('onPointerMove={floating ? undefined : moveCapturedPointer}') && files.joystick.includes('onPointerUp={floating ? undefined : endCapturedPointer}') && files.joystick.includes('onPointerCancel={floating ? undefined : endCapturedPointer}') && files.joystick.includes('data-pointer-contract="captured-local-and-window"'), 'joystick lacks direct captured pointer handling for iPad WebKit'],
  [files.joystick.includes('knobTransform(next.x, next.y)') && files.joystick.includes("touchAction: 'none'") && files.joystick.includes("overscrollBehavior: 'contain'"), 'joystick transform or touch-scroll isolation is not stable'],
  [files.engine.includes('ignoreRoomPropCollisions = false;') && files.engine.includes('!this.ignoreRoomPropCollisions && shotBlockedByRoomProp') && files.engine.includes('return !this.ignoreRoomPropCollisions && collidesWithRoomProp'), 'engine collision bypass is missing or affects normal rooms'],
  [files.stage.includes("slot.material.color.set('#d8b77a')") && files.stage.includes('const breathGeometry') && files.stage.includes("const breathShot = effect.id.startsWith('boss-shot-breath-')") && files.stage.includes('slot.breath.visible = true'), 'dedicated directional dragon breath or neutral player arrows are missing'],
  [files.stage.includes('ownedTextures.forEach') && files.stage.includes('renderer?.forceContextLoss?.()'), 'renderer or texture cleanup is incomplete'],
  [files.combatBand.includes('<WorldBossRuntimeDiagnostics')
    && files.diagnostics.includes('getWorldBossLoadedVisual')
    && files.diagnostics.includes('dataset.mapWidth')
    && files.diagnostics.includes('dataset.mapHeight')
    && files.diagnostics.includes('dataset.arenaBoundaryContract')
    && files.diagnostics.includes('movement-dash-open-arena-v3')
    && files.diagnostics.includes('__dungeonVeilWorldBossMovementProbe')
    && files.diagnostics.includes('movementProbeActive')
    && files.diagnostics.includes('Number.MAX_SAFE_INTEGER'), 'world-boss runtime diagnostics do not expose an isolated, invulnerable movement probe and original-dragon geometry'],
  [files.browserConfig.includes('worldboss-block1')
    && files.browserTest.includes("data-contract', 'movement-dash-open-arena-v3'")
    && files.browserTest.includes("data-arena-boundary-contract', 'visible-walkable-interior-v3'")
    && files.browserTest.includes("data-half-width-tiles', '6.25'")
    && files.browserTest.includes("data-half-height-tiles', '11.25'")
    && files.browserTest.includes('resetMovementProbe')
    && files.browserTest.includes('driveMovementProbe')
    && files.browserTest.includes('toBeGreaterThan(205)')
    && files.browserTest.includes('toBeGreaterThan(35)')
    && files.browserTest.includes('toBeLessThan(5)')
    && files.browserTest.includes("new PointerEvent('pointerdown'")
    && files.browserTest.includes('FBXLoader.js'), 'four-device browser regression does not prove real touch integration, isolated expanded-arena travel, direct cardinal paths and dash'],
];

const failed = checks.filter(([ok]) => !ok).map(([, message]) => message);
if (failed.length) {
  console.error(`World-boss performance audit failed with ${failed.length} error(s):`);
  failed.forEach(message => console.error(`  - ${message}`));
  process.exit(1);
}


// Real engine regression: the dedicated World Boss controller, not the shared
// Room 50 attack scheduler, owns this one boss. All normal engine modes retain attacks.
const { createJiti } = createRequire(import.meta.resolve('vite'))('jiti');
const jiti = createJiti(import.meta.url, { fsCache: false });
const { GameEngine } = jiti('../src/game/runEngine.ts');
const { TileType } = jiti('../src/game/dungeon.ts');
const seedEngine = new GameEngine();
const save = {
  playerName: 'World Boss owner audit', playerClass: 'archer', floor: 50, chapter: 1,
  level: 1, xp: 0, hp: 120, maxHp: 120, attack: 12, defense: 2, speed: 170,
  attackRange: 520, skillRange: 160, killCount: 0, worldX: 0, worldY: 0,
  dungeonEntranceX: 0, dungeonEntranceY: 0, playerX: 0, playerY: 0,
  inDungeon: false, overworldMap: seedEngine.state.map, savedAt: 1, runSkills: {},
};
function prepareBoss(engine, solo = false) {
  engine.continueGame(save, solo ? () => {} : undefined);
  const state = engine.state;
  const boss = state.enemies.find(enemy => enemy.enemyType === 'boss');
  assert.ok(boss, 'Room 50 boss fixture missing');
  state.enemies = [boss];
  for (let y = 1; y < state.map.height - 1; y++) {
    for (let x = 1; x < state.map.width - 1; x++) state.map.tiles[y][x] = TileType.FLOOR;
  }
  engine.ignoreRoomPropCollisions = true;
  Object.assign(state.player, { x: 400, y: 450, attackCooldown: 100000, invincibleUntil: 0 });
  Object.assign(boss, { x: 400 + boss.width / 2 - 16, y: 360, spawnTime: 0, nextAttackTime: 0, speed: 0, attack: 27 });
  return boss;
}
function sampleGenericAttacks(engine, start = 1000, end = 3600) {
  const ids = new Set();
  for (let t = start; t <= end; t += 50) {
    engine.update(t);
    for (const effect of [...engine.state.effects, ...engine.state.damageNumbers]) {
      if (/^(?:telegraph-|boss-shot-50-|hit-\d)/.test(effect.id)) ids.add(effect.id);
    }
  }
  return { hp: engine.state.player.hp, ids: [...ids] };
}
function assertOrdinaryAttack(result, name) {
  assert.ok(result.hp < 120 && result.ids.some(id => id.startsWith('telegraph-')) &&
    result.ids.some(id => id.startsWith('hit-')), name + ': ordinary boss must warn and hit');
}
const solo = new GameEngine();
prepareBoss(solo, true);
assertOrdinaryAttack(sampleGenericAttacks(solo), 'Solo');
const legacy = new GameEngine();
prepareBoss(legacy);
const world = new GameEngine();
const worldBoss = prepareBoss(world);
assert.equal(typeof world.setExternallyControlledBossAttackId, 'function', 'World Boss attack owner missing');
assert.throws(() => world.setExternallyControlledBossAttackId('not-the-current-boss'));
world.state.enemies.push({ ...worldBoss, id: 'not-a-boss', enemyType: 'skeleton' });
assert.throws(() => world.setExternallyControlledBossAttackId('not-a-boss'));
world.state.enemies.pop();
world.setExternallyControlledBossAttackId(worldBoss.id);
assert.deepEqual(sampleGenericAttacks(world), { hp: 120, ids: [] }, 'World Boss must not receive generic warnings, projectiles or hits');
assertOrdinaryAttack(sampleGenericAttacks(legacy), 'Concurrent independent legacy engine');
prepareBoss(world);
assertOrdinaryAttack(sampleGenericAttacks(world), 'Continued ordinary run resets ownership');

const interrupted = new GameEngine();
const interruptedBoss = prepareBoss(interrupted);
const queued = sampleGenericAttacks(interrupted, 1000, 1000);
assert.ok(queued.ids.some(id => id.startsWith('telegraph-')) && queued.hp === 120, 'Generic wind-up should be queued but not released');
interrupted.setExternallyControlledBossAttackId(interruptedBoss.id);
const stopped = sampleGenericAttacks(interrupted, 1050, 3600);
assert.equal(stopped.hp, 120, 'Pending generic attack must not resolve once the external owner is set');
assert.ok(stopped.ids.every(id => queued.ids.includes(id)), 'No new generic attack after ownership transfer');

assert.ok(/engine\.continueGame\(raidSave\(engine, saveData\)\);\s*prepareArena\(engine\.state, profile\);\s*const externalBoss = engine\.state\.enemies\.find\(enemy => enemy\.enemyType === 'boss'\);\s*if \(externalBoss\) engine\.setExternallyControlledBossAttackId\(externalBoss\.id\);/.test(files.battle), 'World Boss must register its specific boss before the simulation starts');
assert.ok(files.engine.includes('startNewGame(name: string') && /startNewGame\([^\n]*\{\s*this\.externallyControlledBossAttackId = null;/.test(files.engine) &&
  /continueGame\([^\n]*\{\s*this\.externallyControlledBossAttackId = null;/.test(files.engine), 'Fresh and continued runs must clear external attack ownership');
assert.ok(files.aggressiveStage.includes("engine && engine.state.status === 'playing' && boss") &&
  !files.aggressiveStage.includes('ATTACK_READY_WINDOW_MS') &&
  !/boss\.nextAttackTime\s*=/.test(files.aggressiveStage), 'Dedicated controller must stop on pause/terminal and not reschedule generic attacks');
console.log('World Boss attack owner: normal Solo/legacy, independent instance, registered external owner, interrupted wind-up and reset all passed.');

console.log('World-boss V4 audit passed: real touch input, isolated expanded camera-safe movement paths, pinned same-origin FBX loading, original black dragon geometry and four-device movement/dash regression are protected.');
