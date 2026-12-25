import React, { useCallback, useEffect, useRef, useState } from 'react';
import { synchronizeEquipmentLoadout } from '../game/equipmentPlayerRuntimeV4';
import { GameEngine, GameState } from '../game/runEngine';
import type { EnemyType } from '../game/entities';
import type { EnemyFamilyId } from '../game/enemyRegistry';
import { hasSave, loadGame, SaveData } from '../game/saveManager';
import { saveEngineSession } from '../game/sessionStore';
import { isBossRoom } from '../game/chapterRun';
import { getEncounterFamilyPlan, getEncounterPlan } from '../game/encounterPlan';
import { UpgradeKey, Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { CombatStage } from '../components/CombatStage';
import { VirtualJoystick } from '../components/VirtualJoystick';
import { ActionButtons } from '../components/ActionButtons';
import { HUD } from '../components/HUD';
import { GameSessionBridge } from '../components/GameSessionBridge';
import { CoopAuthorityRuntimeBridge } from '../components/CoopAuthorityRuntimeBridge';
import { CoopRunPersistenceBridge } from '../components/CoopRunPersistenceBridge';
import { GamePausePanel } from '../components/GamePausePanel';
import { GameOverScreen, type GameOverScreenHandle } from '../components/screens/GameOverScreen';
import { LevelUpScreen } from '../components/screens/LevelUpScreen';
import { isRoomVeilPresented, useRoomVeilVisible } from '../components/GlobalLoadingLayer';
import { canCommitSoloGift, soloGiftSelectionToken, currentSoloGiftRecoveryHost, type GiftGate, type GiftPaintReceipt, type GiftSelectionToken, isActiveSoloGiftRecoveryStatus, SOLO_GIFT_RECOVERY_PAINT_EVENT, type SoloGiftRecoveryPaintDetail } from '../game/soloGiftPresentation';
import { LanguageSelectScreen } from '../components/screens/LanguageSelectScreen';
import { MainMenuScreen } from '../components/screens/MainMenuScreen';
import { RunNamePromptScreen } from '../components/screens/RunNamePromptScreen';
import { useDungeonRunAudio } from '../game/dungeonAudioLifecycle';
import { SettingsScreen } from '../components/screens/SettingsScreen';
import { CreditsScreen } from '../components/screens/CreditsScreen';
import { VeilChamberScreen } from '../components/screens/VeilChamberScreen';
import { CodexScreen } from '../components/screens/CodexScreen';
import { LoadingScreen } from '../components/LoadingScreen';
import { NewRunConfirmDialog } from '../components/NewRunConfirmDialog';
import { preloadKayKitDungeonRoom } from '../components/kaykitRoom3D';
import { preloadKayKitRoomTheme } from '../components/kaykitRoomThemes3D';
import { preloadKayKitEnemyVisuals } from '../components/kaykitEnemy3D';
import { preloadKayKitHealingPotion } from '../components/kaykitLoot3D';
import { preloadKayKitOuterWorld } from '../components/kaykitOuterWorld3D';
import { PLAYER_DEATH_EVENT } from '../components/kaykitPlayer3D';
import { applyMetaLoadoutToNewRun, beginMetaRun } from '../game/metaProgression';
import { beginPlayerProfileRun } from '../game/playerProfile';
import { rememberRunName, resolvePreferredRunName, sanitizeRunName } from '../game/runIdentity';
import { applyGiftUpgrade, prepareGiftChoices } from '../game/giftUpgradeController';
import { leaveCoopLobby, type CoopLobbySnapshot } from '../game/coopLobbyOnline';
import { createDuoRunContext, createSoloRunContext, isDuoRun, type RunContext } from '../game/coopRunMode';
import type { CoopPlayerPresence, CoopRealtimeStatus } from '../game/coopRealtimePresence';
import { getMyCoopRunCheckpoint } from '../game/coopRunPersistenceOnline';
import { exitMyDuoAuthorityAttempt } from '../game/duoAuthorityOnline';
import { isRunPortraitPresentationPending, runRoomPaintKey, setSoloEntryPresentationHold, setSoloRestartPresentationHold } from '../game/runPortraitPresentation';

const ACTIVE_RUN_SESSION_KEY = 'dungeon-veil-active-run-session';
const RUN_ENTRY_PRELOAD_ATTEMPTS = 4;
const RUN_ENTRY_PRELOAD_DEADLINE_MS = 8_000;

type UiState = 'lang_select' | 'main_menu' | 'run_name' | 'settings' | 'credits' | 'veil_chamber' | 'codex' | 'game' | 'graphics_unavailable';
type MoveVector = { x: number; y: number };
type KeyState = { up: boolean; down: boolean; left: boolean; right: boolean };
type PlayerDeathEventDetail = { dead?: boolean; gameState?: GameState; transitionStartedAt?: number };

// Reading the existing renderer's confirmed canvas must not allocate a new GL
// context for an unverified replacement. Both room keys must already match.
function readSoloGiftPaint(key: string, expectedCanvas: HTMLCanvasElement | null) {
  const host = document.querySelector<HTMLElement>('[data-testid="run-three-host"]');
  const canvas = host?.querySelector('canvas') ?? null;
  const matching = Boolean(key && expectedCanvas && canvas === expectedCanvas && host?.dataset.roomPaintReadyKey === key
    && host?.dataset.roomPaintExpectedKey === key && canvas?.isConnected && canvas.width > 0 && canvas.height > 0);
  const gl = matching ? canvas?.getContext('webgl2') : null;
  return { canvas, healthy: Boolean(gl && !gl.isContextLost()) };
}

function normalizeMove({ x, y }: MoveVector): MoveVector {
  const length = Math.hypot(x, y);
  return length <= 1 ? { x, y } : { x: x / length, y: y / length };
}

function uniqueEnemyTypes(types: readonly EnemyType[]) {
  return [...new Set(types)];
}

function uniqueEnemyFamilyIds(familyIds: readonly EnemyFamilyId[]) {
  return [...new Set(familyIds)];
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

function isExhaustedImportedEnemyPreloadError(error: unknown): boolean {
  return error instanceof Error && /^Local enemy asset failed to load: /.test(error.message);
}

async function preloadRequiredRunRoom(floor: number) {
  const safeFloor = Math.max(1, Math.floor(Number(floor) || 1));
  const enemyTypes = plannedRoomEnemyTypes(safeFloor);
  const enemyFamilyIds = plannedRoomEnemyFamilyIds(safeFloor);

  const preload = (async () => {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= RUN_ENTRY_PRELOAD_ATTEMPTS; attempt++) {
      try {
        // Keep the three required KayKit families on one decode lane. WebKit can otherwise
        // overlap multiple independent GLTFLoader/image decode bursts for the same shared
        // dungeon/tools textures during long Product journeys. This preserves the exact
        // required assets, retry count and 8s entry deadline while removing that race.
        await preloadKayKitDungeonRoom(safeFloor);
        await preloadKayKitRoomTheme(safeFloor);
        await preloadKayKitEnemyVisuals(enemyTypes, enemyFamilyIds);
        return;
      } catch (error) {
        lastError = error;
        console.error(`Run room ${safeFloor} preload attempt ${attempt} failed`, error);
        // Imported enemy assets already exhaust their own four fetch attempts before this
        // error escapes. Re-running the entire room preload would multiply that exhausted
        // retry lane and turn a confirmed loader failure into an indefinite entry block.
        // Other transient room/theme failures keep the existing outer retry contract.
        if (isExhaustedImportedEnemyPreloadError(error)) break;
        if (attempt < RUN_ENTRY_PRELOAD_ATTEMPTS) await wait(attempt * 500);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Run room ${safeFloor} could not be prepared`);
  })();

  const result = await Promise.race([
    preload.then(() => 'ready' as const).catch(error => {
      console.error(`Run room ${safeFloor} preload exhausted; continuing with runtime fallbacks`, error);
      return 'failed' as const;
    }),
    wait(RUN_ENTRY_PRELOAD_DEADLINE_MS).then(() => 'deadline' as const),
  ]);

  if (result === 'deadline') {
    console.warn(`Run room ${safeFloor} preload exceeded ${RUN_ENTRY_PRELOAD_DEADLINE_MS}ms; waiting for required assets to resolve`);
    await preload.catch(error => {
      console.error(`Run room ${safeFloor} preload exhausted after deadline; continuing with runtime fallbacks`, error);
    });
  }
}

function hasActiveRunSession(): boolean {
  try { return sessionStorage.getItem(ACTIVE_RUN_SESSION_KEY) === '1' && hasSave(); } catch { return false; }
}

function markActiveRun(active: boolean): void {
  document.documentElement.dataset.dungeonVeilActiveRun = active ? '1' : '0';
  try {
    if (active) sessionStorage.setItem(ACTIVE_RUN_SESSION_KEY, '1');
    else sessionStorage.removeItem(ACTIVE_RUN_SESSION_KEY);
  } catch {}
  window.dispatchEvent(new CustomEvent('dungeon-veil-run-active-changed', { detail: { active } }));
}

function connectionLabel(status: CoopRealtimeStatus, language: string, remote: CoopPlayerPresence | null) {
  const de = language === 'de';
  if (status === 'connected') return remote ? (de ? 'MITSTREITER VERBUNDEN' : 'TEAMMATE CONNECTED') : (de ? 'WARTE AUF MITSTREITER' : 'WAITING FOR TEAMMATE');
  if (status === 'reconnecting') return de ? 'VERBINDUNG WIRD WIEDERHERGESTELLT…' : 'RECONNECTING…';
  if (status === 'connecting') return de ? 'DUO WIRD VERBUNDEN…' : 'CONNECTING DUO…';
  return de ? 'DUO OFFLINE' : 'DUO OFFLINE';
}


// Read-only directional guidance for the authored Room 1 pallet detour.
// Keep the cue through the turn back toward the portal, not just the approach.
function getRoom1PortalRouteHint(gameState: GameState | null, language: string): string | undefined {
  if (!gameState || gameState.status !== 'playing' || gameState.chapter !== 1 || gameState.floor !== 1 || !gameState.roomClearReady) return undefined;
  const { x, y } = gameState.player;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const de = language === 'de';
  if (y >= 395) {
    return x < 620
      ? (de ? 'Rechts am Hindernis vorbei.' : 'Go right around the obstacle.')
      : (de ? 'Geradeaus bis zum Durchgang.' : 'Go straight to the passage.');
  }
  if (x > 505) {
    return y >= 350
      ? (de ? 'Jetzt links zum Portal.' : 'Now turn left toward the portal.')
      : (de ? 'Zurück zum Durchgang.' : 'Back up to the passage.');
  }
  if (x < 465) return de ? 'Zum mittleren Durchgang.' : 'Return to the centre passage.';
  return de ? 'Geradeaus ins Portal.' : 'Go straight into the portal.';
}

const TerminalStableCombatStage = React.memo(
  CombatStage,
  (previous, next) => previous.gameState === next.gameState && previous.remotePlayer === next.remotePlayer
    && previous.onInitialGraphicsFailure === next.onInitialGraphicsFailure,
);

function TerminalDeathOverlay({ gameState, onRetry, onMainMenu }: { gameState: GameState | null; onRetry: () => void; onMainMenu: () => void }) {
  const [terminalGameState, setTerminalGameState] = useState<GameState | null>(null);
  const presentationRef = useRef<GameOverScreenHandle | null>(null);

  useEffect(() => {
    const handleDeathState = (event: Event) => {
      const detail = (event as CustomEvent<PlayerDeathEventDetail>).detail;
      if (!detail?.dead) {
        presentationRef.current?.resetDeathPresentation();
        setTerminalGameState(null);
        return;
      }
      const terminalSnapshot = detail.gameState;
      const transitionStartedAt = Number(detail.transitionStartedAt);
      if (Number.isFinite(transitionStartedAt) && transitionStartedAt > 0) {
        presentationRef.current?.beginDeathPresentation(transitionStartedAt);
      }
      if (terminalSnapshot) {
        // The engine publishes the authoritative lethal clock before its synchronous
        // terminal emit. This call is an idempotent fallback for non-engine producers; the
        // real snapshot is reconciled separately only after the already-running beat settles.
        presentationRef.current?.beginDeathPresentation(terminalSnapshot.player.lastHitTime);
        presentationRef.current?.completeDeathPresentation(() => setTerminalGameState(terminalSnapshot));
      }
    };
    window.addEventListener(PLAYER_DEATH_EVENT, handleDeathState);
    return () => window.removeEventListener(PLAYER_DEATH_EVENT, handleDeathState);
  }, []);

  const presentationState = terminalGameState ?? gameState;
  if (!presentationState) return null;
  return <div data-terminal-death-host={terminalGameState ? 'active' : 'ready'}>
    <GameOverScreen ref={presentationRef} gameState={presentationState} onRetry={onRetry} onMainMenu={onMainMenu} />
  </div>;
}

export default function Game() {
  const { t, language, setLanguage, hasChosen } = useLanguage();
  const engineRef = useRef<GameEngine | null>(null);
  const tutorialResumeProtectionRef = useRef<((engine: GameEngine) => void) | null>(null);
  const originalSaveNowRef = useRef<((reason?: string) => boolean) | null>(null);
  const touchMoveRef = useRef<MoveVector>({ x: 0, y: 0 });
  const keyMoveRef = useRef<MoveVector>({ x: 0, y: 0 });
  const keyStateRef = useRef<KeyState>({ up: false, down: false, left: false, right: false });
  const settingsReturnRef = useRef<UiState>('main_menu');
  const resumeSessionOnBootRef = useRef(hasActiveRunSession());
  const roomVisualReadyRef = useRef(true);
  const pendingSoloEntryEngineRef = useRef<{engine: GameEngine; rejectedCanvases: WeakSet<HTMLCanvasElement>} | null>(null);
  const failedSoloGraphicsEntryRef = useRef(false);
  const [soloStageGeneration, setSoloStageGeneration] = useState(0);
  const soloGiftPaintRef = useRef<GiftPaintReceipt<HTMLCanvasElement> | null>(null);
  const soloGiftEpochRef = useRef(0);
  const [, refreshSoloGiftPresentation] = useState(0);
  const roomVeilVisible = useRoomVeilVisible();
  const invalidateSoloGift = useCallback((retainPaint = false) => {
    soloGiftEpochRef.current++;
    if (!retainPaint) soloGiftPaintRef.current = null;
    refreshSoloGiftPresentation(value => value + 1);
  }, []);
  const clearPendingSoloEntry = useCallback(() => {
    pendingSoloEntryEngineRef.current = null;
    setSoloEntryPresentationHold(false);
  }, []);
  const enterSoloWaitingForPaint = useCallback((engine: GameEngine, enter: () => void) => {
    invalidateSoloGift();
    failedSoloGraphicsEntryRef.current = false;
    const wasReady = roomVisualReadyRef.current;
    roomVisualReadyRef.current = false;
    const rejectedCanvases = new WeakSet<HTMLCanvasElement>();
    const previousCanvas = document.querySelector<HTMLCanvasElement>('[data-testid="run-three-host"] canvas');
    if (previousCanvas) rejectedCanvases.add(previousCanvas);
    pendingSoloEntryEngineRef.current = { engine, rejectedCanvases };
    setSoloEntryPresentationHold(true);
    try {
      enter();
      // Same-room death -> Retry is a fresh run, even when its room key matches.
      setSoloStageGeneration(generation => generation + 1);
    } catch (error) {
      clearPendingSoloEntry();
      roomVisualReadyRef.current = wasReady;
      throw error;
    }
  }, [clearPendingSoloEntry, invalidateSoloGift]);
  const soloRestartSequenceRef = useRef(0);
  const pendingSoloRestartKeyRef = useRef<{engine: GameEngine; key: string} | null>(null);
  const clearPendingSoloRestart = useCallback(() => {
    pendingSoloRestartKeyRef.current = null;
    setSoloRestartPresentationHold(false);
  }, []);
  const [roomPreparing, setRoomPreparing] = useState(false);
  const [startingRun, setStartingRun] = useState(false);
  const [confirmingNewRun, setConfirmingNewRun] = useState(false);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [saveData, setSaveData] = useState<SaveData | null>(null);
  const [uiState, setUiState] = useState<UiState>(() => !hasChosen ? 'lang_select' : 'main_menu');
  const [runContext, setRunContext] = useState<RunContext>(() => createSoloRunContext());
  const uiStateRef = useRef(uiState);
  uiStateRef.current = uiState;
  const startingRunRef = useRef(startingRun);
  startingRunRef.current = startingRun;
  const runAudioCue = useDungeonRunAudio(uiState === 'game' && !isDuoRun(runContext) && (gameState?.status === 'playing' || gameState?.status === 'levelup'));
  const runContextRef = useRef(runContext);
  runContextRef.current = runContext;
  const isSoloPortraitPending = useCallback(
    () => !isDuoRun(runContextRef.current) && isRunPortraitPresentationPending(),
    [],
  );
  const readSoloGiftGate = useCallback((): GiftGate<HTMLCanvasElement> => {
    const engine = engineRef.current;
    const key = engine ? runRoomPaintKey(engine.state) : '';
    const receipt = soloGiftPaintRef.current;
    const paint = readSoloGiftPaint(key, receipt?.canvas ?? null);
    return {
      key, floor: engine?.state.floor ?? 0, buildFloor: Number(document.documentElement.dataset.dungeonVeilRoomBuildFloor || 0),
      epoch: soloGiftEpochRef.current, status: engine?.state.status ?? '',
      receipt, currentCanvas: paint.canvas, paintHealthy: paint.healthy,
      roomReady: roomVisualReadyRef.current && document.documentElement.dataset.dungeonVeilRoomBuildState === 'ready',
      pending: Boolean(pendingSoloEntryEngineRef.current || pendingSoloRestartKeyRef.current || failedSoloGraphicsEntryRef.current),
      portraitPending: isSoloPortraitPending(),
      loading: startingRunRef.current || isRoomVeilPresented() || document.documentElement.dataset.dungeonVeilRoomLoading === '1'
        || Boolean(document.querySelector('[data-testid="run-room-loading-screen"], [data-testid="new-run-loading-screen"]')),
      inGame: uiStateRef.current === 'game' && !isDuoRun(runContextRef.current),
    };
  }, [isSoloPortraitPending]);
  const [activeCoopLobby, setActiveCoopLobby] = useState<CoopLobbySnapshot | null>(null);
  const [remotePlayer, setRemotePlayer] = useState<CoopPlayerPresence | null>(null);
  const [coopStatus, setCoopStatus] = useState<CoopRealtimeStatus>('offline');

  const clearTerminalGameState = useCallback(() => {
    window.dispatchEvent(new CustomEvent(PLAYER_DEATH_EVENT, { detail: { dead: false } }));
  }, []);

  const setSoloPersistence = useCallback((engine: GameEngine, enabled: boolean) => {
    const original = originalSaveNowRef.current;
    if (enabled && original) engine.saveNow = original;
    else if (!enabled) engine.saveNow = () => false;
  }, []);

  const saveCurrentGame = useCallback((): boolean => {
    const engine = engineRef.current;
    if (!engine || engine.state.player.playerName === 'Hero') return false;
    const saved = saveEngineSession(engine);
    if (saved) setSaveData(loadGame());
    return saved;
  }, []);

  const applyMovementInput = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const move = normalizeMove({ x: touchMoveRef.current.x + keyMoveRef.current.x, y: touchMoveRef.current.y + keyMoveRef.current.y });
    engine.input.joyX = move.x;
    engine.input.joyY = move.y;
  }, []);

  const resetMovement = useCallback(() => {
    touchMoveRef.current = { x: 0, y: 0 };
    keyMoveRef.current = { x: 0, y: 0 };
    keyStateRef.current = { up: false, down: false, left: false, right: false };
    window.dispatchEvent(new Event('dungeon-veil-reset-input'));
    applyMovementInput();
  }, [applyMovementInput]);

  const refreshKeyboardMove = useCallback(() => {
    const keys = keyStateRef.current;
    keyMoveRef.current = normalizeMove({ x: (keys.right ? 1 : 0) - (keys.left ? 1 : 0), y: (keys.down ? 1 : 0) - (keys.up ? 1 : 0) });
    applyMovementInput();
  }, [applyMovementInput]);

  useEffect(() => { if (hasChosen && uiState === 'lang_select') setUiState('main_menu'); }, [hasChosen, uiState]);
  useEffect(() => { if (uiState === 'main_menu') setSaveData(hasSave() ? loadGame() : null); }, [uiState]);

  useEffect(() => {
    const engine = new GameEngine();
    let cancelled = false;
    engineRef.current = engine;
    originalSaveNowRef.current = engine.saveNow.bind(engine);
    engine.onAudioCue = cue => { if (!isDuoRun(runContextRef.current)) runAudioCue.current(cue); };
    engine.onLethalTransition = transitionStartedAt => {
      window.dispatchEvent(new CustomEvent(PLAYER_DEATH_EVENT, {
        detail: { dead: true, transitionStartedAt },
      }));
    };
    engine.onStateChange = state => {
      const live = engine.state;
      prepareGiftChoices(live);
      const nextState = {
        ...state,
        player: live.player,
        enemies: live.enemies,
        items: live.items,
        damageNumbers: live.damageNumbers,
        particles: live.particles,
        effects: live.effects,
        camera: live.camera,
        upgradeChoices: live.upgradeChoices,
        runSkills: live.runSkills,
      };
      // Keep the Game parent completely out of the lethal presentation update. The
      // permanently mounted terminal child owns the overlay state and receives the exact
      // terminal snapshot through the existing death event, so loaded mobile runtimes do
      // not need to reconcile this large parent tree before the fixed 1100 ms beat can run.
      if (live.status === 'gameover') {
        window.dispatchEvent(new CustomEvent(PLAYER_DEATH_EVENT, {
          detail: { dead: true, gameState: nextState, transitionStartedAt: live.player.lastHitTime },
        }));
        return;
      }
      setGameState(nextState);
    };

    const sessionSave = resumeSessionOnBootRef.current ? loadGame() : null;
    if (sessionSave && hasChosen) {
      setStartingRun(true);
      void (async () => {
        try {
          await preloadRequiredRunRoom(sessionSave.floor);
          if (cancelled) return;
          setSoloPersistence(engine, true);
          enterSoloWaitingForPaint(engine, () => engine.continueGame(sessionSave, synchronizeEquipmentLoadout));
          setRunContext(createSoloRunContext());
          setActiveCoopLobby(null);
          setRemotePlayer(null);
          setCoopStatus('offline');
          setSaveData(sessionSave);
          setGameState({ ...engine.state });
          setUiState('game');
          markActiveRun(true);
        } catch (error) {
          console.error('Saved run could not be prepared', error);
          if (cancelled) return;
          markActiveRun(false);
          setSaveData(sessionSave);
          setGameState(engine.state);
          setUiState('main_menu');
        } finally {
          if (!cancelled) setStartingRun(false);
        }
      })();
    } else {
      setGameState(engine.state);
    }

    let animationId = 0;
    let portraitWasPending = false;
    const loop = (time: number) => {
      const portraitPending = isSoloPortraitPending();
      if (portraitPending) {
        if (!portraitWasPending) resetMovement();
        engine.input.attack = false;
        engine.input.skill = false;
        engine.input.dodge = false;
        engine.input.interact = false;
      }
      if (roomVisualReadyRef.current && !portraitPending) engine.update(time);
      else engine.lastTime = time;
      portraitWasPending = portraitPending;
      animationId = requestAnimationFrame(loop);
    };
    animationId = requestAnimationFrame(loop);
    return () => {
      cancelled = true;
      engine.onAudioCue = undefined;
      cancelAnimationFrame(animationId);
    };
  }, [enterSoloWaitingForPaint, hasChosen, isSoloPortraitPending, resetMovement, setSoloPersistence]);

  useEffect(() => {
    const handleRendererLost = () => {
      if (!isDuoRun(runContext)) { invalidateSoloGift(); markActiveRun(true); }
      const lostCanvas = document.querySelector<HTMLCanvasElement>('[data-testid="run-three-host"] canvas');
      if (lostCanvas) pendingSoloEntryEngineRef.current?.rejectedCanvases.add(lostCanvas);
      roomVisualReadyRef.current = false;
      setRoomPreparing(true);
      resetMovement();
      saveCurrentGame();
    };
    window.addEventListener('dungeon-veil-renderer-lost', handleRendererLost);
    return () => window.removeEventListener('dungeon-veil-renderer-lost', handleRendererLost);
  }, [invalidateSoloGift, resetMovement, runContext, saveCurrentGame]);

  useEffect(() => {
    const handleRoomPreparing = (event: Event) => {
      if (!isDuoRun(runContextRef.current)) {
        const detail = (event as CustomEvent<{key?: string}>).detail;
        // A portrait block cancels the gesture, not a previously proven
        // same-canvas paint: orientation:resumed can be synthetic.
        invalidateSoloGift(detail?.key === 'orientation:blocked');
      }
      roomVisualReadyRef.current = false;
      setRoomPreparing(true);
      if (engineRef.current && !isDuoRun(runContextRef.current)) {
        engineRef.current.input.dodge = false;
        engineRef.current.input.attack = false;
      }
      resetMovement();
    };
    const handleRoomReady = (event: Event) => {
      const detail = (event as CustomEvent<{key?: string; floor?: number; recovered?: boolean; failed?: boolean; owner?: string; restartPaintVerified?: boolean}>).detail;
      const pendingEntry = pendingSoloEntryEngineRef.current;
      if (pendingEntry && pendingEntry.engine === engineRef.current) {
        const expected = runRoomPaintKey(pendingEntry.engine.state);
        const host = document.querySelector<HTMLElement>('[data-testid="run-three-host"]');
        const canvas = host?.querySelector('canvas');
        const gl = canvas?.getContext('webgl2');
        if (detail?.failed || detail?.key !== expected || host?.dataset.roomPaintReadyKey !== expected
          || host?.dataset.roomPaintExpectedKey !== expected || !canvas?.isConnected
          || !gl || gl.isContextLost() || pendingEntry.rejectedCanvases.has(canvas)) return;
      }
      const pendingRestart = pendingSoloRestartKeyRef.current;
      if (pendingRestart) {
        const currentRestart = engineRef.current === pendingRestart.engine && runRoomPaintKey(pendingRestart.engine.state) === pendingRestart.key;
        const verifiedRecovery = detail?.owner === 'game-canvas-recovery' && detail.restartPaintVerified === true;
        if (currentRestart && (detail?.key !== pendingRestart.key || detail.failed || (detail.recovered && !verifiedRecovery))) return;
        clearPendingSoloRestart();
      }
      const engine = engineRef.current;
      if (engine && !isDuoRun(runContextRef.current)) {
        const expected = runRoomPaintKey(engine.state);
        const previous = soloGiftPaintRef.current;
        if (detail?.key === expected && detail.floor === engine.state.floor && !detail.failed
          && document.documentElement.dataset.dungeonVeilRoomBuildState === 'ready'
          && Number(document.documentElement.dataset.dungeonVeilRoomBuildFloor) === engine.state.floor) {
          // A current keyed actual ready event may capture a NEW canvas;
          // UI/pointer checks below may only query the already proved one.
          const candidate = document.querySelector<HTMLCanvasElement>('[data-testid="run-three-host"] canvas');
          const paint = readSoloGiftPaint(expected, candidate);
          if (paint.healthy && paint.canvas && !pendingEntry?.rejectedCanvases.has(paint.canvas)
            && (previous?.key !== expected || previous.canvas !== paint.canvas)) {
            soloGiftPaintRef.current = { key: expected, canvas: paint.canvas };
            refreshSoloGiftPresentation(value => value + 1);
          }
        } else if (detail?.key === 'orientation:resumed') {
          // A synthetic resume can retain the exact earlier receipt, never
          // fabricate one or admit a replacement canvas.
          const paint = readSoloGiftPaint(expected, previous?.canvas ?? null);
          if (!previous || previous.key !== expected || previous.canvas !== paint.canvas || !paint.healthy)
            invalidateSoloGift();
        } else if (detail?.key === expected && detail.failed) {
          invalidateSoloGift();
        }
      }
      clearPendingSoloEntry();
      roomVisualReadyRef.current = true;
      setRoomPreparing(false);
      if (engineRef.current) engineRef.current.lastTime = performance.now();
    };
    const handleGiftRecoveryPaint = (event: Event) => {
      const detail = (event as CustomEvent<SoloGiftRecoveryPaintDetail>).detail;
      const engine = engineRef.current;
      if (!detail || !engine?.usesSoloEquipmentReconciliation || !isActiveSoloGiftRecoveryStatus(engine.state.status) || isDuoRun(runContextRef.current)
        || currentSoloGiftRecoveryHost(document)?.querySelector('canvas') !== detail.canvas
        || pendingSoloEntryEngineRef.current || pendingSoloRestartKeyRef.current || failedSoloGraphicsEntryRef.current
        || isSoloPortraitPending() || !roomVisualReadyRef.current) return;
      const expected = runRoomPaintKey(engine.state);
      if (detail.key !== expected || detail.floor !== engine.state.floor) return;
      const paint = readSoloGiftPaint(expected, detail.canvas);
      const lifecycle = document.documentElement.dataset;
      if (!paint.healthy || !paint.canvas || lifecycle.dungeonVeilRendererState !== 'ready'
        || lifecycle.dungeonVeilRoomBuildState !== 'ready'
        || Number(lifecycle.dungeonVeilRoomBuildFloor) !== engine.state.floor) return;
      soloGiftPaintRef.current = { key: expected, canvas: paint.canvas };
      refreshSoloGiftPresentation(value => value + 1);
    };
    window.addEventListener('dungeon-veil-room-preparing', handleRoomPreparing);
    window.addEventListener('dungeon-veil-room-ready', handleRoomReady);
    window.addEventListener(SOLO_GIFT_RECOVERY_PAINT_EVENT, handleGiftRecoveryPaint);
    return () => {
      window.removeEventListener('dungeon-veil-room-preparing', handleRoomPreparing);
      window.removeEventListener('dungeon-veil-room-ready', handleRoomReady);
      window.removeEventListener(SOLO_GIFT_RECOVERY_PAINT_EVENT, handleGiftRecoveryPaint);
      clearPendingSoloEntry();
      clearPendingSoloRestart();
    };
  }, [clearPendingSoloEntry, clearPendingSoloRestart, invalidateSoloGift, isSoloPortraitPending, resetMovement]);

  const goSettings = useCallback((returnTo: UiState) => { settingsReturnRef.current = returnTo; setUiState('settings'); }, []);

  const beginFreshRun = useCallback(async (requestedName: string) => {
    const name = rememberRunName(sanitizeRunName(requestedName));
    const engine = engineRef.current;
    if (!engine || name.length < 2) return;
    clearPendingSoloRestart();
    clearTerminalGameState();
    setStartingRun(true);
    setSoloPersistence(engine, true);
    setRunContext(createSoloRunContext());
    setActiveCoopLobby(null);
    setRemotePlayer(null);
    setCoopStatus('offline');
    document.documentElement.dataset.dungeonVeilRunMode = 'solo';
    void Promise.allSettled([
      preloadKayKitHealingPotion(),
      preloadKayKitOuterWorld(),
    ]).then(results => {
      const failures = results.filter(result => result.status === 'rejected');
      if (failures.length) console.warn('Optional run warmup failed; continuing without blocking entry', failures);
    });
    try {
      await preloadRequiredRunRoom(1);
      beginMetaRun();
      enterSoloWaitingForPaint(engine, () => engine.startNewGame(name, 'archer', 'solo'));
      beginPlayerProfileRun(engine.state.chapter, engine.state.floor);
      applyMetaLoadoutToNewRun(engine);
      setSaveData(loadGame());
      setGameState({ ...engine.state });
      markActiveRun(true);
      setUiState('game');
    } catch (error) {
      console.error('New run could not be prepared', error);
    } finally {
      setStartingRun(false);
    }
  }, [clearPendingSoloRestart, clearTerminalGameState, enterSoloWaitingForPaint, setSoloPersistence]);

  const beginDuoRun = useCallback(async (lobby: CoopLobbySnapshot, force = false) => {
    const engine = engineRef.current;
    if (!engine || lobby.status !== 'in_run') return;
    const context = createDuoRunContext(lobby.lobby_id, lobby.run_seed, lobby.role);
    if (!force && isDuoRun(runContext) && runContext.lobbyId === context.lobbyId && uiState === 'game') return;
    clearTerminalGameState();
    setStartingRun(true);
    try {
      const checkpoint = await getMyCoopRunCheckpoint(lobby.lobby_id, lobby.run_seed).catch(() => null);
      const resumeChapter = checkpoint?.authoritative_chapter ?? checkpoint?.chapter ?? 1;
      const resumeRoom = checkpoint?.authoritative_room ?? checkpoint?.room ?? 1;
      await preloadRequiredRunRoom(resumeRoom);
      const preferred = await resolvePreferredRunName(saveData);
      const name = sanitizeRunName(preferred || saveData?.playerName) || (language === 'de' ? 'Waldläufer' : 'Ranger');
      clearPendingSoloRestart();
      clearPendingSoloEntry();
      setSoloPersistence(engine, false);
      markActiveRun(false);
      document.documentElement.dataset.dungeonVeilRunMode = 'duo';
      if (checkpoint) {
        const restored: SaveData = {
          ...checkpoint.snapshot,
          playerName: name,
          playerClass: 'archer',
          chapter: resumeChapter,
          floor: resumeRoom,
          hp: Math.max(1, Number(checkpoint.snapshot.hp) || 1),
          savedAt: Date.now(),
          saveReason: checkpoint.used_host_fallback ? 'duo-host-rejoin' : 'duo-rejoin',
        };
        engine.continueGame(restored);
      } else {
        engine.startNewGame(name, 'archer');
      }
      setRunContext(context);
      setActiveCoopLobby(lobby);
      setRemotePlayer(null);
      setCoopStatus('connecting');
      setGameState({ ...engine.state });
      setUiState('game');
    } catch (error) {
      console.error('Duo run could not be prepared', error);
    } finally {
      setStartingRun(false);
    }
  }, [clearPendingSoloEntry, clearPendingSoloRestart, clearTerminalGameState, language, runContext, saveData, setSoloPersistence, uiState]);

  const continueNewRunFlow = useCallback(async () => {
    setConfirmingNewRun(false);
    markActiveRun(false);
    const name = await resolvePreferredRunName(saveData);
    if (!name) {
      setUiState('run_name');
      return;
    }
    await beginFreshRun(name);
  }, [beginFreshRun, saveData]);

  const handleNewGame = useCallback(() => {
    if (saveData) {
      setConfirmingNewRun(true);
      return;
    }
    void continueNewRunFlow();
  }, [continueNewRunFlow, saveData]);

  const handleContinue = useCallback(() => {
    const save = loadGame();
    const engine = engineRef.current;
    if (!save || !engine) return;
    clearPendingSoloRestart();
    clearTerminalGameState();
    setStartingRun(true);
    setSoloPersistence(engine, true);
    setRunContext(createSoloRunContext());
    setActiveCoopLobby(null);
    setRemotePlayer(null);
    setCoopStatus('offline');
    document.documentElement.dataset.dungeonVeilRunMode = 'solo';
    void (async () => {
      try {
        await preloadRequiredRunRoom(save.floor);
        enterSoloWaitingForPaint(engine, () => engine.continueGame(save, synchronizeEquipmentLoadout));
        setSaveData(save);
        setGameState({ ...engine.state });
        markActiveRun(true);
        setUiState('game');
      } catch (error) {
        console.error('Continued run could not be prepared', error);
      } finally {
        setStartingRun(false);
      }
    })();
  }, [clearPendingSoloRestart, clearTerminalGameState, enterSoloWaitingForPaint, setSoloPersistence]);

  const handleRetry = useCallback(() => {
    const name = sanitizeRunName(engineRef.current?.state.player.playerName || saveData?.playerName) || (language === 'de' ? 'Waldläufer' : 'Ranger');
    clearTerminalGameState();
    markActiveRun(false);
    if (isDuoRun(runContext) && activeCoopLobby) {
      void beginDuoRun(activeCoopLobby, true);
      return;
    }
    void beginFreshRun(name);
  }, [activeCoopLobby, beginDuoRun, beginFreshRun, clearTerminalGameState, language, runContext, saveData?.playerName]);

  const handleMainMenu = useCallback(() => {
    const leavingContext = isDuoRun(runContext) ? runContext : null;
    clearPendingSoloEntry();
    clearPendingSoloRestart();
    clearTerminalGameState();
    saveCurrentGame();
    resetMovement();
    markActiveRun(false);
    setUiState('main_menu');
    setRemotePlayer(null);
    setCoopStatus('offline');
    setRunContext(createSoloRunContext());
    setActiveCoopLobby(null);
    document.documentElement.dataset.dungeonVeilRunMode = 'solo';
    if (leavingContext) void Promise.allSettled([
      exitMyDuoAuthorityAttempt(leavingContext.lobbyId, leavingContext.runSeed),
      leaveCoopLobby(),
    ]).then(results => {
      for (const result of results) if (result.status === 'rejected') console.error('Duo exit failed', result.reason);
    });
  }, [clearPendingSoloEntry, clearPendingSoloRestart, clearTerminalGameState, resetMovement, runContext, saveCurrentGame]);

  const canAutosaveRun = useCallback(() => isDuoRun(runContextRef.current) ||
    (!pendingSoloEntryEngineRef.current && !failedSoloGraphicsEntryRef.current), []);

  const handleGraphicsUnavailableBack = useCallback(() => {
    // Do not save an engine that never presented its loaded checkpoint.
    clearPendingSoloEntry();
    clearPendingSoloRestart();
    setUiState('main_menu');
  }, [clearPendingSoloEntry, clearPendingSoloRestart]);

  const handleInitialGraphicsFailure = useCallback(() => {
    const pending = pendingSoloEntryEngineRef.current;
    if (!pending || pending.engine !== engineRef.current || pendingSoloRestartKeyRef.current ||
        isDuoRun(runContextRef.current)) return;
    // Block existing pagehide/visibility/autosave callbacks before React
    // unmounts the bridge. Do not signal room readiness or write a checkpoint.
    invalidateSoloGift();
    failedSoloGraphicsEntryRef.current = true;
    roomVisualReadyRef.current = false;
    markActiveRun(false);
    resetMovement();
    setRoomPreparing(false);
    window.dispatchEvent(new Event('dungeon-veil-solo-entry-graphics-unavailable'));
    setUiState(current => current === 'game' ? 'graphics_unavailable' : current);
  }, [invalidateSoloGift, resetMovement]);

  const handleSettingsBack = useCallback(() => {
    const returnTo = settingsReturnRef.current;
    if (returnTo === 'game' && engineRef.current) { engineRef.current.state.status = 'paused'; setGameState({ ...engineRef.current.state }); }
    setUiState(returnTo);
  }, []);
  const handleSaveDeleted = useCallback(() => { markActiveRun(false); setSaveData(null); }, []);
  const handleJoystickMove = useCallback((x: number, y: number) => { if (isSoloPortraitPending()) return; touchMoveRef.current = { x, y }; applyMovementInput(); }, [applyMovementInput, isSoloPortraitPending]);
  const handleAttack = useCallback(() => { if (engineRef.current && (isDuoRun(runContextRef.current) || (roomVisualReadyRef.current && !isSoloPortraitPending()))) engineRef.current.input.attack = true; }, [isSoloPortraitPending]);
  const handleDodge = useCallback(() => { if (engineRef.current && (isDuoRun(runContextRef.current) || (roomVisualReadyRef.current && !isSoloPortraitPending()))) engineRef.current.input.dodge = true; }, [isSoloPortraitPending]);

  const handlePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.state.status !== 'playing') return;
    resetMovement();
    saveCurrentGame();
    engine.state.status = 'paused';
    setGameState({ ...engine.state });
  }, [resetMovement, saveCurrentGame]);

  const handleResume = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.state.status !== 'paused') return;
    tutorialResumeProtectionRef.current?.(engine);
    engine.state.status = 'playing';
    engine.lastTime = performance.now();
    setGameState({ ...engine.state });
  }, []);

  const handleRestartRoom = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.state.status !== 'paused') return;
    resetMovement();
    if (!isDuoRun(runContextRef.current)) {
      const { chapter, floor } = engine.state;
      engine.state.roomRestartPresentation = { chapter, floor, revision: ++soloRestartSequenceRef.current };
      const key = runRoomPaintKey(engine.state);
      pendingSoloRestartKeyRef.current = { engine, key };
      setSoloRestartPresentationHold(true);
      const entry = pendingSoloEntryEngineRef.current;
      const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="run-three-host"] canvas');
      if (entry?.engine === engine &&
          document.documentElement.dataset.dungeonVeilRendererReason === 'webgl-context-watchdog' &&
          canvas?.getContext('webgl2')?.isContextLost()) {
        // This restart replaces the still-lost entry stage. The abandoned
        // stage's watchdog must not reload the new room under its own deadline.
        entry.rejectedCanvases.add(canvas);
        setSoloStageGeneration(generation => generation + 1);
      }
      window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', { detail: { key, floor, owner: 'game-solo-restart' } }));
    }
    engine.restartCurrentRoom();
    setGameState({ ...engine.state });
  }, [resetMovement]);

  const handleLevelUpSelect = useCallback((choice: UpgradeKey, token: GiftSelectionToken<HTMLCanvasElement> | null = null) => {
    const engine = engineRef.current;
    if (!engine || engine.state.status !== 'levelup') return false;
    if (isDuoRun(runContextRef.current)) return token ? false : applyGiftUpgrade(engine, choice);
    if (!canCommitSoloGift(readSoloGiftGate(), token)) return false;
    return applyGiftUpgrade(engine, choice);
  }, [readSoloGiftGate]);

  useEffect(() => {
    if (uiState !== 'game') return;
    const setMoveKey = (code: string, pressed: boolean): boolean => {
      const keys = keyStateRef.current;
      if (code === 'KeyW' || code === 'ArrowUp') keys.up = pressed;
      else if (code === 'KeyS' || code === 'ArrowDown') keys.down = pressed;
      else if (code === 'KeyA' || code === 'ArrowLeft') keys.left = pressed;
      else if (code === 'KeyD' || code === 'ArrowRight') keys.right = pressed;
      else return false;
      refreshKeyboardMove();
      return true;
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.repeat || isSoloPortraitPending()) return;
      if (setMoveKey(event.code, true)) { event.preventDefault(); return; }
      if (event.code === 'Space' || event.code === 'KeyJ') handleAttack();
      else if (event.code === 'ShiftLeft' || event.code === 'ShiftRight' || event.code === 'KeyK') handleDodge();
      else if (event.code === 'Escape') engineRef.current?.state.status === 'paused' ? handleResume() : handlePause();
    };
    const keyUp = (event: KeyboardEvent) => { if (setMoveKey(event.code, false)) event.preventDefault(); };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', resetMovement);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', resetMovement);
      resetMovement();
    };
  }, [uiState, isSoloPortraitPending, refreshKeyboardMove, handleAttack, handleDodge, handlePause, handleResume, resetMovement]);

  const duoContext = isDuoRun(runContext) ? runContext : null;
  const soloGiftToken = !duoContext && gameState?.status === 'levelup' && !roomPreparing && !roomVeilVisible
    ? soloGiftSelectionToken(readSoloGiftGate()) : null;
  const portalRouteHint = !duoContext && !startingRun && !roomPreparing
    ? getRoom1PortalRouteHint(gameState, language)
    : undefined;
  const tutorialSuspended = (uiState === 'game' && gameState?.status === 'paused')
    || (uiState === 'settings' && settingsReturnRef.current === 'game');

  return (
    <div className="fixed inset-0 bg-black overflow-hidden touch-none select-none overscroll-none"
      data-solo-gift-recovery-owner={uiState === 'game' && !duoContext && engineRef.current?.usesSoloEquipmentReconciliation ? 'active' : undefined}>
      <GameSessionBridge getEngine={() => engineRef.current} active={uiState === 'game'} canAutosaveRun={canAutosaveRun} tutorialSuspended={tutorialSuspended} tutorialResumeProtectionRef={tutorialResumeProtectionRef} portalRouteHint={portalRouteHint} />
      <CoopRunPersistenceBridge
        active={uiState === 'game' && Boolean(duoContext)}
        context={duoContext}
        getEngine={() => engineRef.current}
        language={language}
      />
      <CoopAuthorityRuntimeBridge
        active={uiState === 'game' && Boolean(duoContext)}
        context={duoContext}
        getEngine={() => engineRef.current}
        onRemotePlayer={setRemotePlayer}
        onStatus={setCoopStatus}
      />
      {uiState === 'lang_select' && <LanguageSelectScreen />}
      {uiState === 'main_menu' && <MainMenuScreen saveData={saveData} onNewGame={handleNewGame} onContinue={handleContinue} onStartCoop={lobby => void beginDuoRun(lobby)} onVeilChamber={() => setUiState('veil_chamber')} onCodex={() => setUiState('codex')} onSettings={() => goSettings('main_menu')} onCredits={() => setUiState('credits')} />}
      {uiState === 'run_name' && <RunNamePromptScreen onConfirm={beginFreshRun} onBack={() => setUiState('main_menu')} />}
      {uiState === 'settings' && <SettingsScreen onBack={handleSettingsBack} onSaveDeleted={handleSaveDeleted} />}
      {uiState === 'credits' && <CreditsScreen onBack={handleMainMenu} />}
      {uiState === 'veil_chamber' && <VeilChamberScreen onBack={() => setUiState('main_menu')} />}
      {uiState === 'codex' && <CodexScreen onBack={() => setUiState('main_menu')} />}
      {uiState === 'graphics_unavailable' && (
        <main className="absolute inset-0 grid place-items-center overflow-auto px-6 py-8 text-center text-[#f4ead5]">
          <section aria-labelledby="run-graphics-unavailable-heading" className="w-full max-w-sm rounded-2xl border border-amber-200/30 bg-[#171512] p-6">
            <h1 id="run-graphics-unavailable-heading" className="font-serif text-xl">
              {language === 'de' ? '3D-Grafik konnte nicht starten' : '3D graphics could not start'}
            </h1>
            <p className="mt-3 text-sm text-amber-100/85">
              {language === 'de' ? 'Prüfe, ob dein Browser WebGL unterstützt oder versuche es in einem anderen Browser.' : 'Check whether your browser supports WebGL or try another browser.'}
            </p>
            <button type="button" autoFocus onClick={handleGraphicsUnavailableBack} className="mt-5 min-h-11 w-full rounded-lg border border-amber-200/50 bg-amber-100/10 px-4 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200">
              {language === 'de' ? 'ZUM HAUPTMENÜ' : 'BACK TO MAIN MENU'}
            </button>
          </section>
        </main>
      )}
      {uiState === 'game' && gameState && <>
        <TerminalStableCombatStage key={soloStageGeneration} gameState={gameState} remotePlayer={duoContext ? remotePlayer : null} onInitialGraphicsFailure={duoContext ? undefined : handleInitialGraphicsFailure} />
        {duoContext && <div data-testid="coop-run-connection" data-status={coopStatus} className={`pointer-events-none absolute left-1/2 top-[max(10px,calc(env(safe-area-inset-top)+4px))] z-40 -translate-x-1/2 rounded-full border px-3 py-1.5 text-[6px] font-black uppercase tracking-[.16em] backdrop-blur-md ${coopStatus === 'connected' ? 'border-cyan-200/22 bg-cyan-950/55 text-cyan-50/86' : 'border-amber-200/20 bg-black/68 text-amber-100/76'}`}>{connectionLabel(coopStatus, language, remotePlayer)} · SEED {duoContext.runSeed}</div>}
        {roomPreparing && <div className="pointer-events-none absolute left-1/2 top-[31%] z-40 -translate-x-1/2 rounded-full border border-violet-300/25 bg-black/72 px-4 py-2 text-[9px] font-black tracking-[.28em] text-violet-100/80 backdrop-blur-md">RAUM WIRD AUFGEBAUT…</div>}
        {gameState.status === 'levelup' && (duoContext
          ? <LevelUpScreen choices={gameState.upgradeChoices} runSkills={gameState.runSkills} onSelect={handleLevelUpSelect} />
          : soloGiftToken && <LevelUpScreen key={'solo-gift:' + soloGiftToken.epoch + ':' + soloGiftToken.key}
            choices={gameState.upgradeChoices} runSkills={gameState.runSkills}
            canSelect={() => canCommitSoloGift(readSoloGiftGate(), soloGiftToken)}
            onSelect={choice => handleLevelUpSelect(choice, soloGiftToken)} />)}
        {gameState.status === 'paused' && <GamePausePanel gameState={gameState} language={language as Language} paused={t.paused} resume={t.resume} settings={t.settings} classNameText={t.className.archer} onResume={handleResume} onSettings={() => goSettings('game')} onMainMenu={handleMainMenu} onLanguage={setLanguage} onRestartRoom={handleRestartRoom} />}
        {(gameState.status === 'playing' || gameState.status === 'paused') && <>
          <HUD gameState={gameState} onPause={handlePause} portalRouteHint={portalRouteHint} />
          <VirtualJoystick onMove={handleJoystickMove} />
          <ActionButtons gameState={gameState} onDodge={handleDodge} />
        </>}
      </>}
      <TerminalDeathOverlay gameState={gameState} onRetry={handleRetry} onMainMenu={handleMainMenu} />
      {confirmingNewRun && saveData && <NewRunConfirmDialog
        language={language}
        chapter={saveData.chapter ?? 1}
        room={saveData.floor}
        onCancel={() => setConfirmingNewRun(false)}
        onConfirm={() => void continueNewRunFlow()}
      />}
      {startingRun && <LoadingScreen variant="run" language={language} testId="new-run-loading-screen" title={duoContext ? (language === 'de' ? 'DUO-RUN WIRD VERBUNDEN' : 'CONNECTING DUO RUN') : (language === 'de' ? 'DEIN RUN WIRD VORBEREITET' : 'PREPARING YOUR RUN')} subtitle={language === 'de' ? 'Bewegen = ausweichen · stehen = automatisch schießen.' : 'Move to dodge · stop to shoot automatically.'} />}
    </div>
  );
}
