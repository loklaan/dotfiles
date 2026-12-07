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
| C1 | The repository is a valid chezmoi source tree: `.chezmoiroot` resolves, every managed target is under `$HOME`, and no source path escapes it. | `check-layout` runs `chezmoi managed` and asserts every target is under `$HOME`; a dry-run apply is clean. |
| C2 | Nothing under `chezmoi/src/` carries tests, build configuration, or a project lockfile. | `check-layout` scans `chezmoi/src` for test/build/lock artefacts and fails on a hit. |
| C3 | All lifecycle scripts live in `chezmoi/src/.chezmoiscripts`. | `check-layout` asserts no `run_*` script exists outside that directory. |
| C4 | Every shipped app declares its runtime and gate in `support/projects.yaml`, and the umbrella check runs it. | `check-projects` reads the manifest and runs each app's declared check; `check` depends on it. |
| C5 | Every path reference resolves — documentation links and path strings alike. | `check-refs` resolves `include` targets, relative links and recorded path strings. |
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
   tools (**pending**).

**Rollback:** revert the phase's commit. Phase 1 is a pure move plus
`.chezmoiroot` and include-depth edits, so reverting restores the previous source
root with no state to reconstruct — chezmoi's script state is keyed by
root-relative target name, which the move preserves.
