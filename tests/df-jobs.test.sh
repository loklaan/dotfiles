#!/usr/bin/env bash
# shellcheck disable=SC2016 # jq filters and shim bodies live in single quotes on purpose
set -euo pipefail

IFS=$'\n\t'

# Guards the deferred-job queue. A `restart-supervisor` job must never run
# inline: `pitchfork supervisor start --force` tears the supervisor down, and
# the drain itself is a supervised cron child. The handler is detached, so the
# drain returns before the teardown and the job survives a restart.
#
# Every case runs against its own DF_JOBS_DIR and a `pitchfork` shim earlier in
# PATH; nothing touches the real queue or supervisor.

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
JOBS="${ROOT}/chezmoi/src/private_dot_local/bin/executable_df-jobs"

TMP_DIRS=()

cleanup() {
  local d
  for d in ${TMP_DIRS[@]+"${TMP_DIRS[@]}"}; do
    rm -rf "$d"
  done
}
trap cleanup EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

pass() {
  printf 'PASS: %s\n' "$1"
}

new_dir() {
  local d
  d=$(mktemp -d)
  TMP_DIRS+=("$d")
  printf '%s\n' "$d"
}

file_mode() {
  if [ "$(uname -s)" = "Darwin" ]; then
    stat -f '%Lp' "$1" 2>/dev/null
  else
    stat -c '%a' "$1" 2>/dev/null
  fi
}

# Install a pitchfork shim. PF_MODE=stale reports a supervisor/CLI version
# mismatch on stderr (the stream the queue inspects); PF_MODE=current does not.
install_shims() {
  local dir=$1
  local shims="${dir}/shims"
  local calls="${dir}/calls"
  mkdir -p "$shims"
  : > "$calls"
  cat > "${shims}/pitchfork" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${CALLS:?}"
case "$1 ${2:-}" in
  "list ")
    printf 'global/x running\n' >&2
    if [ "${PF_MODE:-current}" = "stale" ]; then
      printf 'supervisor 1.0.0 differs from supervisor version 2.0.0\n' >&2
    fi
    exit 0
    ;;
  *) exit 0 ;;
esac
SH
  chmod +x "${shims}/pitchfork"
  printf '%s\n' "$shims"
}

call_count() {
  local calls=$1 pattern=$2
  grep -c "$pattern" "$calls" 2>/dev/null || true
}

wait_for_state() {
  local dir=$1 id=$2 state=$3 limit=${4:-200} i=0
  while [ "$i" -lt "$limit" ]; do
    if [ -f "${dir}/done/${id}.json" ] \
      && [ "$(jq -r '.state' "${dir}/done/${id}.json" 2>/dev/null || true)" = "$state" ]; then
      return 0
    fi
    sleep 0.1
    i=$((i + 1))
  done
  return 1
}

force_not_before_now() {
  local file=$1
  local tmp="${file}.tmp"
  jq '.notBefore = 0' "$file" > "$tmp"
  chmod 0600 "$tmp"
  mv "$tmp" "$file"
}

# ---------------------------------------------------------------------------

case_command_runs() {
  local dir out job_id log
  dir=$(new_dir)
  out="${dir}/out"

  cat > "${dir}/argv-dump" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$OUT"
SH
  chmod +x "${dir}/argv-dump"

  job_id=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command -- \
    "${dir}/argv-dump" "a b" "q'q" 'd"d' "")
  [ -n "$job_id" ] || fail "enqueue did not print a job id"
  [ -f "${dir}/pending/${job_id}.json" ] || fail "job was not queued as pending"

  DF_JOBS_DIR="$dir" OUT="$out" "$JOBS" drain

  [ -f "${dir}/done/${job_id}.json" ] || fail "command job did not finish"
  [ "$(jq -r '.state' "${dir}/done/${job_id}.json")" = "done" ] \
    || fail "command job state is not done"

  jq -e --arg exe "${dir}/argv-dump" --arg a "a b" --arg b "q'q" --arg c 'd"d' \
    '.argv == [$exe, $a, $b, $c, ""]' "${dir}/done/${job_id}.json" >/dev/null \
    || fail "argv was not preserved verbatim"

  {
    printf '%s\n' "a b" "q'q" 'd"d' ""
  } > "${dir}/expected"
  cmp -s "$out" "${dir}/expected" || fail "command did not receive the original argv"

  log="${dir}/logs/${job_id}.log"
  [ -f "$log" ] || fail "job log was not created"
  [ "$(file_mode "$log")" = "600" ] || fail "job log is not mode 0600"
  [ "$(file_mode "${dir}/logs")" = "700" ] || fail "logs dir is not mode 0700"
  [ "$(file_mode "${dir}/pending")" = "700" ] || fail "pending dir is not mode 0700"
  [ ! -e "${dir}/pending/${job_id}.json" ] || fail "finished job was left in pending"

  pass "a command job runs, finishes done, and keeps argv and permissions"
}

