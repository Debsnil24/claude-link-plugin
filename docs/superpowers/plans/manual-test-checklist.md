# claude-link v1 — Manual Cross-OS Test Checklist

The automated `node --test` suite covers the library, all verbs, the hooks, and the statusline segment. The tests below require **real Claude Code sessions** and cannot be unit-tested. Run on each target OS: **macOS, Debian/Ubuntu, native Windows (cmd + PowerShell)**.

Setup: install the plugin locally (`/plugin marketplace add <path>` then `/plugin install claude-link`), open two Claude Code sessions A and B in different directories.

| # | Test | Steps | Pass criteria |
|---|---|---|---|
| T1 | Happy-path send | A: `/cclink:join alpha`; B: `/cclink:join beta`; A: `/cclink:send beta "ping"` | B's next prompt shows an `<incoming-mail>` block with "ping" |
| T2 | Handoff with files | A: `/cclink:handoff beta "review" --files <abs path>` | B sees structured task + can Read the file |
| T3 | Reply | B: `/cclink:reply <msgid> "pong"` | A's next prompt shows reply with `reply_to` |
| T4 | Status broadcast | A: `/cclink:status "deep in refactor"`; B: `/cclink:who` | B sees alpha's status |
| T5 | Collision | C: `/cclink:join alpha` | rejected with "taken" |
| T6 | Stale reap | A joins, force-quit A, wait 6 min, B: `/cclink:who` | alpha gone |
| T7 | Large body | send a >8 KB body | spills to `blobs/`, envelope shows `body_ref` path |
| T8 | /clear keeps nick | A=alpha → `/clear` → next prompt | still alpha; mail still delivered |
| T9 | Crash recovery | A→B, force-quit B before drain, restart B same cwd | SessionStart rebinds; next prompt delivers |
| T10 | Opt-in invisibility | fresh install, never `/cclink:join` | hooks silent, bus dir empty, statusline unchanged |
| T11 | Concurrency stress | 50 concurrent `send` A↔B (shell loop) | 50 unique JSON files, no orphan `.tmp` |
| T12 | Log integrity | `cat ~/.claude/link/log/*.jsonl` piped through a JSON parser | every line valid JSON |
| T13 | Many-to-one | 5 shells × 20 sends to beta | 100 unique files in inbox/beta |
| T14 | Concurrent join | 3 parallel joins | 3 sessions, distinct session_ids |
| T15 | Reply fan-in | A→B and A→C; both reply | A inbox has two `reply_to` entries by `from` |
| T16 | Self-send | alpha: `/cclink:send alpha "remind me"` | injected on alpha's next prompt |
| **T17** | **Windows fs correctness** | on native Windows: send/drain a message; force a rename over an open target | works; paths use backslash via path.join; no `~` leakage; rename-retry tolerates the conflict |
| **T18** | **Statusline wrapper** | on all 3 OS, with a pre-existing user statusline: `/cclink:enable-statusline` | wrapper runs original + appends ` | link: <nick>`; measure per-render latency; if original uses `${CLAUDE_*}` the warning fires |
| **T19** | **No-bash Windows** | native Windows with no Git Bash installed | all 3 hooks fire and `link.mjs` runs (Node-only, no shell dependency) |
| **T20** | **Autodeliver happy path** | B: `/cclink:stop-hook autodeliver --from ctrl`, then `/cclink:watch` or keep active; ctrl: `/cclink:send`/`handoff` a command | B block-injects and acts within the poll window, no human prompt on B |
| **T21** | **Autodeliver allowlist** | a non-allowlisted nick sends to B | B does NOT auto-act; message stays queued; only `ctrl` triggers injection |
| **T22** | **Autodeliver loop guards** | two sessions autodeliver + allowlist each other | halts: recursion guard, consecutive cap D=8 → notify, rate limit K=10/5min → throttle. No infinite loop |
| **T23** | **Watch-mode polling** | B: `/cclink:watch --interval 1m` (autodeliver + allowlist ctrl); ctrl sends while B idle | within ~1 interval B drains + implements; no extra terminal/daemon |
| **T24** | **Scheduled-agent recipe** | register the spec §10.4-B schedule for B; with no B session open, drop a handoff in inbox/B | on the next scheduled run it implements, commits, moves the envelope to processed/ |

## Notes
- Token cost: confirm `off`/`notify` modes incur zero model tokens when idle (hooks are scripts). Watch ticks cost one turn each; verify the empty-poll guard keeps idle ticks cheap.
- After the manual sweep, run `node --test` once more to confirm the automated suite is still green.
