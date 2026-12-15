import { CLASS_DEFS, ClassKey } from './classes';
import type { AppliedEquipmentStats } from './entities';
import { DungeonMap, generateDungeon } from './dungeon';
import { UpgradeKey } from '../i18n/translations';
import { normalizeChapter, normalizeClaimedChapterRewards, normalizeRoom } from './chapterProgression';

const SAVE_KEY = 'dungeon-veil-save';
export const SAVE_EVENT = 'dungeon-veil-save-changed';
export const SAVE_VERSION = 5;

export interface SaveData {
  saveVersion?: number;
  saveReason?: string;
  equipmentV4Applied?: boolean;
  appliedEquipmentStats?: AppliedEquipmentStats;
  legacyLoadoutDeltaAnchor?: AppliedEquipmentStats;
  playerName: string;
  playerClass: ClassKey;
  floor: number;
  chapter?: number;
  claimedChapterRewards?: number[];
  runSkills?: Partial<Record<UpgradeKey, number>>;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  attackRange: number;
  skillRange: number;
  killCount: number;
  worldX: number;
  worldY: number;
  dungeonEntranceX: number;
  dungeonEntranceY: number;
  playerX: number;
  playerY: number;
  inDungeon: boolean;
  overworldMap: DungeonMap;
  dungeonMap?: DungeonMap;
  savedAt: number;
}

function rebuildDungeon(floor: number): DungeonMap {
  if (floor <= 1) return generateDungeon(32, 32, 8, 1);
  const numRooms = Math.min(15, 6 + Math.floor(floor / 2));
  const width = 32 + floor * 2;
  const height = 32 + floor * 2;
  return generateDungeon(width, height, numRooms, floor);
}

function persistentRunSkills(skills: Partial<Record<UpgradeKey, number>> | undefined): Partial<Record<UpgradeKey, number>> {
  const persistent = { ...(skills ?? {}) };
  delete persistent.heal;
  delete persistent.veilCache;
  delete persistent.goldCache;
  return persistent;
}

function emitSaveChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SAVE_EVENT));
}

export function saveGame(data: SaveData): boolean {
  try {
    const { dungeonMap: _dungeonMap, ...compactData } = data;
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      ...compactData,
      floor: normalizeRoom(compactData.floor),
      chapter: normalizeChapter(compactData.chapter ?? 1),
      claimedChapterRewards: normalizeClaimedChapterRewards(compactData.claimedChapterRewards),
      runSkills: persistentRunSkills(compactData.runSkills),
      saveVersion: SAVE_VERSION,
    }));
    emitSaveChange();
    return true;
  } catch (error) {
    console.error('Dungeon Veil save failed', error);
    return false;
  }
}

export function loadGame(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SaveData;
    if (!parsed || typeof parsed.playerName !== 'string' || !parsed.overworldMap) return null;
    if (!['warrior', 'mage', 'archer'].includes(parsed.playerClass)) return null;

    const inDungeon = !!parsed.inDungeon;
    const floor = normalizeRoom(parsed.floor);
    return {
      ...parsed,
      floor,
      saveVersion: parsed.saveVersion ?? 1,
      chapter: normalizeChapter(parsed.chapter ?? 1),
      claimedChapterRewards: normalizeClaimedChapterRewards(parsed.claimedChapterRewards),
      runSkills: persistentRunSkills(parsed.runSkills),
      inDungeon,
      dungeonMap: inDungeon ? (parsed.dungeonMap ?? rebuildDungeon(floor)) : undefined,
      worldX: Number.isFinite(parsed.worldX) ? parsed.worldX : parsed.playerX ?? 0,
      worldY: Number.isFinite(parsed.worldY) ? parsed.worldY : parsed.playerY ?? 0,
      playerX: Number.isFinite(parsed.playerX) ? parsed.playerX : parsed.worldX ?? 0,
      playerY: Number.isFinite(parsed.playerY) ? parsed.playerY : parsed.worldY ?? 0,
      savedAt: Number.isFinite(parsed.savedAt) ? parsed.savedAt : Date.now(),
    };
  } catch (error) {
    console.error('Dungeon Veil save load failed', error);
    return null;
  }
}

// V5 aggregate checkpoints did not store their equipment breakdown. Some
// checkpoints are known to already include gear; a fresh Room 1 restart is not.
export function isEquippedLegacyCheckpoint(save: SaveData): boolean {
  if (save.playerClass !== 'archer' || save.saveVersion !== 5) return false;
  const base = CLASS_DEFS.archer;
  const isFreshEntry = (save.chapter ?? 1) === 1 && save.floor === 1 && save.level === 1
    && (save.killCount ?? 0) === 0 && !Object.values(save.runSkills ?? {}).some(Boolean)
    && save.hp === base.maxHp && save.maxHp === base.maxHp && save.attack === base.attack
    && save.defense === base.defense && save.speed === base.speed;
  return ['equipment-loadout', 'dungeon-session', 'session', 'leave-run', 'ability', 'room-complete', 'chapter-complete'].includes(save.saveReason ?? '')
    // Older builds discarded the checkpoint reason on rename. Preserve an
    // aggregate rather than applying gear again; never infer a pending gift.
    || ((save.saveReason === 'restart-room' || save.saveReason === 'player-name-change') && !isFreshEntry);
}

// Record equipment as observed immediately BEFORE a local mutation, to apply
// only the observed change on Continue. This is not a reconstruction of what
// was worn when an old aggregate save was created.
export function preserveLegacyLoadoutDeltaAnchor(observed: AppliedEquipmentStats): boolean {
  const save = loadGame();
  if (!save || save.inDungeon || save.equipmentV4Applied !== undefined || !isEquippedLegacyCheckpoint(save)
    || save.appliedEquipmentStats || save.legacyLoadoutDeltaAnchor) return true;
  return saveGame({ ...save, legacyLoadoutDeltaAnchor: {
    attackFlat: observed.attackFlat, defense: observed.defense, maxHp: observed.maxHp, attackRange: observed.attackRange,
  } });
}

export function renameSavedPlayerName(playerName: string): SaveData | null {
  const name = String(playerName ?? '').trim().replace(/\s+/g, ' ').slice(0, 18);
  if (name.length < 2) return null;
  const current = loadGame();
  if (!current) return null;
  const next: SaveData = {
    ...current,
    playerName: name,
    // Keep the checkpoint: Solo resume needs it for gear and pending gifts.
    savedAt: Date.now(),
  };
  return saveGame(next) ? next : null;
}

export function hasSave(): boolean {
  return loadGame() !== null;
}

export function clearSave(): void {
  localStorage.removeItem(SAVE_KEY);
  emitSaveChange();
}
