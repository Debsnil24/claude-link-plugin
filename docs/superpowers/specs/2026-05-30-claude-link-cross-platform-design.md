# claude-link — Cross-Platform Design Spec (v1)

**Status:** Draft v1 — authoritative
**Date:** 2026-05-30
**Author:** Debsnil Samudra
**Supersedes:** `2026-05-28-claude-link-design.md` (pure-bash draft; did not run on native Windows)
**Scope:** v1 — local-only filesystem bus, runs natively on macOS, Linux (Debian/Ubuntu+), and Windows (cmd/PowerShell, no WSL required). v1.5/v2 remote transports stubbed.

---

## 1. Goal

Allow multiple Claude Code sessions running in different working directories — on the same machine, **on any major OS** — to:

1. **Send messages** to each other (free-text DMs).
2. **Hand off tasks** with structured context (goal, constraints, files).
3. **Broadcast status** so siblings can see what each session is doing.

Each session keeps its own CLAUDE.md, history, working directory, and context. The link is a sidecar — never shared memory.

## 2. Non-goals

- Shared scratchpad / shared memory across sessions.
- Autonomous Claude-initiated *sends* in v1 (a user types every send). Note: opt-in **auto-delivery** — a worker session auto-acting on messages it *receives* — is supported (§10.3). Emitting a message is always user-initiated; only the receiving side can be made autonomous.
- Pushing work into a **fully dormant** worker via a custom daemon. A plugin has no daemon and can only act on the worker's own hook events. Daemon-free autonomy is supported through listen-mode (§10.3), `/cclink:watch` self-polling, and scheduled agents (§10.4); waking an *arbitrary* not-watched idle session is a v2 wrapper concern.
- Remote / cross-machine linking in v1 (stubbed, deferred to v1.5+).
- Authentication, encryption, multi-tenant isolation (single user, single machine).
- Search across messages, GUI, dashboards, receipts, message TTL.
- WSL-only Windows support. v1 targets **native** Windows.

## 3. Why Node.js (runtime decision)

The 2026-05-28 draft specified pure `bash + jq + flock`. That fails the cross-OS requirement:

- **bash** is not present on native Windows; macOS ships an ancient bash 3.2.
- **jq** is not guaranteed on all platforms.
- **flock** does not exist on macOS at all (`util-linux` only).

Claude Code itself requires **Node.js**, so Node is guaranteed present on every machine that can run a plugin. v1 is therefore implemented in **Node.js (ESM `.mjs`), zero external npm dependencies** — only the Node standard library. Consequences:

- JSON is native (`JSON.parse`/`stringify`) — no jq.
- File locking via atomic `fs.mkdirSync` — no flock.
- One codebase runs identically on macOS, Linux, Windows.
- **No build/install step.** Plugins are git-cloned and used as-is; Claude Code does not run `npm install`. Shipping plain `.mjs` files with zero deps means clone-and-go.

## 4. Architecture

### 4.1 Topology

Single-machine filesystem bus. No daemons. No network. Node `fs` + filesystem rename/mkdir semantics.

### 4.2 Bus root

Resolved at runtime as `path.join(os.homedir(), '.claude', 'link')` — **never** stored as a literal `~/...` string (tilde does not expand on Windows).

```
<homedir>/.claude/link/                   # runtime state (data)
├── sessions/
│   └── <nick>.json                       # registry per active session
├── bindings/
│   └── <session_id>.nick                 # one-line file: just the nick string
├── inbox/
│   └── <nick>/
│       ├── <ulid>-<from>.json            # pending mail (unique name, never overwritten)
│       ├── .<ulid>-<from>.tmp            # in-flight (dot-prefix; never read)
│       ├── count                         # cached pending count (for statusline)
│       └── processed/
│           └── <msgid>.json              # drained mail, keyed by msgid only
├── blobs/
│   └── <msgid>                           # bodies >8 KB spill here
├── status/
│   └── <nick>.json                       # latest broadcast (atomic overwrite)
├── log/
│   └── 2026-05-30.jsonl                  # append-only audit, daily file (LF line endings)
└── locks/
    └── _reaper.lock/                     # lock DIRECTORY (mkdir-based; see §9)
```

### 4.3 Plugin source layout (distributable)

Follows Claude Code plugin conventions: **manifest at `.claude-plugin/plugin.json`** (not repo root), component dirs at plugin root.

```
claude-link/                              # source repo
├── .claude-plugin/
│   └── plugin.json                       # name, version; declares commands+hooks+statusline
├── commands/
│   └── link/
│       ├── join.md   leave.md   send.md   handoff.md   reply.md
│       ├── status.md who.md     inbox.md  read.md      replay.md
│       ├── tail.md   gc.md       stop-hook.md
│       ├── enable-statusline.md  disable-statusline.md
│       └── enable-remote.md              # stub in v1
├── hooks/
│   └── hooks.json                        # registers UserPromptSubmit + SessionStart + Stop
├── scripts/
│   ├── link.mjs                          # command entry point (verb dispatcher)
│   ├── bus-lib.mjs                       # shared helpers (imported by all)
│   ├── on-prompt-submit.mjs              # UserPromptSubmit hook
│   ├── on-session-start.mjs              # SessionStart hook
│   ├── on-stop.mjs                       # Stop hook
│   └── statusline-link.mjs               # statusline wrapper
├── README.md
└── LICENSE
```

Runtime data (`<homedir>/.claude/link/`) is separate from code (plugin install dir). Clean install/uninstall.

### 4.4 Distribution

GitHub-marketplace plugin:

```
/plugin marketplace add <github-org>/claude-link
/plugin install claude-link
```

