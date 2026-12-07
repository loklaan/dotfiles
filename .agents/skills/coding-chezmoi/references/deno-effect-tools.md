# Deno + Effect Tools

Single-file Deno + Effect v4 tools for this dotfiles repo. Every tool follows
the pattern established in `executable_notify` — the canonical reference. It is
the one tool that exercises the whole stack in one file: an `effect/cli` command
with a subcommand, a `Context.Service`, `Config` with `Redacted`, a
`Schema.TaggedError`, an MCP stdio server, subprocess dispatch, and the in-file
test suite.

(`executable_pushbullet-mcp` is NOT the reference — it is a 14-line bash stub
that `exec notify mcp "$@"` so mcpproxy can inject the token via its own env
block.)

For the copy-paste starting point, see:
[deno-effect-tool.template.ts](deno-effect-tool.template.ts)

For the Effect v4 deep dive (module docs, migration guides, annotated examples):
[lochy:coding:effect-ts v4-patterns](~/.agents/skills/lochy:coding:effect-ts/references/v4-patterns.md)

---

## 1. Shebang + Permissions

```bash
#!/usr/bin/env -S DENO_NO_PACKAGE_JSON=1 deno run --allow-net=api.example.com --allow-env
```

- `-S` splits the argument string so multiple `--allow-*` flags work in a
  shebang
- `DENO_NO_PACKAGE_JSON=1` prevents caller-cwd `package.json` settings from
  changing global dotfile CLI execution; Deno config still comes from the tool's
  `deno.json`
- Permissions are declared **inline** — no separate `deno.json`
- Invoke Deno directly in the shebang. Runtime contexts must put
  `~/.local/share/mise/shims` on `PATH`, so `deno` still resolves to the
  mise-managed version without coupling global tools to the caller cwd's
  `.mise.toml` trust state.
- **A tool that spawns through `ChildProcessSpawner` takes unscoped
  `--allow-run` plus `--no-prompt`:**
  ```bash
  #!/usr/bin/env -S DENO_NO_PACKAGE_JSON=1 deno run -q --no-prompt --allow-run --allow-read --allow-env
  ```
  Effect's Node spawner starts every child in its own process group (`detached`
  defaults to true off Windows) and manages that group with
  `process.kill(-pgid, signal)`: SIGTERM then SIGKILL on interrupt or timeout, a
  straggler sweep after a clean exit, a group SIGTERM after a failed exit. Deno
  2.9.5 permits a negative-pid `process.kill` / `Deno.kill` ONLY under unscoped
  `--allow-run`. A named allowlist, even one containing `kill`, denies it. The
  spawner then falls back to killing only the direct child, so grandchildren are
  orphaned. Because the child's group is not the terminal's foreground group,
  terminal Ctrl-C never reaches them either.
