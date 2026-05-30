# claude-link v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the claude-link v1 plugin — a cross-platform (macOS/Linux/Windows) Node.js, zero-dependency filesystem message bus that lets multiple Claude Code sessions send messages, hand off tasks, and broadcast status.

**Architecture:** A shared `bus-lib.mjs` module implements all filesystem primitives (paths, atomic writes, mkdir-locks, ULIDs, envelopes, drain, sessions). A single `link.mjs` dispatches `/link` verbs from a JSON stdin payload. Three hook scripts (`on-prompt-submit`, `on-session-start`, `on-stop`) and a `statusline-link` wrapper consume the same library. All code is pure-stdlib Node ESM (`.mjs`); every script exports a testable function plus a thin CLI wrapper.

**Tech Stack:** Node.js (stdlib only — `node:fs`, `node:path`, `node:os`, `node:crypto`), ESM `.mjs`, `node:test` + `node:assert` for tests. No npm dependencies, no build step.

**Spec:** `docs/superpowers/specs/2026-05-30-claude-link-cross-platform-design.md`. This plan implements **v1 only** (§1–§13). v1.5/v2 are out of scope.

---

## Conventions used throughout this plan

- **Bus root resolution:** `busRoot()` returns `process.env.LINK_BUS_ROOT` if set, else `path.join(os.homedir(), '.claude', 'link')`. The env override exists for tests; production uses the default. Config path is `path.join(path.dirname(busRoot()), 'link.config.json')`.
- **Tests** live in `test/` named `<unit>.test.mjs` and run with `node --test`. Each filesystem test sets `process.env.LINK_BUS_ROOT` to a fresh `fs.mkdtempSync` dir and removes it after.
- **Every script** exports its logic as a function and only runs the CLI wrapper when executed directly (`if (import.meta.url === \`file://${process.argv[1]}\`)`).
- **Timestamps:** `new Date().toISOString()` via the `now()` helper.
- **Run all tests:** `node --test` from repo root.

## File structure (created across tasks)

```
claude-link-plugin/
├── .claude-plugin/plugin.json        # Task 1
├── package.json                      # Task 1  (test script only; no deps)
├── hooks/hooks.json                  # Task 16
├── scripts/
│   ├── bus-lib.mjs                   # Tasks 2–11 (grows task by task)
│   ├── link.mjs                      # Tasks 12–15
│   ├── on-prompt-submit.mjs          # Task 16
│   ├── on-session-start.mjs          # Task 16
│   ├── on-stop.mjs                   # Task 16
│   └── statusline-link.mjs           # Task 17
├── commands/link/*.md                # Task 18 (16 files)
├── test/*.test.mjs                   # alongside each task
├── README.md                         # Task 19
└── LICENSE                           # Task 19
```

`bus-lib.mjs` is built incrementally: each of Tasks 2–11 appends one exported group of functions with its own test file. Import only what a task adds.

---

### Task 1: Project scaffolding

**Files:**
- Create: `.claude-plugin/plugin.json`
- Create: `package.json`
- Create: `scripts/bus-lib.mjs` (empty stub with one export)
- Test: `test/scaffold.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/scaffold.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('plugin.json has name claude-link', () => {
  const m = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url)));
  assert.equal(m.name, 'claude-link');
});

test('bus-lib exports VERSION 1', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.VERSION, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/scaffold.test.mjs`
Expected: FAIL — cannot find `.claude-plugin/plugin.json` / module `bus-lib.mjs`.

- [ ] **Step 3: Create the files**

```json
// .claude-plugin/plugin.json
{
  "name": "claude-link",
  "version": "0.1.0",
  "description": "Cross-platform filesystem message bus linking multiple Claude Code sessions.",
  "author": { "name": "Debsnil Samudra" },
  "license": "MIT",
  "keywords": ["claude-code", "multi-session", "messaging", "ipc"]
}
```

```json
// package.json
{
  "name": "claude-link",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": { "test": "node --test" }
}
```

```js
// scripts/bus-lib.mjs
// claude-link shared library — pure Node stdlib, zero deps.
export const VERSION = 1;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/scaffold.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add .claude-plugin/plugin.json package.json scripts/bus-lib.mjs test/scaffold.test.mjs
git commit -m "feat: scaffold claude-link plugin (manifest, package, bus-lib stub)"
```

---

### Task 2: Paths and config helpers

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/paths.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/paths.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('busRoot honors LINK_BUS_ROOT', async () => {
  const { busRoot } = await import('../scripts/bus-lib.mjs');
  assert.equal(busRoot(), join(dir, 'link'));
});

test('ensureDirs creates the full tree', async () => {
  const { busRoot, ensureDirs } = await import('../scripts/bus-lib.mjs');
  ensureDirs();
  for (const sub of ['sessions', 'bindings', 'inbox', 'blobs', 'status', 'log', 'locks']) {
    assert.ok(existsSync(join(busRoot(), sub)), `${sub} should exist`);
  }
});

test('config round-trips with defaults', async () => {
  const { readConfig, writeConfig } = await import('../scripts/bus-lib.mjs');
  const c = readConfig();
  assert.equal(c.v, 1);
  assert.equal(c.transport, 'fs');
  c.host = 'local';
  writeConfig(c);
  assert.equal(readConfig().host, 'local');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/paths.test.mjs`
Expected: FAIL — `busRoot is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

export function busRoot() {
  return process.env.LINK_BUS_ROOT || join(homedir(), '.claude', 'link');
}
export function configPath() {
  return join(dirname(busRoot()), 'link.config.json');
}
export function now() { return new Date().toISOString(); }

const SUBDIRS = ['sessions', 'bindings', 'inbox', 'blobs', 'status', 'log', 'locks'];
export function ensureDirs() {
  const root = busRoot();
  mkdirSync(root, { recursive: true });
  for (const s of SUBDIRS) mkdirSync(join(root, s), { recursive: true });
}

const DEFAULT_CONFIG = { v: 1, transport: 'fs', host: 'local', remote: null, original_statusline: null };
export function readConfig() {
  const p = configPath();
  if (!existsSync(p)) return { ...DEFAULT_CONFIG };
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(p, 'utf8')) }; }
  catch { return { ...DEFAULT_CONFIG }; }
}
export function writeConfig(cfg) {
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(cfg, null, 2) + '\n');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/paths.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/paths.test.mjs
git commit -m "feat: bus-lib paths, ensureDirs, config helpers"
```

---

### Task 3: ULID generator

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/ulid.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/ulid.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ulid } from '../scripts/bus-lib.mjs';

test('ulid is 26 Crockford-base32 chars', () => {
  const id = ulid();
  assert.equal(id.length, 26);
  assert.match(id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
});

test('ulids are unique and lexicographically sortable by time', async () => {
  const a = ulid();
  await new Promise(r => setTimeout(r, 3));
  const b = ulid();
  assert.notEqual(a, b);
  assert.ok(b > a, 'later ulid sorts after earlier');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/ulid.test.mjs`
Expected: FAIL — `ulid is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
import { randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function encodeBase32(bytes, length) {
  // big-endian bit stream → Crockford base32, left-padded to `length` chars
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = 0; i < length; i++) {
    out = CROCKFORD[Number(bits & 31n)] + out;
    bits >>= 5n;
  }
  return out;
}
export function ulid() {
  const time = Date.now();                       // 48-bit ms timestamp
  const timeBytes = Buffer.alloc(6);
  timeBytes.writeUIntBE(time, 0, 6);
  const timePart = encodeBase32(timeBytes, 10);  // 10 chars
  const randPart = encodeBase32(randomBytes(10), 16); // 80 bits → 16 chars
  return timePart + randPart;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/ulid.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/ulid.test.mjs
git commit -m "feat: bus-lib ULID generator (sortable, unique)"
```

---

### Task 4: Nick validation and XML escaping

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/validate.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/validate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateNick, xmlEscape } from '../scripts/bus-lib.mjs';

test('validateNick accepts valid nicks', () => {
  assert.equal(validateNick('frontend'), 'frontend');
  assert.equal(validateNick('a'), 'a');
  assert.equal(validateNick('a-b-2'), 'a-b-2');
});

test('validateNick rejects invalid nicks', () => {
  for (const bad of ['', 'A', '1abc', 'has space', 'x'.repeat(33), 'under_score']) {
    assert.throws(() => validateNick(bad), /invalid nick/);
  }
});

