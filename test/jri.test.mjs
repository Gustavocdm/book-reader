import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeJri, decodeJri, convertPdfToJri } from '../src/jri.mjs';

test('JRI files round-trip text and embedded images, reject unsupported files', async () => {
  const book = {
    format: 'entrelinhas-jri', version: 1, title: 'Livro',
    sections: [{ sourcePage: 1, blocks: [
      { type: 'heading', text: 'Capítulo 1' },
      { type: 'paragraph', text: 'Texto que se ajusta à tela.' },
      { type: 'image', data: 'data:image/jpeg;base64,aGVsbG8=' }
    ] }]
  };
  const bytes = await encodeJri(book);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 5)), 'JRI1\n');
  assert.deepEqual(await decodeJri(bytes), book);
  await assert.rejects(decodeJri(new TextEncoder().encode('%PDF-1.4')), /inválido/);
  await assert.rejects(encodeJri({ ...book, version: 2 }), /versão/);
  await assert.rejects(encodeJri({ ...book, sections: [{ sourcePage: 1, blocks: [{ type: 'image', data: 'javascript:alert(1)' }] }] }), /Imagem/);
});

test('converts selectable text and cropped raster illustrations, but not image-only PDFs', async () => {
  let renders = 0;
  const pdfjs = { OPS: { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintInlineImageXObject: 5, paintImageMaskXObject: 6 } };
  const page = {
    getViewport: ({ scale }) => ({
      width: 600 * scale, height: 800 * scale,
      convertToViewportPoint: (x, y) => [x * scale, (800 - y) * scale]
    }),
    getTextContent: async () => ({ items: [
      { str: 'Um texto', transform: [1, 0, 0, 1, 20, 720], height: 12 },
      { str: 'contínuo', transform: [1, 0, 0, 1, 20, 703], height: 12 }
    ] }),
    getOperatorList: async () => ({
      fnArray: [1, 3, 4, 2],
      argsArray: [[], [200, 0, 0, 150, 40, 400], ['img'], []]
    }),
    render: () => { renders++; return { promise: Promise.resolve() }; },
    cleanup: () => {}
  };
  const canvasFactory = () => ({
    width: 0, height: 0,
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL: () => 'data:image/jpeg;base64,aGVsbG8='
  });
  const result = await convertPdfToJri(pdfjs, { numPages: 1, getPage: async () => page }, 'Livro', canvasFactory);
  assert.equal(renders, 1);
  assert.deepEqual(result.sections[0].blocks.map((block) => block.type), ['paragraph', 'image']);
  assert.match(result.sections[0].blocks[0].text, /Um texto contínuo/);
  const scanned = { ...page, getTextContent: async () => ({ items: [] }) };
  await assert.rejects(convertPdfToJri(pdfjs, { numPages: 1, getPage: async () => scanned }, 'Imagem', canvasFactory), /OCR/);
});