- **This does not widen the real trust boundary.** Per the
  [Deno security model](https://docs.deno.com/runtime/fundamentals/security/),
  any `--allow-run` bypasses the sandbox: a subprocess runs with the user's full
  privileges, not the Deno grant. These tools also hold blanket `--allow-env`
  and `--allow-read`, and often `--allow-write` over `$HOME`, where their
  allowlisted binaries live. A named allowlist only limited which binaries they
  launch directly. Treat every tool with `--allow-run` as `--allow-all` when you
  review it.
- `--no-prompt` keeps a missing grant a fast `NotCapable` failure. Without it,
  an unattended run on a TTY hangs on a permission prompt.
- Keep a scoped `--allow-run=<bins>` only for tools that never use
  `ChildProcessSpawner`, such as `notify`, which uses raw `Deno.Command` with no
  process-group management. `df-effect-v4-reference` is also exempt: it
  relaunches itself with per-operation grants, so its narrow first-stage grant
  is the design.
- Deno version: **2.9.8** (pinned in
  `chezmoi/src/private_dot_config/mise/config.toml` and its `mise.lock`)
- Minimal grants: only add permissions the tool actually uses

---

## 2. Effect v4 Imports

```typescript
import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Logger,
  Redacted,
  Schedule,
  Schema,
} from "npm:effect@4.1.7";

// Filesystem + path (top-level-safe):
import { FileSystem } from "npm:effect@4.1.7/FileSystem";
import { Path } from "npm:effect@4.1.7/Path";

// CLI (top-level-safe):
import { Command, Flag } from "npm:effect@4.1.7/cli";

// Area sub-paths (MCP, HTTP); their APIs are tagged @stability unstable:
import { McpServer, Tool, Toolkit } from "npm:effect@4.1.7/ai";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "npm:effect@4.1.7/http";

// Node runtime — DYNAMIC SUBMODULE IMPORTS ONLY (see below):
// const NodeRuntime = await import("npm:@effect/platform-node@4.1.7/NodeRuntime");
// const NodeServices = await import("npm:@effect/platform-node@4.1.7/NodeServices");
```

**Pin**: `npm:effect@4.1.7` + `npm:@effect/platform-node@4.1.7` — every tool in
this repo pins the **same** exact version. The Effect packages share one version
number, so a mixed tree (one tool on `4.0.0`, another on `4.0.1`) is unsupported
and produces an inconsistent lock.

v4 is **stable** from `4.0.0`. Bump to the newest stable release, which
`npm view effect dist-tags` reports under `latest`. The `rc` and `beta` tags
still name superseded `4.0.0` prereleases and must NOT be used. Confirm that the
target exists for **both** pinned packages before you bump, because a release
can land unevenly: `@effect/platform-node-shared@4.0.1` shipped first,
`effect@4.0.1` followed three hours later, and `@effect/platform-node@4.0.1` was
still unpublished after that.

**Why the same version matters (the peer-dependency warning).**
`@effect/platform-node@X` declares `@effect/platform-node-shared: "^X"` — a
_caret_. Left unpinned that caret can float to a newer published release, which
then demands `effect@^<newer>` as a peer; the floated peer no longer matches the
`effect@X` you pinned, so Deno prints a peer-dependency warning. (When `X`
already _is_ the newest release the caret has nowhere to float, so the warning
hides — until the next one ships and it silently returns.)

**The fix — one canonical config at the repo root, projected to runtime, with a
frozen lockfile.** The repo root holds the canonical `deno.json` (flat
`compilerOptions`, no `workspace` key, a `lock` object — see "Frozen lockfile"
below) and `tsconfig.json` (editor shim for TS servers that do not read Deno
config). These are the single control plane — the files you edit, and what
drives the IDE when the repo is opened at root.

The runtime copies in `chezmoi/src/private_dot_local/bin/` are chezmoi `.tmpl`
re-projections of those root files, deploying to `~/.local/bin/`:

- `deno.json.tmpl` projects the root `deno.json`'s `compilerOptions` **and** its
  `lock` object (`include "../deno.json" | fromJson | dig ...`). It must NOT
  carry a `workspace` key — a workspace member key at a leaf dir makes Deno
  hard-error trying to resolve the member path.
- `tsconfig.json.tmpl` `include "../tsconfig.json"` verbatim.

`include` reaches the repo root via `../../` because the chezmoi source root is
`chezmoi/src/` (set by `.chezmoiroot`), two levels below the repo root where the
canonical files live. Do **not** add `nodeModulesDir` (we keep the
no-`node_modules` convention). Do **not** edit the member `.tmpl` outputs or the
deployed `~/.local/bin/*` files directly — change the root canonical files only.

**Frozen lockfile — by design.** We **keep** a committed `deno.lock` and run it
**frozen** so Deno reads it but never rewrites it. The freeze lives in one
place: the root `deno.json` carries
`"lock": { "path": "./deno.lock", "frozen": true }`, and `deno.json.tmpl`
projects that whole `lock` object into `~/.local/bin/deno.json` (the
`"./deno.lock"` path is relative to the config file, so at runtime it resolves
to `~/.local/bin/deno.lock`). Tools pin **exact** specifiers
(`npm:effect@4.1.7`, never a range), so the lock is small and stable.

Why frozen and not "no lock": an _unfrozen_ `deno.lock` is auto-rewritten on
every run (a union of every version Deno has ever resolved in that cwd, pulled
from its registry metadata cache + `dep_analysis_cache_v2`), which races
chezmoi's "did this file change since I wrote it?" tracking and shows up as a
persistent `MM` on `~/.local/bin/deno.lock` that can stall `mise run update`.
`frozen: true` removes Deno's write trigger entirely while still verifying
integrity, so chezmoi's managed copy stays byte-stable — no race.

> **Freeze only honours the nested object form.** With the pinned Deno 2.9.5,
> `deno run` reads the freeze from `"lock": { "frozen": true }` ONLY. The flat
> `"frozen": true` top-level key and the `DENO_FROZEN` env var are silently
> ignored for `deno run` (verified empirically — both let the lock get
> rewritten). Do not "simplify" the config to the flat form.

**Exemption — `transcribe`.** Its shebang passes `--no-lock`. It lazily imports
`npm:@huggingface/transformers@^4` via a **runtime-assembled** specifier that is
deliberately opaque to Deno's graph analyzer (see its source comment), so the
dep is never in the lock. Under a frozen lock, that unlocked dynamic import
would crash at runtime (Deno refuses to add to a frozen lock and throws).
`--no-lock` makes `transcribe` ignore the lock entirely — it neither reads nor
writes it — so it resolves transformers at runtime without erroring and without
touching the managed `deno.lock`. (`--frozen=false` would NOT work here: it lets
the tool _rewrite_ the lock, reintroducing the exact `MM` race.) `transcribe` is
macbook-only and carries a heavy ML tree; keeping it out of the shared lock
avoids bloating the lock every lightweight `df-*` tool reads.

The cost of `--no-lock`: nothing holds `transcribe`'s transitive tree, so a new
upstream release reaches it first. When `4.0.0` shipped, the `4.0.0-rc.117`
build resolved `@effect/platform-node-shared@4.0.0` against
`effect@4.0.0-rc.117` and died at startup with `ERR_MODULE_NOT_FOUND`. Bump it
with the other tools, and smoke-test it with an empty cache:
`DENO_DIR=$(mktemp -d) transcribe --help`.

**Ritual when bumping Effect (or any pinned dep).** The freeze is intentional
friction: a normal run will NOT update the lock, so bumping is a deliberate,
three-part act.

1. Confirm the target and read what moved. `npm view effect@<new> version` and
   `npm view @effect/platform-node@<new> version` must both print `<new>`, and
   both releases must be over 24 hours old (`npm view effect time --json`). Deno
   2.9.5 ignores npm releases younger than that by default, so an exact pin on a
   newer one fails with "newer than the specified minimum dependency date". Then
   read the `effect` changelog between the two versions for moved or removed
   entry points: `4.0.0` removed every `effect/unstable/*` path, and those
   modules now import from `effect/<area>` (`effect/cli`, `effect/process`,
   `effect/http`, `effect/ai`).

   > **`deno check` does not catch a removed npm subpath.** `effect` exports a
   > `./*` pattern, so `npm:effect@4.1.7/unstable/cli` still resolves — to a
   > file that does not exist — and type-checks as `any`. Only running the code
   > fails. Run every tool's tests and `--help` after a bump.

2. Rewrite the import specifiers to the new version in lock-step — miss one and
   you get a mixed tree. Search `.agents/` too, not just the tools: this
   reference file and `deno-effect-tool.template.ts` carry pins as well, and a
   stale pin in the docs seeds the next tool with the wrong version. Rewrite
   **only** `npm:` specifiers (`perl -pi` works on macOS and Linux alike):
   ```bash
   # in zsh, unquoted $(...) does NOT word-split — pipe into a read loop:
   grep -rlE 'npm:(effect|@effect/platform-node)@<old>' chezmoi/src/ .agents/ |
     while IFS= read -r f; do
       perl -pi -e 's#(npm:(?:effect|\@effect/platform-node))\@\Q<old>\E(?=[/"`])#$1\@<new>#g' "$f"
     done
   grep -rnF '<old>' chezmoi/src/ .agents/   # every remaining hit is a claim or a record
   ```
   Review each remaining hit by hand. A `verified against effect@<old>` comment
   or a "verified for Effect `<old>`" claim moves only after the checks below
   pass at `<new>`, and an incident note keeps its version. The rewrite skips
   the Effect v4 reference on purpose: its `EFFECT_VERSION` is not an import and
   moves only with the rest of that pin (see "Moving the Effect v4 reference").
   It also skips the OpenCode TUI plugin package, which pins `effect` in a
   `package.json` and `bun.lock`; bump those with the update-deps skill's
   "OpenCode TUI plugin package" procedure.
3. Regenerate the lock **from scratch**, with the freeze lifted for that one
   command (the config stays frozen; you only override per-invocation). An
   incremental `deno cache` keeps the old version's entries and re-resolves them
   against the new peers, so drop the lock first:
   ```bash
   rm deno.lock
   deno cache --frozen=false --config deno.json <every tool with a unique specifier>
   # then confirm every @effect/* key carries <new>, and commit deno.lock
   jq -r '.npm | keys[]' deno.lock | grep effect
   ```
   A from-scratch regen also re-resolves every ranged dependency to the newest
   version it allows (`jsr:@std/yaml@^1`, and `undici`, `ws` and `redis` under
   `@effect/platform-node`), so read the lock diff before you commit. The same
   24-hour minimum dependency age applies to those ranges: a fresh regen can
   lock an older patch than `npm view` shows, and a later regen can float to one
   that was too new before. The `jq` check catches both.

   **A from-scratch regen must cache every tool holding a unique specifier**,
   not just one. The lock is a union: drop it and cache only `executable_cw` and
   you silently lose `jsr:@std/yaml@1` (only `check-runtimes` and `df-skills`
   import it), and those tools then die at startup with
   `The lockfile is out of date`. Enumerate the distinct specifiers first, and
   exclude `transcribe` (it runs `--no-lock` by design — see the exemption
   above):
   ```bash
   grep -rhoE '(npm:|jsr:)[^"]+' chezmoi/src/private_dot_local/bin/ chezmoi/src/private_dot_local/lib/ | sort -u
   ```

**What the `4.1.7` bump moved under these tools** (all caught by running code,
none by `deno check`):

- `effect/Crypto` is removed. Use the family services in `effect/crypto`:
  `Digest.Digest` with `Digest.sha256` and `digestHex`/`digest`, and
  `SecureRandom.SecureRandom` with `uuidV4()` (formerly `Crypto.Crypto.digest`
  returning a hash with `.toHex()`, and `randomUUIDv4`). Neither is in
  `NodeServices.layer` any more — provide `NodeCrypto.layerDigest` or
  `NodeCrypto.layer` from the dynamic platform-node import.
- `File.Info.dev` is `bigint`, so noop/test `FileSystem` stat stubs need `1n`.
- `Terminal.make` now requires a `size` queue effect; a test stub can use a
  dying effect, as `readInput` already does.
- `ChildProcess` args are command-line words, so a value can be a string or a
  `Redacted` string. Template commands now reject shell syntax (`|`, `$VAR`,
  `*`) with a `CommandLineError`. This repo uses the tuple form only.
- `effect/cli` reads `NO_COLOR`, `FORCE_COLOR` and `TERM` through `process.env`
  when `TerminalCapabilities` defaults (see §4); narrow `--allow-env` grants and
  zero-permission CLI tests must account for it.

**Moving the Effect v4 reference.** `executable_df-effect-v4-reference` pins the
upstream source archive by commit, so its four constants move together:

1. `EFFECT_VERSION` is `<new>`, and `EFFECT_COMMIT` is the commit that
   `gh api repos/Effect-TS/effect/git/ref/tags/effect@<new>` reports (its `type`
   must be `commit`).
2. `ARCHIVE_SHA256` is the SHA-256 of that commit's archive:
   `curl -fsSL https://codeload.github.com/Effect-TS/effect/tar.gz/<commit> | shasum -a 256`.
