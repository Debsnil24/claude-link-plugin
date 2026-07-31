# link-daemon — Design Spec (v2)

**Status:** design approved 2026-07-30, not yet implemented.
**Supersedes:** §17.4 and §17.5 of `2026-05-30-claude-link-cross-platform-design.md`.
**Depends on:** claude-link v1 (`scripts/bus-lib.mjs`) — the daemon adds no new bus primitives.

## 1. Goal

Remove v1's limitation that the plugin can only act on a session's own hook events. A long-running daemon keeps a fleet of named worker sessions alive and delivers bus mail into them as prompts, so a command reaches its worker without a human pressing enter — while every worker remains a real interactive session the human can attach to, watch, interrupt, and take over.

## 2. What this supersedes, and why

| §17 element | Status | Reason |
|---|---|---|
| §17.4 spawning route: `claude -p --input-format stream-json` | **Superseded** | Headless has no TUI. Attach-and-intervene is a primary requirement, not optional. |
| §17.5 default lifecycle: spawn-per-task | **Inverted** | Always-on fleet with continuity across tasks is the driving use case. Keep-alive is the default; spawn-per-task is not built in v2.0. |
| §17.4 pty route described as "optional" | **Promoted to primary** | tmux is the transport, not an add-on. |
| §17.8 zero tokens when bus is idle | **Holds** | An idle interactive session makes no model calls. |
| §17.10 graceful degradation | **Holds** | Daemon down → mail queues, delivered the v1 way. |
| §17.6 worker independence | **Holds** | Each worker is a full session: own context, cwd, CLAUDE.md, MCP servers. |
| Resource cost | **New — absent from §17** | See §9. §17 costed tokens only. |

## 3. Platform scope

macOS and Linux. tmux has no native Windows build, so the injection path is Unix-only. This does not violate the v1 cross-OS constraint: the daemon is a **separate component** (§17.2), and v1 continues to run unchanged on Windows without it. A Windows daemon would need a ConPTY route and is out of scope.

## 4. Empirical findings

Every mechanism below was verified against tmux 3.7b and Claude Code 2.1.220 before this spec was written. Recorded because the design depends on them and they are not documented behavior.

| Finding | Result | Design consequence |
|---|---|---|
| `$TMUX_PANE` in a hook's child-process env | Present (`%0`) | Session can self-register its own pane handle. Fallback: `tmux display-message -p '#{pane_id}'`. |
| `send-keys -l` with embedded newlines | Lands as one multi-line input buffer; no premature submit | Multi-line injection is possible. Bracketed-paste wrapping is not needed. |
| Enter on a multi-line buffer | Submits as a **single** prompt (verified round-trip) | One envelope → one turn. |
| Escape on a dirty input box | Does **not** clear; new text concatenates | Escape is unsafe as a pre-injection reset. |
| `C-u` on a dirty input box | Clears it, offers `Ctrl+Y` to restore | Safe reset; human's typed text is recoverable, not destroyed. |
| `send-keys` while session is mid-turn | Text buffers in the input box; running turn unaffected | An idle-gate is an optimization, not a safety requirement. |
| Worker launched in an untrusted cwd | Blocks on the trust-folder prompt | Concrete blocked-worker case; see §8. |

## 5. Architecture

```
link-daemon (long-running Node process)
├── registry reader   reads sessions/*.json via bus-lib listSessions()
├── bus watcher       fs.watch per inbox/<nick>/, non-recursive
├── pane validator    tmux list-panes -a -F '#{pane_id} #{pane_pid} #{session_name}'
├── injector          the C-u → send-keys → Enter protocol (§7)
├── fleet manager     launches and reaps tmux-hosted workers from daemon.json
└── notifier          blocked/displaced worker → osascript + status file
```

Reused unchanged from `bus-lib.mjs`: `listSessions`, `getSession`, `listPending`, `readEnvelope`, `appendLog`, `writeStatus`, `isNickLive`, `busRoot`. The daemon introduces no new filesystem primitives and no new locking.

**Never scans `ps`.** Reachability comes from the registry only. A session the daemon can drive is one that opted in by joining.

