import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

async function joinBoth() {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  return run;
}

test('send to a known nick lands one envelope', async () => {
  const run = await joinBoth();
  const r = await run('send', { session_id: 'sa', to: 'beta', body: 'ping' });
  assert.equal(r.code, 0);
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.countPending('beta'), 1);
});

test('send to an unknown nick is rejected', async () => {
  const run = await joinBoth();
  const r = await run('send', { session_id: 'sa', to: 'ghost', body: 'x' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no session named/);
});

test('handoff validates that files exist on the sender fs', async () => {
  const run = await joinBoth();
  const good = join(dir, 'file.txt'); writeFileSync(good, 'data');
  const ok = await run('handoff', { session_id: 'sa', to: 'beta', goal: 'review', files: [good], constraints: 'none' });
  assert.equal(ok.code, 0);
  const bad = await run('handoff', { session_id: 'sa', to: 'beta', goal: 'g', files: ['/nope/missing'] });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /does not exist/);
});

test('reply resolves the original sender and routes back', async () => {
  const run = await joinBoth();
  await run('send', { session_id: 'sa', to: 'beta', body: 'q' });
  const lib = await import('../scripts/bus-lib.mjs');
  const id = lib.listPending('beta')[0].split('-')[0];
  lib.drain('beta', 10);
  const r = await run('reply', { session_id: 'sb', msgid: id, body: 'a' });
  assert.equal(r.code, 0);
  assert.equal(lib.countPending('alpha'), 1);
});
