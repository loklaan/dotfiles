# ADR 0001 — Repo layout

- **Status:** accepted
- **Date:** 2026-12-07

## Context

Before the split, the repository held four different kinds of thing in a single
tree:

1. **Rendered config** — files chezmoi projects into `$HOME`. `.chezmoiroot`
   pointed at `home/`, so everything a machine received was addressed relative to
   that directory.
2. **Shipped programs** — the single-file Deno/Effect tools under
   `home/private_dot_local/bin/` that chezmoi materialises into `~/.local/bin`.
3. **Shipped project sources** — larger programs with their own build and test
   setup, such as `web-tools` under
   `home/private_dot_local/share/dotfiles/web-tools/`. These deploy as a source
   tree (with `.gitignore`d `dist/`, `node_modules/` and `test/`), and the
   install script builds them in place.
4. **Repo-only artefacts** — the shell test suites under `tests/`, the diagram
   sources under `support/`, and the agent knowledge under `.agents/`.

These were mixed because `home/` was the projection root: anything that had to
exist on the target had to live below it. That forces repo-only things that are
*related* to a deployed thing to either move under `home/` and be excluded by
`.chezmoiignore`, or live outside and be kept in step by hand. `web-tools` is
the clearest example: its source deploys, but its test suite and lockfile are
repo-only, so `.chezmoiignore` has to carve `test/` back out of the deployed
tree.

The per-runtime config (the repo-root `deno.json`, `tsconfig.json`, `deno.lock`)
is also re-projected by hand into `~/.local/bin` through
`private_dot_local/bin/*.json.tmpl`, which reach back out of the projection root
with `../../`.

The cost is ambiguity. A path under `home/` might be rendered config, a shipped
program, a shipped project, or repo-only scaffolding. The `df-` prefix, meant to
mark things chezmoi materialises into `$HOME`, is also used by repo-only tasks
(`df-lint-runtimes`) and tests, so it no longer carries that meaning. And it is
not obvious, from the tree alone, whether a file is allowed to have a build step
or a test suite.

## Decision

Split the repository into three planes and keep a fourth as-is:

| Plane | Path | Role |
|---|---|---|
| Projection | `chezmoi/src/` | The `.chezmoiroot` target. Everything here is rendered into `$HOME`; nothing escapes `$HOME`. |
| Applications | `apps/` | Programs that are built and/or tested. Never deployed as source; deployed as a symlink or a built artefact. |
| Support | `support/` | Repo-only: `tools/`, `lib/`, `tests/`, `docs/`. Never deployed. |
| Agents | `.agents/` | Unchanged: agent knowledge, skills, rules and references. |

`.chezmoiroot` becomes `chezmoi/src`. The projection plane is the only thing
chezmoi reads as source; the other planes are ordinary repository content.

### The one policy

> **No build, no tests ⇒ may live in the source root and deploy directly.
> Any build or test suite ⇒ lives in `apps/` and deploys as a symlink or an
> artefact.**

This replaces the implicit, per-file judgement (`web-tools` source deploys, tests
do not) with a single rule that decides where a thing lives and how it reaches a
machine. A file is either inert content that can be copied verbatim, or it is a
program with a pipeline, and the pipeline never runs from the source root.

### Naming rule

The `df-` prefix is reserved for things chezmoi materialises into `$HOME`. A
repo-only tool is named for what it does, not for the environment it accidentally
shared. Concretely:

- `support/tools/check-layout`, `check-runtimes`, `check-projects`, `check-refs`
  are the repository checks.
- The mise umbrella is `mise run check`, with `check:layout`, `check:runtimes`,
  `check:refs`, `check:projects` as members.
- `lint` remains pure formatting and linting; it does not learn to run the
  checks.

## Invariants

Each invariant is a property the layout must satisfy, not a rule about how the
tools happen to be implemented today.

| ID | Invariant | Enforcement |
|---|---|---|
| C1 | The repository is a valid chezmoi source tree: `.chezmoiroot` resolves, every managed target is under `$HOME`, and no source path escapes it. | `check-layout` requires `.chezmoiroot` to name an existing relative directory and decodes every source name, failing any that becomes absolute or `..`. Static, so it is correct in a linked worktree. |
| C2 | Nothing under `chezmoi/src/` carries tests, build configuration, or a project lockfile. | `check-layout` scans `chezmoi/src` for test/build/lock artefacts and fails on a hit. |
| C3 | All lifecycle scripts live in `chezmoi/src/.chezmoiscripts`. | `check-layout` asserts no `run_*` script exists outside that directory. |
| C4 | Every shipped app declares its runtime and gate in `support/projects.yaml`, and the umbrella check runs it. | `check-projects` reads the manifest and runs each app's declared check; `check` depends on it. |
| C5 | Every path reference resolves — documentation links and path strings alike. | `check-refs` resolves `include`/`includeTemplate` targets and relative links; `check-layout` resolves recorded `<plane>/<path>` strings (C5-paths). Illustrative targets (fenced, placeholder syntax) are reported as `SKIP`, never silently dropped. |
| C6 | A bare clone bootstraps with `install.sh` alone. | `install.test.sh` runs the bootstrap in a clean container from dummy data. |
| C7 | No personal infrastructure appears in committed files. | Review, plus `check-refs` scanning for known-shape leaks (hostnames, remote paths, key material). |

