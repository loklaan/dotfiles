---
name: lochy:local-urls
description: "Translate local server URLs a human will open into a reachable public host"
---

# Local URLs on a dev box

Translate every local URL a human will open — `localhost` on the box is not
`localhost` on their machine, so the link is dead on arrival:

```bash
df-public-url http://localhost:5173/   # -> http://for-tasks-1.coder:5173/
```

The public host comes from the environment, first match winning: Coder
(`<workspace>.coder`), `OPENCODE_PUBLIC_URL`, `DF_PUBLIC_HOST`, or the machine's
public FQDN on a bare Linux host. Non-loopback hosts, `*.localhost` vhosts, and
machines with no resolvable public host come back unchanged, so never branch on
where you are. URLs the box itself dials — your own `curl`, server config — need
nothing.
