// scripts/daemon/fleet.mjs — reads daemon.json, launches and reaps tmux-hosted workers.
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { tmuxAvailable, newSession, killSession, defaultRun, listPanes, capturePane, sendKeys } from './tmux.mjs';
import { detectBlocked, markBlocked } from './notify.mjs';
import * as bus from '../bus-lib.mjs';

const VALID_MODES = ['acceptEdits', 'auto', 'manual', 'dontAsk', 'plan'];
const DEFAULTS = { v: 1, permission_mode: 'auto', workers: [], notify: true, max_concurrent_injections: 2 };

export function DAEMON_CONFIG_PATH() { return join(bus.busRoot(), 'daemon.json'); }

export function readDaemonConfig() {
  const p = DAEMON_CONFIG_PATH();
  if (!existsSync(p)) return { ...DEFAULTS };
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(p, 'utf8')) }; }
  catch { return { ...DEFAULTS }; }
}

export function workerSessionName(nick) { return `cc-${nick}`; }

export function buildWorkerArgv(worker, cfg) {
  const mode = worker.permission_mode || cfg.permission_mode || 'auto';
  // --strict-mcp-config keeps a worker from booting the user's full MCP set (spec §9).
  const argv = ['claude', '--permission-mode', mode, '--strict-mcp-config'];
  if (Array.isArray(worker.allowedTools) && worker.allowedTools.length) {
    argv.push('--allowedTools', worker.allowedTools.join(' '));
  }
  return argv;
}

// tmux runs `new-session <command>` through a shell, so a joined argv must be quoted
// per argument — otherwise `--allowedTools "Read Grep"` splits into two words and
// `Bash(npm test:*)` is mangled by the shell. Repo constraint: no free text on a
// command line (CLAUDE.md).
const SAFE = /^[A-Za-z0-9_\-./=:]+$/;
export function shellQuote(arg) {
  return SAFE.test(arg) ? arg : `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

export function buildWorkerCommand(worker, cfg) {
  return buildWorkerArgv(worker, cfg).map(shellQuote).join(' ');
}

function assertMode(mode) {
  if (mode === 'bypassPermissions') {
    throw new Error('bypassPermissions is not supported for daemon workers (spec §10)');
  }
  if (!VALID_MODES.includes(mode)) {
    throw new Error(`invalid permission_mode '${mode}' — expected one of ${VALID_MODES.join(', ')}`);
  }
}

export function startFleet(cfg, deps = {}) {
  const run = deps.run || defaultRun;
  const ok = deps.tmuxOk !== undefined ? deps.tmuxOk : tmuxAvailable(run);
  if (!ok) throw new Error('tmux not found — the daemon requires tmux (macOS/Linux only)');

  assertMode(cfg.permission_mode || 'auto');
  for (const w of cfg.workers) if (w.permission_mode) assertMode(w.permission_mode);

  // Restarting the daemon while its workers are still alive must adopt them, not
  // crash on tmux's "duplicate session". Adopted workers keep their context.
  const panes = deps.panes || listPanes(run);
  const live = new Set(panes.map(p => p.session_name));

  const started = [], adopted = [];
  for (const w of cfg.workers) {
    const name = workerSessionName(w.nick);
    if (live.has(name)) { adopted.push(w.nick); continue; }
    try {
      newSession(name, w.cwd, buildWorkerCommand(w, cfg), run);
      started.push(w.nick);
      try { bus.appendLog({ actor: 'daemon', action: 'join', target: w.nick }); } catch {}
    } catch (e) {
      // Raced with something else creating it, or tmux disagrees with our pane
      // listing — either way the session exists, which is what we wanted.
      if (/duplicate session/i.test(e.message)) { adopted.push(w.nick); continue; }
      throw e;
    }
  }
  return { started, adopted };
}

// --- bootstrap ---------------------------------------------------------------
// A freshly launched worker is a bare `claude` sitting at its prompt: it has never
// run `/link join --injectable`, so the daemon has no handle for it and can never
// deliver. The daemon types that join itself, into the pane it just created.
//
// Runs from the tick loop rather than from startFleet, so a slow boot or a trust
// prompt is handled by the next tick instead of racing a fixed sleep.

// Claude Code namespaces plugin commands as <plugin>:<dir>:<file>. Since these
// live at commands/link/join.md inside plugin "claude-link", the resolvable name
// is /claude-link:link:join — a bare "/link join" is an unknown command.
// Overridable via daemon.json `join_command` if the plugin is installed under a
// different name.
export const JOIN_COMMAND = '/claude-link:link:join';

// Tolerant readiness matchers — TUI copy shifts between Claude Code versions.
const READY_SIGNATURES = [/⏵⏵/, /for shortcuts/i, /\n❯/];
const BOOTSTRAP_RETRY_MS = 60_000;
const bootstrapAttempts = new Map();   // nick -> timestamp
export function clearBootstrapState() { bootstrapAttempts.clear(); }

export function paneReady(text) {
  return READY_SIGNATURES.some(re => re.test(text));
}

export function bootstrapPending(cfg, deps = {}) {
  const run = deps.run || defaultRun;
  const nowMs = deps.now !== undefined ? deps.now : Date.now();
  const done = [];

  for (const w of cfg.workers) {
    // Already registered? Nothing to do — this is the success exit.
    const s = bus.getSession(w.nick);
    if (s && s.injectable && s.tmux) continue;

    const last = bootstrapAttempts.get(w.nick);
    if (last !== undefined && nowMs - last < BOOTSTRAP_RETRY_MS) continue;

    const panes = deps.panes || listPanes(run);
    const pane = panes.find(p => p.session_name === workerSessionName(w.nick));
    if (!pane) continue;                       // worker not up yet

    const text = capturePane(pane.pane_id, run);
    const blocked = detectBlocked(text);
    if (blocked) {                             // trust prompt etc. — never type into a dialog
      if (deps.onBlocked) deps.onBlocked(w.nick, blocked);
      else markBlocked(w.nick, blocked, deps.spawn);
      continue;
    }
    if (!paneReady(text)) continue;            // still booting; try again next tick

    sendKeys(pane.pane_id, 'C-u', {}, run);
    const joinCmd = cfg.join_command || JOIN_COMMAND;
    sendKeys(pane.pane_id, `${joinCmd} ${w.nick} --injectable`, { literal: true }, run);
    sendKeys(pane.pane_id, 'Enter', {}, run);
    bootstrapAttempts.set(w.nick, nowMs);
    try { bus.appendLog({ actor: 'daemon', action: 'join', target: w.nick }); } catch {}
    done.push(w.nick);
  }
  return done;
}

export function stopFleet(cfg, deps = {}) {
  const run = deps.run || defaultRun;
  const stopped = [];
  for (const w of cfg.workers) {
    killSession(workerSessionName(w.nick), run);
    try { bus.appendLog({ actor: 'daemon', action: 'leave', target: w.nick }); } catch {}
    stopped.push(w.nick);
  }
  return { stopped };
}
