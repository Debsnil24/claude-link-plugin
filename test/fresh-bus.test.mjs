import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A bus root that has NEVER been created — the state right after a fresh plugin
// install, before anyone has run /cclink:join.
let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'link-')); process.env.LINK_BUS_ROOT = join(dir, 'never-created'); });
afterEach(() => { delete process.env.LINK_BUS_ROOT; rmSync(dir, { recursive: true, force: true }); });

test('who works on a bus root that does not exist yet', async () => {
  const { run } = await import('../scripts/link.mjs');
  const r = await run('who', { session_id: 'sid-1' });
  assert.equal(r.code, 0, `who crashed: ${r.stderr}`);
  assert.match(r.stdout, /no live sessions/);
});

test('withLock creates its parent directory instead of throwing ENOENT', async () => {
  const bus = await import('../scripts/bus-lib.mjs');
  let ran = false;
  const ok = bus.withLock('_reaper', () => { ran = true; });
  assert.equal(ok, true);
  assert.equal(ran, true);
  assert.equal(existsSync(join(process.env.LINK_BUS_ROOT, 'locks')), true);
});

test('every read-only verb survives a fresh bus', async () => {
  const { run } = await import('../scripts/link.mjs');
  for (const verb of ['who', 'tail', 'gc']) {
    const r = await run(verb, { session_id: 'sid-1' });
    assert.equal(r.code, 0, `${verb} crashed on a fresh bus: ${r.stderr}`);
  }
});
