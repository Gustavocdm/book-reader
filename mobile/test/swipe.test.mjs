import test from 'node:test';
import assert from 'node:assert/strict';
import { swipePageDirection } from '../src/swipe.mjs';

test('horizontal gestures change pages, not vertical scroll, text selection or zoom panning', () => {
  assert.equal(swipePageDirection({ dx: -110, dy: 10 }), 1);
  assert.equal(swipePageDirection({ dx: 120, dy: -12 }), -1);
  assert.equal(swipePageDirection({ dx: -40, dy: 0 }), 0);
  assert.equal(swipePageDirection({ dx: -90, dy: 100 }), 0);
  assert.equal(swipePageDirection({ dx: -100, dy: 0, selected: true }), 0);
  assert.equal(swipePageDirection({ dx: -100, dy: 0, zoomed: true }), 0);
  assert.equal(swipePageDirection({ dx: -100, dy: 0, multiTouch: true }), 0);
  assert.equal(swipePageDirection({ dx: -100, dy: 0, scrollDelta: 60 }), 0);
});
