# link-daemon v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a long-running Node daemon that keeps a fleet of tmux-hosted Claude Code worker sessions alive and delivers bus mail into them as typed prompts.

**Architecture:** Seven small ESM modules under `scripts/daemon/`, plus a `link-daemon.mjs` CLI. `tmux.mjs` is the *only* module that shells out — every other module takes a `run` function parameter defaulting to the real one, so all tests stub a single seam and never spawn a process. Delivery types a **pointer** (`/cclink:read <msgid>`), never the envelope body.

**Tech Stack:** Node ≥18 stdlib only (`node:fs`, `node:path`, `node:child_process`, `node:test`). tmux 3.x at runtime. No npm packages.

**Spec:** `docs/superpowers/specs/2026-07-30-link-daemon-design.md`

## Global Constraints

- **Zero runtime dependencies.** Node standard library only. `package.json` gains no `dependencies` or `devDependencies`.
- **No bash, jq, or flock.** The only external binary is `tmux`, invoked via `execFileSync` with an argv array — never a shell string.
- **All scripts are ESM `.mjs`.** Each exports a testable function; CLI wrapper runs only when executed directly, guarded by `import.meta.url === pathToFileURL(process.argv[1]).href` (the cross-OS form already used in `link.mjs:145`).
- **Tests set `process.env.LINK_BUS_ROOT`** to a fresh `mkdtempSync` dir and remove it in `afterEach`. Never touch the real `~/.claude/link/`.
- **No test may invoke real tmux or spawn a real session.** Pass a stub `run`.
- **Platform:** daemon is macOS/Linux. v1 plugin stays cross-OS and must not regress.
- **Injection payload is always the pointer form** `/cclink:read <msgid>` — never `formatMail()` output.
- **`bypassPermissions` is rejected**, not merely defaulted off.
- Conventional commits: `feat:`, `test:`, `fix:`, `docs:`. No co-author or AI-generated footers.
- Branch: `feat/link-daemon`.

## File Structure

| File | Responsibility |
|---|---|
| `scripts/daemon/tmux.mjs` | Every tmux shell-out. One exported function per tmux command. The single mockable seam. |
| `scripts/daemon/registry.mjs` | Read injectable sessions from the bus; detect displaced handles. |
| `scripts/daemon/inject.mjs` | Handle validation + the four-step injection protocol + allowlist enforcement. |
| `scripts/daemon/notify.mjs` | osascript/notify-send notification + `status/<nick>.json` blocked marker. |
| `scripts/daemon/fleet.mjs` | Read `daemon.json`, build worker argv, launch and reap fleet workers. |
| `scripts/daemon/watch.mjs` | `fs.watch` wiring, ULID-ordered routing to `inject`. |
| `scripts/link-daemon.mjs` | CLI: `start` / `stop` / `status` / `log`. |
| `scripts/link.mjs` | *Modify* — `join` accepts `injectable` + `tmux` handle. |
| `test/daemon/*.test.mjs` | One suite per module. |

---

### Task 1: tmux seam

**Files:**
- Create: `scripts/daemon/tmux.mjs`
- Test: `test/daemon/tmux.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `defaultRun(args: string[]) => string` — `execFileSync('tmux', args, {encoding:'utf8'})`
  - `tmuxAvailable(run?) => boolean`
  - `listPanes(run?) => Array<{pane_id: string, pane_pid: number, session_name: string}>`
  - `sendKeys(paneId: string, keys: string, opts?: {literal?: boolean}, run?) => void`
  - `capturePane(paneId: string, run?) => string`
  - `newSession(name: string, cwd: string, command: string, run?) => void`
  - `killSession(name: string, run?) => void`

- [ ] **Step 1: Write the failing test**

Create `test/daemon/tmux.test.mjs`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/tmux.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/daemon/tmux.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/daemon/tmux.mjs`:

