import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

function writeConfig(obj) {
  mkdirSync(join(dir, 'link'), { recursive: true });
  writeFileSync(join(dir, 'link', 'daemon.json'), JSON.stringify(obj));
}

test('readDaemonConfig applies defaults', async () => {
  writeConfig({ v: 1, workers: [{ nick: 'backend', cwd: '/abs' }] });
  const { readDaemonConfig } = await import('../../scripts/daemon/fleet.mjs');
  const cfg = readDaemonConfig();
  assert.equal(cfg.permission_mode, 'auto');
  assert.equal(cfg.notify, true);
  assert.equal(cfg.max_concurrent_injections, 2);
});

test('D7b: argv carries --permission-mode auto by default', async () => {
  const { buildWorkerArgv } = await import('../../scripts/daemon/fleet.mjs');
  const argv = buildWorkerArgv({ nick: 'backend', cwd: '/abs' }, { permission_mode: 'auto' });
  assert.deepEqual(argv, ['claude', '--permission-mode', 'auto', '--strict-mcp-config']);
});

test('D7b: per-worker permission_mode overrides the top-level default', async () => {
  const { buildWorkerArgv } = await import('../../scripts/daemon/fleet.mjs');
  const argv = buildWorkerArgv({ nick: 'b', cwd: '/abs', permission_mode: 'manual' }, { permission_mode: 'auto' });
  assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'manual');
});

test('D7b: per-worker allowedTools is appended when present', async () => {
  const { buildWorkerArgv } = await import('../../scripts/daemon/fleet.mjs');
  const argv = buildWorkerArgv({ nick: 'b', cwd: '/abs', allowedTools: ['Read', 'Grep'] }, { permission_mode: 'auto' });
  assert.equal(argv.includes('--allowedTools'), true);
  assert.equal(argv[argv.indexOf('--allowedTools') + 1], 'Read Grep');
});

test('D7c: bypassPermissions is refused', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  assert.throws(
    () => startFleet({ permission_mode: 'bypassPermissions', workers: [{ nick: 'b', cwd: '/abs' }] },
      { run: () => '', tmuxOk: true }),
    /bypassPermissions is not supported/);
});

test('D7c: an unknown permission mode is refused', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  assert.throws(
    () => startFleet({ permission_mode: 'yolo', workers: [{ nick: 'b', cwd: '/abs' }] },
      { run: () => '', tmuxOk: true }),
    /invalid permission_mode/);
});

test('D7: missing tmux binary refuses to start with a clear error', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  assert.throws(
    () => startFleet({ permission_mode: 'auto', workers: [{ nick: 'b', cwd: '/abs' }] },
      { run: () => '', tmuxOk: false }),
    /tmux not found/);
});

test('D7: startFleet creates one detached session per worker', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  const calls = [];
  const r = startFleet(
    { permission_mode: 'auto', workers: [{ nick: 'backend', cwd: '/abs' }, { nick: 'docs', cwd: '/abs2' }] },
    { run: (a) => { calls.push(a); return ''; }, tmuxOk: true });
  assert.deepEqual(r.started, ['backend', 'docs']);
  assert.deepEqual(calls[0], ['new-session', '-d', '-s', 'cc-backend', '-c', '/abs',
    'claude --permission-mode auto --strict-mcp-config']);
});

test('argv is shell-quoted when joined — multi-word allowedTools survives', async () => {
  const { buildWorkerCommand } = await import('../../scripts/daemon/fleet.mjs');
  const cmd = buildWorkerCommand({ nick: 'b', cwd: '/abs', allowedTools: ['Read', 'Bash(npm test:*)'] },
    { permission_mode: 'auto' });
  // The whole tool list must reach claude as ONE argument.
  assert.match(cmd, /--allowedTools 'Read Bash\(npm test:\*\)'/);
  assert.equal(cmd.includes("'claude'"), false); // plain words stay unquoted
});

test('startFleet passes the quoted command to tmux', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  const calls = [];
  startFleet({ permission_mode: 'auto', workers: [{ nick: 'b', cwd: '/abs', allowedTools: ['Read', 'Grep'] }] },
    { run: (a) => { calls.push(a); return ''; }, tmuxOk: true });
  assert.match(calls[0][6], /--allowedTools 'Read Grep'/);
});
