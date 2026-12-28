import test from 'node:test';
import assert from 'node:assert/strict';
import { fitPageScale } from '../src/fit-page.mjs';

test('encaixa páginas verticais e horizontais sem ultrapassar a área disponível', () => {
  assert.equal(fitPageScale(900, 1200, 700, 800), 2 / 3);
  assert.equal(fitPageScale(1200, 700, 800, 600), 2 / 3);
  assert.equal(fitPageScale(400, 500, 800, 600), 1.12);
  assert.equal(fitPageScale(400, 500, 0, 600), 0);
});
