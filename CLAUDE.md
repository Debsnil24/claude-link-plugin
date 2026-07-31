# CLAUDE.md — claude-link

Guidance for Claude Code working in this repository.

## What this is

`claude-link` is a Claude Code **plugin**: a cross-platform (macOS / Linux / Windows), Node.js, **zero-dependency** filesystem message bus that lets multiple Claude Code sessions send messages, hand off tasks, and broadcast status to each other. No daemon, no network, no shared memory — a sidecar over `~/.claude/link/`.

- **Spec (authoritative):** `docs/superpowers/specs/2026-05-30-claude-link-cross-platform-design.md`
- **Implementation plan:** `docs/superpowers/plans/2026-05-30-claude-link-v1.md`
- Superseded bash draft: `docs/superpowers/specs/2026-05-28-claude-link-design.md` (do not implement from it).

## Hard constraints (do not violate)

1. **Zero runtime dependencies.** Node standard library only (`node:fs`, `node:path`, `node:os`, `node:crypto`, `node:child_process`). No npm packages. `package.json` must have no `dependencies`/`devDependencies`. Plugins are git-cloned with no `npm install` step.
2. **No bash, jq, or flock.** They are not portable (no bash/jq on native Windows; no flock on macOS). Locking is `fs.mkdirSync` (atomic). JSON is native.
3. **Cross-OS.** Use `path.join` / `os.homedir()`, never literal `~` or hardcoded separators. `chmod` calls wrapped in try/catch (no-op on Windows). LF line endings in `.jsonl`.
4. **All scripts are ESM `.mjs`.** Each script **exports a testable function** and only runs its CLI wrapper when executed directly:
   ```js
   if (import.meta.url === `file://${process.argv[1]}`) { /* read stdin, call fn, exit */ }
   ```
5. **Hooks must never block Claude Code.** `on-prompt-submit` / `on-session-start` exit 0 on every path. `on-stop` exits 0 except for an intentional `{decision:"block"}` in autodeliver mode.
6. **No free text on the shell command line.** Commands pipe a JSON payload to `link.mjs <verb>` over stdin (cross-OS quoting + injection safety).

## Layout

```
.claude-plugin/plugin.json   manifest (name, version, declares components)
commands/link/*.md           the /link slash commands (one per verb)
hooks/hooks.json             registers UserPromptSubmit + SessionStart + Stop
scripts/bus-lib.mjs          shared library — all filesystem primitives
scripts/link.mjs             verb dispatcher (reads JSON stdin)
scripts/on-*.mjs             the three hook scripts
scripts/statusline-link.mjs  statusline wrapper
scripts/daemon/*.mjs         v2 daemon modules (tmux seam, registry, inject, notify, fleet, watch)
scripts/link-daemon.mjs      daemon CLI — separate binary, not part of the zero-install plugin
test/*.test.mjs              node:test suites (one per unit)
test/daemon/*.test.mjs       daemon suites; all stub the tmux seam, none spawn a process
docs/superpowers/{specs,plans}/
```

Runtime state lives in `~/.claude/link/` (separate from this code). Resolved via `busRoot()`, which honors `LINK_BUS_ROOT` for tests.

## Testing

- Run all tests: `node --test`
- Run one file: `node --test test/<name>.test.mjs`
- Tests set `process.env.LINK_BUS_ROOT` to a fresh `mkdtempSync` dir and remove it after — never touch the real `~/.claude/link/`.
- TDD: write the failing test first, watch it fail, implement the minimum, watch it pass, commit.

## Workflow conventions

- Follow the implementation plan task-by-task. Each plan task ends in a commit.
- **Commit on every major milestone** (each completed plan task / coherent unit). Conventional-commit style: `feat:`, `docs:`, `chore:`, `test:`, `fix:`.
- Do not add co-author lines or AI-generated footers to commits (global rule).
- This repo is under `~/Documents/Program/` → commits use the **personal** git identity (not the TruScholar work identity).
- Push to `Debsnil24/claude-link-plugin`; git auth routes through the `gh` credential helper.

## When extending

- v1 is local-only. `relay`/`tailscale`/`libp2p` transports are stubbed behind the §3.5 `LINK_TRANSPORT` switch — keep the 5-verb abstraction intact so v1.5/v2 bolt on without refactor.
- The v2 listener daemon (§17) is a separate optional component; do not fold it into the zero-dep plugin.
