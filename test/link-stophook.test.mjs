import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('stop-hook sets mode and allowlist', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  const r = await run('stop-hook', { session_id: 'sb', mode: 'autodeliver', from: ['ctrl'] });
  assert.equal(r.code, 0);
  const lib = await import('../scripts/bus-lib.mjs');
  const s = lib.getSession('beta');
  assert.equal(s.stop_hook_mode, 'autodeliver');
  assert.deepEqual(s.autodeliver.from, ['ctrl']);
});

test('stop-hook rejects an invalid mode', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  const r = await run('stop-hook', { session_id: 'sb', mode: 'bogus' });
  assert.equal(r.code, 2);
});

test('enable-remote is a v1 stub', async () => {
  const { run } = await import('../scripts/link.mjs');
  const r = await run('enable-remote', { transport: 'relay' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /v1.5/);
});
