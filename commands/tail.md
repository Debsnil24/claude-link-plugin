---
description: Print recent bus log entries.
---
Args: optional `--n <count>` — here: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","n":20}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" tail
```
