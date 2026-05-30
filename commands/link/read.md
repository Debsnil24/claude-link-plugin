---
description: Read a message by id (moves it out of pending).
---
Read message: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","msgid":"<msgid>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" read
```
If the message references a `body_ref` blob path, read that file to show the full body.
