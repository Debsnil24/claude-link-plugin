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
  lib.sendEnvelope({ from: 'a', to: 'beta', kind: 'message', body: 'x'.repeat(9000) });
  const id = lib.listPending('beta')[0].split('-')[0];
  lib.drain('beta', 10);
  const proc = join(lib.busRoot(), 'inbox', 'beta', 'processed', id + '.json');
  const old = Date.now() / 1000 - 31 * 86400;
  utimesSync(proc, old, old);
  const orphan = join(lib.busRoot(), 'blobs', 'ORPHAN');
  writeFileSync(orphan, 'junk');
  lib.gc();
  assert.equal(existsSync(proc), false);
  assert.equal(existsSync(orphan), false);
});
