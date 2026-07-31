# link-daemon manual test checklist

Requires real tmux and a real Claude Code session. Run on macOS or Linux.
Unit tests all stub the tmux seam, so these are the only tests that exercise
real panes, real injection, and a real worker.

- [ ] **M1** `link-daemon start` with a one-worker fleet; worker appears in `tmux ls`; `status` shows it alive
- [ ] **M2** Send mail from another session; worker receives it as a prompt and acts
- [ ] **M3** `tmux attach` mid-task: full TUI, scrollback present, Esc interrupts, follow-up typing works, detach leaves the worker running
- [ ] **M4** Type half a message into a worker, then inject: input is reset, `Ctrl+Y` restores the typed text
- [ ] **M5** Inject while the worker is mid-turn: text buffers, running turn completes uncorrupted
- [ ] **M6** Worker launched in an untrusted cwd: notification fires, status reads `blocked`
- [ ] **M7** Kill the tmux server; daemon prunes stale handles, notifies, does not inject into a recycled pane
- [ ] **M8** Stop the daemon with mail pending; a v1 session for that nick picks it up on next prompt

## Already verified during design (2026-07-30, tmux 3.7b, Claude Code 2.1.220)

These were confirmed empirically before the spec was written and are the basis
for the injection protocol. Re-check them if either version changes.

- `$TMUX_PANE` is present in a hook's child-process environment
- `send-keys -l` with embedded newlines lands as one multi-line input buffer
- Enter on that buffer submits it as a **single** prompt
- Escape does **not** clear the input box; leftover text concatenates
- `C-u` clears it and offers `Ctrl+Y` to restore
- `send-keys` during a turn buffers safely; the running turn is unaffected
- A worker in an untrusted cwd blocks on the trust-folder prompt
