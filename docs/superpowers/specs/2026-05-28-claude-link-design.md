# claude-link — Design Spec

> **⚠️ SUPERSEDED (2026-05-30).** This draft assumed pure bash + jq, which does not run on native Windows.
> The authoritative v1 design is now **[`2026-05-30-claude-link-cross-platform-design.md`](./2026-05-30-claude-link-cross-platform-design.md)** (Node.js, zero-dep, cross-OS).
> Kept for history only. Do not implement from this file.

**Status:** Draft v1 — SUPERSEDED
**Date:** 2026-05-28
**Author:** Debsnil Samudra
**Scope:** v1 (local-only filesystem bus). v1.5/v2 transports stubbed.

---

## 1. Goal

Allow multiple Claude Code sessions running in different working directories to:

1. **Send messages** to each other (free-text DMs).
2. **Hand off tasks** with structured context (goal, constraints, files).
3. **Broadcast status** so siblings can see what each session is doing.

Each session keeps its own CLAUDE.md, history, working directory, and context. The link is a sidecar — never shared memory.

## 2. Non-goals

- Shared scratchpad / shared memory across sessions.
- Autonomous Claude-initiated sends in v1 (user types every send).
- Remote / cross-machine linking in v1 (stubbed, deferred to v1.5+).
- Authentication, encryption, multi-tenant isolation (single user, single machine).
- Search across messages, GUI, dashboards, receipts, message TTL.

## 3. Architecture

### 3.1 Topology

Single-machine filesystem bus. No daemons. No network. Pure bash + jq + filesystem semantics.

### 3.2 Bus root

```
~/.claude/link/                          # runtime state (data)
├── sessions/
│   └── <nick>.json                      # registry per active session
├── bindings/
│   └── <session_id>.nick                # one-line file: just the nick string
├── inbox/
│   └── <nick>/
│       ├── <ts>-<msgid>-<from>.json     # pending mail
│       ├── .<ts>-<msgid>-<from>.tmp     # in-flight (dot-prefix; never read)
│       └── processed/
│           └── <ts>-<msgid>-<from>.json # drained mail, kept for replay/audit
├── blobs/
│   └── <msgid>                          # bodies >8 KB spill here
├── status/
│   └── <nick>.json                      # latest broadcast (atomic overwrite)
├── log/
│   └── 2026-05-28.jsonl                 # append-only audit, daily file
└── locks/
    └── _reaper.lock                     # advisory lock for reaper sweep
```

### 3.3 Plugin source layout (distributable)

```
claude-link/                             # source repo
├── plugin.json                          # name, version, declares commands+hooks+statusline
├── commands/
│   └── link/
│       ├── join.md
│       ├── send.md
│       ├── handoff.md
│       ├── reply.md
│       ├── status.md
│       ├── who.md
│       ├── inbox.md
│       ├── read.md
│       ├── replay.md
│       ├── tail.md
│       ├── leave.md
│       ├── gc.md
│       ├── enable-statusline.md
│       ├── disable-statusline.md
│       └── enable-remote.md             # stub in v1
├── hooks/
│   ├── hooks.json                       # registers UserPromptSubmit + SessionStart + Stop
│   ├── on-prompt-submit.sh
│   ├── on-session-start.sh
│   └── on-stop.sh
├── scripts/
│   ├── bus-lib.sh                       # shared helpers
│   └── statusline-link.sh
├── README.md
└── LICENSE
```

Runtime data (`~/.claude/link/`) is separate from code (plugin install dir). Clean install/uninstall.

### 3.4 Distribution

GitHub-marketplace plugin. Install path:

```
/plugin marketplace add <github-org>/claude-link
/plugin install claude-link
```

Claude Code auto-registers `commands/`, `hooks/`, statusline from `plugin.json`. Updates via `/plugin update`. Uninstall removes hooks, leaves `~/.claude/link/` (offers `--purge` flag).

Dependencies on user machine: `bash`, `jq` (present on macOS by default). No Node, Python, or compiled binaries in v1.

### 3.5 Layered transports

