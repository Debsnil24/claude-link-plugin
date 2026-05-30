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