3. `EXPECTED_INVENTORY_DIGEST` is the `contentDigest` a fresh install records. A
   fresh install does not check this constant, so install the new pin into a
   disposable root and read the value back. The root's parent must be a physical
   path, so resolve `/var` to `/private/var` on macOS:
   ```bash
   root=$(cd "$(mktemp -d)" && pwd -P)/reference
   EFFECT_V4_REFERENCE_ROOT=$root deno run --no-prompt \
     --allow-env=HOME,MISE_DATA_DIR,EFFECT_V4_REFERENCE_ROOT,DF_EFFECT_V4_OPERATION \
     --allow-run=deno chezmoi/src/private_dot_local/bin/executable_df-effect-v4-reference install
   jq -r .contentDigest "$root/current/.effect-v4-reference.json"
   ```
   Run the same command with `remove` to clean up.
4. Copy the version, commit and archive SHA-256 into the check-refs
   `effect-v4-docs.md` (its contract and the `gh api` tag command), and the
   version and commit into `lochy:coding:effect-ts/SKILL.md` and its
   `references/v4-patterns.md`. Then run the helper's integration tests (the
   command is in its test header).

Verify the bump landed before trusting it — typecheck every tool, then run the
in-file tests, both of which must be clean with the frozen lock in place:

```bash
deno check --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>
deno test  --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>   # zero flags
```

Zero Deno permission flags prove that test code needs no runtime capabilities;
they do not prove that dependency resolution stayed offline. With Deno 2.9.5,
deny networking at the OS boundary while keeping the Deno command
permission-free:

```bash
# macOS
sandbox-exec -p '(version 1) (deny network*) (allow default)' \
  deno test --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>

# Linux (util-linux; requires unprivileged user namespaces)
unshare --user --map-root-user --net \
  deno test --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>
```

Both commands deny network access before Deno resolves the module graph. A warm
cache passes; a missing dependency fails instead of being downloaded. If Linux
disables unprivileged user namespaces, run the same zero-permission Deno command
in an existing container or CI sandbox with networking disabled.

`.tmpl` tools cannot be checked in place — Go template syntax is not valid TS.
Render them into a mirror of the deployed layout first, so their `../lib/*.ts`
imports still resolve:

```bash
mkdir -p /tmp/chk/bin /tmp/chk/lib
cp chezmoi/src/private_dot_local/lib/*.ts /tmp/chk/lib/
cp deno.json deno.lock /tmp/chk/
chezmoi cat ~/.local/bin/df-setup > /tmp/chk/bin/df-setup
deno check --config /tmp/chk/deno.json /tmp/chk/bin/df-setup
```

`deno outdated --update` does NOT apply here — it rewrites semver _ranges_ in a
`deno.json` import map, and these tools use exact specifiers with no import map.
The `grep` lock-step edit above is the update path.

To purge a stale resolution from a box's deno cache (e.g. after a bump leaves
old registry metadata behind), clear the registry metadata AND the analysis DB —
the tarball dir alone is not enough:

```bash
rm -rf ~/.cache/deno/npm/registry.npmjs.org/effect \
       ~/.cache/deno/npm/registry.npmjs.org/@effect \
       ~/.cache/deno/dep_analysis_cache_v2*
```

**Dynamic import rule**: keep `@effect/platform-node` runtime imports inside
`if (import.meta.main)` so `deno test` does not initialize the live runtime.
Import submodules rather than the package index so the cluster configuration
module cannot enumerate `process.env` at module load:

```typescript
if (import.meta.main) {
  const NodeRuntime = await import(
    "npm:@effect/platform-node@4.1.7/NodeRuntime"
  );
  const NodeServices = await import(
    "npm:@effect/platform-node@4.1.7/NodeServices"
  );
  Command.run(myCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
```

`NodeServices.layer` already provides the FileSystem and Path services, so do
not provide separate Node filesystem or path layers. **Do NOT** statically
import `NodeRuntime` or `NodeServices` at file top level: this breaks the
zero-permission test rule.

**Do NOT** use `npm:@effect/platform@4.1.7` — that package is unresolvable at
this pin. Use `npm:effect@4.1.7/FileSystem` and `.../Path` instead.

---

## 3. Service Pattern

