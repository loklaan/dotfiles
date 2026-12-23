# AGENTS.md

Guidance for coding agents working in this repository. This file is a map, not a
manual — it names the rules that bind and points at the document that owns each
subject. Read the pointer before touching the area.

## What this is

A chezmoi source tree. `.chezmoiroot` is `chezmoi/src/`, so every file under `chezmoi/src/` is
a source file that chezmoi renders into `$HOME`. The repository is a desired-state
model for a user environment: templates resolve per-machine variation, externals
pin upstream content, and numbered scripts run in dependency order.

Read [the system model](.agents/resources/system-model.md) before changing
projection, resolution, materialisation, reconciliation, observation, drift
detection or convergence. It defines the concepts and invariants that must
survive changes to the tools.

## Hard rules

- **Never edit files under `~/` directly.** Edit the source file in `chezmoi/src/`.
  Resolve the mapping with `chezmoi source-path <target>`.
- **Load the `coding-chezmoi` skill** before creating or editing any file here.
  It carries source-path mapping, template conventions, script patterns and the
  Deno/Effect tool conventions.
- **`chezmoi apply` only with explicit user permission** in this conversation.
  See [`rules/chezmoi-apply-safety.md`](.agents/rules/chezmoi-apply-safety.md).
- **Preserve the system model.** See
  [`rules/preserve-system-model.md`](.agents/rules/preserve-system-model.md).
- **No personal infrastructure in committed files** — hostnames, remote
  usernames, paths, keys, real secret names. See
  [`rules/privacy.md`](.agents/rules/privacy.md).
- **Do not act in other people's repositories** without approval. See
  [`rules/external-actions.md`](.agents/rules/external-actions.md).
- **Commit messages are a summary line only**, history stays linear. See
  [`rules/git-commits.md`](.agents/rules/git-commits.md).
- **Docs are not specs.** Verify behaviour claims against source. See
  [`rules/behaviour-claims.md`](.agents/rules/behaviour-claims.md).
- **Scratch files live in `.scratches/`** — never `/tmp`. See
  [`rules/scratch.md`](.agents/rules/scratch.md).

## Where the detail lives

| Working on | Read |
|---|---|
| Codebase layout, source paths, data variables, key files | [`skills/coding-chezmoi/references/codebase-structure.md`](.agents/skills/coding-chezmoi/references/codebase-structure.md) |
| Templates, scripts, modify patterns | [`skills/coding-chezmoi/references/`](.agents/skills/coding-chezmoi/references/) |
| Deno + Effect single-file tools, MCP, in-file tests | [`skills/coding-chezmoi/references/deno-effect-tools.md`](.agents/skills/coding-chezmoi/references/deno-effect-tools.md) |
| Secrets, BWS token flow, logging and redaction | [`rules/secrets-architecture.md`](.agents/rules/secrets-architecture.md) |
| Skill sources, registry, providers, packaging | [`resources/skill-lifecycle.md`](.agents/resources/skill-lifecycle.md) |
| MCPProxy auth, key rotation, client setup | [`resources/mcp-authentication.md`](.agents/resources/mcp-authentication.md) |
| OpenCode (V2) shape, sessions, Coder boxes | [`resources/opencode.md`](.agents/resources/opencode.md), [`rules/agent-orchestration.md`](.agents/rules/agent-orchestration.md) |
| `cw migrate` between devboxes | [`resources/cw-migration.md`](.agents/resources/cw-migration.md) |
| What the setup is for, and how to validate it | [`resources/jtbd.md`](.agents/resources/jtbd.md) |

## Sub-projects

`apps/web-tools/` is a self-contained Bun/Effect project with its own
[`AGENTS.md`](apps/web-tools/AGENTS.md). It overrides this file for anything
inside that tree. It deploys as a built artefact into
`~/.local/share/dotfiles/web-tools` (script 074 stages `dist/entry.js` and
renames it into place), never as copied or linked source.

## Verify

- `./install.test.sh` — end-to-end install in Docker from dummy data.
- `tests/` — targeted shell suites; `tests/README.md` describes the set.
- `mise run check` — repository checks: the layout invariants, the runtime-tier
  manifest, referential integrity, and every app's build/test gate.
- `mise run lint` — format and lint the Deno+Effect tools, including the
  repo-only tools in `support/tools/`.
- The `check-refs` skill — the network-dependent referential audits (upstream
  provenance, skill accuracy, diagram freshness). `mise run check:refs` is its
  offline floor.