Claude Code auto-registers `commands/`, `hooks/`, statusline. Updates via `/plugin update`. Uninstall removes hooks, leaves `<homedir>/.claude/link/` (offer `--purge`).

**Only runtime dependency on user machine: Node.js**, which Claude Code already requires. No bash, jq, Python, or compiled binaries.

### 4.5 Layered transports

v1 ships local fs only. `bus-lib.mjs` exposes a 5-verb abstraction so transports can be added without refactor:

```
busSend(to, envelope)
busDrain(selfNick)        // → returns envelopes, moves to processed/
busStatusWrite(nick, text)
busWho()                  // → returns session list
busLog(entry)
```

Each dispatches on `LINK_TRANSPORT` env (default `fs`). v1 implements only `fs`. `relay`/`tailscale`/`libp2p` branches throw a "arrives in v1.5; run /cclink:enable-remote" error (exit 2). `/cclink:enable-remote <transport>` is a v1 stub that prints "coming in v1.5".

### 4.6 Config

`<homedir>/.claude/link.config.json`:

```json
{
  "v": 1,
  "transport": "fs",
  "host": "local",
  "remote": null,
  "original_statusline": null
}
```

`bus_root` is **not** stored (resolved at runtime). `host` defaults to `"local"`, written into every envelope; v1.5 remote transports populate a per-machine value. `original_statusline` holds the user's pre-existing statusline command when the link wrapper is installed (see §8).

## 5. Command interface (cross-OS shell safety)

**Critical design rule:** free-text (message bodies, subjects, goals, constraints, paths) is **never passed as shell argv**. Claude constructs the command string at runtime, and the shell differs per OS (cmd/PowerShell on Windows, sh on Unix) — each with different quoting/escaping rules. Passing free text as argv is both a cross-OS correctness bug and an injection surface.

Instead: each `/link` command's `.md` instructs Claude to **pipe a single JSON object to `link.mjs <verb>` over stdin**. Only the verb (and simple `--flag` switches) appear as argv; all free text travels as JSON stdin, which no shell parses.

```
echo '<json>' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" send
```

`link.mjs` reads stdin, validates against a per-verb schema, dispatches into `bus-lib.mjs`. Invalid input → exit nonzero + stderr message (Claude surfaces it).

> Implementation note: the `.md` files tell Claude to build the JSON and pipe it; Claude already handles stdin piping cross-platform. The JSON itself is generated by Claude from the user's `/link` invocation.

## 6. Data schemas

### 6.1 `sessions/<nick>.json`
```json
{ "v": 1, "nick": "frontend", "session_id": "abc123", "cwd": "/abs/path",
  "host": "local", "joined_at": "ISO8601", "last_seen": "ISO8601",
  "stop_hook_mode": "off",
  "autodeliver": {
    "from": [],
    "recent": [],
    "consecutive": 0,
    "last_human_prompt_at": "ISO8601"
  } }
```
- `stop_hook_mode`: `"off"` | `"notify"` | `"autodeliver"` (default `"off"`). Replaces the old `stop_hook_enabled` boolean.
- `autodeliver.from`: sender allowlist — only these nicks may auto-drive this worker (§10.3). Empty = no one (autodeliver inert until populated).
- `autodeliver.recent`: ring of recent auto-deliver timestamps for rate limiting.
- `autodeliver.consecutive`: count of auto-injected turns since the last real human prompt.
- `autodeliver.last_human_prompt_at`: reset point for the consecutive cap.

### 6.2 `bindings/<session_id>.nick`
One-line text file containing only the nick string. No JSON — keeps hook lookup to a single read.

### 6.3 Envelope (`inbox/<to>/<ulid>-<from>.json`)
```json
{ "v": 1, "id": "<ulid>", "from": "prd-author", "from_host": "local",
  "to": "frontend", "kind": "message|handoff|reply", "ts": "ISO8601",
  "reply_to": null, "subject": "...", "body": "...", "body_ref": null,
  "files": [], "task": null }
```
- `kind: handoff` → `task = { "goal": "...", "constraints": "..." }`, `files` = array of absolute paths.
- body >8 KB → `body` omitted, `body_ref = "blobs/<msgid>"`.
- `from`/`from_host` are **separate fields** (no `nick@host` string form anywhere).

### 6.4 `status/<nick>.json`
```json
{ "v": 1, "nick": "frontend", "text": "refactoring auth flow", "ts": "ISO8601" }
```

### 6.5 `log/<date>.jsonl`
One JSON object per line, LF-terminated:
```json
{ "ts": "...", "actor": "<nick>", "action": "join|leave|send|reply|handoff|drain|status|reap", "target": "<nick>|null", "msgid": "...|null" }
```

## 7. Slash commands

All under `/link`. Each `.md` builds a JSON payload and pipes it to `link.mjs <verb>` (see §5).

