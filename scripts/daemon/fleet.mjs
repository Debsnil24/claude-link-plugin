// scripts/daemon/fleet.mjs — reads daemon.json, launches and reaps tmux-hosted workers.
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { tmuxAvailable, newSession, killSession, defaultRun } from './tmux.mjs';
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

  const started = [];
  for (const w of cfg.workers) {
    newSession(workerSessionName(w.nick), w.cwd, buildWorkerCommand(w, cfg), run);
    try { bus.appendLog({ actor: 'daemon', action: 'join', target: w.nick }); } catch {}
    started.push(w.nick);
  }
  return { started };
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
