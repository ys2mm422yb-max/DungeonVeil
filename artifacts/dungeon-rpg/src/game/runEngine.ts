import { CLASS_DEFS, ClassKey } from './classes';
import { DungeonMap, TILE_SIZE, isWalkable, TileType } from './dungeon';
import { CHAPTER_ROOMS, generateRunRoom, isBossRoom } from './chapterRun';
import { isEquippedLegacyCheckpoint, saveGame, SaveData } from './saveManager';
import { Enemy, EnemyType, Item, Chest, DamageNumber, Particle, Player, VisualEffect } from './entities';
import { makeHitSpark, makeParticles, makeStepDust, distance } from './combat';
import { UpgradeKey } from '../i18n/translations';
import { enemyArchetype, planEnemyMove } from './enemyRunAI';
import { collidesWithRoomProp, shotBlockedByRoomProp } from './roomCollision3D';
import { getRoomSpawnPoints, sceneSpawnToGame } from './roomSpawn3D';
import { skillRank } from './runSkills';
import { shouldOfferGiftAfterRoom, shouldRestorePendingGift } from './runGiftProgression';
import { getEncounterPlan } from './encounterPlan';
import { bossCombatProfile } from './enemyRegionalIdentity';
import { isInsideBoneArcherLane, lockBoneArcherLane, type BoneArcherLane } from './boneArcherLane';

export interface RunGameState {
  status: 'playing' | 'gameover' | 'levelup' | 'paused';
  floor: number;
  chapter: number;
  map: DungeonMap;
  roomRestartPresentation?: { chapter: number; floor: number; revision: number };
  inDungeon: boolean;
  player: Player;
  enemies: Enemy[];
  items: Item[];
  chests: Chest[];
  damageNumbers: DamageNumber[];
  particles: Particle[];
  effects: VisualEffect[];
  upgradeChoices: UpgradeKey[];
  runSkills: Partial<Record<UpgradeKey, number>>;
  killCount: number;
  camera: { x: number; y: number };
  roomClearReady: boolean;
  roomClearAt: number;
  exitHintUntil: number;
  exitHintCount: number;
}

type RoomEntrySnapshot = {
  floor: number;
  chapter: number;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  level: number;
  killCount: number;
  runSkills: Partial<Record<UpgradeKey, number>>;
};

type EnemyWindup = {
  hitAt: number;
  range: number;
  archetype: ReturnType<typeof enemyArchetype>;
  index: number;
  lane?: BoneArcherLane;
};

const ENEMY_STATS: Record<EnemyType, { hp: number; attack: number; defense: number; speed: number; size: number; xp: number; color: string }> = {
  slime: { hp: 24, attack: 4, defense: 0, speed: 42, size: 32, xp: 18, color: '#43c968' },
  goblin: { hp: 34, attack: 6, defense: 1, speed: 68, size: 30, xp: 24, color: '#89a94b' },
  skeleton: { hp: 52, attack: 8, defense: 2, speed: 72, size: 26, xp: 30, color: '#d1ccb0' },
  orc: { hp: 92, attack: 12, defense: 4, speed: 56, size: 30, xp: 42, color: '#627c38' },
  spider: { hp: 38, attack: 7, defense: 1, speed: 88, size: 38, xp: 28, color: '#342d42' },
  vampire: { hp: 82, attack: 14, defense: 3, speed: 82, size: 34, xp: 48, color: '#9e304b' },
  demon: { hp: 128, attack: 18, defense: 4, speed: 76, size: 36, xp: 58, color: '#c53827' },
  golem: { hp: 190, attack: 20, defense: 9, speed: 40, size: 34, xp: 70, color: '#696985' },
  boss: { hp: 520, attack: 24, defense: 7, speed: 54, size: 74, xp: 180, color: '#ff493a' },
};

const NORMAL_DEATH_MS = 680;
const BOSS_DEATH_MS = 1650;
const UNSTUCK_MS = 7000;
const UI_EMIT_MS = 125;

export class GameEngine {
  state: RunGameState;
  lastTime = 0;
  ignoreRoomPropCollisions = false;
  private externallyControlledBossAttackId: string | null = null;

  setExternallyControlledBossAttackId(bossId: string): void {
    if (!this.state.enemies.some(enemy => enemy.id === bossId && enemy.enemyType === 'boss')) throw new Error('External attack owner requires a current boss');
    this.externallyControlledBossAttackId = bossId;
    this.enemyWindups.delete(bossId);
  }
  private equipmentMode: 'solo' | 'legacy' = 'legacy';

  get usesSoloEquipmentReconciliation(): boolean { return this.equipmentMode === 'solo'; }
  private lastStepTime = 0;
  private lastUiEmitTime = 0;
  private roomAnnouncedClear = false;
  private lootCounter = 0;
  private roomEntrySnapshot: RoomEntrySnapshot | null = null;
  private enemyWindups = new Map<string, EnemyWindup>();
  private boneArcherShots = new Map<string, {
    lane: BoneArcherLane;
    releasedAt: number;
    attack: number;
    index: number;
    spent: boolean;
  }>();
  private boneArcherWarningChanged = false;

  input = { joyX: 0, joyY: 0, attack: false, skill: false, dodge: false, interact: false };
  onStateChange: (state: RunGameState) => void = () => {};
  onAudioCue?: (cue: 'hit' | 'dash' | 'portal') => void;
  private cueAudio(cue: 'hit' | 'dash' | 'portal') { try { this.onAudioCue?.(cue); } catch {} }
  onLethalTransition: (transitionStartedAt: number) => void = () => {};

  constructor() {
    const map = generateRunRoom(1);
    this.state = this.makeState('Hero', map, 1, 1);
  }

  private makePlayer(name: string, map: DungeonMap, level = 1, xp = 0, hp = CLASS_DEFS.archer.maxHp, overrides: Partial<Player> = {}): Player {
    const def = CLASS_DEFS.archer;
    return {
      id: 'player', type: 'player', playerName: name, playerClass: 'archer',
      x: map.startX * TILE_SIZE + 4, y: map.startY * TILE_SIZE + 4, width: 32, height: 32, vx: 0, vy: 0,
      hp: Math.min(hp, overrides.maxHp ?? def.maxHp), maxHp: overrides.maxHp ?? def.maxHp,
      attack: overrides.attack ?? def.attack, defense: overrides.defense ?? def.defense, speed: overrides.speed ?? def.speed,
      attackRange: overrides.attackRange ?? 520, skillRange: overrides.skillRange ?? def.skillRange,
      level, xp, color: def.color, state: 'idle', facing: { x: 0, y: -1 }, invincibleUntil: 0,
      skillCooldown: 0, dodgeCooldown: 0, lastDodgeTime: 0, attackCooldown: 0, spawnTime: performance.now(), lastAttackTime: 0,
      lastHitTime: 0, lastGuardTime: 0, lastGiftTime: 0, lastGiftKey: '',
    };
  }

  private makeState(name: string, map: DungeonMap, room: number, chapter: number): RunGameState {
    return {
      status: 'playing', floor: room, chapter, map, inDungeon: true,
      player: this.makePlayer(name, map), enemies: [], items: [], chests: [], damageNumbers: [], particles: [], effects: [],
      upgradeChoices: [], runSkills: {}, killCount: 0, camera: { x: map.startX * TILE_SIZE, y: map.startY * TILE_SIZE },
      roomClearReady: false, roomClearAt: 0, exitHintUntil: 0, exitHintCount: 0,
    };
  }

