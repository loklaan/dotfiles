# Deno + Effect Tools

Single-file Deno + Effect v4 tools for this dotfiles repo. Every tool follows
`executable_notify`, the canonical reference: an `effect/cli` command, a
`Context.Service`, `Config` with `Redacted`, a `Schema.TaggedError`, an MCP
stdio server, subprocess dispatch, and in-file tests.

`executable_pushbullet-mcp` is NOT the reference. It is a 14-line bash stub that
runs `exec notify mcp "$@"`, so mcpproxy can inject the token through its own
env block.

- Copy-paste start: [deno-effect-tool.template.ts](deno-effect-tool.template.ts)
- Effect v4 deep dive:
  [v4-patterns](~/.agents/skills/lochy:coding:effect-ts/references/v4-patterns.md)

## Verification limits

`deno check` passes on code that fails at runtime. It does not catch:

- a removed npm subpath (`effect` exports `./*`, so a stale path types as
  `any`);
- a bare `Flag.Boolean` with no default;
- environment enumeration;
- other runtime-only failures.

Run the in-file tests and `<tool> --help` after every bump (§6).

---

## 1. Shebang and permissions

```bash
#!/usr/bin/env -S DENO_NO_PACKAGE_JSON=1 deno run --allow-net=api.example.com --allow-env
```

- `-S` splits the argument string, so one shebang can carry several `--allow-*`
  flags.
- `DENO_NO_PACKAGE_JSON=1` stops a caller-cwd `package.json` from changing
  global dotfile CLI execution. Deno still reads the tool's `deno.json`.
- Declare permissions inline, not in a separate `deno.json`.
- Invoke Deno directly. Runtime contexts put `~/.local/share/mise/shims` on
  `PATH`, so `deno` resolves to the mise-managed version without coupling global
  tools to the caller cwd's `.mise.toml` trust state.
- Deno version: **2.9.8**, pinned in
  `chezmoi/src/private_dot_config/mise/config.toml` and its `mise.lock`.
- Grant only what the tool uses.

**A tool that spawns through `ChildProcessSpawner` takes unscoped `--allow-run`
plus `--no-prompt`:**

```bash
#!/usr/bin/env -S DENO_NO_PACKAGE_JSON=1 deno run -q --no-prompt --allow-run --allow-read --allow-env
```

Effect's Node spawner starts each child in its own process group and manages it
with `process.kill(-pgid, signal)`. Deno 2.9.5 permits a negative-pid
`process.kill` only under unscoped `--allow-run`; a named allowlist, even one
containing `kill`, is denied. Only the direct child then dies, so grandchildren
are orphaned and terminal Ctrl-C cannot reach them.

This does not widen the trust boundary: `--allow-run` bypasses the sandbox, so
the child runs with full user privileges. The tools also hold blanket
`--allow-env`, `--allow-read` and often `--allow-write` over `$HOME`, so treat
`--allow-run` as `--allow-all`.

`--no-prompt` turns a missing grant into a fast `NotCapable` failure; otherwise
an unattended TTY run hangs on a prompt. A scoped `--allow-run=<bins>` is valid
only without `ChildProcessSpawner`: `notify` uses raw `Deno.Command`, and
`df-effect-v4-reference` relaunches itself with per-operation grants.

---

## 2. Effect v4 imports and pin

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

**Pin.** Every tool pins `npm:effect@4.1.7` **and**
`npm:@effect/platform-node@4.1.7` at the **same** exact version. The packages
share one version number, so a mixed tree is unsupported and gives an
inconsistent lock.

v4 is stable from `4.0.0`. Use the newest stable release (`latest` in
`npm view effect dist-tags`), not the `rc` or `beta` tags, which name superseded
`4.0.0` prereleases. Confirm that both packages publish the target, because
releases can land unevenly. Both must be over 24 hours old; Deno 2.9.5 ignores
younger npm releases. The procedure is in
[Effect version bumps](../../update-deps/references/effect-version-bumps.md).

**One canonical config at the repo root, projected to runtime.** The root holds
`deno.json` (flat `compilerOptions`, no `workspace` key, a `lock` object) and
`tsconfig.json` (an editor shim). Edit only these files. The runtime copies in
`chezmoi/src/private_dot_local/bin/` re-project them to `~/.local/bin/`:

- `deno.json.tmpl` projects the root `compilerOptions` **and** `lock` object
  (`include "../deno.json" | fromJson | dig ...`). It must NOT carry a
  `workspace` key; a member key at a leaf directory makes Deno hard-error.
