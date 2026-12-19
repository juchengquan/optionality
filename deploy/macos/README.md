# macOS-only

Everything in this folder runs on macOS and nowhere else. That is architecture rather than
accident: ADR 0006 puts the service on one always-on machine behind one tailnet hostname, and
these are that machine's deployment.

What makes each one macOS-bound:

| file | why |
|---|---|
| `optionality-api.launchd.plist.template` | launchd, `~/Library/LaunchAgents`; rendered for either backend by `tools/use-backend.mjs` (`make use`) |
| `optionality-ui.launchd.plist.template` | the same |
| `optionality-backup.launchd.plist.template` | the same |

`deploy/Caddyfile` deliberately stayed OUTSIDE this folder: it is Caddy configuration with no
macOS paths in it, and it would work unchanged anywhere Caddy runs. The split is the point — it
says which part of the deployment is bound to this operating system and which part is not.

A third of the `Makefile` belongs to the same constraint (`launchctl`, `plutil`,
`~/Library/LaunchAgents`); it is not moved because a Makefile is one file and splitting it would
cost more than it explains.

## OpenD is not watched from here

OpenD, which the service reads quotes through, is the machine's service rather than this one's:
since 2026-12-19 its watchdog is reveille's launchd agent `local.opend` (the owner's machine
bootstrap), with the login account in `~/.config/opend/account`. This folder kept its own copy of
that watchdog until then; the service now only connects to OpenD, and `/health` reports whether it
answers.
