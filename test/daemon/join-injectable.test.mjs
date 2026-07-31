import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('join without --injectable leaves the session non-injectable', async () => {
  const { run } = await import('../../scripts/link.mjs');
  const bus = await import('../../scripts/bus-lib.mjs');
  await run('join', { nick: 'alpha', session_id: 'sid-1', cwd: '/a' });
  const s = bus.getSession('alpha');
  assert.equal(s.injectable, undefined);
  assert.equal(s.tmux, undefined);
});

test('join with injectable records the tmux handle', async () => {
  const { run } = await import('../../scripts/link.mjs');
  const bus = await import('../../scripts/bus-lib.mjs');
  const r = await run('join', {
    nick: 'beta', session_id: 'sid-2', cwd: '/b',
    injectable: true, pane_id: '%3', pane_pid: 10894, tmux_session: 'cc-beta',
  });
  assert.equal(r.code, 0);
  const s = bus.getSession('beta');
  assert.equal(s.injectable, true);
  assert.deepEqual(s.tmux, { pane_id: '%3', pane_pid: 10894, session_name: 'cc-beta' });
});

test('injectable is refused without a complete tmux handle', async () => {
  const { run } = await import('../../scripts/link.mjs');
  const r = await run('join', {
    nick: 'gamma', session_id: 'sid-3', cwd: '/c', injectable: true, pane_id: '%4',
  });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /not inside tmux/i);
});
