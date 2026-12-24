import type { GameEngine } from './runEngine';
import { recordPlayerProfileQuestCompleted } from './playerProfile';
import { isBossRoom } from './chapterRun';
import { dailyTaskIdsForDate, taskById, tasksForDate, type DailyMetric, type DailyTaskId } from './dailyQuests';
import { activeWeeklyRiftId } from './weeklyRiftRun';
import { grantMetaDust, migrateLegacySigilsToDust } from './metaCurrency';
import { isCanonicalDailyRewardDate, loadMetaProgression, saveMetaProgression } from './metaProgression';
import { getEncounterFamilyPlan } from './encounterPlan';
import { isEnemyFamilyId, type EnemyFamilyId } from './enemyRegistry';
import { bindCanonicalEnemyFamilies, canonicalFamilyIdForEnemy } from './enemyFamilyRuntime';
import { takeSoloHuntQaRoll, takeSoloHuntQaRelicMiss } from './soloHuntQaRoll';
import {
  VEIL_RELICS,
  advanceGuardianCrownForCurrentRun,
  equippedVeilRelic,
  rollVeilRelicDrop,
  unlockVeilRelic,
  type VeilRelicId,
} from './veilRelics';

const STORAGE_KEY = 'dungeon-veil-retention-v2';
const LEGACY_STORAGE_KEY = 'dungeon-veil-retention-v1';
type DailyProgress = Record<DailyMetric, number>;
type HuntPlan = { floor: number; slot: number; enemyType: string; name: string; variant: number; claimed: boolean };
type HuntSchedule = { runId: string; chapter: number; lastEvaluated: number; spawned: number; spawnedFloors: number[]; closed: boolean; lastHuntFloor: number; roomsSince: number; pending?: HuntPlan };
type PendingRelicDrop = { relicId: VeilRelicId; roomKey: string; source: 'hunt' | 'boss' };

export type RetentionProfile = {
  currencyVersion: 2;
  sigils: 0;
  huntSchedule?: HuntSchedule;
  daily: { date: string; selected: DailyTaskId[]; progress: DailyProgress; claimed: DailyTaskId[] };
  codex: {
    enemies: EnemyFamilyId[];
    enemyKills: Partial<Record<EnemyFamilyId, number>>;
    bosses: string[];
    hunts: string[];
    relics: string[];
  };
};

export type RunRetentionState = {
  roomKey: string;
  roomClearKey: string;
  processedDeaths: Set<string>;
  huntTargetId: string;
  roomsSinceHunt: number;
  huntChapter: number;
  huntsSpawnedThisChapter: number;
  lastHuntFloor: number;
  lastAuraAt: number;
  pendingRelics: Map<string, PendingRelicDrop>;
  soloHunt?: HuntSchedule;
};

const HUNT_NAMES = ['Aschenjäger', 'Der Runenlose', 'Nachtklaue', 'Knochenrufer', 'Veyra die Verlorene', 'Schleierhetzer'];

function localDateKey(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
function emptyProgress(): DailyProgress {
  return { rooms: 0, kills: 0, hunts: 0, fireKills: 0, frostKills: 0, highHpRooms: 0, bossKills: 0, deepestRoom: 0, rankTwoGifts: 0, relicFinds: 0 };
}
function emptyProfile(): RetentionProfile {
  const date = localDateKey();
  return { currencyVersion: 2, sigils: 0, daily: { date, selected: dailyTaskIdsForDate(date), progress: emptyProgress(), claimed: [] }, codex: { enemies: [], enemyKills: {}, bosses: [], hunts: [], relics: [] } };
}
function unique<T extends string>(values: T[]): T[] { return [...new Set(values)]; }
function safeNumber(value: unknown): number { return Math.max(0, Number(value ?? 0) || 0); }
function enemyFamilyArray(value: unknown): EnemyFamilyId[] {
  return unique((Array.isArray(value) ? value : []).filter((item): item is EnemyFamilyId => typeof item === 'string' && isEnemyFamilyId(item)));
}
function enemyKillRecord(value: unknown): Partial<Record<EnemyFamilyId, number>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Partial<Record<EnemyFamilyId, number>> = {};
  for (const [key, raw] of Object.entries(value)) if (isEnemyFamilyId(key) && key !== 'boss') result[key] = Math.floor(safeNumber(raw));
  return result;
}

