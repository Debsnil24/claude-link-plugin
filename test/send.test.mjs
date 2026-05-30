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
