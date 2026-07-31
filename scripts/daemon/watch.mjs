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

export function deliverPending(session, deps = {}) {
  const results = [];
  for (const env of pendingEnvelopes(session.nick)) {
    const r = injectPointer(session, env, deps);
    results.push({ msgid: env.id, ok: r.ok, reason: r.reason });
    // Stop on first failure: delivering later mail first would reorder the queue.
    if (!r.ok) break;
  }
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
