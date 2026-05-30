---
description: Move a processed message back to pending so it re-appears next prompt.
---
Replay: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","msgid":"<msgid>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" replay
```
