import test from 'node:test';
import assert from 'node:assert/strict';
import { destinationPage, hasIndexHeading, indexEntryPage } from '../src/pdf-index.mjs';

test('resolve destinos internos por referência e nome', async () => {
  const pdf = { numPages: 20, getDestination: async () => [{ num: 7 }, { name: 'Fit' }], getPageIndex: async () => 8 };
  assert.equal(await destinationPage(pdf, 'capitulo'), 9);
  assert.equal(await destinationPage(pdf, [0, { name: 'Fit' }]), 1);
  assert.equal(await destinationPage(pdf, [25]), null);
  assert.equal(await destinationPage(pdf, null), null);
});

test('reconhece índice impresso e respeita rótulos de página do PDF', () => {
  assert.equal(hasIndexHeading(['Capa', 'SUMÁRIO', 'Introdução ...... 7']), true);
  assert.equal(hasIndexHeading(['ÍNDICE GERAL', 'Capítulo 1 ...... 7']), true);
  assert.equal(hasIndexHeading(['Capa', 'Introdução ...... 7']), false);
  assert.equal(indexEntryPage('Introdução ........ 7', 30), 7);
  assert.equal(indexEntryPage('Capítulo final  7', 30, ['i', 'ii', '1', '2', '3', '4', '5', '6', '7']), 9);
  assert.equal(indexEntryPage('Capítulo final  7', 30, ['i', '007']), 2);
  assert.equal(indexEntryPage('Introdução ...... 99', 30), null);
  assert.equal(indexEntryPage('7', 30), null);
});
