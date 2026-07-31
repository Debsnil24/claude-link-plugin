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
    { run: (a) => { calls.push(a); return ''; }, tmuxOk: true, panes: [] });
  assert.deepEqual(r.started, ['backend', 'docs']);
  assert.deepEqual(calls.find(c => c[0] === 'new-session'), ['new-session', '-d', '-s', 'cc-backend', '-c', '/abs',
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
    { run: (a) => { calls.push(a); return ''; }, tmuxOk: true, panes: [] });
  assert.match(calls.find(c => c[0] === 'new-session')[6], /--allowedTools 'Read Grep'/);
});

// --- bootstrap: fleet workers must self-register or the daemon never gets a handle ---

const READY_PANE = '  ⏵⏵ auto mode on (shift+tab to cycle)\n❯ \n';
const TRUST_PANE = 'Quick safety check: Is this a project you created or one you trust?\n 1. Yes, I trust this folder\n';
const BOOTING_PANE = '\n\n\n';

test('bootstrap types the join command once the pane is ready', async () => {
  const { bootstrapPending, clearBootstrapState } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return READY_PANE;
    if (args[0] === 'send-keys' && args[3] === '-l') typed.push(args[4]);
    return '';
  };
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] },
    { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }] });
  assert.deepEqual(typed, ['/claude-link:link:join backend --injectable']);
});

test('bootstrap does not type into a trust prompt', async () => {
  const { bootstrapPending, clearBootstrapState } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return TRUST_PANE;
    if (args[0] === 'send-keys') typed.push(args);
    return '';
  };
  const blocked = [];
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] },
    { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }],
      onBlocked: (nick, reason) => blocked.push([nick, reason]) });
  assert.deepEqual(typed, []);
  assert.equal(blocked.length, 1);
  assert.match(blocked[0][1], /trust/i);
});

test('bootstrap waits while the pane is still booting', async () => {
  const { bootstrapPending, clearBootstrapState } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return BOOTING_PANE;
    if (args[0] === 'send-keys') typed.push(args);
    return '';
  };
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] },
    { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }] });
  assert.deepEqual(typed, []);
});

test('bootstrap does not retype while the first attempt is still in flight', async () => {
  const { bootstrapPending, clearBootstrapState } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return READY_PANE;
    if (args[0] === 'send-keys' && args[3] === '-l') typed.push(args[4]);
    return '';
  };
  const deps = { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }] };
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] }, { ...deps, now: 0 });
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] }, { ...deps, now: 5_000 });
  assert.deepEqual(typed, ['/claude-link:link:join backend --injectable']);
});

test('bootstrap skips a nick that is already injectable', async () => {
  const bus = await import('../../scripts/bus-lib.mjs');
  bus.ensureDirs();
  bus.writeSession({ v: 1, nick: 'backend', cwd: '/abs', last_seen: new Date().toISOString(),
    injectable: true, tmux: { pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' } });
  const { bootstrapPending, clearBootstrapState } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return READY_PANE;
    if (args[0] === 'send-keys') typed.push(args);
    return '';
  };
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] },
    { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }] });
  assert.deepEqual(typed, []);
});

test('bootstrap types the plugin-qualified command name, not the bare one', async () => {
  const { bootstrapPending, clearBootstrapState, JOIN_COMMAND } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return '  ⏵⏵ auto mode on\n❯ \n';
    if (args[0] === 'send-keys' && args[3] === '-l') typed.push(args[4]);
    return '';
  };
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }] },
    { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }] });
  // Commands live at commands/link/join.md inside plugin "claude-link", so the
  // resolvable name is namespaced. A bare "/link join" is an unknown command.
  assert.deepEqual(typed, ['/claude-link:link:join backend --injectable']);
  assert.equal(JOIN_COMMAND, '/claude-link:link:join');
});

test('the join command name is overridable from daemon.json', async () => {
  const { bootstrapPending, clearBootstrapState } = await import('../../scripts/daemon/fleet.mjs');
  clearBootstrapState();
  const typed = [];
  const run = (args) => {
    if (args[0] === 'capture-pane') return '  ⏵⏵ auto mode on\n❯ \n';
    if (args[0] === 'send-keys' && args[3] === '-l') typed.push(args[4]);
    return '';
  };
  bootstrapPending({ workers: [{ nick: 'backend', cwd: '/abs' }], join_command: '/link:join' },
    { run, panes: [{ pane_id: '%1', pane_pid: 1, session_name: 'cc-backend' }] });
  assert.deepEqual(typed, ['/link:join backend --injectable']);
});

test('startFleet adopts an existing worker session instead of crashing', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  const calls = [];
  const r = startFleet(
    { permission_mode: 'auto', workers: [{ nick: 'backend', cwd: '/abs' }, { nick: 'docs', cwd: '/abs2' }] },
    { run: (a) => { calls.push(a); return ''; }, tmuxOk: true,
      panes: [{ pane_id: '%0', pane_pid: 1, session_name: 'cc-backend' }] });
  // backend already exists -> adopted, not recreated. docs is new -> launched.
  assert.deepEqual(r.adopted, ['backend']);
  assert.deepEqual(r.started, ['docs']);
  assert.equal(calls.filter(c => c[0] === 'new-session').length, 1);
});

test('a duplicate-session error from tmux is not fatal', async () => {
  const { startFleet } = await import('../../scripts/daemon/fleet.mjs');
  const run = (args) => {
    if (args[0] === 'new-session') throw new Error('duplicate session: cc-backend');
    return '';
  };
  const r = startFleet({ permission_mode: 'auto', workers: [{ nick: 'backend', cwd: '/abs' }] },
    { run, tmuxOk: true, panes: [] });
  assert.deepEqual(r.adopted, ['backend']);
});
