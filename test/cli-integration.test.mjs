import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const linkScript = fileURLToPath(new URL('../scripts/link.mjs', import.meta.url));
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function cli(verb, payload) {
  return spawnSync(process.execPath, [linkScript, verb], {
    input: JSON.stringify(payload),
    env: { ...process.env, LINK_BUS_ROOT: join(dir, 'link') },
    encoding: 'utf8',
  });
}

test('CLI entry point actually runs (join via real stdin invocation)', () => {
  const r = cli('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  assert.equal(r.status, 0, `expected exit 0, got ${r.status}; stderr=${r.stderr}`);
  assert.match(r.stdout, /joined as alpha/);
});

test('CLI who sees the joined session', () => {
  cli('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  const r = cli('who', { session_id: 'sa' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /alpha/);
});
