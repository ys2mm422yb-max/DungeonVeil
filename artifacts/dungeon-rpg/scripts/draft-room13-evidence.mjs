import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const game = 'artifacts/dungeon-rpg';
const project = 'android-chromium';
const file = 'tests/renderer-recovery-hidden-hud.spec.mjs';
const reportFile = 'renderer-recovery-hidden-hud.spec.mjs';
const title = 'renderer recovery saves and freezes a real Solo run while the transition HUD is hidden';
const baseRef = 'fix/mobile-telegraphs-room-21-50-balance';
const marker = '<!-- dungeon-veil-complete-runtime-draft-room13-android:v1 -->';
const sha = /^[a-f0-9]{40}$/;
export const maxSuccessBytes = 100 * 1024 * 1024;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const readJson = filename => JSON.parse(readFileSync(filename, 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = filename => hash(readFileSync(filename));
function requireProof(condition, message) {
  if (!condition) throw new Error(message);
}

export function verifySource(event, env, [head, parent1, parent2, ...otherParents]) {
  const pr = event.pull_request;
  requireProof(env.GITHUB_EVENT_NAME === 'pull_request' && pr?.draft === true, 'Expected a Draft pull request event');
  requireProof(Number.isSafeInteger(pr.number) && pr.number > 0 && env.GITHUB_REF === `refs/pull/${pr.number}/merge`, 'Expected a synthetic pull request ref');
  requireProof(Boolean(env.GITHUB_REPOSITORY) && pr.base?.repo?.full_name === env.GITHUB_REPOSITORY
    && pr.head?.repo?.full_name === env.GITHUB_REPOSITORY && pr.base?.ref === baseRef, 'Expected same-repository head and fixed integration base');
  const mentions = String(pr.body ?? '').split(/\r?\n/).filter(line => /dungeon-veil-complete-runtime-draft-room13-android/i.test(line));
  requireProof(mentions.length === 1 && mentions[0] === marker, 'Expected exactly one complete literal Draft Room13 marker');
  requireProof([head, parent1, parent2, pr.head?.sha, pr.base?.sha, env.GITHUB_SHA].every(s => sha.test(s ?? ''))
    && !otherParents.length && head === env.GITHUB_SHA && parent1 === pr.base.sha && parent2 === pr.head.sha,
  'Checked-out synthetic commit does not bind exactly the event base and source head');
  return { pullRequest: pr.number, source: parent2, base: parent1, synthetic: head };
}

export function verifyReport(report, exitCode, synthetic) {
  requireProof(report.ci?.commitHash === undefined || report.ci.commitHash === synthetic,
    'Reporter commitHash does not match the exact synthetic commit');
  requireProof(exitCode === '0', `Playwright exit ${exitCode}`);
  const stats = report.stats;
  requireProof(stats?.expected === 1 && stats.unexpected === 0 && stats.flaky === 0 && stats.skipped === 0
    && Array.isArray(report.errors) && report.errors.length === 0, 'Expected exactly one passing, non-flaky case and no diagnostics errors');
  const configProjects = report.config?.projects?.filter(p => p.name === project);
  requireProof(configProjects?.length === 1 && configProjects[0].retries === 0 && configProjects[0].repeatEach === 1, 'Expected canonical project with zero retries and no repeats');
  const tests = [];
  function visit(suite) {
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) tests.push({ spec, test });
    for (const child of suite.suites ?? []) visit(child);
  }
  for (const suite of report.suites ?? []) visit(suite);
  requireProof(tests.length === 1, 'Expected exactly one reported test');
  const [{ spec, test }] = tests;
  requireProof(spec.file === reportFile && spec.title === title && spec.ok === true && test.projectName === project
    && test.expectedStatus === 'passed' && test.status === 'expected' && test.results?.length === 1
    && test.results[0].status === 'passed' && test.results[0].retry === 0, 'Unexpected test, project or non-canonical attempt');
  const videos = test.results[0].attachments?.filter(attachment => attachment.name === 'video'
    && attachment.contentType === 'video/webm' && typeof attachment.path === 'string');
  requireProof(videos?.length === 1 && path.isAbsolute(videos[0].path), 'Missing original video attachment for the matched test');
  return videos[0].path;
}

function walk(root) {
  return readdirSync(root, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name)).sort();
}
function media(filename) {
  const bytes = readFileSync(filename);
  requireProof(bytes.length > 0, `Missing original content: ${filename}`);
  return { path: filename, bytes: bytes.length, sha256: hash(bytes) };
}

export function verifyChronology(recovered) {
  const events = recovered.evidence;
  const types = ['dungeon-veil-room-preparing', 'dungeon-veil-renderer-lost', 'dungeon-veil-room-ready'];
  const ready = events?.events?.[2];
  requireProof(events?.preparing === 1 && events.lost === 1 && events.ready === 1
    && events.events?.length === types.length && events.events.every((event, index) => event.type === types[index])
    && ready?.detail?.floor === 13 && ready.detail.recovered === true
    && /^1:13:[1-9][0-9]*x[1-9][0-9]*$/.test(ready.detail.key ?? ''),
  'Missing matching Room13 paint-key chronology with one prepare/lost/recovered-ready');
}

