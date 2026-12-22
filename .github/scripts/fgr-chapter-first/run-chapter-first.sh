#!/usr/bin/env bash
# Caller enforces the one shared 65m timeout for discovery + both partitions.
set -euo pipefail
: "${BROWSER_PROJECT:?}"
: "${RUNNER_TEMP:?}"
[[ "$BROWSER_PROJECT" == android-tablet-chromium ]]
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
chapter=tests/kaykit-chapter-evidence.spec.mjs
grep_invert='rooms 1-50 produce stable visual evidence across the full run|full room visual evidence'
runner=(pnpm exec playwright test)
base=(--config=playwright.regression.config.mjs --project="$BROWSER_PROJECT")
proof="$RUNNER_TEMP/fgr-tablet-chapter-first-proof"
stage="$proof/stage"
mkdir "$proof"
mkdir "$stage"
PLAYWRIGHT_JSON_OUTPUT_FILE="$proof/canonical.json" "${runner[@]}" "${base[@]}" --grep-invert "$grep_invert" --list --reporter=json
a=0
PLAYWRIGHT_JSON_OUTPUT_FILE="$proof/01-chapter.json" "${runner[@]}" "$chapter" "${base[@]}" --grep-invert "$grep_invert" || a=$?
if [[ -d test-results ]]; then mv test-results "$stage/chapter-files"; fi
if [[ -d playwright-report ]]; then mv playwright-report "$stage/chapter-html"; fi
if [[ -f "$stage/chapter-files/.last-run.json" ]]; then mv "$stage/chapter-files/.last-run.json" "$proof/chapter-last-run.json"; fi
b=0
PLAYWRIGHT_JSON_OUTPUT_FILE="$proof/02-rest.json" "${runner[@]}" "${base[@]}" --grep-invert "$grep_invert|kaykit-chapter-evidence\.spec\.mjs" || b=$?
mkdir -p test-results
if [[ -f test-results/.last-run.json ]]; then cp test-results/.last-run.json "$proof/complement-last-run.json"; fi
media=0
if [[ -d "$stage/chapter-files" ]]; then
  node "$here/../product-chapter-first/restore-product-media.mjs" "$stage/chapter-files" test-results || media=$?
fi
if (( media )); then
  test ! -e test-results/chapter-restore-failure
  mv "$stage/chapter-files" test-results/chapter-restore-failure
elif [[ -d "$stage/chapter-files" ]]; then
  mv "$stage/chapter-files" "$stage/restored-chapter-files"
fi
merged=0
node "$here/merge-fgr-parts.mjs" "$proof/canonical.json" "$proof/01-chapter.json" "$proof/02-rest.json" test-results/full-game-results.json || merged=$?
if (( a || b || media || merged )); then exit 1; fi
