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
