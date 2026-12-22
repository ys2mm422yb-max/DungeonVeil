# Local integration template. Source from the existing stock preview shell.
# Caller sets BASE_PATH and DV_SEAL_* from independently verified exact contract.
# It must wait for this synchronous function BEFORE running Playwright.
# Existing stock readiness curl and trap 'kill "$PREVIEW_PID" || true' EXIT stay.
dv_start_preview() {
  local log="$1"; shift
  PREVIEW_PID=
  PREVIEW_SEALED=0
  PREVIEW_PROOF=
  PREVIEW_SESSION=
  PREVIEW_ARGV_DIGEST=
  PREVIEW_TEST_START_MONO=
  PREVIEW_TEST_END_MONO=
  PREVIEW_TEST_START_UTC=
  PREVIEW_TEST_END_UTC=
  if [[ "${DV_SEAL_ENABLED:-}" == success && -n "${DV_SEAL_HELPER_DIR:-}" && -n "${DV_SEAL_PROOF_DIR:-}" &&
        -n "${DV_SEAL_BUILD:-}" && -n "${DV_SEAL_FINGERPRINT_HELPER:-}" && -n "${DV_SEAL_BUILD_DIGEST:-}" &&
        -n "${DV_SEAL_INDEX_DIGEST:-}" && -n "${DV_SEAL_URL:-}" ]]; then
    local helper_dir="$DV_SEAL_HELPER_DIR"
    local proof="$DV_SEAL_PROOF_DIR"
    local session argv_digest
    argv_digest=$(python3 -c 'import sys,json,hashlib; print(hashlib.sha256(json.dumps(sys.argv[1:],separators=(",",":")).encode()).hexdigest())' "$@") || argv_digest=
    session=$(python3 -c 'import uuid; print(uuid.uuid4().hex)') || session=
    # Dedicated unique proof subdir, never the existing populated producer input dir.
    if [[ -n "$session" && -n "$argv_digest" && -n "${DV_SEAL_APP:-}" ]] && mkdir "$proof" &&
      timeout --signal=TERM --kill-after=2s 10s node "$helper_dir/audit_preview.mjs" "$DV_SEAL_APP" > "$proof/audit.json"; then
      python3 "$helper_dir/seal_preview.py" launch \
        --build "$DV_SEAL_BUILD" --helper "$DV_SEAL_FINGERPRINT_HELPER" --proof "$proof" \
        --digest "$DV_SEAL_BUILD_DIGEST" --index "$DV_SEAL_INDEX_DIGEST" \
        --session "$session" --url "$DV_SEAL_URL" --uid "$(id -u)" --gid "$(id -g)" \
        -- "$@" > "$log" 2>&1 &
      PREVIEW_PID=$!
      local optional_pid="$PREVIEW_PID" deadline=$((SECONDS+12))
      while [[ ! -s "$proof/ready.json" ]] && kill -0 "$optional_pid" 2>/dev/null && (( SECONDS < deadline )); do sleep .15; done
      if [[ -s "$proof/ready.json" ]] && kill -0 "$optional_pid" 2>/dev/null &&
        timeout --signal=TERM --kill-after=1s 4s python3 "$helper_dir/challenge_cli.py" "$proof" "$session" before > "$proof/before.json"; then
        PREVIEW_PID="$optional_pid"
        PREVIEW_SEALED=1
        PREVIEW_PROOF="$proof"
        PREVIEW_SESSION="$session"
        PREVIEW_ARGV_DIGEST="$argv_digest"
        return 0
      fi
      # Optional preview failed before ANY browser test. Stop it, then start exact
      # stock preview; no second Playwright invocation, no fake skip.
      dv_stop_preview
      rm -f "$proof/before.json" "$proof/after.json" "$proof/complete.json" || true
    fi
  fi
  if [[ "${DV_SEAL_NO_STOCK:-0}" == 1 ]]; then return 1; fi
  "$@" > "$log" 2>&1 &
  PREVIEW_PID=$!
}
# Reap exactly the launcher we own. Never discover/kill another listener.
dv_stop_preview() {
  local pid="${PREVIEW_PID:-}"
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    PREVIEW_PID=
  fi
}
# Existing stock shell must call these immediately surrounding the actual
# original test invocation, not the optional preview startup or proof step.
dv_test_started() {
  local t
  if [[ "${PREVIEW_SEALED:-0}" == 1 ]]; then
    t=$(python3 -c 'import time; print(time.monotonic_ns(),time.time_ns())') || t=
    read -r PREVIEW_TEST_START_MONO PREVIEW_TEST_START_UTC <<< "$t" || true
  fi
  return 0
}
dv_test_finished() {
  local t
  if [[ "${PREVIEW_SEALED:-0}" == 1 ]]; then
    t=$(python3 -c 'import time; print(time.monotonic_ns(),time.time_ns())') || t=
    read -r PREVIEW_TEST_END_MONO PREVIEW_TEST_END_UTC <<< "$t" || true
  fi
  return 0
}
dv_after_preview() {
  # Caller retains actual original Playwright/negative exit status. Never
  # override it based on optional proof results or rerun stock tests afterward.
  if [[ "${PREVIEW_SEALED:-0}" == 1 ]]; then
    if kill -0 "$PREVIEW_PID" 2>/dev/null &&
      timeout --signal=TERM --kill-after=1s 4s python3 "$DV_SEAL_HELPER_DIR/challenge_cli.py" "$PREVIEW_PROOF" "$PREVIEW_SESSION" after > "$PREVIEW_PROOF/after.json"; then
      python3 "$DV_SEAL_HELPER_DIR/verify_session.py" "$PREVIEW_PROOF"         "$DV_SEAL_BUILD_DIGEST" "$DV_SEAL_INDEX_DIGEST" "$PREVIEW_ARGV_DIGEST" "$PREVIEW_SESSION" "$DV_SEAL_URL" "$(id -u)" "$(id -g)" "$DV_SEAL_BUILD" "$PREVIEW_TEST_START_MONO" "$PREVIEW_TEST_END_MONO" "$PREVIEW_TEST_START_UTC" "$PREVIEW_TEST_END_UTC" > "$PREVIEW_PROOF/complete.json" || { rm -f "$PREVIEW_PROOF/complete.json" || true; }
    else
      rm -f "$PREVIEW_PROOF/after.json" "$PREVIEW_PROOF/complete.json" || true
    fi
  fi
  if [[ "${PREVIEW_SEALED:-0}" == 1 && -s "$PREVIEW_PROOF/complete.json" ]]; then
    python3 -c 'import json,sys; b,i,a,s,u,uid,gid,p,sm,em,su,eu=sys.argv[1:]; print(json.dumps({"buildDigest":b,"indexSha256":i,"argvDigest":a,"session":s,"url":u,"uid":int(uid),"gid":int(gid),"buildPath":p,"testStartedMonoNs":int(sm),"testEndedMonoNs":int(em),"testStartedUtcNs":int(su),"testEndedUtcNs":int(eu)},sort_keys=True,separators=(",",":")))'       "$DV_SEAL_BUILD_DIGEST" "$DV_SEAL_INDEX_DIGEST" "$PREVIEW_ARGV_DIGEST" "$PREVIEW_SESSION" "$DV_SEAL_URL" "$(id -u)" "$(id -g)" "$DV_SEAL_BUILD" "$PREVIEW_TEST_START_MONO" "$PREVIEW_TEST_END_MONO" "$PREVIEW_TEST_START_UTC" "$PREVIEW_TEST_END_UTC" > "$PREVIEW_PROOF/expected.json" || { rm -f "$PREVIEW_PROOF/expected.json" "$PREVIEW_PROOF/complete.json" || true; }
  fi
  return 0
}
