import React, { useEffect, useRef } from 'react';
import type { GameState } from '../game/runEngine';
import { TileType } from '../game/dungeon';
import { skillRank } from '../game/runSkills';
import { CHAPTER_ROOMS } from '../game/chapterRun';
import { RUN_CAMERA, updateRunCamera } from './RunCameraRig';
import { loadKayKitRanger, PLAYER_DEATH_EVENT, type KayKitPlayerRig } from './kaykitPlayer3D';
import { createLatestArmorRefresh } from './kaykitPlayerRigRefresh';
import { buildKayKitDungeonRoom, preloadKayKitDungeonRoom } from './kaykitRoom3D';
import { buildKayKitRoomTheme, preloadKayKitRoomTheme } from './kaykitRoomThemes3D';
import { createKayKitEnemyVisual, updateKayKitEnemyVisual, type KayKitEnemyVisual } from './kaykitEnemy3D';
import { createKayKitLootVisual } from './kaykitLoot3D';
import { loadKayKitManifest } from './kaykitManifest3D';
import { loadMetaProgression } from '../game/metaStoreV4';
import { resolveEquippedPlayerBody } from '../game/equippedPlayerBody';
import { currentSoloRestartRevision, runRoomPaintKey, setRunPortraitPresentationPending } from '../game/runPortraitPresentation';
import { collectRoomWallEvidence, installRoomWallEvidence } from './roomWallEvidence';
import { installChapterActorDrawEvidence } from './chapterActorDrawEvidence';
import { installChapterWarningFrameEvidence } from './chapterWarningFrameEvidence';
import { currentSoloGiftRecoveryHost, createGiftRecoveryPaintTracker, isActiveSoloGiftRecoveryStatus, SOLO_GIFT_RECOVERY_PAINT_EVENT, type SoloGiftRecoveryPaintDetail } from '../game/soloGiftPresentation';

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';
const GLTF_URL = 'https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/loaders/GLTFLoader.js';
const TILE = 40;
const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
const IS_IOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
const IS_MOBILE = typeof navigator !== 'undefined' && (IS_IOS || IS_ANDROID || navigator.maxTouchPoints > 1);
const MAX_PARTICLES = IS_ANDROID ? 24 : IS_IOS ? 30 : IS_MOBILE ? 32 : 96;
const MAX_ARROW_VISUALS = IS_ANDROID ? 6 : IS_IOS ? 9 : IS_MOBILE ? 10 : 24;
const MAX_CIRCLE_VISUALS = IS_ANDROID ? 8 : IS_IOS ? 10 : IS_MOBILE ? 12 : 28;
const MAX_DAMAGE_VISUALS = IS_ANDROID ? 7 : IS_IOS ? 10 : IS_MOBILE ? 12 : 28;
const PERFORMANCE_KEY = 'dungeon-veil-performance';
const LOW_GPU_KEY = 'dungeon-veil-low-gpu';
const ENEMY_VISUAL_ABSENCE_GRACE_MS = 5000;
const TERMINAL_DEATH_POSE_SECONDS = 0.72;
const BONE_ARCHER_SHOT_PREFIX = 'shot-bone-lane-';
const BONE_ARCHER_LAUNCH_CUE_MS = 120;

function isBoneArcherLaunchCueActive(status: GameState['status'], id: string, gameNow: number, impacted: boolean) {
  if (status !== 'playing' || impacted || !id.startsWith(BONE_ARCHER_SHOT_PREFIX)) return false;
  const start = BONE_ARCHER_SHOT_PREFIX.length;
  const separator = id.indexOf('-', start);
  if (separator <= start || separator === id.length - 1) return false;
  const born = Number(id.slice(start, separator));
  const age = gameNow - born;
  return Number.isFinite(age) && age >= 0 && age < BONE_ARCHER_LAUNCH_CUE_MS;
}

function isBoneArcherFlightStreakActive(status: GameState['status'], id: string, progress: number, impacted: boolean) {
  return status === 'playing' && !impacted && id.startsWith(BONE_ARCHER_SHOT_PREFIX)
    && Number.isFinite(progress) && progress >= 0 && progress < 1;
}

