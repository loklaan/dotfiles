# OpenCode

The dotfiles install one OpenCode: version 2, from mise. OpenCode 1 and the
side-by-side `opencode2` arrangement are gone. This page records the shape and
the decisions that a future change must not undo by accident.

## Layout

| Item | Path |
|---|---|
| Binary | mise `opencode` (`github:anomalyco/opencode`, major `2`) |
| Global config | `~/.config/opencode/opencode.json` (native V2 shape, chezmoi-rendered) |
| Terminal client config | `~/.config/opencode/cli.json` |
| Global instructions | `~/.config/opencode/AGENTS.md` (shared rules, frontmatter stripped) |
| Local plugins | `~/.config/opencode/plugins/` |
| Database | `~/.local/share/opencode/opencode.db` (default path) |
| Service | `opencode serve --service`, pitchfork `df-opencode-serve`; loopback behind nginx by default, or a direct bind when `[data.opencode.serve].port` is set |
| Web/pair | `df-opencode-pair` (`opencode pair --url <public>`) |
| Config template | `chezmoi/src/private_dot_config/opencode/modify_private_opencode.json` |

There is no wrapper and no `OPENCODE_CONFIG_DIR` / `OPENCODE_DB` override. Do not
reintroduce one without a reason that survives the reasons they were removed:

- The old wrapper existed because OpenCode 2 read OpenCode 1's config and
  database. With one version there is nothing to separate, and the wrapper's
  env vars were a footgun: OpenCode 1 read them too, and the shared background
  service inherited whichever client started it.
- XDG overrides remain forbidden. They are inherited by every child process and
  break mise, git, gh and chezmoi inside the agent's shell.

## Config rules

- Native V2 field names: `plugins`, `agents`, `providers.settings`,
  `mcp.servers`, `update`, `policies`, `snapshots`, `experimental`.
