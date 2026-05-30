---
description: Set Stop-hook mode (off|notify|autodeliver) for this session.
---
Args: `off|notify|autodeliver [--from a,b]` — here: $ARGUMENTS

For autodeliver, include the sender allowlist in `from`:
```bash
echo '{"session_id":"<session_id>","mode":"<mode>","from":["<nick>"]}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" stop-hook
```
Warn the user that autodeliver lets allowlisted senders drive this session; never combine with --dangerously-skip-permissions unless senders are fully trusted.
