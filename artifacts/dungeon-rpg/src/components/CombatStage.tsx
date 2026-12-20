import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameState } from '../game/runEngine';
import type { CoopPlayerPresence } from '../game/coopRealtimePresence';
import { activeCompanionV5 } from '../game/companionCollectionV5';
import { roomIdentity } from '../game/roomIdentity';
import { GameCanvas } from './GameCanvas';
import { PLAYER_DEATH_EVENT } from './kaykitPlayer3D';
import { CoopProjectileRealtimeBridge } from './CoopProjectileRealtimeBridge';
import { CoopTeammateScene3D } from './CoopTeammateScene3D';
import { CoopTeammateUI } from './CoopTeammateUI';
import { CompanionRuntimeBridge } from './CompanionRuntimeBridge';
import { CompanionScene3D } from './CompanionScene3D';

type ViewportBox = { width: number; height: number; left: number; top: number };

type Props = {
  gameState: GameState;
  remotePlayer?: CoopPlayerPresence | null;
  onInitialGraphicsFailure?: () => void;
};

function readViewport(): ViewportBox {
  const viewport = window.visualViewport;
  return {
    width: Math.max(1, Math.round(viewport?.width ?? window.innerWidth)),
    height: Math.max(1, Math.round(viewport?.height ?? window.innerHeight)),
    left: Math.round(viewport?.offsetLeft ?? 0),
    top: Math.round(viewport?.offsetTop ?? 0),
  };
}

function readRunMode(): 'solo' | 'duo' {
  return document.documentElement.dataset.dungeonVeilRunMode === 'duo' ? 'duo' : 'solo';
}

function readLanguage(): string {
  try { return localStorage.getItem('dungeon-veil-language') ?? 'de'; }
  catch { return 'de'; }
}

function roomTitleFor(floor: number, language: string): string {
  const identity = roomIdentity(floor);
  return (language === 'en' ? identity.nameEn : identity.nameDe).toUpperCase();
}

const TerminalStableGameCanvas = React.memo(
  GameCanvas,
  (previous, next) => previous.gameState === next.gameState
    && previous.onInitialGraphicsFailure === next.onInitialGraphicsFailure,
);

// The terminal overlay owns the first 1.1 seconds after the authoritative death event.
// Keep broad CombatStage reconciliation outside that window so loaded Android browsers can
// commit the lightweight overlay without contending with the renderer/companion subtree.
const DEATH_OVERLAY_PRIORITY_WINDOW_MS = 1_200;