v1 ships local fs only. Plugin architected as 5-verb abstraction so transports can be added without refactor.

`scripts/bus-lib.sh` exposes:

```sh
bus_send <to> <envelope-json>
bus_drain <self-nick>          # → emits envelopes, moves to processed/
bus_status_write <nick> <text>
bus_who                         # → emits session list JSON
bus_log <jsonl-line>
```

Each dispatches on `$LINK_TRANSPORT` (default `fs`). In v1 only `fs` implemented. `relay`, `tailscale`, `libp2p` branches stubbed:

```sh
case "$LINK_TRANSPORT" in
  fs) bus_fs_send "$@" ;;
  relay|tailscale|libp2p)
    echo "transport '$LINK_TRANSPORT' arrives in v1.5. run /cclink:enable-remote to install." >&2
    exit 2
    ;;
esac
```

`/cclink:enable-remote <transport>` is a stub in v1: prints "coming in v1.5" and exits. Locked into the architecture but not implemented, so users see a real surface they can later opt into.

### 3.6 Config

`~/.claude/link.config.json`:

```json
{
  "v": 1,
  "transport": "fs",
  "bus_root": "~/.claude/link",
  "host": "local",
  "remote": null
}
```

`host` field defaults to `"local"`. Always written into envelopes (`from: "<nick>@<host>"`). v1.5 remote transports will populate this with a per-laptop value so multi-machine sessions can share namespaces without collision.

## 4. Data schemas

### 4.1 `sessions/<nick>.json`

```json
{
  "v": 1,
  "nick": "frontend",
  "session_id": "abc123...",
  "cwd": "/Users/deb/work/app-frontend",
  "host": "local",
  "joined_at": "2026-05-28T10:14:22Z",
  "last_seen": "2026-05-28T10:42:10Z",
  "stop_hook_enabled": false
}
```

### 4.2 `bindings/<session_id>.nick`

One-line text file containing only the nick string (e.g., `frontend`). No JSON wrapping — keeps hook lookup to a single `cat`.

### 4.3 Envelope (`inbox/<to>/<ts>-<msgid>-<from>.json`)

```json
{
  "v": 1,
  "id": "01HXY...",
  "from": "prd-author",
  "from_host": "local",
  "to": "frontend",
  "kind": "message" | "handoff" | "reply",
  "ts": "2026-05-28T10:40:00Z",
  "reply_to": null,
  "subject": "check button color",
  "body": "free text...",
  "body_ref": null,
  "files": [],
  "task": null
}
```

For `kind: handoff`, `task` is:

```json
{ "goal": "...", "constraints": "..." }
```

and `files` is an array of absolute paths.

For bodies >8 KB: `body` is omitted, `body_ref` set to `blobs/<msgid>`.

### 4.4 `status/<nick>.json`

```json
{ "v": 1, "nick": "frontend", "text": "refactoring auth flow", "ts": "2026-05-28T10:30:00Z" }
```

### 4.5 `log/<date>.jsonl`

One JSON object per line. Schema:

```json
{ "ts": "...", "actor": "<nick>", "action": "join|leave|send|reply|handoff|drain|status|reap", "target": "<nick>|null", "msgid": "...|null" }
```

## 5. Slash commands

All under `/link` namespace. Markdown files in `commands/`. Each command tells Claude to invoke `scripts/bus-lib.sh` with args; bash mutates the bus dir.

