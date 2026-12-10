# Skill Lifecycle

How skills are resolved, acquired, materialised, reconciled and packaged. This
document owns the contracts. The README keeps only the mental model.

Load this alongside [the system model](system-model.md): the skill lifecycle is one
instance of projection, resolution, materialisation, reconciliation and observation.

**Verified against** `chezmoi/src/private_dot_local/bin/executable_df-skills`,
`chezmoi/src/private_dot_config/private_dotfiles/private_skill-lifecycle.json.tmpl`,
`chezmoi/src/.chezmoidata/skill-lifecycle.yaml`,
`chezmoi/src/.chezmoiexternals/claude-skills.toml.tmpl` and
`chezmoi/src/.chezmoiscripts/run_after_install-060-skills.sh.tmpl`. If this document and
those files disagree, the files win — fix the document.

## Ownership boundary

Chezmoi resolves configuration and acquires content: repository skills are
ordinary source files, Git sources are externals pinned to a revision, archive
sources are exact checksum-pinned inputs. It also projects the manifest and the
acquisition receipts.

`df-skills` owns everything after materialisation — reconcile, package, observe —
and it does not fetch or reset those sources. It never recursively invokes
chezmoi from an apply hook. The one exception is `export`, which refuses to run
when `CHEZMOI` is set.

## Resolution

Inputs:

- `skillLifecycleDefaults.sources` — committed defaults, from `.chezmoidata`.
- Machine-local `skillSources`, `skillProviders`, `skills` — from `chezmoi.toml`.
- `profiles` and `machineProfile` — the gate inputs; `machineProfile` defaults
  to `personal`.

Merge rules:

- A machine-local source whose entry name collides with a default is a hard
  failure.
- Duplicate `id` values are compared case-insensitively and fail.
- `kind` is one of `archive`, `filesystem`, `git`, `repository`.
- Platforms are `darwin` and `linux` only.

A source with `kind = "repository"` whose `path` is outside the store is
**silently rewritten to `filesystem`**. An `archive` or `git` source outside the
store is a failure.

Gates: an empty `platforms` or `profiles` list applies everywhere; a non-empty
list is an opt-in AND gate. Inactive entries are omitted from the runtime
manifest entirely, so they never materialise.

Output: one JSON document at `~/.config/dotfiles/skill-lifecycle.json`, mode
0600 (`df-skills` enforces the mode), with `schema: 2`,
`registry.ownership: "authoritative"`, and the keys `links`, `archives`,
`providers`.

## Source kinds

| Kind | Required | Notes |
|---|---|---|
| `repository` | `path` inside the store, `items` | Normal chezmoi files; owner `chezmoi`; no URL or lock. |
| `git` | `path` inside the store, `url`, `lock`, `items` | `lock` is `{ref, refPolicy, revision}`. |
| `archive` | `path` inside the store, `url`, `lock`, `items` | `url` must be `https://` and contain `lock.ref`. |
| `filesystem` | Absolute `path` outside the store, `items` | Owner `provider`. No lock is read. |

`refPolicy` is `commit` or `tag`. With `commit`, `ref` equals the 40-hex
`revision`. With `tag`, the ref may move upstream, so the revision is what binds.
Either way chezmoi clones and pulls the locked revision, never the ref. The
external's `refreshPeriod` is `168h`, which is what actually re-acquires a Git
source on a later apply.

An archive `lock` is `{algorithm: "sha256", checksum, contentDigest, ref}`.
`checksum` binds the downloaded archive. `contentDigest` is **not** a tree
digest: it is `SHA-256(JSON [[id, treeContentDigest]])`, cross-checked against
the chezmoi-projected acquisition receipt at
`~/.local/share/dotfiles/skills/.inputs/.receipts/<id>.json`. Archive sources
may declare transforms, plus `stripComponents` and `include` on the external.

## Items and links

An item is either an `id` string or a table of `{id, directory, package}`.
`directory` defaults to the id; `package` defaults to false. `directory = "."`
means the source root is itself the selected skill.

- `package` is forced false on Linux.
- A `filesystem` item with `package = true` produces an undecodable manifest:
  the link union requires provider-owned links to be unpackaged. Do not declare
  it.
- Item ids are unique across links, archives and provider items, case-insensitively.
- No link or archive may claim `synced` or `.trash`.
- Each item id must match the skill's `SKILL.md` name.

## Providers

A provider is an explicit contract. Every capability needs a non-empty `argv`,
`timeoutSeconds` in 1..300, and `maxOutputBytes` in 1..1048576. For every
capability, `argv[0]` must equal `lock.executable`. Executables are resolved
exactly and are never shells or `chezmoi`.

