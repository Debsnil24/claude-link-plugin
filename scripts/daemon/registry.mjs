// scripts/daemon/registry.mjs — reachability comes from the registry, never from ps.
import * as bus from '../bus-lib.mjs';
import { notify } from './notify.mjs';

function complete(s) {
  return s && s.injectable === true && s.tmux
    && typeof s.tmux.pane_id === 'string'
    && Number.isFinite(s.tmux.pane_pid)
    && typeof s.tmux.session_name === 'string';
}

export function injectableSessions() {
  return bus.listSessions().filter(complete);
}

export function handleMatches(session, panes) {
  if (!complete({ ...session, injectable: true })) return false;
  const { pane_id, pane_pid, session_name } = session.tmux;
  return panes.some(p =>
    p.pane_id === pane_id && p.pane_pid === pane_pid && p.session_name === session_name);
}

export function pruneStale(panes, deps = {}) {
  const pruned = [];
  for (const s of injectableSessions()) {
    if (handleMatches(s, panes)) continue;
    const reason = `pane ${s.tmux.pane_id} no longer matches — worker displaced or tmux restarted`;
    // Notify BEFORE pruning: a mid-task worker must never disappear silently.
    notify('claude-link', `${s.nick}: ${reason}`, deps.spawn);
    delete s.tmux;
    delete s.injectable;
    try { bus.writeSession(s); } catch {}
    try { bus.appendLog({ actor: 'daemon', action: 'reap', target: s.nick }); } catch {}
    pruned.push({ nick: s.nick, reason });
  }
  return pruned;
}
