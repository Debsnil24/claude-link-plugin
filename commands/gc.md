---
description: Garbage-collect old processed mail, orphan blobs, and stale temp files.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" gc
```
