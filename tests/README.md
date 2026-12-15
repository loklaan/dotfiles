# Tests

Repo-level tests. Deliberately **not** under `chezmoi/src/` — anything there is a
chezmoi source file and would be deployed to every machine.

Run everything:

```bash
bash tests/tmux-resurrect-code-agents/liveness.test.sh
deno test -A --no-check tests/tmux-resurrect-code-agents/
deno test -A --no-check tests/session-topics/
bash tests/mcp-catalogue.test.sh
bash tests/checkout-sync.test.sh
bash tests/install-source-guard.test.sh
bash tests/skill-reconcile.test.sh
bash tests/df-jobs.test.sh
bash tests/pitchfork-lifecycle.test.sh
zsh tests/terminal-restore.test.zsh
(for test in tests/security-integrations/*.test.sh; do
  bash "$test" || exit
done)
deno test -A --no-check chezmoi/src/private_dot_local/bin/executable_cw
deno test -A --no-check chezmoi/src/private_dot_local/bin/executable_df-skills
```

## Security integrations

Run an individual suite with `bash tests/security-integrations/<name>.test.sh`.
These require Bash, chezmoi, jq and standard Unix utilities. The MCP protocol
suite requires Node, curl and the `mcpproxy` CLI; the `cw` suite requires Deno and
its pinned Effect dependencies.

| File | Covers |
|---|---|
| `secret-logging.test.sh` | Secret-output utilities, private logs, marker trust and hook fixtures |
| `mcpproxy-api-key-bootstrap.test.sh` | Fresh key seeding, existing-key preservation, private modes and boolean-only DEBUG probe |
| `mcpproxy-rotate-key.test.sh` | Headless rotation, atomic key/config update, client render, daemon restart, resumable phases, age/exposure checks, `--if-due` and secret-free output |
| `mcp-auth.test.sh` | Client template headers, private header file and a real isolated proxy rejecting missing/wrong credentials while accepting the test key |

Security fixtures never run `chezmoi apply` or `chezmoi init`. They render with
`chezmoi execute-template`, use synthetic credentials and private temporary
homes, and replace service managers or tool shims with PATH-prepended fakes. The
MCP suite starts an upstream-free proxy on a random loopback port, then stops it
and removes its scratch state. It does not contact the user's running proxy.

The `cw` in-file migrate tests cover private local archive creation and modes,
cleanup of a partially-created local directory, and the remote script's private
state creation/cleanup and bash syntax, using injected filesystem
implementations. They do not migrate real state. Run just these cases with:

```bash
deno test -A --filter migrate chezmoi/src/private_dot_local/bin/executable_cw
```

## MCP catalogue

