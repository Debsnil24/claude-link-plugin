---
description: Put this session into daemon-free poll mode (drain + act every interval).
---
Args: optional `--interval <dur>` (default 5m) — here: $ARGUMENTS

Start a loop on THIS session that drains the link inbox and acts on allowlisted commands each interval. Use the loop skill:

Run the equivalent of: `/loop <interval> drain the link inbox for my nick and implement any allowlisted commands, then report`.

Requires `stop-hook autodeliver --from <senders>` to be set for auto-action. Remind the user this session is committed to the loop while active, and that wide intervals + a lean session keep token cost low (see spec §10.4 / §12.1).
