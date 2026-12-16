import type { GameState } from './runEngine';

export function currentSoloRestartRevision(state: GameState): number {
  const restart = state.roomRestartPresentation;
  return restart?.chapter === state.chapter && restart.floor === state.floor ? restart.revision : 0;
}

export function runRoomPaintKey(state: GameState): string {
  const base = `${state.chapter}:${state.floor}:${state.map.width}x${state.map.height}`;
  const revision = currentSoloRestartRevision(state);
  return revision ? `${base}:restart-${revision}` : base;
}

// Run-only presentation guard. The renderer owns the token for its live canvas.
let pendingCanvas: HTMLCanvasElement | null = null;

export function setRunPortraitPresentationPending(canvas: HTMLCanvasElement, pending: boolean): void {
  if (pending) {
    if (canvas.isConnected) pendingCanvas = canvas;
  } else if (pendingCanvas === canvas) {
    pendingCanvas = null;
  }
}

export function isRunPortraitPresentationPending(): boolean {
  return pendingCanvas?.isConnected === true;
}

// The companion interval is independent of Game's engine frame loop.
let soloRestartPresentationHold = false;

export function setSoloRestartPresentationHold(pending: boolean): void {
  soloRestartPresentationHold = pending;
}

export function isSoloRestartPresentationHeld(): boolean {
  return soloRestartPresentationHold;
}

// Starting Solo is a different lifecycle from restarting the current room.
let soloEntryPresentationHold = false;
export const SOLO_ENTRY_REARM_EVENT = 'dungeon-veil-solo-entry-renderer-rearm';

export function setSoloEntryPresentationHold(pending: boolean): void {
  soloEntryPresentationHold = pending;
}

export function isSoloEntryPresentationHeld(): boolean {
  return soloEntryPresentationHold;
}
