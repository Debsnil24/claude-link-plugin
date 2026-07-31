import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

async function seed(sessions) {
  const bus = await import('../../scripts/bus-lib.mjs');
  bus.ensureDirs();
  for (const s of sessions) bus.writeSession({ v: 1, last_seen: new Date().toISOString(), ...s });
}

test('D1: only complete injectable sessions are returned', async () => {
  await seed([
    { nick: 'plain', cwd: '/a' },
    { nick: 'noflag', cwd: '/b', tmux: { pane_id: '%1', pane_pid: 1, session_name: 'x' } },
    { nick: 'partial', cwd: '/c', injectable: true, tmux: { pane_id: '%2' } },
    { nick: 'good', cwd: '/d', injectable: true, tmux: { pane_id: '%3', pane_pid: 99, session_name: 'cc-good' } },
  ]);
  const { injectableSessions } = await import('../../scripts/daemon/registry.mjs');
  assert.deepEqual(injectableSessions().map(s => s.nick), ['good']);
});

test('D2: handle matching rejects a recycled pane id (pid mismatch)', async () => {
  const { handleMatches } = await import('../../scripts/daemon/registry.mjs');
  const session = { nick: 'good', tmux: { pane_id: '%3', pane_pid: 99, session_name: 'cc-good' } };
  const live = [{ pane_id: '%3', pane_pid: 12345, session_name: 'cc-good' }];
  assert.equal(handleMatches(session, live), false);
  assert.equal(handleMatches(session, [{ pane_id: '%3', pane_pid: 99, session_name: 'cc-good' }]), true);
  assert.equal(handleMatches(session, [{ pane_id: '%3', pane_pid: 99, session_name: 'other' }]), false);
  assert.equal(handleMatches(session, []), false);
});

test('D10: displaced worker notifies BEFORE the handle is pruned', async () => {
  await seed([
    { nick: 'backend', cwd: '/d', injectable: true,
      tmux: { pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' } },
  ]);
  const bus = await import('../../scripts/bus-lib.mjs');
  const { pruneStale } = await import('../../scripts/daemon/registry.mjs');
  const order = [];
  const spawn = () => order.push('notified');
  const pruned = pruneStale([{ pane_id: '%3', pane_pid: 55555, session_name: 'cc-backend' }], { spawn });
  order.push('pruned');
  assert.deepEqual(pruned.map(p => p.nick), ['backend']);
  assert.deepEqual(order, ['notified', 'pruned']);
  const s = bus.getSession('backend');
  assert.equal(s.injectable, undefined);
  assert.equal(s.tmux, undefined);
});

test('D10: a matching handle is left untouched', async () => {
  await seed([
    { nick: 'backend', cwd: '/d', injectable: true,
      tmux: { pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' } },
  ]);
  const bus = await import('../../scripts/bus-lib.mjs');
  const { pruneStale } = await import('../../scripts/daemon/registry.mjs');
  const pruned = pruneStale([{ pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' }], { spawn: () => {} });
  assert.deepEqual(pruned, []);
  assert.equal(bus.getSession('backend').injectable, true);
});
