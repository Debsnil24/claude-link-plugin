---
description: Join the link bus under a nickname so other sessions can reach you.
---
The user wants to join the claude-link bus as nickname: $ARGUMENTS

Run this, substituting the nick, the current `session_id`, and `cwd` from the session:
```bash
echo '{"nick":"<nick>","session_id":"<session_id>","cwd":"<cwd>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" join
```
If the user passed `--injectable` AND this session is running inside tmux (`$TMUX_PANE` is set),
add these four fields to the JSON so the v2 daemon can deliver mail into this pane:

- `"injectable": true`
- `"pane_id"`: the value of `$TMUX_PANE`
- `"pane_pid"`: numeric, from `tmux display-message -p '#{pane_pid}'`
- `"tmux_session"`: from `tmux display-message -p '#{session_name}'`

Omit all four when not inside tmux or when `--injectable` was not requested. Passing
`--injectable` without a complete handle is rejected — that is intended, not a bug.

Report the result (or the error) to the user.
