import test from 'node:test';
import assert from 'node:assert/strict';
import { pageDirectionForKey } from '../src/reader-keys.mjs';

test('setas horizontais mudam de página sem interferir em edição e atalhos', () => {
  assert.equal(pageDirectionForKey({ key: 'ArrowLeft' }), -1);
  assert.equal(pageDirectionForKey({ key: 'ArrowRight' }), 1);
  assert.equal(pageDirectionForKey({ key: 'ArrowRight', shiftKey: true }), 0);
  assert.equal(pageDirectionForKey({ key: 'ArrowLeft', ctrlKey: true }), 0);
  assert.equal(pageDirectionForKey({ key: 'ArrowLeft', defaultPrevented: true }), 0);
  assert.equal(pageDirectionForKey({ key: 'ArrowRight', target: { closest: () => ({}) } }), 0);
});
