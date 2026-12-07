---
name: lochy:no-home-wide-scans
description: "Never enumerate $HOME (find ~, ls -R ~, grep -r ~, du ~) from an agent shell"
---

# Never scan $HOME

Find files with `git ls-files` or `chezmoi source-path`, not by walking the
filesystem.

`find ~`, `ls -R ~`, `grep -r ~`, `du ~`: slow, sweeps private folders, and can
trigger permission prompts.
