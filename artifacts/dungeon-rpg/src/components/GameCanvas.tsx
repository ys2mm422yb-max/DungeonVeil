import { viewportIsLandscape } from '../game/portraitOrientationRuntime';
import { isSoloEntryPresentationHeld, SOLO_ENTRY_REARM_EVENT, isSoloRestartPresentationHeld, runRoomPaintKey } from '../game/runPortraitPresentation';
import React, { useEffect, useRef, useState } from 'react';
import type { EnemyType } from '../game/entities';
import { enemyFamilyForSpawn, type EnemyFamilyId } from '../game/enemyRegistry';
import type { GameState } from '../game/runEngine';
import { CHAPTER_ROOMS, isBossRoom } from '../game/chapterRun';
import { getEncounterFamilyPlan, getEncounterPlan } from '../game/encounterPlan';
import { reportProductionAudit } from '../game/productionAudit';
import { GameCanvasKayKit3D } from './GameCanvasKayKit3D';
import { CombatFeedbackOverlay } from './CombatFeedbackOverlay';
import { preloadKayKitDungeonRoom } from './kaykitRoom3D';
import { preloadKayKitRoomTheme } from './kaykitRoomThemes3D';
import { preloadKayKitEnemyVisuals } from './kaykitEnemy3D';

type RuntimeDiagnostics = {
  navigationType: string;
  pageShows: number;
  pageHides: number;
  webglContextLosses: number;
  rendererRecoveries: number;
  lastEvent: string;
  lastEventAt: number;
};

const DIAGNOSTICS_KEY = 'dungeon-veil-runtime-diagnostics';
const LOW_GPU_KEY = 'dungeon-veil-low-gpu';
const DOUBLE_TAP_ZOOM_WINDOW_MS = 360;
const DOUBLE_TAP_ZOOM_DISTANCE_PX = 44;
let activeRendererRecoveryEpisode: string | null = null;


function uniqueEnemyTypes(types: readonly EnemyType[]) {
  return [...new Set(types)];
}

function uniqueEnemyFamilyIds(familyIds: readonly EnemyFamilyId[]) {
  return [...new Set(familyIds)];
}

function currentRoomEnemyTypes(state: GameState) {
  return uniqueEnemyTypes(state.enemies.map(enemy => enemy.enemyType));
}

function currentRoomEnemyFamilyIds(state: GameState) {
  return uniqueEnemyFamilyIds(state.enemies.map((enemy, index) =>
    enemy.enemyFamilyId
    ?? (enemy.enemyType === 'boss' ? 'boss' : enemyFamilyForSpawn(state.floor, index, enemy.enemyType))
  ));
}

function plannedRoomEnemyTypes(floor: number): EnemyType[] {
  return isBossRoom(floor) ? ['boss'] : uniqueEnemyTypes(getEncounterPlan(floor));
}

function plannedRoomEnemyFamilyIds(floor: number): EnemyFamilyId[] {
  return isBossRoom(floor) ? ['boss'] : uniqueEnemyFamilyIds(getEncounterFamilyPlan(floor));
}

function wait(milliseconds: number) {
  return new Promise<void>(resolve => window.setTimeout(resolve, milliseconds));
}

function updateDiagnostics(event: string, patch: Partial<RuntimeDiagnostics> = {}) {
  try {
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const current: RuntimeDiagnostics = JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || '{}');
    const next: RuntimeDiagnostics = {
      navigationType: current.navigationType || navigation?.type || 'unknown',
      pageShows: current.pageShows || 0,
      pageHides: current.pageHides || 0,
      webglContextLosses: current.webglContextLosses || 0,
      rendererRecoveries: current.rendererRecoveries || 0,
      lastEvent: event,
      lastEventAt: Date.now(),
      ...patch,
    };
    localStorage.setItem(DIAGNOSTICS_KEY, JSON.stringify(next));
    console.info('[DungeonVeil runtime]', next);
  } catch {}
}

