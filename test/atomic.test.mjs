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
