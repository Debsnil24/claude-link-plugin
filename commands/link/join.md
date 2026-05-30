---
description: Join the link bus under a nickname so other sessions can reach you.
---
The user wants to join the claude-link bus as nickname: $ARGUMENTS

Run this, substituting the nick, the current `session_id`, and `cwd` from the session:
```bash
echo '{"nick":"<nick>","session_id":"<session_id>","cwd":"<cwd>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" join
```
Report the result (or the error) to the user.
