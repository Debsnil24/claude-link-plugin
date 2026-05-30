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