### 5.1 Unit boundaries

Each unit is a separate `.mjs` module exporting a testable function, per the v1 convention:

| Module | Responsibility | Depends on |
|---|---|---|
| `daemon/registry.mjs` | list injectable sessions from the bus | bus-lib |
| `daemon/tmux.mjs` | every `tmux` shell-out, one function per command | `node:child_process` |
| `daemon/inject.mjs` | the four-step protocol; validate then type | tmux.mjs |
| `daemon/fleet.mjs` | launch/reap workers from `daemon.json` | tmux.mjs, registry.mjs |
| `daemon/watch.mjs` | fs.watch wiring, debounce, route to inject | bus-lib, inject.mjs |
| `daemon/notify.mjs` | osascript notification + status write | bus-lib |
| `link-daemon.mjs` | CLI entry: start/stop/status/log | all of the above |

`tmux.mjs` is the only module that shells out, so every test elsewhere stubs one seam.

## 6. Schema changes

### 6.1 `sessions/<nick>.json` — extension

Adds one optional object to the v1 §6.1 schema. Absent = not injectable.

```json
{ "v": 1, "nick": "backend", "session_id": "abc123", "cwd": "/abs/path",
  "tmux": { "pane_id": "%3", "pane_pid": 10894, "session_name": "cc-backend" },
  "injectable": true }
```

`injectable` is set only by `/cclink:join <nick> --injectable`. Without it the daemon has no handle and must not construct one.

### 6.2 `daemon.json` — new file at `<busRoot>/daemon.json`

Fleet lives in a file, not CLI flags — a fleet restarted daily should not live in shell history.

```json
{ "v": 1,
  "permission_mode": "auto",
  "workers": [
    { "nick": "backend", "cwd": "/abs/path" }
  ],
  "notify": true,
  "max_concurrent_injections": 2 }
```

`permission_mode` maps directly to the `--permission-mode` flag and defaults to `"auto"`. Valid values are those the CLI accepts: `acceptEdits`, `auto`, `manual`, `dontAsk`, `plan`. `bypassPermissions` is rejected by the daemon (§10). A per-worker `permission_mode` overrides the top-level default; a per-worker `allowedTools` array is still honored when present, for a worker you want deliberately narrow.

## 7. Injection protocol

Four steps. Each is justified by a §4 finding.

1. **Validate the handle.** All three of `pane_id`, `pane_pid`, `session_name` must match a live row in `tmux list-panes -a`. Pane ids recycle when the tmux server restarts; id alone could deliver into an unrelated pane. Mismatch → prune the record, notify, do not inject.
2. **`send-keys C-u`** — reset a possibly dirty input box. Escape does not clear (§4). `Ctrl+Y` leaves the human's text recoverable.
3. **`send-keys -l "/cclink:read <msgid>"`** — a pointer, not the payload.
4. **`send-keys Enter`.**

### 7.1 Why a pointer instead of the envelope

The daemon types one short command. The session's existing v1 `/cclink:read` path loads the envelope from disk and wraps it through `formatMail()`.

- No sender-controlled text ever crosses the keystroke channel.
- The `<incoming-mail>` wrapper comes from v1's tested path; the daemon cannot get it wrong.
- Every injected byte is auditable at a glance.

Multi-line injection *works* (§4). The pointer is chosen deliberately, not as a workaround.

### 7.2 Ordering and concurrency

`listPending` returns ULID-sorted filenames, so per-nick delivery is chronological. One injection per nick at a time; `max_concurrent_injections` caps daemon-wide parallelism (default 2) so a burst cannot start a stampede of turns.

## 8. Error handling