```js
// scripts/daemon/tmux.mjs — the ONLY module that shells out. Zero deps.
import { execFileSync } from 'node:child_process';

export function defaultRun(args) {
  return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function tmuxAvailable(run = defaultRun) {
  try { run(['-V']); return true; } catch { return false; }
}

const PANE_FORMAT = '#{pane_id} #{pane_pid} #{session_name}';

export function listPanes(run = defaultRun) {
  let out;
  try { out = run(['list-panes', '-a', '-F', PANE_FORMAT]); } catch { return []; }
  return out.split('\n').filter(Boolean).map(line => {
    const [pane_id, pid, session_name] = line.trim().split(/\s+/);
    return { pane_id, pane_pid: Number(pid), session_name };
  }).filter(p => p.pane_id && Number.isFinite(p.pane_pid));
}

export function sendKeys(paneId, keys, opts = {}, run = defaultRun) {
  const args = ['send-keys', '-t', paneId];
  if (opts.literal) args.push('-l');
  args.push(keys);
  run(args);
}

export function capturePane(paneId, run = defaultRun) {
  try { return run(['capture-pane', '-p', '-t', paneId]); } catch { return ''; }
}

export function newSession(name, cwd, command, run = defaultRun) {
  run(['new-session', '-d', '-s', name, '-c', cwd, command]);
}

export function killSession(name, run = defaultRun) {
  try { run(['kill-session', '-t', name]); } catch { /* already gone */ }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/tmux.test.mjs`
Expected: PASS, 5 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/tmux.mjs test/daemon/tmux.test.mjs
git commit -m "feat: tmux seam — single shell-out module with injectable run"
```

---

### Task 2: `/cclink:join --injectable` writes the tmux handle

**Files:**
- Modify: `scripts/link.mjs:7-19` (the `join` handler)
- Modify: `commands/join.md`
- Test: `test/daemon/join-injectable.test.mjs`

**Interfaces:**
- Consumes: `bus.registerSession(nick, sid, cwd)` from `bus-lib.mjs:148`, which returns the new session object.
- Produces: `sessions/<nick>.json` may now carry `injectable: true` and `tmux: { pane_id, pane_pid, session_name }`. Task 3 and Task 5 read exactly these field names.

The hook supplies `pane_id` from its own `$TMUX_PANE` env var (verified present). `join` does not shell out to discover it.

- [ ] **Step 1: Write the failing test**

Create `test/daemon/join-injectable.test.mjs`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/join-injectable.test.mjs`
Expected: FAIL — second test fails, `s.injectable` is `undefined`

- [ ] **Step 3: Write minimal implementation**

In `scripts/link.mjs`, replace the `join` handler body (currently lines 7–19) with:

```js
  async join(p) {
    bus.ensureDirs();
    bus.validateNick(p.nick);
    bus.withLock('_reaper', () => bus.reap());
    if (bus.isNickLive(p.nick)) {
      const s = bus.getSession(p.nick);
      const age = Math.round((Date.now() - new Date(s.last_seen).getTime()) / 1000);
      return { code: 2, stderr: `nick '${p.nick}' is taken by ${s.cwd} (last seen ${age}s ago)` };
    }
    if (p.injectable && !(p.pane_id && p.pane_pid && p.tmux_session)) {
      return { code: 2, stderr: 'not inside tmux — --injectable needs a pane handle ($TMUX_PANE)' };
    }
    const s = bus.registerSession(p.nick, p.session_id, p.cwd);
    if (p.injectable) {
      s.injectable = true;
      s.tmux = { pane_id: p.pane_id, pane_pid: Number(p.pane_pid), session_name: p.tmux_session };
      bus.writeSession(s);
    }
    bus.appendLog({ actor: p.nick, action: 'join' });
    return { code: 0, stdout: `joined as ${p.nick}${p.injectable ? ' (injectable)' : ''}` };
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/join-injectable.test.mjs && node --test`
Expected: PASS — new suite green, all 46 pre-existing tests still green

- [ ] **Step 5: Update the command doc**

In `commands/join.md`, add to the JSON payload the command builds:

```
Also pass, when the session is running inside tmux and the user asked for --injectable:
  "injectable": true,
  "pane_id":     value of $TMUX_PANE,
  "pane_pid":    numeric PID of the pane's process,
  "tmux_session": value of `tmux display-message -p '#{session_name}'`

Omit all four when not inside tmux or when --injectable was not requested.
```

- [ ] **Step 6: Commit**

```bash
git add scripts/link.mjs commands/join.md test/daemon/join-injectable.test.mjs
git commit -m "feat: /cclink:join --injectable records tmux pane handle"
```

---

### Task 3: Registry — list injectable sessions (D1)

**Files:**
- Create: `scripts/daemon/registry.mjs`
- Test: `test/daemon/registry.test.mjs`