function normalizeHuntSchedule(raw: any): HuntSchedule | undefined {
  const validInt = (n: unknown, min: number, max: number) => Number.isInteger(n) && Number(n) >= min && Number(n) <= max;
  if (!raw || typeof raw.runId !== 'string' || !raw.runId || !validInt(raw.chapter, 1, Number.MAX_SAFE_INTEGER)
      || !validInt(raw.lastEvaluated, 0, 100) || !validInt(raw.spawned, 0, 5)
      || typeof raw.closed !== 'boolean' || !Array.isArray(raw.spawnedFloors)
      || raw.spawnedFloors.length !== raw.spawned || raw.spawnedFloors.some((floor: unknown) => !validInt(floor, 1, 100))
      || new Set(raw.spawnedFloors).size !== raw.spawned || raw.spawnedFloors.some((floor: number, index: number) => floor > raw.lastEvaluated || index > 0 && floor - raw.spawnedFloors[index - 1] < 7)
      || (raw.spawned ? Math.max(...raw.spawnedFloors) !== raw.lastHuntFloor : raw.lastHuntFloor !== -99)
      || !validInt(raw.lastHuntFloor, -99, 100) || !validInt(raw.roomsSince, 0, 100)) return undefined;
  const pending = raw.pending;
  if (pending && (!validInt(pending.floor, 1, 100) || pending.floor !== raw.lastHuntFloor || pending.floor !== raw.lastEvaluated || !raw.spawnedFloors.includes(pending.floor)
      || !validInt(pending.slot, 0, 99) || typeof pending.enemyType !== 'string'
      || !HUNT_NAMES.includes(pending.name) || !validInt(pending.variant, 0, 2) || typeof pending.claimed !== 'boolean')) return undefined;
  return { runId: raw.runId, chapter: raw.chapter, lastEvaluated: raw.lastEvaluated, spawned: raw.spawned, spawnedFloors: [...raw.spawnedFloors], closed: raw.closed,
    lastHuntFloor: raw.lastHuntFloor, roomsSince: raw.roomsSince, ...(pending ? { pending: { floor: pending.floor, slot: pending.slot,
      enemyType: pending.enemyType, name: pending.name, variant: pending.variant, claimed: pending.claimed } } : {}) };
}

export function loadRetentionProfile(): RetentionProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as any : {};
    const fallback = emptyProfile();
    const date = typeof parsed.daily?.date === 'string' ? parsed.daily.date : fallback.daily.date;
    const legacyProgress = { ...emptyProgress(), rooms: safeNumber(parsed.daily?.rooms), kills: safeNumber(parsed.daily?.kills), hunts: safeNumber(parsed.daily?.hunts) };
    const sourceProgress = parsed.daily?.progress ?? legacyProgress;
    const progress = emptyProgress();
    (Object.keys(progress) as DailyMetric[]).forEach(metric => { progress[metric] = safeNumber(sourceProgress?.[metric]); });
    const selected = Array.isArray(parsed.daily?.selected)
      ? parsed.daily.selected.filter((id: unknown): id is DailyTaskId => typeof id === 'string' && taskById(id as DailyTaskId).id === id)
      : dailyTaskIdsForDate(date);
    const claimed = Array.isArray(parsed.daily?.claimed)
      ? parsed.daily.claimed.filter((id: unknown): id is DailyTaskId => typeof id === 'string' && selected.includes(id as DailyTaskId))
      : [];
    const profile: RetentionProfile = {
      currencyVersion: 2,
      sigils: 0,
      huntSchedule: normalizeHuntSchedule(parsed.huntSchedule),
      daily: { date, selected: selected.length === 3 ? selected : dailyTaskIdsForDate(date), progress, claimed },
      codex: {
        enemies: enemyFamilyArray(parsed.codex?.enemies),
        enemyKills: enemyKillRecord(parsed.codex?.enemyKills),
        bosses: unique(Array.isArray(parsed.codex?.bosses) ? parsed.codex.bosses.filter((item: unknown): item is string => typeof item === 'string') : []),
        hunts: unique(Array.isArray(parsed.codex?.hunts) ? parsed.codex.hunts.filter((item: unknown): item is string => typeof item === 'string') : []),
        relics: unique(Array.isArray(parsed.codex?.relics) ? parsed.codex.relics.filter((item: unknown): item is string => typeof item === 'string') : []),
      },
    };
    if (parsed.currencyVersion !== 2) {
      const legacySigils = safeNumber(parsed.sigils);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profile)); } catch {}
      if (legacySigils > 0) migrateLegacySigilsToDust(legacySigils);
    }
    if (profile.daily.date !== localDateKey()) return { ...profile, daily: emptyProfile().daily };
    return profile;
  } catch { return emptyProfile(); }
}

