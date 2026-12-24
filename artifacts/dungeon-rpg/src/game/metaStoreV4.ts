import { DAILY_TASK_POOL } from './dailyQuests';
import { redesignedEquipmentCombatModifiers } from './equipmentCombatV4';
import { preserveLegacyLoadoutDeltaAnchor } from './saveManager';
import { ACTIVE_EQUIPMENT, ACTIVE_EQUIPMENT_IDS, ACTIVE_EQUIPMENT_SLOTS, isActiveEquipmentId, legacyReplacementFor } from './equipmentRedesign';
import { knownEquipmentId, migrateLegacyMetaToV4, normalizeProgress, numericProgressValue } from './metaMigrationV4';
import type { EquipmentId, EquipmentSlot, MetaProgression } from './metaProgressionTypes';

const META_KEY = 'dungeon-veil-meta';
export const EQUIPMENT_SLOTS: readonly EquipmentSlot[] = ACTIVE_EQUIPMENT_SLOTS;
const RETIRED_TALISMAN_COMPAT = undefined as unknown as EquipmentId;

const DEFAULT_META: MetaProgression = {
  version: 4,
  rank: 1,
  xp: 0,
  dust: 0,
  gold: 0,
  owned: {
    'ash-bow': { level: 1, copies: 0 },
    'ranger-quiver': { level: 1, copies: 0 },
    'ranger-cloak': { level: 1, copies: 0 },
  },
  equipped: {
    bow: 'ash-bow',
    quiver: 'ranger-quiver',
    armor: 'ranger-cloak',
    talisman: RETIRED_TALISMAN_COMPAT,
  },
  cosmeticUnlocks: [],
  migrationCompensation: { gold: 0, dust: 0, copies: 0 },
  rewardLedger: [],
  currentRunId: '',
};

export function xpForNextRank(rank: number) {
  return 1200 + Math.max(0, Math.floor(Number(rank) || 1) - 1) * 300;
}

// Canonical sortable calendar identity is shared with the payout path.
export function isCanonicalDailyRewardDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

function normalizeV4(parsed: any): MetaProgression {
  const owned: MetaProgression['owned'] = {};
  for (const id of ACTIVE_EQUIPMENT_IDS) {
    const progress = normalizeProgress(parsed?.owned?.[id]);
    if (progress) owned[id] = progress;
  }
  owned['ash-bow'] ??= { level: 1, copies: 0 };
  owned['ranger-quiver'] ??= { level: 1, copies: 0 };
  owned['ranger-cloak'] ??= { level: 1, copies: 0 };

  const equipped: MetaProgression['equipped'] = {
    bow: DEFAULT_META.equipped.bow,
    quiver: DEFAULT_META.equipped.quiver,
    armor: DEFAULT_META.equipped.armor,
    talisman: RETIRED_TALISMAN_COMPAT,
  };
  for (const slot of ACTIVE_EQUIPMENT_SLOTS) {
    const id = parsed?.equipped?.[slot];
    if (isActiveEquipmentId(id) && ACTIVE_EQUIPMENT[id].slot === slot && owned[id]) equipped[slot] = id;
  }

  const cosmeticUnlocks: EquipmentId[] = Array.isArray(parsed?.cosmeticUnlocks)
    ? parsed.cosmeticUnlocks.filter((value: unknown): value is EquipmentId => knownEquipmentId(value))
    : [];

  const currentRunId = typeof parsed?.currentRunId === 'string' ? parsed.currentRunId : '';
  const receipt = parsed?.huntRewardReceipt;
  const huntRewardReceipt = receipt?.runId === currentRunId && currentRunId
    && Number.isInteger(receipt.chapter) && receipt.chapter >= 1 && Array.isArray(receipt.floors)
    ? { runId: currentRunId, chapter: receipt.chapter as number, floors: [...new Set<number>(receipt.floors.filter((floor: unknown): floor is number => Number.isInteger(floor) && Number(floor) >= 1 && Number(floor) <= 100))].slice(0, 5) }
    : undefined;
  const dailyReceipt = parsed?.dailyRewardReceipt;
  const dailyRewardReceipt = isCanonicalDailyRewardDate(dailyReceipt?.date) && Array.isArray(dailyReceipt.taskIds)
    ? { date: dailyReceipt.date as string, taskIds: [...new Set<string>(dailyReceipt.taskIds.filter((id: unknown): id is string =>
      typeof id === 'string' && DAILY_TASK_POOL.some(task => task.id === id)))] }
    : undefined;
  return {
    version: 4,
    rank: Math.max(1, Math.floor(numericProgressValue(parsed?.rank) || 1)),
    xp: numericProgressValue(parsed?.xp),
    dust: numericProgressValue(parsed?.dust),
    gold: numericProgressValue(parsed?.gold),
    owned,
    equipped,
    cosmeticUnlocks: [...new Set(cosmeticUnlocks)],
    migrationCompensation: {
      gold: numericProgressValue(parsed?.migrationCompensation?.gold),
      dust: numericProgressValue(parsed?.migrationCompensation?.dust),
      copies: numericProgressValue(parsed?.migrationCompensation?.copies),
    },
    rewardLedger: Array.isArray(parsed?.rewardLedger) ? parsed.rewardLedger.filter((key: unknown): key is string => typeof key === 'string').slice(-300) : [],
    currentRunId,
    ...(huntRewardReceipt ? { huntRewardReceipt } : {}),
    ...(dailyRewardReceipt ? { dailyRewardReceipt } : {}),
  };
}

export function loadMetaProgression(): MetaProgression {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return structuredClone(DEFAULT_META);
    const parsed = JSON.parse(raw) as any;
    const result = parsed?.version === 4 ? normalizeV4(parsed) : migrateLegacyMetaToV4(parsed);
    const shouldRewrite = parsed?.version !== 4 || Object.prototype.hasOwnProperty.call(parsed?.equipped ?? {}, 'talisman');
    if (shouldRewrite) saveMetaProgression(result);
    return result;
  } catch {
    return structuredClone(DEFAULT_META);
  }
}

export function saveMetaProgression(meta: MetaProgression): MetaProgression {
  const normalized = normalizeV4({ ...meta, version: 4 });
  localStorage.setItem(META_KEY, JSON.stringify(normalized));
  window.dispatchEvent(new Event('dungeon-veil-meta-changed'));
  return normalized;
}

export function beginMetaRun() {
  const meta = loadMetaProgression();
  meta.currentRunId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  saveMetaProgression(meta);
  return meta.currentRunId;
}

export function collectMetaEquipmentDrop(rawId: EquipmentId) {
  const id = isActiveEquipmentId(rawId) ? rawId : legacyReplacementFor(rawId);
  const meta = loadMetaProgression();
  const existing = meta.owned[id];
  const duplicate = Boolean(existing);
  if (existing) existing.copies = Math.min(999, existing.copies + 1);
  else meta.owned[id] = { level: 1, copies: 0 };
  const saved = saveMetaProgression(meta);
  return { meta: saved, duplicate, progress: saved.owned[id]! };
}

export function equipMetaItem(rawId: EquipmentId) {
  const id = isActiveEquipmentId(rawId) ? rawId : legacyReplacementFor(rawId);
  const meta = loadMetaProgression();
  if (!meta.owned[id]) return meta;
  const slot = ACTIVE_EQUIPMENT[id].slot;
  if (meta.equipped[slot] === id || !preserveLegacyLoadoutDeltaAnchor(redesignedEquipmentCombatModifiers(meta))) return meta;
  meta.equipped[slot] = id;
  return saveMetaProgression(meta);
}