- `instructions` **is** supported by V2 (verified against 2.2.5 by inspecting the
  session's `core/instructions` blob). Global rules arrive through `AGENTS.md`;
  `.agents/rules/*.md` in a project is listed in `instructions`, matching what
  OpenCode 1 loaded.
- Provider admission is an explicit deny-all `policies` entry followed by
  allows, derived from `profiles.json`. It is not decoration: credentials in
  `auth.json` are shared legacy state and a denied provider never activates.
- `small_model` no longer exists; the cheap title model is `agents.title.model`.
- Todos are off by default in V2. `experimental.todo` is on to preserve the
  working style.
- LSP: V2 accepts an `lsp` block but does not run language servers, expose LSP
  tools, or produce diagnostics. Do not add configuration that assumes it does.

## Plugin API

OpenCode 1 plugins do not load in OpenCode 2. Local plugins use a default export
with `{ id, setup(ctx) }`:

- hooks: `ctx.tool.hook("execute.before", …)`, `ctx.session.hook("prompt", …)`,
  `ctx.session.hook("title", …)`
- events: `ctx.event.subscribe({ signal })`; payloads are `{ type, data }`
- cleanup: return a function from `setup`
- tools: `ctx.tool.transform((editor) => editor.add({ … }))`

V2 event shapes the tmux-resurrect plugin depends on (asserted by the live
contract test): `session.created` carries `data.sessionID` and, for a child,
`data.parentID`; `session.deleted` carries `data.sessionID`. There is no
`properties.info` envelope and no reliable `dispose` on process exit.

Plugins are pinned exactly. The old OMO cache-busting bridge is deleted with
OMO; changing the pin triggers a reinstall on the next launch.

### Session topics

`dotfiles:session-topics` (`session-topics.ts`) is a global plugin that is
opt-in per project. When the project root (`ctx.location.project.directory`) has
`.opencode/session-topics.json` (`{ version, topics: [{ name, description }] }`),
its `title` hook receives `{ sessionID, model, system, messages, options }` and
maps the session's first message to a parent topic. It asks the title model once
via `experimental.generate.text` for classification, appends a new topic when
none fits, reuses a stored per-session mapping, and otherwise fails open with the
existing topic list. It adds one `{ type: "text", text }` part to `event.system`
to prefix the title as `<Topic>: <title>`. Without that file it does nothing; a
malformed file is logged and left untouched. Tests: `tests/session-topics/`.

## Session history

Three stores exist because three generations of OpenCode wrote to different
places:

| Store | Written by | Shape |
|---|---|---|
| `opencode.db` | 1.19, then V2 in place | unified database |
| `opencode2.db` | the side-by-side `opencode2` daemon | SQLite, V2 schema |
| `storage/` | 1.1.x and earlier | JSON per session, message and part |

They share no session ids. Retiring a binary therefore hid its history rather
than deleting it, so consolidation is explicit: `df-opencode-migrate`.

```bash
df-opencode-migrate status            # per store: sessions, imported, pending
df-opencode-migrate merge --dry-run   # the plan, nothing written
df-opencode-migrate merge             # snapshot, import, verify, archive
```

- **Database sources** are copied with their `-wal`/`-shm` and exported from the
  copy with `OPENCODE_DB=<snapshot> opencode --standalone session export <id>`,
  so V2's migration runner never touches the original.
- **JSON sources** have no exporter left that can read them (1.19 reports
  "Session not found"), so the tool rebuilds the bundle `session import`
  accepts from the session, message and part files.
- **Imports go through the running service**, not a private server, so the
  process that owns the database is the only writer. A standalone import is
  used only when the target is an explicit file (`OPENCODE_DB` set, or
  `--standalone`), and as a fallback if the service refuses the client.
- **Order matters.** `session import` rejects a child whose parent is absent, so
  the tool imports parents first.
- **`--directory` matters.** Without it the importer attaches every session to
  the current working directory; the tool passes the recorded directory, falling
  back to the nearest ancestor that exists.
- **Verification is by re-query**, not exit code. A source is archived as
  `<store>.merged-<stamp>` only after every session in it is present in the
  target. Nothing is ever deleted.

### One server, many clients

OpenCode is one server plus clients: TUI, desktop, web and the CLI. A CLI
invocation attaches to the background service recorded in
`~/.local/state/opencode/service.json`; `--standalone` starts a private server
instead. The client version therefore does not decide the write, only the
protocol it speaks. `--opencode` exists for a manual run against a specific
binary; the lifecycle script deliberately uses whatever `opencode` resolves to,
because a per-machine override belongs in chezmoi data, not in the script.

A service-connected client ignores `OPENCODE_DB` (verified: it answers "Session
not found" for a session the file holds), which is why legacy export is
standalone and import is not.

### Import-schema limits

The import schema is strict and fails in ways a converter has to know about:

| Field | Behaviour |
|---|---|
| assistant `time.completed` | message is **silently dropped** without it |
| assistant/info `model` | empty object rejected; an unrecorded model needs a placeholder |
| tool `state.metadata` | required; without it the server 500s |
| tool `state.content` | must hold at least one block |
| tool `state.status` | only `completed` is accepted; a failed call keeps its error text in `state.error` |
| `files`/`agents` on a user message | required, must be present even when empty |

Pre-1.2 sessions recorded no model on every message and no completion
timestamp, which is why the converter synthesises both.

`run_once_after_install-072-retire-opencode1-daemon.sh.tmpl` stops the retired
`opencode`/`opencode2` daemons before the merge runs.
`run_onchange_after_install-073-opencode-db-merge.sh.tmpl` is the lifecycle
adapter: it probes with `status --json`, runs `merge` only when something is
pending, and never fails an apply.

An incomplete merge leaves every source untouched and retries on the next apply.

## Work profile

There is no work profile. It was removed with the proxied providers and the
llmproxy plugin: those credentials come from a V1 plugin with no V2 entry, so a
work profile on V2 would advertise models that fail every request. Only
`personal` exists in `profiles.json`.

Re-adding one requires, in one change: a provider block whose credentials a V2
plugin injects, the plugin entry in `plugins`, an `oh_my_opencode_slim` preset,
and a widened `policies` allowlist. Do not add those levers without the plugin.

`emailWork` and `canva.config` remain as git identity labels only.
