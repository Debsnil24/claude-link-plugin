# claude-link

Link multiple Claude Code sessions on one machine so they can **message each other, hand off tasks, and broadcast status** — across different repos and working directories. A lightweight filesystem sidecar: no daemon, no network, no shared memory.

- **Cross-platform:** macOS, Linux, native Windows (cmd/PowerShell — no WSL required).
- **Zero dependencies:** pure Node.js standard library. The only runtime requirement is Node, which Claude Code already ships.
- **Opt-in & side-effect-free:** does nothing until you run `/link join`.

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
/link join alpha

# session B
/link join beta
/link who                      # see who's online

# session A
/link send beta "can you check the pricing page?"
```

Session B sees the message injected at the top of its next prompt. To reply:

```
# session B
/link reply <msgid> "on it — found the bug"
```

## Commands

| Command | What it does |
|---|---|
| `/link join <nick>` | Join the bus under a nickname |
| `/link leave` | Leave the bus |
| `/link send <to> "msg"` | Send a free-text message |
| `/link handoff <to> "goal" [--files a,b] [--constraints "…"]` | Hand off a structured task |
| `/link reply <msgid> "msg"` | Reply to a message |
| `/link status "text"` | Broadcast your current status |
| `/link who` | List live sessions |
| `/link inbox [--all]` | List pending mail |
| `/link read <msgid>` | Read a message |
| `/link replay <msgid>` | Re-queue a processed message |
| `/link tail [--n 20]` | Recent bus log |
| `/link gc` | Clean up old mail / orphan blobs |
| `/link stop-hook off\|notify\|autodeliver [--from a,b]` | Set delivery mode (see below) |
| `/link watch [--interval 5m]` | Self-poll this session for commands |
| `/link enable-statusline` / `disable-statusline` | Show nick + 📬 count in the statusline |
| `/link enable-remote <transport>` | (v1 stub — arrives in v1.5) |

## Delivery modes (`/link stop-hook`)

- **off** (default) — mail arrives on your next prompt. Zero token cost when idle.
- **notify** — when you finish a turn with mail waiting, you get a reminder. Still no auto-action.
- **autodeliver** — a worker session **auto-acts** on commands from an allowlist (`--from`), without a human prompt. Bounded by loop guards (recursion, consecutive-cap, rate-limit). The worker still runs under its own permission mode.

  ⚠️ Never combine `autodeliver` with `--dangerously-skip-permissions` unless every allowlisted sender is fully trusted.

## Autonomy without a daemon

| Need | Use |
|---|---|
| React in seconds while a session is open | `autodeliver` mode |
| Check every few **minutes**, same session | `/link watch` |
| Run every few **hours**, no terminal open | a Claude Code scheduled agent (recipe in spec §10.4) |

Hooks are token-free; cost is only incurred for real work turns. See spec §12.1 for the token model.

## Requirements

- Claude Code with Node.js (bundled). Nothing else.

## License

MIT © Debsnil Samudra
