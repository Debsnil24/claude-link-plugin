// scripts/daemon/watch.mjs — fs.watch wiring and ULID-ordered routing.
import { join } from 'node:path';
import { watch, existsSync, mkdirSync } from 'node:fs';
import * as bus from '../bus-lib.mjs';
import { injectPointer } from './inject.mjs';

export function pendingEnvelopes(nick) {
  const dir = join(bus.busRoot(), 'inbox', nick);
  const out = [];
  for (const file of bus.listPending(nick)) {   // already ULID-sorted
    try {
      const env = bus.readEnvelopeFile(join(dir, file));
      if (env && env.id) out.push({ id: env.id, from: env.from, file });
    } catch { /* malformed — skip, never crash the watcher */ }
  }
  return out;
}

// send-keys returns the instant the keystrokes land, but the session needs seconds to
// run /cclink:read and move the envelope to processed/. Without this guard, any tick in
// that window re-injects the same msgid.
const IN_FLIGHT_TTL_MS = 90_000;
const inFlight = new Map();   // "nick:msgid" -> timestamp
export function clearInFlight() { inFlight.clear(); }

export function deliverPending(session, deps = {}) {
  const nowMs = deps.now !== undefined ? deps.now : Date.now();
  const results = [];
  for (const env of pendingEnvelopes(session.nick)) {
    const key = `${session.nick}:${env.id}`;
    const sentAt = inFlight.get(key);
    if (sentAt !== undefined && nowMs - sentAt < IN_FLIGHT_TTL_MS) continue; // already typed, awaiting drain
    const r = injectPointer(session, env, deps);
    results.push({ msgid: env.id, ok: r.ok, reason: r.reason });
    if (r.ok) inFlight.set(key, nowMs);
    // Stop on first failure: delivering later mail first would reorder the queue.
    if (!r.ok) break;
  }
  // Forget entries whose envelope is gone or whose TTL lapsed, so the map cannot grow.
  for (const [k, t] of inFlight) if (nowMs - t >= IN_FLIGHT_TTL_MS) inFlight.delete(k);
  return results;
}

export function watchInbox(nick, onChange) {
  const dir = join(bus.busRoot(), 'inbox', nick);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let timer = null;
  const w = watch(dir, () => {            // non-recursive: portable across platforms
    clearTimeout(timer);
    timer = setTimeout(() => { try { onChange(nick); } catch {} }, 150); // debounce burst events
  });
  return () => { clearTimeout(timer); w.close(); };
}
