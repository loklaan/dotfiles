# Deferred Jobs

`df-jobs` is the deferred-maintenance queue. Work that must not run inside a
`chezmoi apply` (or must survive one) is recorded as a job and drained later by
Pitchfork's native cron.

## Shape

- State: `~/.local/state/dotfiles/jobs/{pending,running,done,logs}/`, one JSON
  file per job, directories `0700`, files `0600`.
- Drain: the `global/df-jobs` Pitchfork daemon runs `df-jobs drain` daily at
  03:00 supervisor-local time (`cron = "0 0 3 * * *"`, `retrigger = "finish"`,
  `oneshot = true`). It is discovered from the rendered global Pitchfork
  config; no `boot_start` or manual start is needed.
- Eligibility: `afterPid` must be dead and `notBefore` must have passed.
- Locking: one drain at a time; an overlapping drain exits 75. A lock whose
  recorded PID is dead is reclaimed.
- No always-on worker: the cron run exits after draining.

## Commands

```sh
df-jobs enqueue command -- <argv...> [--after-pid PID] [--not-before EPOCH]
df-jobs enqueue restart-supervisor
df-jobs drain
df-jobs list | status
df-jobs cancel <id>
```

`command` runs argv directly (no shell) with stdin `/dev/null` and cwd `$HOME`,
logging to `logs/<id>.log`. It is at-least-once: a crash between execution and
the state write re-runs it on the next drain. Failures retry up to three times
with a growing `notBefore` backoff, then finish `failed`.

## Why `restart-supervisor` detaches

A cron run is a supervised Pitchfork child. `pitchfork supervisor start --force`
tears down every daemon, including that run, so performing the restart inline
kills the caller before the replacement supervisor starts. The handler is
therefore dispatched into a new session (`setsid`, with a `perl` fallback); it
waits for the old supervisor to come back, records `done`, and retries on the
next drain if the supervisor does not return. Idempotent: if the supervisor is
already current, the job finishes without restarting.

Arguments after `--` name the daemons to start once the new supervisor is up.
A normal `pitchfork supervisor start` does not start `boot_start` daemons (that
is boot-mode only), so the handler starts them explicitly and retries each up to
three times before requeueing the job.

The apply script only enqueues the job when `pitchfork list` reports a version
mismatch, and never queues a duplicate while one is pending/running/dispatched.
