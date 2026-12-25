import { currentSoloGiftRecoveryHost, SOLO_GIFT_RECOVERY_PAINT_EVENT, type SoloGiftRecoveryPaintDetail } from './soloGiftPresentation';

let installed = false;

type RoomLifecycleDetail = {
  failed?: boolean;
  floor?: number;
  key?: string;
  recovered?: boolean;
  fallback?: boolean;
};

export function installRoomReadyFailureGuard(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  let genericFallbackFloorProvenance: {kind: 'missing' | 'blocked' | 'orientation-zero'; host: HTMLElement} | null = null;

  window.addEventListener('dungeon-veil-room-preparing', event => {
    const detail = (event as CustomEvent<RoomLifecycleDetail>).detail;
    // The global orientation blocker also runs outside an actual dungeon room
    // (for example WorldBoss and menus). Keep the orientation event for input
    // and simulation guards, but do not manufacture a room lifecycle at floor 0.
    if (detail?.key === 'orientation:blocked' && !document.documentElement.dataset.dungeonVeilRoomBuildState) return;
    if (detail?.key === 'orientation:blocked' && genericFallbackFloorProvenance
      && currentSoloGiftRecoveryHost(document) === genericFallbackFloorProvenance.host) {
      genericFallbackFloorProvenance.kind = 'blocked';
    } else {
      genericFallbackFloorProvenance = null;
    }
    document.documentElement.dataset.dungeonVeilRoomBuildState = 'preparing';
    document.documentElement.dataset.dungeonVeilRoomBuildFloor = String(detail?.floor ?? '');
  });

  window.addEventListener('dungeon-veil-room-ready', event => {
    const detail = (event as CustomEvent<RoomLifecycleDetail>).detail;
    const rendererRecovering = document.documentElement.dataset.dungeonVeilRendererState === 'recovering';
    if (rendererRecovering && !detail?.recovered) {
      genericFallbackFloorProvenance = null;
      // A room build that was already in flight can finish after WebGL recovery
      // has begun. That stale normal ready event must not reach Game's lifecycle
      // listener and resume the simulation. Only the explicit recovery-ready
      // event is allowed to release the freeze.
      event.stopImmediatePropagation();
      document.documentElement.dataset.dungeonVeilRoomBuildState = 'recovering';
      document.documentElement.dataset.dungeonVeilRoomBuildFloor = String(detail?.floor ?? '');
      return;
    }
    if (!detail?.failed) return;
    genericFallbackFloorProvenance = null;
    // GameCanvasKayKit3D retains the previous room and automatically retries the
    // requested build. A failed attempt must never resume combat or dismiss the
    // transition veil before a later successful atomic room-ready event arrives.
    event.stopImmediatePropagation();
    document.documentElement.dataset.dungeonVeilRoomBuildState = 'retrying';
    document.documentElement.dataset.dungeonVeilRoomBuildFloor = String(detail.floor ?? '');
  });

  window.addEventListener('dungeon-veil-room-ready', event => {
    const detail = (event as CustomEvent<RoomLifecycleDetail>).detail;
    if (detail?.failed) return;
    const genericFallback = detail?.recovered && detail.fallback && !detail.key && detail.floor === undefined;
    // A block/resume between generic watchdog ready and real gift paint
    // synthesizes floor0 from its previously missing floor. Keep provenance
    // only for that orientation sequence, never for a different normal room.
    const ownedHost = currentSoloGiftRecoveryHost(document);
    genericFallbackFloorProvenance = genericFallback && ownedHost ? {kind: 'missing', host: ownedHost}
      : genericFallbackFloorProvenance?.kind === 'blocked' && ownedHost === genericFallbackFloorProvenance.host
        && detail?.key === 'orientation:resumed' && detail.floor === 0
        ? {kind: 'orientation-zero', host: ownedHost} : null;
    document.documentElement.dataset.dungeonVeilRoomBuildState = 'ready';
    document.documentElement.dataset.dungeonVeilRoomBuildFloor = String(detail?.floor ?? '');
  });

  // The generic ordinary watchdog ready deliberately has no floor/key. A
  // separate renderer-confirmed gift frame can fill only that missing floor
  // (or its recorded synthetic orientation floor0). Never emit another
  // global room lifecycle or overwrite a conflicting positive floor.
  window.addEventListener(SOLO_GIFT_RECOVERY_PAINT_EVENT, event => {
    const detail = (event as CustomEvent<SoloGiftRecoveryPaintDetail>).detail;
    const lifecycle = document.documentElement.dataset;
    const host = currentSoloGiftRecoveryHost(document);
    if (genericFallbackFloorProvenance && genericFallbackFloorProvenance.host !== host) genericFallbackFloorProvenance = null;
    if (!genericFallbackFloorProvenance || genericFallbackFloorProvenance.kind === 'blocked' || !detail || lifecycle.dungeonVeilRoomBuildState !== 'ready'
      || lifecycle.dungeonVeilRendererState !== 'ready' || lifecycle.dungeonVeilRunMode === 'duo'
      || lifecycle.dungeonVeilOrientation === 'blocked'
      || typeof detail.key !== 'string' || !Number.isSafeInteger(detail.floor) || detail.floor < 1
      || Number(detail.key.split(':')[1]) !== detail.floor) return;
    const canvas = host?.querySelector('canvas');
    if (!host || !canvas || canvas !== detail.canvas || !canvas.isConnected
      || host.dataset.roomPaintExpectedKey !== detail.key || host.dataset.roomPaintReadyKey !== detail.key
      || canvas.dataset.runFrameOrientation !== undefined || canvas.width <= 0 || canvas.height <= 0) return;
    const gl = canvas.getContext('webgl2');
    if (!gl || gl.isContextLost()) return;
    const previousFloor = lifecycle.dungeonVeilRoomBuildFloor;
    if ((genericFallbackFloorProvenance.kind === 'missing' && previousFloor !== '')
      || (genericFallbackFloorProvenance.kind === 'orientation-zero' && previousFloor !== '0')) return;
    genericFallbackFloorProvenance = null;
    lifecycle.dungeonVeilRoomBuildFloor = String(detail.floor);
  });
}
