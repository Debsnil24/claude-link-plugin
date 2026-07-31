import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

const READY = '  ⏵⏵ auto mode on\n❯ \n';
const TRUST = 'Is this a project you created or one you trust?';

test('adoptSession waits for readiness, then types join and stop-hook in order', async () => {
  const bus = await import('../../scripts/bus-lib.mjs');
  bus.ensureDirs();
  const { adoptSession } = await import('../../scripts/daemon/adopt.mjs');
  const typed = [];
  let captures = 0;
  const run = (args) => {
    if (args[0] === 'capture-pane') { captures++; return captures < 3 ? '\n\n' : READY; }
    if (args[0] === 'send-keys' && args[3] === '-l') typed.push(args[4]);
    return '';
  };
  // registered() flips true after the join is typed, simulating the session joining
  const r = await adoptSession('docs', { from: ['ctrl'] }, {
    run, sleep: async () => {},
    panes: [{ pane_id: '%5', pane_pid: 7, session_name: 'cc-docs' }],
    registered: () => typed.length >= 1,
  });
  assert.equal(r.ok, true);
  assert.deepEqual(typed, [
    '/claude-link:link:join docs --injectable',
    '/claude-link:link:stop-hook off --from ctrl',
  ]);
});

test('adoptSession refuses to type into a trust prompt', async () => {
  const { adoptSession } = await import('../../scripts/daemon/adopt.mjs');
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return TRUST;
    if (args[0] === 'send-keys') typed.push(args);
    return '';
  };
  const r = await adoptSession('docs', {}, {
    run, sleep: async () => {},
    panes: [{ pane_id: '%5', pane_pid: 7, session_name: 'cc-docs' }],
  });
  assert.equal(r.ok, false);
  assert.match(r.reason, /trust/i);
  assert.deepEqual(typed, []);
});

test('adoptSession fails cleanly when the tmux session does not exist', async () => {
  const { adoptSession } = await import('../../scripts/daemon/adopt.mjs');
  const r = await adoptSession('ghost', {}, { run: () => '', sleep: async () => {}, panes: [] });
  assert.equal(r.ok, false);
  assert.match(r.reason, /no tmux session/i);
});

test('adoptSession skips the stop-hook line when no allowlist is given', async () => {
  const { adoptSession } = await import('../../scripts/daemon/adopt.mjs');
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return READY;
    if (args[0] === 'send-keys' && args[3] === '-l') typed.push(args[4]);
    return '';
  };
  const r = await adoptSession('docs', {}, {
    run, sleep: async () => {},
    panes: [{ pane_id: '%5', pane_pid: 7, session_name: 'cc-docs' }],
    registered: () => true,
  });
  assert.equal(r.ok, true);
  assert.deepEqual(typed, ['/claude-link:link:join docs --injectable']);
});
