// scripts/link.mjs
import { pathToFileURL } from 'node:url';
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
    if (p.injectable && !(p.pane_id && p.pane_pid && p.tmux_session)) {
      return { code: 2, stderr: 'not inside tmux — --injectable needs a pane handle ($TMUX_PANE)' };
    }
    const s = bus.registerSession(p.nick, p.session_id, p.cwd);
    if (p.injectable) {
      s.injectable = true;
      s.tmux = { pane_id: p.pane_id, pane_pid: Number(p.pane_pid), session_name: p.tmux_session };
      bus.writeSession(s);
    }
    bus.appendLog({ actor: p.nick, action: 'join' });
    return { code: 0, stdout: `joined as ${p.nick}${p.injectable ? ' (injectable)' : ''}` };
  },
  async leave(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 0, stdout: 'not joined' };
    bus.removeSession(nick);
    bus.appendLog({ actor: nick, action: 'leave' });
    return { code: 0, stdout: `left (${nick})` };
  },
  async send(p) {
    const from = bus.resolveNickBySession(p.session_id);
    if (!from) return { code: 2, stderr: 'not joined — run /cclink:join <nick>' };
    bus.heartbeat(from);
    if (!bus.getSession(p.to)) return { code: 2, stderr: `no session named '${p.to}'. Run /cclink:who` };
    if (!bus.isNickLive(p.to)) { /* warn-but-allow: queued for return */ }
    const id = bus.sendEnvelope({ from, to: p.to, kind: 'message', subject: p.subject ?? '', body: p.body ?? '' });
    bus.appendLog({ actor: from, action: 'send', target: p.to, msgid: id });
    return { code: 0, stdout: `sent ${id} → ${p.to}` };
  },
  async handoff(p) {
    const from = bus.resolveNickBySession(p.session_id);
    if (!from) return { code: 2, stderr: 'not joined — run /cclink:join <nick>' };
    bus.heartbeat(from);
    if (!bus.getSession(p.to)) return { code: 2, stderr: `no session named '${p.to}'. Run /cclink:who` };
    const files = p.files ?? [];
    for (const f of files) { if (!bus.fileExists(f)) return { code: 2, stderr: `file does not exist on sender: ${f}` }; }
    const id = bus.sendEnvelope({ from, to: p.to, kind: 'handoff', subject: p.subject ?? '',
      body: p.body ?? '', files, task: { goal: p.goal ?? '', constraints: p.constraints ?? '' } });
    bus.appendLog({ actor: from, action: 'handoff', target: p.to, msgid: id });
    return { code: 0, stdout: `handoff ${id} → ${p.to}` };
  },
  async reply(p) {
    const from = bus.resolveNickBySession(p.session_id);
    if (!from) return { code: 2, stderr: 'not joined — run /cclink:join <nick>' };
    bus.heartbeat(from);
    const orig = bus.readEnvelope(from, p.msgid);
    if (!orig) return { code: 2, stderr: `no message '${p.msgid}' in your inbox` };
    if (!bus.getSession(orig.from)) return { code: 2, stderr: `original sender '${orig.from}' is gone` };
    const id = bus.sendEnvelope({ from, to: orig.from, kind: 'reply', reply_to: p.msgid, subject: p.subject ?? '', body: p.body ?? '' });
    bus.appendLog({ actor: from, action: 'reply', target: orig.from, msgid: id });
    return { code: 0, stdout: `replied ${id} → ${orig.from}` };
  },
  async status(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined — run /cclink:join <nick>' };
    bus.heartbeat(nick);
    bus.writeStatus(nick, p.text ?? '');
    bus.appendLog({ actor: nick, action: 'status' });
    return { code: 0, stdout: 'status updated' };
  },
  async inbox(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    bus.heartbeat(nick);
    const pending = bus.listPending(nick);
    const lines = [`${pending.length} pending`];
    for (const f of pending) { const id = f.split('-')[0]; lines.push(`  ${id}`); }
    return { code: 0, stdout: lines.join('\n') };
  },
  async read(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    bus.heartbeat(nick);
    const env = bus.readEnvelope(nick, p.msgid, { markRead: true });
    if (!env) return { code: 2, stderr: `no message '${p.msgid}'` };
    bus.appendLog({ actor: nick, action: 'drain', msgid: env.id });
    return { code: 0, stdout: bus.formatMail([env]) };
  },
  async replay(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    bus.heartbeat(nick);
    try { const env = bus.replay(nick, p.msgid); return { code: 0, stdout: `replayed ${env.id}` }; }
    catch (e) { return { code: 2, stderr: e.message }; }
  },
  async tail(p) {
    const n = p.n ?? 20;
    const lines = bus.tailLog(n);
    return { code: 0, stdout: lines.join('\n') };
  },
  async who(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (nick) bus.heartbeat(nick);
    const rows = bus.whoList();
    if (!rows.length) return { code: 0, stdout: 'no live sessions' };
    return { code: 0, stdout: rows.map(r => `${r.nick}  ${r.cwd}  (${r.age_s}s)  ${r.pending}📬  ${r.status ?? ''}`).join('\n') };
  },
  async gc(p) {
    bus.gc();
    bus.appendLog({ actor: bus.resolveNickBySession(p.session_id) ?? 'system', action: 'gc' });
    return { code: 0, stdout: 'gc complete' };
  },
  async ['stop-hook'](p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    if (!['off', 'notify', 'autodeliver'].includes(p.mode)) {
      return { code: 2, stderr: `mode must be off|notify|autodeliver` };
    }
    const s = bus.getSession(nick);
    s.stop_hook_mode = p.mode;
    if (Array.isArray(p.from)) s.autodeliver.from = p.from.filter(n => n !== nick); // no self-drive
    bus.writeSession(s);
    return { code: 0, stdout: `stop-hook mode = ${p.mode}` };
  },
  async ['enable-remote'](p) {
    return { code: 2, stderr: `transport '${p.transport}' arrives in v1.5. Stay tuned.` };
  },
  async ['enable-statusline'](p) {
    const seg = `node "\${CLAUDE_PLUGIN_ROOT}/scripts/statusline-link.mjs"`;
    const r = bus.installStatusline(seg);
    return r.warned
      ? { code: 0, stdout: `statusline enabled. ⚠️ your original statusline uses a \${CLAUDE_*} variable that won't re-expand; its segment may render wrong.` }
      : { code: 0, stdout: 'statusline enabled' };
  },
  async ['disable-statusline'](p) {
    bus.uninstallStatusline();
    return { code: 0, stdout: 'statusline restored' };
  },
};

export async function run(verb, payload) {
  const h = handlers[verb];
  if (!h) return { code: 2, stderr: `unknown verb '${verb}'` };
  // Every verb must tolerate a bus root that has never been created — a fresh
  // install's first command is usually `who`, not `join`.
  try { bus.ensureDirs(); } catch {}
  try { return await h(payload || {}); }
  catch (e) { return { code: 2, stderr: e.message }; }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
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