- `tsconfig.json.tmpl` includes `../tsconfig.json` verbatim.

`include` reaches the root via `../../`, because the chezmoi source root is
`chezmoi/src/` (set by `.chezmoiroot`). Do not add `nodeModulesDir` (the repo
keeps no `node_modules`), and never edit the `.tmpl` outputs or deployed files.

**Frozen lockfile, by design.** The repo commits `deno.lock` and runs it frozen:
Deno reads the lock but never rewrites it. The root `deno.json` carries
`"lock": { "path": "./deno.lock", "frozen": true }`; `deno.json.tmpl` projects
that object, so `./deno.lock` resolves to `~/.local/bin/deno.lock` at runtime.
Freezing keeps chezmoi's copy byte-stable and removes the write race that can
stall `mise run update`.

> **Only the nested object form works.** With Deno 2.9.5, `deno run` reads the
> freeze from `"lock": { "frozen": true }` only. The flat `"frozen": true` key
> and the `DENO_FROZEN` env var are silently ignored, and the lock is rewritten.

`transcribe` passes `--no-lock` by design, so it neither reads nor writes the
lock.
[Effect version bumps](../../update-deps/references/effect-version-bumps.md)
explains the exemption.

**Dynamic import rule.** Keep `@effect/platform-node` runtime imports inside
`if (import.meta.main)`, so `deno test` does not initialize the live runtime.
Import submodules, not the package index, so the cluster module cannot enumerate
`process.env` at load. §4 has the canonical entry point.

`NodeServices.layer` already merges `NodeChildProcessSpawner`, `NodeFileSystem`,
`NodeCrypto`, `NodePath`, `NodeStdio` and `NodeTerminal`; provide it alone.
`effect/FileSystem` and `effect/Path` are top-level-safe. Stat and read need
`--allow-read`, write needs `--allow-write`, and `fs.exists` also needs
`--allow-sys=uid`, so prefer `fs.stat`.

Do NOT use `npm:@effect/platform@4.1.7`; it is unresolvable at this pin. Use
`npm:effect@4.1.7/FileSystem` and `.../Path`.

**What the `4.1.7` bump moved** (no `deno check` hit; each item fails only at
runtime):

| 4.1.7 change                       | Action                        |
| ---------------------------------- | ----------------------------- |
| `effect/Crypto` removed            | Use `effect/crypto` services  |
| `File.Info.dev` is `bigint`        | Stat stubs need `1n`          |
| `Terminal.make` needs `size` queue | Use a dying effect in tests   |
| `ChildProcess` args are words      | Use the tuple form only       |
| `effect/cli` reads colour vars     | Grant three env vars (see §4) |

- `effect/Crypto` is gone. Use `effect/crypto`: `Digest.Digest`
  (`Digest.sha256`, `digestHex`/`digest`) and `SecureRandom.SecureRandom`
  (`uuidV4()`). `NodeServices.layer` no longer provides them; add
  `NodeCrypto.layerDigest` or `NodeCrypto.layer`. Old calls:
  `Crypto.Crypto.digest` (returned `.toHex()`) and `randomUUIDv4`.
- A `Terminal.make` test stub can use a dying `size` effect, as `readInput`
  already does.
- `ChildProcess` arguments are command-line words: strings or `Redacted`
  strings. Shell syntax (`|`, `$VAR`, `*`) fails with `CommandLineError`.
- `effect/cli` `TerminalCapabilities` reads `NO_COLOR`, `FORCE_COLOR` and `TERM`
  from `process.env` when it defaults.

---

## 3. Service pattern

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
      const token = yield* Config.Redacted("MY_API_TOKEN");
      const prefix = yield* Config.String("MY_PREFIX").pipe(
        Config.withDefault(""),
      );

      const doThing = Effect.fn("MyService.doThing")(function* (input: string) {
        // ... implementation
        return `${prefix}${input}`;
      });

      return MyService.of({ doThing });
    }),
  );
}
```

- Tag string: `"tool-name/ServiceName"` (e.g. `"notify/Pushbullet"`).
- `Effect.fn("Name.op")` names operations for tracing.
- `Config.Redacted()` logs secrets as `<redacted>`.
- `Layer.provide(FetchHttpClient.layer)` injects HTTP.
- `Schema.Error` is the error class constructor; `Schema.ErrorInstance` is the
  schema for a plain JavaScript `Error`.

**`Config` treats an empty string as absent.** `fromEnv`, `fromDotEnv` and
similar providers report `FOO=""` as missing, so `Config.withDefault("x")`
yields `"x"` and `Config.option` yields `None`. Pass
`{ preserveEmptyStrings: true }` to distinguish "set but empty" from unset.

---

## 4. CLI structure

Use `effect/cli` (`Command` / `Flag` / `Argument`) for all tools, complex and
simple alike. Import path: `npm:effect@4.1.7/cli`.

A static import is top-level-safe: defining commands and flags does not pull
`@effect/platform-node` at load, so `deno test` stays zero-flag. Command
execution needs `NodeServices.layer`, so the `Command.run(...)` tail stays
behind the dynamic `import.meta.main` import.

```typescript
import { Command, Flag } from "npm:effect@4.1.7/cli";