| Command | Args | Behavior | Writes |
|---|---|---|---|
| `/cclink:join <nick>` | `nick` | Registers session. Reaps stale. Errors if nick taken by live session. | `sessions/`, `bindings/`, `log/` |
| `/cclink:leave` | — | Deregisters. Removes own `sessions/`, `bindings/`, `status/`. Inbox preserved. | unlinks |
| `/cclink:send <to> "<msg>"` | `to`, `msg` | Drops message envelope into `inbox/<to>/`. Spills body to `blobs/` if >8 KB. | `inbox/<to>/`, `log/` |
| `/cclink:handoff <to> "<goal>" [--files a,b] [--constraints "..."]` | `to`, `goal`, files?, constraints? | Structured task envelope. Validates file paths exist on sender's fs. | `inbox/<to>/`, `log/` |
| `/cclink:reply <msgid> "<msg>"` | `msgid`, `msg` | Looks up `from` from `inbox/<self>/processed/<msgid>.json`; sends back. | `inbox/<from>/`, `log/` |
| `/cclink:status "<text>"` | text | Atomic overwrite of own `status/<nick>.json`. | `status/`, `log/` |
| `/cclink:who` | — | Lists live sessions with cwd, last_seen age, status. Reaps stale during scan. | reaps stale |
| `/cclink:inbox [--all]` | flag? | Lists pending mail. `--all` adds last 50 processed. Read-only. | — |
| `/cclink:read <msgid>` | msgid | Prints full envelope. Resolves `body_ref` blob. Moves to `processed/` if pending. | moves |
| `/cclink:replay <msgid>` | msgid | Moves `processed/<msgid>` back to inbox. Re-injected next prompt. | moves |
| `/cclink:tail [--n 20]` | n? | Print recent log entries. Read-only. | — |
| `/cclink:gc` | — | Deletes `processed/*` older than 30 days, orphan `.tmp` older than 5 min. | unlinks |
| `/cclink:stop-hook on\|off` | `on` or `off` | Toggles opt-in Stop-hook notifications for this session (see 6.3). Default `off`. | `sessions/<nick>.json` |
| `/cclink:enable-statusline` | — | Idempotently appends plugin's statusline segment to user's existing statusline script. | edits user's script |
| `/cclink:disable-statusline` | — | Reverts the above. | edits user's script |
| `/cclink:enable-remote <transport>` | transport | **v1: stub** — prints "coming in v1.5". | — |

### Command behavior rules (apply to all)

- Validate nick against `^[a-z][a-z0-9-]{0,31}$`.
- Update own `sessions/<nick>.json.last_seen` on every invocation.
- Append one JSONL log entry per action.
- Read-only commands skip locks.
- Writes that touch own files use `bus_atomic_write` (temp + rename).
- Exit nonzero with stderr message on invalid input — Claude surfaces it to user.

### Explicitly excluded from v1

- `/cclink:send all` — wrap by user (`send beta ...; send gamma ...`).
- Groups / channels.
- `/link search` — use `grep` on `log/` or `inbox/` directly.
- Editing / deleting messages after send — append-only audit.

## 6. Hooks

