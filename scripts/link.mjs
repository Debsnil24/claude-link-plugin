// scripts/link.mjs
import * as bus from './bus-lib.mjs';

// Each handler returns { code, stdout?, stderr? }. code 0 = ok, nonzero = error.
const handlers = {
  async join(p) {
    bus.ensureDirs();
    bus.validateNick(p.nick);
    bus.withLock('_reaper', () => bus.reap());
    if (bus.isNickLive(p.nick)) {
      const s = bus.getSession(p.nick);
      const age = Math.round((Date.now() - new Date(s.last_seen).getTime()) / 1000);
      return { code: 2, stderr: `nick '${p.nick}' is taken by ${s.cwd} (last seen ${age}s ago)` };
    }
    bus.registerSession(p.nick, p.session_id, p.cwd);
    bus.appendLog({ actor: p.nick, action: 'join' });
    return { code: 0, stdout: `joined as ${p.nick}` };
  },
  async leave(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 0, stdout: 'not joined' };
    bus.removeSession(nick);
    bus.appendLog({ actor: nick, action: 'leave' });
    return { code: 0, stdout: `left (${nick})` };
  },
};

export async function run(verb, payload) {
  const h = handlers[verb];
  if (!h) return { code: 2, stderr: `unknown verb '${verb}'` };
  try { return await h(payload || {}); }
  catch (e) { return { code: 2, stderr: e.message }; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const verb = process.argv[2];
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let payload = {};
    if (input.trim()) { try { payload = JSON.parse(input); } catch (e) { process.stderr.write(`bad JSON: ${e.message}\n`); process.exit(2); } }
    const r = await run(verb, payload);
    if (r.stdout) process.stdout.write(r.stdout + '\n');
    if (r.stderr) process.stderr.write(r.stderr + '\n');
    process.exit(r.code);
  });
}