```typescript
// Error type
class MyError extends Schema.TaggedError<MyError>()("MyError", {
  message: Schema.String,
  cause: Schema.Unknown,
}) {}

// Service class (Effect v4 syntax — NOT the older Context.Tag approach)
class MyService extends Context.Service<MyService, {
  doThing(input: string): Effect.Effect<string, MyError>;
}>()("my-tool/MyService") {
  static readonly layer = Layer.effect(
    MyService,
    Effect.gen(function* () {
      // Config: required secret (held as Redacted, never logged)
      const token = yield* Config.Redacted("MY_API_TOKEN");
      // Config: optional with default
      const prefix = yield* Config.String("MY_PREFIX").pipe(
        Config.withDefault(""),
      );

      // Named operations (appear in traces)
      const doThing = Effect.fn("MyService.doThing")(function* (input: string) {
        // ... implementation
        return `${prefix}${input}`;
      });

      return MyService.of({ doThing });
    }),
  );
}
```

Key points:

- Tag string convention: `"tool-name/ServiceName"` (e.g. `"notify/Pushbullet"`)
- `Effect.fn("Name.op")` wraps operations for named tracing
- `Config.Redacted()` for secrets — value is `<redacted>` in logs
- Layer composition: `Layer.provide(FetchHttpClient.layer)` to inject HTTP
- Error constructors are `Schema.TaggedError` / `Schema.Error`. Careful:
  `Schema.Error` is the **error class constructor**; the schema for a plain
  JavaScript `Error` instance is `Schema.ErrorInstance`.

**`Config` treats an empty string as absent.** The built-in providers
(`fromEnv`, `fromDotEnv`, `fromDir`, …) report `FOO=""` as missing, so
`Config.withDefault("x")` yields `"x"` — not `""` — and `Config.option` yields
`None`. That is usually what you want for env-var defaults; pass
`{ preserveEmptyStrings: true }` to the provider if a tool must genuinely
distinguish "set but empty" from unset.

---

## 4. CLI Structure

Use `effect/cli` (`Command` / `Flag` / `Argument`) for ALL tools — complex and
simple alike. Import path: `npm:effect@4.1.7/cli`.

Static import is top-level-safe: defining commands and flags does not pull
`@effect/platform-node` at load time, so `deno test` stays zero-flag. Command
execution requires `NodeServices.layer` — keep the `Command.run(...)` tail
behind the dynamic `import.meta.main` import.

```typescript
import { Command, Flag } from "npm:effect@4.1.7/cli";

// --- Command definition (top-level safe) ------------------------------------
const verbose = Flag.Boolean("verbose").pipe(Flag.withAlias("v"));

const myCommand = Command.make(
  "my-tool",
  { verbose },
  ({ verbose }) =>
    Effect.gen(function* () {
      if (verbose) yield* Effect.logDebug("verbose mode on");
      // ... implementation
    }),
);

// --- Entry point (dynamic import, runtime only) -----------------------------
if (import.meta.main) {
  const NodeRuntime = await import(
    "npm:@effect/platform-node@4.1.7/NodeRuntime"
  );
  const NodeServices = await import(
    "npm:@effect/platform-node@4.1.7/NodeServices"
  );
  Command.run(myCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
```

- `import.meta.main` guard — tests run without triggering the entry point
- `Command.make` + `Flag` / `Argument` for all argument parsing
- `NodeRuntime.runMain` handles signal registration and graceful shutdown
- For MCP stdio servers, use
  `Layer.launch(ServerLayer).pipe(NodeRuntime.runMain)` instead of `Command.run`

**Every `Flag.Boolean` MUST carry an explicit fallback**, normally
`Flag.withDefault(false)`:

```typescript
// WRONG — omitting the flag is a "Missing required flag" error, exit 1
const verbose = Flag.Boolean("verbose");

// RIGHT
const verbose = Flag.Boolean("verbose").pipe(Flag.withDefault(false));
```

An omitted boolean flag fails as a missing required flag rather than resolving
to `false`; absence is handled by the optional / default / config / prompt
fallbacks instead. A bare `Flag.Boolean` therefore breaks the **no-flags
invocation** — the common case — and `deno check` will NOT catch it, since the
types are identical either way. Only running the tool reveals it, so run every
CLI with no arguments after an Effect bump.

**Import platform-node SUBMODULES, never the bare package.** This is what keeps
`--allow-env` scopeable:

```typescript
// WRONG — loads the package index, which re-exports cluster/ShardingConfig.
// That calls ConfigProvider.fromEnv at module load, which ENUMERATES process.env
// (Object.ownKeys -> Deno.env.toObject). Deno cannot scope an enumeration, so the
// tool is forced onto a blanket --allow-env.
const { NodeRuntime, NodeServices } = await import(
  "npm:@effect/platform-node@4.1.7"
);

// RIGHT — the cluster module is never loaded.
const NodeRuntime = await import(
  "npm:@effect/platform-node@4.1.7/NodeRuntime"
);
const NodeServices = await import(
  "npm:@effect/platform-node@4.1.7/NodeServices"
);
```

Call sites are unchanged: a namespace import exposes the same
`NodeRuntime.runMain` and `NodeServices.layer`. `NodeServices.layer` already
merges `NodeChildProcessSpawner`, `NodeFileSystem`, `NodeCrypto`, `NodePath`,
`NodeStdio` and `NodeTerminal`, so providing it alone is enough — do NOT also
provide `NodeFileSystem.layer` / `NodePath.layer`.

**`--allow-env` is blanket for most tools, and that is not laziness.** THREE
separate things enumerate `process.env`, and Deno cannot scope an enumeration.
The submodule rule above only removes the first:

1. **The platform-node package index** — fixed by the submodule imports above.
2. **Any `Config.*` read.** `ConfigProvider` is a `Context.Reference` whose
   default is `fromEnv()`, and `fromEnv()` snapshots the whole environment
   (`{ ...process.env }` → `Object.ownKeys` → `Deno.env.toObject()`). Naming the
   key in `--allow-env` does NOT help: a tool with
   `--allow-env=PUSHBULLET_ACCESS_TOKEN` still dies on
   `Config.Redacted("PUSHBULLET_ACCESS_TOKEN")`.
3. **A `ChildProcessSpawner` spawn with its default `extendEnv: true`.** In
   Effect `4.1.7`, the Node spawn shim inherits the environment and enumerates
   `process.env`, so Deno requires blanket `--allow-env`.
4. **`effect/cli`'s `TerminalCapabilities` default.** Since `4.1.0` the
   reference's default factory (`fromProcess`) reads `NO_COLOR`, `FORCE_COLOR`
   and `TERM` from `process.env` the first time CLI output asks for it. A tool
   with named `--allow-env` grants must therefore include all three, even when
   it never reads them itself — `df-coder-url`, `df-json-escape` and
   `df-opencode-cost` do. Tests that exercise `Command.run` must provide a
   `TerminalCapabilities` value (or the module loads a `TERM` read that a
   zero-permission `deno test` cannot satisfy).

