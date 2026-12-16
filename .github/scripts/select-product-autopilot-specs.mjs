#!/usr/bin/env node

import fs from 'node:fs';

const ALL_SPECS = [
  'tests/autopilot-product-journeys.spec.mjs',
  'tests/run-gift-authority.spec.mjs',
  'tests/autopilot-outside-guild.spec.mjs',
  'tests/guild-mail-equipment-visual.spec.mjs',
  'tests/mobile-resource-upgrade.spec.mjs',
  'tests/companion-runtime.spec.mjs',
  'tests/companion-free-movement-evidence.spec.mjs',
  'tests/spectator-performance.spec.mjs',
  'tests/spectator-death-state.spec.mjs',
  'tests/player-death-state.spec.mjs',
  'tests/upgrade-prestige-visual.spec.mjs',
  'tests/upgrade-prestige-mobile-hotfix.spec.mjs',
  'tests/visible-upgrade-prestige.spec.mjs',
  'tests/kaykit-chapter-evidence.spec.mjs',
  'tests/guild-raid-lobby-mobile.spec.mjs',
  'tests/guild-raid-language-portals.spec.mjs',
  'tests/armor-cloud-restore-render.spec.mjs',
  'tests/solo-equipment-resume.spec.mjs',
  'tests/solo-equipment-legacy.spec.mjs',
  'tests/menu-turn-sentinel.spec.mjs',
];

const SPEC_SET = new Set(ALL_SPECS);
const START = '<!-- product-autopilot-selection:start -->';
const END = '<!-- product-autopilot-selection:end -->';

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function parseExplicitSelection(body) {
  const start = body.indexOf(START);
  const end = body.indexOf(END);
  if (start < 0 || end < 0 || end <= start) return null;
  const block = body.slice(start + START.length, end);
  if (/\bFULL_PRODUCT_AUTOPILOT\b/.test(block)) return [...ALL_SPECS];

  const listed = [...block.matchAll(/`(tests\/[A-Za-z0-9._/-]+\.spec\.mjs)`/g)].map((match) => match[1]);
  if (listed.length === 0) {
    throw new Error('Product Autopilot selection block exists but lists no allowed spec.');
  }
  for (const spec of listed) {
    if (!SPEC_SET.has(spec)) throw new Error(`Unknown Product Autopilot spec in PR body: ${spec}`);
  }
  return listed;
}

function addSafetySpecs(selected, changedFiles) {
  const joined = changedFiles.join('\n');
  const add = (...specs) => specs.forEach((spec) => selected.add(spec));

  // A directly changed Product Autopilot spec can never be omitted by the PR body.
  for (const spec of ALL_SPECS) {
    if (changedFiles.includes(`artifacts/dungeon-rpg/${spec}`)) add(spec);
  }

  if (/spectator|socialSpectatorOnline|SpectatorPlaybackStage|SpectatorPerformanceQa/i.test(joined)) {
    add('tests/spectator-performance.spec.mjs');
  }
  if (/CompanionRuntimeBridge|companion-runtime|companionFree|companion-free/i.test(joined)) {
    add('tests/companion-runtime.spec.mjs', 'tests/companion-free-movement-evidence.spec.mjs');
  }
  if (/rendererRecovery|runtimeEvidenceBridge|GameCanvas|webgl|canvas-lifecycle/i.test(joined)) {
    add('tests/autopilot-product-journeys.spec.mjs', 'tests/armor-cloud-restore-render.spec.mjs');
  }
  if (/guild[-_/ ]?raid|GuildRaid/i.test(joined)) {
    add('tests/guild-raid-lobby-mobile.spec.mjs', 'tests/autopilot-outside-guild.spec.mjs');
  }
  if (/upgrade-prestige|visible-upgrade|companionUpgradePrestige3D|prestige/i.test(joined)) {
    add(
      'tests/upgrade-prestige-visual.spec.mjs',
      'tests/upgrade-prestige-mobile-hotfix.spec.mjs',
      'tests/visible-upgrade-prestige.spec.mjs',
    );
  }
  if (/runGift|run-gift|fireArrow|fire-arrow|quickDraw|quick-draw/i.test(joined)) {
    add('tests/run-gift-authority.spec.mjs');
  }
  if (/armor.*cloud|cloud.*restore|restore.*armor/i.test(joined)) {
    add('tests/armor-cloud-restore-render.spec.mjs');
  }
  if (changedFiles.some(file => /^artifacts\/dungeon-rpg\/(?:src\/game\/(?:equipmentPlayerRuntimeV4|metaRuntimeV4|runEngine|saveManager|entities)\.ts$|src\/pages\/game\.tsx$|tests\/fixtures\/solo-equipment\/)/.test(file))) {
    add('tests/solo-equipment-resume.spec.mjs', 'tests/solo-equipment-legacy.spec.mjs');
  }
  if (/install-playwright-deps-bounded|product-autopilot-qa|full-game-regression/i.test(joined)) {
    // Central browser workflow changes must still prove a genuine browser journey.
    add('tests/autopilot-product-journeys.spec.mjs');
  }

  if (/GlobalLoadingLayer|portraitOrientationRuntime/i.test(joined)) {
    add('tests/menu-turn-sentinel.spec.mjs');
  }

  return selected;
}