// --- Command definition (top-level safe) ------------------------------------
const verbose = Flag.Boolean("verbose").pipe(Flag.withDefault(false));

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

This is the canonical entry point; every other section refers to it. The
`import.meta.main` guard keeps tests from triggering it, and
`NodeRuntime.runMain` registers signal handlers and shuts down gracefully. For
an MCP stdio server, replace `Command.run` with
`Layer.launch(ServerLayer).pipe(NodeRuntime.runMain)` (§5).

**Every `Flag.Boolean` needs an explicit fallback**, normally
`Flag.withDefault(false)`. An omitted boolean fails as a missing required flag
(`Missing required flag`, exit 1); it does not resolve to `false`. A bare
`Flag.Boolean` therefore breaks the no-flags invocation, the common case.
`deno check` cannot catch it, because the types are identical.

**Never import the bare platform-node package.** It loads the package index,
which re-exports `cluster/ShardingConfig`; that calls `ConfigProvider.fromEnv`
at module load and enumerates `process.env`. Deno cannot scope an enumeration.
Use the submodule entry point above; call sites do not change.

**`--allow-env` decision table.** These accesses force grants:

| Access                                       | Grant                                 |
| -------------------------------------------- | ------------------------------------- |
| Package index                                | Avoid it; import submodules           |
| Any `Config.*` read                          | Blanket `--allow-env`                 |
| A spawn with `extendEnv: true`               | Blanket `--allow-env`                 |
| `TerminalCapabilities` default               | Add `NO_COLOR`, `FORCE_COLOR`, `TERM` |
| `extendEnv: false` plus `env`, no other read | Named grants are safe                 |

The first three enumerate: the package index loads `cluster/ShardingConfig`, the
default `fromEnv()` provider snapshots the whole environment (`Object.ownKeys` →
`Deno.env.toObject()`), and an `extendEnv: true` spawn inherits `process.env`.

Naming the key does not help for `Config.*` or `extendEnv: true`: a tool with
`--allow-env=PUSHBULLET_ACCESS_TOKEN` still dies on
`Config.Redacted("PUSHBULLET_ACCESS_TOKEN")`.

The verified named-grant pattern is `df-opencode-cost`: it grants `HOME`, `PATH`
and `SSH_AUTH_SOCK`, reads them with `Deno.env.get`, and passes them to
`ChildProcess.make` with `extendEnv: false`, never raw `Deno.Command`. The
exception holds only while no other path reads or enumerates the environment.
`df-public-url` and `df-json-escape` also take named grants, and no managed Deno
CLI calls `Deno.env.toObject()`.

Check a tool before you narrow:

```bash
grep -nE 'Config\.(string|redacted|integer|option)\(|ChildProcessSpawner|Deno\.env\.toObject' <file>
```

An empty result means named grants are safe. A `Config.*` or
`Deno.env.toObject()` hit means blanket; a `ChildProcessSpawner` hit needs an
inspection of every command. Beware `--help`: it often returns before the first
`Config` read or spawn, so exercise the work path.

`ConfigProvider.fromEnvRecord` can scope `Config` reads, but it hides keys not
in the record, so a future read returns empty instead of failing; the repo does
not adopt it.

`NotCapable: Requires env access to "X"` names the variable to add. An unnamed
`NotCapable` means something enumerated the environment; remove that access
instead of widening the grant.

**Forwarding wrappers still declare their own surface.** `cw fleet` declares its
own flags, then captures the delegated tail with
`Argument.String("mise-task").pipe(Argument.variadic())` in `fleetTaskArgs` and
passes it through `runChild`.

---

## 4a. Repo files: anchor on the repo root, never the cwd

Every tool deploys to `~/.local/bin/` and runs from any directory, so a
repo-relative path resolved against the process cwd is a bug: it works only in
the source tree and fails elsewhere with a bare `PlatformError: NotFound`.

