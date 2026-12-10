#!/usr/bin/env bash
set -euo pipefail

IFS=$'\n\t'

# Guards the stale-supervisor hand-off. The apply must never restart the
# supervisor inline (it runs under it); it queues a `restart-supervisor` job for
# the daily `df-jobs drain` instead, and only when the supervisor is stale.

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
LIB="${ROOT}/chezmoi/src/private_dot_local/lib/pitchfork-lifecycle.sh"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

pass() {
  printf 'PASS: %s\n' "$1"
}

setup() {
  HOME=$(mktemp -d)
  SHIMS="${HOME}/shims"
  CALLS="${HOME}/calls"
  mkdir -p "$SHIMS"
  cat >"${SHIMS}/pitchfork" <<'SH'
#!/usr/bin/env bash
case "$1" in
  list)
    if [ "${FAKE_STALE:-0}" = 1 ]; then
      printf 'supervisor 1.0.0 differs from supervisor version 2.0.0\n' >&2
    fi
    exit 0
    ;;
  *) exit 0 ;;
esac
SH
  cat >"${SHIMS}/df-jobs" <<'SH'
#!/usr/bin/env bash
case "$1" in
  list)
    if [ "${FAKE_QUEUED:-0}" = 1 ]; then
      printf '[{"kind":"restart-supervisor","state":"pending"}]\n'
    else
      printf '[]\n'
    fi
    ;;
  enqueue)
    shift
    printf '%s\n' "$*" >>"${CALLS}"
    printf 'job-1\n'
    ;;
esac
SH
  chmod +x "${SHIMS}/pitchfork" "${SHIMS}/df-jobs"
}

run_enqueue() {
  HOME="$HOME" PATH="${SHIMS}:${PATH}" \
    FAKE_STALE="${FAKE_STALE:-0}" FAKE_QUEUED="${FAKE_QUEUED:-0}" \
    CALLS="$CALLS" bash -c '
      cd "$HOME"
      source "$1"
      log_detail() { :; }
      log_warn() { :; }
      pf_enqueue_supervisor_restart desired other
    ' _ "$LIB"
}

case_in_sync() {
  setup
  FAKE_STALE=0 run_enqueue
  [ ! -f "$CALLS" ] || fail "in-sync supervisor queued a restart"
  rm -rf "$HOME"
  pass "an in-sync supervisor is not queued"
}

case_stale() {
  setup
  FAKE_STALE=1 run_enqueue
  [ "$(cat "$CALLS" 2>/dev/null)" = "restart-supervisor -- desired other" ] ||
    fail "stale supervisor was not queued exactly once"
  rm -rf "$HOME"
  pass "a stale supervisor is queued as a restart-supervisor job"
}

case_already_queued() {
  setup
  FAKE_STALE=1 FAKE_QUEUED=1 run_enqueue
  [ ! -f "$CALLS" ] || fail "duplicate restart job was queued"
  rm -rf "$HOME"
  pass "an existing pending restart job is not queued twice"
}

case_in_sync
case_stale
case_already_queued
