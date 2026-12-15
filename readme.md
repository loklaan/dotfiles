<p align="center">
  <h1 align="center">loklaan/dotfiles</h1>
  <p align="center">
    Cross-platform dev environment, described as code.<br>
    Managed with <a href="https://www.chezmoi.io/">chezmoi</a> · versioned with <a href="https://mise.jdx.dev/">mise</a> · secrets via <a href="https://bitwarden.com/help/secrets-manager-cli/">Bitwarden</a>
  </p>
  <p align="center">
    <img src="https://img.shields.io/badge/shell-zsh-blue?style=flat-square" alt="zsh">
    <img src="https://img.shields.io/badge/platform-macOS%20%C2%B7%20Linux%20%C2%B7%20WSL-green?style=flat-square" alt="platform">
    <img src="https://img.shields.io/badge/secrets-Bitwarden-purple?style=flat-square" alt="secrets">
    <img src="https://img.shields.io/badge/ai-OpenCode-orange?style=flat-square" alt="opencode">
  </p>
</p>

---

A single `install.sh` bootstraps a complete development environment from a clean machine — shell, git, dev tools, secrets, and AI assistant configuration. Everything is templated, idempotent, and version-locked so the same setup reproduces identically across personal laptops, work machines, and ephemeral dev containers.

Chezmoi manages the file lifecycle: Go templates resolve per-machine configuration at apply time, externals pin plugin archives to exact versions, and numbered scripts handle post-install automation in dependency order. Secrets never touch the repo — Bitwarden Secrets Manager provides them at render time through a token-gated guard pattern that degrades gracefully when credentials aren't available.

## System Model

This repository projects a portable desired-state model into a live user
environment. It resolves machine-specific variation, reconciles file and
operational state, and observes whether the machine has converged.

<p align="center">
  <a href=".agents/resources/system-model.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="support/diagram-system-model-dark.svg">
      <img src="support/diagram-system-model-light.svg" alt="dotfiles system model" width="1400">
    </picture>
  </a>
</p>

See the [Dotfiles System Model](.agents/resources/system-model.md) for the
concepts and invariants that should survive changes to the underlying tools.

## Features

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="support/diagram-dark.svg">
    <img src="support/diagram-light.svg" alt="dotfiles architecture" width="1400">
  </picture>
</p>

