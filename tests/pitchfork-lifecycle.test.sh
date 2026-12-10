#!/usr/bin/env bash
set -euo pipefail

IFS=$'\n\t'

# Guards the deferred supervisor restart. `pitchfork supervisor start --force`
# kills every daemon the supervisor owns; an apply running under one of them
# (opencode serve) would die before the new supervisor starts. The helper must
# schedule the restart in a detached watcher that waits for the apply to exit.

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
LIB="${ROOT}/chezmoi/src/private_dot_local/lib/pitchfork-lifecycle.sh"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

pass() {
  printf 'PASS: %s\n' "$1"
}

wait_for() {
  local file=$1 pattern=$2 limit=${3:-100} i=0
  while [ "$i" -lt "$limit" ]; do
    if [ -f "$file" ] && grep -q "$pattern" "$file"; then return 0; fi
    sleep 0.1
    i=$((i + 1))
  done
  return 1
}

case_no_mismatch() {
  local home shims calls out
  home=$(mktemp -d)
  shims="${home}/shims"
  calls="${home}/calls"
  mkdir -p "$shims" "${home}/.cache/dotfiles/logs"
  cat >"${shims}/pitchfork" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${CALLS}"
case "$1" in
  list) printf 'global/x running\n' >&2; exit 0 ;;
  *) exit 0 ;;
esac
SH
  chmod +x "${shims}/pitchfork"
  out=$(
    HOME="$home" CALLS="$calls" PATH="${shims}:${PATH}" bash -c '
      source "$1"
      log_detail() { :; }
      log_warn() { :; }
      pf_restart_stale_supervisor
    ' _ "$LIB"
  )
  [ -z "$out" ] || fail "no-mismatch case produced output: ${out}"
  if [ -f "$calls" ] && grep -q 'supervisor' "$calls"; then
    fail "no-mismatch case restarted the supervisor"
  fi
  rm -rf "$home"
  pass "an in-sync supervisor is left alone"
}

case_deferred_restart() {
  local home shims calls log parent
  home=$(mktemp -d)
  shims="${home}/shims"
  calls="${home}/calls"
  log="${home}/.cache/dotfiles/logs/pitchfork-supervisor-restart.log"
  mkdir -p "$shims" "${home}/.cache/dotfiles/logs"
  cat >"${shims}/pitchfork" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${CALLS}"
case "$1" in
  list)
    printf 'global/x running\n' >&2
    printf 'supervisor 1.0.0 differs from supervisor version 2.0.0\n' >&2
    exit 0
    ;;
  *) exit 0 ;;
esac
SH
  chmod +x "${shims}/pitchfork"

  sleep 30 &
  parent=$!

  HOME="$home" CALLS="$calls" PF_RESTART_WAIT_PID="$parent" \
    PATH="${shims}:${PATH}" bash -c '
      source "$1"
      log_detail() { printf "DETAIL: %s\n" "$*"; }
      log_warn() { printf "WARN: %s\n" "$*"; }
      pf_restart_stale_supervisor desired other
    ' _ "$LIB" || fail "deferred restart was not scheduled"

  if [ -f "$calls" ] && grep -q 'supervisor start' "$calls"; then
    fail "restarted while the apply was still running"
  fi

  kill "$parent" 2>/dev/null || true
  wait "$parent" 2>/dev/null || true

  wait_for "$calls" 'supervisor start --force' 100 ||
    fail "detached watcher never restarted the supervisor"
  wait_for "$calls" '^start --quiet desired$' 100 ||
    fail "detached watcher did not start the first daemon"
  wait_for "$calls" '^start --quiet other$' 100 ||
    fail "detached watcher did not start the second daemon"
  wait_for "$log" 'restarting supervisor after apply' 100 ||
    fail "detached watcher did not log its restart"
  local perms
  perms=$(stat -c '%a' "$log" 2>/dev/null || stat -f '%Lp' "$log")
  [ "$perms" = "600" ] || fail "restart log is not mode 0600"

  rm -rf "$home"
  pass "a stale supervisor is restarted by a detached watcher after the apply"
}

case_no_mismatch
case_deferred_restart