export function CombatStage({ gameState, remotePlayer = null, onInitialGraphicsFailure }: Props) {
  const previousHpRef = useRef(gameState.player.hp);
  const previousFloorRef = useRef(gameState.floor);
  const lastDamageIdRef = useRef('');
  const shakeTimerRef = useRef<number | null>(null);
  const hurtFlashTimerRef = useRef<number | null>(null);
  const hitFlashTimerRef = useRef<number | null>(null);
  const deathReconcileTimerRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [shakeClass, setShakeClass] = useState('');
  const [hurtFlash, setHurtFlash] = useState(false);
  const [hitFlash, setHitFlash] = useState(false);
  const [viewport, setViewport] = useState<ViewportBox>(() => readViewport());
  // Deliberately captured once. Equipment changes during a run do not replace the active ally.
  const [runCompanion] = useState(() => activeCompanionV5());
  const runMode = readRunMode();
  const language = readLanguage();
  const hasLivingEnemies = gameState.enemies.some(enemy => enemy.hp > 0);
  const playerDeadFromGameState = gameState.player.hp <= 0 || gameState.status === 'gameover';
  // Terminal gameover intentionally keeps the broad run snapshot stable in Game.tsx. Keep
  // the lightweight renderer marker responsive to the authoritative death event instead
  // of requiring that heavy snapshot to reconcile first.
  const [playerDead, setPlayerDead] = useState(playerDeadFromGameState);
  const playerDeadRef = useRef(playerDeadFromGameState);
  const bindStageRef = useCallback((node: HTMLDivElement | null) => {
    stageRef.current = node;
    if (node) node.dataset.playerDeathState = playerDeadRef.current ? 'active' : 'idle';
  }, []);
  const terminalSoloDeath = runMode === 'solo' && playerDead;
  const rendererGameState = useMemo<GameState>(
    () => playerDead && gameState.status !== 'gameover'
      ? { ...gameState, status: 'gameover' }
      : gameState,
    [gameState, playerDead],
  );
  const [roomTitle, setRoomTitle] = useState(() => roomTitleFor(gameState.floor, language));
  const [showRoomTitle, setShowRoomTitle] = useState(true);

  const triggerShake = (heavy: boolean) => {
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    setShakeClass('');
    requestAnimationFrame(() => {
      setShakeClass(heavy ? 'dv-heavy-impact' : 'dv-light-impact');
      shakeTimerRef.current = window.setTimeout(() => setShakeClass(''), heavy ? 200 : 110);
    });
  };

  useEffect(() => {
    const handlePlayerDeathSignal = (event: Event) => {
      const dead = Boolean((event as CustomEvent<{ dead?: boolean }>).detail?.dead);
      // The renderer signal is followed by the reconciled game-state signal. Let that later
      // authoritative signal reschedule the broad decorative reconciliation: the lightweight
      // terminal overlay and one-frame renderer freeze keep their original clock, while the
      // companion/viewport subtree stays out of their fixed two-second acceptance window.
      playerDeadRef.current = dead;
      if (stageRef.current) stageRef.current.dataset.playerDeathState = dead ? 'active' : 'idle';
      if (deathReconcileTimerRef.current !== null) {
        window.clearTimeout(deathReconcileTimerRef.current);
        deathReconcileTimerRef.current = null;
      }
      if (!dead) {
        setPlayerDead(false);
        return;
      }
      // GameCanvas consumes the authoritative event directly and freezes the final pose.
      // Reconcile decorative companion/UI state only after the overlay's visual beat commits.
      deathReconcileTimerRef.current = window.setTimeout(() => {
        setPlayerDead(true);
        deathReconcileTimerRef.current = null;
      }, DEATH_OVERLAY_PRIORITY_WINDOW_MS);
    };
    window.addEventListener(PLAYER_DEATH_EVENT, handlePlayerDeathSignal, true);
    return () => {
      window.removeEventListener(PLAYER_DEATH_EVENT, handlePlayerDeathSignal, true);
      if (deathReconcileTimerRef.current !== null) {
        window.clearTimeout(deathReconcileTimerRef.current);
        deathReconcileTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!playerDeadFromGameState) return undefined;
    window.dispatchEvent(new CustomEvent(PLAYER_DEATH_EVENT, { detail: { dead: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent(PLAYER_DEATH_EVENT, { detail: { dead: false } }));
    };
  }, [playerDeadFromGameState]);

  useEffect(() => {
    let frame = 0;
    const updateViewport = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setViewport(readViewport()));
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
    };
  }, []);

  useEffect(() => {
    const floorChanged = previousFloorRef.current !== gameState.floor;
    previousFloorRef.current = gameState.floor;
    setRoomTitle(roomTitleFor(gameState.floor, language));
    if (!floorChanged) return undefined;
    setShowRoomTitle(true);
    try { navigator.vibrate?.([12, 35, 18]); } catch {}
    const timer = window.setTimeout(() => setShowRoomTitle(false), 1050);
    return () => window.clearTimeout(timer);
  }, [gameState.floor, language]);

  useEffect(() => {
    const previousHp = previousHpRef.current;
    if (gameState.player.hp < previousHp) {
      if (hurtFlashTimerRef.current !== null) window.clearTimeout(hurtFlashTimerRef.current);
      setHurtFlash(true);
      triggerShake(true);
      try { navigator.vibrate?.([24, 18, 40]); } catch {}
      hurtFlashTimerRef.current = window.setTimeout(() => {
        setHurtFlash(false);
        hurtFlashTimerRef.current = null;
      }, 220);
      previousHpRef.current = gameState.player.hp;
      return undefined;
    }
    previousHpRef.current = gameState.player.hp;
    const latest = gameState.damageNumbers[gameState.damageNumbers.length - 1];
    if (!latest || latest.id === lastDamageIdRef.current || latest.id.startsWith('clear-')) return undefined;
    lastDamageIdRef.current = latest.id;
    const isPlayerHit = latest.id.startsWith('hit-');
    const isHeavy = (latest.scale ?? 1) >= 1.3;
    if (!isPlayerHit) {
      triggerShake(isHeavy);
      if (hitFlashTimerRef.current !== null) window.clearTimeout(hitFlashTimerRef.current);
      setHitFlash(true);
      hitFlashTimerRef.current = window.setTimeout(() => {
        setHitFlash(false);
        hitFlashTimerRef.current = null;
      }, isHeavy ? 100 : 55);
      if (isHeavy) {
        try { navigator.vibrate?.(28); } catch {}
      }
    }
    return undefined;
  }, [gameState.damageNumbers, gameState.player.hp]);

  useEffect(() => {
    if (!gameState.roomClearReady && hasLivingEnemies) return;
    if (hurtFlashTimerRef.current !== null) {
      window.clearTimeout(hurtFlashTimerRef.current);
      hurtFlashTimerRef.current = null;
    }
    if (hitFlashTimerRef.current !== null) {
      window.clearTimeout(hitFlashTimerRef.current);
      hitFlashTimerRef.current = null;
    }
    setHurtFlash(false);
    setHitFlash(false);
  }, [gameState.roomClearReady, hasLivingEnemies]);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowRoomTitle(false), 1050);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => () => {
    if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
    if (hurtFlashTimerRef.current !== null) window.clearTimeout(hurtFlashTimerRef.current);
    if (hitFlashTimerRef.current !== null) window.clearTimeout(hitFlashTimerRef.current);
  }, []);

  return (
    <div
      ref={bindStageRef}
      className="fixed overflow-hidden bg-black"
      style={{ left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height }}
      data-testid="run-visual-viewport"
      data-viewport-width={viewport.width}
      data-viewport-height={viewport.height}
      data-run-companion={runCompanion?.definition.species ?? 'none'}
      data-room-title={roomTitle}
      data-hurt-flash={hurtFlash ? 'active' : 'idle'}
      data-hit-flash={hitFlash ? 'active' : 'idle'}
    >
      {runCompanion && !terminalSoloDeath && <CompanionRuntimeBridge gameState={gameState} role={runCompanion.id} level={runCompanion.level} mode={runMode} />}
      <div className={`absolute inset-0 ${shakeClass}`}>
        <TerminalStableGameCanvas gameState={rendererGameState} onInitialGraphicsFailure={onInitialGraphicsFailure} />
        {remotePlayer && <CoopTeammateScene3D gameState={gameState} remotePlayer={remotePlayer} />}
        {((runCompanion && !terminalSoloDeath) || remotePlayer) && <CompanionScene3D gameState={gameState} localCompanion={runCompanion && !terminalSoloDeath ? { role: runCompanion.id, level: runCompanion.level } : null} remotePlayer={remotePlayer} />}
        {remotePlayer && <CoopProjectileRealtimeBridge gameState={gameState} remotePlayer={remotePlayer} />}
      </div>
      {remotePlayer && <CoopTeammateUI gameState={gameState} remotePlayer={remotePlayer} />}
      <div className={`pointer-events-none absolute inset-0 z-20 transition-opacity duration-200 ${hurtFlash ? 'opacity-100' : 'opacity-0'}`}>
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_38%,rgba(185,22,27,.48)_100%)]" />
      </div>
      <div className={`pointer-events-none absolute inset-0 z-20 bg-white transition-opacity duration-75 ${hitFlash ? 'opacity-[.06]' : 'opacity-0'}`} />
      <div className={`pointer-events-none absolute inset-x-0 top-[22%] z-30 flex justify-center transition-all duration-400 ${showRoomTitle ? 'translate-y-0 opacity-100' : '-translate-y-2 opacity-0'}`}>
        <div className="relative min-w-[220px] max-w-[78vw] overflow-hidden rounded-xl border border-amber-200/18 bg-black/62 px-5 py-3 text-center shadow-[0_14px_38px_rgba(0,0,0,.38)] backdrop-blur-md">
          <div className="absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-amber-300/65 to-transparent" />
          <div className="text-[7px] font-black uppercase tracking-[.34em] text-amber-200/45">{language === 'en' ? 'CHAPTER' : 'KAPITEL'} {gameState.chapter} · {language === 'en' ? 'ROOM' : 'RAUM'} {gameState.floor}</div>
          <div className="mt-1 font-serif text-[16px] tracking-[.08em] text-[#f4ead5]">{roomTitle}</div>
        </div>
      </div>
      <style>{`
        @keyframes dvLightImpact { 0% { transform: translate3d(0,0,0) scale(1); } 22% { transform: translate3d(-2px,1px,0) scale(1.002); } 48% { transform: translate3d(2px,-1px,0) scale(1.002); } 100% { transform: translate3d(0,0,0) scale(1); } }
        @keyframes dvHeavyImpact { 0% { transform: translate3d(0,0,0) scale(1); } 14% { transform: translate3d(-7px,3px,0) scale(1.008); } 32% { transform: translate3d(6px,-3px,0) scale(1.008); } 52% { transform: translate3d(-4px,2px,0) scale(1.004); } 72% { transform: translate3d(2px,-1px,0) scale(1.002); } 100% { transform: translate3d(0,0,0) scale(1); } }
        .dv-light-impact { animation: dvLightImpact 105ms linear both; }
        .dv-heavy-impact { animation: dvHeavyImpact 195ms cubic-bezier(.22,.61,.36,1) both; }
      `}</style>
    </div>
  );
}