## Consequences

**Better**

- The projection root is honest: everything below `chezmoi/src` reaches the
  target, so `.chezmoiignore` no longer has to un-carve tests and build output.
- A file's location answers "does this have a pipeline?" without opening it.
- `df-` regains a precise meaning, so scripts and docs can rely on it.
- `apps/` can grow real build/test tooling without ever risking a partial tree
  being copied into `$HOME`.

**Harder**

- One more directory level in every source path and every reference to one.
- Chezmoi `include` paths inside templates shift by one level: the templates under
  `chezmoi/src/private_dot_local/bin/` reach the repo-root config with `../../`
  instead of `../`.
- Documentation churn: every `home/...` path string in docs, tests and scripts
  has to be re-pointed at `chezmoi/src/...` (its own phase).
- Anyone with muscle memory for `home/` pays for it once.

## Alternatives rejected

- **Contracts-only.** Keep one tree and add a checker that classifies every path.
  Rejected: it documents the ambiguity instead of removing it, and the
  `.chezmoiignore` carving stays.
- **Multi-repo.** Split projection, apps and support into separate repositories.
  Rejected: it trades an in-tree boundary for cross-repo version coordination and
  a bootstrap that has to clone several places; the boundary does not need network
  isolation.
- **Nix rewrite.** Model the whole environment as a Nix flake and drop chezmoi.
  Rejected: it replaces the reconciliation engine that already works (chezmoi's
  `apply`/`status`/state model) with a much larger migration, for a layout
  problem.

## Migration phases and rollback

Each phase is one commit on a worktree branch (`layout-restructure`), so any
phase can be reverted independently.

1. **Layout and ADR.** Introduce `chezmoi/src`, set `.chezmoiroot`, fix template
   `include` depths. No behaviour change: a dry-run apply proposes no target
   change. **Done.**
2. **Reference sweep.** Re-point every repository reference (`install.sh`,
   `.mise.toml`, `tests/`, `.agents/`, docs) from `home/...` to
   `chezmoi/src/...`. **Done**, together with moving `web-tools` to `apps/`,
   deploying it as a symlink, and re-pointing the runtime-tier manifest.
3. **`apps/` and `support/`.** Move `web-tools` to `apps/` (**done**),
   introduce `support/tools/`, `support/lib/`, `support/tests/`,
   `support/projects.yaml`, and the `check` umbrella; rename repo-only `df-`
   tools (**done**).