`observe` additionally needs a `selector`, at most 256 characters, from a
restricted grammar (`.items`, `.path`, `.[] | select(.k == v) | .id`,
`.path | map(.f)`). Observation must select unique canonical IDs from bounded
JSON.

| Kind | Required capabilities | Item fields | Observation result |
|---|---|---|---|
| `command` | `version`, `observe`, `sync`, `enable` (`{id}`), `disable` (`{id}`) | `id` | Selected IDs |
| `pack` | `version`, `observe`, `install` (`{source}`), `update`, `remove` (`{removeAs}`); `lock.identity` | `id`, `source`, `removeAs` | Installed pack IDs |

Placeholder capabilities must contain their placeholder in `argv`.

Command providers get a provider-wide `sync` on every reconcile, and every
command item is reported as refreshed. Pack `update` is never automatic by
default; `exclusive = true` (default false) permits a provider-wide update only
after observation proves there are no unmanaged packs. Individual pack installs
and removals remain receipt-owned.

Provider content stays in its native storage, which remains authoritative and is
never modified or removed; the registry holds a copy. Content is hashed at
observation time. Command and pack items have no filesystem projection, so they
cannot be packaged.

## Operations

| Operation | Purpose | Exit |
|---|---|---|
| `plan` | Read-only diff of links, providers and packages | 0 iff there are no blockers |
| `observe` | Read-only health of each boundary | nonzero when unhealthy |
| `reconcile` | Converge files, then providers | nonzero when `reconcileHealthy` is false |
| `package` | Build or remove pack archives | nonzero on failure |
| `export` | Write the catalogue | nonzero on failure |

`plan`, `observe`, `reconcile` and `package` accept `--manifest`, `--state-dir`,
`--skills-path`, `--package-dir` and `--reference`. `export` accepts `--out` and
`--repo-root`. Globals are `--help` and `--version`.

`plan` emits `{manifestDigest, links: {creates, replaces, removes, unchanged},
providers: {adds, removes, refreshes}, packages: {creates, replaces, removes,
unchanged}, blockers}`.

`observe` emits `{manifestDigest, sources, providers, registry, packages,
reference, pendingOwnership, healthy}`, where each boundary is
`{healthy: true | false | null, error, message}`.

`reconcile` emits the observation plus `reconcileHealthy`. It deliberately
excludes the `packages` **and** `reference` boundaries, so package drift of any
kind, expected or not, does not fail reconcile.

`package` emits `{changed, packaged, removed}`.

Failures are a single stderr envelope, `{"error", "message", "boundary"}`, with
exit 1. Boundaries are `manifest`, `receipt`, `config`, `sources`, `providers`,
`registry`, `packages`, `reference`, `runtime`, `cli` and `filesystem`.

`plan` and `observe` persist nothing, but they do execute provider `version` and
`observe` binaries, so they are read-only rather than inert.

## State, receipts and crash safety

| Path | Mode | Contents |
|---|---|---|
| `~/.local/state/dotfiles/skill-lifecycle/` | 0700 | State root; `XDG_STATE_HOME` aware |
| `…/receipt.json` | 0600 | Ownership receipt, `schema: 1` |
| `…/receipt.json.tmp` | 0600 | Atomic replacement staging |
| `…/operation.lock` | 0600 | Exclusive flock |

The receipt holds `manifestDigest`, `links`, `providers`, `packages`,
`pendingPublication` and `pendingProvider`. Link entries record `target`,
`contentDigest`, `kind` (`link` or `archive`) and the derived `entries`.
Provider entries record the kind, identity, executable path/digest/version,
observation and owned items. Package entries record the archive path and both
digests.

Reconcile runs files then providers under one lock and only commits the manifest
digest when **all** boundary statuses are okay. Per-entry failures are collected
(`Effect.catch`, concurrency 4) and do not stop siblings.

Crash safety is receipt-driven:

- `pendingPublication` is written before the registry publish, so an
  interrupted publish is recoverable rather than ambiguous.
- `pendingProvider` is written before every provider mutation, with the action,
  the command, `phase: not-achieved | achieved`, `startedFrom` and `expected`.
  Recovery resolves it as `finish`, `retry` or `blocked` from native observation
  — never from assumption.

## Registry reconciliation

The registry lives at `--skills-path`, default `~/.agents/skills`, created 0755.
It is authoritative: it converges to exactly the declared skills.

- Every file-backed item — repository, Git, archive and provider — is published
  as a real receipt-owned directory under `<skills-path>/<id>`. Agents then read
  files inside the roots they already allow, instead of resolving a link out to
  the store.
- Provider items publish a materialised copy. Native provider content stays
  authoritative: it is never modified or removed, and a native change
  republishes on the next reconcile. A tampered registry copy is preserved as
  drift.
