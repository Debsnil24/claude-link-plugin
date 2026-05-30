import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('inbox lists pending count and who lists sessions', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  await run('send', { session_id: 'sa', to: 'beta', body: 'hi' });
  const inbox = await run('inbox', { session_id: 'sb' });
  assert.equal(inbox.code, 0);
  assert.match(inbox.stdout, /1 pending/);
  const who = await run('who', { session_id: 'sa' });
  assert.match(who.stdout, /alpha/);
  assert.match(who.stdout, /beta/);
});

test('read prints an envelope and moves pending to processed', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  await run('send', { session_id: 'sa', to: 'beta', body: 'secret' });
  const lib = await import('../scripts/bus-lib.mjs');
  const id = lib.listPending('beta')[0].split('-')[0];
  const r = await run('read', { session_id: 'sb', msgid: id });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /secret/);
  assert.equal(lib.countPending('beta'), 0);
});
