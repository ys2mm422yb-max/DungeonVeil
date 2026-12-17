import { readFile } from 'node:fs/promises';

const read = relative => readFile(new URL(relative, import.meta.url), 'utf8');
const supportedProjects = [
  'iphone-webkit',
  'android-chromium',
  'ipad-portrait-webkit',
  'android-tablet-chromium',
];
const smokeProjects = ['iphone-webkit', 'android-chromium'];
const unsupportedProjectPattern = /desktop-chromium|ipad-landscape-webkit/;

const [
  regressionConfig,
  completeRuntimeConfig,
  smoke,
  regressionWorkflow,
  regressionSelector,
  completeRuntimeWorkflow,
  pagesWorkflow,
  combatStage,
  gameCanvas,
  runEngine,
  runtimeEvidenceBridge,
  gamePage,
  gameOverScreen,
  transientUiVisualQa,
  playerDeathState,
] = await Promise.all([
  read('../playwright.regression.config.mjs'),
  read('../playwright.complete-runtime.config.mjs'),
  read('../tests/full-game-smoke.spec.mjs'),
  read('../../../.github/workflows/full-game-regression.yml'),
  read('../../../.github/scripts/select-full-game-regression-mode.mjs'),
  read('../../../.github/workflows/complete-runtime-evidence-qa.yml'),
  read('../../../.github/workflows/dungeon-veil-pages.yml'),
  read('../src/components/CombatStage.tsx'),
  read('../src/components/GameCanvasKayKit3D.tsx'),
  read('../src/game/runEngine.ts'),
  read('../src/game/runtimeEvidenceBridge.ts'),
  read('../src/pages/game.tsx'),
  read('../src/components/screens/GameOverScreen.tsx'),
  read('../src/components/TransientUiVisualQa.tsx'),
  read('../tests/player-death-state.spec.mjs'),
]);

const extractConfigProjects = source => {
  const projectsSection = source.split('projects: [')[1]?.split(/\n\s*\],?\s*\}\);/)[0] ?? '';
  return [...projectsSection.matchAll(/name:\s*'([^']+)'/g)].map(match => match[1]);
};
const jobSection = (source, jobName) => {
  const token = `\n  ${jobName}:\n`;
  const start = source.indexOf(token);
  if (start < 0) return '';
  const bodyStart = start + token.length;
  const rest = source.slice(bodyStart);
  const next = rest.search(/\n  [a-zA-Z0-9_-]+:\n/);
  return next < 0 ? source.slice(start) : source.slice(start, bodyStart + next);
};
const extractWorkflowProjects = source =>
  [...source.matchAll(/- project:\s*([^\s]+)/g)].map(match => match[1]);
const sameProjects = (projects, expected) =>
  projects.length === expected.length
  && projects.every((project, index) => project === expected[index]);

const regressionProjects = extractConfigProjects(regressionConfig);
const completeRuntimeProjects = extractConfigProjects(completeRuntimeConfig);
const smokeWorkflowProjects = extractWorkflowProjects(jobSection(regressionWorkflow, 'browser-smoke'));
const regressionWorkflowProjects = extractWorkflowProjects(jobSection(regressionWorkflow, 'browser-regression'));
const supportedRuntimeProfiles = supportedProjects.map(project => ({
  project, browser: project.endsWith('-webkit') ? 'webkit' : 'chromium',
}));
const runtimeEventGate = "github.event_name != 'pull_request' || github.event.pull_request.draft == false";
const runtimePilotGate = "(github.event_name == 'pull_request' && github.event.pull_request.draft == true && github.event.pull_request.head.ref == 'fix/ci-android-tablet-runtime-cohorts' && github.event.pull_request.head.repo.full_name == github.repository && contains(github.event.pull_request.body, '<!-- dungeon-veil-complete-runtime-tablet-cohorts-pilot:v1 -->'))";
const runtimeAggregateName = "name: ${{ github.event_name == 'workflow_dispatch' && 'complete-tablet-aggregate (inactive manual run)' || github.event.pull_request.draft == true && 'complete-tablet-aggregate (Draft policy pilot)' || 'complete-browser-evidence (android-tablet-chromium, chromium)' }}";
const workflowLine = (section, line) => section.split('\n').includes(`    ${line}`);
const sameRuntimeProfiles = (actual, expected) =>
  Array.isArray(actual) && actual.length === expected.length
  && actual.every((value, i) => value && typeof value === 'object'
    && Object.keys(value).length === 2
    && value.project === expected[i].project && value.browser === expected[i].browser);