  startNewGame(name: string, _cls: ClassKey = 'archer', equipmentMode: 'solo' | 'legacy' = 'legacy'): void {
    this.externallyControlledBossAttackId = null;
    this.equipmentMode = equipmentMode;
    const map = generateRunRoom(1);
    this.state = this.makeState(name, map, 1, 1);
    this.lastTime = 0;
    this.lastUiEmitTime = 0;
    this.enemyWindups.clear();
    this.boneArcherShots.clear();
    this.spawnRoom();
    this.captureRoomEntrySnapshot();
    this.saveNow('new-run');
    this.emit();
  }

  continueGame(save: SaveData, prepareSoloLoadout?: (engine: GameEngine) => void): void {
    this.externallyControlledBossAttackId = null;
    this.equipmentMode = prepareSoloLoadout ? 'solo' : 'legacy';
    const room = Math.max(1, Math.min(CHAPTER_ROOMS, save.floor || 1));
    const chapter = Math.max(1, save.chapter ?? 1);
    const map = generateRunRoom(room);
    this.state = this.makeState(save.playerName, map, room, chapter);
    const isLegacyAggregate = this.usesSoloEquipmentReconciliation && save.equipmentV4Applied === undefined && isEquippedLegacyCheckpoint(save);
    const hasAppliedLoadout = this.usesSoloEquipmentReconciliation && (save.equipmentV4Applied ?? isLegacyAggregate);
    const anchor = isLegacyAggregate && !save.appliedEquipmentStats && save.legacyLoadoutDeltaAnchor;
    const validAnchor = anchor && [anchor.attackFlat, anchor.defense, anchor.maxHp, anchor.attackRange].every(Number.isFinite) ? anchor : undefined;
    this.state.player = this.makePlayer(save.playerName, map, save.level, 0, save.hp, {
      maxHp: save.maxHp, attack: save.attack, defense: save.defense, speed: save.speed,
      attackRange: validAnchor ? Math.max(320, 520 + validAnchor.attackRange)
        : hasAppliedLoadout && Number.isFinite(save.attackRange) ? save.attackRange : 520,
    });
    if (this.usesSoloEquipmentReconciliation) this.state.player.equipmentV4Applied = hasAppliedLoadout;
    if (hasAppliedLoadout) this.state.player.appliedEquipmentStats = save.appliedEquipmentStats ?? validAnchor;
    this.state.killCount = save.killCount || 0;
    this.state.runSkills = save.runSkills ?? {};
    this.lastTime = 0;
    this.lastUiEmitTime = 0;
    this.enemyWindups.clear();
    this.boneArcherShots.clear();
    this.spawnRoom();
    this.captureRoomEntrySnapshot();
    // Solo may reconcile saved gear before either gameplay or its HUD sees the entry.
    prepareSoloLoadout?.(this);
    // Restore the semantic gift state before any renderer/session callbacks can save.
    if (this.usesSoloEquipmentReconciliation && shouldRestorePendingGift(save)) this.state.status = 'levelup';
    this.emit();
  }

  saveNow(reason = 'manual'): boolean {
    const p = this.state.player;
    // A routine save must retain a real unselected Solo milestone checkpoint.
    // After selection the authoritative controller sets playing before saving ability.
    const { chapter, floor, status } = this.state;
    let checkpointReason = reason;
    if (this.usesSoloEquipmentReconciliation && status === 'levelup'
      && ['manual', 'dungeon-session', 'session', 'leave-run', 'equipment-loadout'].includes(reason)
      && Number.isSafeInteger(chapter) && chapter >= 1 && Number.isSafeInteger(floor) && floor >= 1 && floor <= CHAPTER_ROOMS) {
      if (floor > 1 && shouldOfferGiftAfterRoom(chapter, floor - 1)) checkpointReason = 'room-complete';
      else if (floor === 1 && chapter > 1 && shouldOfferGiftAfterRoom(chapter - 1, CHAPTER_ROOMS)) checkpointReason = 'chapter-complete';
    }
    return saveGame({
      playerName: p.playerName, playerClass: 'archer', floor: this.state.floor, chapter: this.state.chapter,
      level: p.level, xp: 0, hp: p.hp, maxHp: p.maxHp, attack: p.attack, defense: p.defense, speed: p.speed,
      attackRange: p.attackRange, skillRange: p.skillRange, killCount: this.state.killCount,
      worldX: p.x, worldY: p.y, dungeonEntranceX: 0, dungeonEntranceY: 0, playerX: p.x, playerY: p.y,
      inDungeon: false, overworldMap: this.state.map, savedAt: Date.now(), saveReason: checkpointReason, runSkills: this.state.runSkills,
      ...(this.usesSoloEquipmentReconciliation ? {
        equipmentV4Applied: p.equipmentV4Applied, appliedEquipmentStats: p.appliedEquipmentStats,
      } : {}),
    });
  }

  exitDungeon(): void {
    this.saveNow('leave-run');
    this.state.status = 'paused';
    this.emit();
  }

  private captureRoomEntrySnapshot(): void {
    const p = this.state.player;
    this.roomEntrySnapshot = {
      floor: this.state.floor, chapter: this.state.chapter, hp: p.hp, maxHp: p.maxHp, attack: p.attack,
      defense: p.defense, speed: p.speed, level: p.level, killCount: this.state.killCount,
      runSkills: { ...this.state.runSkills },
    };
  }

  adjustRoomEntryEquipment(attackDelta: number, defenseDelta: number, maxHpDelta: number): void {
    // Adjust the original entry state by the equipment change; never copy live
    // combat damage or room-earned gains into the restart checkpoint.
    const entry = this.roomEntrySnapshot;
    if (!this.usesSoloEquipmentReconciliation || !entry || !attackDelta && !defenseDelta && !maxHpDelta) return;
    const maxHp = Math.max(1, entry.maxHp + maxHpDelta);
    this.roomEntrySnapshot = {
      ...entry,
      attack: Math.max(1, Math.round(entry.attack + attackDelta)),
      defense: Math.max(0, entry.defense + defenseDelta),
      maxHp,
      hp: entry.hp > 0 ? Math.max(1, Math.min(maxHp, entry.hp + maxHpDelta)) : entry.hp,
    };
  }

  restartCurrentRoom(): void {
    const snapshot = this.roomEntrySnapshot;
    if (!snapshot || snapshot.floor !== this.state.floor || snapshot.chapter !== this.state.chapter) this.captureRoomEntrySnapshot();
    const entry = this.roomEntrySnapshot!;
    const p = this.state.player;
    this.state.map = generateRunRoom(this.state.floor);
    p.hp = entry.hp;
    p.maxHp = entry.maxHp;
    p.attack = entry.attack;
    p.defense = entry.defense;
    p.speed = entry.speed;
    p.level = entry.level;
    p.x = this.state.map.startX * TILE_SIZE + 4;
    p.y = this.state.map.startY * TILE_SIZE + 4;
    p.state = 'idle';
    p.attackCooldown = 0;
    p.dodgeCooldown = 0;
    p.invincibleUntil = 0;
    this.state.killCount = entry.killCount;
    this.state.runSkills = { ...entry.runSkills };
    this.state.enemies = [];
    this.state.items = [];
    this.state.effects = [];
    this.state.particles = [];
    this.state.damageNumbers = [];
    this.state.upgradeChoices = [];
    this.state.roomClearReady = false;
    this.state.roomClearAt = 0;
    this.state.exitHintUntil = 0;
    this.state.exitHintCount = 0;
    this.roomAnnouncedClear = false;
    this.enemyWindups.clear();
    this.boneArcherShots.clear();
    this.lastTime = performance.now();
    this.lastUiEmitTime = this.lastTime;
    this.spawnRoom();
    this.state.status = 'playing';
    this.saveNow('restart-room');
    this.emit();
  }

