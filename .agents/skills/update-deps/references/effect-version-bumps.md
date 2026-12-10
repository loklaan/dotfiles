# Effect Version Bumps

Bump procedure for the pinned `effect` and `@effect/platform-node` packages. For
the pin rule, the import block and the canonical config projection, see
[deno-effect-tools.md](../../coding-chezmoi/references/deno-effect-tools.md).

## Why both packages share one version

`@effect/platform-node@X` declares `@effect/platform-node-shared: "^X"`, a
_caret_. Left unpinned, that caret can float to a newer published release, which
then demands `effect@^<newer>` as a peer. The floated peer no longer matches the
`effect@X` you pinned, so Deno prints a peer-dependency warning. When `X`
already _is_ the newest release the caret has nowhere to float, so the warning
hides — until the next release ships and it silently returns.

## Why the lockfile is frozen

An _unfrozen_ `deno.lock` is auto-rewritten on every run: a union of every
version Deno has ever resolved in that cwd, pulled from its registry metadata
cache and `dep_analysis_cache_v2`. That write races chezmoi's "did this file
change since I wrote it?" tracking. It shows up as a persistent `MM` on
`~/.local/bin/deno.lock` and can stall `mise run update`. `frozen: true` removes
Deno's write trigger and still verifies integrity, so chezmoi's managed copy
stays byte-stable.

The freeze is intentional friction: a normal run does not update the lock.
Bumping is a deliberate three-part act.

## The `transcribe` exemption

`transcribe` passes `--no-lock` in its shebang. It lazily imports
`npm:@huggingface/transformers@^4` through a runtime-assembled specifier that is
deliberately opaque to Deno's graph analyzer (see its source comment), so the
dependency is never in the lock. Under a frozen lock that unlocked dynamic
import would crash at runtime, because Deno refuses to add to a frozen lock and
throws. `--no-lock` makes `transcribe` ignore the lock entirely: it neither
reads nor writes it, so it resolves transformers at runtime without touching the
managed `deno.lock`. `--frozen=false` would NOT work; it lets the tool rewrite
the lock and reintroduces the `MM` race. `transcribe` is macbook-only and
carries a heavy ML tree, so keeping it out of the shared lock avoids bloating
the lock that every lightweight `df-*` tool reads.

The cost of `--no-lock`: nothing holds `transcribe`'s transitive tree, so a new
upstream release reaches it first. When `4.0.0` shipped, the `4.0.0-rc.117`
build resolved `@effect/platform-node-shared@4.0.0` against
`effect@4.0.0-rc.117` and died at startup with `ERR_MODULE_NOT_FOUND`. Bump it
with the other tools, and smoke-test it with an empty cache:
`DENO_DIR=$(mktemp -d) transcribe --help`.

## 1. Confirm the target and read what moved

`npm view effect@<new> version` and
`npm view @effect/platform-node@<new> version` must both print `<new>`. Both
releases must be over 24 hours old (`npm view effect time --json`). Deno 2.9.5
ignores npm releases younger than that by default, so an exact pin on a newer
one fails with "newer than the specified minimum dependency date". Then read the
`effect` changelog between the two versions for moved or removed entry points.
`4.0.0` removed every `effect/unstable/*` path; those modules now import from
`effect/<area>` (`effect/cli`, `effect/process`, `effect/http`, `effect/ai`).

`deno check` does not catch a removed npm subpath. `effect` exports a `./*`
pattern, so `npm:effect@4.1.7/unstable/cli` still resolves — to a file that does
not exist — and type-checks as `any`. Only running the code fails. Run every
tool's tests and `--help`.

## 2. Rewrite the specifiers in lock-step

Miss one and you get a mixed tree. Search `.agents/` too: this skill's reference
and `deno-effect-tool.template.ts` carry pins, and a stale pin in the docs seeds
the next tool with the wrong version. Rewrite **only** `npm:` specifiers
(`perl -pi` works on macOS and Linux alike):

