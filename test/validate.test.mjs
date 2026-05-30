import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateNick, xmlEscape } from '../scripts/bus-lib.mjs';

test('validateNick accepts valid nicks', () => {
  assert.equal(validateNick('frontend'), 'frontend');
  assert.equal(validateNick('a'), 'a');
  assert.equal(validateNick('a-b-2'), 'a-b-2');
});

test('validateNick rejects invalid nicks', () => {
  for (const bad of ['', 'A', '1abc', 'has space', 'x'.repeat(33), 'under_score']) {
    assert.throws(() => validateNick(bad), /invalid nick/);
  }
});

test('xmlEscape escapes & < > and ordering is correct', () => {
  assert.equal(xmlEscape('a & b < c > d'), 'a &amp; b &lt; c &gt; d');
  assert.equal(xmlEscape('</body>&amp'), '&lt;/body&gt;&amp;amp');
});
