---
description: Add the link segment (nick + mail count) to your statusline.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" enable-statusline
```
Relay any warning about ${CLAUDE_*} variables in the original statusline.
