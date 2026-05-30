import { pathToFileURL } from 'node:url';
import * as bus from './bus-lib.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export async function linkSegment(input) {
  const sid = input?.session_id;
  if (!sid) return '';
  const nick = bus.resolveNickBySession(sid);
  if (!nick) return '';
  const countFile = join(bus.busRoot(), 'inbox', nick, 'count');
  let count = 0;
  if (existsSync(countFile)) { count = Number(readFileSync(countFile, 'utf8').trim()) || 0; }
  else count = bus.countPending(nick);
  return count > 0 ? ` | link: ${nick} 📬 ${count}` : ` | link: ${nick}`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    const cfg = bus.readConfig();
    let original = '';
    if (cfg.original_statusline) {
      try { original = spawnSync(cfg.original_statusline, { input, shell: true, encoding: 'utf8' }).stdout || ''; } catch {}
    }
    let seg = ''; try { seg = await linkSegment(obj); } catch {}
    process.stdout.write(original.replace(/\n$/, '') + seg);
    process.exit(0);
  });
}