export function currentDailyTasks(profile = loadRetentionProfile()) { return profile.daily.selected.map(taskById); }
export function dailyProgressForTask(profile: RetentionProfile, taskId: DailyTaskId): number {
  const task = taskById(taskId);
  return Math.min(task.target, profile.daily.progress[task.metric] ?? 0);
}
function notifyProfile(profile: RetentionProfile): void { window.dispatchEvent(new CustomEvent('dungeon-veil-retention-update', { detail: profile })); }
function saveProfile(profile: RetentionProfile): void { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profile)); } catch {} notifyProfile(profile); }
function toast(title: string, text: string, tone: 'hunt' | 'daily' | 'relic' = 'daily'): void { window.dispatchEvent(new CustomEvent('dungeon-veil-retention-toast', { detail: { title, text, tone } })); }
// A paid daily receipt and its dust are a single normalized wallet write.
// Retention's claimed/progress and profile quest count are secondary.
function reconcilePaidDailies(profile: RetentionProfile): boolean {
  try {
    if (!isCanonicalDailyRewardDate(profile.daily.date) || profile.daily.date !== localDateKey()) return false;
    const meta = loadMetaProgression();
    const receipt = meta.dailyRewardReceipt;
    if (profile.daily.date !== localDateKey() || receipt && receipt.date > profile.daily.date) return false;
    const paid = receipt?.date === profile.daily.date ? receipt.taskIds : [];
    for (const task of currentDailyTasks(profile)) {
      if (!paid.includes(task.id)) continue;
      if (!profile.daily.claimed.includes(task.id)) profile.daily.claimed.push(task.id);
      profile.daily.progress[task.metric] = Math.max(profile.daily.progress[task.metric], task.target);
    }
    // Preserve known historical claimed tasks from legacy profile without paying again.
    const union = [...new Set([...paid, ...profile.daily.claimed])];
    if (union.length && (receipt?.date !== profile.daily.date || union.length !== paid.length)) {
      if (!isCanonicalDailyRewardDate(profile.daily.date) || profile.daily.date !== localDateKey()) return false;
      meta.dailyRewardReceipt = { date: profile.daily.date, taskIds: union };
      saveMetaProgression(meta);
    }
    return true;
  } catch { return false; }
}
function claimCompletedDailies(profile: RetentionProfile): void {
  for (const task of currentDailyTasks(profile)) {
    if (profile.daily.claimed.includes(task.id) || dailyProgressForTask(profile, task.id) < task.target) continue;
    try {
      if (!isCanonicalDailyRewardDate(profile.daily.date) || profile.daily.date !== localDateKey()) return;
      const meta = loadMetaProgression();
      const receipt = meta.dailyRewardReceipt;
      if (profile.daily.date !== localDateKey() || receipt && receipt.date > profile.daily.date) return;
      const paid = receipt?.date === profile.daily.date ? receipt.taskIds : [];
      if (paid.includes(task.id)) {
        profile.daily.claimed.push(task.id);
        continue;
      }
      if (!isCanonicalDailyRewardDate(profile.daily.date) || profile.daily.date !== localDateKey()) return;
      meta.dailyRewardReceipt = { date: profile.daily.date, taskIds: [...paid, task.id] };
      meta.dust += task.reward;
      saveMetaProgression(meta);
      profile.daily.claimed.push(task.id);
      recordPlayerProfileQuestCompleted();
      toast(task.gold ? 'GOLD-AUFTRAG ERFÜLLT' : 'TAGESAUFTRAG ERFÜLLT', `${task.title} · +${task.reward} Schleierstaub`, task.gold ? 'relic' : 'daily');
    } catch { return; }
  }
}