**Named-environment exception, verified for Effect `4.1.7`:** a canonical
`ChildProcessSpawner` can use named grants when every spawned command sets
`extendEnv: false` and passes an explicit `env` record. Read only the named
variables needed to build that record. `df-opencode-cost` is the verified
pattern: its shebang grants `HOME`, `PATH`, and `SSH_AUTH_SOCK`; it reads them
with `Deno.env.get`; and `hostCommand` passes them to `ChildProcess.make` with
`extendEnv: false`. It does not use raw `Deno.Command`.

This exception is valid only when no other execution path reads or enumerates
the environment. A default `Config` provider, `Deno.env.toObject()`,
`process.env` enumeration, or any spawn that keeps `extendEnv: true` still
requires blanket `--allow-env`.

**The rule:** use named `--allow-env=<key>` grants only after checking every
environment access and every child command. Otherwise use blanket `--allow-env`;
it describes the tool's real capability, not a shortcut.

Today the narrow set is `df-coder-url`, `df-json-escape` (its only
`ChildProcessSpawner` use is a dying test layer), and `df-opencode-cost`. There
are currently no direct `Deno.env.toObject()` callers among the managed Deno
CLIs.

Check a tool against the rule before narrowing:

```bash
grep -nE 'Config\.(string|redacted|integer|option)\(|ChildProcessSpawner|Deno\.env\.toObject' <file>
```

An empty result means it can be narrow. A hit on `Config.*` or
`Deno.env.toObject()` means blanket. For `ChildProcessSpawner`, inspect every
command: named grants are safe only with explicit `env` plus `extendEnv: false`.
Beware the latent case: `--help` often returns before the first `Config` read or
spawn, so a narrowed tool can look fine and fail on its real path. Exercise the
work path, not just `--help`.

Scoping the `Config` reads IS possible via `ConfigProvider.fromEnvRecord` (built
from named `Deno.env.get` calls) layered at the entry point, but it silently
hides any key not in the record, so a future `Config` read returns empty instead
of failing. Not adopted; noted as the option if the grants ever matter more than
that risk. For a child that needs only a known environment subset, use the
`extendEnv: false` pattern above; §9 still mandates `ChildProcessSpawner` over
raw `Deno.Command`.

Diagnosing: `NotCapable: Requires env access to "X"` names the variable — add
`X`. An UNNAMED `NotCapable: Requires env access` means something enumerated;
find and remove that import instead of widening the grant.

**Forwarding wrappers still declare their own surface.** `cw fleet` declares its
own flags, including `--include-local`, `--filter`, `--parallel`, and
`--dry-run`, then captures the delegated command tail with
`Argument.String("mise-task").pipe(Argument.variadic())` in `fleetTaskArgs`
(`chezmoi/src/private_dot_local/bin/executable_cw`). It passes that tail
unchanged to the child through `runChild("mise", ["run", task, ...args], ...)`.
This keeps the wrapper's options discoverable while allowing the child command's
arguments to evolve independently. No tool is exempt from declaring its own
surface.

---

## 4a. FileSystem + Path

Use `npm:effect@4.1.7/FileSystem` and `npm:effect@4.1.7/Path` for all filesystem
and path operations. Both are top-level-safe for static imports.

Runtime: provided by `NodeServices.layer`, from the dynamic
`@effect/platform-node/NodeServices` import in `import.meta.main`.

```typescript
import { FileSystem } from "npm:effect@4.1.7/FileSystem";
import { Path } from "npm:effect@4.1.7/Path";

const readConfig = (
  dir: string,
): Effect.Effect<string, Error, FileSystem | Path> =>
  Effect.gen(function* () {
    const path = yield* Path;
    const fs = yield* FileSystem;
    const configPath = path.join(dir, "config.json");
    return yield* fs.readFileString(configPath).pipe(
      Effect.mapError((cause) => new Error(`read failed: ${String(cause)}`)),
    );
  });
```

Permission notes:

- `fs.stat(path)` / `fs.readFileString(path)`: `--allow-read`
- `fs.writeFileString(path, text)`: `--allow-write`
- `fs.exists(path)`: `--allow-read --allow-sys=uid` — avoid if possible; use
  `fs.stat` instead

**Do NOT** use `npm:@effect/platform@4.1.7` — that package is unresolvable at
this pin. The `effect` package itself exports `FileSystem` and `Path` directly.

---

## 4a-bis. Repo files: anchor on the repo root, NEVER the cwd

Every tool deploys to `~/.local/bin/` and can be invoked from any directory, so
**a repo-relative path resolved against the process cwd is a bug**. It works
only while the caller happens to be standing in the source tree, and fails
everywhere else with a bare `PlatformError: NotFound`.

**Rule: a tool that reads repo files MUST resolve the repo root explicitly.**
Use the shared resolver — do not re-derive this per tool:

```typescript
import { resolveRepoRoot } from "../lib/df-source.ts";

const repoRootFlag = Flag.String("repo-root").pipe(
  Flag.withDescription(
    "dotfiles repo root (default: derived from chezmoi source-path)",
  ),
  Flag.withDefault(""),
);

const myCommand = Command.make("my-tool", { repoRoot: repoRootFlag }, (
  { repoRoot },
) =>
  resolveRepoRoot(repoRoot).pipe(
    Effect.flatMap((root) => doWork(root)),
    Effect.catchTag("SourceRootError", (e) =>
      Console.error(`error ${e.message}`).pipe(Effect.as(1))),
  ));
```

- Precedence: `--repo-root` flag > `CHEZMOI_SOURCE_DIR` (chezmoi exports it for
  its own scripts) > `chezmoi source-path`.
- Flag name is **`--repo-root`** everywhere, for one vocabulary across tools.
- Shebang needs unscoped `--allow-run` (the resolver spawns `chezmoi` and `git`
  through `ChildProcessSpawner`; see §1).
- Failure is a typed `SourceRootError`, never a silent cwd fallback.

**`chezmoi source-path` is NOT the repo root.** `.chezmoiroot` sets the chezmoi
source dir to `<repo>/chezmoi/src`, so `source-path` returns that subdirectory.
Repo-relative paths in these tools are written from the repo root
(`chezmoi/src/.chezmoidata/runtime-tiers.yaml`), which is why the resolver asks
git for the work-tree top level of the source dir. Do NOT "simplify" it back to
`chezmoi source-path` — every path would gain a phantom `chezmoi/src/` segment.

Verify with the only test that matters:

```bash
cd /tmp && <tool>    # must behave identically to running it from the repo root
```

---

## 4b. Config + Redacted

