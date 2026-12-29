import test from 'node:test';
import assert from 'node:assert/strict';
import {
  destinationPage, hasIndexHeading, indexEntryPage,
  printedFolios, inferPrintedPage, resolvePrintedPage, findPdfIndex, findJriIndex
} from '../src/pdf-index.mjs';

test('resolve destinos internos por referência e nome', async () => {
  const pdf = { numPages: 20, getDestination: async () => [{ num: 7 }, { name: 'Fit' }], getPageIndex: async () => 8 };
  assert.equal(await destinationPage(pdf, 'capitulo'), 9);
  assert.equal(await destinationPage(pdf, [0, { name: 'Fit' }]), 1);
  assert.equal(await destinationPage(pdf, [25]), null);
  assert.equal(await destinationPage(pdf, null), null);
});

test('localiza o início do índice, independentemente da página ou de saltos anteriores', async () => {
  const book = { sections: [
    { sourcePage: 1, blocks: [{ text: 'Capa' }] },
    { sourcePage: 2, blocks: [{ text: 'CONTENTS' }, { text: 'Capítulo' }] },
    { sourcePage: 3, blocks: [{ text: 'CONTENTS' }] }
  ] };
  assert.deepEqual(findJriIndex(book), { sourcePage: 2, block: 0 });
  assert.deepEqual(findJriIndex({ ...book, indexSourcePage: 3 }), { sourcePage: 3, block: 0 });
  const pdf = {
    numPages: 4,
    getOutline: async () => [{ title: 'Contents', dest: [1, { name: 'Fit' }] }],
    getPage: async () => { throw new Error('Outline should be used first'); }
  };
  assert.equal(await findPdfIndex(pdf), 2);
  const textPdf = {
    numPages: 3,
    getPage: async (page) => ({
      getTextContent: async () => ({ items: page === 2
        ? [{ str: 'C', transform: [1, 0, 0, 1, 10, 90], height: 10 },
          { str: 'ONTENTS', transform: [1, 0, 0, 1, 20, 90], height: 10 }]
        : [{ str: 'Text', transform: [1, 0, 0, 1, 10, 90], height: 10 }] })
    })
  };
  assert.equal(await findPdfIndex(textPdf), 2);
  assert.equal(await findPdfIndex(textPdf, () => false), null);
});

test('corrige o deslocamento quando a página impressa começa depois da capa', async () => {
  const folios = [[], [1], [2], [3]];
  assert.equal(inferPrintedPage(folios, 1, 4), 2);
  assert.equal(inferPrintedPage(folios, 3, 4), 4);
  assert.equal(inferPrintedPage([[], [1]], 1, 4), null);
  const viewport = {
    height: 400, convertToViewportPoint: (x, y) => [x, 400 - y]
  };
  assert.deepEqual(printedFolios({
    items: [
      { str: '1', transform: [1, 0, 0, 1, 150, 20] },
      { str: '42', transform: [1, 0, 0, 1, 150, 200] }
    ]
  }, viewport, 4), [1]);
  let reads = 0;
  const pdf = {
    numPages: 4,
    getPage: async (page) => {
      reads++;
      return {
        getViewport: () => viewport,
        getTextContent: async () => ({
          items: page === 1 ? [] : [
            { str: String(page - 1), transform: [1, 0, 0, 1, 150, 20] }
          ]
        })
      };
    }
  };
  assert.equal(await resolvePrintedPage(pdf, 1), 2);
  assert.equal(await resolvePrintedPage(pdf, 2), 3);
  assert.equal(reads, 4);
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