`mcp-catalogue.test.sh` renders the MCPProxy config and every client projection
(OpenCode, Claude Desktop, Codex, and the plugin's `disabled_mcps`) for
darwin/linux × personal, the only profile that exists. Every client must get the
same lane set. It checks the catalogue conditions (pushbullet only when its token
resolves, and untrusted). A shim `bws` and a fake
`bws-get-or-empty` stand in for real secret resolution. It covers machine-local
`mcpServersLocal`/`mcpStdioServers` merging and conflicts. It checks the Codex
legacy-block migration and that re-rendering is stable, and that re-init carries
the local tables. It also checks that a seeded MCPProxy key reaches every client
and that a missing key fails closed.

## Skill reconcile

`skill-reconcile.test.sh` runs
`run_after_install-060-skills.sh.tmpl` (rendered first) against canned
`df-skills reconcile` envelopes from a shim. It pins the envelope contract: a
boundary's `healthy` is `true`, `false`, or `null`, and `null` means not
observed, which counts as healthy. Linux renders packages as `null` because it
builds no packs. A missing boundary or a non-boolean value is malformed. The
script runs under a temporary `HOME` with the real `jq` binary linked ahead of
any mise shim. `SKILL_RECONCILE_SCRIPT=<file>` runs it against another
revision.

## Terminal restore

`terminal-restore.test.zsh` guards the precmd hook in
`chezmoi/src/private_dot_config/private_zsh/init/terminal-restore.zsh`. It checks
which command lines trigger a restore (cw only when it attaches a terminal),
then runs the hook in panes of a private tmux server. A restore after a clean
exit must not move the cursor, even when an earlier full-screen app left a
saved cursor at the top. A restore after a dropped session must leave the
alternate screen and turn mouse reporting off. `TERM_RESTORE_HOOK=<file>` runs
it against another revision of the hook. The terminal checks are skipped when
`tmux` is not on `PATH`.
One-shot ssh commands (a remote command without `-t`) stay quiet.

## Session topics

`plugin.test.ts` guards the global `dotfiles:session-topics` title hook in
isolation with a mocked plugin context: plugin id and cleanup, existing-topic
match and canonical spelling, new-topic append and persistence, stored-mapping
reuse without reclassifying, fail-open classifier paths, both title-prompt
frames, and the global-safety rules. A project with no
`.opencode/session-topics.json` is left alone (no system part, no file or
directory created, no classifier call); a malformed file is never clobbered; a
valid empty list still classifies and writes. Like the tmux-resurrect plugin, it
runs under Deno with `--no-check` (see below).

## tmux-resurrect-code-agents

Three layers guarding the per-pane code-agent session state described by the
`LIVENESS CONTRACT` block in
`chezmoi/src/private_dot_local/lib/tmux-resurrect-code-agents/state-dir.sh`.

| File | Layer | Covers |
|---|---|---|
| `plugin.test.ts` | unit | The OpenCode 2 plugin definition in isolation: root-session filtering, claim contents, `session.deleted`, pane-ownership refusal, cleanup |
| `opencode-events.test.ts` | integration | A real `opencode serve`, asserting the V2 event payload shapes (`sessionID`, `parentID`) the plugin depends on |
| `liveness.test.sh` | unit | `tcsa_claim_is_live`, `tcsa_agent_pid`, and `save.sh`'s liveness gate |

### Why `--no-check`

The plugin is a plain `{ id, setup }` object with no runtime import, so it loads
under Deno exactly as OpenCode loads it. `--no-check` still keeps the harness
free of implicit-`any` noise around the hand-written context type.

To genuinely type-check the plugin against OpenCode's own declarations, borrow
OpenCode's `node_modules` and add the `@opencode/plugin` types:

```bash
T=$(mktemp -d)
ln -s ~/Library/Caches/opencode/node_modules "$T/node_modules"   # ~/.cache on Linux
cp chezmoi/src/private_dot_config/opencode/plugins/tmux-resurrect.ts "$T/plugin.ts"
cat > "$T/tsconfig.json" <<'JSON'
{"compilerOptions":{"strict":true,"noEmit":true,"module":"esnext","target":"esnext",
  "moduleResolution":"bundler","types":["node"],"skipLibCheck":true},"include":["plugin.ts"]}
JSON
(cd "$T" && bunx tsc -p tsconfig.json)
```

That resolves the real `Plugin`, `Event` and `Session` types and passes clean
under `strict` (add `@opencode/plugin` to the borrowed tree).

### Why the integration test exists

The original V1 implementation failed on **wrong beliefs about runtime
behaviour**, not type errors: that session events carry no session id, that
`session.updated` is never emitted, that `dispose` runs on exit. All three
type-check. All three would survive unit tests written against a hand-authored
fake payload, because the fake would encode the same misunderstanding. The V2
port keeps that layer: it asserts `session.created` carries `sessionID` and
`parentID`, and `session.deleted` carries `sessionID`.

`opencode-events.test.ts` is the only layer that can catch that class, so treat
a failure there as "OpenCode's contract moved", not as flakiness. It invokes no
model, so it costs nothing and needs no credentials.

It skips itself when `opencode` is not on `PATH`.

### Confirming the suite actually discriminates

`plugin.test.ts` honours a `TCSA_PLUGIN` override, so it can be pointed at an
older revision to prove it fails there:

```bash
git show <ref>:chezmoi/src/private_dot_config/opencode/plugins/tmux-resurrect.ts > /tmp/old.ts
TCSA_PLUGIN=/tmp/old.ts deno test -A --no-check tests/tmux-resurrect-code-agents/plugin.test.ts
```

Against the revision that preceded the liveness contract, 7 of 9 fail. The two
that pass are the two behaviours that were already correct.

## Install source guard

`install-source-guard.test.sh` runs the real `install.sh` with fake `mise`,
`chezmoi` and `df-setup` against throwaway git repos, in both file and piped
(`bash -s < install.sh`) modes with no TTY. It proves the source sync still
self-heals a diverged clone but refuses to `reset --hard` over tracked changes
or commits ahead of `origin/main`, naming the files and commit count.
`CONFIG_DISCARD_SOURCE_CHANGES=1` opts into discarding, and untracked files are
preserved either way.

## Skill lifecycle boundaries

`deno test -A --no-check chezmoi/src/private_dot_local/bin/executable_df-skills`
runs the in-file tests for the skills reconcile, packaging and export
boundaries. The filesystem cases skip unless read and write are granted. Pack
tests additionally skip unless `zip` and `unzip` are on `PATH`: only macOS
provisions `zip` and only macOS resolves `package: true`, so Linux exercises
every other boundary and never builds a pack. Archive fixtures set explicit
modes, so their lock digests do not depend on the ambient umask.

## Harness hazards

Both of these are silent-wrong-answer traps, not crashes:

- **Never truncate `PATH`** to simulate a missing binary. It changes which real
  binaries resolve everywhere else, so the harness ends up exercising something
  other than production behaviour. Put a shim **earlier** in `PATH` instead.
- **Do not casually override `HOME` or `XDG_DATA_HOME`.** mise resolves installs
  through these locations; changing them under a shim can trigger a reinstall
  or hang rather than exercise the intended tool. Security fixtures deliberately
  use isolated homes and must keep working tool resolution: preserve PATH and use
  resolved real binaries when shim behaviour would change. Never use a HOME
  override to sandbox `chezmoi init`; it can still overwrite the real machine
  config. `liveness.test.sh` redirects the snapshot directory through tmux's own
  `@resurrect-dir` option for this reason. `XDG_STATE_HOME` is safe for agent
  state, but mise stores its trusted-config set under it, so a per-case override
  de-trusts the repo's `.mise.toml` and every mise shim on PATH fails; resolve
  the real binary (as `liveness.test.sh` does for `jq`) before overriding it.

And per `.agents/rules/chezmoi-apply-safety.md`: **no test may run
`chezmoi apply`**. It writes rendered templates into `$HOME`, and templates
branch on `lookPath`, so an apply under a degraded environment silently renders
*different, wrong* files rather than failing.

## Deferred jobs

`df-jobs.test.sh` guards `chezmoi/src/private_dot_local/bin/executable_df-jobs`,
the on-disk queue of deferred maintenance commands. Each case uses its own
`DF_JOBS_DIR` and a `pitchfork` shim earlier in `PATH`, so it never touches the
real queue or supervisor. It covers argv preservation (spaces, quotes, empty
arguments), 0600 logs and 0700 state dirs, `--after-pid` and `--not-before`
eligibility, the three-attempt failure backoff, and the locked-drain exit 75.
The restart case proves `drain` returns before the supervisor teardown: the
detached handler is the only caller of `pitchfork supervisor start --force`, it
calls it exactly once, and the job ends `done`; an in-sync supervisor finishes
the job without calling start at all. `command` jobs are at-least-once: a crash
between execution and the state write re-runs them.

Newer guarantees, each with its own case:

- **`--timeout SECONDS`** — command jobs may carry a per-job limit, stored as
  `timeout` in the job JSON (null when unset). Execution is wrapped in
  `timeout`/`gtimeout` with a ten-second `SIGKILL` grace after `SIGTERM`, so a
  job that ignores `TERM` still cannot stall the drain. A timeout exit (124)
  records `timed out after Ns` and follows the normal three-attempt backoff. On
  a machine with neither binary the command runs untimed and the log says so;
  the test skips (it does not pretend to pass) in that case. Invalid values —
  non-numeric, zero, or `--timeout` on a `restart-supervisor` job — are
  rejected before the queue is touched.
- **Retention** — every `drain` prunes `done/` jobs whose `finishedAt` is older
  than `DF_JOBS_RETENTION_DAYS` (default 30) together with
  `logs/<id>.log`. It runs under the drain lock, falls back to the file mtime
  when `finishedAt` is missing, and leaves a file alone when neither is
  readable. The case pins an old job plus a timestamp-less one to show the
  first is removed and the second is kept.
- **`--unique`** — when a matching job is already pending/running/dispatched,
  `enqueue` prints that job's id and exits 0 without writing a file. `command`
  jobs compare kind *and* exact argv; `restart-supervisor` compares kind only,
  since any supervisor restart supersedes another. The check is deliberately
  lock-free (best effort) so `enqueue` never blocks behind a long drain, which
  matches the queue's at-least-once posture. The restart case still enqueues
  without `--unique`; duplicate suppression for the lifecycle hook lives in
  `pitchfork-lifecycle.test.sh`.

The drain schedule itself is data: `config.toml.tmpl` renders
`cron.schedule` from `dig "jobsCron" "0 0 3 * * *" .`, so machine-local chezmoi
data can stagger boxes without editing the template.

## Pitchfork lifecycle

`pitchfork-lifecycle.test.sh` guards the stale-supervisor hand-off. After a
pitchfork bump the supervisor runs an older binary than the CLI; restarting it
inline kills every daemon it owns, including the apply itself when the apply runs
under `opencode serve`. The apply only enqueues a `restart-supervisor` job for the
daily `df-jobs` cron drain, and never queues a duplicate while one is pending.
