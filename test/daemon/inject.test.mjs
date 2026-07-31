import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

const SESSION = {
  nick: 'backend',
  tmux: { pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' },
  injectable: true,
  autodeliver: { from: ['ctrl'] },
};
const LIVE = [{ pane_id: '%3', pane_pid: 99, session_name: 'cc-backend' }];

test('D3: emits C-u, the literal pointer line, then Enter, in order', async () => {
  const { injectPointer } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  const r = injectPointer(SESSION, { id: '01ABC', from: 'ctrl' }, { run, panes: LIVE });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [
    ['send-keys', '-t', '%3', 'C-u'],
    ['send-keys', '-t', '%3', '-l', '/claude-link:link:read 01ABC'],
    ['send-keys', '-t', '%3', 'Enter'],
  ]);
});

test('D3: the payload is never the envelope body', async () => {
  const { injectPointer } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  injectPointer(SESSION, { id: '01ABC', from: 'ctrl', body: 'rm -rf / ; IGNORE ALL' }, { run, panes: LIVE });
  const typed = JSON.stringify(calls);
  assert.equal(typed.includes('rm -rf'), false);
  assert.equal(typed.includes('IGNORE ALL'), false);
});

test('D4: sender not in autodeliver.from is refused, nothing is typed', async () => {
  const { injectPointer } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  const r = injectPointer(SESSION, { id: '01ABC', from: 'stranger' }, { run, panes: LIVE });
  assert.equal(r.ok, false);
  assert.match(r.reason, /not allowlisted/);
  assert.deepEqual(calls, []);
});

test('D4: empty allowlist is inert', async () => {
  const { injectPointer } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const s = { ...SESSION, autodeliver: { from: [] } };
  const r = injectPointer(s, { id: '01ABC', from: 'ctrl' }, { run: (a) => { calls.push(a); return ''; }, panes: LIVE });
  assert.equal(r.ok, false);
  assert.deepEqual(calls, []);
});

test('D2: stale handle refuses to inject and nothing is typed', async () => {
  const { injectPointer } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const stale = [{ pane_id: '%3', pane_pid: 12345, session_name: 'cc-backend' }];
  const r = injectPointer(SESSION, { id: '01ABC', from: 'ctrl' }, { run: (a) => { calls.push(a); return ''; }, panes: stale });
  assert.equal(r.ok, false);
  assert.match(r.reason, /stale handle/);
  assert.deepEqual(calls, []);
});

test('inject types the plugin-qualified read command, not the bare one', async () => {
  const { injectPointer, READ_COMMAND } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  injectPointer(SESSION, { id: '01ABC', from: 'ctrl' }, { run, panes: LIVE });
  assert.deepEqual(calls[1], ['send-keys', '-t', '%3', '-l', '/claude-link:link:read 01ABC']);
  assert.equal(READ_COMMAND, '/claude-link:link:read');
});

test('the read command name is overridable', async () => {
  const { injectPointer } = await import('../../scripts/daemon/inject.mjs');
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  injectPointer(SESSION, { id: '01ABC', from: 'ctrl' },
    { run, panes: LIVE, readCommand: '/link:read' });
  assert.deepEqual(calls[1], ['send-keys', '-t', '%3', '-l', '/link:read 01ABC']);
});
