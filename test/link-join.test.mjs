import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('join registers a session; duplicate live join is rejected', async () => {
  const { run } = await import('../scripts/link.mjs');
  const r1 = await run('join', { nick: 'alpha', session_id: 'sid-1', cwd: '/a' });
  assert.equal(r1.code, 0);
  const r2 = await run('join', { nick: 'alpha', session_id: 'sid-2', cwd: '/b' });
  assert.equal(r2.code, 2);
  assert.match(r2.stderr, /taken/);
});

test('leave deregisters the session', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sid-1', cwd: '/a' });
  const r = await run('leave', { session_id: 'sid-1' });
  assert.equal(r.code, 0);
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.getSession('alpha'), null);
});