`install.sh` bootstraps the tooling, then chezmoi owns each area: shell, tools,
secrets, utilities and lifecycle. The code-agent branch is one of those areas and
has its own detail [below](#code-agent-adoption).

## Install

```text
Usage:
  install.sh [OPTIONS]

Description:
  Installs dotfiles and packages.

Environment Variables:
  DEBUG:                     Set to 1 to enable command tracing (set -x) in logs.
  CONFIG_BWS_ACCESS_TOKEN:   Optional. Bitwarden Secrets access token.
                             When empty, prompts interactively (or skips if non-TTY).
  CONFIG_SIGNING_KEY:        Optional. The primary key of the signing GPG keypair.
                             When empty, commit signing is disabled.
  CONFIG_GH_USER:            Dotfiles GitHub user. (default: loklaan)
  CONFIG_EMAIL:              Personal email for Git. (default: bunn@lochlan.io)
  CONFIG_EMAIL_WORK:         Work email for Git. (default: lochlan@canva.com)
  CONFIG_DISCARD_SOURCE_CHANGES: Optional. Set to 1 to let the source sync
                             discard uncommitted changes and local commits.
                             Default: refuse to reset when local work exists.

Options:
  --help:                    Display this help message
```

### Full Install

_(inc. chezmoi, bitwarden, mise)_

```shell
# Clone to chezmoi's source directory
git clone https://github.com/loklaan/dotfiles.git ~/.local/share/chezmoi

# Run install (will prompt for BWS token interactively)
~/.local/share/chezmoi/install.sh

# Or non-interactive (CI, Docker, etc.)
CONFIG_BWS_ACCESS_TOKEN=... CONFIG_SIGNING_KEY=... ~/.local/share/chezmoi/install.sh
```

### Quick Install (curl)

```shell
curl -fsSL https://raw.githubusercontent.com/loklaan/dotfiles/main/install.sh | bash
```

### Update to Latest

```shell
# Safe for re-runs, to keep devbox provisioning idempotent:
~/.local/share/chezmoi/install.sh

# Or:
chezmoi update
```

### Testing the Install

Validate installation in a clean environment:

```shell
./install.test.sh
```

Runs end-to-end installation test in Docker (Ubuntu) with dummy data from `chezmoi.test.toml`.

## Secret Management

Secrets come from [Bitwarden Secrets Manager](https://bitwarden.com/help/secrets-manager-cli/)
at render time. Each machine keeps its access token in
`~/.config/chezmoi/secrets/bws-access-token.txt` (0600); `bws-get-or-empty`
receives the file path, never the token in command arguments. Missing secrets
don't block templates, and `df-setup` helps you work out what's missing.

Logs stay private under `~/.cache/dotfiles/logs/` (0700 directory, 0600 files).
Secret-output utilities skip logging, and credential writers suppress secret
tracing even with `DEBUG=1`. The details live in
[Secrets Architecture](.agents/rules/secrets-architecture.md).

### MCP authentication

MCPProxy requires its own machine-local bearer key, even on loopback. A full
apply seeds a missing key (with `jq` available) and configures clients, leaving
existing keys alone;
`mise run update` rotates the key when `df-mcpproxy-rotate-key --check` says it is
due. Rotate headlessly with `mise run mcp:rotate-key`. Client setup, safe checks
and rotation: [MCP Authentication](.agents/resources/mcp-authentication.md).

### Moving to a new devbox

Run `cw migrate` on your new devbox to pull working state over SSH. Read the
[migration runbook](.agents/resources/cw-migration.md) first: sessions and shell
history may contain credentials, and tar mode leaves an **unencrypted** archive
you must extract and delete yourself.

## Structure

```
chezmoi/src/                     # Projection: everything chezmoi renders into $HOME
├── .chezmoiexternals/          # External deps (plugins, fonts) via archives
├── .chezmoiscripts/            # Pre & post-install automation scripts
├── dev/                        # Code projects
├── private_dot_config/
│   ├── private_zsh/            # Modular zsh configuration
│   │   ├── init/               # Startup modules (env, login, options, plugins, prompt)
│   │   └── plugins/            # Vendored plugin configs (starship, ghostty, clipboard)
│   └── ...                     # Other tool configs
└── private_dot_local/bin/      # Custom utilities
apps/                            # Built/tested programs, deployed as artefacts
└── web-tools/                  # OpenCode web-fetch capability (built, then copied)
support/                         # Repo-only: diagrams and docs
.agents/                         # Repo-only: agent rules, skills and references
```

## Code Agent Adoption

OpenCode and other code agents share a vendor-neutral set of rules and [Agent Skills](https://agentskills.io) under `~/.agents/`. OpenCode renders the shared rules into its own `AGENTS.md` and discovers `~/.agents/skills` natively; Codex shares the MCP lanes. On macOS, skills are auto-packed into zips for reuse in Claude Desktop, and are designed to port cleanly across vendors.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="support/diagram-agent-dark.svg">
    <img src="support/diagram-agent-light.svg" alt="agent rules and skills" width="1400">
  </picture>
</p>

### Skill Lifecycle

Chezmoi resolves repository defaults together with machine-local `skillSources`,
`skillProviders` and `skills` data into one private schema-2 manifest. Resolution
is where platform and profile gates run: entries that do not match never reach
the runtime manifest.

Ownership after that is deliberately split. Chezmoi acquires — repository skills
are ordinary source files, Git sources are externals pinned to a revision, and
archive sources are exact checksum-pinned inputs. `df-skills` owns everything
after materialisation: reconciliation, packaging and observation. It never
fetches or resets a source, and it never re-enters chezmoi from an apply hook.

`df-skills` treats `~/.agents/skills` as authoritative: every file-backed skill
— repository, Git, archive and provider — is materialised as a real
receipt-owned directory under `~/.agents/skills/<id>`, and undeclared children
are removed without following links. Native provider content remains the source
of truth and is never modified or removed; the registry holds a copy. Real
files, rather than links into the dotfiles store, keep the registry inside the
roots agents already allow themselves to read; OpenCode discovers it natively.
No vendor keeps a copy.

Providers are the escape hatch for content that does not live in this repository.
A provider is an explicit, mutually exclusive contract: a `command` provider is
synced, while a `pack` provider installs and removes individual items. Provider
content stays in native storage, which remains authoritative and is never
modified or removed; the registry publishes a materialised copy. Command and
pack items have no filesystem projection, so they are never packaged.

Machine-local configuration can add sources and providers without committing
credentials, URLs or provider identities.

The apply hook runs acquisition and materialisation, then reconcile, then
package, then observe, in that order. Failures are isolated by boundary: a
missing provider does not block repository links, packaging refuses rather than
repairs a stale link, and reference health is independent of skills. Packaging is
macOS-only — Linux resolves every item unpackaged and removes packs an earlier
apply built.

The contracts — source kinds and lock fields, provider capabilities, receipt and
recovery semantics, packaging determinism — live in
[Skill Lifecycle](.agents/resources/skill-lifecycle.md).

## Code Projects

The `~/dev/` directory organizes projects by ownership and purpose:

- **`~/dev/canva/`** - Work projects—I work at Canva! [Come join!](http://lifeatcanva.com/)
- **`~/dev/me/`** - Personal projects.
- **`~/dev/open/`** - Open source projects. Others, usually.

In repos where I actively develop, I may include a `.me/` directory for helpful scripts, temporary data or jupyter notebooks, etc. These are not managed by chezmoi, and are gitignored globally.

### Tracked Checkouts

A machine can keep any `~/dev/` checkout on the tip of its branch, and built,
by declaring it in its own `chezmoi.toml`. Every apply fast-forwards it and runs
the build; nothing here names the project.

```toml
[data.checkouts.example]
path = "{homeDir}/dev/example"
branch = "main"                  # default: the checked-out branch
build = "make && make check"     # default: none
busyWhen = ["opencode"]          # skip while these run in a terminal
```

A checkout that is dirty, ahead of origin, off its branch, or busy is left
alone. A detached checkout (a build worktree) is synced when `branch` is set. A failed build moves back to the previous commit and rebuilds it. Neither
ever fails the apply.