- Undeclared children are removed. Symlinks are unlinked without being followed.
  A non-symlink child is removed recursively unless a receipt owns it, in which
  case it is verified and retired (modified output is preserved as drift).
- OpenCode reads the registry natively; its rules arrive as
  `~/.config/opencode/AGENTS.md`. No vendor keeps a copy.

Publishing is staged and atomic: `.df-skills-link-<id>`,
`.df-skills-archive-<id>.new` / `.old`, and `.df-skills-package-<id>-<6>`.

Removal requires a receipt-owned, unchanged tree. Unknown or modified output is
preserved and reported as drift instead of being deleted. The verbatim
preservation errors are the intended diagnostics; do not soften them.

## Apply ordering

One hook owns the whole lifecycle:
`chezmoi/src/.chezmoiscripts/run_after_install-060-skills.sh.tmpl`.

1. **Acquisition and materialisation** — the chezmoi file phase, the
   `claude-skills` external (`type = "archive"`, `exact = true`;
   `type = "git-repo"`), the projected manifest and the acquisition receipts.
2. **reconcile** — `df-skills reconcile`.
3. **package** — `df-skills package`.
4. **observe** — `df-skills observe`, run before any package verdict is
   reported so a packaging failure cannot suppress observation diagnostics.

The hook runs under `set -euo pipefail` and calls `reconcile` bare, so a non-zero
reconcile aborts before packaging and observation. Only packaging is designed to
fail without suppressing observe; reconcile is not.

When reconciliation succeeds but packaging has not run yet, the hook reports
"Registry healthy; package drift deferred to packaging."

## Packaging

Eligible items are manifest links and archives with `package = true` that also
have a matching receipt link. Packaging requires
`registry.ownership = "authoritative"` and a fresh registry for every packaged
item; otherwise it faults `RegistryStale` rather than repairing links.

- Frontmatter is projected to exactly `name`, `description`, `license`,
  `allowed-tools`, `compatibility` and `metadata`, with `name` renamed to the
  pack name.
- Pack name: drop the `lochy:` prefix, lowercase, `claude` → `cc`, non-alphanumeric
  to `-`, truncate to 64 characters, append `.zip`.
- Archives are deterministic: `zip -q -X -D -0 -MM`, members sorted, mtime fixed
  at 1980-01-01. Output is verified with `unzip -Z1`, `unzip -t` and a byte
  comparison of `SKILL.md`.
- The archive cap is 128 MiB. The projection revision is part of the receipt
  digest, so a frontmatter projection change re-packages.
- Packs land in `~/.cache/claude-skill-packs` (0700), created only when a pack is
  actually built. Apply reveals the directory in Finder only when it packaged
  something and `uname -s` is `Darwin`.
- Linux resolves every item unpackaged: it builds nothing and removes packs an
  earlier apply built.

## Export

`df-skills export --out <dir>` writes a `dotfiles-catalogue/v1` tree (exporter
version 0.4.0) from `--repo-root`. It refuses when `CHEZMOI` is set, refuses an
`--out` that overlaps the repository, `~/.agents` or
`~/.local/share/dotfiles`, and requires `chezmoi verify` to pass. Export and
packaging share the same list of verified files, so a catalogue and a pack can
never disagree about the bytes.

## Diagnostics

`df-setup` decodes the same observe envelope and calls observe **without**
`--reference`, so the envelope's `reference` boundary is always null there. It
checks the Effect v4 reference separately (`df-effect-v4-reference status`) and
prints `Run: mise run effect-v4:install` when that is stale. For skill failures
it reports one actionable boundary, in this precedence: ownership, then a
specific source, then a specific provider, then registry, then packages, then
reference.

When no manifest is projected, the hook reports "Skills are disabled because no
manifest was projected." and `df-setup` reports "No schema-2 skills manifest is
projected on this machine".

## Invariants

- `df-skills` never fetches or resets a source, and never re-enters chezmoi from
  an apply hook.
- `~/.agents/skills` converges to exactly the declared skills: every file-backed
  entry, provider included, is a real materialised directory; native provider
  content stays authoritative and is never modified or removed.
- A receipt-owned, unchanged tree is retired on opt-out; modified output is
  preserved and reported as drift rather than deleted.
- Git sources clone and pull the locked revision, never the ref.
- Acquisition/materialisation → reconcile → package → observe, in one
  `run_after_install` hook; a non-zero reconcile aborts before packaging and
  observation.
- A missing provider does not block repository links, packaging cannot change
  links, and reference health is independent of skills — within a single
  `df-skills` invocation.
- Reconciliation records one pending provider mutation before invoking the
  provider and resolves it from native observation after interruption.
- Provider-wide update is refused because observed items are unmanaged.
