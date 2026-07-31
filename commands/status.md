---
description: Broadcast your current status to other sessions.
---
Set status to: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","text":"<status>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" status
```
