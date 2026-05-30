---
description: Send a free-text message to another linked session.
---
Send a message. Arguments: `<to> <message...>` — here: $ARGUMENTS

Build the JSON (do NOT put the message in the shell command line — pipe it as JSON) and run:
```bash
echo '{"session_id":"<session_id>","to":"<to>","body":"<message>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" send
```
The `body` is JSON-encoded, so quoting/special characters are safe. Report the result.