  update(timestamp: number): void {
    if (!this.lastTime) this.lastTime = timestamp;
    const dt = Math.min(timestamp - this.lastTime, 100);
    this.lastTime = timestamp;
    if (this.state.status !== 'playing') return;

    // Forced/test deaths and any externally applied lethal state must not execute a full
    // gameplay frame before the authoritative gameover emit. Under sustained mobile load
    // that pre-death work can consume the entire <=2000 ms presentation acceptance window.
    if (this.enterGameOverIfLethal()) return;

    const previousX = this.state.player.x;
    const previousY = this.state.player.y;
    this.updatePlayer(dt, timestamp);
    this.updateEnemies(dt, timestamp);

    // Enemy attacks can make the player lethal inside updateEnemies. Preserve the hit
    // particles/damage-number state that was just produced, then stop the rest of the
    // simulation frame before effects, room-flow and other non-death work compete with
    // the synchronous gameover handoff.
    if (this.enterGameOverIfLethal()) return;

    this.updateEffects(dt, timestamp, previousX, previousY);
    if (this.enterGameOverIfLethal()) return;
    this.updateParticles(dt);
    if (this.state.damageNumbers.length > 32) this.state.damageNumbers.splice(0, this.state.damageNumbers.length - 32);
    if (this.state.particles.length > 120) this.state.particles.splice(0, this.state.particles.length - 120);
    if (this.state.effects.length > 64) {
      for (const effect of this.state.effects.splice(0, this.state.effects.length - 64)) {
        this.boneArcherShots.delete(effect.id);
      }
    }
    this.updateRoomFlow(timestamp);
    this.state.camera.x = this.state.player.x + 16;
    this.state.camera.y = this.state.player.y + 16;

    if (this.boneArcherWarningChanged || timestamp - this.lastUiEmitTime >= UI_EMIT_MS) {
      this.boneArcherWarningChanged = false;
      this.lastUiEmitTime = timestamp;
      this.emit();
    }
  }

  private enterGameOverIfLethal(): boolean {
    if (this.state.player.hp > 0) return false;
    const recordedHitTime = Number(this.state.player.lastHitTime);
    const transitionStartedAt = Number.isFinite(recordedHitTime) && recordedHitTime > 0
      ? recordedHitTime
      : performance.now();
    // Publish the authoritative lethal boundary before cloning/emitting the terminal
    // snapshot. The emit is intentionally synchronous and can take longer than the visual
    // beat on a loaded mobile WebKit main thread; presentation must already be owned by the
    // browser timeline while that work completes.
    this.onLethalTransition(transitionStartedAt);
    this.state.status = 'gameover';
    this.emit();
    return true;
  }

  private updatePlayer(dt: number, time: number): void {
    const p = this.state.player;
    const def = CLASS_DEFS.archer;
    p.attackCooldown = Math.max(0, p.attackCooldown - dt);
    p.dodgeCooldown = Math.max(0, p.dodgeCooldown - dt);

    const mag = Math.hypot(this.input.joyX, this.input.joyY);
    if (this.input.dodge && p.dodgeCooldown <= 0) {
      const speedRank = skillRank(this.state.runSkills, 'speed');
      const dashScale = speedRank >= 3 ? 1.15 : 1;
      p.dodgeCooldown = def.dodgeCooldownMs;
      p.invincibleUntil = time + 260;
      p.lastDodgeTime = time;
      p.state = 'dodging';
      const dx = mag > 0 ? this.input.joyX / mag : p.facing.x;
      const dy = mag > 0 ? this.input.joyY / mag : p.facing.y;
      const startX = p.x + 16;
      const startY = p.y + 16;
      this.moveEntity(p, dx * def.dashDistance * dashScale, dy * def.dashDistance * dashScale);
      const endX = p.x + 16;
      const endY = p.y + 16;
      const actualDistance = Math.hypot(endX - startX, endY - startY);
      const dashDistance = Math.max(24, actualDistance);
      if (actualDistance > 0) this.cueAudio('dash');
      this.state.effects.push({
        id: `dash-${time}`, x: startX, y: startY, radius: 0, maxRadius: dashDistance,
        color: speedRank >= 2 ? '#c7f4ff' : '#efb44f', lifeTime: 0, maxLifeTime: 180, type: 'dash',
        angle: Math.atan2(endY - startY, endX - startX), width: speedRank >= 2 ? 7 : 5,
      });
      this.state.particles.push(...makeStepDust(p.x + 16, p.y + 24, speedRank >= 2 ? '#c7f4ff' : '#efb44f'));
      this.input.dodge = false;
    } else if (mag > 0.08) {
      const dx = this.input.joyX * p.speed * dt / 1000;
      const dy = this.input.joyY * p.speed * dt / 1000;
      p.facing = { x: this.input.joyX / mag, y: this.input.joyY / mag };
      p.state = 'moving';
      this.moveEntity(p, dx, dy);
      const speedRank = skillRank(this.state.runSkills, 'speed');
      const stepDelay = speedRank >= 2 ? 150 : 250;
      if (time - this.lastStepTime > stepDelay) {
        this.lastStepTime = time;
        this.state.particles.push(...makeStepDust(p.x + 16, p.y + 27, speedRank >= 2 ? '#d9f7ff' : undefined));
      }
    } else {
      p.state = 'idle';
      if (p.attackCooldown <= 0 && this.livingEnemies().length > 0) this.autoShoot(time);
    }

    this.pickupItems(time);
    if (this.input.attack) {
      this.input.attack = false;
      if (p.attackCooldown <= 0) this.autoShoot(time);
    }
    this.input.skill = false;
    this.input.interact = false;
  }

  private autoShoot(time: number): void {
    const p = this.state.player;
    const px = p.x + 16;
    const py = p.y + 16;
    const visible = this.visibleEnemiesFrom(px, py).filter(enemy => distance(px, py, enemy.x + enemy.width / 2, enemy.y + enemy.height / 2) <= p.attackRange);
    if (!visible.length) return;

    const speedRank = skillRank(this.state.runSkills, 'attackSpeed');
    const cooldownFactors = [1, 0.84, 0.70, 0.58];
    p.attackCooldown = Math.max(120, CLASS_DEFS.archer.attackCooldownMs * cooldownFactors[speedRank]);
    p.lastAttackTime = time;

    const multiRank = skillRank(this.state.runSkills, 'multishot');
    const targets = visible.slice(0, Math.min(1 + multiRank, visible.length));
    const primary = targets[0];
    const primaryX = primary.x + primary.width / 2;
    const primaryY = primary.y + primary.height / 2;
    const baseAngle = Math.atan2(primaryY - py, primaryX - px);
    p.facing = { x: Math.cos(baseAngle), y: Math.sin(baseAngle) };
    const hitIds = new Set<string>();

    targets.forEach((target, index) => {
      const endX = target.x + target.width / 2;
      const endY = target.y + target.height / 2;
      const angle = Math.atan2(endY - py, endX - px);
      const element = this.chooseShotElement(time, index);
      this.addShotEffect(`shot-${time}-${index}`, px, py, endX, endY, angle, element.color, element.kind, index === 0 ? 4 : 3);
      hitIds.add(target.id);
      const damage = this.baseArrowDamage(target, index === 0 ? 1 : 0.82);
      this.damageEnemy(target, damage, time, px, py, element.kind, index === 0 ? 1.2 : 1);
      this.applyElementStatus(target, element.kind, time);
      if (index === 0) {
        this.applyPiercing(target, px, py, angle, damage, time, element.kind, hitIds);
        this.applyRicochet(target, damage, time, element.kind, hitIds);
      }
    });
  }