function mutateProfile(mutator: (profile: RetentionProfile) => void): RetentionProfile {
  const profile = loadRetentionProfile();
  const walletReady = reconcilePaidDailies(profile);
  mutator(profile);
  profile.codex.enemies = unique(profile.codex.enemies.filter(id => id !== 'boss'));
  profile.codex.enemyKills = enemyKillRecord(profile.codex.enemyKills);
  profile.codex.bosses = unique(profile.codex.bosses);
  profile.codex.hunts = unique(profile.codex.hunts);
  profile.codex.relics = unique(profile.codex.relics);
  if (walletReady) claimCompletedDailies(profile);
  saveProfile(profile);
  return profile;
}

export function createRunRetentionState(): RunRetentionState {
  return { roomKey: '', roomClearKey: '', processedDeaths: new Set<string>(), huntTargetId: '', roomsSinceHunt: 0, huntChapter: 0, huntsSpawnedThisChapter: 0, lastHuntFloor: -99, lastAuraAt: 0, pendingRelics: new Map() };
}

function markDiscoveries(engine: GameEngine): void {
  bindCanonicalEnemyFamilies(engine);
  const familyIds = getEncounterFamilyPlan(engine.state.floor).filter(id => id !== 'boss');
  if (familyIds.length) mutateProfile(profile => { profile.codex.enemies.push(...familyIds); });
}
function updateRunDailyMetrics(engine: GameEngine): void {
  const rankTwoGifts = Object.entries(engine.state.runSkills).filter(([key, rank]) => key !== 'heal' && (rank ?? 0) >= 2).length;
  mutateProfile(profile => {
    profile.daily.progress.deepestRoom = Math.max(profile.daily.progress.deepestRoom, engine.state.floor);
    profile.daily.progress.rankTwoGifts = Math.max(profile.daily.progress.rankTwoGifts, rankTwoGifts);
  });
}
function prepareHuntChapter(engine: GameEngine, state: RunRetentionState): void {
  if (state.huntChapter === engine.state.chapter) return;
  state.huntChapter = engine.state.chapter;
  state.huntsSpawnedThisChapter = 0;
  state.lastHuntFloor = -99;
  state.roomsSinceHunt = 0;
}
function spawnHuntTarget(engine: GameEngine, state: RunRetentionState): void {
  prepareHuntChapter(engine, state);
  const relic = equippedVeilRelic();
  const riftActive = activeWeeklyRiftId() === 'empty-veil';
  const maxHunts = Math.min(5, 3 + (relic === 'ash-eye' ? 1 : 0) + (riftActive ? 1 : 0));
  if (state.huntsSpawnedThisChapter >= maxHunts) return;
  const minimumFloor = relic === 'ash-eye' ? 6 : 8;
  if (engine.state.floor < minimumFloor || isBossRoom(engine.state.floor)) return;
  if (engine.state.floor - state.lastHuntFloor < 7) return;
  const living = engine.state.enemies.filter(enemy => enemy.hp > 0 && !enemy.isDead);
  if (!living.length) return;
  const riftBonus = riftActive ? 0.22 : 0;
  const relicBonus = relic === 'ash-eye' ? 0.12 : 0;
  const chance = Math.min(0.16 + riftBonus + relicBonus + state.roomsSinceHunt * 0.075, riftActive ? 0.88 : relic === 'ash-eye' ? 0.78 : 0.68);
  if (Math.random() > chance) { state.roomsSinceHunt++; return; }
  const target = [...living].sort((a, b) => b.maxHp - a.maxHp)[0];
  const name = HUNT_NAMES[Math.floor(Math.random() * HUNT_NAMES.length)];
  const visualVariant = Math.floor(Math.random() * 3);
  state.huntsSpawnedThisChapter++;
  state.lastHuntFloor = engine.state.floor;
  state.roomsSinceHunt = 0;
  applyHuntTarget(engine, state, target, name, visualVariant, relic);
}
function applyHuntTarget(engine: GameEngine, state: RunRetentionState, target: GameEngine['state']['enemies'][number], name: string, visualVariant: number, relic: VeilRelicId | null): void {
  target.id = `${target.id}-hunt-${visualVariant}`;
  target.isHuntTarget = true;
  target.huntName = name;
  target.huntReward = 25;
  target.huntVisualVariant = visualVariant;
  target.width = Math.round(target.width * 1.16);
  target.height = Math.round(target.height * 1.16);
  target.maxHp = Math.max(target.maxHp + 80, Math.round(target.maxHp * 2.65));
  target.hp = target.maxHp;
  target.attack = Math.max(target.attack + 4, Math.round(target.attack * 1.38));
  target.speed *= 1.1;
  target.color = visualVariant === 1 ? '#c984ef' : visualVariant === 2 ? '#ed7656' : '#d9a94b';
  state.huntTargetId = target.id;
  const x = target.x + target.width / 2;
  const y = target.y + target.height / 2;
  engine.state.effects.push({ id: `hunt-spawn-outer-${Date.now()}`, x, y, radius: 0, maxRadius: 170, color: target.color, lifeTime: 0, maxLifeTime: 1150, type: 'circle', element: 'arcane' });
  engine.state.effects.push({ id: `hunt-spawn-inner-${Date.now()}`, x, y, radius: 0, maxRadius: 92, color: '#fff0a6', lifeTime: 0, maxLifeTime: 680, type: 'circle', element: 'arcane' });
  engine.state.damageNumbers.push({ id: `hunt-name-${Date.now()}`, x, y: target.y - 28, value: `JAGD: ${name.toUpperCase()}`, color: '#ffd775', lifeTime: 0, maxLifeTime: 2500, scale: 1.38 });
  toast(relic === 'ash-eye' ? 'DAS ASCHEAUGE REAGIERT' : 'JAGDZEICHEN ERKANNT', `${name} lauert in Raum ${engine.state.floor}`, 'hunt');
}
// Save the schedule before changing the encounter. Fail closed if persistence is unavailable.
function sameHuntSchedule(left: HuntSchedule | undefined, right: HuntSchedule | undefined): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
function persistHuntSchedule(schedule: HuntSchedule, expected: HuntSchedule | undefined): boolean {
  try {
    const profile = loadRetentionProfile();
    if (!sameHuntSchedule(profile.huntSchedule, expected)) return false;
    profile.huntSchedule = schedule;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    notifyProfile(profile);
    return true;
  } catch { return false; }
}
function huntSpawnSlot(id: string, floor: number): number | null {
  const match = id.match(new RegExp('^\\d+-' + floor + '-(\\d+)(?:-hunt-[0-2])?$'));
  return match ? Number(match[1]) : null;
}
function restoreSoloHunt(engine: GameEngine, state: RunRetentionState): void {
  const schedule = state.soloHunt, plan = schedule?.pending;
  if (!schedule || !plan || plan.claimed || schedule.closed || plan.floor !== engine.state.floor || schedule.chapter !== engine.state.chapter
      || !sameHuntSchedule(loadRetentionProfile().huntSchedule, schedule)) return;
  const meta = loadMetaProgression(), receipt = meta.huntRewardReceipt;
  if (meta.currentRunId !== schedule.runId || receipt && (receipt.chapter > schedule.chapter
      || receipt.chapter === schedule.chapter && receipt.floors.includes(plan.floor))) return;
  const target = engine.state.enemies.find(enemy => enemy.hp > 0 && !enemy.isDead
    && enemy.enemyType === plan.enemyType && huntSpawnSlot(enemy.id, plan.floor) === plan.slot);
  if (!target) return;
  if (target.isHuntTarget) { state.huntTargetId = target.id; return; }
  applyHuntTarget(engine, state, target, plan.name, plan.variant, equippedVeilRelic());
}
function scheduleSoloHunt(engine: GameEngine, state: RunRetentionState): void {
  const { floor, chapter } = engine.state;
  const meta = loadMetaProgression(), runId = meta.currentRunId, receipt = meta.huntRewardReceipt;
  state.soloHunt = undefined;
  if (!runId || receipt && receipt.chapter > chapter) return;
  const prior = loadRetentionProfile().huntSchedule;
  if (prior?.runId === runId && prior.chapter > chapter) return;
  const sameChapter = prior?.runId === runId && prior.chapter === chapter;
  // Unknown legacy current chapter: below earliest possible hunt is the only safe fresh boundary.
  let schedule: HuntSchedule = sameChapter ? structuredClone(prior)
    : { runId, chapter, lastEvaluated: 0, spawned: 0, spawnedFloors: [], closed: floor > 5, lastHuntFloor: -99, roomsSince: 0 };
  // Mixed restoration can retain a paid wallet but rewind the hunt schedule. Never reroll,
  // undercount, or show an already-paid target: close the unknown chapter conservatively.
  if (receipt?.chapter === chapter && receipt.floors.some(paid => !schedule.spawnedFloors.includes(paid))) {
    schedule = { ...schedule, closed: true, pending: undefined, lastEvaluated: Math.max(floor, schedule.lastEvaluated) };
    if (persistHuntSchedule(schedule, prior)) state.soloHunt = schedule;
    return;
  }
  let expected = prior;
  if (schedule.pending && receipt?.chapter === chapter && receipt.floors.includes(schedule.pending.floor)) {
    schedule.pending.claimed = true;
    if (!persistHuntSchedule(schedule, expected)) return;
    expected = structuredClone(schedule);
  }
  if (schedule.lastEvaluated >= floor || schedule.closed) {
    // Persist new/closed legacy state too, or repeated later entries could reopen it.
    if (!sameHuntSchedule(expected, schedule) && !persistHuntSchedule(schedule, expected)) return;
    state.soloHunt = schedule; restoreSoloHunt(engine, state); return;
  }
  schedule = { ...schedule, lastEvaluated: floor, pending: undefined };
  const relic = equippedVeilRelic(), riftActive = activeWeeklyRiftId() === 'empty-veil';
  const maxHunts = Math.min(5, 3 + (relic === 'ash-eye' ? 1 : 0) + (riftActive ? 1 : 0));
  const minimumFloor = relic === 'ash-eye' ? 6 : 8;
  const living = engine.state.enemies.filter(enemy => enemy.hp > 0 && !enemy.isDead);
  let qaRoll: ReturnType<typeof takeSoloHuntQaRoll> = null;
  if (schedule.spawned < maxHunts && floor >= minimumFloor && !isBossRoom(floor)
      && floor - schedule.lastHuntFloor >= 7 && living.length) {
    const chance = Math.min(0.16 + (riftActive ? 0.22 : 0) + (relic === 'ash-eye' ? 0.12 : 0) + schedule.roomsSince * 0.075,
      riftActive ? 0.88 : relic === 'ash-eye' ? 0.78 : 0.68);
    qaRoll = takeSoloHuntQaRoll(engine, runId, floor);
    if ((qaRoll?.draw('chance') ?? Math.random()) <= chance) {
      const target = [...living].sort((a,b) => b.maxHp - a.maxHp)[0];
      const slot = huntSpawnSlot(target.id, floor);
      if (slot !== null) {
        schedule.pending = { floor, slot, enemyType: target.enemyType, name: HUNT_NAMES[Math.floor((qaRoll?.draw('name') ?? Math.random()) * HUNT_NAMES.length)],
          variant: Math.floor((qaRoll?.draw('variant') ?? Math.random()) * 3), claimed: false };
        schedule.spawned++; schedule.spawnedFloors.push(floor); schedule.lastHuntFloor = floor; schedule.roomsSince = 0;
      }
    } else schedule.roomsSince = Math.min(100, schedule.roomsSince + 1);
  }
  if (!persistHuntSchedule(schedule, expected)) { qaRoll?.finish(false); return; }
  qaRoll?.finish(Boolean(schedule.pending));
  state.soloHunt = schedule;
  restoreSoloHunt(engine, state);
}
// Wallet receipt and dust are one localStorage meta write. A subsequent retention write may
// fail, but cannot re-award the dust; a recovered pending plan is sealed on the next entry.
function claimSoloHunt(engine: GameEngine, state: RunRetentionState, enemy: GameEngine['state']['enemies'][number], amount: number): boolean {
  const schedule = state.soloHunt, plan = schedule?.pending;
  if (!schedule || !plan || plan.claimed || schedule.closed || plan.floor !== engine.state.floor || schedule.chapter !== engine.state.chapter
      || schedule.lastEvaluated !== engine.state.floor || !sameHuntSchedule(loadRetentionProfile().huntSchedule, schedule)
      || enemy.id !== state.huntTargetId || enemy.enemyType !== plan.enemyType || huntSpawnSlot(enemy.id, plan.floor) !== plan.slot) return false;
  const expected = structuredClone(schedule);
  try {
    const meta = loadMetaProgression();
    if (meta.currentRunId !== schedule.runId) return false;
    const receipt = meta.huntRewardReceipt;
    if (receipt && (receipt.chapter > schedule.chapter || receipt.chapter === schedule.chapter && receipt.floors.includes(plan.floor))) {
      plan.claimed = true; persistHuntSchedule(schedule, expected); return false;
    }
    const floors = receipt?.chapter === schedule.chapter ? receipt.floors : [];
    if (floors.length >= 5) return false;
    meta.huntRewardReceipt = { runId: schedule.runId, chapter: schedule.chapter, floors: [...floors, plan.floor] };
    meta.dust += amount;
    saveMetaProgression(meta);
    plan.claimed = true; persistHuntSchedule(schedule, expected);
    return true;
  } catch { return false; }
}