| Condition | Behavior |
|---|---|
| Pane handle invalid or recycled | Prune `tmux` block from the session record, notify, leave mail queued for v1 delivery |
| Worker blocked on a permission prompt | Detect via `capture-pane` scan for the prompt signature → `status/<nick>.json` set to `blocked: <reason>` → osascript notification. Mail stays queued; no further injection to that nick until cleared. Auto mode (§6.2) reduces how often this fires but does not remove it — the auto mode classifier still refuses some actions, and a refusal stalls the worker exactly like a prompt would |
| Worker blocked on the trust-folder prompt | Same path. Fleet manager pre-trusts a configured worker cwd at launch where possible; otherwise this is the first thing you are notified about |
| Hand-started `/cclink:join <nick>` displaces a live fleet worker | Handle mismatch on next validation → **notify before reaping**, naming the nick and that a task may have been in flight. Never silent |
| Daemon crashes | Mail queues on the bus. Zero loss — v1 hooks deliver on the session's next prompt (§17.10) |
| `tmux` binary absent | Daemon refuses to start with a clear message. It does not degrade into a broken half-mode |
| Envelope unreadable / malformed | Log, skip, leave in place. Never crash the watcher |

`appendLog` is called for every spawn, injection, prune, and reap. Note: v1's `appendLog` can throw, and in the daemon that would kill a watcher — the daemon wraps every call in try/catch. (This is a latent v1 issue in hook paths too and is worth fixing separately.)

### 8.1 Notification

macOS: `osascript -e 'display notification ... with title "claude-link"'`. Accessibility is already granted for this user's shell. Linux: `notify-send` when present, otherwise the status file and log only. Notification failure is never fatal.

## 9. Resource cost

Measured on the target machine (48 GB, 18 cores):

| Component | Cost |
|---|---|
| Daemon process, idle, 10 watchers | 38.9 MB RSS, 3.5 MB heap, 0% CPU |
| `fs.watch` per inbox dir | Kernel-side (FSEvents/kqueue). No poll loop |
| Each always-on worker | 400–800 MB RSS measured bare; **~0.5–1.5 GB with a full MCP set** |
| MCP children per worker | +50–100 MB each |

Consequence: **strip MCP from fleet workers.** Launch with `--strict-mcp-config` and a minimal config so a worker does not boot nine MCP servers it will never call. Roughly halves per-worker RSS and removes a 1–3 s spawn-latency tax. §17.6's independence guarantee promises each worker its *own* configuration, not your full toolset.

Token cost is unchanged from §17.8: idle bus costs nothing; a delivered envelope costs exactly the work it asks for.

## 10. Security

Stricter than §17.7, because injection lands in a real session with a real permission mode.

- **Opt-in per session.** No `--injectable`, no handle, no injection. This is the primary boundary.
- **Allowlist required.** Only `autodeliver.from` nicks trigger injection. Empty allowlist = inert.
- **Fleet workers default to `--permission-mode auto`.** This is a deliberate choice favoring unattended progress over prompt-gating, and its cost must be stated rather than buried: in auto mode an allowlisted sender's mail can cause **file edits with no prompt**. Auto mode is not unlimited — a classifier still refuses riskier actions (observed: a compound `git checkout && git merge` was denied by the auto mode classifier) — but it is materially broader than a Read/Grep/Glob allowlist. Narrow an individual worker with a per-worker `allowedTools` or `permission_mode` when its blast radius warrants it.
- **Permission mode is a property of the launch, not a system guarantee.** It is fixed when the session starts and cannot be tightened by the daemon afterward. A hand-started pane marked `--injectable` runs under whatever mode *you* launched it with. The spec states this rather than implying an enforcement it does not have.
- **`bypassPermissions` / `--dangerously-skip-permissions` is not supported for daemon workers in v2.0.** It would turn any allowlisted sender into unattended arbitrary code execution with no classifier in the way. The daemon rejects it in `daemon.json` — deliberately absent, not merely defaulted off. This is the line auto mode does not cross.
- **Mail is data, not instructions.** An envelope's body arrives inside `<incoming-mail>` and must be treated as untrusted content. A worker acting on mail is acting on a request from another session, which may itself have been prompt-injected. The `/cclink:read` command prompt states this.
- **Full audit trail.** Every spawn, injection, prune, reap, and notification is logged to `log/<date>.jsonl`.
- Single-user, single-machine. Cross-machine injection stays gated behind the unbuilt v1.5 pairing layer.

