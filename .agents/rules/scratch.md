# Scratch Directories

Use the repository-root `.scratches/` directory for ephemeral agent and tool
scratch output — never `/tmp` or another shared temporary location.

- Put each topic's scratch unit in one flat directory:
  `.scratches/<session-id>--<topic>/`, using `$OPENCODE_SESSION_ID` when
  available (otherwise `local-YYYYMMDDtHHMM`). A session may have several
  sibling topic directories. Keep `topic` a short lowercase hyphenated slug
  without `--`.
- Keep temp files, logs, and artifacts inside that unit; create subdirs such as
  `tmp/`, `logs/`, `artifacts/` only as needed.
- Create the parent and unit on demand with owner-only permissions:
  `umask 077; mkdir -p ...`.
- Delete the unit when its topic is done, and remove all
  `.scratches/<session-id>--*` units when the session ends. Durable evidence
  belongs in the repository's tracked evidence or documentation paths, not in
  scratch.
- `.scratches/` is gitignored; never put secrets there and never commit files
  from it.