case_after_pid() {
  local dir sleeper job_id
  dir=$(new_dir)

  sleep 30 &
  sleeper=$!

  job_id=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command --after-pid "$sleeper" -- \
    /bin/sh -c 'touch "$OUT"')
  DF_JOBS_DIR="$dir" OUT="${dir}/out" "$JOBS" drain
  [ -f "${dir}/pending/${job_id}.json" ] || fail "after-pid job left pending prematurely"
  [ ! -e "${dir}/out" ] || fail "after-pid job ran while its pid was alive"

  kill "$sleeper" 2>/dev/null || true
  wait "$sleeper" 2>/dev/null || true

  DF_JOBS_DIR="$dir" OUT="${dir}/out" "$JOBS" drain
  [ -f "${dir}/done/${job_id}.json" ] || fail "after-pid job did not run once its pid died"
  [ -e "${dir}/out" ] || fail "after-pid job produced no output"

  pass "a job waits for after-pid and runs after that pid dies"
}

case_not_before() {
  local dir future past now
  dir=$(new_dir)
  now=$(date +%s)
  future=$((now + 3600))
  past=$((now - 10))

  local deferred ran
  deferred=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command --not-before "$future" -- \
    /bin/sh -c 'touch "$FUTURE_OUT"')
  ran=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command --not-before "$past" -- \
    /bin/sh -c 'touch "$PAST_OUT"')

  DF_JOBS_DIR="$dir" FUTURE_OUT="${dir}/future-out" PAST_OUT="${dir}/past-out" "$JOBS" drain

  [ -f "${dir}/pending/${deferred}.json" ] || fail "future not-before job ran early"
  [ ! -e "${dir}/future-out" ] || fail "future not-before job produced output"
  [ -f "${dir}/done/${ran}.json" ] || fail "past not-before job did not run"
  [ -e "${dir}/past-out" ] || fail "past not-before job produced no output"

  pass "not-before defers a future job and passes a past one"
}

case_failure_backoff() {
  local dir job_id file now
  dir=$(new_dir)
  job_id=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command -- /bin/sh -c 'exit 1')

  DF_JOBS_DIR="$dir" "$JOBS" drain

  file="${dir}/pending/${job_id}.json"
  [ -f "$file" ] || fail "failed job was not kept pending after the first attempt"
  [ "$(jq -r '.attempts' "$file")" = "1" ] || fail "first failure did not record attempts=1"
  [ "$(jq -r '.state' "$file")" = "pending" ] || fail "failed job state is not pending"
  [ "$(jq -r '.lastError' "$file")" = "exit 1" ] || fail "failure was not recorded"
  now=$(date +%s)
  [ "$(jq -r '.notBefore' "$file")" -gt "$now" ] || fail "backoff notBefore is not in the future"

  force_not_before_now "$file"
  DF_JOBS_DIR="$dir" "$JOBS" drain
  [ "$(jq -r '.attempts' "$file")" = "2" ] || fail "second failure did not record attempts=2"

  force_not_before_now "$file"
  DF_JOBS_DIR="$dir" "$JOBS" drain

  [ -f "${dir}/done/${job_id}.json" ] || fail "third failure did not finish the job"
  [ "$(jq -r '.state' "${dir}/done/${job_id}.json")" = "failed" ] \
    || fail "third failure did not mark the job failed"
  [ "$(jq -r '.attempts' "${dir}/done/${job_id}.json")" = "3" ] \
    || fail "failed job did not record three attempts"

  pass "a failing command retries with backoff and fails after three attempts"
}

case_restart_supervisor() {
  local dir shims calls start elapsed job_id
  dir=$(new_dir)
  shims=$(install_shims "$dir")
  calls="${dir}/calls"

  job_id=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue restart-supervisor -- df-skulk df-opencode-serve df-mcpproxy)

  start=$(date +%s)
  PF_MODE=stale CALLS="$calls" PATH="${shims}:${PATH}" DF_JOBS_DIR="$dir" "$JOBS" drain
  elapsed=$(( $(date +%s) - start ))
  [ "$elapsed" -lt 10 ] || fail "drain blocked for ${elapsed}s on a restart job"

  wait_for_state "$dir" "$job_id" "done" 200 \
    || fail "detached restart handler did not finish the job"
  [ "$(jq -r '.state' "${dir}/done/${job_id}.json")" = "done" ] \
    || fail "restart job did not end done"

  sleep 0.5
  [ "$(call_count "$calls" '^supervisor start --force$')" = "1" ] \
    || fail "supervisor start --force was not called exactly once"
  [ "$(call_count "$calls" '^start --quiet df-skulk$')" = "1" ] \
    || fail "df-skulk was not started after the restart"
  [ "$(call_count "$calls" '^start --quiet df-opencode-serve$')" = "1" ] \
    || fail "df-opencode-serve was not started after the restart"
  [ "$(call_count "$calls" '^start --quiet df-mcpproxy$')" = "1" ] \
    || fail "df-mcpproxy was not started after the restart"

  pass "a stale supervisor restarts from a detached handler without blocking drain"
}

