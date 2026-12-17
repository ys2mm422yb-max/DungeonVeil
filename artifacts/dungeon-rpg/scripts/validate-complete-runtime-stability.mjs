import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const requireText = (source, pattern, message) => {
  if (!pattern.test(source)) throw new Error(message);
};

const [mechanics, recovery, bridge, duoQa, gameCanvas, roomFailureGuard, combatStage, sessionBridge, main, spec, hiddenHudSpec, postClearSpec, atomicReadySpec, config, workflow] = await Promise.all([
  read('src/game/roomMechanics.ts'),
  read('src/game/runRendererRecovery.ts'),
  read('src/game/runtimeEvidenceBridge.ts'),
  read('src/components/RuntimeDuoEvidenceQa.tsx'),
  read('src/components/GameCanvas.tsx'),
  read('src/game/roomReadyFailureGuard.ts'),
  read('src/components/CombatStage.tsx'),
  read('src/components/GameSessionBridge.tsx'),
  read('src/main.tsx'),
  read('tests/complete-runtime-evidence.spec.mjs'),
  read('tests/renderer-recovery-hidden-hud.spec.mjs'),
  read('tests/post-clear-player-hazards.spec.mjs'),
  read('tests/atomic-room-readiness.spec.mjs'),
  read('playwright.complete-runtime.config.mjs'),
  read('../../.github/workflows/complete-runtime-evidence-qa.yml'),
]);

