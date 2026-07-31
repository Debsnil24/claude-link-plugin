// scripts/daemon/inject.mjs — the four-step protocol. Types a pointer, never a payload.
import { listPanes, sendKeys, defaultRun } from './tmux.mjs';
import { handleMatches } from './registry.mjs';
import * as bus from '../bus-lib.mjs';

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
  sendKeys(pane, `/link read ${envelope.id}`, { literal: true }, run); // pointer, not payload
  sendKeys(pane, 'Enter', {}, run);

  try { bus.appendLog({ actor: 'daemon', action: 'inject', target: session.nick, msgid: envelope.id }); } catch {}
  return { ok: true };
}
