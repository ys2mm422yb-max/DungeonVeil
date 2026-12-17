import { isSoloEntryPresentationHeld, SOLO_ENTRY_REARM_EVENT } from './runPortraitPresentation';

const RUN_HOST_SELECTOR = '[data-testid="run-three-host"]';
const PRIMARY_RECOVERY_GRACE_MS = 5_000;
const NATIVE_CONTEXT_LOST_EVENT_GRACE_MS = 100;

declare global {
  interface Window {
    __dungeonVeilRunRendererRecoveryInstalled?: boolean;
  }
}

let boundCanvas: HTMLCanvasElement | null = null;
let fallbackProbeTimer = 0;
let restoreTimer = 0;
let reloadTimer = 0;
let lostSince = 0;
let fallbackActive = false;
let soloPaintObserver: MutationObserver | null = null;
let soloEntryRecovery: { host: Element; lostCanvas: HTMLCanvasElement } | null = null;
let primaryRecoveryStartedAt = 0;

function runRendererIsMounted(): boolean {
  return Boolean(document.querySelector(RUN_HOST_SELECTOR));
}

function clearFallbackProbe(): void {
  if (fallbackProbeTimer) window.clearTimeout(fallbackProbeTimer);
  fallbackProbeTimer = 0;
}

function clearRecoveryTimers(): void {
  clearFallbackProbe();
  soloPaintObserver?.disconnect();
  soloPaintObserver = null;
  if (restoreTimer) window.clearTimeout(restoreTimer);
  if (reloadTimer) window.clearTimeout(reloadTimer);
  restoreTimer = 0;
  reloadTimer = 0;
}

function contextFor(canvas: HTMLCanvasElement): WebGLRenderingContext | WebGL2RenderingContext | null {
  return canvas.getContext('webgl2') ?? canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl') as WebGLRenderingContext | null;
}

function primaryRecoveryHasGrace(now = performance.now()): boolean {
  return primaryRecoveryStartedAt > 0 && now - primaryRecoveryStartedAt < PRIMARY_RECOVERY_GRACE_MS;
}

function markRecovering(reason: string): void {
  const html = document.documentElement;
  html.dataset.dungeonVeilRendererState = 'recovering';
  html.dataset.dungeonVeilRendererReason = reason;
}

function markRestored(reason: string): void {
  clearRecoveryTimers();
  fallbackActive = false;
  soloEntryRecovery = null;
  lostSince = 0;
  // Keep the primary-recovery grace window alive after the ready signal. On
  // Android Chromium the replacement canvas can briefly report a lost context
  // while it finishes mounting; clearing the grace here started a duplicate
  // watchdog recovery cycle with a second Preparing/Lost/Ready sequence.
  primaryRecoveryStartedAt = performance.now();
  const html = document.documentElement;
  html.dataset.dungeonVeilRendererState = 'ready';
  html.dataset.dungeonVeilRendererReason = reason;
  html.dataset.dungeonVeilRendererRecoveredAt = String(Date.now());
}

function finishSoloEntryRecoveryOnPaint(): void {
  const recovery = soloEntryRecovery;
  if (!recovery?.host.isConnected || !isSoloEntryPresentationHeld()
    || document.documentElement.dataset.dungeonVeilOrientation === 'blocked') return;
  const roomHost = recovery.host.querySelector<HTMLElement>(RUN_HOST_SELECTOR);
  const canvas = roomHost?.querySelector('canvas');
  const gl = canvas && contextFor(canvas);
  const key = roomHost?.dataset.roomPaintReadyKey;
  if (!key || !canvas?.isConnected || canvas === recovery.lostCanvas
    || canvas.dataset.runFrameOrientation !== undefined || !gl || gl.isContextLost()
    || roomHost?.dataset.roomPaintExpectedKey !== key) return;
  const floor = Number(key.split(':')[1]);
  if (!Number.isSafeInteger(floor) || floor < 1) return;
  markRestored('webgl-watchdog-solo-entry-painted');
  window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', {
    detail: { key, floor, recovered: true, reason: 'webgl-watchdog-solo-entry-painted', fallback: true },
  }));
}

