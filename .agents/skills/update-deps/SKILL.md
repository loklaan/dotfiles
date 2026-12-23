---
name: update-deps
description: >-
  Update pinned dependencies across this dotfiles repo — chezmoi externals,
  mise tools, Homebrew formulae, and Linux packages. Use when asked to update,
  bump, or check for outdated dependencies.
context: fork
allowed-tools: Bash,Read,Edit,Glob,Grep,WebFetch,AskUserQuestion
---

# Update Dependencies

Check every pinned dependency source in this repo for available updates,
present a summary, and apply chosen bumps.

Most bumps arrive without this skill. `.github/workflows/deps-bump.yml` runs
weekly (and on `workflow_dispatch`) on `loklaan/dotfiles` only:

- **bump** runs `mise lock --global --bump` against the repo's mise config and
  opens or updates the `deps/mise-lock` PR.
- **verify** runs `mise install --locked` with an empty data dir on
  `ubuntu-latest` (linux-x64), `macos-latest` (macos-arm64) and
  `macos-15-intel` (macos-x64).
- **Renovate** is not a workflow job. The hosted Renovate GitHub App, installed
  on `loklaan/dotfiles` only, opens PRs for GitHub Actions, chezmoi externals
  and inline `# renovate:` pins (see `renovate.json`; its mise manager is
  disabled).

Nothing auto-merges. Use this skill for an off-cycle bump, for sources CI does
not cover (Homebrew, Linux packages, model pins), or to
review a CI PR.

## Prerequisites

- `gh` CLI must be available and authenticated
- `mise` must be on PATH
- `brew` must be available (macOS only — skip Homebrew checks on Linux)

## Dependency Sources

### 1. Chezmoi externals — commit-pinned archives

**Files:** `chezmoi/src/.chezmoiexternals/zsh.toml.tmpl`, `chezmoi/src/.chezmoiexternals/tmux.toml.tmpl`, `chezmoi/src/.chezmoiexternals/micro.toml.tmpl`

These pin GitHub repos to a full 40-character commit SHA in the archive URL.
A `# renovate:` comment above each URL names the repo and the branch it
tracks; Renovate's regex manager reads it:

```
# renovate: datasource=git-refs depName=https://github.com/{owner}/{repo} currentValue={branch}
url = "https://github.com/{owner}/{repo}/archive/{sha}.tar.gz"
```

**Procedure:**

1. Parse each `[...]` entry, extracting `owner/repo` and the pinned hash from
   the URL.
2. For each repo, fetch the latest commit on the default branch:
   ```
   gh api repos/{owner}/{repo}/commits?per_page=1 --jq '.[0].sha'
   ```
3. Compare the latest SHA against the pinned SHA.
4. Record: entry name, repo, pinned hash, latest hash, behind (yes/no).

### 2. Chezmoi externals — tag-pinned releases

**Files:** `chezmoi/src/.chezmoiexternals/fonts.toml.tmpl`

These pin to a release tag in the URL, under a
`# renovate: datasource=github-releases depName={owner}/{repo}` comment:

```
url = "https://github.com/{owner}/{repo}/releases/download/{tag}/..."
```

**Procedure:**

1. Parse the URL to extract `owner/repo` and the pinned tag.
2. Fetch the latest release:
   ```
   gh api repos/{owner}/{repo}/releases/latest --jq '.tag_name'
   ```
3. Compare against the pinned tag.
4. Record: entry name, repo, pinned tag, latest tag, behind (yes/no).

### 3. Mise tools

**Files:** `chezmoi/src/private_dot_config/mise/config.toml` (requests) and
`chezmoi/src/private_dot_config/mise/mise.lock` (resolved versions, URLs and
checksums for `macos-x64`, `macos-arm64` and `linux-x64`)

Three tools have no `macos-x64` upstream artifact and are gated with
`os = ["macos/arm64", "linux/x64"]`: `delta`, `pitchfork` (Homebrew fallbacks
in `packages.darwin.x64_brews`) and `sarif-rs` (not installed on Intel Macs).
Keep that gate when bumping them; a missing asset in the lock is expected.

The config sets `locked = true` (scoped to the global config by
`locked_scopes = ["global"]`), so every install replays the lock. A request
such as `"latest"` or `"1"` moves only when the lock is bumped.
`minimum_release_age = "4d"` holds back fuzzy requests that resolve to a
release less than 4 days old. Exact pins are not filtered.

Run every mise command against the repo copy, not live `~/.config/mise`,
from a directory outside any project:

```bash
SRC="$(dirname "$(chezmoi source-path ~/.config/mise/config.toml)")"
export MISE_CONFIG_DIR="$SRC"
cd "$(mktemp -d)"
```

