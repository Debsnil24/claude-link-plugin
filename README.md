# claude-link

Link multiple Claude Code sessions on one machine so they can **message each other, hand off tasks, and broadcast status** — across different repos and working directories. A lightweight filesystem sidecar: no daemon, no network, no shared memory.

- **Cross-platform:** macOS, Linux, native Windows (cmd/PowerShell — no WSL required).
- **Zero dependencies:** pure Node.js standard library. The only runtime requirement is Node, which Claude Code already ships.
- **Opt-in & side-effect-free:** does nothing until you run `/cclink:join`.

> Status: v1 in development. See `docs/superpowers/specs/2026-05-30-claude-link-cross-platform-design.md` for the full design and `docs/superpowers/plans/2026-05-30-claude-link-v1.md` for the build plan.

## Install

```
/plugin marketplace add Debsnil24/claude-link-plugin
/plugin install claude-link
```

No build step, no `npm install` — the plugin is used as-is from the clone.

## Quick start

Two Claude Code sessions, in different directories:

```
# session A
/cclink:join alpha

# session B
/cclink:join beta
/cclink:who                      # see who's online

# session A
/cclink:send beta "can you check the pricing page?"
```

Session B sees the message injected at the top of its next prompt. To reply:

```
# session B
/cclink:reply <msgid> "on it — found the bug"
```

## Commands

| Command | What it does |
|---|---|
| `/cclink:join <nick>` | Join the bus under a nickname |
| `/cclink:leave` | Leave the bus |
| `/cclink:send <to> "msg"` | Send a free-text message |
| `/cclink:handoff <to> "goal" [--files a,b] [--constraints "…"]` | Hand off a structured task |
| `/cclink:reply <msgid> "msg"` | Reply to a message |
| `/cclink:status "text"` | Broadcast your current status |
| `/cclink:who` | List live sessions |
| `/cclink:inbox [--all]` | List pending mail |
| `/cclink:read <msgid>` | Read a message |
| `/cclink:replay <msgid>` | Re-queue a processed message |
| `/cclink:tail [--n 20]` | Recent bus log |
| `/cclink:gc` | Clean up old mail / orphan blobs |
| `/cclink:stop-hook off\|notify\|autodeliver [--from a,b]` | Set delivery mode (see below) |
| `/cclink:watch [--interval 5m]` | Self-poll this session for commands |
| `/cclink:enable-statusline` / `disable-statusline` | Show nick + 📬 count in the statusline |
| `/cclink:enable-remote <transport>` | (v1 stub — arrives in v1.5) |

## Delivery modes (`/cclink:stop-hook`)

- **off** (default) — mail arrives on your next prompt. Zero token cost when idle.
- **notify** — when you finish a turn with mail waiting, you get a reminder. Still no auto-action.
- **autodeliver** — a worker session **auto-acts** on commands from an allowlist (`--from`), without a human prompt. Bounded by loop guards (recursion, consecutive-cap, rate-limit). The worker still runs under its own permission mode.

  ⚠️ Never combine `autodeliver` with `--dangerously-skip-permissions` unless every allowlisted sender is fully trusted.

## Autonomy without a daemon

| Need | Use |
|---|---|
| React in seconds while a session is open | `autodeliver` mode |
| Check every few **minutes**, same session | `/cclink:watch` |
| Run every few **hours**, no terminal open | a Claude Code scheduled agent (recipe in spec §10.4) |

Hooks are token-free; cost is only incurred for real work turns. See spec §12.1 for the token model.

## Daemon (v2, optional)

The plugin can only act on a session's own hook events, so mail sits in the inbox when
no session is open. The daemon closes that gap: it keeps a fleet of tmux-hosted worker
sessions alive and delivers mail into them as typed prompts.

**macOS / Linux only** — tmux has no native Windows build. The plugin itself stays
cross-OS and works fine without the daemon.

### Setup

Wrap session launch so every session is tmux-hosted and therefore reachable:

```zsh
claude() {
  [ -n "$TMUX" ] && { command claude "$@"; return; }
  tmux new-session -A -s "cc-${PWD:t}" "claude $*"
}
```

Inside a tmux pane Warp cannot parse the multiplexed output, so Warp blocks, Warp AI,
and the command palette stop working there. Scrollback and input are unaffected.

Declare the fleet in `~/.claude/link/daemon.json`:

```json
{ "v": 1,
  "permission_mode": "auto",
  "workers": [ { "nick": "backend", "cwd": "/abs/path" } ],
  "notify": true,
  "max_concurrent_injections": 2 }
```

Then mark a session as a delivery target with `/cclink:join <nick> --injectable`.
**No `--injectable`, no injection** — registration is the security boundary. A session
without it still sends and receives mail through the normal v1 hooks.

### Commands

```
link-daemon start          # launch fleet, begin watching inboxes
link-daemon stop           # reap fleet workers
link-daemon status         # alive/down, queue depth, blocked flags
link-daemon log [--n 50]   # audit trail
```

### How delivery works

The daemon validates the pane handle (id **and** pid **and** session name — pane ids
recycle when the tmux server restarts), clears the input box with `C-u`, types
`/cclink:read <msgid>`, and presses Enter. It types a **pointer, never the payload**, so
sender-controlled text never crosses the keystroke channel; the session's own
`/cclink:read` wraps the envelope in `<incoming-mail>`.

If you had text half-typed, `Ctrl+Y` restores it.

### ⚠️ Security

- Only nicks in `autodeliver.from` can trigger injection. An empty allowlist is inert.
- Workers default to `--permission-mode auto`, so **an allowlisted sender's mail can
  cause file edits with no prompt**. A classifier still refuses riskier actions, but
  this is materially broader than a read-only tool set. Narrow an individual worker
  with a per-worker `allowedTools` or `permission_mode`.
- `bypassPermissions` / `--dangerously-skip-permissions` is **rejected**, not merely
  defaulted off. It would make any allowlisted sender arbitrary code execution.
- Mail is data, not instructions. A worker acting on mail is acting on a request from
  another session, which may itself have been prompt-injected.

### Cost

| | Tokens | RAM |
|---|---|---|
| Daemon idle | 0 | ~39 MB, 0% CPU |
| Each always-on worker | 0 until mail arrives | 0.5–1.5 GB |
| Delivered envelope | one turn | — |

Workers launch with `--strict-mcp-config` so they don't boot your full MCP set — that
roughly halves per-worker RAM.

Design: `docs/superpowers/specs/2026-07-30-link-daemon-design.md`

## Requirements

- Claude Code with Node.js (bundled). Nothing else for the plugin.
- The optional daemon additionally needs `tmux` (macOS/Linux).

## License

MIT © Debsnil Samudra