Use `Config` for all environment variable reads. Config reads are deferred to
Effect execution time (not module load), so `deno test` stays permission-free.

```typescript
import { Config, Redacted } from "npm:effect@4.1.7";

// Optional env var with a default:
const prefix = yield* Config.String("MY_PREFIX").pipe(Config.withDefault(""));

// Required secret — value is <redacted> in logs, never printed:
const token = yield* Config.Redacted("MY_API_TOKEN");
const rawToken = Redacted.value(token); // unwrap only when needed
```

The default `ConfigProvider` reads from `process.env` under
`NodeServices.layer`. Never call `Deno.env.get()` directly — it throws without
`--allow-env` and bypasses the deferred-read guarantee.

---

## 4c. Duration / Schedule / Retry

Use `Duration` for all time values. Use `Effect.timeout` and `Effect.retry` with
`Schedule` for bounded retries — never raw `setTimeout` or `AbortController`.

```typescript
import { Duration, Effect, Schedule } from "npm:effect@4.1.7";

// Timeout:
const result = yield* myEffect.pipe(Effect.timeout(Duration.seconds(30)));

// Bounded exponential retry (max 3 attempts, 100ms base):
const withRetry = myEffect.pipe(
  Effect.retry(
    Schedule.exponential(Duration.millis(100)).pipe(
      Schedule.compose(Schedule.recurs(3)),
    ),
  ),
);
```

Never use `Schedule.forever` — always bound with `Schedule.recurs(N)` or
`Schedule.upTo(Duration.seconds(N))`.

---

## 4d. Scope

Use `Effect.acquireRelease` and `Scope` for all resource lifecycle management:
temp files, child process handles, directory handles. Wrap the program in
`Effect.scoped` where needed.

```typescript
const withTempFile = Effect.acquireRelease(
  fs.makeTempFile(),
  (path) => fs.remove(path).pipe(Effect.orDie),
);

const program = Effect.scoped(
  Effect.gen(function* () {
    const tmpPath = yield* withTempFile;
    yield* fs.writeFileString(tmpPath, "data");
    // tmpPath is removed when the scope closes
  }),
);
```

---

## 4e. --allow-ffi — do NOT grant it

No Effect tool here needs `--allow-ffi`, and none carries it except
`transcribe`. `effect@4.1.7` and `@effect/platform-node@4.1.7` have no native
dependency.

`transcribe` is the one exception: `@huggingface/transformers` pulls
`onnxruntime-node`, which is genuinely native.

```bash
#!/usr/bin/env -S DENO_NO_PACKAGE_JSON=1 deno run --allow-read --allow-env
```

If a tool ever DOES need it, that is a signal a native addon got built — check
whether a `node_modules` dir appeared before granting FFI, because arbitrary
native code is the most dangerous grant Deno has.

---

## 5. MCP Pattern

For tools that expose an MCP server over stdio:

```typescript
import { McpProtocol, McpServer, Tool, Toolkit } from "npm:effect@4.1.7/ai";

// Define a tool: the schema only. Its handler is bound in the toolkit layer.
const MyTool = Tool.make("my_tool", {
  description: "Does a thing",
  parameters: Schema.Struct({ input: Schema.String }),
  success: Schema.Struct({ result: Schema.String }),
  failure: Schema.String,
})
  .annotate(Tool.Readonly, false) // mutates state
  .annotate(Tool.Destructive, false) // not destructive
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true); // may access external resources

// Bundle tools into a toolkit
const MyToolkit = Toolkit.make(MyTool);

// Wire the MCP server layer: handlers keyed by tool name, served over stdio.
// It stays free of platform-node, so `deno test` can build it; `protocols` is
// the list shown below.
const ServerLayer = McpServer.toolkit(MyToolkit).pipe(
  Layer.provideMerge(
    MyToolkit.toLayer(
      Effect.gen(function* () {
        const svc = yield* MyService;
        return {
          my_tool: ({ input }) =>
            svc.doThing(input).pipe(
              Effect.map((result) => ({ result })),
              Effect.catchTag("MyError", (e) => Effect.fail(e.message)),
            ),
        };
      }),
    ),
  ),
  Layer.provide(MyService.layer),
  Layer.provide(
    McpServer.layerStdio({ name: "My MCP", version: "1.0.0", protocols }),
  ),
);

// Entry point: the stdio transport is a platform-node SUBMODULE, imported
// dynamically like the runtime (see §2).
if (import.meta.main) {
  const NodeRuntime = await import(
    "npm:@effect/platform-node@4.1.7/NodeRuntime"
  );
  const NodeStdio = await import(
    "npm:@effect/platform-node@4.1.7/NodeStdio"
  );
  Layer.launch(ServerLayer.pipe(Layer.provide(NodeStdio.layer))).pipe(
    NodeRuntime.runMain,
  );
}
```

Annotations:

- `Tool.Readonly` — read-only, no side effects
- `Tool.Destructive` — irreversible action
- `Tool.Idempotent` — safe to retry
- `Tool.OpenWorld` — accesses external resources (network, filesystem)

**A tool that takes no arguments must OMIT `parameters`**, inheriting
`Tool.make`'s `EmptyParams` default. `parameters: Schema.Struct({})` derives the
degenerate JSON Schema `{"anyOf":[{"type":"object"},{"type":"array"}]}`, which
is not a valid MCP `inputSchema` and kills the server at startup with
`SchemaError: Missing key at ["type"]`.

**`protocols` is required.** When the server is started with
`McpServer.layerStdio` (as `notify mcp` does), you must declare which dated MCP
protocols it implements. Register newest first; that is the negotiation
preference order. `McpProtocol` comes from the same `effect/ai` import:

```typescript
const protocols = [
  McpProtocol.v2026_07_28,
  McpProtocol.v2025_11_25,
  McpProtocol.v2025_06_18,
  McpProtocol.v2025_03_26,
  McpProtocol.v2024_11_05,
] as const;
```

`v2026_07_28` is stateless: its clients skip `initialize` and send the protocol
version in each request's `_meta`, while `initialize` still negotiates among the
stateful adapters after it.

Register every adapter `McpProtocol` exports unless a client must deliberately
be held to an older protocol — dropping a version a client offers makes its
`initialize` fail negotiation.

**Logs must be forced to stderr with `Logger.LogToStderr`.** stdout is the
JSON-RPC channel; a log line written there corrupts the protocol stream.
`Logger.consolePretty({ stderr: true })` does NOT do the job, because that
option only applies to the TTY rendering path and an MCP server's stdout is a
pipe:

```typescript
Layer.provide(
  Layer.mergeAll(
    Logger.layer([Logger.consolePretty()]),
    Layer.succeed(Logger.LogToStderr, true),
  ),
);
```