export function stageSuccess(directory, originals, identity) {
  const files = Object.entries(originals).map(([name, filename]) => {
    const stat = lstatSync(filename);
    requireProof(stat.isFile() && stat.size > 0, `Missing nonempty original evidence: ${name}`);
    return { name, filename, bytes: stat.size };
  });
  const originalBytes = files.reduce((total, f) => total + f.bytes, 0);
  requireProof(originalBytes <= maxSuccessBytes, 'Curated Room13 originals exceed the 100 MiB budget');
  const mediaEntries = files.map(({ name, filename, bytes }) => {
    const original = media(filename);
    requireProof(original.bytes === bytes, `Original changed while measuring: ${name}`);
    return { path: name, bytes, sha256: original.sha256 };
  });
  const result = JSON.stringify({ ...identity, maxSuccessBytes, originalBytes, evidence: mediaEntries }, null, 2) + '\n';
  requireProof(originalBytes + Buffer.byteLength(result) <= maxSuccessBytes,
    'Curated Room13 originals and manifest exceed the 100 MiB budget');
  mkdirSync(directory);
  for (const [index, { name, filename }] of files.entries()) {
    const destination = path.join(directory, name);
    copyFileSync(filename, destination);
    requireProof(digest(destination) === mediaEntries[index].sha256, `Curated evidence bytes changed: ${name}`);
  }
  writeFileSync(path.join(directory, 'result.json'), result);
}

function main() {
  const env = process.env;
  const [mode, exitCode] = process.argv.slice(2);
  const proof = path.join(env.RUNNER_TEMP, 'dungeon-veil-draft-room13');
  mkdirSync(proof, { recursive: true });
  function write(name, data) { writeFileSync(path.join(proof, name), JSON.stringify(data, null, 2) + '\n'); }
  try {
    if (mode === 'source') {
      const identity = verifySource(readJson(env.GITHUB_EVENT_PATH), env, git('rev-list', '--parents', '-n', '1', 'HEAD').split(' '));
      write('source.json', { ...identity, tree: git('rev-parse', 'HEAD^{tree}'), node: process.version,
        lockfile: digest('pnpm-lock.yaml'),
        spec: git('rev-parse', `HEAD:${game}/${file}`),
        config: git('rev-parse', `HEAD:${game}/playwright.complete-runtime.config.mjs`),
        publicTree: git('rev-parse', `HEAD:${game}/public`) });
    } else if (mode === 'build') {
      const source = readJson(path.join(proof, 'source.json'));
      requireProof(git('rev-parse', 'HEAD') === source.synthetic && digest('pnpm-lock.yaml') === source.lockfile, 'Build provenance changed');
      const require = createRequire(path.resolve(game, 'package.json'));
      const packageFile = require.resolve('@playwright/test/package.json');
      const fromTest = createRequire(packageFile);
      const fromPlaywright = createRequire(fromTest.resolve('playwright/package.json'));
      const registry = path.join(path.dirname(fromPlaywright.resolve('playwright-core/package.json')), 'browsers.json');
      const engines = readJson(registry).browsers.filter(browser =>
        ['chromium', 'chromium-headless-shell'].includes(browser.name));
      requireProof(readJson(packageFile).version === '1.55.0' && engines.length === 2
        && engines.every(browser => browser.revision === '1187' && browser.browserVersion === '140.0.7339.16'),
      'Unexpected Playwright Chromium registry');
      const executable = fromTest('playwright').chromium.executablePath();
      const browserVersion = execFileSync(executable, ['--version'], { encoding: 'utf8' }).trim();
      requireProof(browserVersion.includes('140.0.7339.16'), 'Installed Chromium does not match canonical version');
      const dist = `${game}/dist/public`;
      write('build.json', { source, pnpm: execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim(),
        browserVersion, engines, files: walk(dist).map(media) });
    } else if (mode === 'result') {
      const results = `${game}/test-results`;
      const report = `${results}/complete-runtime-results.json`;
      const source = readJson(path.join(proof, 'source.json'));
      const build = readJson(path.join(proof, 'build.json'));
      requireProof(git('rev-parse', 'HEAD') === source.synthetic && build.source?.synthetic === source.synthetic,
        'Evidence provenance changed');
      const reportVideo = verifyReport(readJson(report), exitCode, source.synthetic);
      const chronology = `${results}/complete-runtime-evidence/renderer-recovery-event-chronology-${project}.json`;
      const screenshot = `${results}/complete-runtime-evidence/webgl-recovered-hidden-hud-${project}.png`;
      verifyChronology(readJson(chronology));
      const videos = walk(results).filter(filename => filename.endsWith('/video.webm'));
      requireProof(videos.length === 1 && path.resolve(videos[0]) === reportVideo,
        'Expected one original video from the matched test attempt');
      stageSuccess(path.join(proof, 'success'), {
        'complete-runtime-results.json': report,
        'room13-recovery-chronology.json': chronology,
        'room13-recovered-hidden-hud.png': screenshot,
        'room13-recovery-video.webm': videos[0],
        'source.json': path.join(proof, 'source.json'),
        'build.json': path.join(proof, 'build.json'),
      }, { ok: true, project, file, title, source, chromium: build.browserVersion, exitCode: 0 });
    } else throw new Error('Expected source, build or result');
  } catch (error) {
    write(`${mode === 'source' || mode === 'build' ? mode : 'result'}-error.json`, { ok: false, mode, exitCode, error: error.message });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
