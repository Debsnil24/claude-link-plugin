import { pathToFileURL } from 'node:url';
import * as bus from './bus-lib.mjs';

const REBIND_WINDOW_MS = 30 * 60_000;

export async function onSessionStart(input) {
  bus.ensureDirs();
  const sid = input?.session_id, cwd = input?.cwd;
  if (sid && cwd) {
    const candidates = bus.listSessions().filter(s =>
      s.cwd === cwd && Date.now() - new Date(s.last_seen).getTime() <= REBIND_WINDOW_MS);
    if (candidates.length === 1) {
      const s = candidates[0];
      try { if (s.session_id) bus.removeBinding(s.session_id); } catch {}
      bus.setBinding(sid, s.nick);
      s.session_id = sid; s.last_seen = bus.now(); bus.writeSession(s);
    }
  }
  bus.withLock('_reaper', () => bus.reap());
  return '';
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    try { await onSessionStart(obj); } catch {}
    process.exit(0);
  });
}
