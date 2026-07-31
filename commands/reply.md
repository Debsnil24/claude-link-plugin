---
description: Reply to a message by its id.
---
Reply to a message. Arguments: `<msgid> <message...>` — here: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","msgid":"<msgid>","body":"<message>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" reply
```
Report the result.
