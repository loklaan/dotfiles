#!/usr/bin/env bash

#|----------------------------------------------------------------------------|
#| Pitchfork Daemon Lifecycle                                                 |
#|                                                                            |
#| Helpers for run_onchange_after_install-056-pitchfork-daemons, which only    |
#| converges daemon state when the rendered Pitchfork config or a gate flips.  |
#| Running daemons restart themselves through `watch` (see                     |
#| private_dot_config/pitchfork/config.toml.tmpl). The script only renders     |
#| when pitchfork is on PATH, so these call `pitchfork` directly. Failures     |
#| exit non-zero so the run_onchange script is retried next apply.             |
#|                                                                            |
#| Requires bash-logging.sh to be sourced first (log_detail / log_warn).       |
#|----------------------------------------------------------------------------|

# Register the login service against [settings.boot] executable. `boot enable`
# rewrites an existing entry, which is what moves a service still pointing at
# an old pitchfork version. A container/Coder workspace has no user service
# manager ("Failed to connect to bus"); boot persistence does not apply there.
pf_boot_enable() {
  local boot_err
  if boot_err=$(pitchfork boot enable 2>&1); then
    log_detail "Registered Pitchfork to start at login"
    return 0
  fi
  case "$boot_err" in
    *"connect to bus"*|*"No medium found"*) return 0 ;;
  esac
  log_warn "Could not register Pitchfork to start at login"
  log_warn_cont "$boot_err"
  return 1
}

# Run a command in a new session so the supervisor teardown cannot reach it.
# `setsid` is Linux's; perl covers macOS (and most other systems).
pf_detach() {
  if command -v setsid >/dev/null 2>&1; then
    setsid -f "$@" </dev/null &
  elif command -v perl >/dev/null 2>&1; then
    perl -e 'use POSIX qw(setsid); setsid(); exec @ARGV or exit 127' -- "$@" \
      </dev/null &
  else
    nohup "$@" </dev/null &
  fi
}

# Restart the supervisor when it runs an older pitchfork than the CLI (after a
# mise bump). Daemons with boot_start come back with it. The CLI reports the
# mismatch on stderr.
#
# `pitchfork supervisor start --force` kills every daemon the supervisor owns.
# When apply runs under a supervised daemon (opencode serve is one), an inline
# restart kills the apply itself before the new supervisor starts, leaving no
# supervisor at all. Defer the restart to a detached watcher that waits for the
# apply to exit: every remaining script still runs, and the watcher survives
# the teardown because it owns a new session.
pf_restart_stale_supervisor() {
  pitchfork list 2>&1 >/dev/null | grep -q 'differs from supervisor version' ||
    return 0
  local log_dir="${HOME}/.cache/dotfiles/logs"
  local log="${log_dir}/pitchfork-supervisor-restart.log"
  local wait_pid="${PF_RESTART_WAIT_PID:-$PPID}"
  mkdir -p "$log_dir"
  # shellcheck disable=SC2016 # the watcher script expands its own positional args.
  if pf_detach bash -c '
    set -u
    umask 077
    parent=$1
    exec >>"$2" 2>&1
    waited=0
    while kill -0 "$parent" 2>/dev/null && [ "$waited" -lt 3600 ]; do
      sleep 1
      waited=$((waited + 1))
    done
    shift 2
    echo "restarting supervisor after apply ${parent} exited"
    pitchfork supervisor start --force || exit 1
    for daemon in "$@"; do
      pitchfork start --quiet "$daemon" || true
    done
  ' _ "$wait_pid" "$log" "$@" ; then
    log_detail "Scheduled a Pitchfork supervisor restart on the current version"
  else
    log_warn "Could not schedule the stale Pitchfork supervisor restart"
    log_warn_cont "Run: pitchfork supervisor start --force"
    return 1
  fi
}

# Start a daemon. A no-op when it is already running; auto-starts the
# supervisor.
pf_start() {
  local daemon="$1"
  if ! pitchfork start --quiet "$daemon" >/dev/null 2>&1; then
    log_warn "Failed to start ${daemon} — check: pitchfork logs ${daemon}"
    return 1
  fi
  log_detail "Ensured ${daemon} is running"
}

# Stop a daemon that a gate turned off. Pitchfork exits non-zero for a daemon
# that is no longer in its config, which is the normal case here, so this is
# best-effort and quiet.
pf_stop() {
  pitchfork stop "$1" >/dev/null 2>&1 || true
}
