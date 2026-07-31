// scripts/daemon/tmux.mjs — the ONLY module that shells out. Zero deps.
import { execFileSync } from 'node:child_process';

export function defaultRun(args) {
  return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function tmuxAvailable(run = defaultRun) {
  try { run(['-V']); return true; } catch { return false; }
}

const PANE_FORMAT = '#{pane_id} #{pane_pid} #{session_name}';

export function listPanes(run = defaultRun) {
  let out;
  try { out = run(['list-panes', '-a', '-F', PANE_FORMAT]); } catch { return []; }
  return out.split('\n').filter(Boolean).map(line => {
    const [pane_id, pid, session_name] = line.trim().split(/\s+/);
    return { pane_id, pane_pid: Number(pid), session_name };
  }).filter(p => p.pane_id && Number.isFinite(p.pane_pid));
}

export function sendKeys(paneId, keys, opts = {}, run = defaultRun) {
  const args = ['send-keys', '-t', paneId];
  if (opts.literal) args.push('-l');
  args.push(keys);
  run(args);
}

export function capturePane(paneId, run = defaultRun) {
  try { return run(['capture-pane', '-p', '-t', paneId]); } catch { return ''; }
}

export function newSession(name, cwd, command, run = defaultRun) {
  run(['new-session', '-d', '-s', name, '-c', cwd, command]);
}

export function killSession(name, run = defaultRun) {
  try { run(['kill-session', '-t', name]); } catch { /* already gone */ }
}