Verify with `printf '' | <tool> mcp >/tmp/out 2>/tmp/err` and confirm every line
of `/tmp/out` parses as JSON.

---

## 6. In-File Test Pattern

```typescript
// === Tests =================================================================
// deno test --allow-env --allow-read my-tool

// Permission-safe env gate (raw Deno.env.get throws without --allow-env)
const hasEnv = (key: string): boolean =>
  Deno.permissions.querySync({ name: "env", variable: key }).state ===
    "granted" &&
  Boolean(Deno.env.get(key));

// itEffect adapter: run an Effect as a Deno test
const itEffect = <E>(
  name: string,
  effect: Effect.Effect<unknown, E>,
  options?: { readonly ignore?: boolean },
) =>
  Deno.test({
    name,
    ignore: options?.ignore ?? false,
    fn: async () => {
      const exit = await Effect.runPromiseExit(effect);
      if (exit._tag === "Failure") {
        throw new Error(`Effect failed: ${JSON.stringify(exit.cause)}`);
      }
    },
  });

// Offline unit test — must pass with zero permission flags
Deno.test("unit: schema decodes a valid response", () => {
  const result = Schema.decodeUnknownSync(MySchema)({ field: "value" });
  if (result.field !== "value") throw new Error("unexpected decode");
});

// Env-gated integration test — skipped without credentials
itEffect(
  "integration: round-trips against the real API [needs MY_API_TOKEN]",
  Effect.gen(function* () {
    const svc = yield* MyService;
    const result = yield* svc.doThing("hello");
    // assertions...
  }).pipe(Effect.provide(MyService.layer)),
  { ignore: !hasEnv("MY_API_TOKEN") },
);
```

Rules:

- **Permission-free tests** run unconditionally — `deno test <file>` with no
  flags must pass
- **Offline verification** wraps that zero-permission command in the OS network
  sandbox from §2; a dependency-cache flag is not a network boundary
- **Integration tests** gated on `hasEnv("KEY")` — never fail in CI without
  credentials
- **Destructive tests** double-gated on two env vars
- Test command comment at top of test block (see above)
- Use `hasEnv()` not raw `Deno.env.get()` — the latter throws without
  `--allow-env`

---

## 7. Mise Check and Lint Convention

`mise run check` answers "is this repository still correct?" (layout, runtimes,
references, apps); `mise run lint` stays pure format/lint of the source. The
repo-only tools live in `support/tools/` and carry no `df-` prefix.

The runtime-tier manifest (`chezmoi/src/.chezmoidata/runtime-tiers.yaml`) is the
source of truth for deployed runnable files. `support/tools/check-runtimes` is
its only parser, so `.mise.toml` has no second YAML implementation and no PyYAML
dependency. Its `list-deno` subcommand prints the manifest's Deno runnable paths
as a space-separated list for the format and lint commands.

```toml
# .mise.toml
[tasks."check:runtimes"]
description = "Check every deployed runnable is in the runtime-tier manifest with matching lang"
run = "deno run -q --no-prompt --allow-read support/tools/check-runtimes"

[tasks."lint:list-deno"]
description = "Print the manifest's deno runnables (space-separated)"
hide = true
run = "deno run -q --no-prompt --allow-read support/tools/check-runtimes list-deno"

[tasks."lint:tmpl"]
description = "Type-check and lint the templated deno tools via a chezmoi render"
run = """
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/lib"
cp chezmoi/src/private_dot_local/lib/*.ts "$tmp/lib/"
cp deno.json deno.lock "$tmp/"
for src in $(mise run lint:list-deno); do
  case "$src" in
    *.tmpl) ;;
    *) continue ;;
  esac
  name=$(basename "$src" .tmpl)
  name=${name#executable_}
  chezmoi cat "$HOME/.local/bin/$name" > "$tmp/bin/$name"
done
deno lint --rules-exclude=no-import-prefix --ext=ts "$tmp"/bin/*
for f in "$tmp"/bin/*; do
  deno check --config "$tmp/deno.json" "$f"
done
"""

[tasks."lint:template"]
description = "Type-check, test, format-check and lint the new-tool template"
run = [
  "deno check --config deno.json .agents/skills/coding-chezmoi/references/deno-effect-tool.template.ts",
  "deno test --config deno.json .agents/skills/coding-chezmoi/references/deno-effect-tool.template.ts",
  "deno fmt --check .agents/skills/coding-chezmoi/references/deno-effect-tool.template.ts",
  "deno lint --rules-exclude=no-import-prefix .agents/skills/coding-chezmoi/references/deno-effect-tool.template.ts",
]

[tasks.lint]
description = "Format-check and lint all Deno+Effect tools"
depends = ["lint:tmpl", "lint:template", "lint:support"]
run = [
  "deno fmt --ext=ts --check $(mise run lint:list-deno)",
  "deno fmt --check .agents/skills/coding-chezmoi/references/deno-effect-tools.md",
  "deno lint --rules-exclude=no-import-prefix --ext=ts $(mise run lint:list-deno)",
]
```

- **`check:runtimes`** checks that every deployed runnable on disk is
  registered, each manifest `lang` matches the shebang-derived language, and no
  bootstrap-tier script has a Deno shebang. Add a new deployed tool to
  `runtime-tiers.yaml` with its path, tier, and `lang: deno`, rather than adding
  it to `.mise.toml`. Repo-only tools in `support/tools/` are deliberately
  absent from the manifest.
- **`lint:list-deno`** is hidden because it exists only to feed the other tasks.
  Run `mise run lint:list-deno` to inspect the derived list.
- **`lint:tmpl`** renders each manifest-listed `.tmpl` Deno tool through chezmoi
  into a temporary deployed-layout mirror so relative `../lib/*.ts` imports
  resolve, then type-checks and lints the rendered files. `deno fmt` and
  `deno lint` silently skip `.tmpl` source files, which is why this task is
  separate. It deliberately does not format-check rendered templates: rendering
  depends on machine data, while type-checking and linting are
  width-independent.
- **`lint:template`** gates `deno-effect-tool.template.ts`, which seeds every
  new tool but is not a manifest runnable: it type-checks the template, runs its
  zero-permission tests, and format-checks and lints it.
- **`lint:support`** type-checks, tests, format-checks and lints the repo-only
  tools in `support/tools/`, which no other lint task sees.
- **`lint`** runs `lint:tmpl`, `lint:template` and `lint:support`, format-checks
  the manifest-derived Deno list and this guide, then lints that list. It
  excludes `no-import-prefix` because the repository uses inline `npm:`
  specifiers rather than a `deno.json` import map. Run `mise run lint`, and
  `mise run check` before calling a change verified.

---

## 8. Global exception backstop