function handleRoomEntry(engine: GameEngine, state: RunRetentionState): void {
  const roomKey = `${engine.state.chapter}:${engine.state.floor}`;
  if (roomKey === state.roomKey) {
    if (engine.usesSoloEquipmentReconciliation && state.huntTargetId
        && !engine.state.enemies.some(enemy => enemy.id === state.huntTargetId)
        && state.soloHunt?.pending && !state.soloHunt.pending.claimed
        && engine.state.enemies.some(enemy => !enemy.isDead && enemy.hp > 0
          && enemy.enemyType === state.soloHunt?.pending?.enemyType
          && huntSpawnSlot(enemy.id, engine.state.floor) === state.soloHunt?.pending?.slot)) {
      bindCanonicalEnemyFamilies(engine);
      restoreSoloHunt(engine, state);
    }
    return;
  }
  state.roomKey = roomKey;
  state.roomClearKey = '';
  state.huntTargetId = '';
  markDiscoveries(engine);
  updateRunDailyMetrics(engine);
  if (engine.usesSoloEquipmentReconciliation) scheduleSoloHunt(engine, state);
  else spawnHuntTarget(engine, state);
}
function pulseHuntAura(engine: GameEngine, state: RunRetentionState, time: number): void {
  if (!state.huntTargetId || time - state.lastAuraAt < 620) return;
  const target = engine.state.enemies.find(enemy => enemy.id === state.huntTargetId && enemy.hp > 0 && !enemy.isDead);
  if (!target) return;
  state.lastAuraAt = time;
  engine.state.effects.push({ id: `hunt-aura-${time}`, x: target.x + target.width / 2, y: target.y + target.height / 2, radius: 12, maxRadius: 58, color: target.huntVisualVariant === 1 ? '#d692ff' : target.huntVisualVariant === 2 ? '#ff7558' : '#f1b94f', lifeTime: 0, maxLifeTime: 620, type: 'circle', element: 'arcane' });
}
function spawnRareRelicDrop(engine: GameEngine, state: RunRetentionState, source: 'hunt' | 'boss', x: number, y: number): void {
  const riftBonus = activeWeeklyRiftId() === 'empty-veil' ? (source === 'hunt' ? 0.05 : 0.03) : 0;
  const baseChance = source === 'hunt' ? 0.1 : engine.state.floor === 50 ? 0.2 : 0.12;
  const qaRelicMiss = source === 'hunt' ? takeSoloHuntQaRelicMiss(engine) : undefined;
  const relicId = rollVeilRelicDrop(source, baseChance + riftBonus, qaRelicMiss ?? Math.random);
  if (!relicId) return;
  const itemId = `relic-drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  engine.state.items.push({ id: itemId, type: 'item', itemType: 'relic', relicId, value: 0, x: x - 10, y: y - 10, width: 20, height: 20, vx: 0, vy: 0, color: VEIL_RELICS[relicId].accent, spawnTime: performance.now() });
  state.pendingRelics.set(itemId, { relicId, roomKey: `${engine.state.chapter}:${engine.state.floor}`, source });
  toast('SELTENE BEUTE', 'Ein Schleier-Relikt liegt im Raum. Berühre es, um es zu bergen.', 'relic');
}
function processPendingRelicPickups(engine: GameEngine, state: RunRetentionState): void {
  const roomKey = `${engine.state.chapter}:${engine.state.floor}`;
  for (const [itemId, pending] of state.pendingRelics) {
    if (engine.state.items.some(item => item.id === itemId)) continue;
    state.pendingRelics.delete(itemId);
    if (pending.roomKey !== roomKey) continue;
    const relic = VEIL_RELICS[pending.relicId];
    const result = unlockVeilRelic(pending.relicId);
    const dustReward = pending.source === 'hunt' ? 24 : 48;
    mutateProfile(profile => {
      profile.codex.relics.push(relic.nameDe);
      profile.daily.progress.relicFinds++;
      grantMetaDust(dustReward);
    });
    toast(result.newUnlock ? 'RELIKT GEBORGEN' : 'RELIKT-DUPLIKAT', result.newUnlock ? `${relic.nameDe} freigeschaltet · +${dustReward} Schleierstaub` : `${relic.nameDe} erneut gefunden · +${dustReward} Schleierstaub`, 'relic');
  }
}
function processDeaths(engine: GameEngine, state: RunRetentionState, time: number): void {
  for (const enemy of engine.state.enemies) {
    if (!enemy.isDead || state.processedDeaths.has(enemy.id)) continue;
    state.processedDeaths.add(enemy.id);
    const isHunt = enemy.isHuntTarget || enemy.id === state.huntTargetId;
    const huntName = enemy.huntName ?? 'Gezeichnete Beute';
    const activeRelic = equippedVeilRelic();
    const huntReward = Math.round((enemy.huntReward ?? 25) * (activeRelic === 'night-hunt-sigil' ? 1.5 : 1));
    const earnedHunt = isHunt && (!engine.usesSoloEquipmentReconciliation || claimSoloHunt(engine, state, enemy, huntReward));
    const familyId = canonicalFamilyIdForEnemy(engine.state.floor, enemy);
    mutateProfile(profile => {
      profile.daily.progress.kills++;
      if ((enemy.burnUntil ?? 0) > enemy.deathTime) profile.daily.progress.fireKills++;
      if ((enemy.frostUntil ?? 0) > enemy.deathTime) profile.daily.progress.frostKills++;
      if (familyId !== 'boss') {
        profile.codex.enemies.push(familyId);
        profile.codex.enemyKills[familyId] = Math.floor(safeNumber(profile.codex.enemyKills[familyId])) + 1;
      }
      if (enemy.enemyType === 'boss') { profile.daily.progress.bossKills++; profile.codex.bosses.push(`${engine.state.chapter}:${engine.state.floor}`); }
      if (earnedHunt) { profile.daily.progress.hunts++; if (!engine.usesSoloEquipmentReconciliation) grantMetaDust(huntReward); profile.codex.hunts.push(huntName); }
    });
    if (enemy.enemyType === 'boss' && activeRelic === 'broken-guardian-crown') {
      const crown = advanceGuardianCrownForCurrentRun();
      if (crown.gained) {
        engine.state.effects.push({ id: `guardian-crown-${time}`, x: engine.state.player.x + 16, y: engine.state.player.y + 16, radius: 0, maxRadius: 62, color: '#e6c16f', lifeTime: 0, maxLifeTime: 560, type: 'circle', element: 'arcane' });
        toast('DIE KRONE ERWACHT', `+3 % Angriff · Stapel ${crown.stack}/4`, 'relic');
      }
    }
    if (earnedHunt) {
      toast('JAGD ABGESCHLOSSEN', `${huntName} besiegt · +${huntReward} Schleierstaub`, 'hunt');
      spawnRareRelicDrop(engine, state, 'hunt', enemy.x + enemy.width / 2, enemy.y + enemy.height / 2);
      state.huntTargetId = '';
    }
  }
}
function processRoomClear(engine: GameEngine, state: RunRetentionState): void {
  if (!engine.state.roomClearReady) return;
  const clearKey = `${engine.state.chapter}:${engine.state.floor}:${engine.state.roomClearAt}`;
  if (clearKey === state.roomClearKey) return;
  state.roomClearKey = clearKey;
  mutateProfile(profile => {
    profile.daily.progress.rooms++;
    if (engine.state.player.hp / Math.max(1, engine.state.player.maxHp) >= 0.8) profile.daily.progress.highHpRooms++;
    profile.daily.progress.deepestRoom = Math.max(profile.daily.progress.deepestRoom, engine.state.floor);
  });
  if (isBossRoom(engine.state.floor)) spawnRareRelicDrop(engine, state, 'boss', engine.state.map.width * 20, engine.state.map.height * 20);
}

export function updateRunRetentionSystems(engine: GameEngine, state: RunRetentionState, time: number): void {
  processPendingRelicPickups(engine, state);
  handleRoomEntry(engine, state);
  processDeaths(engine, state, time);
  processRoomClear(engine, state);
  pulseHuntAura(engine, state, time);
}

export { tasksForDate };
