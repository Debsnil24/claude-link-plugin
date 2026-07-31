import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir, inbox;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'link-'));
  process.env.LINK_BUS_ROOT = join(dir, 'link');
  inbox = join(dir, 'link', 'inbox', 'backend');
  mkdirSync(inbox, { recursive: true });
  // deliverPending keeps a module-scope in-flight map; reset it between tests.
  const { clearInFlight } = await import('../../scripts/daemon/watch.mjs');
  clearInFlight();
});
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

function put(name, obj) { writeFileSync(join(inbox, name), typeof obj === 'string' ? obj : JSON.stringify(obj)); }

const SESSION = {
  nick: 'backend', injectable: true,
  tmux: { pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' },
  autodeliver: { from: ['ctrl'] },
};
const LIVE = [{ pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' }];

test('D5: two envelopes arriving together deliver in ULID order', async () => {
  put('01BBB-ctrl.json', { v: 1, id: '01BBB', from: 'ctrl', to: 'backend', kind: 'message' });
  put('01AAA-ctrl.json', { v: 1, id: '01AAA', from: 'ctrl', to: 'backend', kind: 'message' });
  const { deliverPending } = await import('../../scripts/daemon/watch.mjs');
  const typed = [];
  const run = (args) => { if (args[3] === '-l') typed.push(args[4]); return ''; };
  const results = deliverPending(SESSION, { run, panes: LIVE });
  assert.deepEqual(results.map(r => r.msgid), ['01AAA', '01BBB']);
  assert.deepEqual(typed, ['/claude-link:link:read 01AAA', '/claude-link:link:read 01BBB']);
});

test('D6: a malformed envelope is skipped and the good one still delivers', async () => {
  put('01AAA-ctrl.json', '{ this is not json');
  put('01BBB-ctrl.json', { v: 1, id: '01BBB', from: 'ctrl', to: 'backend', kind: 'message' });
  const { deliverPending } = await import('../../scripts/daemon/watch.mjs');
  const typed = [];
  const run = (args) => { if (args[3] === '-l') typed.push(args[4]); return ''; };
  const results = deliverPending(SESSION, { run, panes: LIVE });
  assert.deepEqual(typed, ['/claude-link:link:read 01BBB']);
  assert.deepEqual(results.map(r => r.msgid), ['01BBB']);
});

test('D6: pendingEnvelopes never throws on a malformed file', async () => {
  put('01AAA-ctrl.json', 'not json at all');
  const { pendingEnvelopes } = await import('../../scripts/daemon/watch.mjs');
  assert.deepEqual(pendingEnvelopes('backend'), []);
});

test('D5: delivery stops at the first failure so order is preserved', async () => {
  put('01AAA-stranger.json', { v: 1, id: '01AAA', from: 'stranger', to: 'backend', kind: 'message' });
  put('01BBB-ctrl.json', { v: 1, id: '01BBB', from: 'ctrl', to: 'backend', kind: 'message' });
  const { deliverPending } = await import('../../scripts/daemon/watch.mjs');
  const typed = [];
  const run = (args) => { if (args[3] === '-l') typed.push(args[4]); return ''; };
  const results = deliverPending(SESSION, { run, panes: LIVE });
  assert.equal(results[0].ok, false);
  assert.deepEqual(typed, []);
});

test('in-flight guard: the same envelope is not injected twice across ticks', async () => {
  put('01AAA-ctrl.json', { v: 1, id: '01AAA', from: 'ctrl', to: 'backend', kind: 'message' });
  const { deliverPending, clearInFlight } = await import('../../scripts/daemon/watch.mjs');
  clearInFlight();
  const typed = [];
  const run = (args) => { if (args[3] === '-l') typed.push(args[4]); return ''; };
  deliverPending(SESSION, { run, panes: LIVE });   // tick 1
  deliverPending(SESSION, { run, panes: LIVE });   // tick 2, envelope still on disk
  assert.deepEqual(typed, ['/claude-link:link:read 01AAA']);
});

test('in-flight entries expire so a genuinely undelivered envelope retries', async () => {
  put('01AAA-ctrl.json', { v: 1, id: '01AAA', from: 'ctrl', to: 'backend', kind: 'message' });
  const { deliverPending, clearInFlight } = await import('../../scripts/daemon/watch.mjs');
  clearInFlight();
  const typed = [];
  const run = (args) => { if (args[3] === '-l') typed.push(args[4]); return ''; };
  deliverPending(SESSION, { run, panes: LIVE, now: 0 });
  deliverPending(SESSION, { run, panes: LIVE, now: 120_000 });  // past the TTL
  assert.deepEqual(typed, ['/claude-link:link:read 01AAA', '/claude-link:link:read 01AAA']);
});