**A tool that reads repo files MUST resolve the repo root explicitly.** Use the
shared resolver:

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

- Precedence: `--repo-root`, then `CHEZMOI_SOURCE_DIR` (chezmoi exports it for
  its own scripts), then `chezmoi source-path`.
- The flag name is **`--repo-root`** everywhere, and failure is a typed
  `SourceRootError`, never a silent cwd fallback.
- The shebang needs unscoped `--allow-run`, because the resolver spawns
  `chezmoi` and `git` through `ChildProcessSpawner` (§1).

**`chezmoi source-path` is NOT the repo root.** `.chezmoiroot` sets the chezmoi
source dir to `<repo>/chezmoi/src`, so `source-path` returns that subdirectory.
Repo-relative paths are written from the repo root
(`chezmoi/src/.chezmoidata/runtime-tiers.yaml`), so the resolver asks git for
the work-tree top level. Do not simplify it back; every path would gain a
phantom `chezmoi/src/` segment.

Verify with `cd /tmp && <tool>`; it must behave as from the repo root.

---

## 4b. Config and Redacted

Use `Config` for every environment variable read. Config reads happen at Effect
execution time, not module load, so `deno test` stays permission-free.
`Config.String("MY_PREFIX").pipe(Config.withDefault(""))` gives an optional
value; `Config.Redacted("MY_API_TOKEN")` gives a required secret, and
`Redacted.value(token)` unwraps it only when needed.

Under `NodeServices.layer`, the default `ConfigProvider` reads from
`process.env`. Never call `Deno.env.get()` directly: it throws without
`--allow-env` and bypasses the deferred read.

---

## 4c. Duration, Schedule and retry

Use `Duration` for all time values. Use `Effect.timeout` and `Effect.retry` with
`Schedule` for bounded retries. Do not use raw `setTimeout` or
`AbortController`.

A bounded retry composes an exponential schedule with `Schedule.recurs(3)`, for
example
`Schedule.exponential(Duration.millis(100)).pipe(Schedule.compose(Schedule.recurs(3)))`.
Never use `Schedule.forever`; bound it with `Schedule.recurs(N)` or
`Schedule.upTo(Duration.seconds(N))`.

---

## 4d. Scope

Use `Effect.acquireRelease` and `Scope` for every resource lifecycle: temp
files, child process handles, directory handles. Wrap the program in
`Effect.scoped` where needed. A release runs when the scope closes, so
`fs.makeTempFile()` pairs with `fs.remove(path).pipe(Effect.orDie)`.

---

## 4e. `--allow-ffi`: do not grant it

No Effect tool here needs `--allow-ffi`; none carries it except `transcribe`.
`effect@4.1.7` and `@effect/platform-node@4.1.7` have no native dependency.
`transcribe` is the exception: `@huggingface/transformers` pulls
`onnxruntime-node`, which is genuinely native.

If a tool ever needs FFI, a native addon got built. Check whether a
`node_modules` directory appeared before you grant it: arbitrary native code is
the most dangerous grant Deno has.

---

## 5. MCP pattern

For a tool that exposes an MCP server over stdio:

```typescript
import { McpProtocol, McpServer, Tool, Toolkit } from "npm:effect@4.1.7/ai";

// Define a tool: the schema only. Its handler is bound in the toolkit layer.
const MyTool = Tool.make("my_tool", {
  description: "Does a thing",
  parameters: Schema.Struct({ input: Schema.String }),
  success: Schema.Struct({ result: Schema.String }),
  failure: Schema.String,
}); // .annotate(Tool.Readonly / Destructive / Idempotent / OpenWorld, boolean)

const MyToolkit = Toolkit.make(MyTool);

// Wire the server over stdio; handlers are keyed by tool name.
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

// Entry point: the stdio transport is a platform-node SUBMODULE.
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

`ServerLayer` stays free of platform-node, so `deno test` can build it; only the
entry point imports the runtime and stdio layer. Annotations: `Tool.Readonly`
(no side effects), `Tool.Destructive` (irreversible), `Tool.Idempotent` (safe to
retry), `Tool.OpenWorld` (external resources).

**A tool with no arguments must OMIT `parameters`**, inheriting `Tool.make`'s
`EmptyParams` default. `Schema.Struct({})` derives
`{"anyOf":[{"type":"object"},{"type":"array"}]}`, which is not a valid MCP
`inputSchema`; the server dies at startup with
`SchemaError: Missing key at ["type"]`.

**`protocols` is required.** With `McpServer.layerStdio`, declare the dated
protocols the server implements, newest first; that is the negotiation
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

`v2026_07_28` is stateless: clients skip `initialize` and send the version in
each request's `_meta`. Register every adapter `McpProtocol` exports; dropping a
version a client offers makes its `initialize` fail negotiation.

**Force logs to stderr with `Logger.LogToStderr`.** stdout is the JSON-RPC
channel, so a log line there corrupts it.
`Logger.consolePretty({ stderr: true })` does not help: that option applies only
to the TTY path, and an MCP server's stdout is a pipe.

```typescript
Layer.provide(
  Layer.mergeAll(
    Logger.layer([Logger.consolePretty()]),
    Layer.succeed(Logger.LogToStderr, true),
  ),
);
```

Verify with `printf '' | <tool> mcp >/tmp/out 2>/tmp/err`; every line of
`/tmp/out` must parse as JSON.

---

## 6. In-file test pattern

```typescript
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

