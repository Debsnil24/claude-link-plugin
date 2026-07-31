import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listPanes, sendKeys, tmuxAvailable, newSession } from '../../scripts/daemon/tmux.mjs';

test('listPanes parses the -F format into typed rows', () => {
  const run = () => '%0 10894 cc-backend\n%3 22110 cc-docs\n';
  assert.deepEqual(listPanes(run), [
    { pane_id: '%0', pane_pid: 10894, session_name: 'cc-backend' },
    { pane_id: '%3', pane_pid: 22110, session_name: 'cc-docs' },
  ]);
});

test('listPanes returns [] when tmux has no server running', () => {
  const run = () => { throw new Error('no server running on /tmp/tmux-501/default'); };
  assert.deepEqual(listPanes(run), []);
});

test('sendKeys passes -l only when literal is set', () => {
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  sendKeys('%0', 'C-u', {}, run);
  sendKeys('%0', '/cclink:read 01ABC', { literal: true }, run);
  assert.deepEqual(calls[0], ['send-keys', '-t', '%0', 'C-u']);
  assert.deepEqual(calls[1], ['send-keys', '-t', '%0', '-l', '/cclink:read 01ABC']);
});

test('tmuxAvailable is false when the binary is missing', () => {
  const run = () => { throw Object.assign(new Error('spawn tmux ENOENT'), { code: 'ENOENT' }); };
  assert.equal(tmuxAvailable(run), false);
});

test('newSession builds a detached session with cwd and command', () => {
  const calls = [];
  const run = (args) => { calls.push(args); return ''; };
  newSession('cc-backend', '/abs/path', 'claude --permission-mode auto', run);
  assert.deepEqual(calls[0], [
    'new-session', '-d', '-s', 'cc-backend', '-c', '/abs/path',
    'claude --permission-mode auto',
  ]);
});