4. **Materialisation (phase 2c).** Replace the symlink deploy with an atomically
   staged artefact, with script 074 as the declared materialisation point.
   **Done.** Script 074 is a `run_after_`, so materialisation converges on every
   apply rather than only when the rendered script changes (see "Why it
   converges").

**Rollback:** revert the phase's commit. Phase 1 is a pure move plus
`.chezmoiroot` and include-depth edits, so reverting restores the previous source
root with no state to reconstruct — chezmoi's script state is keyed by
root-relative target name, which the move preserves.

## Build and materialisation — one-off

`apps/web-tools` is the repository's only shipped application. How it reaches a
machine is a **one-off mechanism, not a pattern**, and this section exists so
nobody reads it as the sanctioned template for app number two.

### Mechanism (historical) — the symlink into the checkout

Until phase 2c the app built **in place** in the checkout:

```bash
cd apps/web-tools
bun install --frozen-lockfile
bun run build          # bundles src/host/entry.ts to dist/entry.js
```

The `symlink_web-tools.tmpl` template under
`chezmoi/src/private_dot_local/share/dotfiles/` used to materialise
`~/.local/share/dotfiles/web-tools` as a **symlink** to the checkout, and
script 074 — then named `run_onchange_after_install-074-web-tools.sh.tmpl` —
built through it. The symlink
target was derived from the source dir, so it worked from any clone or worktree.
Phase 2c removed the template.

That deploy was **a known violation of I2 and I6.** The materialised target must
be a built artefact, not a pointer into a working tree. A pointer made the
deployed path whatever the checkout happened to hold — a dirty tree, an
uncommitted experiment, a missing `dist/`, or another worktree's state — with no
boundary between "edited in the repo" and "running".

### Decision (phase 2c) — materialise the bundle

The app deploys as a built artefact. Script 074 builds `apps/web-tools` in place,
stages `dist/entry.js` beside the target, then renames the staged directory into
`~/.local/share/dotfiles/web-tools`, so a failed build or copy leaves the
previous artefact in place and no half-deployed target ever exists (I4). The
previous target is renamed aside first and restored if the final rename fails; a
target that is still a symlink is renamed aside rather than written through.

The deployed tree is the **minimum runtime set**: `dist/entry.js` alone. The
bundle imports nothing but node builtins, so it needs no `node_modules`, no
siblings and no repo on disk.

### Why it converges

Script 074 is a `run_after_`, not a `run_onchange_`, so materialisation converges
on every apply:

- **Retries after failure.** A `run_onchange_` script records success whenever it
  exits zero, so a genuine build failure had to be downgraded to a warning or it
  would wedge every later apply. A converging script fails the apply and rebuilds
  next time.
- **No hidden render coupling.** The app location and the digest over its build
  inputs are computed at run time, so the rendered script carries no hash of the
  app's source and no absolute path. Editing a source file no longer changes the
  rendered script, and a moved checkout or linked worktree resolves its own app.

The skip is local to the script, not to chezmoi's script state: when the stamp
inside the deployed artefact matches the digest of the current build inputs, the
script logs the bundle as current and returns, so the install and build are
skipped. The
digest is over every file under `src/**` (relative path plus content, so a
content-preserving rename still registers) and `package.json`, `bun.lock` and
`tsconfig.json`, in sorted path order. `test/**` and the docs are outside the
digest: they do not change the bundle, so a test edit surfaces through
`check:projects`, never a rebuild.

**Script 074 is the declared materialisation point** (I2). The symlink template
is gone, and `support/projects.yaml` names the artefact and its deploy script
rather than a symlink.

Build output is never committed: `apps/web-tools/.gitignore` excludes `dist/`
and `node_modules/`, and only `src/`, `test/`, `package.json`, `bun.lock` and
`tsconfig.json` are tracked (I3).

### Why it is one-off, not a pattern

- **N=1.** There is exactly one app, and a mechanism with no second caller has no
  generalisation to prove.
- **Bun-specific.** The install and bundle steps assume Bun (or the Bun embedded
  in OpenCode, via `BUN_BE_BUN=1`), and the build invocation is Bun's exact flag
  shape.
- **No artefact pinning.** The bundle is built from the live checkout on the
  machine and is neither hashed nor signed, so a deployed file cannot be traced
  to the commit that produced it.
- **Nothing generalises.** An app with a different runtime, a different lockfile,
  or a multi-step build would need its own mechanism; generalising now would mean
  guessing.

### Known debt, stated plainly

- **The symlink was a live violation until phase 2c landed.** While it existed, a
  dirty checkout, an uncommitted experiment, or a missing `dist/` was visible to
  the thing that loads it, because the target was the working tree itself. The
  deployed target is now a built artefact, so the runtime no longer sees the tree.
- **Even as an artefact, the bundle comes from whatever the checkout holds.** The
  build reads the working tree, so a dirty checkout deploys an artefact with no
  provenance: the runtime stops seeing the tree, but the build still does (I6,
  recorded here and in `support/projects.yaml`).
- **The rebuild gate is a content digest, not a reproducibility guarantee.** The
  stamp covers the app's build inputs only. It does not pin Bun, the host, or the
  dependency resolution behind `bun.lock`, and it is not a signed record of the
  commit that produced the bundle. `test/**` and the docs are deliberately
  outside the digest, so a test edit surfaces through `check:projects`, never a
  rebuild.

### Revisit triggers

Replace this mechanism when any of these becomes true:

1. a second app wants to deploy;
2. an app needs a runtime or lock the root plane doesn't provide;
3. an app must run where the source checkout isn't present;
4. reproducible or pinned builds matter (CI, release, another user);
5. an app needs a service unit whose run line depends on build output.

### Invariants any replacement must keep

| ID | Invariant |
|---|---|
| I1 | Sources live in `apps/`; nothing with a build or test step lives in `chezmoi/src/`. |
| I2 | Exactly one declared materialisation point exists per app, and it is named in `support/projects.yaml`. |
| I3 | Build output (`dist/`, `node_modules/`, equivalents) is never committed. |
| I4 | Deploy is idempotent and reversible, and a failed deploy leaves no half-deployed target. |
| I5 | The root check builds and tests every app, or states that an app is untested. |
| I6 | Any runtime dependency on the working tree is stated as debt, in the ADR and in the registry entry. |

### Known defect found in phase 1

`df-effect-v4-reference` renames a read-only version directory **before**
relaxing its permissions. APFS refuses to rename a read-only directory even when
its parent is writable, so the rename fails and leaves a stuck `pending: remove`
entry in `ownership.json`. That is a tool defect, not a layout problem, and is to
be fixed separately.