```bash
# in zsh, unquoted $(...) does NOT word-split — pipe into a read loop:
grep -rlE 'npm:(effect|@effect/platform-node)@<old>' chezmoi/src/ .agents/ |
  while IFS= read -r f; do
    perl -pi -e 's#(npm:(?:effect|\@effect/platform-node))\@\Q<old>\E(?=[/"`])#$1\@<new>#g' "$f"
  done
grep -rnF '<old>' chezmoi/src/ .agents/   # every remaining hit is a claim or a record
```

Review each remaining hit by hand. A `verified against effect@<old>` comment or
a "verified for Effect `<old>`" claim moves only after the checks pass at
`<new>`, and an incident note keeps its version. The rewrite skips the Effect v4
reference on purpose: its `EFFECT_VERSION` is not an import and moves only with
the rest of that pin (see "Moving the Effect v4 reference"). It also skips the
OpenCode TUI plugin package, which pins `effect` in a `package.json` and
`bun.lock`; bump those with the update-deps skill's "OpenCode TUI plugin
package" procedure.

## 3. Regenerate the lock from scratch

Lift the freeze for that one command; the config stays frozen. An incremental
`deno cache` keeps the old version's entries and re-resolves them against the
new peers, so drop the lock first:

```bash
rm deno.lock
deno cache --frozen=false --config deno.json <every tool with a unique specifier>
# then confirm every @effect/* key carries <new>, and commit deno.lock
jq -r '.npm | keys[]' deno.lock | grep effect
```

A from-scratch regen re-resolves every ranged dependency to the newest version
it allows (`jsr:@std/yaml@^1`, and `undici`, `ws` and `redis` under
`@effect/platform-node`), so read the lock diff before you commit. The same
24-hour minimum age applies to those ranges: a fresh regen can lock an older
patch than `npm view` shows, and a later regen can float to one that was too new
before. The `jq` check catches both.

**Cache every tool that holds a unique specifier.** A fresh regen must cache all
of them, not just one. The lock is a union: drop it and cache only
`executable_cw`, and you silently lose `jsr:@std/yaml@1` (only `check-runtimes`
and `df-skills` import it), and those tools then die at startup with
`The
lockfile is out of date`. Enumerate the distinct specifiers first, and
exclude `transcribe` (it runs `--no-lock` by design — see the exemption above):

```bash
grep -rhoE '(npm:|jsr:)[^"]+' chezmoi/src/private_dot_local/bin/ chezmoi/src/private_dot_local/lib/ | sort -u
```

## Verify the bump

Typecheck every tool, then run the in-file tests. Both must be clean with the
frozen lock in place:

```bash
deno check --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>
deno test  --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>   # zero flags
```

`.tmpl` tools cannot be checked in place. `mise run lint:tmpl` renders them into
a deployed-layout mirror first.

Zero Deno permission flags prove that test code needs no runtime capability, not
that dependency resolution stayed offline. Deny network at the OS boundary:

```bash
# macOS
sandbox-exec -p '(version 1) (deny network*) (allow default)' \
  deno test --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>

# Linux (util-linux; requires unprivileged user namespaces)
unshare --user --map-root-user --net \
  deno test --config deno.json chezmoi/src/private_dot_local/bin/executable_<tool>
```

A warm cache passes; a missing dependency fails instead of being downloaded. If
Linux disables unprivileged user namespaces, run the zero-permission command in
a container or CI sandbox with networking off.

`deno outdated --update` does NOT apply here: it rewrites semver _ranges_ in a
`deno.json` import map, and these tools use exact specifiers with no import map.
The `grep` lock-step edit above is the update path.

To purge a stale resolution from a box's deno cache (for example, after a bump
leaves old registry metadata behind), clear the registry metadata AND the
analysis DB; the tarball directory alone is not enough:

```bash
rm -rf ~/.cache/deno/npm/registry.npmjs.org/effect \
       ~/.cache/deno/npm/registry.npmjs.org/@effect \
       ~/.cache/deno/dep_analysis_cache_v2*
```

## Moving the Effect v4 reference

`executable_df-effect-v4-reference` pins the upstream source archive by commit,
so its four constants move together:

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
