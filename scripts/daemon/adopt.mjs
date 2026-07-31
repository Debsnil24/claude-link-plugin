// scripts/daemon/adopt.mjs — register a hand-started tmux session on the bus.
//
// Same job bootstrapPending() does for fleet workers, but for a session a human
// launched (e.g. via the `cclink` shell wrapper). Reuses the readiness and
// blocked-prompt detection so a slow boot or an untrusted cwd is handled
// properly instead of typing into a dialog.
import { listPanes, capturePane, sendKeys, killSession, defaultRun } from './tmux.mjs';
import { paneReady, JOIN_COMMAND, workerSessionName } from './fleet.mjs';
import { detectBlocked } from './notify.mjs';
import * as bus from '../bus-lib.mjs';

export const STOP_HOOK_COMMAND = '/claude-link:link:stop-hook';

const READY_TIMEOUT_MS = 90_000;
const POLL_MS = 1_500;

const realSleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function adoptSession(nick, opts = {}, deps = {}) {
  const run = deps.run || defaultRun;
  const sleep = deps.sleep || realSleep;
  const name = opts.session || workerSessionName(nick);

  const panes = deps.panes || listPanes(run);
  const pane = panes.find(p => p.session_name === name);
  if (!pane) return { ok: false, reason: `no tmux session '${name}' — start it first (cclink ${nick})` };

  // Wait for the TUI. Bail out loudly on a blocking dialog rather than typing into it.
  const deadline = (deps.now || 0) + READY_TIMEOUT_MS;
  for (let waited = 0; ; waited += POLL_MS) {
    const text = capturePane(pane.pane_id, run);
    const blocked = detectBlocked(text);
    if (blocked) return { ok: false, reason: `${nick} is blocked on a ${blocked} — clear it, then retry` };
    if (paneReady(text)) break;
    if (waited >= READY_TIMEOUT_MS || waited >= deadline) {
      return { ok: false, reason: `${nick} did not finish booting within ${READY_TIMEOUT_MS / 1000}s` };
    }
    await sleep(POLL_MS);
  }

  const type = (line) => {
    sendKeys(pane.pane_id, 'C-u', {}, run);
    sendKeys(pane.pane_id, line, { literal: true }, run);
    sendKeys(pane.pane_id, 'Enter', {}, run);
  };

  type(`${JOIN_COMMAND} ${nick} --injectable`);

  const from = Array.isArray(opts.from) ? opts.from.filter(Boolean) : [];
  if (!from.length) return { ok: true, joined: true, allowlisted: [] };

  // stop-hook requires the session to be joined, so wait for the registration to
  // land on disk before typing the second line.
  const isRegistered = deps.registered || (() => !!bus.getSession(nick));
  for (let waited = 0; !isRegistered(); waited += POLL_MS) {
    if (waited >= READY_TIMEOUT_MS) {
      return { ok: false, reason: `${nick} never registered — is the plugin installed in that session?` };
    }
    await sleep(POLL_MS);
  }

  type(`${STOP_HOOK_COMMAND} off --from ${from.join(',')}`);
  return { ok: true, joined: true, allowlisted: from };
}

// Tear down a session: leave the bus, then kill its tmux session. Idempotent —
// a missing session or a missing bus record is success, not an error.
export function releaseSession(nick, deps = {}) {
  const run = deps.run || defaultRun;
  const s = bus.getSession(nick);
  const name = deps.session || (s?.tmux?.session_name) || workerSessionName(nick);

  killSession(name, run);                       // already swallows "no such session"
  if (s) {
    try { bus.removeSession(nick); } catch {}
    try { bus.appendLog({ actor: 'daemon', action: 'leave', target: nick }); } catch {}
  }
  return { ok: true, killed: name, deregistered: !!s };
}