async function validateRuntimeWorkflowRouting(workflow) {
  const full = jobSection(workflow, 'complete-browser-evidence');
  const shards = jobSection(workflow, 'complete-runtime-tablet-shard');
  const aggregate = jobSection(workflow, 'complete-runtime-tablet-aggregate');
  const contracts = jobSection(workflow, 'runtime-contracts');
  const matrix = full.match(/^      matrix:\n([\s\S]*?)^    steps:/m)?.[1] ?? '';
  if (!shards && !aggregate) {
    // Traditional workflow: all four profiles in one static matrix.
    const expected = '        include:\n' + supportedRuntimeProfiles.map(({project, browser}) =>
      `          - project: ${project}\n            browser: ${browser}\n`).join('');
    return matrix === expected;
  }

  // Split workflow: parse the two literal arrays used by the event route, not
  // a generic list or comment. Tablets must occur only in the manual matrix.
  const route = matrix.match(/^        include: \$\{\{ fromJSON\(github\.event_name == 'workflow_dispatch' && '(\[[^'\n]*\])' \|\| '(\[[^'\n]*\])'\) \}\}\n$/);
  let manual, normal;
  try {
    if (!route) return false;
    manual = JSON.parse(route[1]);
    normal = JSON.parse(route[2]);
  } catch {
    return false;
  }
  if (!sameRuntimeProfiles(manual, supportedRuntimeProfiles)
    || !sameRuntimeProfiles(normal, supportedRuntimeProfiles.slice(0, -1))) return false;

  // Do not admit a standard tablet plus a split tablet, a single shard, the
  // wrong browser profile, or a skipped/success-masked tablet aggregate.
  const tabletScript = await read('../../../.github/scripts/complete-runtime-tablet-cohorts.py').catch(() => '');
  return workflowLine(full, `if: ${runtimeEventGate}`)
    && workflowLine(contracts, `if: ${runtimeEventGate} || ${runtimePilotGate}`)
    && workflowLine(shards, "if: github.event_name != 'workflow_dispatch'")
    && workflowLine(shards, 'needs: runtime-contracts')
    && shards.match(/^      matrix:\n([\s\S]*?)^    steps:/m)?.[1] === '        cohort: [A, B]\n'
    && shards.includes('install-playwright-deps-bounded.sh chromium')
    && shards.includes('exec playwright install chromium')
    && shards.includes('complete-runtime-tablet-cohorts.py run "$TABLET_COHORT"')
    && tabletScript.includes("TABLET='android-tablet-chromium'")
    && tabletScript.includes("'--project='+TABLET")
    && workflowLine(aggregate, runtimeAggregateName)
    && workflowLine(aggregate, 'needs: [runtime-contracts, complete-runtime-tablet-shard]')
    && workflowLine(aggregate, `if: always() && !cancelled() && github.event_name != 'workflow_dispatch' && (${runtimeEventGate} || ${runtimePilotGate})`)
    && aggregate.includes('complete-runtime-tablet-cohorts.py aggregate "$RUNNER_TEMP/runtime-tablet-shards"')
    && aggregate.includes('test "$SHARD_RESULT" = success')
    && aggregate.includes("if: steps.runtime-tests.outcome == 'failure'\n        run: exit 1")
    && !/^    continue-on-error:/m.test(shards)
    && !/^    continue-on-error:/m.test(aggregate);
}
const completeRuntimeRoutingValid = await validateRuntimeWorkflowRouting(completeRuntimeWorkflow);