function resolveSelection({ eventName, body, changedFiles }) {
  if (eventName !== 'pull_request') return [...ALL_SPECS];

  const explicit = parseExplicitSelection(body);
  // Fail closed for existing PRs that have not adopted the new declaration yet.
  if (explicit === null) return [...ALL_SPECS];

  const selected = addSafetySpecs(new Set(explicit), changedFiles);
  if (selected.size === 0) throw new Error('Adaptive Product Autopilot resolved to zero specs.');
  return ALL_SPECS.filter((spec) => selected.has(spec));
}

function parseResolvedSelection(text) {
  const listed = text.split(/\s+/).map((line) => line.trim()).filter(Boolean);
  if (listed.length === 0) throw new Error('Resolved Product Autopilot selection is empty.');
  if (new Set(listed).size !== listed.length) {
    throw new Error('Resolved Product Autopilot selection contains duplicate specs.');
  }
  for (const spec of listed) {
    if (!SPEC_SET.has(spec)) throw new Error(`Unknown resolved Product Autopilot spec: ${spec}`);
  }
  const canonical = ALL_SPECS.filter((spec) => listed.includes(spec));
  if (canonical.join('\n') !== listed.join('\n')) {
    throw new Error('Resolved Product Autopilot selection is not in canonical registry order.');
  }
  return listed;
}

function executedSpecsFromReport(report) {
  const executed = new Set();
  const visit = (suites = []) => {
    for (const suite of suites) {
      for (const spec of suite.specs ?? []) {
        const file = String(spec.file ?? suite.file ?? '').replaceAll('\\\\', '/');
        const hasExecutedResult = (spec.tests ?? []).some(test =>
          (test.results ?? []).some(result => result.status !== 'skipped'),
        );
        if (!hasExecutedResult) continue;
        const reportedBasename = file.slice(file.lastIndexOf('/') + 1);
        const registered = ALL_SPECS.find(candidate => {
          const candidateBasename = candidate.slice(candidate.lastIndexOf('/') + 1);
          return file === candidate || file.endsWith(`/${candidate}`) || reportedBasename === candidateBasename;
        });
        if (registered) executed.add(registered);
      }
      visit(suite.suites);
    }
  };
  visit(report.suites);
  return executed;
}

function assertSelectedSpecsExecuted({ report, selected }) {
  const executed = executedSpecsFromReport(report);
  const missing = selected.filter(spec => !executed.has(spec));
  if (missing.length > 0) {
    throw new Error(`Product result manifest omitted selected executed specs: ${missing.join(', ')}`);
  }
  console.log(`Product result manifest proves ${selected.length}/${selected.length} selected specs executed.`);
}

