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
