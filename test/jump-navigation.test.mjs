import test from 'node:test';
import assert from 'node:assert/strict';
import { createJumpHistory } from '../src/jump-navigation.mjs';

test('voltar ao salto é temporário e aponta para a página de origem', () => {
  const history = createJumpHistory();
  assert.equal(history.previousPage, null);
  history.record(12, 1);
  assert.equal(history.previousPage, 12);
  history.record(1, 1);
  assert.equal(history.previousPage, 12);
  history.record(1, 20);
  assert.equal(history.previousPage, 1);
  history.clear();
  assert.equal(history.previousPage, null);
});