function announceFallbackLost(canvas: HTMLCanvasElement, reason: string): void {
  if (!runRendererIsMounted() || fallbackActive || primaryRecoveryHasGrace()) return;
  fallbackActive = true;
  const stage = canvas.closest('[data-testid="run-canvas-host"]');
  soloEntryRecovery = isSoloEntryPresentationHeld() && stage ? { host: stage, lostCanvas: canvas } : null;
  lostSince = performance.now();
  markRecovering(reason);
  window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', { detail: { rendererRecovery: true, reason, fallback: true } }));
  window.dispatchEvent(new CustomEvent('dungeon-veil-renderer-lost', { detail: { reason, fallback: true } }));

  if (soloEntryRecovery) {
    // KayKit's normal event is guarded during recovery. Observe the actual
    // two-frame marker and emit a separate verified event for the new canvas.
    soloPaintObserver = new MutationObserver(finishSoloEntryRecoveryOnPaint);
    soloPaintObserver.observe(soloEntryRecovery.host, {
      attributes: true, childList: true, subtree: true,
      attributeFilter: ['data-room-paint-ready-key', 'data-room-paint-expected-key', 'data-run-frame-orientation'],
    });
    soloPaintObserver.observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-dungeon-veil-orientation'],
    });
    // Replace the canvas immediately. A browser need not restore the old one.
    window.dispatchEvent(new Event(SOLO_ENTRY_REARM_EVENT));
  }

  const gl = contextFor(canvas);
  const extension = gl?.getExtension('WEBGL_lose_context');
  restoreTimer = window.setTimeout(() => {
    try { extension?.restoreContext(); } catch {}
  }, 180);

  const reloadIfStillLost = () => {
    reloadTimer = 0;
    if (!runRendererIsMounted()) return;
    const liveCanvas = boundCanvas ?? canvas;
    const live = contextFor(liveCanvas);
    if (live && !live.isContextLost()) {
      if (soloEntryRecovery) {
        // A live context is not confirmation that the replacement has painted.
        // Keep watching so a second loss before paint still has a last resort.
        finishSoloEntryRecoveryOnPaint();
        if (soloEntryRecovery) reloadTimer = window.setTimeout(reloadIfStillLost, 250);
      } else {
        announceFallbackRestored('context-became-available');
      }
      return;
    }
    // Let a player in the Solo entry pause menu leave or resume without
    // navigating away under their tap. Unmount clears this recovery;
    // resuming a still-lost canvas restores the normal fallback.
    if (soloEntryRecovery && document.querySelector('[data-dungeon-veil-run-pause-menu]')) {
      reloadTimer = window.setTimeout(reloadIfStillLost, 250);
      return;
    }
    // The fallback lifecycle has already saved the run and paused every combat system.
    // Reloading remains the final option only when remount and direct restoration both fail.
    window.location.reload();
  };
  reloadTimer = window.setTimeout(reloadIfStillLost, 5_500);
}

function scheduleFallbackLost(canvas: HTMLCanvasElement): void {
  if (fallbackProbeTimer || fallbackActive || primaryRecoveryHasGrace()) return;
  fallbackProbeTimer = window.setTimeout(() => {
    fallbackProbeTimer = 0;
    discoverCanvas();
    const liveCanvas = boundCanvas ?? canvas;
    if (!runRendererIsMounted() || fallbackActive || primaryRecoveryHasGrace()) return;
    const live = contextFor(liveCanvas);
    if (!live?.isContextLost()) return;
    announceFallbackLost(liveCanvas, 'webgl-context-watchdog');
  }, NATIVE_CONTEXT_LOST_EVENT_GRACE_MS);
}

function announceFallbackRestored(reason: string): void {
  // During entry the matching replacement paint, not WebGL availability, completes recovery.
  if (soloEntryRecovery) return;
  markRestored(reason);
  window.dispatchEvent(new Event('resize'));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: { recovered: true, reason, fallback: true } }));
  }));
}

function discoverCanvas(): void {
  if (soloEntryRecovery && !soloEntryRecovery.host.isConnected) {
    // Recovery belongs to the stage that initiated it, not to the next run.
    clearRecoveryTimers();
    soloEntryRecovery = null;
    fallbackActive = false;
    lostSince = 0;
    delete document.documentElement.dataset.dungeonVeilRendererState;
    delete document.documentElement.dataset.dungeonVeilRendererReason;
  }
  boundCanvas = document.querySelector(`${RUN_HOST_SELECTOR} canvas`) as HTMLCanvasElement | null;
}

export function installRunRendererRecovery(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__dungeonVeilRunRendererRecoveryInstalled) return;
  window.__dungeonVeilRunRendererRecoveryInstalled = true;

  // GameCanvas is the only synchronous webglcontextlost owner. This global
  // runtime observes its custom lifecycle and acts later only as a watchdog.
  // A second native context listener caused duplicate Preparing/Lost events.
  window.addEventListener('dungeon-veil-renderer-lost', event => {
    const detail = (event as CustomEvent<{ reason?: string; fallback?: boolean }>).detail;
    if (!detail?.fallback) {
      primaryRecoveryStartedAt = performance.now();
      clearFallbackProbe();
    }
    markRecovering(detail?.reason ?? 'renderer-lost');
  });
  window.addEventListener('dungeon-veil-room-ready', event => {
    const detail = (event as CustomEvent<{ recovered?: boolean; reason?: string }>).detail;
    if (!detail?.recovered) return;
    markRestored(detail.reason ?? 'renderer-restored');
  });

  const observer = new MutationObserver(discoverCanvas);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  discoverCanvas();

  window.setInterval(() => {
    discoverCanvas();
    const canvas = boundCanvas;
    if (!canvas || !runRendererIsMounted()) return;
    const gl = contextFor(canvas);
    const now = performance.now();
    if (gl?.isContextLost() && !fallbackActive && !primaryRecoveryHasGrace(now)) {
      scheduleFallbackLost(canvas);
    } else if (fallbackActive && lostSince && gl && !gl.isContextLost() && now - lostSince > 250) {
      announceFallbackRestored('webgl-watchdog-recovered');
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) window.dispatchEvent(new Event('resize'));
  }, 1_000);
}