function selfTest() {
  const block = (specs) => `${START}\n### Selected Product Autopilot specs\n${specs.map((s) => `- \`${s}\``).join('\n')}\n${END}`;

  for (const file of [
    'artifacts/dungeon-rpg/src/components/GlobalLoadingLayer.tsx',
    'artifacts/dungeon-rpg/src/game/portraitOrientationRuntime.ts',
  ]) {
    const selection = resolveSelection({
      eventName: 'pull_request',
      body: block(['tests/spectator-performance.spec.mjs']),
      changedFiles: [file],
    });
    if (!selection.includes('tests/menu-turn-sentinel.spec.mjs')) {
      throw new Error('Orientation or room loading change omitted its menu guard evidence.');
    }
  }

  const legacy = resolveSelection({ eventName: 'pull_request', body: '', changedFiles: [] });
  if (legacy.length !== ALL_SPECS.length) throw new Error('Missing declaration must fail closed to full suite.');

  const spectator = resolveSelection({
    eventName: 'pull_request',
    body: block(['tests/spectator-performance.spec.mjs']),
    changedFiles: ['artifacts/dungeon-rpg/src/components/SpectatorPlaybackStage.tsx'],
  });
  if (spectator.join(',') !== 'tests/spectator-performance.spec.mjs') throw new Error('Spectator focus selection is not stable.');

  const companion = resolveSelection({
    eventName: 'pull_request',
    body: block(['tests/spectator-performance.spec.mjs']),
    changedFiles: ['artifacts/dungeon-rpg/src/components/CompanionRuntimeBridge.tsx'],
  });
  for (const required of ['tests/spectator-performance.spec.mjs', 'tests/companion-runtime.spec.mjs', 'tests/companion-free-movement-evidence.spec.mjs']) {
    if (!companion.includes(required)) throw new Error(`Companion safety selection omitted ${required}`);
  }

  const renderer = resolveSelection({
    eventName: 'pull_request',
    body: block(['tests/spectator-performance.spec.mjs']),
    changedFiles: ['artifacts/dungeon-rpg/src/game/rendererRecoveryStableBaseline.ts'],
  });
  for (const required of ['tests/autopilot-product-journeys.spec.mjs', 'tests/spectator-performance.spec.mjs', 'tests/armor-cloud-restore-render.spec.mjs']) {
    if (!renderer.includes(required)) throw new Error(`Renderer safety selection omitted ${required}`);
  }

  for (const file of ['src/game/saveManager.ts', 'src/game/equipmentPlayerRuntimeV4.ts', 'src/pages/game.tsx', 'tests/fixtures/solo-equipment/pending-gift.json']) {
    const saveSafety = resolveSelection({
      eventName: 'pull_request',
      body: block(['tests/spectator-performance.spec.mjs']),
      changedFiles: [`artifacts/dungeon-rpg/${file}`],
    });
    if (saveSafety.join(',') !== 'tests/spectator-performance.spec.mjs,tests/solo-equipment-resume.spec.mjs,tests/solo-equipment-legacy.spec.mjs') {
      throw new Error(`Save/equipment change did not select both Solo resume specs: ${file}`);
    }
  }

  const push = resolveSelection({ eventName: 'push', body: block(['tests/spectator-performance.spec.mjs']), changedFiles: [] });
  if (push.length !== ALL_SPECS.length) throw new Error('Target-branch push must retain full Product Autopilot coverage.');

  const safetyExpanded = resolveSelection({
    eventName: 'pull_request',
    body: block(['tests/autopilot-product-journeys.spec.mjs']),
    changedFiles: [
      '.github/workflows/product-autopilot-qa.yml',
      'artifacts/dungeon-rpg/scripts/validate-block-10-guild-raid-lobby.mjs',
    ],
  });
  const expectedExpanded = [
    'tests/autopilot-product-journeys.spec.mjs',
    'tests/autopilot-outside-guild.spec.mjs',
    'tests/guild-raid-lobby-mobile.spec.mjs',
  ];
  if (safetyExpanded.join('\n') !== expectedExpanded.join('\n')) {
    throw new Error(`Safety-expanded multi-spec fixture drifted: ${safetyExpanded.join(', ')}`);
  }
  if (parseResolvedSelection(safetyExpanded.join(' ')).join('\n') !== expectedExpanded.join('\n')) {
    throw new Error('Canonical multi-spec handoff changed before Playwright discovery.');
  }

  let rejectedUnknown = false;
  try {
    resolveSelection({ eventName: 'pull_request', body: block(['tests/not-real.spec.mjs']), changedFiles: [] });
  } catch {
    rejectedUnknown = true;
  }
  if (!rejectedUnknown) throw new Error('Unknown declared spec must fail validation.');

  assertSelectedSpecsExecuted({
    selected: ['tests/autopilot-product-journeys.spec.mjs', 'tests/guild-raid-language-portals.spec.mjs'],
    report: {
      suites: [{
        suites: ALL_SPECS.slice(0, 2).map((file, index) => ({
          file: index === 0 ? file.slice(file.lastIndexOf('/') + 1) : `/repo/${file}`,
          specs: [{ tests: [{ results: [{ status: 'passed' }] }] }],
        })),
      }, {
        file: '/repo/tests/guild-raid-language-portals.spec.mjs',
        specs: [{ tests: [{ results: [{ status: 'passed' }] }] }],
      }],
    },
  });
  let rejectedMissingResult = false;
  try {
    assertSelectedSpecsExecuted({
      selected: ['tests/autopilot-product-journeys.spec.mjs', 'tests/guild-raid-language-portals.spec.mjs'],
      report: { suites: [{ file: '/repo/tests/guild-raid-language-portals.spec.mjs', specs: [{ tests: [{ results: [{ status: 'passed' }] }] }] }] },
    });
  } catch {
    rejectedMissingResult = true;
  }
  if (!rejectedMissingResult) throw new Error('Missing selected Product result must fail validation.');

  const workflow = fs.readFileSync(new URL('../workflows/product-autopilot-qa.yml', import.meta.url), 'utf8');
  const journeyStart = workflow.indexOf('- name: Run portrait-mobile product journeys');
  const journeyEnd = workflow.indexOf('- name: Prove post-rearm runtime monitor fails closed', journeyStart);
  if (journeyStart < 0 || journeyEnd <= journeyStart) {
    throw new Error('Product workflow primary Playwright invocation could not be located.');
  }
  const journeyStep = workflow.slice(journeyStart, journeyEnd);
  for (const contract of [
    'SELECTED_PRODUCT_SPECS: ${{ needs.product-contracts.outputs.selected_specs }}',
    'read -r -a selected_specs <<< "$SELECTED_PRODUCT_SPECS"',
    '"${selected_specs[@]}"',
    '--resolved-selection "$SELECTED_PRODUCT_SPECS"',
  ]) {
    if (!workflow.includes(contract)) throw new Error(`Product workflow selection handoff is missing: ${contract}`);
  }

  const parsed = parseResolvedSelection(ALL_SPECS.join('\n'));
  if (parsed.join('\n') !== ALL_SPECS.join('\n')) throw new Error('Resolved selection parser changed registry order.');
  for (const rejected of ['', 'tests/not-real.spec.mjs', `${ALL_SPECS[0]}\n${ALL_SPECS[0]}`, `${ALL_SPECS[1]}\n${ALL_SPECS[0]}`]) {
    let didReject = false;
    try {
      parseResolvedSelection(rejected);
    } catch {
      didReject = true;
    }
    if (!didReject) throw new Error(`Invalid resolved selection was accepted: ${JSON.stringify(rejected)}`);
  }

  const configSource = fs.readFileSync(
    new URL('../../artifacts/dungeon-rpg/playwright.regression.config.mjs', import.meta.url),
    'utf8',
  );
  for (const contract of [
    'const resolvedText = process.env.SELECTED_PRODUCT_SPECS',
    'Product Autopilot canonical selection:',
    "resolvedText.split(/\\s+/)",
  ]) {
    if (!configSource.includes(contract)) {
      throw new Error(`Playwright discovery does not consume the canonical selection: ${contract}`);
    }
  }
  if (configSource.includes('GITHUB_EVENT_PATH') || configSource.includes('pull_request?.body')) {
    throw new Error('Playwright discovery must not independently reparse PR metadata.');
  }
  const registryMatch = configSource.match(/const PRODUCT_AUTOPILOT_SPECS = \[([\s\S]*?)\];/);
  if (!registryMatch) throw new Error('Playwright Product Autopilot registry could not be located.');
  const configRegistry = new Set(
    [...registryMatch[1].matchAll(/'([^']+\.spec\.mjs)'/g)].map((match) => match[1]),
  );
  const testMatchLiteral = configSource.match(/\btestMatch:\s*\/((?:\\.|[^/])+)\/([dgimsuvy]*)\s*,/);
  if (!testMatchLiteral) throw new Error('Playwright testMatch regular expression could not be located.');
  const effectiveTestMatch = new RegExp(testMatchLiteral[1], testMatchLiteral[2]);
  for (const spec of ALL_SPECS) {
    const basename = spec.slice(spec.lastIndexOf('/') + 1);
    if (!configRegistry.has(basename)) {
      throw new Error(`Playwright Product Autopilot registry cannot reach selectable spec: ${spec}`);
    }
    effectiveTestMatch.lastIndex = 0;
    if (!effectiveTestMatch.test(basename)) {
      throw new Error(`Playwright testMatch cannot reach selectable spec: ${spec}`);
    }
  }
  for (const contract of [
    "guild_raid_language=${required('guild-raid-language-portals.spec.mjs')}",
    'prepare-guild-raid-language-evidence.mjs',
    'autopilot-guild-raid-language-portals-*-${{ matrix.project }}.png',
    'autopilot-guild-raid-language-portals-*-${{ matrix.project }}.webm',
  ]) {
    if (!workflow.includes(contract)) throw new Error(`Product workflow is missing dynamic evidence coverage: ${contract}`);
  }

  console.log('Adaptive Product Autopilot selector self-test passed.');
}

if (process.argv.includes('--self-test')) {
  selfTest();
  process.exit(0);
}

const eventName = arg('--event') ?? process.env.GITHUB_EVENT_NAME ?? '';
const changedFilesPath = arg('--changed-files');
const outputPath = arg('--output');
const body = process.env.PR_BODY ?? '';
const changedFiles = changedFilesPath && fs.existsSync(changedFilesPath)
  ? fs.readFileSync(changedFilesPath, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  : [];
const resolved = resolveSelection({ eventName, body, changedFiles });
const reportPath = arg('--assert-report');
if (reportPath) {
  const resolvedSelection = arg('--resolved-selection');
  assertSelectedSpecsExecuted({
    report: JSON.parse(fs.readFileSync(reportPath, 'utf8')),
    selected: resolvedSelection === undefined ? resolved : parseResolvedSelection(resolvedSelection),
  });
  process.exit(0);
}
const text = `${resolved.join('\n')}\n`;
if (outputPath) fs.writeFileSync(outputPath, text);
else process.stdout.write(text);
console.error(`Product Autopilot selected ${resolved.length}/${ALL_SPECS.length} specs for ${eventName || 'unknown event'}.`);

