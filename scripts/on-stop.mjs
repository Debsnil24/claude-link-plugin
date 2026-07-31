import { pathToFileURL } from 'node:url';
import * as bus from './bus-lib.mjs';
import { join } from 'node:path';

const AUTODELIVER_WAIT_MS = Number(process.env.LINK_AUTODELIVER_WAIT || 20000);
const RATE_K = 10, RATE_WINDOW_MS = 5 * 60_000, CONSEC_D = 8;

export async function onStop(input) {
  const sid = input?.session_id;
  if (!sid) return { stdout: '' };
  const nick = bus.resolveNickBySession(sid);
  if (!nick) return { stdout: '' };
  const s = bus.getSession(nick);
  if (!s) return { stdout: '' };

  if (s.stop_hook_mode === 'off') return { stdout: '' };

  if (s.stop_hook_mode === 'notify') {
    return { stdout: bus.countPending(nick) > 0
      ? `<system-reminder>You have ${bus.countPending(nick)} new link messages. Run /cclink:inbox to view, or they'll appear on your next prompt.</system-reminder>`
      : '' };
  }

  // autodeliver
  if (input.stop_hook_active) return { stdout: '' };
  if (s.autodeliver.consecutive >= CONSEC_D) {
    return { stdout: `<system-reminder>Autodeliver paused (hit ${CONSEC_D} turns without a human). Send a prompt to resume.</system-reminder>` };
  }
  s.autodeliver.recent = (s.autodeliver.recent || []).filter(t => Date.now() - t < RATE_WINDOW_MS);
  if (s.autodeliver.recent.length >= RATE_K) {
    bus.appendLog({ actor: nick, action: 'autodeliver_throttled' });
    return { stdout: '' };
  }
  const deadline = Date.now() + AUTODELIVER_WAIT_MS;
  let allowed = [];
  while (Date.now() < deadline) {
    const pending = bus.listPending(nick);
    if (pending.length) {
      const envs = pending.map(f => { try { return bus.readEnvelopeFile(join(bus.busRoot(), 'inbox', nick, f)); } catch { return null; } }).filter(Boolean);
      allowed = envs.filter(e => s.autodeliver.from.includes(e.from));
      if (allowed.length) break;
    }
    await new Promise(r => setTimeout(r, 250));
  }
  if (!allowed.length) return { stdout: '' };
  const drained = bus.drainSpecific(nick, allowed.map(e => e.id), 10);
  if (!drained.length) return { stdout: '' };
  s.autodeliver.recent.push(Date.now());
  s.autodeliver.consecutive += 1;
  bus.writeSession(s);
  for (const e of drained) bus.appendLog({ actor: nick, action: 'autodeliver', msgid: e.id });
  return { decision: 'block', reason: bus.formatMail(drained), stdout: '' };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    let r = { stdout: '' };
    try { r = await onStop(obj); } catch {}
    if (r.decision === 'block') process.stdout.write(JSON.stringify({ decision: 'block', reason: r.reason }));
    else if (r.stdout) process.stdout.write(r.stdout);
    process.exit(0);
  });
}