**Interfaces:**
- Consumes: `bus.listSessions()` from `bus-lib.mjs:139`.
- Produces:
  - `injectableSessions() => Array<Session>` — only sessions with `injectable === true` and all three `tmux` fields present.
  - `handleMatches(session, panes) => boolean` — all three of `pane_id`, `pane_pid`, `session_name` must match one live row.

- [ ] **Step 1: Write the failing test**

Create `test/daemon/registry.test.mjs`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/registry.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/daemon/registry.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/daemon/registry.mjs`:

```js
// scripts/daemon/registry.mjs — reachability comes from the registry, never from ps.
import * as bus from '../bus-lib.mjs';

function complete(s) {
  return s && s.injectable === true && s.tmux
    && typeof s.tmux.pane_id === 'string'
    && Number.isFinite(s.tmux.pane_pid)
    && typeof s.tmux.session_name === 'string';
}

export function injectableSessions() {
  return bus.listSessions().filter(complete);
}

export function handleMatches(session, panes) {
  if (!complete({ ...session, injectable: true })) return false;
  const { pane_id, pane_pid, session_name } = session.tmux;
  return panes.some(p =>
    p.pane_id === pane_id && p.pane_pid === pane_pid && p.session_name === session_name);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/registry.test.mjs`
Expected: PASS, 2 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/registry.mjs test/daemon/registry.test.mjs
git commit -m "feat: registry — injectable session listing and handle validation"
```

---

### Task 4: Notifier (D8, D9)

**Files:**
- Create: `scripts/daemon/notify.mjs`
- Test: `test/daemon/notify.test.mjs`

**Interfaces:**
- Consumes: `bus.writeStatus(nick, text)` from `bus-lib.mjs:301`.
- Produces:
  - `BLOCK_SIGNATURES: RegExp[]` — patterns indicating a stalled worker.
  - `detectBlocked(paneText: string) => string | null` — returns a reason, or null.
  - `notify(title: string, message: string, spawn?) => boolean` — never throws.
  - `markBlocked(nick: string, reason: string, spawn?) => void`

Built before `inject.mjs` because injection depends on the blocked marker.

- [ ] **Step 1: Write the failing test**

Create `test/daemon/notify.test.mjs`:

```js
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('D8: trust prompt and permission prompt are detected as blocked', async () => {
  const { detectBlocked } = await import('../../scripts/daemon/notify.mjs');
  assert.match(detectBlocked('Is this a project you created or one you trust?'), /trust/i);
  assert.match(detectBlocked('Do you want to proceed?\n 1. Yes\n 2. No'), /permission/i);
  assert.equal(detectBlocked('⏵⏵ auto mode on (shift+tab to cycle)'), null);
});

test('D8: markBlocked writes status and attempts a notification', async () => {
  const bus = await import('../../scripts/bus-lib.mjs');
  bus.ensureDirs();
  const { markBlocked } = await import('../../scripts/daemon/notify.mjs');
  const calls = [];
  markBlocked('backend', 'trust-folder prompt', (cmd, args) => { calls.push([cmd, args]); });
  assert.equal(calls.length, 1);
  const st = bus.readStatus('backend');
  assert.match(st.text, /blocked/);
  assert.match(st.text, /trust-folder/);
});

test('D9: notification failure never throws', async () => {
  const { notify } = await import('../../scripts/daemon/notify.mjs');
  const boom = () => { throw new Error('osascript missing'); };
  assert.equal(notify('claude-link', 'hello', boom), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/notify.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/daemon/notify.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/daemon/notify.mjs`:

```js
// scripts/daemon/notify.mjs — best-effort user notification. Never throws.
import { execFileSync } from 'node:child_process';
import { platform } from 'node:os';
import * as bus from '../bus-lib.mjs';

function defaultSpawn(cmd, args) {
  execFileSync(cmd, args, { stdio: 'ignore' });
}

// Tolerant matchers — TUI copy changes between Claude Code versions (spec §15).
export const BLOCK_SIGNATURES = [
  { re: /is this a project you created or one you trust/i, reason: 'trust-folder prompt' },
  { re: /do you want to (proceed|continue|allow)/i, reason: 'permission prompt' },
  { re: /denied by the claude code auto mode classifier/i, reason: 'auto mode classifier denial' },
];

export function detectBlocked(paneText) {
  for (const { re, reason } of BLOCK_SIGNATURES) if (re.test(paneText)) return reason;
  return null;
}

export function notify(title, message, spawn = defaultSpawn) {
  try {
    if (platform() === 'darwin') {
      spawn('osascript', ['-e', `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`]);
    } else {
      spawn('notify-send', [title, message]);
    }
    return true;
  } catch { return false; }
}

export function markBlocked(nick, reason, spawn = defaultSpawn) {
  try { bus.writeStatus(nick, `blocked: ${reason}`); } catch {}
  notify('claude-link', `${nick} is blocked — ${reason}`, spawn);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/notify.test.mjs`
Expected: PASS, 3 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/notify.mjs test/daemon/notify.test.mjs
git commit -m "feat: notifier — blocked detection, status marker, non-throwing notify"
```

---

### Task 5: Injection protocol (D2, D3, D4)

**Files:**
- Create: `scripts/daemon/inject.mjs`
- Test: `test/daemon/inject.test.mjs`

**Interfaces:**
- Consumes: `handleMatches` (Task 3), `listPanes`/`sendKeys` (Task 1), `markBlocked` (Task 4).
- Produces:
  - `senderAllowed(session, fromNick) => boolean`
  - `injectPointer(session, envelope, deps?) => { ok: boolean, reason?: string }`
    where `envelope` is `{ id, from }` and `deps` is `{ run, panes }`, both optional.

The four steps emitted, in order: `C-u` (non-literal), the pointer line (literal), `Enter` (non-literal).

- [ ] **Step 1: Write the failing test**

Create `test/daemon/inject.test.mjs`:

```js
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
    ['send-keys', '-t', '%3', '-l', '/cclink:read 01ABC'],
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/inject.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/daemon/inject.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/daemon/inject.mjs`:

```js
// scripts/daemon/inject.mjs — the four-step protocol. Types a pointer, never a payload.
import { listPanes, sendKeys, defaultRun } from './tmux.mjs';
import { handleMatches } from './registry.mjs';
import * as bus from '../bus-lib.mjs';

export function senderAllowed(session, fromNick) {
  const from = session?.autodeliver?.from;
  return Array.isArray(from) && from.includes(fromNick);
}

export function injectPointer(session, envelope, deps = {}) {
  const run = deps.run || defaultRun;

  // Gate 1: allowlist. Checked before anything is typed.
  if (!senderAllowed(session, envelope.from)) {
    return { ok: false, reason: `sender '${envelope.from}' not allowlisted for ${session.nick}` };
  }

  // Gate 2: handle validation. Pane ids recycle across tmux server restarts.
  const panes = deps.panes || listPanes(run);
  if (!handleMatches(session, panes)) {
    return { ok: false, reason: `stale handle for ${session.nick} — pane ${session.tmux?.pane_id} no longer matches` };
  }

  const pane = session.tmux.pane_id;
  sendKeys(pane, 'C-u', {}, run);                                     // reset dirty input (Ctrl+Y recovers)
  sendKeys(pane, `/cclink:read ${envelope.id}`, { literal: true }, run); // pointer, not payload
  sendKeys(pane, 'Enter', {}, run);

  try { bus.appendLog({ actor: 'daemon', action: 'inject', target: session.nick, msgid: envelope.id }); } catch {}
  return { ok: true };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/inject.test.mjs`
Expected: PASS, 5 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/inject.mjs test/daemon/inject.test.mjs
git commit -m "feat: injection protocol — allowlist, handle validation, pointer delivery"
```

---

### Task 6: Displaced-worker detection (D10)

**Files:**
- Modify: `scripts/daemon/registry.mjs`
- Test: `test/daemon/registry.test.mjs` (append)

**Interfaces:**
- Consumes: `handleMatches` (Task 3), `notify` + `markBlocked` (Task 4).
- Produces: `pruneStale(panes, deps?) => Array<{nick, reason}>` — for each injectable session whose handle no longer matches, notify **then** remove the `tmux`/`injectable` fields. Notification precedes the prune; the spec forbids silent reaping.

- [ ] **Step 1: Write the failing test**

Append to `test/daemon/registry.test.mjs`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/registry.test.mjs`
Expected: FAIL — `pruneStale is not a function`

- [ ] **Step 3: Write minimal implementation**

Append to `scripts/daemon/registry.mjs`:

```js
import { notify } from './notify.mjs';

export function pruneStale(panes, deps = {}) {
  const pruned = [];
  for (const s of injectableSessions()) {
    if (handleMatches(s, panes)) continue;
    const reason = `pane ${s.tmux.pane_id} no longer matches — worker displaced or tmux restarted`;
    // Notify BEFORE pruning: a mid-task worker must never disappear silently.
    notify('claude-link', `${s.nick}: ${reason}`, deps.spawn);
    delete s.tmux;
    delete s.injectable;
    try { bus.writeSession(s); } catch {}
    try { bus.appendLog({ actor: 'daemon', action: 'reap', target: s.nick }); } catch {}
    pruned.push({ nick: s.nick, reason });
  }
  return pruned;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/registry.test.mjs`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/registry.mjs test/daemon/registry.test.mjs
git commit -m "feat: prune stale handles, notifying before reap"
```

---

### Task 7: Fleet config and launch (D7, D7b, D7c)

**Files:**
- Create: `scripts/daemon/fleet.mjs`
- Test: `test/daemon/fleet.test.mjs`

**Interfaces:**
- Consumes: `tmuxAvailable`, `newSession`, `killSession` (Task 1).
- Produces:
  - `DAEMON_CONFIG_PATH() => string` — `<busRoot>/daemon.json`
  - `readDaemonConfig() => { v, permission_mode, workers, notify, max_concurrent_injections }` with defaults applied
  - `buildWorkerArgv(worker, cfg) => string[]`
  - `workerSessionName(nick) => string` — `cc-<nick>`
  - `startFleet(cfg, deps?) => { started: string[] }` — throws on missing tmux or on `bypassPermissions`
  - `stopFleet(cfg, deps?) => { stopped: string[] }`

Valid `permission_mode` values are exactly those the CLI accepts: `acceptEdits`, `auto`, `manual`, `dontAsk`, `plan`. Default `auto`. `bypassPermissions` is rejected.

- [ ] **Step 1: Write the failing test**

Create `test/daemon/fleet.test.mjs`:

```js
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/fleet.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/daemon/fleet.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/daemon/fleet.mjs`:

```js
// scripts/daemon/fleet.mjs — reads daemon.json, launches and reaps tmux-hosted workers.
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { tmuxAvailable, newSession, killSession, defaultRun } from './tmux.mjs';
import * as bus from '../bus-lib.mjs';

const VALID_MODES = ['acceptEdits', 'auto', 'manual', 'dontAsk', 'plan'];
const DEFAULTS = { v: 1, permission_mode: 'auto', workers: [], notify: true, max_concurrent_injections: 2 };

export function DAEMON_CONFIG_PATH() { return join(bus.busRoot(), 'daemon.json'); }

export function readDaemonConfig() {
  const p = DAEMON_CONFIG_PATH();
  if (!existsSync(p)) return { ...DEFAULTS };
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(p, 'utf8')) }; }
  catch { return { ...DEFAULTS }; }
}

export function workerSessionName(nick) { return `cc-${nick}`; }

export function buildWorkerArgv(worker, cfg) {
  const mode = worker.permission_mode || cfg.permission_mode || 'auto';
  // --strict-mcp-config keeps a worker from booting the user's full MCP set (spec §9).
  const argv = ['claude', '--permission-mode', mode, '--strict-mcp-config'];
  if (Array.isArray(worker.allowedTools) && worker.allowedTools.length) {
    argv.push('--allowedTools', worker.allowedTools.join(' '));
  }
  return argv;
}

function assertMode(mode) {
  if (mode === 'bypassPermissions') {
    throw new Error('bypassPermissions is not supported for daemon workers (spec §10)');
  }
  if (!VALID_MODES.includes(mode)) {
    throw new Error(`invalid permission_mode '${mode}' — expected one of ${VALID_MODES.join(', ')}`);
  }
}

export function startFleet(cfg, deps = {}) {
  const run = deps.run || defaultRun;
  const ok = deps.tmuxOk !== undefined ? deps.tmuxOk : tmuxAvailable(run);
  if (!ok) throw new Error('tmux not found — the daemon requires tmux (macOS/Linux only)');

  assertMode(cfg.permission_mode || 'auto');
  for (const w of cfg.workers) if (w.permission_mode) assertMode(w.permission_mode);

  const started = [];
  for (const w of cfg.workers) {
    newSession(workerSessionName(w.nick), w.cwd, buildWorkerArgv(w, cfg).join(' '), run);
    try { bus.appendLog({ actor: 'daemon', action: 'join', target: w.nick }); } catch {}
    started.push(w.nick);
  }
  return { started };
}

export function stopFleet(cfg, deps = {}) {
  const run = deps.run || defaultRun;
  const stopped = [];
  for (const w of cfg.workers) {
    killSession(workerSessionName(w.nick), run);
    try { bus.appendLog({ actor: 'daemon', action: 'leave', target: w.nick }); } catch {}
    stopped.push(w.nick);
  }
  return { stopped };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/fleet.test.mjs`
Expected: PASS, 8 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/fleet.mjs test/daemon/fleet.test.mjs
git commit -m "feat: fleet manager — daemon.json, worker argv, bypassPermissions refusal"
```

---

### Task 8: Watcher and routing (D5, D6)

**Files:**
- Create: `scripts/daemon/watch.mjs`
- Test: `test/daemon/watch.test.mjs`

**Interfaces:**
- Consumes: `bus.listPending` (`bus-lib.mjs:232`), `bus.readEnvelopeFile` (`bus-lib.mjs:237`), `injectPointer` (Task 5).
- Produces:
  - `pendingEnvelopes(nick) => Array<{id, from, file}>` — ULID-ordered, malformed files skipped.
  - `deliverPending(session, deps?) => Array<{msgid, ok, reason?}>` — delivers in order, stops at the first failure for that nick so mail is not reordered.

`fs.watch` wiring is exercised by the CLI (Task 9) and manual test M2; the routing logic tested here is the part that can go wrong silently.

- [ ] **Step 1: Write the failing test**

Create `test/daemon/watch.test.mjs`:

```js
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir, inbox;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'link-'));
  process.env.LINK_BUS_ROOT = join(dir, 'link');
  inbox = join(dir, 'link', 'inbox', 'backend');
  mkdirSync(inbox, { recursive: true });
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
  assert.deepEqual(typed, ['/cclink:read 01AAA', '/cclink:read 01BBB']);
});

