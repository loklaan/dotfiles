# Scratch Files

Put ephemeral agent/tool scratch in repo-root `.scratches/<session-id>--<topic>/`, never `/tmp`. Create it on demand with `umask 077`; keep temp files, logs, and artifacts inside that unit. Delete the unit when its topic is done, or all `<session-id>--*` units at session end. Durable evidence belongs in project evidence/docs paths. Never put secrets or committed files in `.scratches/`.