const checks = [
  [sameProjects(regressionProjects, supportedProjects), `regression config projects differ from the supported portrait matrix: ${regressionProjects.join(', ')}`],
  [sameProjects(completeRuntimeProjects, supportedProjects), `complete-runtime config projects differ from the supported portrait matrix: ${completeRuntimeProjects.join(', ')}`],
  [sameProjects(smokeWorkflowProjects, smokeProjects), `compact smoke workflow projects differ from the supported portrait phone pair: ${smokeWorkflowProjects.join(', ')}`],
  [sameProjects(regressionWorkflowProjects, supportedProjects), `full-game workflow projects differ from the supported portrait matrix: ${regressionWorkflowProjects.join(', ')}`],
  [completeRuntimeRoutingValid, 'complete-runtime workflow projects or routes differ from the supported four-profile portrait gate'],
  [!unsupportedProjectPattern.test(regressionConfig) && !unsupportedProjectPattern.test(completeRuntimeConfig), 'browser configs still contain unsupported desktop or playable landscape projects'],
  [!unsupportedProjectPattern.test(regressionWorkflow) && !unsupportedProjectPattern.test(completeRuntimeWorkflow), 'browser workflows still contain unsupported desktop or playable landscape jobs'],
  [regressionConfig.includes('retries: 0') && completeRuntimeConfig.includes('retries: 0'), 'final browser evidence must fail on the first attempt without Playwright retries'],
  [regressionConfig.includes("screenshot: 'only-on-failure'") && regressionConfig.includes("trace: 'retain-on-failure'") && regressionConfig.includes("video: 'retain-on-failure'"), 'final regression failure evidence is incomplete'],
  [completeRuntimeConfig.includes("video: { mode: 'on'") && completeRuntimeConfig.includes("trace: 'retain-on-failure'") && completeRuntimeConfig.includes("screenshot: 'only-on-failure'"), 'complete runtime evidence does not retain successful video plus failure screenshots and traces'],
  [regressionConfig.includes('fullyParallel: false') && regressionConfig.includes('workers: process.env.CI ? 1 : undefined') && completeRuntimeConfig.includes('fullyParallel: false') && completeRuntimeConfig.includes('workers: 1'), 'final mobile device projects are not serialized to one WebGL-safe worker'],
  [smoke.includes('settings persist contrast, storage and joystick with standard UI size') && smoke.includes('profile-storage-settings') && smoke.includes('contrast-mode-high') && smoke.includes('joystick-mode-floating') && smoke.includes("textSize: 'standard'") && smoke.includes("getByTestId('text-size-large')).toHaveCount(0)"), 'final fixed-size settings and persistence flow is missing'],
  [smoke.includes('structured quest board') && smoke.includes('quest-board-toggle') && smoke.includes('quest-board-content') && smoke.includes('Aktive Aufträge|Active Quests') && smoke.includes('Erledigte Aufträge|Completed Quests'), 'final quest-board flow is missing'],
  [smoke.includes('responsive combat controls') && smoke.includes('run-health-panel') && smoke.includes('run-dash-state') && smoke.includes('run-joystick-floating-zone'), 'final mobile combat flow is missing'],
  [smoke.includes('assertNoHorizontalOverflow') && smoke.includes('runtime-issues.json'), 'final device flow does not check overflow or runtime errors'],
  [regressionWorkflow.includes('Build GitHub Pages production output once')
    && regressionWorkflow.includes('dungeon-veil-pages-build-${{ github.sha }}')
    && regressionWorkflow.includes('actions/upload-artifact@v4')
    && regressionWorkflow.includes('actions/download-artifact@v4')
    && regressionWorkflow.includes('BASE_PATH=/DungeonVeil/ pnpm --dir artifacts/dungeon-rpg exec vite preview')
    && regressionWorkflow.includes('http://127.0.0.1:4173/DungeonVeil/')
    && regressionWorkflow.includes('fgr-plan:')
    && regressionWorkflow.includes('node .github/scripts/select-full-game-regression-mode.mjs --self-test')
    && regressionWorkflow.includes('git diff --name-only "$PR_BASE_SHA...$PR_HEAD_SHA"')
    && regressionWorkflow.includes('full-game-regression-selection-${{ github.event.pull_request.head.sha || github.sha }}')
    && regressionWorkflow.includes('browser-smoke:')
    && regressionWorkflow.includes('browser-regression:')
    && regressionWorkflow.includes("needs.fgr-plan.outputs.mode != 'omit'")
    && regressionWorkflow.includes("needs.fgr-plan.outputs.mode == 'smoke'")
    && regressionWorkflow.includes("needs.fgr-plan.outputs.mode == 'full'")
    && regressionSelector.includes('safe_contract_only_diff')
    && regressionSelector.includes('unsafe_changed_files_fail_closed')
    && regressionSelector.includes('non_pull_request_full')
    && regressionSelector.includes("eventName: 'workflow_dispatch'")
    && regressionWorkflow.includes('full-game-regression-results-${{ matrix.project }}')
    && regressionWorkflow.includes("GREP_INVERT='rooms 1-50 produce stable visual evidence across the full run|full room visual evidence'")
    && !regressionWorkflow.includes('desktop-room-regression:')
    && !regressionWorkflow.includes('Build current branch for browser regression'), 'optimized regression does not reuse and serve the exact current Pages build while separating compact draft smoke from four-device final coverage'],
  [completeRuntimeWorkflow.includes('types: [opened, synchronize, reopened, ready_for_review]')
    && completeRuntimeWorkflow.includes("if: github.event_name != 'pull_request' || github.event.pull_request.draft == false")
    && completeRuntimeWorkflow.includes('cancel-in-progress: true')
    && completeRuntimeWorkflow.includes('Build current branch')
    && completeRuntimeWorkflow.includes('http://127.0.0.1:4173/DungeonVeil/')
    && completeRuntimeWorkflow.includes('complete-runtime-manifest-${{ matrix.project }}')
    && completeRuntimeWorkflow.includes('complete-runtime-evidence-${{ matrix.project }}')
    && completeRuntimeWorkflow.includes('tests/post-clear-player-hazards.spec.mjs')
    && completeRuntimeWorkflow.includes('tests/atomic-room-readiness.spec.mjs')
    && completeRuntimeWorkflow.includes('tests/worldboss-block1.spec.mjs'), 'complete runtime workflow no longer skips draft synchronizations while preserving per-device evidence for ready PRs, manual runs and the target branch'],
  [pagesWorkflow.includes('- fix/mobile-telegraphs-room-21-50-balance')
    && !pagesWorkflow.includes("'fix/**'")
    && !pagesWorkflow.includes("'work/block-*'")
    && !pagesWorkflow.includes('test/final-balance-integration')
    && pagesWorkflow.includes("if: github.ref == 'refs/heads/fix/mobile-telegraphs-room-21-50-balance'")
    && pagesWorkflow.includes('Write deployment marker')
    && pagesWorkflow.includes('Deploy Dungeon Veil Test Site'),
    'public Pages deployment is not fail-closed to the fixed target branch'],
  [combatStage.includes('const DEATH_OVERLAY_PRIORITY_WINDOW_MS = 1_200')
    && combatStage.includes("stageRef.current.dataset.playerDeathState = dead ? 'active' : 'idle'")
    && combatStage.includes('}, DEATH_OVERLAY_PRIORITY_WINDOW_MS)')
    && !/setTimeout\(\(\) => setPlayerDead\([^)]*\),\s*0\)/s.test(combatStage),
    'terminal death still lets broad CombatStage reconciliation compete with the 1.1-second overlay priority window'],
  [gameOverScreen.includes('onSettled?: () => void')
    && gameOverScreen.includes('completeDeathPresentation: (onSettled: () => void) => void')
    && gameOverScreen.includes('settledCallbackRef.current = onSettled')
    && gameOverScreen.includes('const settledCallback = settledCallbackRef.current')
    && gameOverScreen.includes('settledCallback?.();')
    && gameOverScreen.includes("overlay.dataset.deathVisualDriver = 'web-animations'")
    && gameOverScreen.includes("overlayAnimation.id = 'dungeon-veil-death-overlay'")
    && gameOverScreen.includes("contentAnimation.id = 'dungeon-veil-death-content'")
    && gameOverScreen.includes("{ duration: remaining, easing: 'ease-out', fill: 'both', iterations: 1 }")
    && gameOverScreen.includes("{ opacity: 1, offset: 1 }")
    && gameOverScreen.includes('const deathBeatStartedAtRef = useRef<number | null>(null)')
    && gameOverScreen.includes('deathBeatStartedAtRef.current = null')
    && !gameOverScreen.includes('deathBeatStartedAtByRun')
    && transientUiVisualQa.includes('const presentationRef = useRef<GameOverScreenHandle | null>(null)')
    && transientUiVisualQa.includes('presentationRef.current?.beginDeathPresentation(performance.now())')
    && transientUiVisualQa.includes("view === 'gameover' && <GameOverQa gameState={gameState} />")
    && !/content\.classList\.add\('pointer-events-none', 'opacity-0'\);\s*}\s*setPresented\(true\)/s.test(gameOverScreen)
    && gamePage.includes('() => setTerminalGameState(terminalSnapshot)')
    && gamePage.includes('engine.onLethalTransition = transitionStartedAt =>')
    && gamePage.includes('presentationRef.current?.completeDeathPresentation(() => setTerminalGameState(terminalSnapshot))')
    && gameCanvas.includes("host.dataset.runRendererReady = 'true'")
    && playerDeathState.includes("toHaveAttribute('data-run-renderer-ready', 'true')")
    && runEngine.includes('this.onLethalTransition(transitionStartedAt);\n    this.state.status = \'gameover\';\n    this.emit();')
    && runtimeEvidenceBridge.includes('forcePlayerDeathWithStarvedTerminalEmit: (delayMs = 1_250) => forcePlayerDeath(delayMs)')
    && !gamePage.includes('setTerminalGameState(terminalSnapshot);'),
    'terminal death or transient QA bypasses the resettable real 1.1-second presentation boundary'],
  [playerDeathState.includes("visualDriver, 'visible settle must use a browser animation timeline")
    && playerDeathState.includes('forcePlayerDeathWithStarvedTerminalEmit(1_250)')
    && playerDeathState.includes('presentation boundary must already be settling before the terminal snapshot emit is starved')
    && playerDeathState.includes("visualCompletion.contentOpacity")
    && playerDeathState.includes("toBeLessThanOrEqual(2_000)")
    && playerDeathState.includes(".find(presentation => presentation.id === presentationBefore.id)")
    && playerDeathState.includes('the same authority telegraph must age forward within its bound or be absent after expiry/replacement'),
    'terminal-death compositor evidence or identity-aware telegraph expiry coverage is missing'],
];

const failures = checks.filter(([ok]) => !ok).map(([, message]) => message);
if (failures.length) {
  console.error(`Final device gate failed with ${failures.length} error(s):`);
  failures.forEach(message => console.error(`  - ${message}`));
  process.exit(1);
}

console.log('Final device gate passed: allowlisted contract/docs PRs may stop before install/build, unsafe Draft PRs retain one shared Pages build and compact phone smoke, and unsafe Ready PRs plus manual/target runs retain zero-retry evidence on all four portrait projects without desktop or playable landscape.');

