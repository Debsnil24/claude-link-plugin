---
description: Hand off a structured task (goal, constraints, files) to another session.
---
Hand off a task. Arguments: `<to> <goal> [--files a,b] [--constraints "..."]` — here: $ARGUMENTS

Build JSON with goal/constraints/files as fields and pipe it:
```bash
echo '{"session_id":"<session_id>","to":"<to>","goal":"<goal>","constraints":"<constraints>","files":["<abs1>","<abs2>"]}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" handoff
```
Files must be absolute paths that exist locally. Report the result.
