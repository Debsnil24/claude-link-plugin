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
