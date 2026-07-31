---
description: Set Stop-hook mode (off|notify|autodeliver) for this session.
---
Args: `off|notify|autodeliver [--from a,b]` — here: $ARGUMENTS

For autodeliver, include the sender allowlist in `from`:
```bash
echo '{"session_id":"<session_id>","mode":"<mode>","from":["<nick>"]}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" stop-hook
```
Warn the user that autodeliver lets allowlisted senders drive this session; never combine with --dangerously-skip-permissions unless senders are fully trusted.

**`--from` is not scoped to the mode.** The allowlist it writes gates two
independent delivery paths:

1. The **v1 Stop hook**, which only auto-delivers when `mode` is `autodeliver`.
2. The **v2 daemon**, which checks the allowlist *only* and never reads `mode`.

So `off --from ctrl` is the correct setup for a daemon-driven session: the daemon
will inject mail from `ctrl`, while the Stop hook stays out of the way. Do not
report the allowlist as "inert" just because the mode is `off` — that is true of
the hook and false of the daemon.
