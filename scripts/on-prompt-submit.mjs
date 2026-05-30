import { pathToFileURL } from 'node:url';
import * as bus from './bus-lib.mjs';

export async function onPromptSubmit(input) {
  const sid = input?.session_id;
  if (!sid) return '';
  const nick = bus.resolveNickBySession(sid);
  if (!nick) return '';
  bus.heartbeat(nick, { humanPrompt: true });
  const envs = bus.drain(nick, 10);
  if (!envs.length) return '';
  for (const e of envs) bus.appendLog({ actor: nick, action: 'drain', msgid: e.id });
  return bus.formatMail(envs);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    try { const out = await onPromptSubmit(obj); if (out) process.stdout.write(out); } catch {}
    process.exit(0);
  });
}
