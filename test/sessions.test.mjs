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
