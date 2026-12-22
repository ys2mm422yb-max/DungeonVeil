#!/usr/bin/env bash
# Prototype only. Call within the existing Playwright job's single 55m envelope.
set -euo pipefail
: "${SELECTED_PRODUCT_SPECS:?}"
: "${BROWSER_PROJECT:?}"
: "${RUNNER_TEMP:?}"
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
chapter=tests/kaykit-chapter-evidence.spec.mjs
read -r -a specs <<<"$SELECTED_PRODUCT_SPECS"
matches=0
rest=()
for spec in "${specs[@]}"; do
  if [[ "$spec" == "$chapter" ]]; then matches=$((matches+1)); else rest+=("$spec"); fi
done
runner=(pnpm exec playwright test)
base=(--config=playwright.regression.config.mjs --project="$BROWSER_PROJECT")
if [[ "$BROWSER_PROJECT" != android-tablet-chromium || "$matches" -eq 0 ]]; then
  exec "${runner[@]}" "${specs[@]}" "${base[@]}"
fi
test "$matches" -eq 1
# Chapter-only adaptive selections already place the long case first.
if [[ "${#rest[@]}" -eq 0 ]]; then
  exec "${runner[@]}" "${specs[@]}" "${base[@]}"
fi
proof="$RUNNER_TEMP/product-partition-proof-$BROWSER_PROJECT"
stage="$proof/stage"
mkdir -p "$proof"
mkdir "$stage"
PLAYWRIGHT_JSON_OUTPUT_FILE="$proof/canonical.json" "${runner[@]}" "${specs[@]}" "${base[@]}" --list --reporter=json
# Optional provenance only: never changes either original invocation's result.
checkpoint_product() {
  local stage="$1" proof="${RUNNER_TEMP}/product-reuse-${BROWSER_PROJECT}"
  if [[ "${PRODUCT_REUSE_PREPARED:-}" == success ]] && (( SECONDS < 50 * 60 )); then
    timeout --signal=TERM --kill-after=2s 10s python3 "$GITHUB_WORKSPACE/.github/scripts/product-reuse/producer.py" checkpoint "$GITHUB_WORKSPACE" "$proof" "$stage" || {
      rm -f "$proof/build-$stage.json" || true
    }
  fi
}
checkpoint_product tablet-chapter-before
a=0
PLAYWRIGHT_JSON_OUTPUT_FILE="$proof/01-chapter.json" "${runner[@]}" "$chapter" "${base[@]}" || a=$?
checkpoint_product tablet-chapter-after
if [[ -d test-results ]]; then mv test-results "$stage/chapter-files"; fi
if [[ -d playwright-report ]]; then mv playwright-report "$stage/chapter-html"; fi
# This known per-invocation file is not a media collision. Preserve both originals.
if [[ -f "$stage/chapter-files/.last-run.json" ]]; then
  mv "$stage/chapter-files/.last-run.json" "$proof/chapter-last-run.json"
fi
checkpoint_product tablet-complement-before
b=0
# Record only effective launch inputs for the optional raw-source producer.
# Builtin-only, exclusive tiny files; inability to record never changes Playwright's exit.
if [[ "${PRODUCT_RAW_SOURCE_CLOCK:-}" == success ]]; then
  (umask 077; set -C
    printf '%s\0' 'product-raw-exec-v1' "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" "$GITHUB_SHA" "$GITHUB_EVENT_NAME" "$BROWSER_PROJECT" \
      "${DV_OFFLINE_FIXTURE+x}" "${DV_OFFLINE_FIXTURE-}" \
      "${DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE+x}" "${DUNGEON_VEIL_RUNTIME_MONITOR_NEGATIVE_PROBE-}" \
      "${CI-}" "${BASE_PATH-}" "${DUNGEON_VEIL_URL-}" "${PLAYWRIGHT_VERSION-}" "$SELECTED_PRODUCT_SPECS" \
      "$proof/02-rest.json" "${runner[@]}" "${rest[@]}" "${base[@]}" > "$proof/raw-source-execution.nul"
  ) || :
fi
PLAYWRIGHT_JSON_OUTPUT_FILE="$proof/02-rest.json" "${runner[@]}" "${rest[@]}" "${base[@]}" || b=$?
if (( b == 0 )) && [[ "${PRODUCT_RAW_SOURCE_CLOCK:-}" == success ]]; then
  (umask 077; set -C
    printf '%s\0' 'product-raw-exit-v1' "$GITHUB_RUN_ID" "$GITHUB_RUN_ATTEMPT" "$GITHUB_SHA" "$BROWSER_PROJECT" "$b" > "$proof/raw-source-exit.nul"
  ) || :
fi
checkpoint_product tablet-complement-after
mkdir -p test-results
if [[ -f test-results/.last-run.json ]]; then
  cp test-results/.last-run.json "$proof/complement-last-run.json"
fi
media=0
if [[ -d "$stage/chapter-files" ]]; then
  node "$here/restore-product-media.mjs" "$stage/chapter-files" test-results || media=$?
fi
if (( media )); then
  # The existing failure collector must retain the chapter's original bytes.
  # No colliding file is overwritten; this fallback is always a hard failure.
  test ! -e test-results/chapter-restore-failure
  mv "$stage/chapter-files" test-results/chapter-restore-failure
elif [[ -d "$stage/chapter-files" ]]; then
  mv "$stage/chapter-files" "$stage/restored-chapter-files"
fi
merged=0
node "$here/merge-product-parts.mjs" "$proof/canonical.json" "$proof/01-chapter.json" "$proof/02-rest.json" test-results/full-game-results.json || merged=$?
if (( a || b || media || merged )); then exit 1; fi