test('xmlEscape escapes & < > and ordering is correct', () => {
  assert.equal(xmlEscape('a & b < c > d'), 'a &amp; b &lt; c &gt; d');
  assert.equal(xmlEscape('</body>&amp'), '&lt;/body&gt;&amp;amp');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/validate.test.mjs`
Expected: FAIL — `validateNick is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
const NICK_RE = /^[a-z][a-z0-9-]{0,31}$/;
export function validateNick(nick) {
  if (typeof nick !== 'string' || !NICK_RE.test(nick)) {
    throw new Error(`invalid nick '${nick}': must match ${NICK_RE}`);
  }
  return nick;
}
export function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/validate.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/validate.test.mjs
git commit -m "feat: bus-lib nick validation + XML escaping"
```

---

### Task 5: Atomic write and rename-retry

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/atomic.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/atomic.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('atomicWrite writes content and leaves no tmp file', async () => {
  const { atomicWrite } = await import('../scripts/bus-lib.mjs');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, 'x.json');
  atomicWrite(target, '{"a":1}');
  assert.equal(readFileSync(target, 'utf8'), '{"a":1}');
  assert.deepEqual(readdirSync(dir).filter(f => f.startsWith('.')), []);
});

test('atomicWriteRetry overwrites existing file', async () => {
  const { atomicWriteRetry } = await import('../scripts/bus-lib.mjs');
  mkdirSync(dir, { recursive: true });
  const target = join(dir, 'y.json');
  atomicWriteRetry(target, 'first');
  atomicWriteRetry(target, 'second');
  assert.equal(readFileSync(target, 'utf8'), 'second');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/atomic.test.mjs`
Expected: FAIL — `atomicWrite is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
import { renameSync, chmodSync, writeFileSync as fsWriteFileSync } from 'node:fs';
import { basename, dirname as pathDirname } from 'node:path';

export function atomicWrite(target, content) {
  const tmp = join(pathDirname(target), '.' + basename(target) + '.tmp');
  fsWriteFileSync(tmp, content);
  try { chmodSync(tmp, 0o600); } catch { /* no-op on Windows */ }
  renameSync(tmp, target);
}

// For overwrite-in-place files (status, count, session heartbeat): Windows can throw
// EPERM/EACCES if another process has the target open. Retry with backoff.
export function atomicWriteRetry(target, content, tries = 5) {
  let delay = 10;
  for (let i = 0; i < tries; i++) {
    try { atomicWrite(target, content); return; }
    catch (e) {
      if (i === tries - 1) throw e;
      const start = Date.now(); while (Date.now() - start < delay) { /* spin */ }
      delay *= 2;
    }
  }
}
```

> Note: the busy-spin backoff avoids async in a synchronous helper. Delays are tiny (10→160 ms) and only occur on the rare Windows rename conflict.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/atomic.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/atomic.test.mjs
git commit -m "feat: bus-lib atomic write + rename-retry"
```

---

### Task 6: mkdir-based lock

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/lock.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/lock.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('withLock runs fn and releases lock', async () => {
  const { withLock, busRoot } = await import('../scripts/bus-lib.mjs');
  mkdirSync(join(busRoot(), 'locks'), { recursive: true });
  let ran = false;
  const ok = withLock('test', () => { ran = true; });
  assert.equal(ran, true);
  assert.equal(ok, true);
  assert.equal(existsSync(join(busRoot(), 'locks', 'test.lock')), false);
});

test('withLock skips when lock is held (best-effort)', async () => {
  const { withLock, busRoot } = await import('../scripts/bus-lib.mjs');
  mkdirSync(join(busRoot(), 'locks', 'busy.lock'), { recursive: true });
  let ran = false;
  const ok = withLock('busy', () => { ran = true; });
  assert.equal(ran, false);
  assert.equal(ok, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/lock.test.mjs`
Expected: FAIL — `withLock is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
import { mkdirSync as fsMkdirSync, rmdirSync, statSync } from 'node:fs';

const STALE_LOCK_MS = 60_000;
export function withLock(name, fn) {
  const lockDir = join(busRoot(), 'locks', name + '.lock');
  try {
    fsMkdirSync(lockDir); // atomic create; throws EEXIST if held
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    // stale-lock breaker: remove if older than threshold, then retry once
    try {
      if (Date.now() - statSync(lockDir).mtimeMs > STALE_LOCK_MS) {
        rmdirSync(lockDir);
        fsMkdirSync(lockDir);
      } else {
        return false; // held + fresh → skip (best-effort)
      }
    } catch { return false; }
  }
  try { fn(); return true; }
  finally { try { rmdirSync(lockDir); } catch { /* ignore */ } }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/lock.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/lock.test.mjs
git commit -m "feat: bus-lib mkdir-based lock (flock replacement)"
```

---

### Task 7: Logging

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/log.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/log.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('appendLog writes one valid JSON line per call with LF endings', async () => {
  const { appendLog, ensureDirs, busRoot } = await import('../scripts/bus-lib.mjs');
  ensureDirs();
  appendLog({ actor: 'alpha', action: 'join', target: null, msgid: null });
  appendLog({ actor: 'alpha', action: 'send', target: 'beta', msgid: 'X' });
  const logDir = join(busRoot(), 'log');
  const file = join(logDir, readdirSync(logDir)[0]);
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 2);
  for (const l of lines) { const o = JSON.parse(l); assert.ok(o.ts && o.actor && o.action); }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/log.test.mjs`
Expected: FAIL — `appendLog is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
import { appendFileSync } from 'node:fs';

export function appendLog(entry) {
  const date = now().slice(0, 10); // YYYY-MM-DD
  const file = join(busRoot(), 'log', date + '.jsonl');
  const line = JSON.stringify({ ts: now(), target: null, msgid: null, ...entry }) + '\n';
  appendFileSync(file, line); // LF newline, append-only
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/log.test.mjs`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/log.test.mjs
git commit -m "feat: bus-lib append-only JSONL logging"
```

---

### Task 8: Sessions, bindings, heartbeat, reaper

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/sessions.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/sessions.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('registerSession writes session + binding and is discoverable', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  lib.registerSession('alpha', 'sid-1', '/work/a');
  assert.equal(lib.resolveNickBySession('sid-1'), 'alpha');
  const s = lib.getSession('alpha');
  assert.equal(s.nick, 'alpha');
  assert.equal(s.cwd, '/work/a');
  assert.equal(s.stop_hook_mode, 'off');
});

test('liveSessionWithNick detects an active duplicate', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  lib.registerSession('alpha', 'sid-1', '/work/a');
  assert.ok(lib.getSession('alpha'));
  assert.equal(lib.isNickLive('alpha'), true);
});

test('reap removes sessions older than 5 minutes', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  lib.registerSession('stale', 'sid-2', '/work/s');
  // backdate last_seen by 6 minutes
  const p = join(lib.busRoot(), 'sessions', 'stale.json');
  const s = JSON.parse(readFileSync(p, 'utf8'));
  s.last_seen = new Date(Date.now() - 6 * 60_000).toISOString();
  writeFileSync(p, JSON.stringify(s));
  lib.reap();
  assert.equal(existsSync(p), false);
  assert.equal(existsSync(join(lib.busRoot(), 'bindings', 'sid-2.nick')), false);
});

test('heartbeat updates last_seen and resets autodeliver counter', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  lib.registerSession('alpha', 'sid-1', '/work/a');
  lib.heartbeat('alpha', { humanPrompt: true });
  const s = lib.getSession('alpha');
  assert.equal(s.autodeliver.consecutive, 0);
  assert.ok(s.autodeliver.last_human_prompt_at);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/sessions.test.mjs`
Expected: FAIL — `registerSession is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
import { readdirSync, unlinkSync } from 'node:fs';

const REAP_MS = 5 * 60_000;

function sessionPath(nick) { return join(busRoot(), 'sessions', nick + '.json'); }
function bindingPath(sid) { return join(busRoot(), 'bindings', sid + '.nick'); }

export function getSession(nick) {
  const p = sessionPath(nick);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}
export function listSessions() {
  const d = join(busRoot(), 'sessions');
  if (!existsSync(d)) return [];
  return readdirSync(d).filter(f => f.endsWith('.json'))
    .map(f => { try { return JSON.parse(readFileSync(join(d, f), 'utf8')); } catch { return null; } })
    .filter(Boolean);
}
export function writeSession(s) { atomicWriteRetry(sessionPath(s.nick), JSON.stringify(s, null, 2)); }

export function registerSession(nick, sid, cwd) {
  validateNick(nick);
  const s = {
    v: 1, nick, session_id: sid, cwd, host: readConfig().host || 'local',
    joined_at: now(), last_seen: now(), stop_hook_mode: 'off',
    autodeliver: { from: [], recent: [], consecutive: 0, last_human_prompt_at: now() },
  };
  writeSession(s);
  atomicWrite(bindingPath(sid), nick);
  return s;
}
export function setBinding(sid, nick) { atomicWrite(bindingPath(sid), nick); }
export function resolveNickBySession(sid) {
  const p = bindingPath(sid);
  if (!existsSync(p)) return null;
  try { return readFileSync(p, 'utf8').trim(); } catch { return null; }
}
export function isNickLive(nick) {
  const s = getSession(nick);
  return !!s && (Date.now() - new Date(s.last_seen).getTime() <= REAP_MS);
}
export function heartbeat(nick, { humanPrompt = false } = {}) {
  const s = getSession(nick);
  if (!s) return;
  s.last_seen = now();
  if (humanPrompt) { s.autodeliver.consecutive = 0; s.autodeliver.last_human_prompt_at = now(); }
  writeSession(s);
}
export function removeSession(nick) {
  const s = getSession(nick);
  if (s && s.session_id) { try { unlinkSync(bindingPath(s.session_id)); } catch {} }
  try { unlinkSync(sessionPath(nick)); } catch {}
  try { unlinkSync(join(busRoot(), 'status', nick + '.json')); } catch {}
}
export function reap() {
  for (const s of listSessions()) {
    if (Date.now() - new Date(s.last_seen).getTime() > REAP_MS) {
      try { unlinkSync(bindingPath(s.session_id)); } catch {}
      try { unlinkSync(sessionPath(s.nick)); } catch {}
      appendLog({ actor: s.nick, action: 'reap' });
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/sessions.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/sessions.test.mjs
git commit -m "feat: bus-lib sessions, bindings, heartbeat, reaper"
```

---

### Task 9: Envelope send (with blob spill) and pending count

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/send.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/send.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('sendEnvelope writes a unique inbox file and bumps count', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  const id = lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', subject: 's', body: 'hello' });
  const inbox = join(lib.busRoot(), 'inbox', 'beta');
  const files = readdirSync(inbox).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 1);
  assert.ok(files[0].includes(id));
  assert.ok(files[0].includes('alpha'));
  assert.equal(lib.countPending('beta'), 1);
});

test('sendEnvelope spills bodies over 8KB to blobs/', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  const big = 'x'.repeat(9000);
  const id = lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', subject: 's', body: big });
  const inbox = join(lib.busRoot(), 'inbox', 'beta');
  const env = JSON.parse(readFileSync(join(inbox, readdirSync(inbox).find(f => f.endsWith('.json'))), 'utf8'));
  assert.equal(env.body, undefined);
  assert.equal(env.body_ref, `blobs/${id}`);
  assert.ok(existsSync(join(lib.busRoot(), 'blobs', id)));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/send.test.mjs`
Expected: FAIL — `sendEnvelope is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
const BODY_SPILL_BYTES = 8192;

export function countPending(nick) {
  const inbox = join(busRoot(), 'inbox', nick);
  if (!existsSync(inbox)) return 0;
  return readdirSync(inbox).filter(f => f.endsWith('.json') && !f.startsWith('.')).length;
}
export function writeCount(nick) {
  const inbox = join(busRoot(), 'inbox', nick);
  mkdirSync(inbox, { recursive: true });
  atomicWriteRetry(join(inbox, 'count'), String(countPending(nick)));
}

export function sendEnvelope(partial) {
  const id = ulid();
  const cfg = readConfig();
  const env = {
    v: 1, id, from: partial.from, from_host: cfg.host || 'local', to: partial.to,
    kind: partial.kind || 'message', ts: now(), reply_to: partial.reply_to ?? null,
    subject: partial.subject ?? '', body: partial.body ?? '', body_ref: null,
    files: partial.files ?? [], task: partial.task ?? null,
  };
  const inbox = join(busRoot(), 'inbox', env.to);
  mkdirSync(inbox, { recursive: true });
  if (typeof env.body === 'string' && Buffer.byteLength(env.body, 'utf8') > BODY_SPILL_BYTES) {
    atomicWrite(join(busRoot(), 'blobs', id), env.body);
    env.body_ref = `blobs/${id}`;
    delete env.body;
  }
  atomicWrite(join(inbox, `${id}-${env.from}.json`), JSON.stringify(env));
  writeCount(env.to);
  return id;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/send.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/send.test.mjs
git commit -m "feat: bus-lib sendEnvelope with blob spill + pending count"
```

---

### Task 10: Drain, read, replay, and mail formatting

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/drain.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/drain.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('drain moves messages to processed and caps at max', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  for (let i = 0; i < 12; i++) lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', body: 'm' + i });
  const drained = lib.drain('beta', 10);
  assert.equal(drained.length, 10);
  assert.equal(lib.countPending('beta'), 2);
  const processed = join(lib.busRoot(), 'inbox', 'beta', 'processed');
  assert.equal(readdirSync(processed).filter(f => f.endsWith('.json')).length, 10);
});

test('formatMail escapes free-text fields and references blobs by path', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const block = lib.formatMail([
    { id: 'A', from: 'x', from_host: 'local', kind: 'message', ts: 't', subject: 'a<b', body: 'c & d', reply_to: null, files: [], task: null, body_ref: null },
    { id: 'B', from: 'y', from_host: 'local', kind: 'handoff', ts: 't', subject: 's', body: undefined, body_ref: 'blobs/B', files: ['/p'], task: { goal: 'g>1', constraints: 'k' }, reply_to: 'A' },
  ]);
  assert.match(block, /<incoming-mail count="2">/);
  assert.match(block, /a&lt;b/);
  assert.match(block, /c &amp; d/);
  assert.match(block, /g&gt;1/);
  assert.match(block, /blobs\/B/);
  assert.match(block, /reply_to="A"/);
});

test('readEnvelope resolves a pending message and replay round-trips', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  const id = lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', body: 'hi' });
  const env = lib.readEnvelope('beta', id, { markRead: true });
  assert.equal(env.id, id);
  assert.equal(lib.countPending('beta'), 0);
  lib.replay('beta', id);
  assert.equal(lib.countPending('beta'), 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/drain.test.mjs`
Expected: FAIL — `drain is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
function inboxDir(nick) { return join(busRoot(), 'inbox', nick); }
function processedDir(nick) { return join(inboxDir(nick), 'processed'); }

export function listPending(nick) {
  const d = inboxDir(nick);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter(f => f.endsWith('.json') && !f.startsWith('.')).sort(); // ULID prefix = chronological
}
export function readEnvelopeFile(path) { return JSON.parse(readFileSync(path, 'utf8')); }

export function drain(nick, max = 10) {
  mkdirSync(processedDir(nick), { recursive: true });
  const files = listPending(nick).slice(0, max);
  const out = [];
  for (const f of files) {
    const src = join(inboxDir(nick), f);
    let env;
    try { env = readEnvelopeFile(src); } catch { continue; }
    const dest = join(processedDir(nick), env.id + '.json');
    try { renameSync(src, dest); } catch { continue; } // move BEFORE emit (crash-safe)
    out.push(env);
  }
  writeCount(nick);
  return out;
}

export function readEnvelope(nick, msgid, { markRead = false } = {}) {
  // check processed first, then pending
  const pPath = join(processedDir(nick), msgid + '.json');
  if (existsSync(pPath)) return readEnvelopeFile(pPath);
  const match = listPending(nick).find(f => f.startsWith(msgid + '-'));
  if (!match) return null;
  const src = join(inboxDir(nick), match);
  const env = readEnvelopeFile(src);
  if (markRead) {
    mkdirSync(processedDir(nick), { recursive: true });
    try { renameSync(src, pPath); writeCount(nick); } catch {}
  }
  return env;
}

export function replay(nick, msgid) {
  const pPath = join(processedDir(nick), msgid + '.json');
  if (!existsSync(pPath)) throw new Error(`no processed message '${msgid}'`);
  const env = readEnvelopeFile(pPath);
  const dest = join(inboxDir(nick), `${env.id}-${env.from}.json`);
  renameSync(pPath, dest);
  writeCount(nick);
  return env;
}

export function blobPath(nick, env) { return env.body_ref ? env.body_ref : null; }

export function formatMail(envs) {
  const parts = [`<incoming-mail count="${envs.length}">`];
  for (const e of envs) {
    const attrs = [`id="${xmlEscape(e.id)}"`, `from="${xmlEscape(e.from)}@${xmlEscape(e.from_host || 'local')}"`,
      `kind="${xmlEscape(e.kind)}"`, `ts="${xmlEscape(e.ts)}"`];
    if (e.reply_to) attrs.push(`reply_to="${xmlEscape(e.reply_to)}"`);
    parts.push(`<message ${attrs.join(' ')}>`);
    if (e.subject) parts.push(`<subject>${xmlEscape(e.subject)}</subject>`);
    if (Array.isArray(e.files) && e.files.length) parts.push(`<files>${e.files.map(xmlEscape).join(', ')}</files>`);
    if (e.task) parts.push(`<task><goal>${xmlEscape(e.task.goal || '')}</goal><constraints>${xmlEscape(e.task.constraints || '')}</constraints></task>`);
    if (e.body_ref) parts.push(`<body ref="${xmlEscape(e.body_ref)}">[large body — read file]</body>`);
    else parts.push(`<body>${xmlEscape(e.body || '')}</body>`);
    parts.push(`</message>`);
  }
  parts.push(`</incoming-mail>`);
  return parts.join('\n');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/drain.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/drain.test.mjs
git commit -m "feat: bus-lib drain, read, replay, mail formatting"
```

---

### Task 11: Status, who, and gc

**Files:**
- Modify: `scripts/bus-lib.mjs`
- Test: `test/status-gc.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/status-gc.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('writeStatus and readStatus round-trip', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  lib.writeStatus('alpha', 'refactoring');
  assert.equal(lib.readStatus('alpha').text, 'refactoring');
});

test('gc removes old processed files and orphan blobs', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  lib.ensureDirs();
  // a processed message + its blob, backdated 31 days
  lib.sendEnvelope({ from: 'a', to: 'beta', kind: 'message', body: 'x'.repeat(9000) });
  const id = lib.listPending('beta')[0].split('-')[0];
  lib.drain('beta', 10);
  const proc = join(lib.busRoot(), 'inbox', 'beta', 'processed', id + '.json');
  const old = Date.now() / 1000 - 31 * 86400;
  utimesSync(proc, old, old);
  // orphan blob with no referencing envelope
  const orphan = join(lib.busRoot(), 'blobs', 'ORPHAN');
  writeFileSync(orphan, 'junk');
  lib.gc();
  assert.equal(existsSync(proc), false);
  assert.equal(existsSync(orphan), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/status-gc.test.mjs`
Expected: FAIL — `writeStatus is not a function`.

- [ ] **Step 3: Implement**

Append to `scripts/bus-lib.mjs`:

```js
const PROCESSED_TTL_MS = 30 * 86400_000;
const TMP_TTL_MS = 5 * 60_000;

export function writeStatus(nick, text) {
  mkdirSync(join(busRoot(), 'status'), { recursive: true });
  atomicWriteRetry(join(busRoot(), 'status', nick + '.json'),
    JSON.stringify({ v: 1, nick, text, ts: now() }));
}
export function readStatus(nick) {
  const p = join(busRoot(), 'status', nick + '.json');
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

export function whoList() {
  withLock('_reaper', () => reap());
  return listSessions().map(s => ({
    nick: s.nick, cwd: s.cwd,
    age_s: Math.round((Date.now() - new Date(s.last_seen).getTime()) / 1000),
    status: readStatus(s.nick)?.text ?? null,
    pending: countPending(s.nick),
  }));
}

export function gc() {
  // 1. processed/* older than 30d, and referenced blobs set
  const referenced = new Set();
  const inboxRoot = join(busRoot(), 'inbox');
  const nicks = existsSync(inboxRoot) ? readdirSync(inboxRoot) : [];
  for (const nick of nicks) {
    for (const sub of ['', 'processed']) {
      const d = sub ? join(inboxRoot, nick, sub) : join(inboxRoot, nick);
      if (!existsSync(d)) continue;
      for (const f of readdirSync(d).filter(x => x.endsWith('.json'))) {
        const fp = join(d, f);
        let env; try { env = readEnvelopeFile(fp); } catch { continue; }
        if (env.body_ref) referenced.add(env.body_ref.replace(/^blobs\//, ''));
        if (sub === 'processed' && Date.now() - statSync(fp).mtimeMs > PROCESSED_TTL_MS) {
          try { unlinkSync(fp); } catch {}
        }
      }
    }
  }
  // 2. orphan blobs
  const blobsDir = join(busRoot(), 'blobs');
  if (existsSync(blobsDir)) {
    for (const b of readdirSync(blobsDir)) {
      if (!referenced.has(b)) { try { unlinkSync(join(blobsDir, b)); } catch {} }
    }
  }
  // 3. orphan .tmp older than 5 min, across inbox dirs
  for (const nick of nicks) {
    const d = join(inboxRoot, nick);
    for (const f of readdirSync(d).filter(x => x.startsWith('.') && x.endsWith('.tmp'))) {
      const fp = join(d, f);
      try { if (Date.now() - statSync(fp).mtimeMs > TMP_TTL_MS) unlinkSync(fp); } catch {}
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/status-gc.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/bus-lib.mjs test/status-gc.test.mjs
git commit -m "feat: bus-lib status, who, gc (processed + orphan blob/tmp sweep)"
```

---

### Task 12: link.mjs dispatcher + join / leave

**Files:**
- Create: `scripts/link.mjs`
- Test: `test/link-join.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/link-join.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('join registers a session; duplicate live join is rejected', async () => {
  const { run } = await import('../scripts/link.mjs');
  const r1 = await run('join', { nick: 'alpha', session_id: 'sid-1', cwd: '/a' });
  assert.equal(r1.code, 0);
  const r2 = await run('join', { nick: 'alpha', session_id: 'sid-2', cwd: '/b' });
  assert.equal(r2.code, 2);
  assert.match(r2.stderr, /taken/);
});

test('leave deregisters the session', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sid-1', cwd: '/a' });
  const r = await run('leave', { session_id: 'sid-1' });
  assert.equal(r.code, 0);
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.getSession('alpha'), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/link-join.test.mjs`
Expected: FAIL — cannot find `scripts/link.mjs`.

- [ ] **Step 3: Implement**

```js
// scripts/link.mjs
import * as bus from './bus-lib.mjs';

// Each handler returns { code, stdout?, stderr? }. code 0 = ok, nonzero = error.
const handlers = {
  async join(p) {
    bus.ensureDirs();
    bus.validateNick(p.nick);
    bus.withLock('_reaper', () => bus.reap());
    if (bus.isNickLive(p.nick)) {
      const s = bus.getSession(p.nick);
      const age = Math.round((Date.now() - new Date(s.last_seen).getTime()) / 1000);
      return { code: 2, stderr: `nick '${p.nick}' is taken by ${s.cwd} (last seen ${age}s ago)` };
    }
    bus.registerSession(p.nick, p.session_id, p.cwd);
    bus.appendLog({ actor: p.nick, action: 'join' });
    return { code: 0, stdout: `joined as ${p.nick}` };
  },
  async leave(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 0, stdout: 'not joined' };
    bus.removeSession(nick);
    bus.appendLog({ actor: nick, action: 'leave' });
    return { code: 0, stdout: `left (${nick})` };
  },
};

export async function run(verb, payload) {
  const h = handlers[verb];
  if (!h) return { code: 2, stderr: `unknown verb '${verb}'` };
  try { return await h(payload || {}); }
  catch (e) { return { code: 2, stderr: e.message }; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const verb = process.argv[2];
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let payload = {};
    if (input.trim()) { try { payload = JSON.parse(input); } catch (e) { process.stderr.write(`bad JSON: ${e.message}\n`); process.exit(2); } }
    const r = await run(verb, payload);
    if (r.stdout) process.stdout.write(r.stdout + '\n');
    if (r.stderr) process.stderr.write(r.stderr + '\n');
    process.exit(r.code);
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/link-join.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/link.mjs test/link-join.test.mjs
git commit -m "feat: link.mjs dispatcher + join/leave verbs"
```

---

### Task 13: link.mjs send / handoff / reply / status

**Files:**
- Modify: `scripts/link.mjs`
- Test: `test/link-send.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/link-send.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

async function joinBoth() {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  return run;
}

test('send to a known nick lands one envelope', async () => {
  const run = await joinBoth();
  const r = await run('send', { session_id: 'sa', to: 'beta', body: 'ping' });
  assert.equal(r.code, 0);
  const lib = await import('../scripts/bus-lib.mjs');
  assert.equal(lib.countPending('beta'), 1);
});

test('send to an unknown nick is rejected', async () => {
  const run = await joinBoth();
  const r = await run('send', { session_id: 'sa', to: 'ghost', body: 'x' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no session named/);
});

test('handoff validates that files exist on the sender fs', async () => {
  const run = await joinBoth();
  const good = join(dir, 'file.txt'); writeFileSync(good, 'data');
  const ok = await run('handoff', { session_id: 'sa', to: 'beta', goal: 'review', files: [good], constraints: 'none' });
  assert.equal(ok.code, 0);
  const bad = await run('handoff', { session_id: 'sa', to: 'beta', goal: 'g', files: ['/nope/missing'] });
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /does not exist/);
});

test('reply resolves the original sender and routes back', async () => {
  const run = await joinBoth();
  await run('send', { session_id: 'sa', to: 'beta', body: 'q' });
  const lib = await import('../scripts/bus-lib.mjs');
  const id = lib.listPending('beta')[0].split('-')[0];
  lib.drain('beta', 10); // beta reads it (now in processed)
  const r = await run('reply', { session_id: 'sb', msgid: id, body: 'a' });
  assert.equal(r.code, 0);
  assert.equal(lib.countPending('alpha'), 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/link-send.test.mjs`
Expected: FAIL — handlers for send/handoff/reply not defined → `unknown verb 'send'`.

- [ ] **Step 3: Implement**

Add these handlers inside the `handlers` object in `scripts/link.mjs` (after `leave`):

```js
  async send(p) {
    const from = bus.resolveNickBySession(p.session_id);
    if (!from) return { code: 2, stderr: 'not joined — run /link join <nick>' };
    bus.heartbeat(from);
    if (!bus.getSession(p.to)) return { code: 2, stderr: `no session named '${p.to}'. Run /link who` };
    if (!bus.isNickLive(p.to)) { /* warn-but-allow: queued for return */ }
    const id = bus.sendEnvelope({ from, to: p.to, kind: 'message', subject: p.subject ?? '', body: p.body ?? '' });
    bus.appendLog({ actor: from, action: 'send', target: p.to, msgid: id });
    return { code: 0, stdout: `sent ${id} → ${p.to}` };
  },
  async handoff(p) {
    const from = bus.resolveNickBySession(p.session_id);
    if (!from) return { code: 2, stderr: 'not joined — run /link join <nick>' };
    bus.heartbeat(from);
    if (!bus.getSession(p.to)) return { code: 2, stderr: `no session named '${p.to}'. Run /link who` };
    const files = p.files ?? [];
    for (const f of files) { if (!bus.fileExists(f)) return { code: 2, stderr: `file does not exist on sender: ${f}` }; }
    const id = bus.sendEnvelope({ from, to: p.to, kind: 'handoff', subject: p.subject ?? '',
      body: p.body ?? '', files, task: { goal: p.goal ?? '', constraints: p.constraints ?? '' } });
    bus.appendLog({ actor: from, action: 'handoff', target: p.to, msgid: id });
    return { code: 0, stdout: `handoff ${id} → ${p.to}` };
  },
  async reply(p) {
    const from = bus.resolveNickBySession(p.session_id);
    if (!from) return { code: 2, stderr: 'not joined — run /link join <nick>' };
    bus.heartbeat(from);
    const orig = bus.readEnvelope(from, p.msgid); // checks processed AND pending
    if (!orig) return { code: 2, stderr: `no message '${p.msgid}' in your inbox` };
    if (!bus.getSession(orig.from)) return { code: 2, stderr: `original sender '${orig.from}' is gone` };
    const id = bus.sendEnvelope({ from, to: orig.from, kind: 'reply', reply_to: p.msgid, subject: p.subject ?? '', body: p.body ?? '' });
    bus.appendLog({ actor: from, action: 'reply', target: orig.from, msgid: id });
    return { code: 0, stdout: `replied ${id} → ${orig.from}` };
  },
  async status(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined — run /link join <nick>' };
    bus.heartbeat(nick);
    bus.writeStatus(nick, p.text ?? '');
    bus.appendLog({ actor: nick, action: 'status' });
    return { code: 0, stdout: 'status updated' };
  },
```

Also append a small helper to `scripts/bus-lib.mjs`:

```js
import { existsSync as fsExistsSync } from 'node:fs';
export function fileExists(p) { try { return fsExistsSync(p); } catch { return false; } }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/link-send.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/link.mjs scripts/bus-lib.mjs test/link-send.test.mjs
git commit -m "feat: link.mjs send/handoff/reply/status verbs"
```

---

### Task 14: link.mjs inbox / read / replay / tail / who / gc

**Files:**
- Modify: `scripts/link.mjs`
- Test: `test/link-read.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/link-read.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('inbox lists pending count and who lists sessions', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  await run('send', { session_id: 'sa', to: 'beta', body: 'hi' });
  const inbox = await run('inbox', { session_id: 'sb' });
  assert.equal(inbox.code, 0);
  assert.match(inbox.stdout, /1 pending/);
  const who = await run('who', { session_id: 'sa' });
  assert.match(who.stdout, /alpha/);
  assert.match(who.stdout, /beta/);
});

test('read prints an envelope and moves pending to processed', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'alpha', session_id: 'sa', cwd: '/a' });
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  await run('send', { session_id: 'sa', to: 'beta', body: 'secret' });
  const lib = await import('../scripts/bus-lib.mjs');
  const id = lib.listPending('beta')[0].split('-')[0];
  const r = await run('read', { session_id: 'sb', msgid: id });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /secret/);
  assert.equal(lib.countPending('beta'), 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/link-read.test.mjs`
Expected: FAIL — `unknown verb 'inbox'`.

- [ ] **Step 3: Implement**

Add these handlers to the `handlers` object in `scripts/link.mjs`:

```js
  async inbox(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    bus.heartbeat(nick);
    const pending = bus.listPending(nick);
    const lines = [`${pending.length} pending`];
    for (const f of pending) { const id = f.split('-')[0]; lines.push(`  ${id}`); }
    return { code: 0, stdout: lines.join('\n') };
  },
  async read(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    bus.heartbeat(nick);
    const env = bus.readEnvelope(nick, p.msgid, { markRead: true });
    if (!env) return { code: 2, stderr: `no message '${p.msgid}'` };
    bus.appendLog({ actor: nick, action: 'drain', msgid: env.id });
    return { code: 0, stdout: bus.formatMail([env]) };
  },
  async replay(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    bus.heartbeat(nick);
    try { const env = bus.replay(nick, p.msgid); return { code: 0, stdout: `replayed ${env.id}` }; }
    catch (e) { return { code: 2, stderr: e.message }; }
  },
  async tail(p) {
    const n = p.n ?? 20;
    const lines = bus.tailLog(n);
    return { code: 0, stdout: lines.join('\n') };
  },
  async who(p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (nick) bus.heartbeat(nick);
    const rows = bus.whoList();
    if (!rows.length) return { code: 0, stdout: 'no live sessions' };
    return { code: 0, stdout: rows.map(r => `${r.nick}  ${r.cwd}  (${r.age_s}s)  ${r.pending}📬  ${r.status ?? ''}`).join('\n') };
  },
  async gc(p) {
    bus.gc();
    bus.appendLog({ actor: bus.resolveNickBySession(p.session_id) ?? 'system', action: 'gc' });
    return { code: 0, stdout: 'gc complete' };
  },
```

Append `tailLog` to `scripts/bus-lib.mjs`:

```js
export function tailLog(n = 20) {
  const logDir = join(busRoot(), 'log');
  if (!existsSync(logDir)) return [];
  const files = readdirSync(logDir).filter(f => f.endsWith('.jsonl')).sort();
  let lines = [];
  for (const f of files) lines = lines.concat(readFileSync(join(logDir, f), 'utf8').split('\n').filter(Boolean));
  return lines.slice(-n);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/link-read.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/link.mjs scripts/bus-lib.mjs test/link-read.test.mjs
git commit -m "feat: link.mjs inbox/read/replay/tail/who/gc verbs"
```

---

### Task 15: link.mjs stop-hook / enable-remote stub

**Files:**
- Modify: `scripts/link.mjs`
- Test: `test/link-stophook.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/link-stophook.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('stop-hook sets mode and allowlist', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  const r = await run('stop-hook', { session_id: 'sb', mode: 'autodeliver', from: ['ctrl'] });
  assert.equal(r.code, 0);
  const lib = await import('../scripts/bus-lib.mjs');
  const s = lib.getSession('beta');
  assert.equal(s.stop_hook_mode, 'autodeliver');
  assert.deepEqual(s.autodeliver.from, ['ctrl']);
});

test('stop-hook rejects an invalid mode', async () => {
  const { run } = await import('../scripts/link.mjs');
  await run('join', { nick: 'beta', session_id: 'sb', cwd: '/b' });
  const r = await run('stop-hook', { session_id: 'sb', mode: 'bogus' });
  assert.equal(r.code, 2);
});

test('enable-remote is a v1 stub', async () => {
  const { run } = await import('../scripts/link.mjs');
  const r = await run('enable-remote', { transport: 'relay' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /v1.5/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/link-stophook.test.mjs`
Expected: FAIL — `unknown verb 'stop-hook'`.

- [ ] **Step 3: Implement**

Add to the `handlers` object in `scripts/link.mjs`:

```js
  async ['stop-hook'](p) {
    const nick = bus.resolveNickBySession(p.session_id);
    if (!nick) return { code: 2, stderr: 'not joined' };
    if (!['off', 'notify', 'autodeliver'].includes(p.mode)) {
      return { code: 2, stderr: `mode must be off|notify|autodeliver` };
    }
    const s = bus.getSession(nick);
    s.stop_hook_mode = p.mode;
    if (Array.isArray(p.from)) s.autodeliver.from = p.from.filter(n => n !== nick); // no self-drive
    bus.writeSession(s);
    return { code: 0, stdout: `stop-hook mode = ${p.mode}` };
  },
  async ['enable-remote'](p) {
    return { code: 2, stderr: `transport '${p.transport}' arrives in v1.5. Stay tuned.` };
  },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/link-stophook.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/link.mjs test/link-stophook.test.mjs
git commit -m "feat: link.mjs stop-hook mode + enable-remote stub"
```

---

### Task 16: Hooks (UserPromptSubmit, SessionStart, Stop) + hooks.json

**Files:**
- Create: `scripts/on-prompt-submit.mjs`, `scripts/on-session-start.mjs`, `scripts/on-stop.mjs`
- Create: `hooks/hooks.json`
- Test: `test/hooks.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/hooks.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('UserPromptSubmit drains mail and emits an XML block', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const { onPromptSubmit } = await import('../scripts/on-prompt-submit.mjs');
  lib.ensureDirs();
  lib.registerSession('beta', 'sb', '/b');
  lib.sendEnvelope({ from: 'alpha', to: 'beta', kind: 'message', body: 'hi there' });
  const out = await onPromptSubmit({ session_id: 'sb', cwd: '/b', prompt: 'x' });
  assert.match(out, /<incoming-mail count="1">/);
  assert.match(out, /hi there/);
  assert.equal(lib.countPending('beta'), 0);
});

test('UserPromptSubmit is silent for an unbound session', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const { onPromptSubmit } = await import('../scripts/on-prompt-submit.mjs');
  lib.ensureDirs();
  const out = await onPromptSubmit({ session_id: 'unknown', cwd: '/x', prompt: 'x' });
  assert.equal(out, '');
});

test('SessionStart rebinds a session by cwd after id rotation', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const { onSessionStart } = await import('../scripts/on-session-start.mjs');
  lib.ensureDirs();
  lib.registerSession('beta', 'old-sid', '/b');
  await onSessionStart({ session_id: 'new-sid', cwd: '/b', matcher: 'clear' });
  assert.equal(lib.resolveNickBySession('new-sid'), 'beta');
  assert.equal(lib.resolveNickBySession('old-sid'), null);
});

test('Stop notify mode emits a reminder when mail is pending', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const { onStop } = await import('../scripts/on-stop.mjs');
  lib.ensureDirs();
  lib.registerSession('beta', 'sb', '/b');
  const s = lib.getSession('beta'); s.stop_hook_mode = 'notify'; lib.writeSession(s);
  lib.sendEnvelope({ from: 'a', to: 'beta', kind: 'message', body: 'm' });
  const r = await onStop({ session_id: 'sb', stop_hook_active: false });
  assert.match(r.stdout, /new link messages/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/hooks.test.mjs`
Expected: FAIL — cannot find `scripts/on-prompt-submit.mjs`.

- [ ] **Step 3: Implement the three hooks**

```js
// scripts/on-prompt-submit.mjs
import * as bus from './bus-lib.mjs';

export async function onPromptSubmit(input) {
  const sid = input?.session_id;
  if (!sid) return '';
  const nick = bus.resolveNickBySession(sid);
  if (!nick) return '';
  bus.heartbeat(nick, { humanPrompt: true });
  const envs = bus.drain(nick, 10);
  if (!envs.length) return '';
  for (const e of envs) bus.appendLog({ actor: nick, action: 'drain', msgid: e.id });
  return bus.formatMail(envs);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    try { const out = await onPromptSubmit(obj); if (out) process.stdout.write(out); } catch {}
    process.exit(0); // always 0 — never block Claude Code
  });
}
```

```js
// scripts/on-session-start.mjs
import * as bus from './bus-lib.mjs';

const REBIND_WINDOW_MS = 30 * 60_000;

export async function onSessionStart(input) {
  bus.ensureDirs();
  const sid = input?.session_id, cwd = input?.cwd;
  if (sid && cwd) {
    const candidates = bus.listSessions().filter(s =>
      s.cwd === cwd && Date.now() - new Date(s.last_seen).getTime() <= REBIND_WINDOW_MS);
    if (candidates.length === 1) {
      const s = candidates[0];
      try { /* delete old binding */ if (s.session_id) bus.removeBinding(s.session_id); } catch {}
      bus.setBinding(sid, s.nick);
      s.session_id = sid; s.last_seen = bus.now(); bus.writeSession(s);
    }
  }
  bus.withLock('_reaper', () => bus.reap());
  return '';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    try { await onSessionStart(obj); } catch {}
    process.exit(0);
  });
}
```

```js
// scripts/on-stop.mjs
import * as bus from './bus-lib.mjs';
import { join } from 'node:path';

const AUTODELIVER_WAIT_MS = Number(process.env.LINK_AUTODELIVER_WAIT || 20000);
const RATE_K = 10, RATE_WINDOW_MS = 5 * 60_000, CONSEC_D = 8;

export async function onStop(input) {
  const sid = input?.session_id;
  if (!sid) return { stdout: '' };
  const nick = bus.resolveNickBySession(sid);
  if (!nick) return { stdout: '' };
  const s = bus.getSession(nick);
  if (!s) return { stdout: '' };

  if (s.stop_hook_mode === 'off') return { stdout: '' };

  if (s.stop_hook_mode === 'notify') {
    return { stdout: bus.countPending(nick) > 0
      ? `<system-reminder>You have ${bus.countPending(nick)} new link messages. Run /link inbox to view, or they'll appear on your next prompt.</system-reminder>`
      : '' };
  }

  // autodeliver
  if (input.stop_hook_active) return { stdout: '' };           // recursion guard
  if (s.autodeliver.consecutive >= CONSEC_D) {                 // consecutive cap
    return { stdout: `<system-reminder>Autodeliver paused (hit ${CONSEC_D} turns without a human). Send a prompt to resume.</system-reminder>` };
  }
  s.autodeliver.recent = (s.autodeliver.recent || []).filter(t => Date.now() - t < RATE_WINDOW_MS);
  if (s.autodeliver.recent.length >= RATE_K) {                 // rate limit
    bus.appendLog({ actor: nick, action: 'autodeliver_throttled' });
    return { stdout: '' };
  }
  // listen-poll for allowlisted mail
  const deadline = Date.now() + AUTODELIVER_WAIT_MS;
  let allowed = [];
  while (Date.now() < deadline) {
    const pending = bus.listPending(nick);
    if (pending.length) {
      const envs = pending.map(f => { try { return bus.readEnvelopeFile(join(bus.busRoot(), 'inbox', nick, f)); } catch { return null; } }).filter(Boolean);
      allowed = envs.filter(e => s.autodeliver.from.includes(e.from));
      if (allowed.length) break;
    }
    await new Promise(r => setTimeout(r, 250));
  }
  if (!allowed.length) return { stdout: '' };
  const drained = bus.drainSpecific(nick, allowed.map(e => e.id), 10);
  s.autodeliver.recent.push(Date.now());
  s.autodeliver.consecutive += 1;
  bus.writeSession(s);
  for (const e of drained) bus.appendLog({ actor: nick, action: 'autodeliver', msgid: e.id });
  return { decision: 'block', reason: bus.formatMail(drained), stdout: '' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    let r = { stdout: '' };
    try { r = await onStop(obj); } catch {}
    if (r.decision === 'block') process.stdout.write(JSON.stringify({ decision: 'block', reason: r.reason }));
    else if (r.stdout) process.stdout.write(r.stdout);
    process.exit(0);
  });
}
```

Append `removeBinding` and `drainSpecific` to `scripts/bus-lib.mjs`:

```js
export function removeBinding(sid) { try { unlinkSync(join(busRoot(), 'bindings', sid + '.nick')); } catch {} }

export function drainSpecific(nick, ids, max = 10) {
  mkdirSync(processedDir(nick), { recursive: true });
  const wanted = new Set(ids);
  const out = [];
  for (const f of listPending(nick)) {
    if (out.length >= max) break;
    const id = f.split('-')[0];
    if (!wanted.has(id)) continue;
    const src = join(inboxDir(nick), f);
    let env; try { env = readEnvelopeFile(src); } catch { continue; }
    try { renameSync(src, join(processedDir(nick), env.id + '.json')); } catch { continue; }
    out.push(env);
  }
  writeCount(nick);
  return out;
}
```

Create the hooks manifest:

```json
// hooks/hooks.json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-prompt-submit.mjs\"", "timeout": 5 }] }
    ],
    "SessionStart": [
      { "matcher": "startup|resume|clear", "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-session-start.mjs\"", "timeout": 5 }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"${CLAUDE_PLUGIN_ROOT}/scripts/on-stop.mjs\"", "timeout": 25 }] }
    ]
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/hooks.test.mjs`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/on-prompt-submit.mjs scripts/on-session-start.mjs scripts/on-stop.mjs scripts/bus-lib.mjs hooks/hooks.json test/hooks.test.mjs
git commit -m "feat: UserPromptSubmit/SessionStart/Stop hooks + hooks.json"
```

---

### Task 17: Statusline wrapper + enable/disable-statusline

**Files:**
- Create: `scripts/statusline-link.mjs`
- Modify: `scripts/link.mjs`
- Test: `test/statusline.test.mjs`

- [ ] **Step 1: Write the failing test**

```js
// test/statusline.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'link'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('statusline segment shows nick and mail count', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const { linkSegment } = await import('../scripts/statusline-link.mjs');
  lib.ensureDirs();
  lib.registerSession('beta', 'sb', '/b');
  assert.equal(await linkSegment({ session_id: 'sb' }), ' | link: beta');
  lib.sendEnvelope({ from: 'a', to: 'beta', kind: 'message', body: 'm' });
  assert.equal(await linkSegment({ session_id: 'sb' }), ' | link: beta 📬 1');
});

test('statusline segment is empty for an unbound session', async () => {
  const lib = await import('../scripts/bus-lib.mjs');
  const { linkSegment } = await import('../scripts/statusline-link.mjs');
  lib.ensureDirs();
  assert.equal(await linkSegment({ session_id: 'nope' }), '');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/statusline.test.mjs`
Expected: FAIL — cannot find `scripts/statusline-link.mjs`.

- [ ] **Step 3: Implement**

```js
// scripts/statusline-link.mjs
import * as bus from './bus-lib.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export async function linkSegment(input) {
  const sid = input?.session_id;
  if (!sid) return '';
  const nick = bus.resolveNickBySession(sid);
  if (!nick) return '';
  // prefer the cached count file; fall back to a live scan
  const countFile = join(bus.busRoot(), 'inbox', nick, 'count');
  let count = 0;
  if (existsSync(countFile)) { count = Number(readFileSync(countFile, 'utf8').trim()) || 0; }
  else count = bus.countPending(nick);
  return count > 0 ? ` | link: ${nick} 📬 ${count}` : ` | link: ${nick}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = '';
  process.stdin.on('data', d => (input += d));
  process.stdin.on('end', async () => {
    let obj = {}; try { obj = JSON.parse(input || '{}'); } catch {}
    const cfg = bus.readConfig();
    let original = '';
    if (cfg.original_statusline) {
      try { original = spawnSync(cfg.original_statusline, { input, shell: true, encoding: 'utf8' }).stdout || ''; } catch {}
    }
    let seg = ''; try { seg = await linkSegment(obj); } catch {}
    process.stdout.write(original.replace(/\n$/, '') + seg);
    process.exit(0);
  });
}
```

Add `enable-statusline` / `disable-statusline` handlers to `scripts/link.mjs`. These read/write the user's `~/.claude/settings.json`:

```js
  async ['enable-statusline'](p) {
    const seg = `node "\${CLAUDE_PLUGIN_ROOT}/scripts/statusline-link.mjs"`;
    const r = bus.installStatusline(seg);
    return r.warned
      ? { code: 0, stdout: `statusline enabled. ⚠️ your original statusline uses a \${CLAUDE_*} variable that won't re-expand; its segment may render wrong.` }
      : { code: 0, stdout: 'statusline enabled' };
  },
  async ['disable-statusline'](p) {
    bus.uninstallStatusline();
    return { code: 0, stdout: 'statusline restored' };
  },
```

Append to `scripts/bus-lib.mjs`:

```js
function settingsPath() { return join(dirname(busRoot()), 'settings.json'); }
function readSettings() { const p = settingsPath(); if (!existsSync(p)) return {}; try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return {}; } }
function writeSettings(o) { atomicWriteRetry(settingsPath(), JSON.stringify(o, null, 2)); }

export function installStatusline(linkCommand) {
  const settings = readSettings();
  const current = settings.statusLine?.command ?? null;
  const cfg = readConfig();
  cfg.original_statusline = current; writeConfig(cfg);
  settings.statusLine = { type: 'command', command: linkCommand };
  writeSettings(settings);
  return { warned: typeof current === 'string' && /\$\{CLAUDE_/.test(current) };
}
export function uninstallStatusline() {
  const settings = readSettings();
  const cfg = readConfig();
  if (cfg.original_statusline) settings.statusLine = { type: 'command', command: cfg.original_statusline };
  else delete settings.statusLine;
  writeSettings(settings);
  cfg.original_statusline = null; writeConfig(cfg);
}
```

> Note: `settingsPath()` resolves to `<home>/.claude/settings.json` in production (sibling of the bus root's parent). Tests exercise `linkSegment` only; `installStatusline` is covered by the manual test plan (§T18) because it mutates real settings.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/statusline.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add scripts/statusline-link.mjs scripts/link.mjs scripts/bus-lib.mjs test/statusline.test.mjs
git commit -m "feat: statusline wrapper + enable/disable-statusline"
```

---

### Task 18: Command markdown files

**Files:**
- Create: `commands/link/*.md` (16 files)
- Test: `test/commands.test.mjs`

Each command file instructs Claude to build a JSON payload and pipe it to `link.mjs <verb>` over stdin (per spec §5). The `session_id` comes from the hook environment; commands tell Claude to include it.

- [ ] **Step 1: Write the failing test**

```js
// test/commands.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('all 16 link commands exist and reference link.mjs', () => {
  const dir = new URL('../commands/link/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.md'));
  const expected = ['join','leave','send','handoff','reply','status','who','inbox','read','replay','tail','gc','stop-hook','watch','enable-statusline','disable-statusline','enable-remote'];
  for (const v of expected) assert.ok(files.includes(`${v}.md`), `missing ${v}.md`);
  for (const f of files) {
    const body = readFileSync(new URL(f, dir), 'utf8');
    // every command pipes to link.mjs EXCEPT watch, which starts a /loop (§10.4)
    if (f === 'watch.md') assert.match(body, /\/loop/, 'watch.md should reference /loop');
    else assert.match(body, /link\.mjs/, `${f} should invoke link.mjs`);
  }
});
```

> `expected` lists 17 verbs (the table includes `watch`). `watch` is the only command that does not pipe to `link.mjs` — it starts a `/loop` (§10.4), handled by the branch above.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/commands.test.mjs`
Expected: FAIL — directory `commands/link/` does not exist.

- [ ] **Step 3: Create the command files**

Create each file below — all 17 are given in full (16 verbs that pipe to `link.mjs`, plus `watch` which starts a `/loop`).

`commands/link/join.md`:
```markdown
---
description: Join the link bus under a nickname so other sessions can reach you.
---
The user wants to join the claude-link bus as nickname: $ARGUMENTS

Run this, substituting the nick, the current `session_id`, and `cwd` from the session:
```bash
echo '{"nick":"<nick>","session_id":"<session_id>","cwd":"<cwd>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" join
```
Report the result (or the error) to the user.
```

`commands/link/send.md`:
```markdown
---
description: Send a free-text message to another linked session.
---
Send a message. Arguments: `<to> <message...>` — here: $ARGUMENTS

Build the JSON (do NOT put the message in the shell command line — pipe it as JSON) and run:
```bash
echo '{"session_id":"<session_id>","to":"<to>","body":"<message>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" send
```
The `body` is JSON-encoded, so quoting/special characters are safe. Report the result.
```

`commands/link/handoff.md`:
```markdown
---
description: Hand off a structured task (goal, constraints, files) to another session.
---
Hand off a task. Arguments: `<to> <goal> [--files a,b] [--constraints "..."]` — here: $ARGUMENTS

Build JSON with goal/constraints/files as fields and pipe it:
```bash
echo '{"session_id":"<session_id>","to":"<to>","goal":"<goal>","constraints":"<constraints>","files":["<abs1>","<abs2>"]}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" handoff
```
Files must be absolute paths that exist locally. Report the result.
```

`commands/link/reply.md`:
```markdown
---
description: Reply to a message by its id.
---
Reply to a message. Arguments: `<msgid> <message...>` — here: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","msgid":"<msgid>","body":"<message>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" reply
```
Report the result.
```

`commands/link/status.md`:
```markdown
---
description: Broadcast your current status to other sessions.
---
Set status to: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","text":"<status>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" status
```
```

`commands/link/who.md`:
```markdown
---
description: List live linked sessions.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" who
```
Show the table to the user.
```

`commands/link/inbox.md`:
```markdown
---
description: List pending mail in your inbox.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" inbox
```
```

`commands/link/read.md`:
```markdown
---
description: Read a message by id (moves it out of pending).
---
Read message: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","msgid":"<msgid>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" read
```
If the message references a `body_ref` blob path, read that file to show the full body.
```

`commands/link/replay.md`:
```markdown
---
description: Move a processed message back to pending so it re-appears next prompt.
---
Replay: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","msgid":"<msgid>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" replay
```
```

`commands/link/tail.md`:
```markdown
---
description: Print recent bus log entries.
---
Args: optional `--n <count>` — here: $ARGUMENTS
```bash
echo '{"session_id":"<session_id>","n":20}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" tail
```
```

`commands/link/gc.md`:
```markdown
---
description: Garbage-collect old processed mail, orphan blobs, and stale temp files.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" gc
```
```

`commands/link/leave.md`:
```markdown
---
description: Leave the link bus (deregister this session).
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" leave
```
```

`commands/link/stop-hook.md`:
```markdown
---
description: Set Stop-hook mode (off|notify|autodeliver) for this session.
---
Args: `off|notify|autodeliver [--from a,b]` — here: $ARGUMENTS

For autodeliver, include the sender allowlist in `from`:
```bash
echo '{"session_id":"<session_id>","mode":"<mode>","from":["<nick>"]}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" stop-hook
```
Warn the user that autodeliver lets allowlisted senders drive this session; never combine with --dangerously-skip-permissions unless senders are fully trusted.
```

`commands/link/enable-statusline.md`:
```markdown
---
description: Add the link segment (nick + mail count) to your statusline.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" enable-statusline
```
Relay any warning about ${CLAUDE_*} variables in the original statusline.
```

`commands/link/disable-statusline.md`:
```markdown
---
description: Remove the link segment from your statusline.
---
```bash
echo '{"session_id":"<session_id>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" disable-statusline
```
```

`commands/link/enable-remote.md`:
```markdown
---
description: (v1 stub) Enable a remote transport — arrives in v1.5.
---
Args: `<transport>` — here: $ARGUMENTS
```bash
echo '{"transport":"<transport>"}' | node "${CLAUDE_PLUGIN_ROOT}/scripts/link.mjs" enable-remote
```
This is a stub in v1; relay the "arrives in v1.5" message.
```

`commands/link/watch.md`:
```markdown
---
description: Put this session into daemon-free poll mode (drain + act every interval).
---
Args: optional `--interval <dur>` (default 5m) — here: $ARGUMENTS

Start a loop on THIS session that drains the link inbox and acts on allowlisted commands each interval. Use the loop skill:

Run the equivalent of: `/loop <interval> drain the link inbox for my nick and implement any allowlisted commands, then report`.

Requires `stop-hook autodeliver --from <senders>` to be set for auto-action. Remind the user this session is committed to the loop while active, and that wide intervals + a lean session keep token cost low (see spec §10.4 / §12.1).
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/commands.test.mjs`
Expected: PASS (1 test) — all 17 files present, all but `watch.md` reference `link.mjs`.

- [ ] **Step 5: Commit**

```bash
git add commands/link/ test/commands.test.mjs
git commit -m "feat: /link command markdown files (17 verbs)"
```

---

### Task 19: README, LICENSE, full test sweep

**Files:**
- Create: `README.md`, `LICENSE`
- Test: full suite

- [ ] **Step 1: Run the whole suite (should already pass)**

Run: `node --test`
Expected: PASS — all test files green.

- [ ] **Step 2: Write README and LICENSE**

`README.md` — cover: what it is, install (`/plugin marketplace add … && /plugin install claude-link`), quick start (`/link join`, `/link send`, `/link who`), the three Stop-hook modes, `/link watch`, the daemon-free polling options, token-cost note, and "requires Node.js (ships with Claude Code); no other dependencies; works on macOS/Linux/Windows." Link to the spec.

`LICENSE` — MIT, author Debsnil Samudra, year 2026.

- [ ] **Step 3: Manual cross-OS test checklist**

Add a `docs/superpowers/plans/manual-test-checklist.md` enumerating spec tests T1–T24 to run by hand with two real Claude Code sessions on each OS. (Automated tests cover the library + verbs + hooks; T1–T24 verify real Claude Code integration, statusline mutation, Windows rename, autodeliver, and watch — which can't be unit-tested.)

- [ ] **Step 4: Commit**

```bash
git add README.md LICENSE docs/superpowers/plans/manual-test-checklist.md
git commit -m "docs: README, LICENSE, manual cross-OS test checklist"
```

---

## Final verification

- [ ] Run `node --test` — entire suite green.
- [ ] Confirm zero entries in `package.json` `dependencies`/`devDependencies` (zero-dep invariant).
- [ ] Grep the scripts for forbidden constructs: `grep -rn "flock\|require(\|jq " scripts/` returns nothing.
- [ ] Confirm every hook script ends with `process.exit(0)` on all paths (never blocks Claude Code) — except `on-stop.mjs` which may emit a `block` decision by design.
- [ ] Manually install the plugin locally and run T1 (happy-path send) end-to-end on the dev machine.
