// Solo-only gift presentation guard. No engine mutation or loader bypass.
export type GiftPaintReceipt<TCanvas> = Readonly<{ key: string; canvas: TCanvas }>;
export type GiftGate<TCanvas> = Readonly<{
  key: string;
  floor: number;
  buildFloor: number;
  epoch: number;
  status: string;
  receipt: GiftPaintReceipt<TCanvas> | null;
  currentCanvas: TCanvas | null;
  paintHealthy: boolean;
  roomReady: boolean;
  pending: boolean;
  portraitPending: boolean;
  loading: boolean;
  inGame: boolean;
}>;
export type GiftSelectionToken<TCanvas> = Readonly<{ key: string; epoch: number; canvas: TCanvas }>;

export function canPresentSoloGift<TCanvas>(gate: GiftGate<TCanvas>): boolean {
  const { receipt, currentCanvas } = gate;
  return gate.inGame && gate.status === 'levelup' && gate.roomReady && !gate.pending
    && !gate.portraitPending && !gate.loading && gate.paintHealthy
    && Number.isSafeInteger(gate.floor) && gate.floor > 0 && gate.buildFloor === gate.floor
    && Boolean(gate.key && receipt && currentCanvas && receipt.key === gate.key && receipt.canvas === currentCanvas);
}
export function soloGiftSelectionToken<TCanvas>(gate: GiftGate<TCanvas>): GiftSelectionToken<TCanvas> | null {
  return canPresentSoloGift(gate) && gate.receipt
    ? { key: gate.key, epoch: gate.epoch, canvas: gate.receipt.canvas }
    : null;
}
export function canCommitSoloGift<TCanvas>(gate: GiftGate<TCanvas>, token: GiftSelectionToken<TCanvas> | null): boolean {
  return Boolean(token && canPresentSoloGift(gate) && token.key === gate.key
    && token.epoch === gate.epoch && token.canvas === gate.currentCanvas);
}

// Exactly one pending presentation callback. A canceled queued callback may
// still be delivered by a scheduler; its generation must not be trusted.
export function createGiftChoiceLatch<TKey, TTimer>(schedule: (fn: () => void, ms: number) => TTimer, cancelTimer: (id: TTimer) => void) {
  let selected = false;
  let generation = 0;
  let timer: TTimer | null = null;
  return {
    choose(key: TKey, canChoose: () => boolean, onStarted: (key: TKey) => void, onSelect: (key: TKey) => boolean | void, onRejected: () => void): boolean {
      if (selected || !canChoose()) return false;
      selected = true;
      const attempt = ++generation;
      onStarted(key);
      timer = schedule(() => {
        if (attempt !== generation || !selected) return;
        timer = null;
        generation++; // Consume this callback before invoking external code.
        if (!canChoose() || onSelect(key) === false) {
          selected = false;
          onRejected();
        }
      }, 390);
      return true;
    },
    cancel(): void {
      generation++;
      if (timer !== null) cancelTimer(timer);
      timer = null;
      selected = false;
    },
  };
}

// Ordinary watchdog recovery may announce a generic ready before actual
// room paint. Only the renderer's two consecutive matching live frames
// may emit this separate gift-specific receipt. It is not a second generic
// room-ready lifecycle signal.
export const SOLO_GIFT_RECOVERY_PAINT_EVENT = 'dungeon-veil-solo-gift-recovery-painted';
export type SoloGiftRecoveryPaintDetail = { key: string; floor: number; canvas: HTMLCanvasElement };
export function isActiveSoloGiftRecoveryStatus(status: string): boolean {
  return status === 'playing' || status === 'paused' || status === 'levelup';
}
// A stale/undefined global mode alone is not proof of a real Solo run.
// The Game page owns this marker only with the actual Solo engine active;
// direct spectator canvases and ambiguous replacement hosts must not arm.
export function currentSoloGiftRecoveryHost(document: Document): HTMLElement | null {
  if (document.documentElement.dataset.dungeonVeilRunMode === 'duo') return null;
  const hosts = document.querySelectorAll<HTMLElement>('[data-testid="run-three-host"]');
  if (hosts.length !== 1) return null;
  const host = hosts[0];
  const owner = host.closest('[data-solo-gift-recovery-owner="active"]');
  if (!host.isConnected || !owner?.isConnected
    || !host.parentElement?.matches('[data-testid="run-canvas-host"]')
    || host.closest('[data-testid="spectator-playback-stage"]')) return null;
  return host;
}
export type GiftRecoveryFrame<TCanvas> = Readonly<{
  key: string; floor: number; canvas: TCanvas; generation: number;
  attached: boolean; paintReady: boolean; portrait: boolean;
  contextLive: boolean; pendingRoom: boolean; activeSoloRoom: boolean;
}>;
export function createGiftRecoveryPaintTracker<TCanvas>(request: Pick<GiftRecoveryFrame<TCanvas>, 'key' | 'floor' | 'canvas' | 'generation'>) {
  let frames = 0;
  let delivered = false;
  return {
    reset(): void { frames = 0; },
    observe(frame: GiftRecoveryFrame<TCanvas>): boolean {
      if (delivered) return false;
      const matching = frame.key === request.key && frame.floor === request.floor
        && frame.canvas === request.canvas && frame.generation === request.generation;
      if (!matching || !frame.attached || !frame.paintReady || !frame.portrait
        || !frame.contextLive || frame.pendingRoom || !frame.activeSoloRoom) {
        frames = 0;
        return false;
      }
      if (++frames < 2) return false;
      delivered = true;
      return true;
    },
  };
}