export function GameCanvasKayKit3D({ gameState, onInitialGraphicsFailure }: { gameState: GameState; onInitialGraphicsFailure?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const initialGraphicsFailureRef = useRef(onInitialGraphicsFailure);
  initialGraphicsFailureRef.current = onInitialGraphicsFailure;
  const stateRef = useRef(gameState);
  stateRef.current = gameState;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let commitTerminalFrame: ((state: GameState) => boolean) | null = null;
    let resumeRenderLoop: (() => void) | null = null;

    const handlePlayerDeathSignal = (event: Event) => {
      const detail = (event as CustomEvent<{ dead?: boolean; gameState?: GameState }>).detail;
      if (detail?.dead && detail.gameState) {
        stateRef.current = detail.gameState;
        cancelAnimationFrame(raf);
        raf = 0;
        commitTerminalFrame?.(detail.gameState);
      } else if (!detail?.dead && stateRef.current.status === 'gameover') {
        stateRef.current = { ...stateRef.current, status: 'playing' };
        terminalFrameRendered = false;
        delete host.dataset.terminalRenderMode;
        delete host.dataset.terminalRenderFrames;
        resumeRenderLoop?.();
      }
    };
    window.addEventListener(PLAYER_DEATH_EVENT, handlePlayerDeathSignal, true);

    let disposed = false;
    let raf = 0;
    let THREE: any;
    let renderer: any;
    let scene: any;
    let camera: any;
    let cameraGoal: any;
    let clock: any;
    let playerRig: KayKitPlayerRig | null = null;
    let GLTFLoaderCtor: any = null;
    let arrowPrototype: any = null;
    let roomRoot: any = null;
    let roomPaintRoot: any = null;
    let roomPaintKey = '';
    let roomPaintPresentationFrames = 0;
    let portal: any = null;
    let playerLight: any = null;
    let playerPulse: any = null;
    let particlePoints: any = null;
    let particlePositions: Float32Array | null = null;
    let particleColors: Float32Array | null = null;
    let particleBudget = MAX_PARTICLES;
    let lastRoomKey = '';
    let pendingRoomKey = '';
    let preloadRoomKey = '';
    let roomGeneration = 0;
    let giftRecoveryPaintTracker: ReturnType<typeof createGiftRecoveryPaintTracker<HTMLCanvasElement>> | null = null;
    let lastAttack = 0;
    let lastDodge = 0;
    let lastGift = 0;
    let lastGuard = 0;
    let perfWindowStarted = performance.now();
    let perfFrames = 0;
    let lowFpsWindows = 0;
    let terminalFrameRendered = false;
    let resizeObserver: ResizeObserver | null = null;
    let lastRenderWidth = 0;
    let lastRenderHeight = 0;
    let lastFrameWasLandscape = false;
    let portraitPresentationFrames = 0;

    const enemyVisuals = new Map<string, KayKitEnemyVisual>();
    const enemyLocomotionPrimed = new WeakSet<KayKitEnemyVisual>();
    const enemyFallbacks = new Map<string, any>();
    const enemySafetyShells = new Map<string, any>();
    const enemyLoading = new Set<string>();
    const enemyAbsentSince = new Map<string, number>();
    const arrowVisuals = new Map<string, any>();
    const lootVisuals = new Map<string, any>();
    const lootLoading = new Set<string>();
    const circleVisuals = new Map<string, any>();
    const boneLaneVisuals = new Map<string, any>();
    const damageVisuals = new Map<string, any>();
    const particleColorCache = new Map<string, [number, number, number]>();

    const mapX = (state: GameState, value: number) => value / TILE - state.map.width / 2 + 0.5;
    const mapZ = (state: GameState, value: number) => value / TILE - state.map.height / 2 + 0.5;

    // QA-only, read-only snapshot of the current committed room's wall materials.
    const unbindRoomWallEvidence = installRoomWallEvidence(() => {
      const state = stateRef.current;
      const key = runRoomPaintKey(state);
      const lifecycle = document.documentElement.dataset;
      return collectRoomWallEvidence({
        floor: state.floor, key, expected: host.dataset.roomPaintExpectedKey,
        ready: host.dataset.roomPaintReadyKey, activeKey: lastRoomKey,
        pending: Boolean(pendingRoomKey || roomPaintRoot), disposed,
        attached: Boolean(host.isConnected && roomRoot && roomRoot.parent === scene
          && renderer && !renderer.getContext().isContextLost()),
        portrait: lifecycle.dungeonVeilOrientation !== 'blocked'
          && !renderer?.domElement?.dataset?.runFrameOrientation,
        lifecycleReady: lifecycle.dungeonVeilRoomBuildState === 'ready'
          && Number(lifecycle.dungeonVeilRoomBuildFloor) === state.floor,
        playing: state.status === 'playing' && lifecycle.dungeonVeilRunMode === 'solo',
        playerX: Number(camera?.userData?.dungeonPlayerX),
        playerZ: Number(camera?.userData?.dungeonPlayerZ),
        room: roomRoot?.userData?.room,
      });
    });

    const readChapterActorLive = () => {
      const state = stateRef.current;
      const key = runRoomPaintKey(state);
      const lifecycle = document.documentElement.dataset;
      if (disposed || ![10, 11].includes(state.floor) || state.status !== 'playing'
        || lifecycle.dungeonVeilRunMode !== 'solo' || lifecycle.dungeonVeilOrientation === 'blocked'
        || lifecycle.dungeonVeilRoomBuildState !== 'ready'
        || Number(lifecycle.dungeonVeilRoomBuildFloor) !== state.floor
        || pendingRoomKey || roomPaintRoot || lastRoomKey !== key
        || host.dataset.roomPaintExpectedKey !== key || host.dataset.roomPaintReadyKey !== key
        || !host.isConnected || !roomRoot || roomRoot.parent !== scene
        || !renderer || !camera || renderer.getContext().isContextLost()
        || renderer.domElement?.dataset?.runFrameOrientation) return null;
      return { floor: state.floor, key, camera, scene, actors: state.enemies
        .filter(enemy => !enemy.isDead && enemy.state !== 'dead' && enemy.hp > 0)
        .map(enemy => ({ id: enemy.id, spawnTime: enemy.spawnTime, enemyType: enemy.enemyType })) };
    };
    const chapterActorDrawEvidence = installChapterActorDrawEvidence(readChapterActorLive);
    const chapterWarningFrameEvidence = installChapterWarningFrameEvidence(() => {
      const live = readChapterActorLive();
      if (!live) return null;
      const state = stateRef.current;
      return { floor: live.floor, key: live.key, generation: roomGeneration, camera, scene, actors: live.actors,
        run: { floor: state.floor, status: state.status, livingEnemies: live.actors.length,
          livingEnemyIds: live.actors.map(actor => actor.id), playerLastAttackTime: state.player.lastAttackTime,
          playerX: state.player.x, playerY: state.player.y, hp: state.player.hp,
          effects: state.effects.map(effect => effect.id) } };
    });

    const clearRoomPaintState = (key?: string) => {
      if (!key || host.dataset.roomPaintExpectedKey === key) delete host.dataset.roomPaintExpectedKey;
      if (!key || host.dataset.roomPaintReadyKey === key) delete host.dataset.roomPaintReadyKey;
      if (!key || roomPaintKey === key) {
        roomPaintPresentationFrames = 0;
        roomPaintRoot = null;
        roomPaintKey = '';
      }
    };

    const applyRoomEnvironment = (activeRoom: any) => {
      const environment = activeRoom?.userData?.theme?.userData?.environment;
      if (!environment || !scene || !renderer || !THREE) return;
      const background = Number(environment.background);
      const fog = Number(environment.fog);
      if (!scene.background?.isColor) scene.background = new THREE.Color(background);
      else scene.background.setHex(background);
      if (!scene.fog?.color) scene.fog = new THREE.Fog(fog, 24, 58);
      else scene.fog.color.setHex(fog);
      renderer.toneMappingExposure = Math.max(IS_MOBILE ? 1.12 : 1.04, Number(environment.exposure) || 1.12);
    };

    const createEnemyFallback = (enemy: GameState['enemies'][number]) => {
      const root = new THREE.Group();
      root.name = `EnemyVisibilityFallback_${enemy.id}`;
      const colors: Record<string, number> = {
        slime: 0x62c978, goblin: 0xb6a45d, skeleton: 0xd9d4c5, orc: 0x8eb16b,
        spider: 0x9b79c7, vampire: 0x9b4f72, demon: 0xd15b44, golem: 0x8d8174, boss: 0xffb454,
      };
      const color = colors[enemy.enemyType] ?? 0xff6b5d;
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthTest: true, depthWrite: true });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.72, 8), material);
      body.position.y = 0.4;
      root.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), material.clone());
      head.position.y = 0.91;
      root.add(head);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.38, 0.5, 18),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.018;
      root.add(ring);
      // Enemy visibility fallbacks keep the body visible, but the permanent floor
      // rings looked like stale telegraphs and cluttered rooms 13+.
      ring.visible = false;
      root.scale.setScalar(enemy.enemyType === 'boss' ? 1.65 : enemy.isElite ? 1.16 : 1);
      root.userData.visibilityFallback = true;
      root.userData.ring = ring;
      root.userData.body = body;
      root.userData.head = head;
      root.traverse((node: any) => {
        if (node.isMesh) node.frustumCulled = false;
      });
      return root;
    };

    const createEnemySafetyShell = (enemy: GameState['enemies'][number]) => {
      const shell = createEnemyFallback(enemy);
      shell.name = `EnemyVisibilitySafety_${enemy.id}`;
      const scale = enemy.enemyType === 'boss' ? 1.18 : enemy.isElite ? 0.88 : 0.72;
      shell.scale.multiplyScalar(scale);
      for (const part of [shell.userData.body, shell.userData.head]) {
        if (!part?.material) continue;
        part.material.transparent = false;
        part.material.opacity = 1;
        part.material.depthTest = true;
        part.material.depthWrite = true;
        part.renderOrder = -8;
      }
      if (shell.userData.ring?.material) {
        shell.userData.ring.material.opacity = 0.34;
        shell.userData.ring.material.depthTest = false;
        shell.userData.ring.renderOrder = 8;
      }
      shell.userData.visibilitySafety = true;
      return shell;
    };

    const disposeObject = (object: any) => object?.traverse?.((node: any) => {
      node.geometry?.dispose?.();
      if (Array.isArray(node.material)) node.material.forEach((material: any) => material?.dispose?.());
      else node.material?.dispose?.();
    });

    const readRigArmor = (rig: KayKitPlayerRig) => ({
      armorId: String(rig.root.userData.equippedArmor ?? ''),
      usedFallback: Boolean(rig.root.userData.equippedArmorFallback),
    });
    const disposePlayerRig = (rig: KayKitPlayerRig) => {
      // Same prior resource disposal semantics; stale unmounted loads never
      // remove current rig. Ensure remaining cleanup even if one call throws.
      try { if (scene && rig.root.parent === scene) scene.remove(rig.root); }
      finally { try { rig.stop(); } finally { disposeObject(rig.root); } }
    };
    const refreshEquippedPlayerRig = createLatestArmorRefresh<KayKitPlayerRig>({
      available: () => !disposed && Boolean(THREE && GLTFLoaderCtor && scene && playerRig),
      desired: () => resolveEquippedPlayerBody(loadMetaProgression().equipped.armor),
      mounted: () => readRigArmor(playerRig!),
      identify: rig => {
        const identity = readRigArmor(rig);
        const body = rig.root.getObjectByName('KayKitPlayerBody_' + identity.armorId);
        let mesh = false;
        body?.traverse((node: any) => { if ((node.isMesh || node.isSkinnedMesh) && node.geometry && node.material) mesh = true; });
        return mesh ? identity : { armorId: '', usedFallback: true };
      },
      load: () => loadKayKitRanger(THREE, GLTFLoaderCtor),
      discard: disposePlayerRig,
      commit: nextRig => {
        const previousRig = playerRig;
        const previousArrow = arrowPrototype;
        const previousArmor = host.dataset.equippedArmor;
        const previousFallback = host.dataset.equippedArmorFallback;
        try {
          nextRig.root.scale.setScalar(0.96);
          scene.add(nextRig.root);
          if (nextRig.root.parent !== scene) throw new Error('Armor rig was not attached to current scene');
          // No removal of previous rig before successful actual scene insertion
          // and marker publication, all synchronous in the same event turn.
          host.dataset.equippedArmor = String(nextRig.root.userData.equippedArmor);
          host.dataset.equippedArmorFallback = nextRig.root.userData.equippedArmorFallback ? 'true' : 'false';
          playerRig = nextRig;
          arrowPrototype = nextRig.arrowPrototype;
        } catch (error) {
          playerRig = previousRig;
          arrowPrototype = previousArrow;
          try {
            if (previousArmor === undefined) delete host.dataset.equippedArmor;
            else host.dataset.equippedArmor = previousArmor;
            if (previousFallback === undefined) delete host.dataset.equippedArmorFallback;
            else host.dataset.equippedArmorFallback = previousFallback;
          } catch (rollbackError) {
            throw new AggregateError([error, rollbackError], 'Armor scene publication and marker rollback failed');
          }
          // Helper discards uncommitted nextRig, including a partially attached root.
          throw error;
        }
        return previousRig;
      },
      retire: disposePlayerRig,
      report: error => console.error('KayKit equipped armor refresh failed after bounded recovery', error),
    });

    const buildRoom = (state: GameState) => {
      const key = runRoomPaintKey(state);
      if (key === lastRoomKey || key === pendingRoomKey) return;
      pendingRoomKey = key;
      host.dataset.roomPaintExpectedKey = key;
      delete host.dataset.roomPaintReadyKey;
      roomPaintPresentationFrames = 0;
      roomPaintRoot = null;
      roomPaintKey = '';
      const generation = ++roomGeneration;
      window.dispatchEvent(new CustomEvent('dungeon-veil-room-preparing', { detail: { key, floor: state.floor } }));

      const root = new THREE.Group();
      root.name = `KayKitRunRoom_${state.floor}`;
      const room = buildKayKitDungeonRoom(THREE, state.floor, state.map.width, state.map.height);
      const theme = buildKayKitRoomTheme(THREE, state.floor);
      root.add(room);
      root.add(theme);
      root.userData.room = room;
      root.userData.theme = theme;

      Promise.all([room.userData?.ready ?? Promise.resolve(), theme.userData?.ready ?? Promise.resolve()]).then(() => {
        const live = stateRef.current;
        const liveKey = runRoomPaintKey(live);
        if (disposed || generation !== roomGeneration || liveKey !== key) {
          clearRoomPaintState(key);
          room.userData?.dispose?.();
          theme.userData?.dispose?.();
          disposeObject(root);
          return;
        }

        const previous = roomRoot;
        roomRoot = root;
        applyRoomEnvironment(root);
        scene.add(root);
        roomPaintPresentationFrames = 0;
        roomPaintRoot = root;
        roomPaintKey = key;
        lastRoomKey = key;
        pendingRoomKey = '';

        if (previous) {
          scene.remove(previous);
          previous.userData?.room?.userData?.dispose?.();
          previous.userData?.theme?.userData?.dispose?.();
          disposeObject(previous);
        }

      }).catch(error => {
        if (disposed || generation !== roomGeneration || runRoomPaintKey(stateRef.current) !== key) return;
        pendingRoomKey = '';
        clearRoomPaintState(key);
        console.error('KayKit atomic room build failed', error);
        window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: { key, floor: state.floor, failed: true } }));
      });
    };

    const preloadNextRoom = (state: GameState) => {
      if (!state.roomClearReady) return;
      const nextFloor = state.floor >= CHAPTER_ROOMS ? 1 : state.floor + 1;
      const nextChapter = state.floor >= CHAPTER_ROOMS ? state.chapter + 1 : state.chapter;
      const key = `${nextChapter}:${nextFloor}`;
      if (key === preloadRoomKey) return;
      preloadRoomKey = key;
      void Promise.all([preloadKayKitDungeonRoom(nextFloor), preloadKayKitRoomTheme(nextFloor)]).catch(error => {
        preloadRoomKey = '';
        console.error('KayKit next room preload failed', error);
      });
    };

    const setEnemyLayersVisible = (id: string, visible: boolean) => {
      const visual = enemyVisuals.get(id);
      if (visual) visual.root.visible = visible;
      const fallback = enemyFallbacks.get(id);
      if (fallback) fallback.visible = visible;
      const shell = enemySafetyShells.get(id);
      if (shell) shell.visible = visible;
    };

    const disposeEnemyLayers = (id: string) => {
      const visual = enemyVisuals.get(id);
      if (visual) {
        scene.remove(visual.root);
        visual.mixer?.stopAllAction?.();
        disposeObject(visual.root);
        enemyVisuals.delete(id);
      }
      const fallback = enemyFallbacks.get(id);
      if (fallback) {
        scene.remove(fallback);
        disposeObject(fallback);
        enemyFallbacks.delete(id);
      }
      const shell = enemySafetyShells.get(id);
      if (shell) {
        scene.remove(shell);
        disposeObject(shell);
        enemySafetyShells.delete(id);
      }
      enemyAbsentSince.delete(id);
    };

    const syncEnemies = (state: GameState, delta: number, gameNow: number) => {
      const active = new Set(state.enemies.map(enemy => enemy.id));
      const knownIds = new Set([...enemyVisuals.keys(), ...enemyFallbacks.keys(), ...enemySafetyShells.keys()]);
      for (const id of knownIds) {
        if (active.has(id)) {
          enemyAbsentSince.delete(id);
          setEnemyLayersVisible(id, true);
          continue;
        }
        const absentSince = enemyAbsentSince.get(id) ?? gameNow;
        enemyAbsentSince.set(id, absentSince);
        const hiddenVisual = enemyVisuals.get(id);
        if (hiddenVisual) enemyLocomotionPrimed.delete(hiddenVisual);
        setEnemyLayersVisible(id, false);
        if (gameNow - absentSince >= ENEMY_VISUAL_ABSENCE_GRACE_MS) disposeEnemyLayers(id);
      }

      for (const enemy of state.enemies) {
        enemyAbsentSince.delete(enemy.id);
        setEnemyLayersVisible(enemy.id, true);
        const nextX = mapX(state, enemy.x + enemy.width / 2);
        const nextZ = mapZ(state, enemy.y + enemy.height / 2);
        const requiresPermanentSafety = state.floor >= 13 && !enemy.isDead;
        let safetyShell = enemySafetyShells.get(enemy.id);
        if (requiresPermanentSafety) {
          if (!safetyShell) {
            safetyShell = createEnemySafetyShell(enemy);
            enemySafetyShells.set(enemy.id, safetyShell);
            scene.add(safetyShell);
          }
          safetyShell.visible = true;
          safetyShell.position.set(nextX, 0.008, nextZ);
          safetyShell.rotation.y = gameNow * 0.00045 + enemy.id.length;
          if (safetyShell.userData.ring?.material) {
            safetyShell.userData.ring.material.opacity = 0.26 + Math.sin(gameNow * 0.006 + enemy.id.length) * 0.08;
          }
        } else if (safetyShell) {
          scene.remove(safetyShell);
          disposeObject(safetyShell);
          enemySafetyShells.delete(enemy.id);
        }
        let visual = enemyVisuals.get(enemy.id);
        if (!visual) {
          let fallback = enemyFallbacks.get(enemy.id);
          if (!fallback) {
            fallback = createEnemyFallback(enemy);
            enemyFallbacks.set(enemy.id, fallback);
            scene.add(fallback);
          }
          fallback.visible = true;
          fallback.position.set(nextX, 0, nextZ);
          fallback.rotation.y = gameNow * 0.0015 + enemy.id.length;
          if (fallback.userData.ring?.material) {
            fallback.userData.ring.material.opacity = 0.46 + Math.sin(gameNow * 0.008 + enemy.id.length) * 0.16;
          }
        }
        if (!visual && !enemyLoading.has(enemy.id)) {
          enemyLoading.add(enemy.id);
          createKayKitEnemyVisual(THREE, enemy).then(created => {
            enemyLoading.delete(enemy.id);
            if (!created || disposed) {
              if (created) disposeObject(created.root);
              return;
            }
            const stillActive = stateRef.current.enemies.some(current => current.id === enemy.id);
            const absentSince = enemyAbsentSince.get(enemy.id);
            const withinGrace = absentSince !== undefined && performance.now() - absentSince < ENEMY_VISUAL_ABSENCE_GRACE_MS;
            if (!stillActive && !withinGrace) {
              disposeObject(created.root);
              return;
            }
            const fallback = enemyFallbacks.get(enemy.id);
            if (fallback) {
              scene.remove(fallback);
              disposeObject(fallback);
              enemyFallbacks.delete(enemy.id);
            }
            created.root.visible = stillActive;
            enemyVisuals.set(enemy.id, created);
            scene.add(created.root);
          }).catch(error => {
            enemyLoading.delete(enemy.id);
            // Keep the visible fallback in the scene. A failed model may never
            // turn a living, attacking enemy into an invisible target.
            console.error('KayKit enemy failed; keeping visibility fallback', error);
          });
          continue;
        }
        visual = enemyVisuals.get(enemy.id);
        if (!visual) continue;
        visual.root.visible = true;
        const fallback = enemyFallbacks.get(enemy.id);
        if (fallback) {
          scene.remove(fallback);
          disposeObject(fallback);
          enemyFallbacks.delete(enemy.id);
        }
        const moveX = nextX - visual.root.position.x;
        const moveZ = nextZ - visual.root.position.z;
        visual.root.position.set(nextX, 0, nextZ);
        const worldDisplacement = Math.hypot(moveX, moveZ);
        if (!enemy.isDead) {
          const moving = worldDisplacement > 0.0004;
          const attackFacingX = mapX(state, state.player.x + state.player.width / 2) - nextX;
          const attackFacingZ = mapZ(state, state.player.y + state.player.height / 2) - nextZ;
          const aim=enemy.boneArcherAim;
          const keepBowAim=aim && !aim.canceled && aim.startedAt===enemy.lastAttackTime && gameNow<=aim.holdUntil;
          const targetAngle = keepBowAim
            ? Math.atan2(Math.cos(aim.angle),Math.sin(aim.angle))
            : enemy.state === 'attack' || !moving
              ? Math.atan2(attackFacingX, attackFacingZ)
              : Math.atan2(moveX, moveZ);
          const angleDelta = Math.atan2(Math.sin(targetAngle - visual.root.rotation.y), Math.cos(targetAngle - visual.root.rotation.y));
          visual.root.rotation.y += angleDelta * Math.min(1, delta * 12);
        }
        // Initial placement and cached reappearance are not locomotion.
        const hasContinuousPosition = enemyLocomotionPrimed.has(visual);
        if (!hasContinuousPosition) {
          visual.lastWorldMotionAt = undefined;
          enemyLocomotionPrimed.add(visual);
        }
        updateKayKitEnemyVisual(visual, enemy, delta, gameNow, hasContinuousPosition ? worldDisplacement : 0);
      }
    };

    const addElementVisual = (arrow: any, element: string | undefined, color: string) => {
      const isFire = element === 'fire';
      const isIce = element === 'ice';
      const isArcane = element === 'arcane';
      const isPiercing = element === 'piercing';
      if (!isFire && !isIce && !isArcane && !isPiercing) return;

      const fullPositions = isArcane ? [0, -0.18, -0.36] : [0, -0.22, -0.44, -0.68];
      const positions = IS_MOBILE ? fullPositions.slice(0, 1) : fullPositions;
      const scales = isPiercing ? [0.09, 0.06, 0.04, 0.025] : [0.11, 0.085, 0.06, 0.04];
      const glows: any[] = [];
      positions.forEach((y, index) => {
        const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false });
        const glow = new THREE.Mesh(new THREE.SphereGeometry(1, IS_ANDROID ? 5 : 8, IS_ANDROID ? 5 : 8), material);
        const baseScale = scales[index] ?? 0.04;
        glow.position.set(0, y, 0);
        glow.scale.setScalar(baseScale);
        glow.userData.baseScale = baseScale;
        arrow.add(glow);
        glows.push(glow);
      });
      arrow.userData.elementGlows = glows;
      arrow.userData.elementKind = element;

      if (!IS_MOBILE) {
        const lightStrength = isFire ? 4.2 : isIce ? 3.6 : isArcane ? 3.2 : 2.5;
        const light = new THREE.PointLight(color, lightStrength, 3.6, 2);
        light.position.set(0, -0.08, 0);
        arrow.add(light);
        arrow.userData.elementLight = light;
      }
    };

    const syncArrows = (state: GameState, wallNow: number, gameNow: number) => {
      const projectileEffects = state.effects.filter(effect => effect.type === 'beam' && (effect.id.startsWith('shot-') || effect.id.startsWith('pierce-') || effect.id.startsWith('rico-')));
      const mageShots = projectileEffects.filter(effect => effect.id.startsWith('shot-mage-'));
      const normalShots = projectileEffects.filter(effect => !effect.id.startsWith('shot-mage-'));
      const reservedMageSlots = Math.min(3, mageShots.length);
      const shots = [...normalShots.slice(-(MAX_ARROW_VISUALS - reservedMageSlots)), ...mageShots.slice(-reservedMageSlots)];
      const active = new Set(shots.map(effect => effect.id));
      for (const [id, mesh] of arrowVisuals) {
        if (active.has(id)) continue;
        scene.remove(mesh);
        disposeObject(mesh);
        arrowVisuals.delete(id);
      }

      for (const shot of shots) {
        let arrow = arrowVisuals.get(shot.id);
        if (!arrow && arrowPrototype) {
          arrow = arrowPrototype.clone(true);
          arrow.scale.setScalar(shot.element === 'piercing' ? 1.32 : 1.2);
          const lineMaterials: any[] = [];
          arrow.traverse((node: any) => {
            if (node.isLine && node.material) {
              node.material = node.material.clone();
              lineMaterials.push(node.material);
            }
            if (!node.isMesh && !node.isLine) return;
            node.castShadow = false;
            node.frustumCulled = true;
          });
          arrow.userData.lineMaterials = lineMaterials;
          addElementVisual(arrow, shot.element, shot.color);
          scene.add(arrow);
          arrowVisuals.set(shot.id, arrow);
        }
        if (!arrow) continue;

        const progress = Math.max(0, Math.min(1, shot.lifeTime / shot.maxLifeTime));
        const angle = shot.angle ?? 0;
        const travel = shot.maxRadius / TILE;
        arrow.position.set(mapX(state, shot.x) + Math.cos(angle) * travel * progress, 0.88, mapZ(state, shot.y) + Math.sin(angle) * travel * progress);
        arrow.rotation.set(Math.PI / 2, -angle - Math.PI / 2, 0);
        if (shot.id.startsWith(BONE_ARCHER_SHOT_PREFIX)) {
          const impacted = state.damageNumbers.some(number => number.id === `hit-${shot.id}`);
          const cueActive = isBoneArcherLaunchCueActive(state.status, shot.id, gameNow, impacted);
          let cue = arrow.userData.boneArcherLaunchCue;
          if (cueActive) {
            if (!cue) {
              cue = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshBasicMaterial({
                color: 0xffdf9a, depthTest: true, depthWrite: false, toneMapped: false,
              }));
              cue.name = 'DungeonVeilBoneArcherLaunchCue';
              cue.userData.shotId = shot.id;
              cue.renderOrder = 10;
              arrow.add(cue);
              arrow.userData.boneArcherLaunchCue = cue;
            }
            // Offset the visual beside the caster so the flash doesn't overlap damage text.
            // The locked lane and projectile keep the exact original origin and transform.
            const shoulderOffset = 0.54;
            cue.position.set(mapX(state, shot.x) - Math.sin(angle) * shoulderOffset, 2.10,
              mapZ(state, shot.y) + Math.cos(angle) * shoulderOffset);
            arrow.worldToLocal(cue.position);
            cue.quaternion.copy(arrow.quaternion).invert();
            cue.scale.set(0.74, 1.20, 0.74).multiplyScalar(1.16).divideScalar(arrow.scale.x);
          }
          if (cue) cue.visible = cueActive;
          const streakActive = isBoneArcherFlightStreakActive(state.status, shot.id, progress, impacted);
          let streak = arrow.userData.boneArcherFlightStreak;
          if (streakActive) {
            if (!streak) {
              streak = new THREE.Group();
              streak.name = 'DungeonVeilBoneArcherFlightStreak';
              streak.userData.shotId = shot.id;
              const edge = new THREE.Mesh(new THREE.ConeGeometry(0.102, 0.58, 5), new THREE.MeshBasicMaterial({
                color: 0x492114, depthTest: true, depthWrite: false, toneMapped: false,
              }));
              const core = new THREE.Mesh(new THREE.ConeGeometry(0.057, 0.48, 5), new THREE.MeshBasicMaterial({
                color: 0xffdd94, depthTest: true, depthWrite: false, toneMapped: false,
              }));
              edge.renderOrder = 10;
              core.renderOrder = 11;
              core.position.z = -0.036;
              streak.add(edge, core);
              arrow.add(streak);
              arrow.userData.boneArcherFlightStreak = streak;
              arrow.userData.flightParentInverse = new THREE.Quaternion();
            }
            // Visual only: follow the projectile's exact X/Z; raise the readable streak above body overlap.
            streak.position.copy(arrow.position);
            streak.position.y = 2.32;
            arrow.worldToLocal(streak.position);
            streak.rotation.set(Math.PI / 2, Math.PI / 2 - angle, 0, 'YXZ');
            // arrow is a direct scene child, so invert its rotation without allocating per frame.
            streak.quaternion.premultiply(arrow.userData.flightParentInverse.copy(arrow.quaternion).invert());
            streak.scale.setScalar(1 / arrow.scale.x);
          }
          if (streak) streak.visible = streakActive;
        }
        (arrow.userData.lineMaterials as any[] | undefined)?.forEach(material => {
          material.color?.set?.(shot.color);
          material.opacity = Math.max(0.3, 0.96 * (1 - progress * 0.32));
        });
        const pulse = 0.82 + Math.sin(wallNow * 0.025 + progress * 8) * 0.18;
        const glows = arrow.userData.elementGlows as any[] | undefined;
        glows?.forEach((glow, index) => {
          glow.material.opacity = Math.max(0.25, pulse - index * 0.12);
          glow.scale.setScalar((glow.userData.baseScale ?? 0.04) * (0.92 + pulse * 0.12));
        });
        if (arrow.userData.elementLight) arrow.userData.elementLight.intensity = 3.1 + pulse * 1.9;
      }
    };

    const syncCircleEffects = (state: GameState) => {
      const effects = state.effects.filter(effect => effect.type === 'circle').slice(-MAX_CIRCLE_VISUALS);
      const active = new Set(effects.map(effect => effect.id));
      for (const [id, visual] of circleVisuals) {
        if (active.has(id)) continue;
        scene.remove(visual);
        disposeObject(visual);
        circleVisuals.delete(id);
      }

      for (const effect of effects) {
        let visual = circleVisuals.get(effect.id);
        if (!visual) {
          visual = new THREE.Group();
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.72, 1, IS_ANDROID ? 20 : 32),
            new THREE.MeshBasicMaterial({ color: effect.color, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }),
          );
          ring.rotation.x = -Math.PI / 2;
          ring.renderOrder = 12;
          visual.add(ring);
          if (!IS_MOBILE && (effect.element === 'fire' || effect.element === 'arcane')) {
            const light = new THREE.PointLight(effect.color, effect.element === 'fire' ? 5 : 3.6, 5, 2);
            light.position.y = 0.5;
            visual.add(light);
            visual.userData.light = light;
          }
          visual.userData.ring = ring;
          scene.add(visual);
          circleVisuals.set(effect.id, visual);
        }
        const progress = Math.max(0, Math.min(1, effect.lifeTime / effect.maxLifeTime));
        const showFullHitRadius = effect.id.startsWith('telegraph-room10-range-');
        const scale = Math.max(0.05, effect.maxRadius / TILE * (showFullHitRadius ? 1 : progress));
        visual.position.set(mapX(state, effect.x), 0.095, mapZ(state, effect.y));
        visual.scale.setScalar(scale);
        visual.userData.ring.material.opacity = showFullHitRadius ? 0.76 : Math.max(0, 0.9 * (1 - progress));
        if (visual.userData.light) visual.userData.light.intensity = (effect.element === 'fire' ? 5 : 3.6) * (1 - progress);
      }
    };

    const syncBoneArcherLanes = (state: GameState) => {
      const lanes = state.effects.filter(effect =>
        effect.type === 'beam' && effect.id.startsWith('telegraph-bone-lane-') && effect.maxRadius > 1 && (effect.width ?? 0) > 0);
      if (lanes.length === 0 && boneLaneVisuals.size === 0) return;

      const active = new Set(lanes.map(lane => lane.id));
      for (const [id, visual] of boneLaneVisuals) {
        if (active.has(id)) continue;
        scene.remove(visual, visual.userData.attackCue);
        disposeObject(visual.userData.attackCue);
        disposeObject(visual);
        boneLaneVisuals.delete(id);
      }

      for (const lane of lanes) {
        const existing = boneLaneVisuals.get(lane.id);
        if (existing) continue;
        const radius = lane.maxRadius / TILE;
        const half = Math.min(radius, (lane.width ?? 0) / (TILE * 2));
        const turn = Math.asin(half / radius);
        // Trace the radial cap used by combat; a square-ended warning overstates the hit area.
        const points = [new THREE.Vector2(0, half)];
        for (let i = 0; i <= 16; i++) {
          const arc = turn * (i / 8 - 1);
          points.push(new THREE.Vector2(radius * Math.cos(arc), -radius * Math.sin(arc)));
        }
        points.push(new THREE.Vector2(0, -half));
        const shape = new THREE.Shape(points);
        shape.closePath();
        // Keep the cue on the ground and let characters and solid props occlude it.
        const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({
          color: 0xdf752f, transparent: true, opacity: 0.48, depthTest: true, depthWrite: false,
          side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        }));
        const edgeGeometry = new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(p.x, p.y, 0.003)));
        const edge = new THREE.LineLoop(edgeGeometry, new THREE.LineBasicMaterial({
          color: 0xffce78, transparent: true, opacity: 0.95, depthTest: true, depthWrite: false,
        }));
        fill.rotation.x = edge.rotation.x = -Math.PI / 2;
        fill.renderOrder = 12;
        edge.renderOrder = 13;
        const visual = new THREE.Group();
        visual.rotation.y = -(lane.angle ?? 0);
        visual.position.set(mapX(state, lane.x), 0.055, mapZ(state, lane.y));
        visual.add(fill, edge);
        // Secondary attacker cue, not another hit region. It stays above nearby bodies
        // while actual scene depth still hides it behind solid scenery.
        const cueShape = new THREE.Shape();
        cueShape.moveTo(-0.25, 0.13);
        cueShape.lineTo(0, -0.14);
        cueShape.lineTo(0.25, 0.13);
        cueShape.lineTo(0.13, 0.13);
        cueShape.lineTo(0, -0.015);
        cueShape.lineTo(-0.13, 0.13);
        cueShape.closePath();
        const attackCue = new THREE.Group();
        for (const [scale, color, forward] of [[1.24, 0x251625, 0], [1, 0xffdc83, 0.012]]) {
          const cue = new THREE.Mesh(new THREE.ShapeGeometry(cueShape), new THREE.MeshBasicMaterial({
            color, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
          }));
          cue.scale.setScalar(scale);
          cue.position.z = forward;
          cue.renderOrder = 14;
          attackCue.add(cue);
        }
        attackCue.position.set(mapX(state, lane.x), 2.08, mapZ(state, lane.y));
        attackCue.quaternion.copy(camera.quaternion);
        visual.userData.attackCue = attackCue;
        // Put it in world space so the camera-facing rotation never inherits the lane yaw.
        scene.add(visual, attackCue);
        boneLaneVisuals.set(lane.id, visual);
      }
    };

    const ensureParticleLayer = () => {
      if (particlePoints) return;
      particlePositions = new Float32Array(MAX_PARTICLES * 3);
      particleColors = new Float32Array(MAX_PARTICLES * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(particleColors, 3));
      geometry.setDrawRange(0, 0);
      const material = new THREE.PointsMaterial({ size: IS_MOBILE ? 0.075 : 0.09, vertexColors: true, transparent: true, opacity: 0.88, depthWrite: false, sizeAttenuation: true });
      particlePoints = new THREE.Points(geometry, material);
      particlePoints.frustumCulled = false;
      scene.add(particlePoints);
    };

    const particleColor = (value: string): [number, number, number] => {
      const cached = particleColorCache.get(value);
      if (cached) return cached;
      const color = new THREE.Color(value);
      const rgb: [number, number, number] = [color.r, color.g, color.b];
      particleColorCache.set(value, rgb);
      return rgb;
    };

    const syncParticles = (state: GameState) => {
      ensureParticleLayer();
      if (!particlePoints || !particlePositions || !particleColors) return;
      const particles = state.particles.slice(-particleBudget);
      for (let index = 0; index < particles.length; index++) {
        const particle = particles[index];
        const progress = Math.max(0, Math.min(1, particle.lifeTime / particle.maxLifeTime));
        const offset = index * 3;
        particlePositions[offset] = mapX(state, particle.x);
        particlePositions[offset + 1] = 0.2 + Math.sin(progress * Math.PI) * 0.48 + Math.min(0.12, particle.size * 0.015);
        particlePositions[offset + 2] = mapZ(state, particle.y);
        const [r, g, b] = particleColor(particle.color);
        const fade = 1 - progress * 0.7;
        particleColors[offset] = r * fade;
        particleColors[offset + 1] = g * fade;
        particleColors[offset + 2] = b * fade;
      }
      particlePoints.geometry.setDrawRange(0, particles.length);
      particlePoints.geometry.attributes.position.needsUpdate = true;
      particlePoints.geometry.attributes.color.needsUpdate = true;
    };

    const createDamageSprite = (damage: GameState['damageNumbers'][number]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const scale = Math.max(0.7, damage.scale ?? 1);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = `900 ${Math.round(42 * Math.min(1.35, scale))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 9;
      ctx.strokeStyle = 'rgba(0,0,0,.82)';
      ctx.strokeText(damage.value, 128, 48);
      ctx.fillStyle = damage.color;
      ctx.fillText(damage.value, 128, 48);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
      const sprite = new THREE.Sprite(material);
      sprite.scale.set(1.25 * scale, 0.47 * scale, 1);
      sprite.userData.texture = texture;
      sprite.userData.baseX = mapX(stateRef.current, damage.x);
      sprite.userData.baseZ = mapZ(stateRef.current, damage.y);
      return sprite;
    };

    const syncDamageNumbers = (state: GameState) => {
      const numbers = state.damageNumbers.filter(number => !number.id.startsWith('clear-')).slice(-MAX_DAMAGE_VISUALS);
      const active = new Set(numbers.map(number => number.id));
      for (const [id, sprite] of damageVisuals) {
        if (active.has(id)) continue;
        scene.remove(sprite);
        sprite.userData.texture?.dispose?.();
        sprite.material?.dispose?.();
        damageVisuals.delete(id);
      }

      for (const damage of numbers) {
        let sprite = damageVisuals.get(damage.id);
        if (!sprite) {
          sprite = createDamageSprite(damage);
          if (!sprite) continue;
          scene.add(sprite);
          damageVisuals.set(damage.id, sprite);
        }
        const progress = Math.max(0, Math.min(1, damage.lifeTime / damage.maxLifeTime));
        sprite.position.set(sprite.userData.baseX, 1.25 + progress * 0.7, sprite.userData.baseZ);
        sprite.material.opacity = Math.max(0, 1 - progress);
      }
    };

    const syncLoot = (state: GameState, wallNow: number) => {
      const active = new Set(state.items.map(item => item.id));
      for (const [id, visual] of lootVisuals) {
        if (active.has(id)) continue;
        scene.remove(visual);
        disposeObject(visual);
        lootVisuals.delete(id);
      }
      for (const item of state.items) {
        let visual = lootVisuals.get(item.id);
        if (!visual && !lootLoading.has(item.id)) {
          lootLoading.add(item.id);
          createKayKitLootVisual(item).then(created => {
            lootLoading.delete(item.id);
            if (!created || disposed || !stateRef.current.items.some(current => current.id === item.id)) return;
            lootVisuals.set(item.id, created);
            scene.add(created);
          }).catch(error => {
            lootLoading.delete(item.id);
            console.error('KayKit loot failed', error);
          });
          continue;
        }
        visual = lootVisuals.get(item.id);
        if (!visual) continue;
        const bob = Math.sin((wallNow - item.spawnTime) * 0.0045);
        visual.position.set(mapX(state, item.x + item.width / 2), 0.31 + bob * 0.1, mapZ(state, item.y + item.height / 2));
        visual.rotation.y += 0.018;
        if (visual.userData.halo) {
          visual.userData.halo.material.opacity = 0.4 + bob * 0.1;
          visual.userData.halo.scale.setScalar(0.94 + bob * 0.08);
        }
        if (visual.userData.innerHalo) visual.userData.innerHalo.material.opacity = 0.13 + bob * 0.05;
        if (visual.userData.glow) visual.userData.glow.intensity = (IS_MOBILE ? 2 : 2.7) + bob * 0.45;
      }
    };

    const syncPortal = (state: GameState, gameNow: number, wallNow: number) => {
      const clear = state.roomClearReady && state.status === 'playing';
      if (!clear) {
        host.removeAttribute('data-portal-contract');
        if (portal) {
          scene.remove(portal);
          disposeObject(portal);
          portal = null;
        }
        return;
      }

      if (!portal) {
        const presentationContract = 'dungeon-veil-violet-arch-v2';
        portal = new THREE.Group();
        portal.name = 'DungeonVeilVioletArch';
        portal.userData.presentationContract = presentationContract;
        host.setAttribute('data-portal-contract', presentationContract);

        const stone = new THREE.MeshStandardMaterial({
          color: 0x24202f,
          metalness: 0.34,
          roughness: 0.72,
          emissive: 0x35156f,
          emissiveIntensity: IS_MOBILE ? 0.1 : 0.16,
        });
        const stoneEdge = stone.clone();
        stoneEdge.color.setHex(0x4d445d);
        stoneEdge.emissive.setHex(0x5b21b6);
        stoneEdge.emissiveIntensity = IS_MOBILE ? 0.13 : 0.22;

        const stoneArch = new THREE.Group();
        stoneArch.name = 'stoneArch';
        for (const side of [-1, 1]) {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.42, 0.22), stone.clone());
          pillar.position.set(side * 0.79, 0.76, 0);
          pillar.rotation.z = side * -0.035;
          stoneArch.add(pillar);
          const foot = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.34), stoneEdge.clone());
          foot.position.set(side * 0.79, 0.08, 0);
          stoneArch.add(foot);
        }
        const crown = new THREE.Mesh(
          new THREE.TorusGeometry(0.79, 0.125, IS_ANDROID ? 7 : 9, IS_ANDROID ? 24 : 40, Math.PI),
          stoneEdge.clone(),
        );
        crown.position.y = 1.45;
        stoneArch.add(crown);
        portal.add(stoneArch);

        const groundSigil = new THREE.Mesh(
          new THREE.RingGeometry(0.62, 1.08, IS_ANDROID ? 28 : 48),
          new THREE.MeshBasicMaterial({ color: 0x8b5cf6, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
        );
        groundSigil.rotation.x = -Math.PI / 2;
        groundSigil.position.y = 0.035;
        portal.add(groundSigil);

        const voidDisc = new THREE.Mesh(
          new THREE.CircleGeometry(0.67, IS_ANDROID ? 28 : 48),
          new THREE.MeshBasicMaterial({ color: 0x090316, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false }),
        );
        voidDisc.position.set(0, 1.02, -0.045);
        voidDisc.scale.y = 1.22;
        portal.add(voidDisc);

        const vortexLayers: any[] = [];
        const vortexColors = [0x2e1065, 0x6d28d9, 0xc4b5fd];
        for (let index = 0; index < 3; index++) {
          const layer = new THREE.Mesh(
            new THREE.CircleGeometry(0.61 - index * 0.07, IS_ANDROID ? 24 : 40),
            new THREE.MeshBasicMaterial({ color: vortexColors[index], transparent: true, opacity: 0.18 + index * 0.08, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
          );
          layer.position.set(0, 1.02, -0.025 + index * 0.012);
          layer.scale.y = 1.22;
          layer.rotation.z = index * 0.7;
          portal.add(layer);
          vortexLayers.push(layer);
        }

        const energyRibbons: any[] = [];
        const ribbonCount = IS_MOBILE ? 2 : 4;
        for (let index = 0; index < ribbonCount; index++) {
          const ribbon = new THREE.Mesh(
            new THREE.TorusGeometry(0.53 + index * 0.075, 0.018 + index * 0.004, 5, IS_ANDROID ? 28 : 44),
            new THREE.MeshBasicMaterial({ color: index % 2 ? 0xddd6fe : 0x8b5cf6, transparent: true, opacity: 0.48, depthWrite: false, blending: THREE.AdditiveBlending }),
          );
          ribbon.position.set(0, 1.02, 0.015 + index * 0.008);
          ribbon.scale.y = 1.22;
          ribbon.rotation.z = index * 0.92;
          portal.add(ribbon);
          energyRibbons.push(ribbon);
        }

        const runeDiamonds: any[] = [];
        const runePositions = [[0, 2.25], [-0.95, 1.02], [0.95, 1.02], [0, -0.02]];
        for (let index = 0; index < runePositions.length; index++) {
          const rune = new THREE.Mesh(
            new THREE.BoxGeometry(0.16, 0.16, 0.07),
            new THREE.MeshBasicMaterial({ color: index === 0 ? 0xede9fe : 0xa78bfa, transparent: true, opacity: 0.82, depthWrite: false, blending: THREE.AdditiveBlending }),
          );
          rune.position.set(runePositions[index][0], runePositions[index][1], 0.08);
          rune.rotation.z = Math.PI / 4;
          portal.add(rune);
          runeDiamonds.push(rune);
        }

        const moteCount = IS_ANDROID ? 5 : IS_MOBILE ? 8 : 13;
        const motes: any[] = [];
        for (let index = 0; index < moteCount; index++) {
          const mote = new THREE.Mesh(
            new THREE.SphereGeometry(0.035 + (index % 3) * 0.012, 5, 5),
            new THREE.MeshBasicMaterial({ color: index % 2 ? 0xede9fe : 0x8b5cf6, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }),
          );
          mote.userData.phase = index / moteCount * Math.PI * 2;
          portal.add(mote);
          motes.push(mote);
        }

        const core: any = IS_MOBILE ? new THREE.Object3D() : new THREE.PointLight(0x9d76ff, 8.4, 8.5, 2);
        core.intensity = IS_MOBILE ? 0 : core.intensity;
        core.position.y = 1.02;
        portal.add(core);

        portal.userData.stoneArch = stoneArch;
        portal.userData.groundSigil = groundSigil;
        portal.userData.voidDisc = voidDisc;
        portal.userData.vortexLayers = vortexLayers;
        portal.userData.energyRibbons = energyRibbons;
        portal.userData.runeDiamonds = runeDiamonds;
        portal.userData.motes = motes;
        portal.userData.core = core;
        scene.add(portal);
      }

      let exitX = Math.floor(state.map.width / 2);
      let exitY = 2;
      for (let y = 0; y < state.map.height; y++) {
        const x = state.map.tiles[y].findIndex(tile => tile === TileType.STAIRS_DOWN);
        if (x >= 0) { exitX = x; exitY = y; break; }
      }

      portal.position.set(exitX + 0.5 - state.map.width / 2, 0.02, exitY + 0.5 - state.map.height / 2);
      const activateProgress = Math.min(1, Math.max(0, (gameNow - state.roomClearAt) / 700));
      const pulse = 0.5 + Math.sin(wallNow * 0.0048) * 0.5;
      portal.scale.setScalar(0.1 + activateProgress * 0.9);
      portal.userData.stoneArch.position.y = Math.sin(wallNow * 0.0028) * 0.025;
      portal.userData.groundSigil.rotation.z = wallNow * 0.00072;
      portal.userData.groundSigil.material.opacity = (0.42 + pulse * 0.28) * activateProgress;
      portal.userData.voidDisc.material.opacity = (0.82 + pulse * 0.1) * activateProgress;
      (portal.userData.vortexLayers as any[]).forEach((layer, index) => {
        const direction = index % 2 === 0 ? 1 : -1;
        layer.rotation.z = direction * wallNow * (0.00042 + index * 0.00019);
        layer.scale.x = 0.92 + pulse * (0.06 + index * 0.015);
        layer.scale.y = 1.18 + Math.sin(wallNow * 0.0032 + index) * 0.08;
        layer.material.opacity = (0.14 + index * 0.07 + pulse * 0.08) * activateProgress;
      });
      (portal.userData.energyRibbons as any[]).forEach((ribbon, index) => {
        const direction = index % 2 === 0 ? 1 : -1;
        ribbon.rotation.z = index * 0.92 + direction * wallNow * (0.0008 + index * 0.00016);
        ribbon.scale.x = 0.94 + Math.sin(wallNow * 0.004 + index * 1.7) * 0.08;
        ribbon.scale.y = 1.2 + Math.cos(wallNow * 0.0036 + index) * 0.09;
        ribbon.material.opacity = (0.3 + pulse * 0.3 - index * 0.035) * activateProgress;
      });
      (portal.userData.runeDiamonds as any[]).forEach((rune, index) => {
        const runePulse = 0.86 + Math.sin(wallNow * 0.006 + index * 1.45) * 0.18;
        rune.scale.setScalar(runePulse);
        rune.material.opacity = (0.5 + runePulse * 0.3) * activateProgress;
      });
      if (!IS_MOBILE) portal.userData.core.intensity = (7.8 + pulse * 3.1) * activateProgress;
      (portal.userData.motes as any[]).forEach((mote, index) => {
        const phase = mote.userData.phase + wallNow * (0.001 + index * 0.000022);
        const radius = 0.58 + (index % 4) * 0.12;
        mote.position.x = Math.sin(phase) * radius;
        mote.position.y = 0.1 + ((wallNow * 0.00038 + index / Math.max(1, portal.userData.motes.length - 1)) % 1) * 2.15;
        mote.position.z = 0.08 + Math.cos(phase) * 0.12;
        mote.material.opacity = (0.35 + Math.sin(phase * 2) * 0.28) * activateProgress;
      });
    };

    const ensurePlayerPulse = () => {
      if (playerPulse) return;
      playerPulse = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.045, 8, 32), new THREE.MeshBasicMaterial({ color: 0x79e6a4, transparent: true, opacity: 0, depthWrite: false }));
      ring.rotation.x = Math.PI / 2;
      playerPulse.add(ring);
      playerPulse.userData.ring = ring;
      scene.add(playerPulse);
    };

    const syncPlayerFeedback = (state: GameState, wallNow: number, gameNow: number) => {
      ensurePlayerPulse();
      const px = mapX(state, state.player.x + 16);
      const pz = mapZ(state, state.player.y + 16);
      playerPulse.position.set(px, 0.06, pz);
      const giftTime = state.player.lastGiftTime ?? 0;
      const guardTime = state.player.lastGuardTime ?? 0;
      if (giftTime > lastGift) lastGift = giftTime;
      if (guardTime > lastGuard) lastGuard = guardTime;
      const giftAge = wallNow - lastGift;
      const guardAge = gameNow - lastGuard;
      const activeGift = giftAge >= 0 && giftAge < 650;
      const activeGuard = guardAge >= 0 && guardAge < 260;
      const ring = playerPulse.userData.ring;
      if (activeGift) {
        const progress = giftAge / 650;
        const key = state.player.lastGiftKey;
        const color = key === 'maxHp' ? 0x71ef9f : key === 'defense' ? 0x72d6a5 : key === 'speed' ? 0xa7efff : 0xd8b6ff;
        ring.material.color.setHex(color);
        ring.material.opacity = 0.75 * (1 - progress);
        ring.scale.setScalar(0.45 + progress * 2.3);
      } else if (activeGuard) {
        const progress = guardAge / 260;
        ring.material.color.setHex(0x72d6a5);
        ring.material.opacity = 0.8 * (1 - progress);
        ring.scale.setScalar(0.75 + progress * 0.5);
      } else ring.material.opacity = 0;
    };

    const updatePerformanceDiagnostics = (now: number) => {
      perfFrames += 1;
      const elapsed = now - perfWindowStarted;
      if (elapsed < 2000 || !renderer) return;
      const fps = Math.round(perfFrames * 1000 / elapsed);
      const snapshot = {
        platform: IS_ANDROID ? 'android-balanced' : IS_IOS ? 'ios-balanced' : IS_MOBILE ? 'mobile-balanced' : 'desktop',
        fps,
        frameMs: Number((elapsed / Math.max(1, perfFrames)).toFixed(2)),
        calls: renderer.info?.render?.calls ?? 0,
        triangles: renderer.info?.render?.triangles ?? 0,
        geometries: renderer.info?.memory?.geometries ?? 0,
        textures: renderer.info?.memory?.textures ?? 0,
        particleBudget,
        floor: stateRef.current.floor,
        at: Date.now(),
      };
      try { localStorage.setItem(PERFORMANCE_KEY, JSON.stringify(snapshot)); } catch {}
      if (IS_MOBILE) {
         lowFpsWindows = fps < 44 ? lowFpsWindows + 1 : Math.max(0, lowFpsWindows - 1);
         if (lowFpsWindows >= 2 && particleBudget > 16) {
            particleBudget = 16;
           try { sessionStorage.setItem(LOW_GPU_KEY, '1'); } catch {}
         }
       }
      perfFrames = 0;
      perfWindowStarted = now;
    };

    const resize = () => {
      if (!renderer || !camera) return;
      const rect = host.getBoundingClientRect();
      const viewport = window.visualViewport;
      const width = Math.max(1, Math.round(rect.width || viewport?.width || window.innerWidth));
      const height = Math.max(1, Math.round(rect.height || viewport?.height || window.innerHeight));
      if (width === lastRenderWidth && height === lastRenderHeight) return;
      lastRenderWidth = width;
      lastRenderHeight = height;
      renderer.setSize(width, height, false);
      const canvas = renderer.domElement as HTMLCanvasElement;
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    };

    commitTerminalFrame = (state: GameState) => {
      if (disposed || terminalFrameRendered || !renderer || !scene || !camera || !playerRig) return false;
      const playerX = mapX(state, state.player.x);
      const playerZ = mapZ(state, state.player.y);
      playerRig.root.position.set(playerX, 0, playerZ);
      playerRig.update(TERMINAL_DEATH_POSE_SECONDS);
      for (const arrow of arrowVisuals.values()) {
        const cue = arrow.userData.boneArcherLaunchCue;
        if (cue) cue.visible = false;
        const streak = arrow.userData.boneArcherFlightStreak;
        if (streak) streak.visible = false;
      }
      renderer.render(scene, camera);
      terminalFrameRendered = true;
      setRunPortraitPresentationPending(renderer.domElement as HTMLCanvasElement, false);
      host.dataset.terminalRenderMode = 'frozen-final-pose';
      host.dataset.terminalRenderFrames = '1';
      return true;
    };

    const renderLoop = () => {
      raf = 0;
      if (disposed || !renderer || !scene || !camera || !clock) return;
      const state = stateRef.current;
      const gameover = state.status === 'gameover';
      const wallNow = Date.now();
      const gameNow = performance.now();
      if (gameover) {
        commitTerminalFrame?.(state);
        return;
      }
      if (!gameover && terminalFrameRendered) {
        terminalFrameRendered = false;
        delete host.dataset.terminalRenderMode;
        delete host.dataset.terminalRenderFrames;
      }
      const delta = Math.min(clock.getDelta(), 0.05);
      const playerX = mapX(state, state.player.x);
      const playerZ = mapZ(state, state.player.y);

      if (!gameover) {
        buildRoom(state);
        applyRoomEnvironment(roomRoot);
        preloadNextRoom(state);
      }

      if (playerRig) {
        playerRig.root.position.set(playerX, 0, playerZ);
        if (!gameover) {
          if (Math.hypot(state.player.facing.x, state.player.facing.y) > 0.1) playerRig.root.rotation.y = Math.atan2(state.player.facing.x, state.player.facing.y);
          playerRig.setMoving(state.player.state === 'moving');
          const moveRank = skillRank(state.runSkills, 'speed');
          const attackRank = skillRank(state.runSkills, 'attackSpeed');
          playerRig.setMotionSpeed([1, 1.12, 1.24, 1.34][moveRank], [1, 1.16, 1.3, 1.42][attackRank]);
          if (state.player.lastAttackTime > lastAttack) { lastAttack = state.player.lastAttackTime; playerRig.triggerAttack(); }
          if (state.player.lastDodgeTime > lastDodge) { lastDodge = state.player.lastDodgeTime; playerRig.triggerDash(); }
        }
        // Commit one deterministic final death pose, then retain that already-drawn canvas
        // throughout the overlay beat. Repeated software-WebGL draws can monopolize loaded
        // tablet main threads and make the fixed 1100 ms overlay deadline visibly late.
        playerRig.update(gameover ? TERMINAL_DEATH_POSE_SECONDS : delta);
      }

      if (!gameover) {
        if (playerLight) playerLight.position.set(playerX, 4.2, playerZ + 1.2);
        syncEnemies(state, delta, gameNow);
        syncArrows(state, wallNow, gameNow);
        syncCircleEffects(state);
        syncBoneArcherLanes(state);
        syncParticles(state);
        syncDamageNumbers(state);
        syncLoot(state, wallNow);
        syncPortal(state, gameNow, wallNow);
        syncPlayerFeedback(state, wallNow, gameNow);
      }

      if (!gameover) {
        camera.userData.dungeonPlayerX = playerX + RUN_CAMERA.playerCenterOffset;
        camera.userData.dungeonPlayerZ = playerZ + RUN_CAMERA.playerCenterOffset;
        updateRunCamera(camera, cameraGoal, playerX, playerZ, state.roomClearReady);
      }
      for (const lane of boneLaneVisuals.values()) lane.userData.attackCue.quaternion.copy(camera.quaternion);
      chapterActorDrawEvidence?.prepare(enemyVisuals);
      chapterWarningFrameEvidence?.prepare(circleVisuals, boneLaneVisuals);
      renderer.render(scene, camera);
      chapterActorDrawEvidence?.finish(!renderer.getContext().isContextLost());
      chapterWarningFrameEvidence?.finish(renderer.domElement, !renderer.getContext().isContextLost(),
        () => chapterActorDrawEvidence?.sample() ?? null);
      // A lost context may return from render without painting anything. Keep
      // both the orientation hold and room-ready provenance intact in that case.
      if (renderer.getContext().isContextLost()) {
        giftRecoveryPaintTracker?.reset();
        roomPaintPresentationFrames = 0;
        raf = requestAnimationFrame(renderLoop);
        return;
      }
      if (IS_MOBILE) {
        const landscapeFrame = lastRenderWidth > lastRenderHeight;
        if (landscapeFrame !== lastFrameWasLandscape) {
          lastFrameWasLandscape = landscapeFrame;
          const canvas = renderer.domElement as HTMLCanvasElement;
          if (landscapeFrame) {
            portraitPresentationFrames = 0;
            canvas.dataset.runFrameOrientation = 'landscape';
            setRunPortraitPresentationPending(canvas, true);
          } else if (IS_IOS) {
            // Let WebKit compose the resized canvas while the non-occluding veil marker stays.
            portraitPresentationFrames = 2;
            canvas.dataset.runFrameOrientation = 'portrait-presenting';
          } else {
            delete canvas.dataset.runFrameOrientation;
            setRunPortraitPresentationPending(canvas, false);
          }
        } else if (!landscapeFrame && portraitPresentationFrames > 0) {
          portraitPresentationFrames -= 1;
          if (portraitPresentationFrames === 0) {
            const canvas = renderer.domElement as HTMLCanvasElement;
            delete canvas.dataset.runFrameOrientation;
            setRunPortraitPresentationPending(canvas, false);
          }
        }
      }
      const restartActorsPaintable = !currentSoloRestartRevision(state) || state.enemies.every(enemy =>
        enemy.isDead || Boolean(enemyVisuals.get(enemy.id)?.root.visible || enemyFallbacks.get(enemy.id)?.visible),
      );
      if (restartActorsPaintable && roomPaintRoot === roomRoot && roomPaintKey && host.dataset.roomPaintExpectedKey === roomPaintKey) {
        roomPaintPresentationFrames += 1;
        if (roomPaintPresentationFrames >= 2) {
          const paintedKey = roomPaintKey;
          host.dataset.roomPaintReadyKey = roomPaintKey;
          roomPaintPresentationFrames = 0;
          roomPaintRoot = null;
          roomPaintKey = '';
          // Do not resume the engine based on scene attachment alone. A blocked
          // orientation can still defer this ready event after the room is painted.
          const live = stateRef.current;
          const liveKey = runRoomPaintKey(live);
          if (!gameover && lastRoomKey === paintedKey && liveKey === paintedKey) {
            window.dispatchEvent(new CustomEvent('dungeon-veil-room-ready', { detail: { key: paintedKey, floor: live.floor } }));
          }
        }
      } else {
        roomPaintPresentationFrames = 0;
      }
      // A generic ordinary watchdog ready is not itself paint proof. When
      // it occurred during a pending Solo gift, count only the renderer's
      // actual consecutive complete, connected, matching current-room frames.
      if (giftRecoveryPaintTracker && currentSoloGiftRecoveryHost(document) !== host) giftRecoveryPaintTracker = null;
      if (giftRecoveryPaintTracker) {
        const live = stateRef.current;
        const key = runRoomPaintKey(live);
        const canvas = renderer.domElement as HTMLCanvasElement;
        const lifecycle = document.documentElement.dataset;
        if (giftRecoveryPaintTracker.observe({
          key, floor: live.floor, canvas, generation: roomGeneration,
          attached: host.isConnected && canvas.isConnected && host.querySelector('canvas') === canvas && Boolean(roomRoot && roomRoot.parent === scene),
          paintReady: lastRoomKey === key && host.dataset.roomPaintExpectedKey === key
            && host.dataset.roomPaintReadyKey === key && lifecycle.dungeonVeilRoomBuildState === 'ready'
            && lifecycle.dungeonVeilRendererState === 'ready',
          portrait: lifecycle.dungeonVeilOrientation !== 'blocked' && canvas.dataset.runFrameOrientation === undefined,
          contextLive: !renderer.getContext().isContextLost(),
          pendingRoom: Boolean(pendingRoomKey || roomPaintRoot),
          activeSoloRoom: isActiveSoloGiftRecoveryStatus(live.status),
        })) {
          giftRecoveryPaintTracker = null;
          window.dispatchEvent(new CustomEvent<SoloGiftRecoveryPaintDetail>(SOLO_GIFT_RECOVERY_PAINT_EVENT, {
            detail: { key, floor: live.floor, canvas },
          }));
        }
      }
      updatePerformanceDiagnostics(gameNow);
      raf = requestAnimationFrame(renderLoop);
    };

    resumeRenderLoop = () => {
      if (!disposed && raf === 0 && renderer && scene && camera && clock) raf = requestAnimationFrame(renderLoop);
    };

    const boot = async () => {
      await loadKayKitManifest();
      const initialState = stateRef.current;
      await Promise.all([
        preloadKayKitDungeonRoom(initialState.floor),
        preloadKayKitRoomTheme(initialState.floor),
      ]);
      if (disposed) return;
      THREE = await import(/* @vite-ignore */ THREE_URL);
      const { GLTFLoader } = await import(/* @vite-ignore */ GLTF_URL) as any;
      GLTFLoaderCtor = GLTFLoader;
      if (disposed) return;

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x171512);
      scene.fog = new THREE.Fog(0x171512, 30, 58);
      try {
        renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
      } catch (error) {
        // Only initial renderer allocation belongs to this UI. Asset errors and
        // replacement renderer failures keep their existing handling.
        initialGraphicsFailureRef.current?.();
        throw error;
      }
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, IS_ANDROID ? 0.8 : IS_IOS ? 0.9 : IS_MOBILE ? 0.88 : 1.2));
      renderer.shadowMap.enabled = !IS_MOBILE;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = IS_ANDROID ? 1.16 : 1.12;
      const canvas = renderer.domElement as HTMLCanvasElement;
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      host.appendChild(canvas);
      camera = new THREE.PerspectiveCamera(RUN_CAMERA.fov, 1, 0.1, 150);
      camera.position.set(0, RUN_CAMERA.height, RUN_CAMERA.distance);
      cameraGoal = new THREE.Vector3();
      scene.add(new THREE.AmbientLight(0xd8d1c5, IS_ANDROID ? 0.88 : 0.74));
      scene.add(new THREE.HemisphereLight(0xd9c7aa, 0x171512, IS_ANDROID ? 1.18 : 1.05));
      const keyLight = new THREE.DirectionalLight(0xffc98b, IS_ANDROID ? 1.65 : 1.85);
      keyLight.position.set(-7, 14, 7);
      keyLight.castShadow = !IS_MOBILE;
      keyLight.shadow.mapSize.set(IS_MOBILE ? 512 : 1024, IS_MOBILE ? 512 : 1024);
      scene.add(keyLight);
      if (!IS_MOBILE) {
        const fillLight = new THREE.PointLight(0x6f61c8, 2.2, 22, 1.8);
        fillLight.position.set(0, 6.5, -8);
        scene.add(fillLight);
      }
      if (!IS_MOBILE) {
        playerLight = new THREE.PointLight(0xffd29b, 2.5, 13, 1.7);
        scene.add(playerLight);
      }

      playerRig = await loadKayKitRanger(THREE, GLTFLoader);
      if (disposed) return;
      playerRig.root.scale.setScalar(0.96);
      arrowPrototype = playerRig.arrowPrototype;
      host.dataset.equippedArmor = String(playerRig.root.userData.equippedArmor ?? 'ranger-cloak');
      host.dataset.equippedArmorFallback = playerRig.root.userData.equippedArmorFallback ? 'true' : 'false';
      scene.add(playerRig.root);
      clock = new THREE.Clock();
      resize();
      // Terminal evidence and real input may only require a frozen pose once the authored
      // ranger rig actually exists. Publish readiness at that exact product boundary rather
      // than treating canvas allocation as a usable renderer.
      host.dataset.runRendererReady = 'true';
      renderLoop();
    };

    const handleGiftRecoveryPreparing = (event: Event) => {
      const detail = (event as CustomEvent<{key?: string}>).detail;
      if (detail?.key === 'orientation:blocked' && currentSoloGiftRecoveryHost(document) === host) giftRecoveryPaintTracker?.reset();
      else giftRecoveryPaintTracker = null;
    };
    const handleGiftFallbackReady = (event: Event) => {
      const detail = (event as CustomEvent<{key?: string; floor?: number; recovered?: boolean; fallback?: boolean; failed?: boolean}>).detail;
      const live = stateRef.current;
      if (detail?.key === runRoomPaintKey(live) && !detail.failed) {
        giftRecoveryPaintTracker = null; // actual normal keyed paint already proved
        return;
      }
      if (detail?.key === 'orientation:resumed' && currentSoloGiftRecoveryHost(document) === host) return;
      if (!detail?.recovered || !detail.fallback || detail.key || detail.floor !== undefined || detail.failed
        || !isActiveSoloGiftRecoveryStatus(live.status) || currentSoloGiftRecoveryHost(document) !== host) {
        giftRecoveryPaintTracker = null;
        return;
      }
      const canvas = renderer?.domElement as HTMLCanvasElement | undefined;
      if (!canvas?.isConnected || host.querySelector('canvas') !== canvas) return;
      giftRecoveryPaintTracker = createGiftRecoveryPaintTracker({
        key: runRoomPaintKey(live), floor: live.floor, canvas, generation: roomGeneration,
      });
    };
    window.addEventListener('dungeon-veil-room-preparing', handleGiftRecoveryPreparing);
    window.addEventListener('dungeon-veil-room-ready', handleGiftFallbackReady);
    window.addEventListener('resize', resize);
    window.addEventListener('dungeon-veil-meta-changed', refreshEquippedPlayerRig);
    window.addEventListener('dungeon-veil-cloud-save-restored', refreshEquippedPlayerRig);
    window.addEventListener('orientationchange', resize);
    window.visualViewport?.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('scroll', resize);
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);
    boot().catch(error => console.error('KayKit run renderer failed', error));
    return () => {
      disposed = true;
      unbindRoomWallEvidence();
      chapterWarningFrameEvidence?.dispose();
      chapterActorDrawEvidence?.dispose();
      delete host.dataset.runRendererReady;
      roomGeneration += 1;
      clearRoomPaintState();
      cancelAnimationFrame(raf);
      window.removeEventListener(PLAYER_DEATH_EVENT, handlePlayerDeathSignal, true);
      giftRecoveryPaintTracker = null;
      window.removeEventListener('dungeon-veil-room-preparing', handleGiftRecoveryPreparing);
      window.removeEventListener('dungeon-veil-room-ready', handleGiftFallbackReady);
      window.removeEventListener('resize', resize);
      window.removeEventListener('dungeon-veil-meta-changed', refreshEquippedPlayerRig);
      window.removeEventListener('dungeon-veil-cloud-save-restored', refreshEquippedPlayerRig);
      window.removeEventListener('orientationchange', resize);
      window.visualViewport?.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('scroll', resize);
      resizeObserver?.disconnect();
      playerRig?.stop();
      for (const visual of enemyVisuals.values()) { visual.mixer?.stopAllAction?.(); disposeObject(visual.root); }
      for (const mesh of arrowVisuals.values()) disposeObject(mesh);
      for (const mesh of lootVisuals.values()) disposeObject(mesh);
      for (const visual of circleVisuals.values()) disposeObject(visual);
      for (const visual of boneLaneVisuals.values()) { disposeObject(visual.userData.attackCue); disposeObject(visual); }
      for (const sprite of damageVisuals.values()) { sprite.userData.texture?.dispose?.(); sprite.material?.dispose?.(); }
      if (particlePoints) disposeObject(particlePoints);
      if (roomRoot) disposeObject(roomRoot);
      if (portal) disposeObject(portal);
      if (playerPulse) disposeObject(playerPulse);
      if (playerRig?.root) disposeObject(playerRig.root);
      if (renderer?.domElement) setRunPortraitPresentationPending(renderer.domElement as HTMLCanvasElement, false);
      renderer?.dispose?.();
      renderer?.domElement?.remove?.();
      delete host.dataset.equippedArmor;
      delete host.dataset.equippedArmorFallback;
      delete host.dataset.terminalRenderMode;
      delete host.dataset.terminalRenderFrames;
    };
  }, []);

  return <div ref={hostRef} className="absolute inset-0 overflow-hidden pointer-events-none" data-testid="run-three-host" style={{ width: '100%', height: '100%' }} />;
}