- **Permission-free tests** run unconditionally: `deno test <file>` with no
  flags must pass; pure unit tests belong here.
- **Integration tests** are gated on `hasEnv("KEY")`; **destructive tests** are
  double-gated on two env vars.
- Put the test command in a comment at the top of the block, and use `hasEnv()`
  rather than raw `Deno.env.get()`, which throws without `--allow-env`.

Zero Deno permission flags prove that test code needs no runtime capability, not
that dependency resolution stayed offline. The bump procedure shows how to deny
network at the OS boundary
([Effect version bumps](../../update-deps/references/effect-version-bumps.md)).

`.tmpl` tools cannot be checked in place, because Go template syntax is not
valid TS. `mise run lint:tmpl` renders them into a mirror of the deployed layout
first (§7).

---

## 7. Mise check and lint

`mise run check` answers "is this repository still correct?" (layout, runtimes,
references, apps); `mise run lint` is pure format and lint of the source.
Repo-only tools live in `support/tools/`, with no `df-` prefix.

The runtime-tier manifest (`chezmoi/src/.chezmoidata/runtime-tiers.yaml`) is the
source of truth for deployed runnable files. `support/tools/check-runtimes` is
its only parser, so `.mise.toml` has no second YAML implementation and no PyYAML
dependency. Its `list-deno` subcommand prints the manifest's Deno runnable paths
as a space-separated list for the format and lint commands.

- `check:runtimes`: check that every deployed runnable is in the manifest with a
  matching `lang`.
- `lint:list-deno`: hidden; print the manifest's Deno runnables,
  space-separated.
- `lint:tmpl`: render the `.tmpl` Deno tools through chezmoi, then type-check
  and lint them.
- `lint:template`: type-check, test, format-check and lint
  `deno-effect-tool.template.ts`.
- `lint:support`: the same for the repo-only tools.
- `lint`: format-check and lint all Deno tools; depends on `lint:tmpl`,
  `lint:template` and `lint:support`.

Full definitions: [`.mise.toml`](../../../../.mise.toml).

- `check:runtimes` also matches each manifest `lang` to the shebang-derived
  language and rejects a Deno shebang on a bootstrap-tier script. Add a deployed
  tool to `runtime-tiers.yaml` with its path, tier and `lang: deno`, not to
  `.mise.toml`.
- `lint:tmpl` is separate because `deno fmt` and `deno lint` silently skip
  `.tmpl` files. It skips format-checking rendered templates, because rendering
  depends on machine data while type-checking is width-independent.
- `lint` excludes `no-import-prefix` (the repo uses inline `npm:` specifiers, no
  import map) and format-checks this guide. Run `mise run lint` and
  `mise run check` before calling a change verified.

---

## 8. Global exception backstop

**Why.** `NodeRuntime.runMain` installs **only** SIGINT and SIGTERM handlers,
not `uncaughtException` or `unhandledRejection` (verified against effect-smol
source). An escape bare-crashes the process with a raw `Uncaught Error` and an
unhelpful exit code, for example an EPIPE from a node-stream callback, a
forked-fiber defect, or an unhandled rejection.

**The backstop.** Register two Deno-native `globalThis` listeners as the first
statements inside `if (import.meta.main) {`, so they never register during
tests.

