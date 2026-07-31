import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('unknown verb returns code 2', async () => {
  const { runDaemon } = await import('../../scripts/link-daemon.mjs');
  const r = await runDaemon('frobnicate');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown verb/);
});

test('status reports queue depth per configured worker', async () => {
  mkdirSync(join(dir, 'link'), { recursive: true });
  writeFileSync(join(dir, 'link', 'daemon.json'),
    JSON.stringify({ v: 1, workers: [{ nick: 'backend', cwd: '/abs' }] }));
  mkdirSync(join(dir, 'link', 'inbox', 'backend'), { recursive: true });
  writeFileSync(join(dir, 'link', 'inbox', 'backend', '01AAA-ctrl.json'),
    JSON.stringify({ v: 1, id: '01AAA', from: 'ctrl', to: 'backend', kind: 'message' }));
  const { runDaemon } = await import('../../scripts/link-daemon.mjs');
  const r = await runDaemon('status', { run: () => '' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /backend/);
  assert.match(r.stdout, /1 pending/);
});

test('start refuses when tmux is unavailable', async () => {
  mkdirSync(join(dir, 'link'), { recursive: true });
  writeFileSync(join(dir, 'link', 'daemon.json'),
    JSON.stringify({ v: 1, workers: [{ nick: 'backend', cwd: '/abs' }] }));
  const { runDaemon } = await import('../../scripts/link-daemon.mjs');
  const r = await runDaemon('start', { tmuxOk: false, run: () => '' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /tmux not found/);
});

test('start refuses when no workers are configured', async () => {
  const { runDaemon } = await import('../../scripts/link-daemon.mjs');
  const r = await runDaemon('start', { tmuxOk: true, run: () => '' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no workers/);
});

test('start stays resident: returns a stop handle and a periodic tick', async () => {
  mkdirSync(join(dir, 'link'), { recursive: true });
  writeFileSync(join(dir, 'link', 'daemon.json'),
    JSON.stringify({ v: 1, workers: [{ nick: 'backend', cwd: '/abs' }] }));
  const { runDaemon } = await import('../../scripts/link-daemon.mjs');
  const r = await runDaemon('start', { tmuxOk: true, run: () => '', detached: true });
  assert.equal(r.code, 0);
  // A daemon with no injectable sessions yet must STILL be resident — fleet workers
  // have not run /cclink:join --injectable at this point.
  assert.equal(typeof r.stop, 'function');
  assert.equal(r.resident, true);
  r.stop();
});