test('D6: a malformed envelope is skipped and the good one still delivers', async () => {
  put('01AAA-ctrl.json', '{ this is not json');
  put('01BBB-ctrl.json', { v: 1, id: '01BBB', from: 'ctrl', to: 'backend', kind: 'message' });
  const { deliverPending } = await import('../../scripts/daemon/watch.mjs');
  const typed = [];
  const run = (args) => { if (args[3] === '-l') typed.push(args[4]); return ''; };
  const results = deliverPending(SESSION, { run, panes: LIVE });
  assert.deepEqual(typed, ['/cclink:read 01BBB']);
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/watch.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/daemon/watch.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/daemon/watch.mjs`:

```js
// scripts/daemon/watch.mjs — fs.watch wiring and ULID-ordered routing.
import { join } from 'node:path';
import { watch, existsSync, mkdirSync } from 'node:fs';
import * as bus from '../bus-lib.mjs';
import { injectPointer } from './inject.mjs';

export function pendingEnvelopes(nick) {
  const dir = join(bus.busRoot(), 'inbox', nick);
  const out = [];
  for (const file of bus.listPending(nick)) {   // already ULID-sorted
    try {
      const env = bus.readEnvelopeFile(join(dir, file));
      if (env && env.id) out.push({ id: env.id, from: env.from, file });
    } catch { /* malformed — skip, never crash the watcher */ }
  }
  return out;
}

export function deliverPending(session, deps = {}) {
  const results = [];
  for (const env of pendingEnvelopes(session.nick)) {
    const r = injectPointer(session, env, deps);
    results.push({ msgid: env.id, ok: r.ok, reason: r.reason });
    // Stop on first failure: delivering later mail first would reorder the queue.
    if (!r.ok) break;
  }
  return results;
}

export function watchInbox(nick, onChange) {
  const dir = join(bus.busRoot(), 'inbox', nick);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  let timer = null;
  const w = watch(dir, () => {            // non-recursive: portable across platforms
    clearTimeout(timer);
    timer = setTimeout(() => { try { onChange(nick); } catch {} }, 150); // debounce burst events
  });
  return () => { clearTimeout(timer); w.close(); };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/watch.test.mjs`
Expected: PASS, 4 tests

- [ ] **Step 5: Commit**

```bash
git add scripts/daemon/watch.mjs test/daemon/watch.test.mjs
git commit -m "feat: watcher — ULID-ordered delivery, malformed envelopes skipped"
```

---

### Task 9: CLI entry point

**Files:**
- Create: `scripts/link-daemon.mjs`
- Test: `test/daemon/cli.test.mjs`

**Interfaces:**
- Consumes: everything from Tasks 1–8.
- Produces: `runDaemon(verb, argv?) => Promise<{code, stdout?, stderr?}>` — mirrors the `run()` contract in `link.mjs:138` so the CLI wrapper is identical in shape.

Verbs: `start`, `stop`, `status`, `log`.

- [ ] **Step 1: Write the failing test**

Create `test/daemon/cli.test.mjs`:

```js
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
  const r = await runDaemon('status');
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/daemon/cli.test.mjs`
Expected: FAIL — `Cannot find module '../../scripts/link-daemon.mjs'`

- [ ] **Step 3: Write minimal implementation**

Create `scripts/link-daemon.mjs`:

```js
// scripts/link-daemon.mjs — CLI entry. Separate binary from /link; v1 stays zero-install.
import { pathToFileURL } from 'node:url';
import * as bus from './bus-lib.mjs';
import { readDaemonConfig, startFleet, stopFleet, workerSessionName } from './daemon/fleet.mjs';
import { injectableSessions, pruneStale } from './daemon/registry.mjs';
import { listPanes } from './daemon/tmux.mjs';
import { deliverPending, watchInbox } from './daemon/watch.mjs';
import { capturePane } from './daemon/tmux.mjs';
import { detectBlocked, markBlocked } from './daemon/notify.mjs';

const handlers = {
  async start(deps = {}) {
    bus.ensureDirs();
    const cfg = readDaemonConfig();
    if (!cfg.workers.length) return { code: 2, stderr: 'no workers in daemon.json' };
    let started;
    try { started = startFleet(cfg, deps).started; }
    catch (e) { return { code: 2, stderr: e.message }; }

    const stops = [];
    for (const s of injectableSessions()) {
      stops.push(watchInbox(s.nick, () => tick(deps)));
    }
    tick(deps);
    process.on('SIGINT', () => { stops.forEach(fn => fn()); process.exit(0); });
    return { code: 0, stdout: `daemon started — workers: ${started.join(', ')}` };
  },

  async stop(deps = {}) {
    const cfg = readDaemonConfig();
    const { stopped } = stopFleet(cfg, deps);
    return { code: 0, stdout: `stopped: ${stopped.join(', ') || '(none)'}` };
  },

  async status() {
    const cfg = readDaemonConfig();
    const panes = listPanes();
    const lines = cfg.workers.map(w => {
      const s = bus.getSession(w.nick);
      const alive = panes.some(p => p.session_name === workerSessionName(w.nick));
      const pending = bus.listPending(w.nick).length;
      const st = bus.readStatus(w.nick);
      const blocked = st && /^blocked/.test(st.text || '') ? `  ⚠ ${st.text}` : '';
      return `${w.nick}  ${alive ? 'alive' : 'down'}  ${pending} pending  ${s?.injectable ? 'injectable' : '-'}${blocked}`;
    });
    return { code: 0, stdout: lines.join('\n') || '(no workers configured)' };
  },

  async log(deps = {}) {
    return { code: 0, stdout: bus.tailLog(deps.n || 50).join('\n') };
  },
};

function tick(deps = {}) {
  const panes = deps.panes || listPanes(deps.run);
  pruneStale(panes, deps);
  for (const s of injectableSessions()) {
    const text = capturePane(s.tmux.pane_id, deps.run);
    const reason = detectBlocked(text);
    if (reason) { markBlocked(s.nick, reason, deps.spawn); continue; }
    deliverPending(s, { ...deps, panes });
  }
}

export async function runDaemon(verb, deps) {
  const h = handlers[verb];
  if (!h) return { code: 2, stderr: `unknown verb '${verb}' — expected start|stop|status|log` };
  try { return await h(deps || {}); }
  catch (e) { return { code: 2, stderr: e.message }; }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await runDaemon(process.argv[2]);
  if (r.stdout) process.stdout.write(r.stdout + '\n');
  if (r.stderr) process.stderr.write(r.stderr + '\n');
  if (process.argv[2] !== 'start' || r.code !== 0) process.exit(r.code);
  // `start` stays resident: the fs.watch handles keep the event loop alive.
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/daemon/cli.test.mjs && node --test`
Expected: PASS — new suite green, full suite green (46 v1 + 26 daemon)

- [ ] **Step 5: Commit**

```bash
git add scripts/link-daemon.mjs test/daemon/cli.test.mjs
git commit -m "feat: link-daemon CLI — start, stop, status, log"
```

---

### Task 10: Documentation and manual test checklist

**Files:**
- Modify: `README.md`
- Modify: `CLAUDE.md`
- Create: `docs/superpowers/plans/daemon-manual-checklist.md`

- [ ] **Step 1: Add the manual checklist**

Create `docs/superpowers/plans/daemon-manual-checklist.md` with M1–M8 exactly as specified in spec §13:

```markdown
# link-daemon manual test checklist

Requires real tmux and a real Claude Code session. Run on macOS or Linux.

- [ ] **M1** `link-daemon start` with a one-worker fleet; worker appears in `tmux ls`; `status` shows it alive
- [ ] **M2** Send mail from another session; worker receives it as a prompt and acts
- [ ] **M3** `tmux attach` mid-task: full TUI, scrollback present, Esc interrupts, follow-up typing works, detach leaves the worker running
- [ ] **M4** Type half a message into a worker, then inject: input is reset, `Ctrl+Y` restores the typed text
- [ ] **M5** Inject while the worker is mid-turn: text buffers, running turn completes uncorrupted
- [ ] **M6** Worker launched in an untrusted cwd: notification fires, status reads `blocked`
- [ ] **M7** Kill the tmux server; daemon prunes stale handles, notifies, does not inject into a recycled pane
- [ ] **M8** Stop the daemon with mail pending; a v1 session for that nick picks it up on next prompt
```

- [ ] **Step 2: Document the daemon in README**

Add a `## Daemon (v2, optional)` section to `README.md` covering: the tmux launch wrapper from spec §11, the `daemon.json` shape from spec §6.2, the four CLI verbs, the macOS/Linux-only note, and the RAM figures from spec §9. State plainly that auto mode means allowlisted senders can cause file edits without a prompt.

- [ ] **Step 3: Update CLAUDE.md layout section**

Add to the Layout block in `CLAUDE.md`:

```
scripts/daemon/*.mjs         v2 daemon modules (tmux seam, registry, inject, notify, fleet, watch)
scripts/link-daemon.mjs      daemon CLI — separate binary, not part of the zero-install plugin
test/daemon/*.test.mjs       daemon suites; all stub the tmux seam, none spawn a process
```

- [ ] **Step 4: Run the full suite**

Run: `node --test`
Expected: PASS, all suites

- [ ] **Step 5: Commit**

```bash
git add README.md CLAUDE.md docs/superpowers/plans/daemon-manual-checklist.md
git commit -m "docs: daemon usage, layout, and manual test checklist"
```

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
|---|---|
| §5 components | Tasks 1, 3, 4, 5, 7, 8, 9 |
| §5.1 unit boundaries | File Structure + one task per module |
| §6.1 session schema extension | Task 2 |
| §6.2 `daemon.json` | Task 7 |
| §7 injection protocol | Task 5 |
| §7.1 pointer not payload | Task 5, asserted negatively |
| §7.2 ordering + concurrency | Task 8 (ordering); `max_concurrent_injections` parsed in Task 7 |
| §8 error handling | Tasks 4, 6, 7, 8 |
| §8.1 notification | Task 4 |
| §9 resource cost / `--strict-mcp-config` | Task 7 argv |
| §10 security | Tasks 2, 5, 7 |
| §11 launch wrapper | Task 10 (README) |
| §12 CLI | Task 9 |
| §13 D1–D10, D7b, D7c | Tasks 3–9 |
| §13 M1–M8 | Task 10 |

**Known gap, deliberate:** `max_concurrent_injections` is read and defaulted in Task 7 but not yet enforced — `tick()` delivers per-nick sequentially, so a stampede is bounded by fleet size rather than by that number. Enforcing it needs a queue and is not worth building before M1–M8 show real burst behavior. Spec §15 already lists it as open.

**Placeholder scan:** clean — every code step has runnable code, every test has assertions.

**Type consistency:** `tmux` handle is `{pane_id, pane_pid, session_name}` in Tasks 2, 3, 5, 6. `run` is always `(args: string[]) => string`. `injectPointer` returns `{ok, reason?}` in Tasks 5, 8. `deps` is `{run, panes, spawn, tmuxOk}` throughout.
