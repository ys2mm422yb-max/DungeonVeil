import type { GameEngine } from './runEngine';
import { currentOnlineSession } from './supabaseOnline';

const MARKER = 'dungeon-veil-runtime-evidence-v1';
const META = 'dungeon-veil-meta';
const RETENTION = 'dungeon-veil-retention-v2';
const SAVE = 'dungeon-veil-save';
const RELICS = 'dungeon-veil-relics-v2';
const LEGACY_RELICS = 'dungeon-veil-relics-v1';
type Purpose = 'chance' | 'name' | 'variant';
type Binding = { engine: GameEngine; runId: string; floor: 8 | 15; token: number; expiresAt: number };
type Receipt = { runId: string; floor: 8 | 15; token: number; count: number; complete: boolean };
let nextToken = 0;
let armed: Binding | null = null;
let relicMiss: Binding | null = null;
let lastRoll: Receipt | null = null;
let misses = 0;

function allowed(): boolean {
  try {
    return typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname)
      && sessionStorage.getItem(MARKER) === '1' && localStorage.getItem('dungeon-veil-supabase-session-v1') === null
      && currentOnlineSession() === null;
  } catch { return false; }
}
const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}');

function activeRun(engine: GameEngine, binding: Binding): boolean {
  try {
    return allowed() && binding.engine === engine && performance.now() <= binding.expiresAt
      && engine.usesSoloEquipmentReconciliation && engine.state.chapter === 1
      && read(META).currentRunId === binding.runId;
  } catch { return false; }
}

export function clearSoloHuntQaEvidence(): void {
  armed = relicMiss = lastRoll = null;
  misses = 0;
}

export function clearMismatchedSoloHuntQaEngine(engine: GameEngine): void {
  if ((armed && !activeRun(engine, armed)) || (relicMiss && !activeRun(engine, relicMiss))) clearSoloHuntQaEvidence();
}

/** The existing loopback evidence bridge is the only arm entry point. No global RNG override. */
export function armSoloHuntQaRoll(engine: GameEngine, floor: number, runId: string): Receipt | null {
  if (!allowed()) { clearSoloHuntQaEvidence(); return null; }
  clearMismatchedSoloHuntQaEngine(engine);
  if (armed || relicMiss || (floor !== 8 && floor !== 15) || !runId
      || !engine.usesSoloEquipmentReconciliation || engine.state.chapter !== 1) return null;
  try {
    const meta = read(META), save = read(SAVE), schedule = read(RETENTION).huntSchedule;
    if (meta.currentRunId !== runId || save.floor !== floor || save.chapter !== 1
        || save.inDungeon !== false || save.saveReason !== 'leave-run' || !save.overworldMap
        || schedule?.runId !== runId || schedule.chapter !== 1 || schedule.closed
        || schedule.lastEvaluated >= floor || schedule.pending && !schedule.pending.claimed
        || meta.huntRewardReceipt?.floors?.includes(floor)) return null;
    const token = ++nextToken;
    armed = { engine, runId, floor, token, expiresAt: performance.now() + 35_000 };
    lastRoll = { runId, floor, token, count: 0, complete: false };
    return { ...lastRoll };
  } catch { return null; }
}

/** Called only inside the actual eligible Solo scheduling branch, after its unchanged guards. */
export function takeSoloHuntQaRoll(engine: GameEngine, runId: string, floor: number): {
  draw: (purpose: Purpose) => number;
  finish: (persisted: boolean) => void;
} | null {
  if (!armed) return null;
  const binding = armed;
  if (!activeRun(engine, binding) || binding.runId !== runId || binding.floor !== floor
      || engine.state.floor !== floor || engine.state.status !== 'playing') {
    clearSoloHuntQaEvidence(); return null;
  }
  armed = null; // Exactly one actual scheduling attempt.
  const record = lastRoll;
  if (!record || record.token !== binding.token) return null;
  const purposes: Purpose[] = ['chance', 'name', 'variant'];
  let invalid = false, finalized = false;
  return {
    draw(purpose) {
      if (finalized || invalid || !activeRun(engine, binding) || engine.state.floor !== floor
          || record.token !== lastRoll?.token || purpose !== purposes[record.count]) {
        invalid = true; return Math.random();
      }
      record.count++;
      return 0;
    },
    finish(persisted) {
      if (finalized) return;
      finalized = true;
      if (record.token !== lastRoll?.token) return;
      record.complete = !invalid && persisted && record.count === 3 && activeRun(engine, binding);
      if (record.complete) relicMiss = { ...binding, expiresAt: performance.now() + 120_000 };
    },
  };
}

function qaPaidHuntRelicChanceAllowed(engine: GameEngine, binding: Binding): boolean {
  if (!activeRun(engine, binding) || engine.state.floor !== binding.floor || engine.state.status !== 'playing') return false;
  try {
    const receipt = read(META).huntRewardReceipt;
    const rawRelics = localStorage.getItem(RELICS);
    // Canonical loader falls back to V1. Never substitute a draw if legacy pity
    // could force the drop, or an unexpected profile could bypass the chance.
    if (rawRelics === null && localStorage.getItem(LEGACY_RELICS) !== null) return false;
    const pityMisses = (rawRelics === null ? 0 : JSON.parse(rawRelics)?.relicMisses?.hunt) ?? 0;
    return receipt?.runId === binding.runId && receipt.chapter === 1 && receipt.floors?.includes(binding.floor)
      && Number.isInteger(pityMisses) && pityMisses >= 0 && pityMisses <= 1;
  } catch { return false; }
}

/** Suppress only the unrelated Hunt relic chance after this exact paid QA target, never a boss or pity roll. */
export function takeSoloHuntQaRelicMiss(engine: GameEngine): (() => number) | undefined {
  if (!relicMiss) return undefined;
  const binding = relicMiss;
  if (!activeRun(engine, binding) || engine.state.floor !== binding.floor || engine.state.status !== 'playing') {
    clearSoloHuntQaEvidence(); return undefined;
  }
  if (!qaPaidHuntRelicChanceAllowed(engine, binding)) return undefined;
  relicMiss = null;
  let used = false;
  return () => {
    if (used) return Math.random();
    used = true; // First invocation only; never alter a subsequent selection draw.
    if (!qaPaidHuntRelicChanceAllowed(engine, binding)) return Math.random();
    misses++;
    return 0.99;
  };
}

export function soloHuntQaEvidence(engine: GameEngine): { lastRoll: Receipt | null; misses: number } | null {
  if (!allowed()) { clearSoloHuntQaEvidence(); return null; }
  clearMismatchedSoloHuntQaEngine(engine);
  return { lastRoll: lastRoll ? { ...lastRoll } : null, misses };
}