`MISE_GLOBAL_CONFIG_FILE` is NOT sufficient: mise still loads the live
`~/.config/mise/config.toml` at higher precedence and can resolve the wrong
pin. `MISE_CONFIG_DIR` pointing at the source dir makes it the only global
config. Never delete `mise.lock`; it is the locked install's source of truth.

**Procedure:**

1. `mise lock --global --bump --dry-run --json` lists fuzzy (`latest`/prefix)
   version changes. It prints `[]` when nothing moves. Exact pins are never
   moved by `--bump`.
2. `mise outdated --bump` lists exact pins that have newer releases.
3. Record: tool name, request, locked version, latest version, behind (yes/no).

**Bumping an exact pin (e.g. `opencode`):**

1. Edit the pin in `$SRC/config.toml` (e.g. `opencode = "2.6.4"`).
2. Lock only that tool: `mise lock --global opencode`. Bare
   `mise lock --global` also refreshes/bumps other `latest` tools; and
   `mise lock --global opencode@X` updates the lock without rewriting the
   exact pin, causing a request/lock mismatch.
3. Install before applying: `mise install --locked`. Verify with
   `mise exec -- opencode --version`.
4. Check the lock installs from an empty data dir using a temp projection where
   `.mise` is a real directory, not the source symlink:
   ```bash
   tmp=$(mktemp -d)
   cp "$SRC/config.toml" "$SRC/mise.lock" "$tmp/"
   cp -a "$SRC/dot_mise" "$tmp/.mise"
   MISE_CONFIG_DIR="$tmp" MISE_DATA_DIR="$(mktemp -d)" mise install --locked --dry-run
   ```
5. Only then `chezmoi apply` (deploys live config/lock), and restart the
   affected daemon (e.g. `pitchfork restart df-opencode-serve`). Never apply
   before the new version is installed: the live config selects it, shims
   fail `Tool not installed`/`Missing tool version`, and the watched daemon
   crash-loops. The install-dir watch can restart onto the old pin before
   apply, so an explicit restart after apply is required. Never run
   `mise upgrade --bump` for repo pins: it rewrites config files (live config
   if unisolated).

### 4. Homebrew formulae and casks

**File:** `chezmoi/src/.chezmoidata/packages.yaml` (`packages.darwin.brews`,
`.casks`, `.taps`), consumed by
`chezmoi/src/private_dot_local/bin/executable_install-my-packages.tmpl`

Brew is unlocked by design. `chezmoi apply` runs `brew bundle --no-upgrade`,
so it installs only what is missing; `mise run update` (`df-task-update`)
upgrades formulae and casks. A plain CLI binary that has a mise registry
backend belongs in the mise config (locked), not here.

`packages.darwin.x64_brews` holds Intel-only fallbacks (`git-delta`,
`pitchfork`) and is rendered only on non-arm64 Macs; check those too when
reviewing brew packages.

**Procedure (macOS only):**

1. Read the formula and cask names from `packages.yaml`.
2. Run `brew outdated --formula` and `brew outdated --cask` to check installed
   versions against upstream.
3. Check for deprecated/disabled formulae:
   ```
   brew info --json=v2 {formula} | jq '.formulae[0].deprecated, .formulae[0].disabled'
   ```
   Only check formulae that are actually installed — skip ones not yet on this
   machine.
4. Record: package name, type (formula/cask), current version, latest version,
   deprecated (yes/no).

**Note:** Brew packages are not version-pinned in the template — they install
whatever Homebrew resolves. The main value here is catching deprecated/disabled
packages and confirming the list is still sensible.

### 5. Linux packages

**File:** `chezmoi/src/.chezmoidata/packages.yaml` (`packages.linux.common`, plus
the per-distro `apt`, `apk` and `yum` lists). These are not version-pinned.

**Procedure:**

1. Read the package names from `packages.yaml`.
2. Flag any packages that are known to have been renamed or removed from major
   distros (use your knowledge — no automated check needed).
3. Record: any flagged packages with notes.

### 6. Private skills repo

**File:** `chezmoi/src/.chezmoiexternals/claude-skills.toml.tmpl` (the generic skill-source externals file; the filename is legacy)

This is a `git-repo` external with `refreshPeriod = "168h"`.

**Procedure:**

1. Note the current refresh period.
2. Check if the staging directory exists (`~/.local/share/private-claude-skills`).
3. If it exists, check if the local clone is behind origin:
   ```
   git -C ~/.local/share/private-claude-skills fetch --dry-run 2>&1
   ```
4. Record: whether a refresh is pending or the clone is up-to-date.

### 8. opencode model pins

**Files:** `chezmoi/src/.chezmoidata/profiles.json` (default `model`, `small_model`,
`provider_block`, and the `oh_my_opencode_slim` preset models) and the local
plugin pins in `chezmoi/src/private_dot_config/opencode/modify_private_opencode.json` /
`modify_cli.json`. The templates only project these values.