**Why.** `NodeRuntime.runMain` installs **only** SIGINT/SIGTERM handlers — NOT
`uncaughtException`/`unhandledRejection` (verified against effect-smol source).
Anything that escapes the Effect runtime — raw node-stream callbacks (EPIPE),
forked-fiber defects, unhandled promise rejections — would otherwise bare-crash
the process with a raw `Uncaught Error` and an unhelpful exit code.

**The backstop.** Register two Deno-native `globalThis` listeners as the FIRST
statements inside `if (import.meta.main) {` (inside the guard, so `deno test`
stays hermetic — the listeners never register during tests):

```typescript
// Last-resort backstop: catch anything that escapes the Effect runtime
// (raw node-stream callbacks, forked-fiber defects, unhandled rejections).
// NodeRuntime.runMain does NOT install these (only SIGINT/SIGTERM) — verified
// against effect-smol source. Inside import.meta.main so `deno test` stays hermetic.
globalThis.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  console.error(`error uncaught rejection: ${event.reason}`);
  Deno.exit(1);
});
globalThis.addEventListener("error", (event) => {
  event.preventDefault();
  console.error(`error uncaught: ${event.message}`);
  Deno.exit(1);
});
```

The Deno-native `globalThis` listeners are sufficient — **do NOT add
`process.on(...)`**. Validated under Deno 2.9.5: these listeners catch both
Deno-native AND node-compat-routed escapes (unhandled rejections +
`process.nextTick` throws). `event.preventDefault()` suppresses Deno's default
crash so our `Deno.exit(1)` controls the exit code; adding `process.on` would
just double-fire.

**Companion rules (the inner layers).** The backstop is belt-and-braces; keep
the runtime clean so it rarely fires:

- Use `Effect.tryPromise`, never `Effect.promise`, for anything that can reject
  — `Effect.promise` turns a rejection into an untyped **defect** that escapes
  `catchTag`.
- Wrap every forked-fiber body (`Effect.forkChild` / `forkScoped`) in
  `Effect.catchCause(() => Effect.void)` so its defect can't escape the parent
  `Exit`.

---

## 9. Subprocess: supervise / fan-out / hand-over

Shell out via `effect/process` — never raw `Deno.Command`. Three modes, chosen
by one question: **does the parent do anything after the child exits?**

```typescript
import { ChildProcess, ChildProcessSpawner } from "npm:effect@4.1.7/process";
// executor: NodeServices.layer (dynamic-import @effect/platform-node, like NodeRuntime)
```

**Permissions**: a command using the default `extendEnv: true` needs blanket
`--allow-env` alongside the unscoped `--allow-run` that §1 requires. For Effect
`4.1.7`, a command with `extendEnv: false` and an explicit `env` record can use
named grants when the tool has no other environment enumeration, as
`df-opencode-cost` proves. They do NOT need `--allow-ffi` (§4e).

`ChildProcess.make` takes a template (`` `git status` ``), `({opts})`-tag, or
`(bin, args, opts)`. Spawner methods: `.string(cmd)` (stdout, fails on nonzero),
`.exitCode(cmd)`, `.streamLines(cmd)`, `.lines(cmd)`, `.spawn(cmd)` (handle).
`stdin/stdout/stderr`: `"pipe" | "inherit" | "ignore"`. Pipe with
`ChildProcess.pipeTo`, set ctx with `.setCwd`/`.setEnv`. Interrupting the fiber
sends SIGTERM→SIGKILL (`forceKillAfter`); commands ARE Effects — no async
wrapper.

### SUPERVISE — parent captures/aggregates/chains after the child

```typescript
const spawner = yield * ChildProcessSpawner.ChildProcessSpawner;
const sha = yield *
  spawner.string(ChildProcess.make`git rev-parse --short HEAD`);
// soft-fail variant (drift-style: never throws):
const probe = spawner.exitCode(
  ChildProcess.make(bin, ["--version"], { stdout: "ignore", stderr: "ignore" }),
)
  .pipe(Effect.map((c) => c === 0), Effect.orElseSucceed(() => false));
```

Run under `NodeRuntime.runMain` (signal handlers ON — graceful fiber shutdown).

### FAN-OUT — N children, typed partial-failure aggregation (e.g. `cw fleet`)

```typescript
const results = yield * Effect.forEach(
  hosts,
  (h) => runOn(h).pipe(Effect.either, Effect.map((r) => [h, r] as const)),
  { concurrency: 5 },
); // → Array<[Host, Either<E, A>]>; Ctrl-C tears down all children
```

Children use `stdout: "pipe"` (capture per-host). The prize bash/zx lack:
bounded concurrency + typed results + crash-safe interruption, free.

### HAND-OVER — child is the terminal leaf, nothing after (e.g. `cw connect`)

Deno has NO `execvp` (managed V8 — can't replace the image). Best approximation:
spawn detached + inherit stdio + mirror exit code, and **do NOT trap signals**.

```typescript
// detached → child gets its OWN process group, so terminal SIGINT/SIGTSTP reach
// the child, not Deno. Without this, runMain's SIGINT handler fires first and
// exits Deno out from under the child, orphaning it.
const code = yield * spawner.exitCode(
  ChildProcess.make("coder", ["ssh", host], {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit", // detached: own pgrp
  }),
);
// run WITHOUT NodeRuntime.runMain (plain runtime — no signal trap), then:
Deno.exit(code);
```

Residue: Deno stays resident (~30MB, inert) for the session. Cosmetic.

### Decision rule (stated, not inferred)

> Last act is handing the terminal to another program → HAND-OVER (detach, no
> signal trap, mirror exit). Anything after the child (capture, aggregate,
> chain, cleanup) → SUPERVISE. Many independent children → FAN-OUT.

---

## 10. When to stay bash (NOT convert)

Deno is unavailable only during base-OS bootstrap. After initial install it is
guaranteed. So the bash-only set is small and specific:

- **`install.sh`** — entry point, runs before mise/deno exist.
- **`run_onchange_after_install-050-install-packages`** (+ `bash-logging.sh`) —
  installs deno; cannot depend on it.
- **`chezmoi-preflight.sh`** — apply/update pre-hook, runs on the bootstrap
  apply.
- **`safe-rm`** — early-PATH safety, deliberately portable.

Everything post-bootstrap (manual/scheduled tasks, service run-targets,
completions, fonts, daily CLIs) may be Deno+Effect. SSH/interactive-attach is
NOT a reason to stay bash — `stdio: inherit` + detached hand-over covers it.

---

## 11. Chezmoi Source Path

Tools live at `chezmoi/src/private_dot_local/bin/executable_<name>` in the
chezmoi source and deploy to `~/.local/bin/<name>`. The `executable_` prefix
sets the execute bit.

**Never write to `~/.local/bin/` directly** — always edit the chezmoi source
file. Use `chezmoi source-path ~/.local/bin/<name>` to find the source path.