  private shotPathBlocked(fromX: number, fromY: number, toX: number, toY: number, padding = 0.035) {
    if (!this.ignoreRoomPropCollisions && shotBlockedByRoomProp(this.state.floor, this.state.map.width, this.state.map.height, fromX, fromY, toX, toY, padding)) return true;
    const length = Math.hypot(toX - fromX, toY - fromY);
    const steps = Math.max(2, Math.ceil(length / 7));
    for (let step = 1; step < steps; step++) {
      const progress = step / steps;
      const x = fromX + (toX - fromX) * progress;
      const y = fromY + (toY - fromY) * progress;
      if (!isWalkable(this.state.map, x, y)) return true;
    }
    return false;
  }

  private visibleEnemiesFrom(x: number, y: number, excluded = new Set<string>()) {
    return this.livingEnemies()
      .filter(enemy => !excluded.has(enemy.id))
      .filter(enemy => {
        const ex = enemy.x + enemy.width / 2;
        const ey = enemy.y + enemy.height / 2;
        return !this.shotPathBlocked(x, y, ex, ey);
      })
      .sort((a, b) => distance(x, y, a.x + a.width / 2, a.y + a.height / 2) - distance(x, y, b.x + b.width / 2, b.y + b.height / 2));
  }

  private findEnemyAlongRay(x: number, y: number, angle: number, range: number, excluded = new Set<string>()) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    return this.livingEnemies()
      .filter(enemy => !excluded.has(enemy.id))
      .map(enemy => {
        const ex = enemy.x + enemy.width / 2;
        const ey = enemy.y + enemy.height / 2;
        const rx = ex - x;
        const ry = ey - y;
        const forward = rx * dx + ry * dy;
        const perpendicular = Math.abs(rx * dy - ry * dx);
        return { enemy, forward, perpendicular };
      })
      .filter(hit => hit.forward > 0 && hit.forward <= range && hit.perpendicular <= hit.enemy.width * 0.72 + 12)
      .filter(hit => !this.shotPathBlocked(x, y, hit.enemy.x + hit.enemy.width / 2, hit.enemy.y + hit.enemy.height / 2))
      .sort((a, b) => a.forward - b.forward)[0]?.enemy ?? null;
  }

  private chooseShotElement(time: number, index: number) {
    const fire = skillRank(this.state.runSkills, 'fireArrow');
    const ice = skillRank(this.state.runSkills, 'iceArrow');
    if (fire && ice) return (Math.floor(time / 240) + index) % 2 === 0
      ? { kind: 'fire' as const, color: '#ff642c' }
      : { kind: 'ice' as const, color: '#62d9ff' };
    if (fire) return { kind: 'fire' as const, color: '#ff642c' };
    if (ice) return { kind: 'ice' as const, color: '#62d9ff' };
    return { kind: 'normal' as const, color: '#ffe5a3' };
  }

  private addShotEffect(id: string, x: number, y: number, toX: number, toY: number, angle: number, color: string, element: VisualEffect['element'], width: number, fromEnemyId?: string, toEnemyId?: string) {
    const travel = distance(x, y, toX, toY);
    const maxLifeTime = Math.max(150, Math.min(260, 110 + travel * 0.22 + (element === 'arcane' ? 24 : 0)));
    this.state.effects.push({
      id, x, y, radius: 0, maxRadius: travel, color, lifeTime: 0, maxLifeTime,
      type: 'beam', angle, width, element, fromEnemyId, toEnemyId,
    });
  }

  private baseArrowDamage(enemy: Enemy, multiplier = 1) {
    return Math.max(1, Math.round((this.state.player.attack - (enemy.defense ?? 0) * 0.5) * multiplier));
  }

  private damageEnemy(enemy: Enemy, damage: number, time: number, fromX: number, fromY: number, element: VisualEffect['element'], scale = 1) {
    enemy.hp -= damage;
    if (damage > 0) this.cueAudio('hit');
    enemy.flashUntil = time + 80;
    enemy.lastHitTime = time;
    enemy.hitFromX = fromX;
    enemy.hitFromY = fromY;
    const ex = enemy.x + enemy.width / 2;
    const ey = enemy.y + enemy.height / 2;
    const attackRank = skillRank(this.state.runSkills, 'attack');
    const color = element === 'fire' ? '#ff642c' : element === 'ice' ? '#62d9ff' : element === 'arcane' ? '#b693ff' : element === 'piercing' ? '#f3fbff' : '#ffe5a3';
    const numberX = ex + (Math.random() - 0.5) * 18;
    this.state.damageNumbers.push({ id: `dmg-${time}-${enemy.id}-${Math.random()}`, x: numberX, y: enemy.y - 8, value: `-${damage}`, color, lifeTime: 0, maxLifeTime: 700, scale: scale + attackRank * 0.08 });
    this.state.particles.push(...makeHitSpark(ex, ey, color, 5 + attackRank * 2 + (element === 'fire' || element === 'ice' ? 4 : 0)));
  }

  private applyElementStatus(enemy: Enemy, element: VisualEffect['element'], time: number) {
    if (element === 'fire') {
      const rank = skillRank(this.state.runSkills, 'fireArrow');
      const ticks = rank === 1 ? 3 : rank === 2 ? 4 : 5;
      const hadActiveBurnSchedule = Boolean(enemy.burnUntil && enemy.nextBurnTick && time < enemy.burnUntil);
      enemy.burnRanks = rank;
      enemy.burnDamage = rank + 1;
      enemy.burnUntil = time + ticks * 520;
      if (!hadActiveBurnSchedule) enemy.nextBurnTick = time + 520;
    } else if (element === 'ice') {
      const rank = skillRank(this.state.runSkills, 'iceArrow');
      const slows = [0, 0.2, 0.32, 0.45];
      const duration = [0, 2000, 2500, 3000];
      enemy.frostSlow = slows[rank];
      enemy.frostUntil = time + duration[rank];
    }
  }

  private applyPiercing(primary: Enemy, x: number, y: number, angle: number, baseDamage: number, time: number, element: VisualEffect['element'], hitIds: Set<string>) {
    const rank = skillRank(this.state.runSkills, 'piercing');
    if (!rank) return;
    let fromX = primary.x + primary.width / 2;
    let fromY = primary.y + primary.height / 2;
    for (let i = 0; i < rank; i++) {
      const target = this.findEnemyAlongRay(fromX, fromY, angle, this.state.player.attackRange, hitIds);
      if (!target) break;
      hitIds.add(target.id);
      const tx = target.x + target.width / 2;
      const ty = target.y + target.height / 2;
      const multiplier = rank === 1 ? 0.7 : rank === 2 ? 0.75 : 0.8;
      const damage = Math.max(1, Math.round(baseDamage * multiplier));
      this.addShotEffect(`pierce-${time}-${i}`, fromX, fromY, tx, ty, Math.atan2(ty - fromY, tx - fromX), '#f3fbff', 'piercing', 5, primary.id, target.id);
      this.damageEnemy(target, damage, time, fromX, fromY, 'piercing', 1.05);
      this.applyElementStatus(target, element, time);
      fromX = tx;
      fromY = ty;
    }
  }

  private applyRicochet(primary: Enemy, baseDamage: number, time: number, element: VisualEffect['element'], hitIds: Set<string>) {
    const rank = skillRank(this.state.runSkills, 'ricochet');
    if (!rank) return;
    let source = primary;
    for (let i = 0; i < rank; i++) {
      const sx = source.x + source.width / 2;
      const sy = source.y + source.height / 2;
      const next = this.visibleEnemiesFrom(sx, sy, hitIds)[0];
      if (!next) break;
      hitIds.add(next.id);
      const tx = next.x + next.width / 2;
      const ty = next.y + next.height / 2;
      const angle = Math.atan2(ty - sy, tx - sx);
      const multiplier = rank === 1 ? 0.65 : rank === 2 ? 0.7 : 0.75;
      const damage = Math.max(1, Math.round(baseDamage * multiplier));
      this.addShotEffect(`rico-${time}-${i}`, sx, sy, tx, ty, angle, '#b693ff', 'arcane', 4, source.id, next.id);
      this.damageEnemy(next, damage, time, sx, sy, 'arcane', 1);
      this.applyElementStatus(next, element, time);
      source = next;
    }
  }

  private attackWindupMs(archetype: ReturnType<typeof enemyArchetype>) {
    if (archetype === 'skirmisher') return 165;
    if (archetype === 'guardian') return 270;
    if (archetype === 'dragon') {
      const pattern = bossCombatProfile(this.state.floor).pattern;
      return pattern === 'assassin' ? 230 : pattern === 'ranger' ? 320 : pattern === 'caster' ? 460 : pattern === 'warden' ? 420 : 340;
    }
    return 185;
  }

  private resolveEnemyAttack(enemy: Enemy, windup: EnemyWindup, time: number): void {
    const p = this.state.player;
    const lane = windup.lane;
    const exNow = enemy.x + enemy.width / 2;
    const eyNow = enemy.y + enemy.height / 2;
    if (lane) {
      this.removeBoneArcherWarning(enemy);
      // Separation can move the caster during a windup; never retarget a locked shot.
      if (Math.hypot(exNow - lane.x, eyNow - lane.y) > 8 || lane.length <= 1) {
        enemy.boneArcherAim = { angle:lane.angle, startedAt:enemy.lastAttackTime, holdUntil:time, canceled:true };
        return;
      }
      const id = `shot-bone-lane-${time}-${enemy.id}`;
      this.boneArcherShots.set(id, { lane, releasedAt: time, attack: enemy.attack, index: windup.index, spent: false });
      this.state.effects.push({
        id, x: lane.x, y: lane.y, radius: 5, maxRadius: lane.length,
        color: '#ffc66b', lifeTime: 0, maxLifeTime: Math.max(110,Math.round(lane.length/420*1000)),
        type: 'beam', angle: lane.angle, width: 5, element: 'normal', fromEnemyId: enemy.id,
      });
      return;
    }
    const attackFromX = exNow;
    const attackFromY = eyNow;
    const attackTargetX = p.x + 16;
    const attackTargetY = p.y + 16;
    const dist = Math.hypot(attackTargetX - attackFromX, attackTargetY - attackFromY);
    if (windup.archetype !== 'dragon' && dist > windup.range * 1.18) return;
    if (this.shotPathBlocked(attackFromX, attackFromY, attackTargetX, attackTargetY, 0.08)) return;

    if (windup.archetype === 'dragon') {
      const profile = bossCombatProfile(this.state.floor);
      const ex = enemy.x + enemy.width / 2;
      const ey = enemy.y + enemy.height / 2;
      const targetX = p.x + 16;
      const targetY = p.y + 16;
      const angle = Math.atan2(targetY - ey, targetX - ex);
      const color = profile.element === 'fire' ? '#ff633d' : profile.element === 'arcane' ? '#9f72ff' : '#e8c77a';
      const ranged = profile.pattern === 'caster' || profile.pattern === 'ranger' || profile.pattern === 'warden';
      if (ranged) {
        if (this.shotPathBlocked(ex, ey, targetX, targetY, 0.08)) return;
        this.addShotEffect(`boss-shot-${this.state.floor}-${time}-${windup.index}`, ex, ey, targetX, targetY, angle, color, profile.element, profile.pattern === 'ranger' ? 5 : 8);
        this.state.particles.push(...makeHitSpark(targetX, targetY, color, profile.pattern === 'warden' ? 14 : 10));
      } else if (dist > windup.range * 1.18) return;
    }

    this.applyEnemyHit(enemy.attack, windup.index, windup.archetype === 'dragon', time);
  }

  private applyEnemyHit(attack: number, index: number, boss: boolean, time: number, invulnerabilityTime = time, hitId = `hit-${time}-${index}`): void {
    const p = this.state.player;
    if (invulnerabilityTime <= p.invincibleUntil || p.hp <= 0) return;
    const raw = attack - p.defense + Math.floor(Math.random() * 3);
    const damage = Math.max(1, raw);
    p.hp -= damage;
    p.lastHitTime = time;
    if (skillRank(this.state.runSkills, 'defense') > 0) p.lastGuardTime = time;
    this.state.damageNumbers.push({
      id: hitId,
      x: p.x + 16 + (Math.random() - 0.5) * 14,
      y: p.y - 8,
      value: `-${damage}`,
      color: '#e34b43',
      lifeTime: 0,
      maxLifeTime: 800,
      scale: boss ? 1.35 : 1.1,
    });
    this.state.particles.push(...makeHitSpark(p.x + 16, p.y + 16, skillRank(this.state.runSkills, 'defense') >= 2 ? '#83d6af' : '#ff453f', boss ? 12 : 7));
  }

  private removeBoneArcherWarning(enemy: Enemy): void {
    const id = `telegraph-bone-lane-${enemy.lastAttackTime}-${enemy.id}`;
    const index=this.state.effects.findIndex(effect => effect.id===id);
    if(index>=0){
      this.state.effects.splice(index,1);
      this.boneArcherWarningChanged = true;
    }
  }

  private updateEnemies(dt: number, time: number): void {
    const p = this.state.player;
    for (let i = this.state.enemies.length - 1; i >= 0; i--) {
      const enemy = this.state.enemies[i];

      if (!enemy.isDead && enemy.burnUntil && time < enemy.burnUntil && enemy.nextBurnTick && time >= enemy.nextBurnTick) {
        enemy.nextBurnTick += 520;
        const burnDamage = enemy.burnDamage ?? 2;
        enemy.hp -= burnDamage;
        const ex = enemy.x + enemy.width / 2;
        const ey = enemy.y + enemy.height / 2;
        this.state.damageNumbers.push({ id: `burn-${time}-${enemy.id}`, x: ex + (Math.random() - 0.5) * 14, y: enemy.y - 5, value: `-${burnDamage}`, color: '#ff6a2c', lifeTime: 0, maxLifeTime: 550, scale: 0.78 });
        this.state.particles.push(...makeHitSpark(ex, ey, '#ff6a2c', 4));
      }

      if (enemy.hp <= 0) {
        if(this.enemyWindups.get(enemy.id)?.lane)this.removeBoneArcherWarning(enemy);
        this.enemyWindups.delete(enemy.id);
        if (!enemy.isDead) this.beginEnemyDeath(enemy, time);
        if (time - enemy.deathTime >= (enemy.deathDuration ?? NORMAL_DEATH_MS)) this.state.enemies.splice(i, 1);
        continue;
      }

      const externalAttackOwner = enemy.id === this.externallyControlledBossAttackId;
      const activeWindup = externalAttackOwner ? undefined : this.enemyWindups.get(enemy.id);
      if (activeWindup) {
        enemy.state = 'attack';
        if (time >= activeWindup.hitAt) {
          this.enemyWindups.delete(enemy.id);
          this.resolveEnemyAttack(enemy, activeWindup, time);
        }
        continue;
      }

      const enemyCenterX = enemy.x + enemy.width / 2;
      const enemyCenterY = enemy.y + enemy.height / 2;
      const playerCenterX = p.x + 16;
      const playerCenterY = p.y + 16;
      const dist = Math.max(1, Math.hypot(playerCenterX - enemyCenterX, playerCenterY - enemyCenterY));
      const plan = planEnemyMove(enemy, p, dt, time);
      const hasLineOfSight = !this.shotPathBlocked(enemyCenterX, enemyCenterY, playerCenterX, playerCenterY, 0.08);
      const visualSpawnGracePassed = time - enemy.spawnTime >= 900;
      const canAttackFromHere = dist <= plan.attackRange && hasLineOfSight && visualSpawnGracePassed;
      enemy.state = canAttackFromHere ? 'attack' : 'chase';
      const frostFactor = enemy.frostUntil && time < enemy.frostUntil ? 1 - (enemy.frostSlow ?? 0) : 1;
      const beforeX = enemy.x;
      const beforeY = enemy.y;
      if (enemy.state === 'chase' || enemyArchetype(enemy.enemyType) === 'dragon') this.moveEntity(enemy, plan.dx * frostFactor, plan.dy * frostFactor);
      enemy.vx = enemy.x - beforeX;
      enemy.vy = enemy.y - beforeY;
      this.checkEnemyStuck(enemy, time, dist, plan.attackRange);

      if (!externalAttackOwner && canAttackFromHere && time > enemy.nextAttackTime) {
        const archetype = enemyArchetype(enemy.enemyType);
        const windupMs = this.attackWindupMs(archetype);
        enemy.nextAttackTime = time + plan.attackDelay + windupMs;
        enemy.lastAttackTime = time;
        enemy.state = 'attack';
        const ex = enemy.x + enemy.width / 2;
        const ey = enemy.y + enemy.height / 2;
        const lane = this.equipmentMode === 'solo' && enemy.enemyFamilyId === 'bone-archer'
          ? lockBoneArcherLane(ex, ey, playerCenterX, playerCenterY, plan.attackRange,
              (x, y) => this.shotPathBlocked(ex,ey,x,y,0.08))
          : undefined;
        this.enemyWindups.set(enemy.id, { hitAt: time + windupMs, range: plan.attackRange, archetype, index: i, ...(lane ? { lane } : {}) });
        if(lane){
          enemy.boneArcherAim = { angle:lane.angle, startedAt:time, holdUntil:time+windupMs+220 };
          this.boneArcherWarningChanged = true;
        }
        const warningColor = archetype === 'dragon' ? (this.state.floor === 50 ? '#765cff' : '#ff633d') : archetype === 'guardian' ? '#e8a45d' : '#e6c987';
        const room10RangeWarning = this.state.floor === 10 && enemy.enemyType === 'boss';
        this.state.effects.push({
          id: `telegraph-${lane ? 'bone-lane-' : room10RangeWarning ? 'room10-range-' : ''}${time}-${enemy.id}`,
          x: ex,
          y: ey,
          radius: 0,
          maxRadius: lane?.length ?? (room10RangeWarning ? plan.attackRange * 1.18 : Math.max(30, plan.attackRange * 0.58)),
          color: warningColor,
          lifeTime: 0,
          maxLifeTime: windupMs,
          type: lane ? 'beam' : 'circle',
          ...(lane ? { angle: lane.angle, width: lane.halfWidth*2, fromEnemyId: enemy.id } : {}),
          element: archetype === 'dragon' ? (this.state.floor === 50 ? 'arcane' : 'fire') : 'normal',
        });
      }
    }
    this.separateEnemies();
  }

  private separateEnemies(): void {
    const living = this.livingEnemies();
    for (let i = 0; i < living.length; i++) {
      for (let j = i + 1; j < living.length; j++) {
        const a = living[i];
        const b = living[j];
        const ax = a.x + a.width / 2;
        const ay = a.y + a.height / 2;
        const bx = b.x + b.width / 2;
        const by = b.y + b.height / 2;
        let dx = ax - bx;
        let dy = ay - by;
        let dist = Math.hypot(dx, dy);
        const minDistance = Math.max(18, (a.width + b.width) * 0.34);
        if (dist >= minDistance) continue;
        if (dist < 0.01) {
          dx = i % 2 === 0 ? 1 : -1;
          dy = j % 2 === 0 ? 0.5 : -0.5;
          dist = Math.hypot(dx, dy);
        }
        const push = Math.min(1.6, (minDistance - dist) * 0.16);
        const nx = dx / dist;
        const ny = dy / dist;
        this.moveEntity(a, nx * push, ny * push);
        this.moveEntity(b, -nx * push, -ny * push);
      }
    }
  }

  private beginEnemyDeath(enemy: Enemy, time: number) {
    enemy.isDead = true;
    enemy.state = 'dead';
    enemy.deathTime = time;
    enemy.deathDuration = enemy.enemyType === 'boss' ? BOSS_DEATH_MS : NORMAL_DEATH_MS;
    this.state.killCount++;
    const cx = enemy.x + enemy.width / 2;
    const cy = enemy.y + enemy.height / 2;
    this.spawnLoot(cx, cy, enemy.enemyType);
    this.state.particles.push(...makeParticles(cx, cy, enemy.color, enemy.enemyType === 'boss' ? 28 : 12, enemy.enemyType === 'boss' ? 130 : 80, enemy.enemyType === 'boss' ? 4 : 2.5));
    if ((enemy.burnRanks ?? 0) >= 3) {
      this.state.effects.push({ id: `fire-death-${time}-${enemy.id}`, x: cx, y: cy, radius: 0, maxRadius: 72, color: '#ff642c', lifeTime: 0, maxLifeTime: 360, type: 'circle', element: 'fire' });
      this.state.particles.push(...makeParticles(cx, cy, '#ff642c', 20, 120, 3.5));
    }
  }

  private checkEnemyStuck(enemy: Enemy, time: number, dist: number, attackRange: number) {
    if (enemy.state !== 'chase') {
      enemy.lastProgressX = enemy.x;
      enemy.lastProgressY = enemy.y;
      enemy.lastProgressTime = time;
      return;
    }
    if (enemy.lastProgressTime === undefined) {
      enemy.lastProgressX = enemy.x;
      enemy.lastProgressY = enemy.y;
      enemy.lastProgressTime = time;
      return;
    }
    const progress = Math.hypot(enemy.x - (enemy.lastProgressX ?? enemy.x), enemy.y - (enemy.lastProgressY ?? enemy.y));
    if (progress >= 8) {
      enemy.lastProgressX = enemy.x;
      enemy.lastProgressY = enemy.y;
      enemy.lastProgressTime = time;
      return;
    }
    if (time - enemy.lastProgressTime >= UNSTUCK_MS) this.relocateStuckEnemy(enemy, time);
  }

  private relocateStuckEnemy(enemy: Enemy, time: number) {
    const candidates = getRoomSpawnPoints(this.state.floor);
    const p = this.state.player;
    for (const point of candidates) {
      const spawn = sceneSpawnToGame(point, this.state.map.width, this.state.map.height, enemy.width);
      const farEnough = Math.hypot(spawn.x - p.x, spawn.y - p.y) > 120;
      if (!farEnough || !isWalkable(this.state.map, spawn.x + enemy.width / 2, spawn.y + enemy.height / 2)) continue;
      if (!this.ignoreRoomPropCollisions && collidesWithRoomProp(this.state.floor, this.state.map.width, this.state.map.height, spawn.x, spawn.y, enemy.width, enemy.height, 0.22)) continue;
      enemy.x = spawn.x;
      enemy.y = spawn.y;
      enemy.targetX = spawn.x;
      enemy.targetY = spawn.y;
      enemy.lastProgressX = spawn.x;
      enemy.lastProgressY = spawn.y;
      enemy.lastProgressTime = time;
      enemy.nextAttackTime = time + 500;
      this.enemyWindups.delete(enemy.id);
      this.state.effects.push({ id: `unstuck-${time}-${enemy.id}`, x: spawn.x + enemy.width / 2, y: spawn.y + enemy.height / 2, radius: 0, maxRadius: 38, color: '#8c62ff', lifeTime: 0, maxLifeTime: 280, type: 'circle', element: 'arcane' });
      return;
    }
    enemy.lastProgressTime = time;
  }

  canExitRoom(): boolean {
    return this.state.status === 'playing' && this.state.enemies.length === 0 && this.state.roomClearReady;
  }

  private updateRoomFlow(time: number): void {
    const living = this.livingEnemies().length;
    const deathPending = this.state.enemies.some(enemy => enemy.isDead);
    if (living === 0 && !deathPending && this.state.enemies.length === 0 && !this.roomAnnouncedClear) {
      this.roomAnnouncedClear = true;
      this.state.roomClearReady = true;
      this.state.roomClearAt = time;
      this.state.damageNumbers.push({ id: `clear-${time}`, x: this.state.player.x + 16, y: this.state.player.y - 24, value: isBossRoom(this.state.floor) ? 'BOSS BESIEGT · AUSGANG OFFEN' : 'RAUM FREI · AUSGANG OFFEN', color: '#d9b8ff', lifeTime: 0, maxLifeTime: 1800, scale: 0.9 });
      this.state.effects.push({ id: `clear-wave-${time}`, x: this.state.player.x + 16, y: this.state.player.y + 16, radius: 0, maxRadius: 64, color: '#b693ff', lifeTime: 0, maxLifeTime: 360, type: 'circle', element: 'arcane' });
    }

    const p = this.state.player;
    const tx = Math.floor((p.x + 16) / TILE_SIZE);
    const ty = Math.floor((p.y + 16) / TILE_SIZE);
    if (this.state.map.tiles[ty]?.[tx] !== TileType.STAIRS_DOWN) return;
    if (!this.canExitRoom()) {
      this.state.exitHintCount = living + (deathPending ? 1 : 0);
      this.state.exitHintUntil = time + 850;
      return;
    }
    this.nextRoom();
  }

  private nextRoom(): void {
    if (!this.canExitRoom()) return;
    const completedChapter = this.state.floor >= CHAPTER_ROOMS;
    this.state.floor = completedChapter ? 1 : this.state.floor + 1;
    if (completedChapter) this.state.chapter++;
    this.state.map = generateRunRoom(this.state.floor);
    this.state.player.x = this.state.map.startX * TILE_SIZE + 4;
    this.state.player.y = this.state.map.startY * TILE_SIZE + 4;
    this.state.player.level++;
    this.state.player.xp = 0;
    this.state.enemies = [];
    this.state.items = [];
    this.state.effects = [];
    this.state.particles = [];
    this.state.damageNumbers = [];
    this.state.roomClearReady = false;
    this.state.roomClearAt = 0;
    this.state.exitHintUntil = 0;
    this.state.exitHintCount = 0;
    this.roomAnnouncedClear = false;
    this.enemyWindups.clear();
    this.boneArcherShots.clear();
    this.spawnRoom();
    this.state.status = 'levelup';
    this.saveNow(completedChapter ? 'chapter-complete' : 'room-complete');
    this.cueAudio('portal');
    this.emit();
  }

  private spawnRoom(): void {
    const room = this.state.floor;
    const chapterScale = 1 + (this.state.chapter - 1) * 0.36;
    const roomScale = 1 + (room - 1) * 0.055;
    const map = this.state.map;
    const now = performance.now();
    const spawnId = Date.now();
    this.roomAnnouncedClear = false;
    this.state.roomClearReady = false;
    this.state.roomClearAt = 0;
    this.enemyWindups.clear();
    this.boneArcherShots.clear();

    if (isBossRoom(room)) {
      const bossPoint = getRoomSpawnPoints(room)[0];
      const bossSize = ENEMY_STATS.boss.size;
      const spawn = sceneSpawnToGame(bossPoint, map.width, map.height, bossSize);
      const bossScale = chapterScale * roomScale * (room === 50 ? 1.18 : 1);
      this.state.enemies.push(this.makeEnemy('boss', spawn.x, spawn.y, bossScale, now, spawnId, 0));
      return;
    }

    const encounter = getEncounterPlan(room);
    const points = getRoomSpawnPoints(room);
    const count = Math.min(points.length, encounter.length);

    for (let i = 0; i < count; i++) {
      const type = encounter[i];
      const size = ENEMY_STATS[type].size;
      const point = points[i % points.length];
      const spawn = sceneSpawnToGame(point, map.width, map.height, size);
      if (!isWalkable(map, spawn.x + size / 2, spawn.y + size / 2)) continue;
      if (collidesWithRoomProp(room, map.width, map.height, spawn.x, spawn.y, size, size, 0.22)) continue;
      this.state.enemies.push(this.makeEnemy(type, spawn.x, spawn.y, chapterScale * roomScale, now, spawnId, i));
    }
  }

  private makeEnemy(type: EnemyType, x: number, y: number, scale: number, now: number, spawnId: number, index: number): Enemy {
    const base = ENEMY_STATS[type];
    const attackScale = 1 + Math.max(0, scale - 1) * 0.62;
    return {
      id: `${spawnId}-${this.state.floor}-${index}`, type: 'enemy', enemyType: type, x, y, width: base.size, height: base.size, vx: 0, vy: 0,
      hp: Math.round(base.hp * scale), maxHp: Math.round(base.hp * scale), attack: Math.round(base.attack * attackScale), defense: base.defense,
      speed: base.speed, color: base.color, state: 'chase', targetX: x, targetY: y, nextAttackTime: now + 500, flashUntil: 0,
      spawnTime: now + index * 40, lastAttackTime: 0, deathTime: 0, deathDuration: type === 'boss' ? BOSS_DEATH_MS : NORMAL_DEATH_MS, isDead: false,
      lastHitTime: 0, burnUntil: 0, nextBurnTick: 0, frostUntil: 0, frostSlow: 0,
      lastProgressX: x, lastProgressY: y, lastProgressTime: now,
    };
  }

  private livingEnemies(): Enemy[] {
    return this.state.enemies.filter(enemy => enemy.hp > 0 && !enemy.isDead);
  }

  private updateEffects(dt: number, time: number, previousX: number, previousY: number): void {
    for (let i = this.state.damageNumbers.length - 1; i >= 0; i--) {
      const damage = this.state.damageNumbers[i];
      damage.lifeTime += dt;
      damage.y -= dt / 1000 * 20;
      if (damage.lifeTime >= damage.maxLifeTime) this.state.damageNumbers.splice(i, 1);
    }
    for (let i = this.state.effects.length - 1; i >= 0; i--) {
      const effect = this.state.effects[i];
      if (effect.fromEnemyId && effect.id.startsWith('telegraph-bone-lane-')) {
        const windup = this.enemyWindups.get(effect.fromEnemyId);
        if (windup?.lane) {
          // A warning starts when aiming starts. Do not spend the already elapsed
          // render frame on a newly spawned warning; let resolution own removal.
          effect.lifeTime = Math.max(0, Math.min(effect.maxLifeTime, time - (windup.hitAt - effect.maxLifeTime)));
        } else {
          this.state.effects.splice(i, 1);
          this.boneArcherWarningChanged = true;
        }
        continue;
      }
      const shot = this.boneArcherShots.get(effect.id);
      if (shot) {
        if (shot.spent) {
          this.boneArcherShots.delete(effect.id);
          this.state.effects.splice(i, 1);
          continue;
        }
        // A newly released arrow has not traveled during the frame that created it.
        if (shot.releasedAt === time) continue;
        const { lane } = shot;
        const p = this.state.player;
        const nextAge = Math.min(effect.maxLifeTime, effect.lifeTime + dt);
        // Only interpolate up to the exact expiry within a long frame.
        const portion = dt > 0 ? (nextAge - effect.lifeTime) / dt : 0;
        const x0 = previousX + 16, y0 = previousY + 16;
        const x1 = x0 + (p.x - previousX) * portion, y1 = y0 + (p.y - previousY) * portion;
        const forward = (x: number, y: number) => (x - lane.x) * lane.dx + (y - lane.y) * lane.dy;
        const gap0 = forward(x0, y0) - lane.length * effect.lifeTime / effect.maxLifeTime;
        const gap1 = forward(x1, y1) - lane.length * nextAge / effect.maxLifeTime;
        // Solve for the crossing across the simulation step, even when a frame is late.
        if (gap0 > 0 && gap1 <= 0) {
          const cross = gap0 / (gap0 - gap1);
          const hitX = x0 + (x1 - x0) * cross, hitY = y0 + (y1 - y0) * cross;
          // Use the time the projectile crossed the player, not the end of a delayed frame.
          // An accepted dash protects its whole swept movement in this simulation step.
          const hitTime = p.lastDodgeTime === time ? time : time - dt + (nextAge - effect.lifeTime) * cross;
          if (isInsideBoneArcherLane(lane, hitX, hitY)
              && !this.shotPathBlocked(lane.x, lane.y, hitX, hitY, 0.08)
              && hitTime > p.invincibleUntil && p.hp > 0) {
            effect.lifeTime += (nextAge - effect.lifeTime) * cross;
            shot.spent = true;
            this.applyEnemyHit(shot.attack, shot.index, false, time, hitTime, `hit-${effect.id}`);
            continue;
          }
        }
      }
      effect.lifeTime += dt;
      if (effect.lifeTime >= effect.maxLifeTime) {
        this.boneArcherShots.delete(effect.id);
        this.state.effects.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.state.particles.length - 1; i >= 0; i--) {
      const p = this.state.particles[i];
      p.lifeTime += dt;
      p.x += p.vx * dt / 1000;
      p.y += p.vy * dt / 1000;
      if (p.drag) { p.vx *= p.drag; p.vy *= p.drag; }
      if (p.gravity) p.vy += p.gravity * dt / 1000;
      if (p.lifeTime >= p.maxLifeTime) this.state.particles.splice(i, 1);
    }
  }

  private blockedByRoomProp(entity: { x: number; y: number; width: number; height: number }) {
    return !this.ignoreRoomPropCollisions && collidesWithRoomProp(this.state.floor, this.state.map.width, this.state.map.height, entity.x, entity.y, entity.width, entity.height);
  }

  private moveEntity(entity: { x: number; y: number; width: number; height: number }, dx: number, dy: number): void {
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = Math.max(1, Math.ceil(distance / 6));
    const stepX = dx / steps;
    const stepY = dy / steps;

    for (let step = 0; step < steps; step++) {
      if (stepX !== 0) {
        entity.x += stepX;
        const ex = entity.x + (stepX > 0 ? entity.width : 0);
        const blockedByTiles = !isWalkable(this.state.map, ex, entity.y + entity.height / 2)
          || !isWalkable(this.state.map, ex, entity.y + 2)
          || !isWalkable(this.state.map, ex, entity.y + entity.height - 2);
        if (blockedByTiles || this.blockedByRoomProp(entity)) entity.x -= stepX;
      }
      if (stepY !== 0) {
        entity.y += stepY;
        const ey = entity.y + (stepY > 0 ? entity.height : 0);
        const blockedByTiles = !isWalkable(this.state.map, entity.x + entity.width / 2, ey)
          || !isWalkable(this.state.map, entity.x + 2, ey)
          || !isWalkable(this.state.map, entity.x + entity.width - 2, ey);
        if (blockedByTiles || this.blockedByRoomProp(entity)) entity.y -= stepY;
      }
    }
  }

  private emit(): void {
    this.onStateChange({
      ...this.state,
      player: { ...this.state.player, facing: { ...this.state.player.facing } },
      enemies: this.state.enemies.map(enemy => ({ ...enemy })),
      items: this.state.items.map(item => ({ ...item })),
      damageNumbers: this.state.damageNumbers.map(number => ({ ...number })),
      particles: this.state.particles.map(particle => ({ ...particle })),
      effects: this.state.effects.map(effect => ({ ...effect })),
      upgradeChoices: [...this.state.upgradeChoices],
      runSkills: { ...this.state.runSkills },
      camera: { ...this.state.camera },
    });
  }

  private spawnLoot(x: number, y: number, _enemyType: EnemyType): void {
    if (Math.random() >= 0.05) return;
    const now = Date.now();
    const id = ++this.lootCounter;
    let cx = x + (Math.random() - 0.5) * 14;
    let cy = y + (Math.random() - 0.5) * 14;
    if (!isWalkable(this.state.map, cx, cy) || collidesWithRoomProp(this.state.floor, this.state.map.width, this.state.map.height, cx - 8, cy - 8, 16, 16)) { cx = x; cy = y; }
    this.state.items.push({
      id: `potion-${id}`, type: 'item', itemType: 'potion', value: 25,
      x: cx - 8, y: cy - 8, width: 16, height: 16, vx: 0, vy: 0, color: '#ff6b6b', spawnTime: now,
    });
  }

  private pickupItems(time: number): void {
    const p = this.state.player;
    const px = p.x + p.width / 2;
    const py = p.y + p.height / 2;
    const pickupRadius = 30;
    const magnetRadius = 92;
    for (let i = this.state.items.length - 1; i >= 0; i--) {
      const item = this.state.items[i];
      const ix = item.x + item.width / 2;
      const iy = item.y + item.height / 2;
      const dist = Math.max(1, Math.hypot(px - ix, py - iy));
      if (dist < pickupRadius) {
        if (item.itemType === 'potion') {
          const heal = Math.min(item.value, p.maxHp - p.hp);
          if (heal > 0) p.hp += heal;
          this.state.damageNumbers.push({ id: `heal-${time}-${i}`, x: ix + (Math.random() - 0.5) * 10, y: iy - 8, value: `+${heal}`, color: '#43c968', lifeTime: 0, maxLifeTime: 700, scale: 1.05 });
          this.state.effects.push({ id: `heal-wave-${time}-${i}`, x: px, y: py, radius: 0, maxRadius: 54, color: '#67e89a', lifeTime: 0, maxLifeTime: 420, type: 'circle', element: 'normal' });
          this.state.particles.push(...makeParticles(px, py, '#67e89a', 10, 64, 2.4));
        }
        this.state.items.splice(i, 1);
        continue;
      }
      if (dist < magnetRadius) {
        const speed = 210;
        item.x += (px - ix) / dist * speed * 0.016;
        item.y += (py - iy) / dist * speed * 0.016;
      }
    }
  }
}

export type GameState = RunGameState;
