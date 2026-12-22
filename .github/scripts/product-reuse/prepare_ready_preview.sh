#!/usr/bin/env bash
set -euo pipefail
proof="$RUNNER_TEMP/product-ready-$BROWSER_PROJECT"
export DV_SEAL_ENABLED=success DV_SEAL_NO_STOCK=1
export DV_SEAL_HELPER_DIR="$GITHUB_WORKSPACE/.github/scripts/product-reuse"
export DV_SEAL_PROOF_DIR="$proof/sealed-current"
export DV_SEAL_BUILD="$GITHUB_WORKSPACE/artifacts/dungeon-rpg/dist/public" DV_SEAL_APP="$GITHUB_WORKSPACE/artifacts/dungeon-rpg"
export DV_SEAL_FINGERPRINT_HELPER="$GITHUB_WORKSPACE/.github/scripts/fgr-reuse/fingerprint-tree.mjs"
export DV_SEAL_BUILD_DIGEST="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["buildDigest"])' "$proof/current.json")"
export DV_SEAL_INDEX_DIGEST="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["indexSha256"])' "$proof/current.json")"
export DV_SEAL_URL="$DUNGEON_VEIL_URL"
source "$DV_SEAL_HELPER_DIR/preview_gate.sh"
trap 'dv_stop_preview' EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
dv_start_preview /tmp/dungeon-veil-product-ready-preview.log pnpm --dir artifacts/dungeon-rpg exec vite preview --config vite.config.ts --host 127.0.0.1 --port 4173
test "$PREVIEW_SEALED" = 1
dv_test_started
curl --fail --silent --show-error --max-time 10 "$DUNGEON_VEIL_URL" -o "$proof/current-served-index.html"
cmp "$proof/current-served-index.html" artifacts/dungeon-rpg/dist/public/index.html
dv_test_finished
dv_after_preview
dv_stop_preview
test -s "$proof/sealed-current/expected.json"
python3 .github/scripts/product-reuse/assurance.py prepare "$GITHUB_WORKSPACE" "$proof" "$proof/sealed-current" "$proof/sealed-current/expected.json"