| Command | Args | Behavior | Writes |
|---|---|---|---|
| `/cclink:join <nick>` | nick | Registers session. Reaps stale. Errors if nick held by a live session. | sessions/, bindings/, log/ |
| `/cclink:leave` | — | Deregisters. Removes own sessions/, bindings/, status/. Inbox preserved. | unlinks |
| `/cclink:send <to> "<msg>"` | to, msg | Drops message envelope into inbox/<to>/. Spills body >8 KB to blobs/. | inbox/<to>/, log/ |
| `/cclink:handoff <to> "<goal>" [--files a,b] [--constraints "..."]` | to, goal, files?, constraints? | Structured task envelope. Validates file paths exist on sender fs. | inbox/<to>/, log/ |
| `/cclink:reply <msgid> "<msg>"` | msgid, msg | Resolves `from` from the original envelope — checks **both** `processed/<msgid>.json` and pending inbox. Sends back. | inbox/<from>/, log/ |
| `/cclink:status "<text>"` | text | Atomic overwrite of own status/<nick>.json. | status/, log/ |
| `/cclink:who` | — | Lists live sessions (cwd, last_seen age, status). Reaps stale during scan (takes reaper lock). | reaps stale |
| `/cclink:inbox [--all]` | flag? | Lists pending mail. `--all` adds last 50 processed. Read-only. | — |
| `/cclink:read <msgid>` | msgid | Prints full envelope. Resolves `body_ref` blob. Moves to processed/ if pending; decrements count. | moves |
| `/cclink:replay <msgid>` | msgid | Moves processed/<msgid> back to inbox. Re-injected next prompt. | moves |
| `/cclink:tail [--n 20]` | n? | Print recent log entries. Read-only. | — |
| `/cclink:watch [--interval 5m]` | interval? | Puts THIS session into daemon-free poll mode: sets up a `/loop` that drains the inbox and acts on allowlisted commands every interval (§10.4). Requires `stop_hook_mode = autodeliver` for auto-action. | — (drives /loop) |
| `/cclink:gc` | — | Deletes processed/* >30 days, orphan .tmp >5 min, **and orphan blobs/** with no referencing envelope. | unlinks |
| `/cclink:stop-hook off\|notify\|autodeliver [--from a,b]` | mode, from? | Sets per-session Stop-hook mode (§10.3). `notify` = reminder only; `autodeliver` = worker auto-acts on messages from `--from` allowlist. Default off. | sessions/<nick>.json |
| `/cclink:enable-statusline` | — | Installs the link statusline wrapper (§8). Reversible. | settings.json, config |
| `/cclink:disable-statusline` | — | Restores original statusline. | settings.json, config |
| `/cclink:enable-remote <transport>` | transport | **v1 stub** — prints "coming in v1.5". | — |

### Rules (all commands)
- Validate nick against `^[a-z][a-z0-9-]{0,31}$`.
- Update own `sessions/<nick>.json.last_seen` on every invocation.
- Append one JSONL log entry per action.
- Read-only commands skip locks.
- Overwrite-in-place writes use atomic write **with rename-retry** (§9).
- Exit nonzero + stderr on invalid input.

### Excluded from v1
`/cclink:send all` (user loops), groups/channels, `/link search` (grep the files), editing/deleting sent messages.

## 8. Statusline (cross-OS standalone wrapper)

`scripts/statusline-link.mjs` reads the same stdin JSON Claude Code passes to any statusline. It resolves nick from binding and the pending count from `inbox/<nick>/count` (cached — no directory scan per render):

- unbound → emit only the original statusline (or empty).
- bound, count 0 → `<original> | link: <nick>`
- bound, count >0 → `<original> | link: <nick> 📬 <count>`

**Composition (one code path, all 3 OS):**
- `/cclink:enable-statusline` reads the current `settings.json` → `statusLine.command`, saves it to `config.original_statusline`, then sets `statusLine.command = node "${CLAUDE_PLUGIN_ROOT}/scripts/statusline-link.mjs"`.
- At render, the wrapper — if `original_statusline` is set — runs it via Node `child_process` with `shell: true` (Node selects cmd on Windows, sh on Unix), pipes the **same stdin JSON** to it, captures stdout, then appends the link segment.
- `/cclink:disable-statusline` restores `original_statusline` and clears it. Fully reversible.
- Default install: no statusline change. User opts in explicitly.

**Known limitations (documented, tested):**
- ⚠️ If the user's original statusline command contains a `${CLAUDE_*}` placeholder, it will **not** re-expand when the wrapper re-runs it (Claude Code substitutes those only for the command it invokes directly; cmd leaves `${VAR}` literal, sh expands to empty). `enable-statusline` **detects this and warns** the user that their original segment may render wrong; they can decline. Most statuslines don't use these vars.
- ⚠️ The wrapper adds a Node cold-start (~50–100 ms) plus re-spawning the original command per render. Statuslines re-render often; this exceeds the §12 budget. Treated as a known cost; measured in T18. The mail-count cache removes the link side's scan cost but not the spawn-original cost.

## 9. Concurrency primitives (cross-OS)

In `bus-lib.mjs`:

- **`busAtomicWrite(path, content)`** — write to `<dir>/.<basename>.tmp`, attempt `chmod 600` (try/catch; no-op on Windows), `fs.renameSync` to final path. Used by every writer.
  - For the **overwrite-in-place** files — `status/<nick>.json`, `inbox/<nick>/count`, `sessions/<nick>.json` heartbeat — the rename is wrapped in **retry-with-backoff** (e.g. 5 tries, 10→160 ms). Reason: on Windows, `renameSync` over a target another process currently has open throws EPERM/EACCES (no POSIX equivalent). Inbox envelope writes use unique names and never overwrite, so they skip the retry.
- **`busWithLock(name, fn)`** — `fs.mkdirSync(locks/<name>.lock)` as an atomic create-or-fail (portable on all OS; replaces flock). On success run `fn`, then `rmdir` in `finally`. On EEXIST, skip (best-effort) unless the lock dir's mtime is older than the stale threshold (then remove + retry once). Used by the reaper and `/cclink:who`.
- **`busUlid()`** — ULID in ~15 lines: 48-bit `Date.now()` + 80 bits `crypto.randomBytes`, Crockford base32. Lexicographically sortable + globally unique. Used in inbox filenames (replaces `<ts>-<msgid>`; ULID already encodes time).

No central broker, no shared counter. Races resolved by unique filenames + atomic rename + mkdir locks. `inbox/<nick>/count` is a best-effort hint (statusline only); the hook recomputes authoritatively on drain.

## 10. Hooks

`hooks/hooks.json` (commands use escaped-quote, shell-agnostic form — no `&&`, pipes, or `$()`):

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-prompt-submit.mjs\"", "timeout": 5 }] }],
    "SessionStart": [{ "matcher": "startup|resume|clear", "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-session-start.mjs\"", "timeout": 5 }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-stop.mjs\"", "timeout": 25 }] }]
  }
}
```

All hooks exit 0 always (errors logged, never block Claude Code). `${CLAUDE_PLUGIN_ROOT}` is expanded by Claude Code itself before the shell runs — safe on Windows where `${VAR}` is not shell syntax. Each hook reads its input JSON from `process.stdin`.

### 10.1 `UserPromptSubmit` — receive mail
Stdin JSON: `{session_id, cwd, prompt, hook_event_name, transcript_path}`.

1. Read `session_id`. Resolve nick from `bindings/<session_id>.nick`. Absent → exit 0 (plugin invisible until `/cclink:join`).
2. Heartbeat: rewrite `sessions/<nick>.json.last_seen` (overwrite-in-place → rename-retry). Also stamp `autodeliver.last_human_prompt_at = now` and reset `autodeliver.consecutive = 0` — a real human prompt clears the autodeliver consecutive-turn cap (§10.3 step 3).
3. List `inbox/<nick>/*.json` (skip dot-tmp and the `count` file), sort ascending (ULID = chronological).
4. For up to **10** messages, in order:
   - Read envelope.
   - **Move to `processed/<msgid>.json` BEFORE printing** (crash-safe; surplus stays queued).
   - Resolve `body_ref` to a blob **path** (reference only; never inline).
   - Format as an XML block; **XML-escape `<`, `>`, `&` in every free-text field** (body, subject, task.goal, task.constraints, file paths) — not body alone.
5. Recompute `inbox/<nick>/count` from remaining pending files (rename-retry write).
6. Print all blocks to stdout (Claude Code prepends to the prompt). Append JSONL log lines. Exit 0.

**Mail format:**
```xml
<incoming-mail count="2">
<message id="01HXY" from="prd-author@local" kind="message" ts="...">
<subject>check button color</subject>
<body>The button on /pricing uses brand-secondary; spec says brand-primary.</body>
</message>
<message id="01HXZ" from="backend@local" kind="handoff" ts="..." reply_to="01HXY">
<subject>API contract review</subject>
<files>/abs/api/contracts/users.yaml</files>
<task><goal>Verify GET /users matches frontend shape</goal><constraints>Don't change the spec</constraints></task>
<body>...</body>
</message>
</incoming-mail>
```
Caps: ≤10 messages/drain; body >8 KB shown as path, not contents.

### 10.2 `SessionStart` — restore nick across `/clear` and resumes
Stdin: `{session_id, cwd, matcher}`.

1. Read `session_id`, `cwd`.
2. Scan `sessions/*.json` for one whose `cwd` equals current and `last_seen` within 30 min.
3. Exactly one match → rebind: delete old binding, write `bindings/<new-sid>.nick`, update `sessions/<nick>.json.session_id`.
4. Zero or >1 matches → skip; user must `/cclink:join`.
5. Reaper sweep (best-effort under mkdir lock, skip on contention): drop `sessions/<nick>.json` where `now - last_seen > 5 min`; unlink their bindings.
6. Exit 0.

Rationale: Claude Code rotates session IDs on `/clear`/resume. cwd heuristic preserves nick continuity; the "exactly one" rule handles two-sessions-same-cwd safely.

### 10.3 `Stop` — opt-in notification / auto-delivery
Three per-session modes, set via `/cclink:stop-hook off|notify|autodeliver` (stored in `sessions/<nick>.json.stop_hook_mode`, default `off`). Stdin includes `{session_id, stop_hook_active, ...}`.

**`off` (default):** resolve nick, exit 0. No output.

**`notify`:** resolve nick, read `inbox/<nick>/count`. If >0, print and exit 0:
```
<system-reminder>You have N new link messages. Run /cclink:inbox to view, or they'll appear on your next prompt.</system-reminder>
```
No auto-prompt, no auto-resume — just a notification.

**`autodeliver`:** the worker auto-acts on incoming messages without waiting for a human prompt, by *blocking its own stop and injecting the message as a turn*. This is the autonomy mode (e.g. a controller session sends a command; the worker implements it). Flow:

1. Resolve nick. If `stop_hook_mode != autodeliver` → fall through to the matching mode above.
2. **Recursion guard:** if stdin `stop_hook_active == true`, this Stop is itself the result of a prior block-inject → return empty (let the worker stop). Guarantees **at most one injected turn per natural stop**.
3. **Consecutive-without-human cap:** if `autodeliver.consecutive >= D` (default 8) → degrade to `notify` for this turn, print a reminder that autodeliver is paused pending a human `/link` action, exit 0. Reset `consecutive` to 0 whenever a real `UserPromptSubmit` fires (the prompt hook stamps `last_human_prompt_at` and zeroes the counter).
4. **Rate limit:** prune `autodeliver.recent` to the last window W (default 5 min). If `length >= K` (default 10) → degrade to `notify`, log `autodeliver_throttled`, exit 0.
5. **Listen-poll:** poll `inbox/<nick>/` up to `LINK_AUTODELIVER_WAIT` ms (default 20 000; hook timeout is 25 s, see §10) for pending mail. Sleep-poll loop (e.g. 250 ms) since there is no fs blocking-wait cross-OS.
6. On finding mail: **filter to the allowlist** — keep only envelopes whose `from` ∈ `autodeliver.from`. Non-allowlisted senders are left queued (they surface via `notify`/next prompt instead). If nothing allowlisted arrives in the window → return empty (stop cleanly).
7. **Drain** the allowlisted messages exactly like §10.1 (move to `processed/` BEFORE emitting, resolve `body_ref` to path, XML-escape every free-text field, ≤10). Append `recent` timestamp, increment `consecutive`, recompute `count`, log `autodeliver` lines.
8. Return the blocking decision so Claude Code injects the messages and forces one more turn:
```json
{ "decision": "block", "reason": "<incoming-mail …>…</incoming-mail>" }
```
The worker then processes the injected commands in that turn (subject to its own permission mode — see Security below).

**Why listen-poll, not push:** a plugin can only run on the worker's own hook events. Blocking at the worker's own `Stop` (and waiting briefly) is the only autonomous injection point. A worker that has fully stopped past its poll window will pick up mail on its next `Stop` or `UserPromptSubmit`. To stay continuously responsive, keep the worker in autodeliver listen-mode.

**Security (autodeliver only):**
- Auto-delivered text drives the worker with **no per-message human review**. Restrict who can drive it via the `--from` allowlist; empty allowlist = autodeliver never fires.
- The worker still acts under **its own permission mode**. Tool calls are gated normally — autodeliver injects *intent*, it does not bypass permissions. ⚠️ **Do not** run an autodeliver worker with `--dangerously-skip-permissions` unless every allowlisted sender is fully trusted: that combination lets a remote session execute arbitrary tools unattended.
- Self-send into one's own allowlist is rejected (prevents trivial self-loops).
- All three loop guards (recursion, consecutive cap, rate limit) are mandatory — they are what keep two autodeliver peers from ping-ponging forever (edge M10).

### 10.4 Daemon-free polling — watch-mode and scheduled agents

Autodeliver listen-mode (§10.3) only wakes the worker at its own `Stop` event, so a worker that has gone fully idle past its poll window stays dormant until the next turn or human prompt. A plugin has no daemon to wake it. Two **daemon-free** patterns close this gap by reusing Claude Code's *own* scheduling harness — no separate process, no stdin ownership, individuality fully preserved (each session/run keeps its own context, cwd, CLAUDE.md, permissions).

**Wall against confusion:** an external OS cron/script *cannot* wake an idle interactive session (it can't inject into that session's stdin). The poller must itself be a Claude Code session (watch-mode) or a Claude Code scheduled run (scheduled agent). Those are the only daemon-free options.

#### A. `/cclink:watch [--interval 5m]` — self-polling, same session, no extra terminal

`/cclink:watch` instructs Claude to start a `/loop` on the current session whose body drains the inbox and acts on allowlisted commands, e.g.:

```
/loop 5m drain the link inbox for <nick> and implement any allowlisted commands, then report
```

The session re-wakes itself on the interval via Claude Code's loop/wakeup scheduler, drains the bus, implements pending allowlisted commands (subject to `autodeliver.from` and the §10.3 loop guards — `/loop` iterations count toward the consecutive/rate caps the same as block-injects), then idles until the next tick. Interruptible by the user at any time.

- No daemon, no separate terminal — it is the session you already have, in watch mode.
- Latency = up to one interval (minutes), not instant.
- Cost = one turn per tick (hourly is cheap; sub-minute is not).
- The watch session is committed to the loop while active; use a dedicated worker session for it.
- `/cclink:watch off` (or stopping the loop) exits watch mode.

**Cost controls (watch is the main token-waste vector — empty polls):**
- **Empty-poll guard:** each tick first reads `inbox/<nick>/count` (one cached file). If `0`, the iteration ends immediately with a one-line "no mail" — the model does NO exploration, only the unavoidable context reprocessing for that wake. A tick with no mail is the cheapest possible turn.
- **Auto-stop:** watch exits after `W_IDLE` consecutive empty ticks (default 12) so a forgotten loop can't burn turns indefinitely; re-arm with `/cclink:watch`.
- **Cache window:** intervals **<5 min keep the prompt cache warm** (cheap input re-reads); **≥5 min pays a cold uncached context read each wake**. Pick the interval with this cliff in mind.
- **Lean worker:** run watch in a dedicated, low-history session so per-wake input tokens stay small (cost per tick ≈ context size).

#### B. Scheduled agent — no terminal at all (hours cadence)

For "every few hours, unattended," back a worker nick with a Claude Code **scheduled agent** (cron/routine). Recipe (run once to register; uses Claude Code's scheduler, not a claude-link daemon):

```
Schedule a recurring agent every 2h that:
  1. reads ~/.claude/link/inbox/<nick>/*.json (skip dot-tmp and processed/),
  2. for each allowlisted handoff/command: implement it in the repo, commit,
  3. move the envelope to inbox/<nick>/processed/<msgid>.json and append a log line,
  4. exit.
```

- Truly no open session/terminal — runs headless on schedule.
- Fresh context each run: suited to self-contained `handoff` envelopes (goal + constraints + files are exactly that), not to continuing a live conversation.
- Each run is its own Claude Code agent → individuality preserved (own context/cwd), it simply shares the filesystem bus.
- Authorization note: a scheduled run that auto-implements + commits is acting without per-task human review — keep the allowlist tight and prefer running it without `--dangerously-skip-permissions`.

#### Cadence selection

| Need | Mechanism |
|---|---|
| React in seconds while session stays open | autodeliver listen-mode (§10.3) |
| Check every few **minutes**, same session, no extra terminal | `/cclink:watch` (Option A) |
| Work every few **hours**, no terminal at all | scheduled agent (Option B) |

Both A and B are **opt-in** and add zero footprint for users who skip them. Neither requires the v2 listener daemon (§16); that remains the only path to waking an *arbitrary* idle session that was not put into watch-mode or backed by a schedule.

## 11. Edge cases

### 11.1 Single-machine
| # | Case | Behavior |
|---|---|---|
| 1 | Two sessions claim same nick | Reject second `/cclink:join`. Stderr names holder's cwd + last-seen age. |
| 2 | Crashed session lingers | Reaper drops `sessions/<nick>.json` where last_seen >5 min. |
| 3 | Send to unknown nick | Reject: `no session named 'X'. Run /cclink:who`. |
| 4 | Send to stale nick | Warn but allow; queued, delivered if recipient returns. |
| 5 | Inbox grows unbounded | Soft cap 500 (race-tolerant). `/cclink:gc` sweeps processed/ >30 days + orphan blobs. |
| 6 | Concurrent status writes | Per-session file; atomic rename + retry; last-write-wins (fine for status). |
| 7 | Hook reads while sender writes | Lists `*.json`, skips dot-tmp; rename atomic → never partial. |
| 8 | Hook crashes mid-drain | Rename to processed/ before print. Crash after rename = msg unseen but recoverable via `/cclink:replay`. |
| 9 | Body has XML-breaking chars | Every free-text field escaped before wrapping; raw bytes preserved in envelope JSON. |
| 10 | Body >8 KB | Spill to blobs/<msgid>, set body_ref; hook shows path. |
| 11 | Handoff path missing | Sender validates existence on its fs. Same machine = works; cross-machine deferred to v1.5. |
| 12 | session_id missing from hook input | Exit 0 silently. |
| 13 | Binding deleted manually | Hook treats as un-joined → silent exit; user re-`/cclink:join`s. |
| 14 | Disk full | Atomic rename fails; stderr `disk full`; no partial files in final positions. |
| 15 | Windows rename over open file | Overwrite-in-place writes retry with backoff (§9); transient EPERM tolerated. |
| 16 | Two sessions same cwd | SessionStart rebinds only on exactly-one match; else user `/cclink:join`s. |
| 17 | `/clear` mid-conversation | SessionStart matcher=clear → cwd rebind preserves nick. |
| 18 | Plugin uninstalled while sessions live | Hooks vanish; bus dir remains; reinstall resumes. `--purge` wipes. |

### 11.2 Multi-sender / multi-recipient
| # | Case | Behavior |
|---|---|---|
| M1 | N senders → 1 recipient | ULID+`<from>` filename unique → all land, no lock. |
| M2 | Senders exceed inbox cap | Soft cap, race-tolerant; drift documented. |
| M3 | Multiple repliers to one original | All land in original sender's inbox, distinguished by `from`; `reply_to` threads. |
| M4 | Broadcast to many | No `send all` in v1; user sequences sends. |
| M5 | Status/heartbeat storm | Per-session files; no contention. |
| M6 | Self-send | Allowed; injected next prompt. |
| M7 | Many concurrent joins | Each writes own session file; reaper lock best-effort, skip on contention. |
| M8 | Reader-writer race on inbox | Atomic rename + dot-tmp filter → no partial reads. |
| M9 | Two hooks for same session | First `mv` to processed/ wins; second fails on missing source → no double-print. |
| M10 | Ping-pong loop | `notify` mode: each round needs a human prompt. `autodeliver` mode: bounded by 3 mandatory guards — recursion (`stop_hook_active`), consecutive-without-human cap (D=8), and rate limit (K=10/5 min). Exceeding any degrades to notify. |

## 12. Performance budget

| Hook | Empty | Loaded | Note |
|---|---|---|---|
| UserPromptSubmit | <120 ms | <300 ms (drain 10) | Includes Node cold-start (~50–100 ms). Higher than the bash draft; acceptable within 5 s hook timeout. |
| SessionStart | <150 ms | <250 ms (with reaper) | |
| Stop (off/notify) | <120 ms | — | One file read. |
| Stop (autodeliver) | <120 ms | up to ~20 s | Intentional listen-poll wait (`LINK_AUTODELIVER_WAIT`), not CPU; under the 25 s hook timeout. Idle wait, not busy work. |
| Statusline | <120 ms | <200 ms | Node cold-start + spawn-original (§8). Count is cached, not scanned. |

Node cold-start dominates the floor on every hook; all budgets sit well under Claude Code's hook timeouts. No daemons in v1.

### 12.1 Token-cost model

Wall-clock latency above is separate from **model token cost**. The two are easy to conflate; keep them distinct.

**Hooks cost zero model tokens.** All three hooks and every command are Node scripts that run *outside* the model. Draining, heartbeat, reaping, the count file, `notify` reminders — none consume tokens. **When a session is idle or has no mail, claude-link's token cost is zero.** This is the default posture (`stop_hook_mode = off`).

Tokens are spent in exactly two places:

| Source | What it costs | Bound |
|---|---|---|
| **Injected mail** (UserPromptSubmit / autodeliver) | the envelope text added to a turn's input. Bodies >8 KB spill to `blobs/` and are shown as a path, never inlined. ≤10 messages/drain. | small + capped; rides a turn that was already happening (UserPromptSubmit) |
| **Forced turns** (autodeliver block-inject, watch ticks) | a full Claude turn = whole-context input reprocessing + output tokens for the work | this is the cost of *doing the work* — equal to the human having typed it |

The risk is not the per-message overhead (tiny) — it is **forced turns firing without real work** (loops, spurious wakes, empty polls). Those are bounded by:

- **off / notify modes:** zero forced turns. Always-safe default.
- **autodeliver:** the §10.3 guards cap forced turns — rate limit **K=10 / 5 min**, consecutive-without-human **D=8**, recursion guard (≤1 injected turn per stop). A runaway pair degrades to notify rather than burning tokens.
- **watch:** empty-poll guard makes idle ticks the cheapest possible turn; **auto-stop after W_IDLE=12** empty ticks; interval governs frequency (and the <5 min cache-warm cliff).
- **scheduled agent:** fresh small context per run + runs only on schedule + exits → cheapest per unit work, no idle-poll tax. Best choice when cadence is hours.

**Rough guidance.** A worker doing real work costs the same whether triggered by autodeliver or by hand — autodeliver adds no overhead beyond the work itself. Watch adds a standing tax of `(ticks/hour) × (worker context size)` for empty polls; keep the worker lean and the interval as wide as the use case tolerates. If cadence is hours not minutes, prefer the scheduled agent — it has no empty-poll tax at all.

**Net:** the design's expensive modes are all opt-in and off by default; the always-on footprint (hooks + notify) is token-free. Solving the autonomy problem does not introduce a silent token drain unless a user explicitly enables watch/autodeliver, and even then the guards + empty-poll gate keep waste bounded.

## 13. Test plan (manual, v1 local-only)

Run T1–T16 **on each OS**: macOS, Debian/Ubuntu, native Windows (both cmd and PowerShell).

| # | Test | Verification |
|---|---|---|
| T1 | Happy-path send | A join alpha; B join beta; A send beta "ping"; B's next prompt shows mail block. |
| T2 | Handoff with files | A handoff beta "review" --files <abs>; B sees task + can Read file. |
| T3 | Reply | B reply <msgid> "pong"; A's next prompt shows reply with reply_to. |
| T4 | Status broadcast | A status "..."; B who shows it. |
| T5 | Collision | C join alpha → rejected. |
| T6 | Stale reap | A joins, kill terminal, wait 6 min, B who → alpha gone. |
| T7 | Large body | 26 KB body → spill to blobs/, envelope shows body_ref. |
| T8 | `/clear` keeps nick | A=alpha → /clear → still alpha, mail still delivered. |
| T9 | Crash recovery | A→B, kill B before drain, restart B same cwd → SessionStart rebinds → delivered. |
| T10 | Opt-in invisibility | Fresh install, never join → hooks silent, bus dir empty, statusline unchanged. |
| T11 | Concurrency stress | 50 concurrent sends A↔B → 50 unique files, no orphan .tmp. |
| T12 | Log integrity | every line of log/*.jsonl is valid JSON. |
| T13 | Many-to-one | 5 shells × 20 sends → 100 unique files in inbox/beta. |
| T14 | Concurrent join | 3 parallel joins → 3 sessions with distinct session_ids. |
| T15 | Reply fan-in | A→B and A→C; both reply → A inbox has two reply_to entries by `from`. |
| T16 | Self-send | alpha send alpha → injected next prompt. |
| **T17** | **Windows fs correctness** | On native Windows: send/drain works; rename-retry tolerates an open target; paths use backslash via path.join; no `~` leakage. |
| **T18** | **Statusline wrapper** | On all 3 OS: with a pre-existing user statusline, wrapper runs original + appends link segment; measure per-render latency; verify the `${CLAUDE_*}`-in-original warning fires. |
| **T19** | **No-bash Windows** | On native Windows with no Git Bash installed: all 3 hooks fire and `link.mjs` runs (proves Node-only, no shell dependency). |
| **T20** | **Autodeliver happy path** | B `stop-hook autodeliver --from ctrl`; ctrl sends a command; B (in listen-mode) block-injects and acts on it within the poll window, no human prompt on B. |
| **T21** | **Autodeliver allowlist** | A non-allowlisted nick sends to B; B does NOT auto-act (message stays queued, surfaces via notify/next prompt); only `ctrl` triggers injection. |
| **T22** | **Autodeliver loop guards** | Two sessions both autodeliver + allowlist each other; verify it halts: recursion guard (one turn per stop), consecutive cap D=8 pauses to notify, rate limit K=10/5min throttles. No infinite loop. |
| **T23** | **Watch-mode polling** | B `/cclink:watch --interval 1m` (autodeliver + allowlist ctrl). ctrl sends a command while B is idle; within ~1 interval B's loop drains + implements it. No extra terminal, no daemon. Loop guards still apply. |
| **T24** | **Scheduled-agent recipe** | Register the §10.4-B schedule for nick B; with no B session open, drop a handoff in inbox/B; on the next scheduled run it implements, commits, and moves the envelope to processed/. |

## 14. Out of scope (v1)

Remote/cross-machine transports (stub), auth/encryption/multi-user, search, GUI, receipts, message TTL, autonomous sends, `send all`, groups/channels.

## 15. Open questions

None blocking. Documented limitations:
- Node cold-start raises hook latency vs a hypothetical native impl (still within timeouts).
- Statusline wrapper re-spawns the original per render and cannot re-expand `${CLAUDE_*}` vars in it (§8) — warned, not solved, in v1.
- Reaper TTL (5 min) hardcoded; may make configurable in v1.5.
- Cross-machine `handoff --files` deferred to v1.5 transport work.
- **Autodeliver cannot wake a fully-dormant worker** (§10.3): autonomy needs the worker in listen-mode (its `Stop` long-polls). A worker idle past its poll window picks up mail on its next `Stop`/prompt. Daemon-free workarounds: `/cclink:watch` (self-polling, minutes) or a scheduled agent (hours) — §10.4. Waking an *arbitrary* idle session not in either mode needs the v2 listener daemon.
- Autodeliver guard defaults (`D=8`, `K=10/5 min`, `WAIT=20 s`) are hardcoded in v1; may expose as config in v1.5.

## 16. Roadmap

- **v1** (this spec): Node, zero-dep, cross-OS local fs bus; commands, hooks, statusline; remote stub.
- **v1.5:** `/cclink:enable-remote relay` — maintainer-hosted Cloudflare Worker + pairing code, E2E-encrypted via pairing-derived key. Bake `host` into envelope routing. Cross-machine `handoff --files` embeds content or errors clearly.
- **v2:** `/cclink:enable-remote tailscale` / `libp2p`. Opt-in only; v1 footprint unchanged for users who skip. Optional **listener daemon** that spawns and drives worker sessions — full design in §17 — to wake fully-dormant workers (true push, removing the listen-mode requirement of §10.3).

---

## 17. v2 listener daemon — design sketch

> **Status:** v2 design, not built in v1. Recorded so v1 choices stay compatible. The v1 plugin works fully without this; the daemon is an **optional companion** users install only if they want wake-from-idle autonomy.

### 17.1 Goal

Remove the v1 limitation that a plugin can only act on a worker's *own* hook events. A long-running daemon **spawns and drives real Claude Code sessions**, so a command on the bus can be executed even when no session for that nick is open — without polling and without holding listen-windows.

### 17.2 Why a separate component

The v1 plugin is constrained to zero-dep, no-install, hook-only. A daemon is a different animal: a long-lived process the user starts deliberately. Keeping it separate preserves v1's clean install. The daemon **reuses the same filesystem bus** (§4.2) as its transport — it is just another bus participant that happens to be able to spawn sessions.

### 17.3 Architecture

```
link-daemon (long-running Node process)
├── bus watcher        # fs.watch on inbox/*/  (FSEvents/inotify/ReadDirectoryChangesW)
├── session manager    # spawns + tracks worker sessions, keyed by nick
├── router             # mail → the right worker's stdin
└── audit/log          # every spawn, feed, exit → log/<date>.jsonl
```

**Event-driven, never polling.** The watcher fires on a new envelope; the daemon routes it to that nick's worker (spawning one if none alive); the worker does the work and idles or exits. **Zero model tokens when the bus is quiet** — no empty polls, no held turns. This is the most token-efficient autonomy mode in the whole design.

### 17.4 Spawning route

Primary route (cross-OS, **no native dependency**): spawn headless via the Agent SDK / CLI streaming interface —

```
claude -p --input-format stream-json --output-format stream-json --cwd <worker-cwd>
```

The daemon writes commands to the child's stdin as JSON and reads structured events from stdout (plain `child_process` + pipes; works on macOS/Linux/Windows). For a human-attachable TUI worker (optional), a pty route (`node-pty`/ConPTY, or tmux on Unix) can run the interactive client instead — this is the only place a native/optional dependency appears, and only if attach-and-take-over is wanted.

### 17.5 Session lifecycle (configurable per nick)

| Mode | Behavior | Use when |
|---|---|---|
| **spawn-per-task** | fresh session per command, exits when done | self-contained handoffs; cheapest context; clean isolation |
| **keep-alive pool** | one persistent session per nick, fed successive commands | tasks need continuity/memory across commands |

Default: spawn-per-task (smaller context, no liveness babysitting). Keep-alive is opt-in for stateful workers; the daemon owns its restart-on-crash and idle-timeout.

### 17.6 Individuality guarantees

Each spawned session is a **full, independent Claude Code session**: its own context window, `--cwd`, CLAUDE.md, MCP servers, skills, model, and permission mode. The daemon never merges or shares context — it only delivers mail to stdin and records output. This is the same sidecar contract as v1 (§1): the link carries messages, it is never shared memory.

### 17.7 Security (stricter than v1)

Daemon-spawned sessions run **unattended**, so the blast radius is larger:

- **Allowlist required.** Only `autodeliver.from` nicks may trigger a spawn/feed; everything else stays queued for a human.
- **Permission mode is explicit and conservative.** Daemon workers default to the user's normal permission prompts captured at `daemon start`. ⚠️ Running daemon workers with `--dangerously-skip-permissions` turns any allowlisted sender into unattended arbitrary code-exec — gated behind an explicit, separate opt-in flag with a loud warning.
- **Full audit trail.** Every spawn, command fed, file touched, and exit is logged; `link daemon log` surfaces it.
- **Single-user, single-machine** assumption holds in v2-local; cross-machine spawning (a remote bus message spawning a local session) is gated behind the v1.5 pairing/auth layer — a remote peer must be paired before it can drive a local daemon.

### 17.8 Token model

- Idle bus → **zero tokens** (watcher is an OS fs event, not a model call).
- Command arrives → exactly one worker doing exactly the requested work; cost = the work, same as a human-typed turn.
- No empty-poll tax (vs `/cclink:watch`), no held listen-window turns (vs autodeliver §10.3). The daemon is strictly cheaper than both polling modes for the same coverage.

### 17.9 Lifecycle commands (daemon CLI, separate from `/link`)

```
link daemon start [--workers nick:cwd,...] [--lifecycle spawn-per-task|keep-alive]
link daemon stop
link daemon status        # which workers alive, queue depth, last activity
link daemon log [--n 50]  # audit trail
```

### 17.10 Relationship to v1 / graceful degradation

- v1 plugin runs **unchanged** whether or not the daemon is installed.
- If the daemon is down, mail simply queues on the bus and is delivered the v1 way (next prompt / listen-mode / watch) — no message loss.
- The daemon consumes the same envelopes and writes the same `processed/` + `log/` — a worker can be daemon-driven on one machine and human-driven on another against the same bus semantics.

### 17.11 Open questions (v2)

- Concurrency cap: max simultaneous spawned workers before queueing (resource/token guardrail).
- Crash/restart policy for keep-alive workers; idle-timeout before reaping a pooled session.
- Whether the daemon should expose `TeammateIdle`-style hooks for quality gates, mirroring Agent Teams.
- Distribution: standalone binary vs `npx link-daemon` vs bundled-but-dormant in the plugin repo.
