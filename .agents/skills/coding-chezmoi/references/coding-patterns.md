# Coding Patterns

## Bash Script Conventions

Generic shell scripting patterns are covered by the `lochy:coding:shell` skill. This section adds conventions specific to this dotfiles repository.

### Boilerplate

Standalone and bin bash scripts MUST include these elements in order. Lifecycle scripts in `chezmoi/src/.chezmoiscripts/` use the shorter prelude form in [Lifecycle scripts](#lifecycle-scripts) instead. Sourced library files (e.g., `bash-logging.sh`) follow their own conventions.

**Secret-output exception:** utilities such as `github-token` whose stdout is a credential API must omit `setup_session_logging`; it tees stdout into a log. They may still source the library for help and error reporting. Credential writers must suspend `xtrace` before reading or generating secret values, restore its previous state afterward, and pass secrets to subprocesses through private files or environment variables, never argv. See [Secrets Architecture](../../../rules/secrets-architecture.md).

**Before-script exception:** a `run_before_` script needing current helpers sources `{{ .chezmoi.sourceDir }}/private_dot_local/lib/bash-logging.sh` instead of the installed library, which still belongs to the previous apply.

```bash
#!/usr/bin/env bash
set -euo pipefail

IFS=$'\n\t'

# Normalize TMPDIR (strip trailing slash for consistent path construction)
TMPDIR="${TMPDIR:-/tmp}"
TMPDIR="${TMPDIR%/}"

# Source shared logging library and setup session logging
source "${HOME}/.local/lib/bash-logging.sh"
setup_session_logging "$(basename "$0")" "topic"

#/ Usage:
#/   script-name.sh [OPTIONS]
#/
#/ Description:
#/   Brief description of what this script does.
#/
#/ Environment Variables:
#/   ENV_VAR: Description of environment variable (if any)
#/
#/ Options:
#/   --option:    Description of option
#/   --help:      Display this help message
usage() { grep '^#/' "$0" | cut -c4-; }

parse_args() {
  if [ -z "${REQUIRED_VAR:-}" ]; then
    usage
    echo "" >&2
    fatal "Missing required environment variables."
  fi

  while [ "$#" -gt 0 ]; do
    case "$1" in
      --help)
        usage
        exit 0
        ;;
      --option)
        shift
        ;;
      *)
        usage
        fatal "Unknown argument: $1"
        ;;
    esac
  done
}

main() {
  parse_args "$@"

  log_step "Starting main task"
  log_detail "Sub-task or detail"

  # Main script logic here
}

main "$@"
```

### Lifecycle scripts

Every script in `chezmoi/src/.chezmoiscripts/` is a `.sh.tmpl` that opens with a
literal shebang on line 1 (after any `{{- … -}}` gate, which trims to
nothing), then the shared `script-prelude` partial with the script's log topic,
then a 1-3 line `#` comment saying what it does:

```bash
{{- if eq .chezmoi.os "linux" -}}
#!/usr/bin/env bash
{{ includeTemplate "script-prelude" "fonts" }}
# Refreshes the fontconfig cache after chezmoi unpacks fonts.
# fonts: {{ include ".chezmoiexternals/fonts.toml.tmpl" | sha256sum }}

main() { ...; }

main
{{ end -}}
```

- The prelude supplies `set -euo pipefail`, `IFS`, `TMPDIR` normalisation,
  `source ~/.local/lib/bash-logging.sh` and `setup_session_logging`. Extra
  libraries (`pitchfork-lifecycle.sh`, `tool-cache-sync.sh`) are sourced
  explicitly after it.
- chezmoi passes no arguments: no `#/` usage block, `usage()`,
  `bl_parse_help` or `parse_args`; call `main` without `"$@"`.
- The shebang must stay on line 1 of the rendered output (`check-runtimes`
  reads it).
- `run_onchange_` scripts record success whenever they exit 0. A missing
  prerequisite must render the script empty (`lookPath`/`stat` gate, retried
  next apply) or exit non-zero — never warn and exit 0.

### Key Conventions

- Use the `log_*` shapes for messages, never hand-write glyphs into `info`/`warning`:
  `log_step` (`›`, script scope), `log_detail` (`╍`, outcome), `log_warn` (`╍`, problem),
  `log_ok`/`log_skip`/`log_fail`/`log_note` (summary block), `log_cont`/`log_warn_cont` (continuation)
- Every script passes its lowercase topic as the second argument to
  `setup_session_logging` (`"packages"`, `"skills"`, `"mcpproxy"`, …); every
  structured line is tagged with the padded topic column. Topics are declared
  in the Full Topic Map of `codebase-structure.md`
- Messages start with a capital and lead with a verb; steady state prints
  nothing; verify silently and warn only on failure
- Commands whose output is only useful on failure go through `run_quiet`
  (notable lines to the log, full dump to the terminal on failure)
- ALWAYS use `info`, `warning`, `error`, `fatal` for the level prefix (never raw `echo`)
- No-newline variants: `infof`, `warningf`, `errorf`, `fatalf`
- Low-level colored output: `_print` (newline), `_printf` (no newline)
- Usage docs use `#/` prefix, extracted by `usage()` — never skip the `usage()` function
- Runnable scripts aren't sourceable — don't wrap in `if [[ "${BASH_SOURCE[0]}" = "$0" ]]`

## Zsh Header Styles

### Style 1: Function and Section Comments

For functions and section dividers within files. No space between the block and the function. First line is `#|-------|#`, other lines start with `#|` and do NOT end with `|`.

```zsh
#|------------------------------------------------------------|#
#| Brief title describing the functionality
#|
#| Optional multiline description
#| explaining what this function provides
#|
function my_function() {
  # Implementation
}
```

### Style 2: File Headers

For files/modules of significance and complexity. Space before and after the header. All lines have opening `#|`, content, and closing `|` aligned to the right border.

```zsh
#|-----------------------------------------------------------------------------|
#| INIT MODULE: Module Name                                                    |
#|-----------------------------------------------------------------------------|
#|                                                                             |
#| Purpose:                                                                    |
#|   Detailed description of what this module does.                            |
#|                                                                             |
#| Responsibilities:                                                           |
#|   - First responsibility                                                    |
#|   - Second responsibility                                                   |
#|                                                                             |
#|-----------------------------------------------------------------------------|
```

## Bitwarden Secrets Guard

All templates that consume secrets use this guard pattern: the token's *value*
is read only to gate the call, then the token-file PATH (never the value) is
handed to the `bws-get-or-empty` wrapper, which fetches via `BWS_ACCESS_TOKEN`
so the secret never lands on any process argv. When the token file is missing,
templates silently skip secret resolution so `chezmoi apply` succeeds without
BWS configured.

```go
{{- $bwsToken := "" -}}
{{- if and (lookPath "bws") (stat .bwsTokenPath) -}}
{{-   $bwsToken = include .bwsTokenPath | trim -}}
{{- end -}}
{{- $bwsGet := joinPath .chezmoi.homeDir ".local/lib/bws-get-or-empty" -}}
{{- $value := "" -}}
{{- if and (ne "" $bwsToken) (stat $bwsGet) -}}
{{-   $value = output $bwsGet .bwsIdSomeSecret .bwsTokenPath | trim -}}
{{- end -}}
{{- if ne "" $value }}
...use $value...
{{- end }}
```

See `.agents/rules/secrets-architecture.md` for the full secrets model.

## Common Template Patterns

### New Machine Data

Ship new prompts, exact-text `install.sh` `--promptString`/`--promptBool` seeds and `dig`-guarded reads together. Existing machine caches are not seeded by `chezmoi apply`; a bare read of a new key can abort fleet updates.

### OS-Specific Configuration

```go
{{ if eq .chezmoi.os "darwin" -}}
export HOMEBREW_PREFIX="{{ .brewprefix }}"
export PATH="{{ .brewprefix }}/bin:$PATH"
{{ else if eq .chezmoi.os "linux" -}}
export PATH="/usr/local/bin:$PATH"
{{ end -}}
```

### WSL Detection

```go
{{ if eq .chezmoi.os "linux" -}}
{{   if (.chezmoi.kernel.osrelease | lower | contains "microsoft") -}}
export WSL=1
export DISPLAY=${DISPLAY:-$(grep -Po '(?<=nameserver ).*' /etc/resolv.conf):0}
{{   end -}}
{{- end }}
```

### Homebrew Prefix

```go
{{- $brewprefix := (if eq .chezmoi.arch "arm64" "/opt/homebrew" "/usr/local") -}}
```

Or use `.brewprefix` from data variables (defined in `.chezmoi.toml.tmpl`).

### Package Lists

Package lists live in `chezmoi/src/.chezmoidata/packages.yaml` (`packages.darwin.{taps,brews,casks}`,
`packages.linux.{common,apt,apk,yum}`), not inline in templates. Always use
`sortAlpha | uniq` when processing them:

```go
{{ $brews := .packages.darwin.brews -}}

brew bundle --no-lock --file=/dev/stdin <<EOF
{{ range ($brews | sortAlpha | uniq) -}}
brew {{ . | quote }}
{{ end -}}
EOF
```

### Conditional Sections

```go
{{- if ne "" .emailWork -}}
[includeIf "gitdir:~/dev/canva/**"]
  path = ~/.config/git/canva.config
{{ end -}}
```

### Multi-Platform Paths

```go
{{- $fontDirs := dict "darwin" "Library/Fonts" "linux" ".local/share/fonts" -}}
{{- $fontDir := get $fontDirs .chezmoi.os -}}
```

## Modify Patterns

### JSON Merge

For `modify_` templates that transform existing JSON files:

```go
{{- /* chezmoi:modify-template */ -}}
{{- $base := fromJson (default "{}" .chezmoi.stdin) -}}
{{- $newData := includeTemplate "shared-config-tmpl" . | fromJson -}}
{{ $base | setValueAtPath "key.path" $newData | toPrettyJson }}
```

### Entry-Level Merge for Shared JSON

When chezmoi shares ownership of a JSON collection with external tools, `setValueAtPath` is destructive — it replaces the entire value. Instead, merge at the entry level using a field as identity key. `chezmoi/src/private_dot_mcpproxy/modify_private_mcp_config.json` keeps runtime state on each server (`quarantined`, `created`, `updated`, `oauth`) while overlaying the declared catalogue:

```go
{{- /* chezmoi:modify-template */ -}}
{{- $base := fromJson (default "{}" .chezmoi.stdin) -}}
{{- $catalogue := includeTemplate "mcp-catalogue-tmpl" (dict "data" . "secrets" true) | fromJson -}}
{{- $existingServers := list -}}
{{- if hasKey $base "mcpServers" -}}
{{-   $existingServers = get $base "mcpServers" -}}
{{- end -}}
{{- $mergedServers := list -}}
{{- $placed := list -}}
{{- range $existing := $existingServers -}}
{{-   $name := get $existing "name" -}}
{{-   if and (hasKey $catalogue $name) (not (has $name $placed)) -}}
{{-     $mergedServers = append $mergedServers (merge (deepCopy (get $catalogue $name)) $existing) -}}
{{-     $placed = append $placed $name -}}
{{-   end -}}
{{- end -}}
{{- range $name := keys $catalogue | sortAlpha -}}
{{-   if not (has $name $placed) -}}
{{-     $mergedServers = append $mergedServers (get $catalogue $name) -}}
{{-   end -}}
{{- end -}}
{{- $base = $base | setValueAtPath "mcpServers" $mergedServers -}}
```

**How it works:**

1. Existing entries keep their deployed order, so an apply with no catalogue change rewrites nothing
2. Each managed entry is deep-copied before `merge` overlays the deployed fields, because sprig's `merge` writes into its destination
3. Servers absent from the catalogue are dropped; new servers follow by name

Use for any `modify_` template where chezmoi shares ownership with external tools. The identity key depends on context (`name` for MCP servers, `matcher` for hooks, etc.).

### Testing Modify Templates

Verify modify templates before applying:

```bash
# Preview full rendered output (merges with existing target file)
chezmoi cat ~/.target/file.json

# Show diff between current target and what chezmoi would write
chezmoi diff ~/.target/file.json

# Dry-run apply with verbose output
chezmoi apply --dry-run --verbose ~/.target/file.json
```

All three commands read the existing target file into `.chezmoi.stdin` automatically. No manual piping needed — chezmoi handles the stdin injection for modify templates.

If `.chezmoi.stdin` errors with `map has no entry for key "stdin"`, the file has the wrong name — modify templates must NOT use the `.tmpl` suffix (use the `chezmoi:modify-template` annotation instead).

### Section Markers for Plain Text and TOML

When a `modify_` template manages plain text or TOML (not JSON), use markers to cordon off chezmoi's section. This is the recommended pattern for TOML files because chezmoi has no built-in TOML parse/serialize functions (`fromToml`/`toToml` do not exist).

**Important:** `modify_` files must NOT use the `.tmpl` suffix. The `chezmoi:modify-template` annotation handles template rendering. Adding `.tmpl` causes chezmoi to treat the rendered output as literal file content rather than processing it as a modify template.

```go
{{- /* chezmoi:modify-template */ -}}
{{- $existing := default "" .chezmoi.stdin | trim -}}
{{- $startMarker := "# --- BEGIN CHEZMOI MANAGED SECTION ---" -}}
{{- $endMarker := "# --- END CHEZMOI MANAGED SECTION ---" -}}

{{- /* Build the managed section with markers */ -}}
{{- $content := includeTemplate "some-config-tmpl" . | trim -}}
{{- $ourSection := printf "%s\n%s\n\n%s\n%s" $startMarker "# This section is managed by chezmoi. Do not edit manually." $content $endMarker -}}

{{- if contains $startMarker $existing -}}
  {{- /* Section exists — replace it, preserve content before and after */ -}}
  {{- $parts := splitList $startMarker $existing -}}
  {{- $before := index $parts 0 | trim -}}
  {{- $afterParts := splitList $endMarker (index $parts 1) -}}
  {{- $after := "" -}}
  {{- if gt (len $afterParts) 1 -}}
    {{- $after = index $afterParts 1 | trim -}}
  {{- end -}}
{{ $ourSection }}

{{ if ne "" $before -}}
{{ $before }}

{{ end -}}
{{ $after }}
{{- else if ne "" $existing -}}
  {{- /* First time — prepend our section to existing config */ -}}
{{ $ourSection }}

{{ $existing }}
{{- else -}}
  {{- /* No existing file */ -}}
{{ $ourSection }}
{{- end }}
```

Use for non-JSON config files (TOML, INI, gitconfig, etc.) where chezmoi owns a section but other tools may add content outside it. On first apply, existing keys that overlap with chezmoi's managed section will be duplicated — clean them up manually once.

## Content-Hash Embedding

When a `run_onchange_` script depends on files outside its own content, embed a composite hash as a template comment. Chezmoi tracks the rendered script content — when the hash changes, the script re-runs.

```go
{{- $filesGlob := joinPath .chezmoi.sourceDir "path/to/sources" "**" -}}
{{- $hash := include ".chezmoiexternals/relevant-file.toml" | sha256sum -}}
{{- $srcPrefix := printf "%s/" .chezmoi.sourceDir -}}
{{- range (glob $filesGlob | sortAlpha) -}}
{{-   if stat . -}}
{{-     if not (stat .).isDir -}}
{{-       $hash = printf "%s%s" $hash (include (trimPrefix $srcPrefix .) | sha256sum) -}}
{{-     end -}}
{{-   end -}}
{{- end }}
#!/usr/bin/env bash
# content-hash: {{ $hash | sha256sum }}
```

Key details:

- `glob` returns absolute paths — strip `.chezmoi.sourceDir` + `/` prefix for `include`
- Use `stat` to filter out directories (glob `**` matches both)
- Use `sortAlpha` for deterministic ordering
- Combine with per-item runtime hashing for granular skip logic
