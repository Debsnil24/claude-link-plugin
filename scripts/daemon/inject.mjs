// scripts/daemon/inject.mjs — the four-step protocol. Types a pointer, never a payload.
import { listPanes, sendKeys, defaultRun } from './tmux.mjs';
import { handleMatches } from './registry.mjs';
import * as bus from '../bus-lib.mjs';

// Claude Code namespaces plugin commands as <plugin>:<file>, so commands/read.md
// inside plugin "cclink" resolves as /cclink:read. An unqualified "/read" is not
// a valid command. Overridable per call via deps.readCommand (daemon.json
// `read_command`) if the plugin is installed under a different name.
export const READ_COMMAND = '/cclink:read';

export function senderAllowed(session, fromNick) {
  const from = session?.autodeliver?.from;
  return Array.isArray(from) && from.includes(fromNick);
}

export function injectPointer(session, envelope, deps = {}) {
  const run = deps.run || defaultRun;

  // Gate 1: allowlist. Checked before anything is typed.
  if (!senderAllowed(session, envelope.from)) {
    return { ok: false, reason: `sender '${envelope.from}' not allowlisted for ${session.nick}` };
  }

  // Gate 2: handle validation. Pane ids recycle across tmux server restarts.
  const panes = deps.panes || listPanes(run);
  if (!handleMatches(session, panes)) {
    return { ok: false, reason: `stale handle for ${session.nick} — pane ${session.tmux?.pane_id} no longer matches` };
  }

  const pane = session.tmux.pane_id;
  sendKeys(pane, 'C-u', {}, run);                                      // reset dirty input (Ctrl+Y recovers)
  const readCmd = deps.readCommand || READ_COMMAND;
  sendKeys(pane, `${readCmd} ${envelope.id}`, { literal: true }, run);  // pointer, not payload
  sendKeys(pane, 'Enter', {}, run);

  try { bus.appendLog({ actor: 'daemon', action: 'inject', target: session.nick, msgid: envelope.id }); } catch {}
  return { ok: true };
}