requireText(mechanics, /!hasLivingEnemies\(engine\)/, 'Room mechanics must stop as soon as no living enemy remains.');
requireText(mechanics, /clearPendingHazards\(engine, state\)/, 'Pending room hazards must be cleared on room completion.');
requireText(mechanics, /engine\.state\.roomClearReady \|\| !hasLivingEnemies\(engine\)/, 'Room-clear and living-enemy guards must share the final hazard cleanup path.');
requireText(mechanics, /arc-warn-|forge-warn-/, 'Arc and forge warnings must be explicitly removable.');
requireText(gameCanvas, /addEventListener\('webglcontextlost'/, 'GameCanvas must remain the single synchronous WebGL context-loss owner.');
if ([...gameCanvas.matchAll(/const handleContextLost = \(event: Event\) => \{/g)].length !== 1
  || [...gameCanvas.matchAll(/addEventListener\('webglcontextlost', handleContextLost\b/g)].length !== 1) {
  throw new Error('Exactly one registered native WebGL loss owner must use the guarded handler.');
}
const nativeLossHandler = gameCanvas.match(/const handleContextLost = \(event: Event\) => \{([\s\S]*?)\n    \};/)?.[1] ?? '';
const nativeLossCode = nativeLossHandler.replace(/^\s*\/\/[^\n]*$/gm, '').replace(/\s+/g, ' ').trim();
// Fail closed at the handler boundary rather than accepting a return in an unrelated branch.
const existingEpisodeBoundary = [
  'event.preventDefault();',
  'const lostCanvas = event.currentTarget instanceof HTMLCanvasElement ? event.currentTarget : null;',
  'if (lostCanvas && (!lostCanvas.isConnected || handledLostCanvasesRef.current.has(lostCanvas))) return;',
  'if (recoveringRef.current || activeRendererRecoveryEpisode !== null) {',
  'const episode = recoveryEpisodeRef.current;',
  'if ( episode && activeRendererRecoveryEpisode === episode',
  '&& recoveryNeedsPortraitPaintRef.current',
  '&& lostCanvas === canvas && lostCanvas',
  '&& recoveryAttemptsRef.current === 0 ) {',
  'recoveryAttemptsRef.current = 1;',
  'handledLostCanvasesRef.current.add(lostCanvas);',
  'if (recoveryReadyTimerRef.current !== null) {',
  'window.clearTimeout(recoveryReadyTimerRef.current);',
  'recoveryReadyTimerRef.current = null;',
  '} stopRecoveryPaintObserver(); scheduleNativeRemount(episode);',
  '} return; }',
].join(' ');
const startEpisodeCode = nativeLossCode.slice(existingEpisodeBoundary.length).trim();
if (!nativeLossCode.startsWith(existingEpisodeBoundary + ' ')
  || !/^recoveryAttemptsRef\.current = 0; /.test(startEpisodeCode)
  || [...startEpisodeCode.matchAll(/new CustomEvent\('dungeon-veil-room-preparing'/g)].length !== 1
  || [...startEpisodeCode.matchAll(/new CustomEvent\('dungeon-veil-renderer-lost'/g)].length !== 1) {
  throw new Error('The primary WebGL owner must reject stale or duplicate native loss and may remount only the current replacement once inside the same portrait recovery episode, without re-announcing the lifecycle.');
}
requireText(recovery, /WEBGL_lose_context/, 'The global renderer fallback must retain direct context restoration.');
requireText(recovery, /dungeon-veil-room-preparing/, 'Renderer fallback must use the existing room save and input-freeze lifecycle.');
requireText(recovery, /dungeon-veil-renderer-lost/, 'Renderer recovery must expose a diagnostic event.');
requireText(recovery, /dungeon-veil-room-ready/, 'Renderer recovery must resume the engine after the visual context is ready.');
requireText(recovery, /runRendererIsMounted\(\)/, 'Renderer recovery must depend on the mounted run renderer, not HUD visibility.');
requireText(recovery, /only synchronous webglcontextlost owner/, 'The global recovery runtime must explicitly remain watchdog-only.');
requireText(recovery, /PRIMARY_RECOVERY_GRACE_MS = 5_000/, 'Mobile WebKit primary remounts must receive a five-second grace period before fallback.');
requireText(recovery, /NATIVE_CONTEXT_LOST_EVENT_GRACE_MS = 100/, 'The watchdog must allow the native context-loss owner to claim a newly observed loss.');
requireText(recovery, /function scheduleFallbackLost\(canvas[\s\S]*setTimeout[\s\S]*discoverCanvas\(\)[\s\S]*boundCanvas \?\? canvas[\s\S]*primaryRecoveryHasGrace\(\)[\s\S]*isContextLost\(\)[\s\S]*announceFallbackLost/s, 'Watchdog fallback must wait, rediscover the live canvas, and recheck native ownership plus context loss before announcing.');
requireText(recovery, /if \(!detail\?\.fallback\) \{[\s\S]*primaryRecoveryStartedAt = performance\.now\(\);[\s\S]*clearFallbackProbe\(\);[\s\S]*\}/, 'The native recovery lifecycle must cancel any pending watchdog probe.');
requireText(recovery, /if \(gl\?\.isContextLost\(\)[\s\S]*scheduleFallbackLost\(canvas\);/, 'The periodic watchdog must schedule the ownership probe instead of announcing recovery immediately.');
requireText(recovery, /primaryRecoveryStartedAt/, 'The watchdog must track when the primary recovery started.');
requireText(recovery, /!primaryRecoveryHasGrace\(now\)/, 'The watchdog must not race the primary renderer remount.');
requireText(recovery, /fallbackActive/, 'The global renderer recovery must be an idempotent fallback.');
if (/addEventListener\(['"]webglcontextlost/.test(recovery)) throw new Error('The global fallback must not register a second native WebGL context-loss listener.');
if (/RUN_HUD_SELECTOR/.test(recovery)) throw new Error('Renderer recovery must not fail when the HUD is hidden during a room transition.');
requireText(bridge, /127\.0\.0\.1|localhost/, 'Runtime evidence controls must remain localhost-only.');
requireText(bridge, /dungeon-veil-runtime-evidence-v1/, 'Runtime evidence controls require an explicit session marker.');
requireText(duoQa, /<LanguageProvider>[\s\S]*<RuntimeDuoEvidenceScene \/>[\s\S]*<\/LanguageProvider>/, 'Duo runtime evidence must render inside the same language context used by the real game.');
requireText(duoQa, /remotePlayer=\{remotePlayer\}/, 'Duo runtime evidence must render a real second player path.');
requireText(gameCanvas, /GameCanvasKayKit3D owns the only normal room-ready signal/, 'Only the atomically built Three.js room may release a normal room transition.');
const stageRoomBody = gameCanvas.match(/const stageRoom = async \(\) => \{([\s\S]*?)\n    \};/)?.[1] ?? '';
if (/dungeon-veil-room-ready/.test(stageRoomBody)) throw new Error('The preload stage must never emit a premature room-ready signal.');
requireText(roomFailureGuard, /detail\?\.failed/, 'Failed atomic room-ready events must be identified.');
requireText(roomFailureGuard, /stopImmediatePropagation\(\)/, 'Failed atomic room-ready events must not resume any runtime listener.');
requireText(roomFailureGuard, /dungeonVeilRoomBuildState = 'retrying'/, 'A failed atomic room build must remain visibly marked as retrying.');
requireText(main, /installRoomReadyFailureGuard\(\)/, 'The failed room-ready guard must be installed before React mounts.');
requireText(combatStage, /roomIdentity\(floor\)/, 'Run room titles must use the complete room bible instead of a 20-room list.');
requireText(combatStage, /identity\.nameEn.*identity\.nameDe/, 'Room titles must follow the selected language.');
requireText(combatStage, /data-room-title=\{roomTitle\}/, 'The runtime suite needs an explicit room-title evidence marker.');
requireText(combatStage, /hurtFlashTimerRef = useRef<number \| null>\(null\)/, 'Hurt flashes must use a stable timer ref.');
requireText(combatStage, /hitFlashTimerRef = useRef<number \| null>\(null\)/, 'Hit flashes must use a stable timer ref.');
requireText(combatStage, /if \(!gameState\.roomClearReady && hasLivingEnemies\) return;[\s\S]*setHurtFlash\(false\);[\s\S]*setHitFlash\(false\);/, 'Room completion must explicitly clear both combat flash overlays.');
requireText(combatStage, /data-hurt-flash=\{hurtFlash \? 'active' : 'idle'\}/, 'The runtime suite needs an explicit hurt-flash evidence marker.');
requireText(combatStage, /data-hit-flash=\{hitFlash \? 'active' : 'idle'\}/, 'The runtime suite needs an explicit hit-flash evidence marker.');
requireText(combatStage, /useEffect\(\(\) => \(\) => \{[\s\S]*hurtFlashTimerRef[\s\S]*hitFlashTimerRef[\s\S]*\}, \[\]\);/, 'Combat flash timers must be cleared only during component teardown.');
if (/const ROOM_NAMES/.test(combatStage)) throw new Error('The obsolete 20-room title list must not return.');
requireText(sessionBridge, /runtimeSystemsReadyRef/, 'Independent runtime systems must pause with the room renderer.');
requireText(sessionBridge, /hasLivingEnemies\(engine\) && !engine\.state\.roomClearReady/, 'Player hazards must require a living combat encounter.');
requireText(sessionBridge, /clearPostCombatHazards/, 'Post-combat player hazard visuals must be removed.');
requireText(sessionBridge, /PLAYER_HAZARD_DAMAGE_PREFIXES[\s\S]*rune-hit-/, 'Post-combat cleanup must identify lingering rune and room-hazard damage indicators.');
requireText(sessionBridge, /damageNumbers = engine\.state\.damageNumbers\.filter/, 'Post-combat cleanup must remove lingering hazard damage indicators.');
requireText(sessionBridge, /suspendPendingHazards/, 'Armed hazards must be cancelled when the renderer becomes unavailable.');
requireText(sessionBridge, /effects\.runeStrikeAt = 0/, 'Armed rune storms must be cancelled on renderer loss.');
requireText(sessionBridge, /roomMechanics\.warningAt = 0/, 'Armed room-mechanic warnings must be cancelled on renderer loss.');
requireText(main, /qaMode === 'runtime-duo'/, 'The dedicated Duo evidence view must be reachable by the test runner.');
requireText(main, /installRunRendererRecovery\(\)/, 'Renderer recovery must be installed at app startup.');
requireText(spec, /const CHAPTER_ROOMS = 100/, 'The evidence suite must bind chapter evidence to 100 rooms.');
requireText(spec, /const CHUNKS = Array\.from\(\{ length: 10 \}/, 'The evidence suite must split all 100 rooms into ten reviewable chunks.');
requireText(spec, /\['solo', 'duo'\]/, 'The evidence suite must cover both Solo and Duo.');
requireText(spec, /one renderer survives uninterrupted rooms 1-100/, 'Solo and Duo must each traverse all 100 rooms without replacing the page or renderer test session.');
requireText(spec, /for \(let room = 1; room <= CHAPTER_ROOMS; room \+= 1\)/, 'The uninterrupted evidence must visit every room in sequence.');
requireText(spec, /new RegExp\(`RAUM\\\\s\*\$\{room\}\/\$\{CHAPTER_ROOMS\}`/, 'The evidence suite must verify the 100-room HUD contract through the shared chapter-room constant.');
requireText(spec, /unexpected page reload/, 'The evidence suite must reject silent recovery reloads.');
requireText(spec, /warningPrefix[\s\S]*expect\.poll/s, 'The room hazard regression must wait for a real visible warning instead of assuming a fixed load delay.');
if (/waitForTimeout\(3_650\)/.test(spec)) throw new Error('Fixed room-hazard timing is not reliable across mobile renderers.');
requireText(spec, /room hazards stop before the final enemy death animation finishes/, 'The ghost-damage regression must be tested.');
requireText(spec, /lost WebGL context recovers/, 'The black-room recovery must be tested.');
requireText(hiddenHudSpec, /dungeonVeilRoomBuildState = ''/, 'Recovery evidence must clear stale room readiness before loading room 13.');
requireText(hiddenHudSpec, /__dvRoom13AtomicReady/, 'Recovery evidence must wait for room 13 atomic readiness before forcing context loss.');
requireText(hiddenHudSpec, /dungeonVeilRoomBuildState\).*toBe\('ready'\)/, 'Recovery evidence must observe final room readiness.');
requireText(hiddenHudSpec, /recoveryPreparing/, 'Recovery lifecycle counts must exclude unrelated normal room transitions.');
requireText(hiddenHudSpec, /hud\.style\.display = 'none'/, 'The black-room regression must cover a hidden HUD during a room transition.');
requireText(hiddenHudSpec, /pageIdentity/, 'The hidden-HUD regression must prove recovery occurred without a fallback page reload.');
requireText(hiddenHudSpec, /saveReason\)\.toBe\('dungeon-session'\)/, 'The hidden-HUD regression must prove the real Solo run was saved.');
requireText(hiddenHudSpec, /frozen\.hp.*armed\.hp/s, 'The hidden-HUD regression must prove HP remains frozen while the renderer is unavailable.');
requireText(hiddenHudSpec, /evidence\.preparing.*toBe\(1\)/s, 'Renderer recovery must emit exactly one preparing lifecycle.');
requireText(hiddenHudSpec, /evidence\.lost.*toBe\(1\)/s, 'Renderer recovery must emit exactly one loss lifecycle.');
requireText(hiddenHudSpec, /evidence\.ready.*toBe\(1\)/s, 'Renderer recovery must emit exactly one recovered lifecycle.');
requireText(postClearSpec, /\[13, 16, 19\]/, 'All rune-storm rooms must be covered by post-clear regression evidence.');
requireText(postClearSpec, /rune-warning-/, 'The post-clear regression must arm a real rune storm before killing enemies.');
requireText(postClearSpec, /killAndTrackPostClearHp/, 'The post-clear regression must capture baseline and remove the final living enemies atomically.');
requireText(postClearSpec, /result\.probe\.minimum[\s\S]*toBeGreaterThanOrEqual\(result\.probe\.baseline\)/, 'The post-clear regression must reject every frame-level HP drop after the final kill.');
requireText(postClearSpec, /toHaveAttribute\('data-hurt-flash', 'idle'\)/, 'The post-clear regression must prove the hurt flash returns to idle.');
requireText(postClearSpec, /toHaveAttribute\('data-hit-flash', 'idle'\)/, 'The post-clear regression must prove the hit flash returns to idle.');
requireText(atomicReadySpec, /\[13, 14, 21, 41, 50\]/, 'Complex rooms across every later visual phase must be covered by atomic readiness evidence.');
requireText(atomicReadySpec, /evidence\.ready.*toBe\(1\)/s, 'Each complex room transition must expose exactly one normal room-ready signal.');
requireText(atomicReadySpec, /failed: true/, 'Atomic readiness evidence must include a failed build attempt.');
requireText(atomicReadySpec, /blocked\.evidence\.ready.*toBe\(0\)/s, 'A failed build must not reach room-ready listeners.');
requireText(atomicReadySpec, /blocked\.hpProbe\.minimum[\s\S]*toBeGreaterThanOrEqual\(blocked\.hpProbe\.baseline\)/, 'A failed build must keep hazards and HP frozen after guard activation.');
requireText(atomicReadySpec, /waitForPaintedCanvas/, 'Atomic room readiness must finish with a painted Three.js canvas.');
requireText(config, /post-clear-player-hazards/, 'The complete browser matrix must include post-clear player hazard regressions.');
requireText(config, /atomic-room-readiness/, 'The complete browser matrix must include atomic room readiness regressions.');
requireText(workflow, /tests\/post-clear-player-hazards\.spec\.mjs/, 'The GitHub workflow must execute post-clear player hazard evidence.');
requireText(workflow, /tests\/atomic-room-readiness\.spec\.mjs/, 'The GitHub workflow must execute atomic room readiness evidence.');
requireText(config, /video: \{ mode: 'on'/, 'Successful evidence runs must always record video.');
requireText(config, /iphone-webkit[\s\S]*android-chromium[\s\S]*ipad-portrait-webkit[\s\S]*android-tablet-chromium/, 'The complete runtime matrix must include iPhone, Android phone, iPad and Android tablet in portrait.');
requireText(workflow, /iphone-webkit[\s\S]*android-chromium[\s\S]*ipad-portrait-webkit[\s\S]*android-tablet-chromium/, 'The GitHub workflow must execute all four supported portrait mobile device classes.');
if (/desktop-chromium|ipad-landscape-webkit/.test(config)) throw new Error('Complete runtime config must not include desktop or playable landscape projects.');
if (/complete-desktop-evidence|desktop-chromium|ipad-landscape-webkit/.test(workflow)) throw new Error('Complete runtime workflow must not execute desktop or playable landscape evidence.');

console.log('Complete runtime stability contract verified.');