```typescript
// Last-resort backstop: catch anything that escapes the Effect runtime.
// NodeRuntime.runMain does NOT install these (only SIGINT/SIGTERM).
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

The Deno-native listeners are sufficient; do NOT add `process.on(...)`. Under
Deno 2.9.5 they catch Deno-native and node-compat-routed escapes alike.
`event.preventDefault()` suppresses Deno's default crash, so `Deno.exit(1)` sets
the exit code; `process.on` would double-fire.

**Companion rules.** Keep the runtime clean:

- Use `Effect.tryPromise`, never `Effect.promise`, for anything that can reject.
  `Effect.promise` turns a rejection into an untyped defect that escapes
  `catchTag`.
- Wrap every forked-fiber body (`Effect.forkChild` / `forkScoped`) in
  `Effect.catchCause(() => Effect.void)`, so its defect cannot escape the parent
  `Exit`.

---

## 9. Subprocess: supervise, fan-out, hand-over

Run processes through `effect/process`, never raw `Deno.Command`. Choose a mode
by one question: **does the parent do anything after the child exits?**

```typescript
import { ChildProcess, ChildProcessSpawner } from "npm:effect@4.1.7/process";
// executor: NodeServices.layer (dynamic-import @effect/platform-node, see §4)
```

**Permissions.** A command with the default `extendEnv: true` needs blanket
`--allow-env` plus the unscoped `--allow-run` from §1. With Effect 4.1.7,
`extendEnv: false` plus an explicit `env` record allows named grants when the
tool has no other enumeration; `df-opencode-cost` proves it. No mode needs FFI
(§4e).

`ChildProcess.make` takes a template (`` `git status` ``), a `({opts})` tag, or
`(bin, args, opts)`. Spawner methods: `.string(cmd)` (stdout, fails on nonzero),
`.exitCode(cmd)`, `.streamLines(cmd)`, `.lines(cmd)`, `.spawn(cmd)`. Streams
take `"pipe" | "inherit" | "ignore"`; pipe with `ChildProcess.pipeTo`, and set
context with `.setCwd`/`.setEnv`. Interrupting the fiber sends SIGTERM then
SIGKILL (`forceKillAfter`). Commands are Effects; do not wrap them in async
code.

### SUPERVISE: the parent acts after the child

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

Run under `NodeRuntime.runMain`, so signal handlers are on and fibers shut down
gracefully.

### FAN-OUT: N children with typed partial-failure aggregation (e.g. `cw fleet`)

```typescript
const results = yield * Effect.forEach(
  hosts,
  (h) => runOn(h).pipe(Effect.either, Effect.map((r) => [h, r] as const)),
  { concurrency: 5 },
); // → Array<[Host, Either<E, A>]>; Ctrl-C tears down all children
```

Children use `stdout: "pipe"`, so the parent captures each host. This gives
bounded concurrency, typed results and crash-safe interruption, which bash and
zx lack.

### HAND-OVER: the child is the terminal leaf (e.g. `cw connect`)

Deno has no `execvp` (managed V8 cannot replace the image). The best
approximation is: spawn detached, inherit stdio, mirror the exit code, and do
NOT trap signals.

```typescript
// detached → child gets its OWN process group, so terminal SIGINT/SIGTSTP reach
// the child, not Deno. Without this, runMain's SIGINT handler exits Deno first
// and orphans the child.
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

### Decision rule

Last act is handing the terminal to another program: HAND-OVER (detach, no
signal trap, mirror exit). Anything after the child (capture, aggregate, chain,
cleanup): SUPERVISE. Many independent children: FAN-OUT.

---

## 10. When to stay bash (do not convert)

Deno is unavailable only during base-OS bootstrap and guaranteed after it, so
the bash-only set is small:

- **`install.sh`**: the entry point, which runs before mise and deno exist.
- **`run_onchange_after_install-050-install-packages`** (plus
  `bash-logging.sh`): installs deno, so it cannot depend on it.
- **`chezmoi-preflight.sh`**: the apply and update pre-hook on the bootstrap
  apply.
- **`safe-rm`**: early-PATH safety, deliberately portable.

Everything after bootstrap may be Deno + Effect: manual and scheduled tasks,
service run-targets, completions, fonts, daily CLIs. SSH is NOT a reason to stay
bash; `stdio: inherit` plus detached hand-over covers it (§9).

---

## 11. Chezmoi source path

Tools live at `chezmoi/src/private_dot_local/bin/executable_<name>` in the
chezmoi source and deploy to `~/.local/bin/<name>`. The `executable_` prefix
sets the execute bit.

**Never write to `~/.local/bin/` directly.** Edit the chezmoi source file. Use
`chezmoi source-path ~/.local/bin/<name>` to find it.
