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
    *"connect to bus"*|*"No medium found"*)
      # A container/Coder workspace has no user service manager, so the
      # supervisor cannot auto-start. Say so instead of silently succeeding.
      log_detail "No user service manager; Pitchfork starts on demand"
      return 0
      ;;
  esac
  log_warn "Could not register Pitchfork to start at login"
  log_warn_cont "$boot_err"
  return 1
}

# Queue a supervisor restart for the next `df-jobs drain`. The drain is a
# supervised Pitchfork cron run (daily, out of hours); restarting the
# supervisor inline would kill that run before the replacement starts. `df-jobs`
# owns the detached restart so the schedule stays one generic facility.
pf_enqueue_supervisor_restart() {
  pitchfork list 2>&1 >/dev/null | grep -q 'differs from supervisor version' ||
    return 0
  if df-jobs list 2>/dev/null | jq -e '
    any(.[];
      .kind == "restart-supervisor" and
      (.state == "pending" or .state == "running" or .state == "dispatched"))
  ' >/dev/null 2>&1; then
    log_detail "Pitchfork supervisor restart is already queued"
    return 0
  fi
  if df-jobs enqueue restart-supervisor -- "$@" >/dev/null 2>&1; then
    log_detail "Queued a Pitchfork supervisor restart for the next df-jobs drain"
  else
    log_warn "Could not queue the stale Pitchfork supervisor restart"
    log_warn_cont "Run: df-jobs enqueue restart-supervisor && df-jobs drain"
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