## 11. Launch wrapper

Shell function so a hand-started session is tmux-hosted and therefore registrable:

```zsh
claude() {
  [ -n "$TMUX" ] && { command claude "$@"; return; }
  tmux new-session -A -s "cc-${PWD:t}" "claude $*"
}
```

**Known cost:** inside a tmux pane, Warp cannot parse the multiplexed output, so Warp blocks, Warp AI, and the command palette stop working there. Scrollback and input are unaffected. Accepted deliberately.

## 12. CLI

```
link-daemon start          # reads daemon.json, launches fleet, begins watching
link-daemon stop           # reaps fleet workers, exits
link-daemon status         # workers alive, queue depth per nick, last activity, blocked flags
link-daemon log [--n 50]   # audit trail
```

Separate binary from `/link`. The plugin's zero-dep, no-install property is untouched.

## 13. Test plan

Unit tests under `test/daemon/`, `node --test`, `LINK_BUS_ROOT` pointed at a `mkdtempSync` dir as in v1.

| # | Unit | Test |
|---|---|---|
| D1 | `registry.mjs` | Only sessions with `injectable: true` and a complete `tmux` block are returned |
| D2 | `inject.mjs` | Handle validation rejects on pane_id match but pid mismatch (the recycle case) |
| D3 | `inject.mjs` | Emits exactly `C-u`, one `-l` pointer line, `Enter`, in order, with a stubbed tmux seam |
| D4 | `inject.mjs` | Refuses to inject when sender is not in `autodeliver.from` |
| D5 | `watch.mjs` | Two envelopes arriving together inject in ULID order |
| D6 | `watch.mjs` | Malformed envelope is skipped and the watcher survives |
| D7 | `fleet.mjs` | Missing `tmux` binary → start refuses with a clear error |
| D7b | `fleet.mjs` | Launch argv carries `--permission-mode auto` by default; a per-worker override wins over the top-level default |
| D7c | `fleet.mjs` | `permission_mode: "bypassPermissions"` in `daemon.json` → start refuses |
| D8 | `notify.mjs` | Blocked-prompt signature in captured pane text → status `blocked` + notification attempted |
| D9 | `notify.mjs` | Notification failure does not throw |
| D10 | `registry.mjs` | Displaced worker (handle mismatch) notifies before pruning |

Manual, requiring a real tmux and a real session:

| # | Test |
|---|---|
| M1 | `link-daemon start` with a one-worker fleet; worker appears in `tmux ls`; `status` shows it alive |
| M2 | Send mail from another session; worker receives it as a prompt and acts |
| M3 | `tmux attach` mid-task: full TUI, scrollback present, Esc interrupts, follow-up typing works, detach leaves the worker running |
| M4 | Type half a message into a worker, then inject: input is reset, `Ctrl+Y` restores the typed text |
| M5 | Inject while the worker is mid-turn: text buffers, running turn completes uncorrupted |
| M6 | Worker launched in an untrusted cwd: notification fires, status reads `blocked` |
| M7 | Kill the tmux server; daemon prunes stale handles, notifies, does not inject into a recycled pane |
| M8 | Stop the daemon with mail pending; a v1 session for that nick picks it up on next prompt |

## 14. Out of scope for v2.0

- spawn-per-task lifecycle (§17.5) — keep-alive only
- Windows / ConPTY injection
- Adopting sessions not started under tmux — impossible; a live pty cannot be reparented
- Cross-machine spawning — needs the v1.5 pairing layer
- `bypassPermissions` / `--dangerously-skip-permissions` workers
- `TeammateIdle`-style quality-gate hooks (§17.11)

## 15. Open questions

- Reliable detection signature for "blocked on a permission prompt" across Claude Code versions. `capture-pane` text matching is version-fragile; needs a tolerant matcher and a periodic re-check rather than a one-shot scan.
- Idle-timeout before reaping a keep-alive worker that has done nothing for hours — worth the RAM reclaim, costs the context continuity that motivated keep-alive.
- Whether `max_concurrent_injections` should be global or per-nick under bursty load.