export function GameCanvas({ gameState, onInitialGraphicsFailure }: { gameState: GameState; onInitialGraphicsFailure?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const latestStateRef = useRef(gameState);
  latestStateRef.current = gameState;
  const renderedRoomKeyRef = useRef('');
  const transitionTokenRef = useRef(0);
  const preloadKeyRef = useRef('');
  const recoveringRef = useRef(false);
  const recoveryEpisodeRef = useRef<string | null>(null);
  const recoveryReadyTimerRef = useRef<number | null>(null);
  const recoveryNeedsPortraitPaintRef = useRef(false);
  const recoveryAttemptsRef = useRef(0);
  const handledLostCanvasesRef = useRef(new WeakSet<HTMLCanvasElement>());
  const [renderState, setRenderState] = useState(gameState);
  const [rendererGeneration, setRendererGeneration] = useState(0);
  const liveRoomKey = runRoomPaintKey(gameState);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let lastTouchEndedAt = 0;
    let lastTouchX = 0;
    let lastTouchY = 0;

    const preventBrowserZoom = (event: Event) => {
      if (event.cancelable) event.preventDefault();
    };
    const preventPinchZoom = (event: TouchEvent) => {
      if (event.touches.length > 1 && event.cancelable) event.preventDefault();
    };
    const preventDoubleTapZoom = (event: TouchEvent) => {
      if (event.changedTouches.length !== 1) return;
      const touch = event.changedTouches[0];
      const now = performance.now();
      const closeToLastTap = Math.hypot(touch.clientX - lastTouchX, touch.clientY - lastTouchY) <= DOUBLE_TAP_ZOOM_DISTANCE_PX;
      if (now - lastTouchEndedAt <= DOUBLE_TAP_ZOOM_WINDOW_MS && closeToLastTap && event.cancelable) {
        event.preventDefault();
      }
      lastTouchEndedAt = now;
      lastTouchX = touch.clientX;
      lastTouchY = touch.clientY;
    };

    host.addEventListener('touchmove', preventPinchZoom, { passive: false });
    host.addEventListener('touchend', preventDoubleTapZoom, { passive: false });
    host.addEventListener('dblclick', preventBrowserZoom, { passive: false });
    document.addEventListener('gesturestart', preventBrowserZoom, { passive: false });
    document.addEventListener('gesturechange', preventBrowserZoom, { passive: false });
    document.addEventListener('gestureend', preventBrowserZoom, { passive: false });

    return () => {
      host.removeEventListener('touchmove', preventPinchZoom);
      host.removeEventListener('touchend', preventDoubleTapZoom);
      host.removeEventListener('dblclick', preventBrowserZoom);
      document.removeEventListener('gesturestart', preventBrowserZoom);
      document.removeEventListener('gesturechange', preventBrowserZoom);
      document.removeEventListener('gestureend', preventBrowserZoom);
    };
  }, []);

  useEffect(() => () => {
    const episode = recoveryEpisodeRef.current;
    if (episode && activeRendererRecoveryEpisode === episode) activeRendererRecoveryEpisode = null;
    recoveryEpisodeRef.current = null;
    recoveringRef.current = false;
    if (recoveryReadyTimerRef.current !== null) {
      window.clearTimeout(recoveryReadyTimerRef.current);
      recoveryReadyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (liveRoomKey === renderedRoomKeyRef.current) setRenderState(gameState);
  }, [gameState, liveRoomKey]);

  useEffect(() => {
    if (liveRoomKey === renderedRoomKeyRef.current) return undefined;
    const token = ++transitionTokenRef.current;
    let cancelled = false;
    const requiredEnemyTypes = currentRoomEnemyTypes(gameState);
    const requiredEnemyFamilyIds = currentRoomEnemyFamilyIds(gameState);
    window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', {
      detail: { key: liveRoomKey, floor: gameState.floor, enemyTypes: requiredEnemyTypes, enemyFamilyIds: requiredEnemyFamilyIds, owner: 'game-canvas-stage' },
    }));

    const stageRoom = async () => {
      void preloadKayKitEnemyVisuals(requiredEnemyTypes, requiredEnemyFamilyIds).catch(error => {
        console.error('Dungeon Veil enemy warmup failed; continuing room staging with renderer fallbacks', error);
      });
      let attempt = 0;
      while (!cancelled && token === transitionTokenRef.current) {
        try {
          await Promise.all([
            preloadKayKitDungeonRoom(gameState.floor),
            preloadKayKitRoomTheme(gameState.floor),
          ]);
          if (cancelled || token !== transitionTokenRef.current) return;
          const latest = latestStateRef.current;
          if (runRoomPaintKey(latest) !== liveRoomKey) return;
          renderedRoomKeyRef.current = liveRoomKey;
          setRenderState(latest);
          // GameCanvasKayKit3D owns the only normal room-ready signal. It emits only
          // after the complete Three.js room root has been built and added atomically.
          return;
        } catch (error) {
          attempt += 1;
          console.error(`Dungeon Veil room staging attempt ${attempt} failed; keeping previous room visible`, error);
          await wait(Math.min(4_000, 500 * attempt));
        }
      }
    };

    void stageRoom();
    return () => {
      cancelled = true;
    };
  }, [liveRoomKey, gameState.floor]);

  useEffect(() => {
    if (!gameState.roomClearReady) return;
    const nextFloor = gameState.floor >= CHAPTER_ROOMS ? 1 : gameState.floor + 1;
    const nextChapter = gameState.floor >= CHAPTER_ROOMS ? gameState.chapter + 1 : gameState.chapter;
    const key = `${nextChapter}:${nextFloor}`;
    if (preloadKeyRef.current === key) return;
    preloadKeyRef.current = key;
    void Promise.all([
      preloadKayKitDungeonRoom(nextFloor),
      preloadKayKitRoomTheme(nextFloor),
      preloadKayKitEnemyVisuals(plannedRoomEnemyTypes(nextFloor), plannedRoomEnemyFamilyIds(nextFloor)),
    ]).catch(error => {
      preloadKeyRef.current = '';
      console.error('Dungeon Veil next room preload failed', error);
    });
  }, [gameState.roomClearReady, gameState.floor, gameState.chapter]);

  useEffect(() => {
    const onPageShow = () => {
      let pageShows = 1;
      try { pageShows = (JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || '{}').pageShows || 0) + 1; } catch {}
      updateDiagnostics('pageshow', { pageShows });
    };
    const onPageHide = () => {
      let pageHides = 1;
      try { pageHides = (JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || '{}').pageHides || 0) + 1; } catch {}
      updateDiagnostics('pagehide', { pageHides });
    };
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('pagehide', onPageHide);
    updateDiagnostics('game-canvas-mounted');
    if (import.meta.env.DEV) reportProductionAudit();
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let canvas: HTMLCanvasElement | null = null;
    let observer: MutationObserver | null = null;
    let recoveryPaintObserver: MutationObserver | null = null;
    let recoveryWakeCleanup: (() => void) | null = null;
    let recoveryDisposed = false;
    let recoveryTimer: number | null = null;
    const stopRecoveryPaintObserver = () => {
      recoveryPaintObserver?.disconnect();
      recoveryPaintObserver = null;
      recoveryWakeCleanup?.();
      recoveryWakeCleanup = null;
    };

    const finishRecoveryWhenCanvasIsBack = () => {
      if (!recoveringRef.current) return;
      const episode = recoveryEpisodeRef.current;
      if (!episode || activeRendererRecoveryEpisode !== episode) return;
      if (recoveryReadyTimerRef.current !== null) window.clearTimeout(recoveryReadyTimerRef.current);
      stopRecoveryPaintObserver();
      const replacement = canvas;
      const tryFinish = () => {
        // Ignore a queued observer callback for an old binding before touching
        // the timer or listeners of the replacement that owns this episode.
        if (recoveryDisposed || activeRendererRecoveryEpisode !== episode || recoveryEpisodeRef.current !== episode || !replacement?.isConnected || canvas !== replacement || host.querySelector('canvas') !== replacement) return;
        recoveryReadyTimerRef.current = null;
        const needsPaint = recoveryNeedsPortraitPaintRef.current;
        const roomHost = replacement.parentElement;
        const expected = runRoomPaintKey(latestStateRef.current);
        const replacementGl = replacement.getContext('webgl2');
        const layout = needsPaint ? roomHost?.getBoundingClientRect() : undefined;
        if (!replacementGl || replacementGl.isContextLost() || (needsPaint && (
          viewportIsLandscape()
          || document.documentElement.dataset.dungeonVeilOrientation === 'blocked'
          || replacement.dataset.runFrameOrientation !== undefined
          || replacement.width <= 0 || replacement.width >= replacement.height
          || !layout || layout.width <= 0 || layout.width >= layout.height
          || getComputedStyle(replacement).visibility !== 'visible'
          || roomHost?.dataset.roomPaintReadyKey !== expected
          || roomHost.dataset.roomPaintExpectedKey !== expected
        ))) {
          // Native losses during a Solo rotation need the replacement's matching
          // portrait draw, not just a newly mounted canvas.
          if (!recoveryPaintObserver && roomHost) {
            recoveryPaintObserver = new MutationObserver(tryFinish);
            recoveryPaintObserver.observe(roomHost, { attributes: true, subtree: true, attributeFilter: ['data-room-paint-ready-key', 'data-room-paint-expected-key', 'data-run-frame-orientation', 'width', 'height', 'style', 'class', 'hidden'] });
            // Geometry, CSS visibility and viewport state can settle without a
            // mutation on the canvas itself. Watch only during a pending episode.
            for (let ancestor = roomHost.parentElement; ancestor; ancestor = ancestor.parentElement) {
              recoveryPaintObserver.observe(ancestor, { attributes: true, attributeFilter: ['data-dungeon-veil-orientation', 'style', 'class', 'hidden'] });
            }
            recoveryPaintObserver.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['media', 'disabled'] });
            const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(tryFinish);
            resizeObserver?.observe(roomHost);
            resizeObserver?.observe(replacement);
            const viewport = window.visualViewport;
            window.addEventListener('resize', tryFinish);
            viewport?.addEventListener('resize', tryFinish);
            document.addEventListener('visibilitychange', tryFinish);
            recoveryWakeCleanup = () => {
              resizeObserver?.disconnect();
              window.removeEventListener('resize', tryFinish);
              viewport?.removeEventListener('resize', tryFinish);
              document.removeEventListener('visibilitychange', tryFinish);
            };
          }
          return;
        }
        stopRecoveryPaintObserver();
        recoveryNeedsPortraitPaintRef.current = false;
        recoveringRef.current = false;
        recoveryEpisodeRef.current = null;
        activeRendererRecoveryEpisode = null;
        recoveryReadyTimerRef.current = null;
        window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: {
          key: expected,
          floor: latestStateRef.current.floor,
          recovered: true,
          owner: 'game-canvas-recovery',
          ...(needsPaint && isSoloRestartPresentationHeld() ? { restartPaintVerified: true } : {}),
        } }));
      };
      recoveryReadyTimerRef.current = window.setTimeout(tryFinish, 900);
    };

    const scheduleNativeRemount = (episode: string) => {
      if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
      recoveryTimer = window.setTimeout(() => {
        if (activeRendererRecoveryEpisode !== episode || recoveryEpisodeRef.current !== episode) return;
        let rendererRecoveries = 1;
        try { rendererRecoveries = (JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || '{}').rendererRecoveries || 0) + 1; } catch {}
        updateDiagnostics('renderer-recovery', { rendererRecoveries });
        setRendererGeneration(generation => generation + 1);
      }, 240);
    };

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      const lostCanvas = event.currentTarget instanceof HTMLCanvasElement ? event.currentTarget : null;
      if (lostCanvas && (!lostCanvas.isConnected || handledLostCanvasesRef.current.has(lostCanvas))) return;
      if (recoveringRef.current || activeRendererRecoveryEpisode !== null) {
        const episode = recoveryEpisodeRef.current;
        if (
          episode && activeRendererRecoveryEpisode === episode
          && recoveryNeedsPortraitPaintRef.current
          && lostCanvas === canvas && lostCanvas
          && recoveryAttemptsRef.current === 0
        ) {
          // A replacement may lose context before its first usable portrait
          // draw. Retry once within the same logical episode, without emitting
          // extra loss/prepare events or removing the existing watchdog.
          recoveryAttemptsRef.current = 1;
          handledLostCanvasesRef.current.add(lostCanvas);
          if (recoveryReadyTimerRef.current !== null) {
            window.clearTimeout(recoveryReadyTimerRef.current);
            recoveryReadyTimerRef.current = null;
          }
          stopRecoveryPaintObserver();
          scheduleNativeRemount(episode);
        }
        return;
      }
      recoveryAttemptsRef.current = 0;
      const lostLayout = lostCanvas?.parentElement?.getBoundingClientRect();
      recoveryNeedsPortraitPaintRef.current =
        document.documentElement.dataset.dungeonVeilRunMode === 'solo'
        && (viewportIsLandscape()
          || document.documentElement.dataset.dungeonVeilOrientation === 'blocked'
          || lostCanvas?.dataset.runFrameOrientation !== undefined
          || Boolean(lostCanvas && lostCanvas.width > lostCanvas.height)
          || Boolean(lostLayout && lostLayout.width > lostLayout.height)
          || isSoloRestartPresentationHeld() || isSoloEntryPresentationHeld());
      if (lostCanvas) handledLostCanvasesRef.current.add(lostCanvas);
      const episode = `${Date.now()}-${Math.random()}`;
      activeRendererRecoveryEpisode = episode;
      recoveryEpisodeRef.current = episode;
      recoveringRef.current = true;
      let webglContextLosses = 1;
      try { webglContextLosses = (JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || '{}').webglContextLosses || 0) + 1; } catch {}
      updateDiagnostics('webglcontextlost', { webglContextLosses });
      window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', { detail: { reason: 'webglcontextlost', floor: latestStateRef.current.floor, owner: 'game-canvas-recovery' } }));
      try { sessionStorage.setItem(LOW_GPU_KEY, '1'); } catch {}
      window.dispatchEvent(new CustomEvent('dungeon-veil-renderer-lost', { detail: { webglContextLosses } }));
      scheduleNativeRemount(episode);
    };

    const bindCanvas = () => {
      const next = host.querySelector('canvas');
      if (next === canvas) return;
      canvas?.removeEventListener('webglcontextlost', handleContextLost);
      canvas = next;
      canvas?.addEventListener('webglcontextlost', handleContextLost, { passive: false });
      if (canvas) finishRecoveryWhenCanvasIsBack();
    };

    const rearmSoloEntry = () => {
      if (!isSoloEntryPresentationHeld() || recoveringRef.current) return;
      // The watchdog cannot certify the pre-loss canvas's cached paint.
      setRendererGeneration(generation => generation + 1);
    };
    window.addEventListener(SOLO_ENTRY_REARM_EVENT, rearmSoloEntry);
    bindCanvas();
    observer = new MutationObserver(bindCanvas);
    observer.observe(host, { childList: true, subtree: true });

    return () => {
      recoveryDisposed = true;
      window.removeEventListener(SOLO_ENTRY_REARM_EVENT, rearmSoloEntry);
      observer?.disconnect();
      stopRecoveryPaintObserver();
      canvas?.removeEventListener('webglcontextlost', handleContextLost);
      if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
      if (recoveryReadyTimerRef.current !== null) window.clearTimeout(recoveryReadyTimerRef.current);
    };
  }, [rendererGeneration]);

  return (
    <div
      ref={hostRef}
      className="absolute inset-0 overflow-hidden"
      data-testid="run-canvas-host"
      style={{ width: '100%', height: '100%', touchAction: 'none', WebkitUserSelect: 'none' }}
    >
      <GameCanvasKayKit3D key={rendererGeneration} gameState={renderState} onInitialGraphicsFailure={rendererGeneration === 0 ? onInitialGraphicsFailure : undefined} />
      <CombatFeedbackOverlay gameState={gameState} />
    </div>
  );
}

