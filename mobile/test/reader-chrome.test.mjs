import test from 'node:test';
import assert from 'node:assert/strict';
import { isReaderChromeTap } from '../src/reader-chrome.mjs';

test('only short stationary taps on the page toggle the reader controls', () => {
  const tap = { dx: 0, dy: 0, scrollDelta: 0, duration: 120, multiTouch: false, selected: false, interactive: false };
  assert.equal(isReaderChromeTap(tap), true);
  assert.equal(isReaderChromeTap({ ...tap, dx: 90 }), false);
  assert.equal(isReaderChromeTap({ ...tap, dy: 20 }), false);
  assert.equal(isReaderChromeTap({ ...tap, scrollDelta: 6 }), false);
  assert.equal(isReaderChromeTap({ ...tap, duration: 800 }), false);
  assert.equal(isReaderChromeTap({ ...tap, multiTouch: true }), false);
  assert.equal(isReaderChromeTap({ ...tap, selected: true }), false);
  assert.equal(isReaderChromeTap({ ...tap, interactive: true }), false);
});
