import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPdfCover, renderJriCover } from '../src/book-covers.mjs';

test('renders the first PDF page at thumbnail size using ranged reads and releases the document', async () => {
  const reads = [];
  let destroyed = false;
  const source = {
    size: 100000,
    async read(begin, end) {
      reads.push([begin, end]);
      return new Uint8Array(end - begin);
    }
  };
  const pdfjs = {
    PDFDataRangeTransport: class { constructor(size) { assert.equal(size, source.size); } onDataRange() {} },
    getDocument(options) {
      assert.equal(options.disableStream, true);
      assert.equal(options.disableAutoFetch, true);
      return {
        promise: (async () => {
          await options.range.requestDataRange(0, 64);
          return {
            async getPage(number) {
              assert.equal(number, 1);
              return {
                getViewport: ({ scale }) => ({ width: 600 * scale, height: 900 * scale }),
                render({ viewport }) {
                  assert.ok(Math.abs(viewport.width - 226.67) < 0.01);
                  return { promise: Promise.resolve() };
                }
              };
            },
            async destroy() { destroyed = true; }
          };
        })()
      };
    }
  };
  const canvas = {
    getContext: () => ({}),
    toDataURL: (type, quality) => {
      assert.equal(type, 'image/jpeg');
      assert.equal(quality, 0.85);
      return 'data:image/jpeg;base64,test';
    }
  };
  assert.equal(await renderPdfCover(pdfjs, source, canvas), 'data:image/jpeg;base64,test');
  assert.equal(canvas.width, 227);
  assert.equal(canvas.height, 340);
  assert.deepEqual(reads, [[0, 64]]);
  assert.equal(destroyed, true);
});

test('uses the PDF first-page cover embedded in JRI, with a visual fallback for old JRI books', () => {
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({
      fillRect() {}, fillText() {},
      measureText: (text) => ({ width: text.length * 12 })
    }),
    toDataURL: () => 'data:image/png;base64,dGl0bGU='
  };
  const saved = 'data:image/jpeg;base64,Y292ZXI=';
  assert.equal(renderJriCover({ title: 'Livro', cover: saved, sections: [] }, canvas), saved);
  assert.equal(renderJriCover({
    title: 'Livro', sections: [{ blocks: [{ type: 'image', data: 'data:image/png;base64,aW1hZ2U=' }] }]
  }, canvas), 'data:image/png;base64,aW1hZ2U=');
  assert.equal(renderJriCover({
    title: 'Livro sem capa', sections: [{ blocks: [{ type: 'paragraph', text: 'Começo do livro' }] }]
  }, canvas), 'data:image/png;base64,dGl0bGU=');
  assert.equal(canvas.width, 240);
  assert.equal(canvas.height, 340);
});