Model IDs are provider-prefixed strings (e.g. `{provider}/{model}`) that
opencode resolves against the [models.dev](https://models.dev) token database.
Pinned IDs drift as providers ship new versions.

**Procedure:**

1. Read the profile data for pinned model IDs. Record each pin's location
   (profile + tier + key) and the current ID.
2. Fetch the models.dev catalogue as the source of truth:
   ```
   curl -fsSL https://models.dev/api.json
   ```
   Fall back to https://github.com/anomalyco/models.dev if the endpoint is down.
3. For each pin, look up the latest ID in the same provider + family. Match
   the existing channel (stable vs preview) unless the user wants to switch.
4. Record: file, key, current ID, latest ID, behind (yes/no).

**Note:** model IDs change format frequently (date suffixes, version numbers,
preview tags) and provider prefixes or upstream org names occasionally get
renamed (e.g. the catalogue repo moved from `sst/models.dev` to
`anomalyco/models.dev`). Always verify against models.dev — never guess from
memory.

**Never pin a mode alias.** opencode can add an `<id>-<mode>` model for each
key of a models.dev entry's `experimental.modes`: `-fast`, `-flex`, `-pro`, and
Astra's `-ultrafast`. They are not catalogue models. A Mac lists them, but Coder
boxes on the same opencode version do not, so such a pin breaks there. Pin the
base ID. Some `-pro` IDs, such as `gpt-5.5-pro`, are real catalogue models;
check models.dev.

**Judging a swap — not just freshness.** A newer model ID can still be the wrong
slot. Before bumping, check:

- **Family anchor.** Every omo category/agent is anchored to a model *lineage*
  that carries the role's character; changing lineage is a behaviour change, not
  a version bump. `writing`/`artistry` voice and `visual-engineering` taste are
  family-critical — and effectively unbenchmarkable, since no eval measures prose
  voice or design taste. `ultrabrain`/`deep`/`unspecified-high` are
  family-agnostic: give them the strongest reasoner.
- **Cost vs taste is a per-profile preference.** E.g. personal-profile
  `visual-engineering` trades taste for cost — the user supplies their own taste.
- **Scrutinise benchmarks.** Vendor tables swing wildly by harness (same model
  and benchmark: 90.6 vendor scaffold vs 74.5 on Vals.ai). Prefer independent
  sources (Artificial Analysis, Vals.ai); treat vendor cards as directional.
- **Check capability gates, not just score.** Input modalities (image vs
  video/PDF), output-token price, and max output length can veto an otherwise
  superior model. Measure latency separately — one "flash" tier can be ~2×
  faster than another even at higher reasoning effort.

## Output

Present a single markdown table grouped by source:

```
| Source | Entry | Current | Latest | Status |
|--------|-------|---------|--------|--------|
| zsh externals | zplug | 2.4.2 | 2.4.2 | current |
| zsh externals | oh-my-zsh | 7ea8a93 | abc1234 | behind |
| mise | deno | 2.5.4 | 2.8.0 | behind |
| brew | git | 2.47.0 | 2.48.1 | behind |
| opencode model | categories.ultrabrain | {provider}/{old-id} | {provider}/{new-id} | behind |
...
```

## Applying Updates

1. Ask the user which entries to bump (they may say "all", name specific ones,
   or skip).
2. For each chosen entry, edit the source file:
   - **Commit-pinned externals:** replace the old SHA in the URL with the full
     40-character new SHA. Keep the `# renovate:` comment above it.
   - **Tag-pinned externals:** replace the old tag with the new tag.
   - **Mise tools:** set `MISE_CONFIG_DIR` to the source mise dir as in
     section 3. Fuzzy requests (`"latest"`, `"1"`): `mise lock --global --bump`
     (leaves exact pins unchanged). Exact pin: edit `config.toml`, then
     `mise lock --global <tool>` (named tool only). Always commit
     `config.toml` and `mise.lock` together, install `--locked` before
     `chezmoi apply`, verify the binary, and restart the affected daemon. See
     section 3 for the empty-data-dir projection check (the source `.mise`
     symlink is refused).
   - **Brew/Linux packages:** no file edit needed (not version-pinned), but
     remove deprecated entries if the user agrees.
   - **opencode model pins:** replace the ID string in place. Preserve
     the provider prefix exactly as models.dev publishes it.
3. Verify with `chezmoi diff` (and, for mise, the empty-data-dir check above).
   Do not run `chezmoi apply`; that is the user's call.
4. Commit with a message like `update zsh plugins, mise tools, and nerd-fonts`.

## Effect version bumps

The `effect` and `@effect/platform-node` npm pins in the Deno tools follow a
different procedure: a frozen lockfile, a lock-step specifier rewrite, and a
from-scratch lock regeneration. See
[effect-version-bumps.md](references/effect-version-bumps.md).
