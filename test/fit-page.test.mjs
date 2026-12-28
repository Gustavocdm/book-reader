import test from 'node:test';
import assert from 'node:assert/strict';
import { fitPageScale, renderPageScale } from '../src/fit-page.mjs';

test('encaixa páginas verticais e horizontais sem ultrapassar a área disponível', () => {
  assert.equal(fitPageScale(900, 1200, 700, 800), 2 / 3);
  assert.equal(fitPageScale(1200, 700, 800, 600), 2 / 3);
  assert.equal(fitPageScale(400, 500, 800, 600), 1.2);
  assert.equal(fitPageScale(400, 500, 0, 600), 0);
});

test('páginas pequenas são renderizadas na resolução necessária para ocupar a tela', () => {
  const scale = renderPageScale(271, 365, 2200, 1300);
  assert.ok(scale > 3.5 && scale < 3.6);
  assert.equal(renderPageScale(612, 792, 900, 1200), 1.5);
  assert.equal(renderPageScale(100, 100, 2000, 2000), 6);
});