case_supervisor_current() {
  local dir shims calls job_id
  dir=$(new_dir)
  shims=$(install_shims "$dir")
  calls="${dir}/calls"

  job_id=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue restart-supervisor -- df-skulk)
  PF_MODE=current CALLS="$calls" PATH="${shims}:${PATH}" DF_JOBS_DIR="$dir" "$JOBS" drain

  [ -f "${dir}/done/${job_id}.json" ] || fail "in-sync supervisor job was not finished"
  [ "$(jq -r '.state' "${dir}/done/${job_id}.json")" = "done" ] \
    || fail "in-sync supervisor job is not done"
  sleep 0.3
  [ "$(call_count "$calls" 'supervisor start')" = "0" ] \
    || fail "an in-sync supervisor was restarted"
  [ "$(call_count "$calls" '^start --quiet')" = "0" ] \
    || fail "an in-sync supervisor started daemons"

  pass "an in-sync supervisor finishes the job without restarting"
}

case_concurrent_drain() {
  local dir sleeper job_id rc
  dir=$(new_dir)

  job_id=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command -- /bin/sh -c 'touch "$OUT"')

  sleep 30 &
  sleeper=$!
  mkdir -p "${dir}/.lock"
  printf '%s\n' "$sleeper" > "${dir}/.lock/pid"

  rc=0
  DF_JOBS_DIR="$dir" OUT="${dir}/out" "$JOBS" drain 2>/dev/null || rc=$?
  [ "$rc" -eq 75 ] || fail "drain with a held lock exited ${rc}, expected 75"
  [ -f "${dir}/pending/${job_id}.json" ] || fail "locked drain ran a job"
  [ ! -e "${dir}/out" ] || fail "locked drain executed the command"

  kill "$sleeper" 2>/dev/null || true
  wait "$sleeper" 2>/dev/null || true
  rm -rf "${dir}/.lock"

  DF_JOBS_DIR="$dir" OUT="${dir}/out" "$JOBS" drain
  [ -f "${dir}/done/${job_id}.json" ] || fail "queue did not drain after the lock was released"

  pass "a concurrent drain exits 75 and does no work"
}

case_list_status_cancel() {
  local dir now done_one deferred listed status
  dir=$(new_dir)
  now=$(date +%s)

  done_one=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command -- /bin/sh -c 'true')
  deferred=$(DF_JOBS_DIR="$dir" "$JOBS" enqueue command --not-before "$((now + 3600))" -- \
    /bin/sh -c 'true')

  listed=$(DF_JOBS_DIR="$dir" "$JOBS" list)
  [ "$(printf '%s' "$listed" | jq 'length')" = "2" ] || fail "list did not return both jobs"
  [ "$(printf '%s' "$listed" | jq '[.[] | select(.state == "pending")] | length')" = "2" ] \
    || fail "list did not report both jobs pending"

  DF_JOBS_DIR="$dir" "$JOBS" cancel "$deferred" >/dev/null
  [ "$(jq -r '.state' "${dir}/done/${deferred}.json")" = "canceled" ] \
    || fail "cancel did not move the job to done as canceled"

  DF_JOBS_DIR="$dir" "$JOBS" drain

  status=$(DF_JOBS_DIR="$dir" "$JOBS" status)
  case "$status" in
    *"pending: 0"*) ;;
    *) fail "status did not report zero pending jobs: ${status}" ;;
  esac
  case "$status" in
    *"done: 2"*) ;;
    *) fail "status did not report two done jobs: ${status}" ;;
  esac

  [ "$(jq -r '.state' "${dir}/done/${done_one}.json")" = "done" ] \
    || fail "remaining job was not drained"

  pass "list, status and cancel report and change queue state"
}

case_bad_args() {
  local dir rc
  dir=$(new_dir)

  rc=0
  DF_JOBS_DIR="$dir" "$JOBS" enqueue command >/dev/null 2>&1 || rc=$?
  [ "$rc" -ne 0 ] || fail "enqueue command without argv succeeded"

  rc=0
  DF_JOBS_DIR="$dir" "$JOBS" enqueue restart-supervisor -- "bad/name" >/dev/null 2>&1 || rc=$?
  [ "$rc" -ne 0 ] || fail "restart-supervisor accepted an invalid daemon name"

  rc=0
  DF_JOBS_DIR="$dir" "$JOBS" cancel nope >/dev/null 2>&1 || rc=$?
  [ "$rc" -ne 0 ] || fail "cancel of a missing job succeeded"

  [ ! -d "${dir}/pending" ] || fail "rejected enqueue still created a queue"

  pass "bad arguments exit non-zero without touching the queue"
}

case_command_runs
case_after_pid
case_not_before
case_failure_backoff
case_restart_supervisor
case_supervisor_current
case_concurrent_drain
case_list_status_cancel
case_bad_args