Registered in `hooks/hooks.json`:

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "${CLAUDE_PLUGIN_ROOT}/hooks/on-prompt-submit.sh", "timeout": 5 }] }],
    "SessionStart": [{ "matcher": "startup|resume|clear", "hooks": [{ "type": "command", "command": "${CLAUDE_PLUGIN_ROOT}/hooks/on-session-start.sh", "timeout": 5 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "${CLAUDE_PLUGIN_ROOT}/hooks/on-stop.sh", "timeout": 3 }] }]
  }
}
```

All hooks exit 0 always (errors logged, never block Claude Code).

### 6.1 `UserPromptSubmit` — receive mail

Stdin JSON: `{session_id, cwd, prompt, hook_event_name, transcript_path}`.

Flow:
1. Read `session_id`.
2. Resolve nick: `nick=$(cat ~/.claude/link/bindings/<session_id>.nick 2>/dev/null)`. If absent → exit 0. Plugin invisible until user `/cclink:join`s.
3. Update heartbeat: rewrite `sessions/<nick>.json.last_seen`.
4. Drain inbox: `ls inbox/<nick>/*.json` (skips dot-tmp), sorted by timestamp.
5. For up to 10 messages, in order:
   - Read envelope.
   - Move file to `inbox/<nick>/processed/<msgid>.json` BEFORE printing (crash-safe; surplus stays queued for next prompt).
   - Resolve `body_ref` to text blob path (don't inline; reference only).
   - Format as XML block (XML-escape `<`, `>`, `&` in body).
6. Print all blocks to stdout. Claude Code prepends to user's prompt.
7. Append JSONL log lines.
8. Exit 0.

**Mail format:**

```xml
<incoming-mail count="2">
<message id="01HXY..." from="prd-author@local" kind="message" ts="2026-05-28T10:40:00Z">
<subject>check button color</subject>
<body>The button on /pricing is using brand-secondary; spec says brand-primary. Can you look?</body>
</message>
<message id="01HXZ..." from="backend@local" kind="handoff" ts="2026-05-28T10:41:00Z" reply_to="01HXY...">
<subject>API contract review</subject>
<files>/Users/deb/work/api/contracts/users.yaml</files>
<task>
  <goal>Verify GET /users matches frontend's expected shape</goal>
  <constraints>Don't change the spec; comment if mismatched</constraints>
</task>
<body>...</body>
</message>
</incoming-mail>
```

Caps: ≤10 messages per drain. Body >8 KB shown as path reference, not contents.

### 6.2 `SessionStart` — restore nick across `/clear` and resumes

Stdin: `{session_id, cwd, matcher}`.

Flow:
1. Read `session_id`, `cwd`.
2. Look for binding candidate: scan `sessions/*.json`, find any whose `cwd` equals current and `last_seen` within 30 min.
3. If exactly one match: rebind. Delete old binding file. Write `bindings/<new-sid>.nick`. Update `sessions/<nick>.json.session_id`.
4. If zero or >1 matches: skip rebind. User must `/cclink:join` explicitly.
5. Reaper sweep (best-effort, under `locks/_reaper.lock` with 1 s timeout): drop `sessions/<nick>.json` where `now - last_seen > 5 min`; unlink their bindings.
6. Exit 0.

Why: Claude Code rotates session IDs on `/clear` and across resumes. Without rebinding, user has to `/cclink:join` again every time. cwd-based heuristic preserves nick continuity. Two-sessions-same-cwd edge handled by "exactly one match" rule.

### 6.3 `Stop` — opt-in notification

Default: disabled. Enabled per-session by user via `/cclink:stop-hook on` (sets `sessions/<nick>.json.stop_hook_enabled = true`).

When enabled, fires when Claude finishes a turn. Reads stdin → resolves nick. If `stop_hook_enabled` is false → exit 0. Else count pending inbox. If >0, prints to stdout:

```
<system-reminder>You have N new link messages. Run /cclink:inbox to view, or they'll appear on your next prompt.</system-reminder>
```

No auto-prompt. No auto-resume. Just a notification. User decides when to read.

Avoids ping-pong loops between two chatty sessions.

## 7. Statusline

`scripts/statusline-link.sh` reads stdin (same JSON Claude Code passes to user's statusline). Extracts `session_id`. Resolves nick from binding. If unbound → empty output. If bound:

- Pending mail count = 0 → ` | link: <nick>`
- Pending mail count > 0 → ` | link: <nick> 📬 <count>`

Plugin does **not** auto-modify user's existing `statusline-command.sh`. Two opt-in paths:

- **Recommended:** `/cclink:enable-statusline` idempotently appends one line to user's existing statusline script:
  ```sh
  printf "%s" "$(LINK_INPUT="$input" bash ${CLAUDE_PLUGIN_ROOT}/scripts/statusline-link.sh)"
  ```
  `/cclink:disable-statusline` removes the line.

- **Standalone:** `/cclink:enable-statusline --standalone` sets `settings.json.statusLine.command` to a chained wrapper that calls user's original first, then appends plugin segment. Reversible.

Default install: no statusline change. User runs `/cclink:enable-statusline` explicitly. Keeps install side-effect-free.

## 8. Concurrency primitives

In `bus-lib.sh`:

- `bus_atomic_write <path> <content>`: writes to `<dir>/.<basename>.tmp`, `chmod 600`, `mv` (rename). Required for every writer.
- `bus_with_lock <name> <cmd...>`: wraps `flock -n -w 1 ~/.claude/link/locks/<name>.lock`. Used only by reaper.
- `bus_unique_msgid`: ULID. Sortable and globally unique. Used in filenames.

No central broker. No shared counter. All races resolved by per-file atomic rename + unique filename.

## 9. Edge cases

### 9.1 Single-machine

| # | Case | Behavior |
|---|---|---|
| 1 | Two sessions claim same nick | Reject second `/cclink:join`. Stderr: `nick 'X' is taken by <cwd> (last seen Ns ago)`. |
| 2 | Crashed session lingers | Reaper drops `sessions/<nick>.json` where `last_seen > 5 min`. |
| 3 | Send to unknown nick | Reject with `no session named 'X'. Run /cclink:who`. |
| 4 | Send to stale nick | Warn but allow. Message queued in inbox; delivered if/when recipient returns. |
| 5 | Inbox grows unbounded | Soft cap 500 (race-tolerant). `/cclink:gc` sweeps `processed/` >30 days. |
| 6 | Concurrent status writes | Per-session file. Atomic rename. Last-write-wins (acceptable for status). |
| 7 | Hook reads while sender writes | Hook lists `*.json`, skips dot-tmp. Rename is atomic — never sees partial. |
| 8 | Hook crashes mid-drain | Rename to `processed/` happens BEFORE print. Crash after rename = msg in `processed/` but unseen. Recover via `/cclink:replay <msgid>`. |
| 9 | Body contains XML-breaking chars | Hook escapes `<`, `>`, `&` in body before wrapping. Raw bytes preserved in envelope JSON. |
| 10 | Body >8 KB | Sender spills to `blobs/<msgid>`, sets `body_ref`. Hook shows path, not contents. |
| 11 | Handoff path doesn't exist | Sender validates files exist on its fs. Receiver sees as-is. Same machine = works. Different machine (v1.5 remote) = caveat documented. |
| 12 | `session_id` missing from hook input | Exit 0 silently. |
| 13 | Binding file deleted manually | Hook treats as un-joined → silent exit. User re-runs `/cclink:join`. |
| 14 | Disk full | Atomic rename fails. Stderr `disk full`. Bus integrity preserved (no partial files in final positions). |
| 15 | Linux / WSL | All bash+jq. Should work. v1 tested on macOS only; Linux/WSL "should work, file issues." |
| 16 | Two sessions in same cwd | SessionStart rebinds only if exactly one cwd-match. Two = skip; user must explicitly `/cclink:join`. |
| 17 | `/clear` mid-conversation | SessionStart matcher=`clear` → rebinding via cwd preserves nick. |
| 18 | Plugin uninstalled while sessions live | Hooks vanish. Bus dir remains. Reinstall picks up state. `/plugin uninstall claude-link --purge` to wipe. |

### 9.2 Multi-sender / multi-recipient

| # | Case | Behavior |
|---|---|---|
| M1 | N senders → 1 recipient simultaneously | Filename includes `<ts>-<msgid>-<from>` (ULID + sender) → unique. All land. No lock. |
| M2 | N senders exceed inbox cap | Soft cap, race-tolerant. Drift up to ~510. Documented. |
| M3 | Multiple recipients reply to same original | Both replies in original sender's inbox, distinguishable by `from`. `reply_to` ties to thread. |
| M4 | One sender broadcasts to many | No `/cclink:send all` in v1. User loops or sequences sends. |
| M5 | Heartbeat / status storm | Per-session file. No contention. |
| M6 | Self-send | Allowed. Lands in own inbox, injected next prompt. |
| M7 | Many sessions join concurrently | Each writes own `sessions/<own-nick>.json`. Reaper uses `_reaper.lock` (best-effort, skip on contention). |
| M8 | Reader-writer race on inbox | Atomic rename + dot-tmp filter. No partial reads. |
| M9 | Two hooks for same session fire | First `mv` to `processed/` wins; second's `mv` fails on missing source. No double-print. |
| M10 | Ping-pong loop between sessions | v1: sends are user-typed only. Each round requires a human prompt. Stop hook only notifies, never auto-prompts. Documented risk if user later autonomizes send. |

## 10. Test plan (manual, v1 local-only)

Two real Claude Code sessions on same Mac, different cwds.

| # | Test | Verification |
|---|---|---|
| T1 | Happy path send | A: `/cclink:join alpha`; B: `/cclink:join beta`; A: `/cclink:send beta "ping"`; B types prompt → sees mail block. |
| T2 | Handoff with files | A: `/cclink:handoff beta "review this" --files /tmp/sample.txt`; B sees structured task + can Read file. |
| T3 | Reply | B `/cclink:reply <msgid> "pong"`; A's next prompt shows reply with `reply_to`. |
| T4 | Status broadcast | A: `/cclink:status "deep in refactor"`; B: `/cclink:who` shows status. |
| T5 | Collision | C: `/cclink:join alpha` → rejected. |
| T6 | Stale reap | A joins, force-quit terminal A, wait 6 min, B runs `/cclink:who` → alpha gone. |
| T7 | Large body | Send 26 KB body → verify spill to `blobs/`, envelope shows `body_ref`. |
| T8 | `/clear` preserves nick | A joined as alpha → `/clear` → next prompt: still alpha, mail still delivered. |
| T9 | Crash recovery | A sends to B, force-quit B before drain; restart B same cwd → SessionStart rebinds → next prompt delivers. |
| T10 | Opt-in invisibility | Fresh install, no `/cclink:join` ever → hooks exit silent, bus dir empty, statusline unchanged. |
| T11 | Concurrency stress | Bash loop: 50 concurrent sends A↔B → all 50 unique JSON files, no orphan `.tmp`. |
| T12 | Log integrity | `cat log/*.jsonl \| jq -c .` parses every line. |
| T13 | Many-to-one stress | 5 background shells × 20 sends each → 100 unique files in inbox/beta. |
| T14 | Concurrent join | `/cclink:join s1 & /cclink:join s2 & /cclink:join s3 &` → all three sessions registered with distinct session_ids. |
| T15 | Reply fan-in | A sends to B and C; both reply → A's inbox has two `reply_to:<msgid>` entries distinguishable by `from`. |
| T16 | Self-send | `/cclink:send alpha "remind me"` from alpha → injected on alpha's next prompt. |

## 11. Performance budget

| Hook | Empty case | Loaded case |
|---|---|---|
| UserPromptSubmit | <50 ms (one stat, one read) | <200 ms (drain 10 messages) |
| SessionStart | <100 ms (one dir scan + rebind) | <150 ms (with reaper sweep) |
| Stop | <50 ms (one ls) | — |
| Statusline | <30 ms | <50 ms (counting up to 500 files) |

All bash + jq. No daemons in v1.

## 12. Out of scope (v1)

- Remote / cross-machine transports — `/cclink:enable-remote` is a stub.
- Authentication, encryption, multi-user.
- Search across inbox / history.
- GUI / dashboard.
- Receipts / read confirmations.
- Message TTL (manual `/cclink:gc`).
- Autonomous Claude-initiated sends.
- `/cclink:send all` broadcast.
- Groups / channels.

## 13. Open questions

None blocking. Documented limitations:

- v1 Linux/WSL untested.
- Stop hook excluded by default; if user enables it on both sides of a chatty pair, no rate limit yet.
- Reaper TTL (5 min) is hardcoded; might want configurable in v1.5.
- Cross-machine path resolution for `handoff --files` deferred to v1.5 transport work.

## 14. Roadmap

- **v1** (this spec): Local fs bus, slash commands, hooks, statusline, opt-in remote stub.
- **v1.5**: Implement `/cclink:enable-remote relay` — maintainer-hosted Cloudflare Worker + pairing code. End-to-end encrypted via pairing-code-derived key. Bake `host` field into envelope routing. Cross-machine `handoff --files` either embeds content or errors with a clear message.
- **v2**: `/cclink:enable-remote tailscale`, `/cclink:enable-remote libp2p`. Each ships as opt-in only; v1 footprint unchanged for users who skip.
