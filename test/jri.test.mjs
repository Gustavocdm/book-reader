import test from 'node:test';
import assert from 'node:assert/strict';
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { encodeJri, decodeJri, convertPdfToJri } from '../src/jri.mjs';

function pdfBytes(objects) {
  const chunks = [Buffer.from('%PDF-1.4\n')];
  const offsets = [0];
  let size = chunks[0].length;
  for (let index = 0; index < objects.length; index++) {
    offsets.push(size);
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), objects[index], Buffer.from('\nendobj\n')]);
    chunks.push(chunk);
    size += chunk.length;
  }
  const xref = size;
  chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) =>
    `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(chunks));
}

function fakeCanvas() {
  return {
    width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL: (format) => `data:${format};base64,aGVsbG8=`
  };
}

test('JRI files round-trip text and embedded images, reject unsupported files', async () => {
  const book = {
    format: 'entrelinhas-jri', version: 1, title: 'Livro',
    sections: [{ sourcePage: 1, blocks: [
      { type: 'heading', text: 'Capítulo 1' },
      { type: 'paragraph', text: 'Texto que se ajusta à tela.' },
      { type: 'image', data: 'data:image/png;base64,aGVsbG8=' }
    ] }]
  };
  const bytes = await encodeJri(book);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 5)), 'JRI1\n');
  assert.deepEqual(await decodeJri(bytes), book);
  const legacy = { ...book, sections: [{ sourcePage: 1, blocks: [{ type: 'image', data: 'data:image/jpeg;base64,aGVsbG8=' }] }] };
  assert.deepEqual(await decodeJri(await encodeJri(legacy)), legacy);
  await assert.rejects(decodeJri(new TextEncoder().encode('%PDF-1.4')), /inválido/);
  await assert.rejects(encodeJri({ ...book, version: 2 }), /versão/);
  await assert.rejects(encodeJri({ ...book, cover: 'javascript:alert(1)' }), /Imagem/);
  await assert.rejects(encodeJri({ ...book, sections: [{ sourcePage: 1, blocks: [{ type: 'image', data: 'javascript:alert(1)' }] }] }), /Imagem/);
  await assert.rejects(encodeJri({ ...book, sections: [{
    sourcePage: 1, blocks: [{ type: 'paragraph', text: 'bold', runs: [{ text: 'bold', family: 'url(evil)' }] }]
  }] }), /Formatação/);
});

test('keeps bold and italic font runs inside a reflowable paragraph', async () => {
  const page = {
    pageNumber: 1,
    commonObjs: { get: (font) => ({
      normal: { name: 'Helvetica', bold: false, italic: false },
      strong: { name: 'Helvetica-Bold', bold: true, italic: false },
      emphasis: { name: 'Helvetica-Oblique', bold: false, italic: true }
    })[font] },
    getViewport: ({ scale }) => ({
      width: 300 * scale, height: 400 * scale,
      convertToViewportPoint: (x, y) => [x * scale, (400 - y) * scale]
    }),
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    getTextContent: async () => ({ styles: { normal: { fontFamily: 'sans-serif' } }, items: [
      { str: 'A ', fontName: 'normal', transform: [12, 0, 0, 12, 20, 350], height: 12, width: 15 },
      { str: 'bold', fontName: 'strong', transform: [12, 0, 0, 12, 35, 350], height: 12, width: 24 },
      { str: ' and ', fontName: 'normal', transform: [12, 0, 0, 12, 59, 350], height: 12, width: 25 },
      { str: 'italic', fontName: 'emphasis', transform: [12, 0, 0, 12, 84, 350], height: 12, width: 32 }
    ] }),
    render: () => ({ promise: Promise.resolve() }),
    cleanup() {}
  };
  const converted = await convertPdfToJri({ OPS: {} }, { numPages: 1, getPage: async () => page }, 'Fonts', fakeCanvas);
  const paragraph = converted.sections[0].blocks[0];
  assert.equal(paragraph.text, 'A bold and italic');
  assert.deepEqual(paragraph.runs, [
    { text: 'A ', family: 'sans-serif' },
    { text: 'bold', bold: true, family: 'sans-serif' },
    { text: ' and ', family: 'sans-serif' },
    { text: 'italic', italic: true, family: 'sans-serif' }
  ]);
  assert.deepEqual(await decodeJri(await encodeJri(converted)), converted);
});

test('recognizes bold and italic fonts from actual PDF font objects', async () => {
  const drawing = Buffer.from('BT 20 350 Td /F1 12 Tf (Plain ) Tj /F2 12 Tf (bold) Tj /F3 12 Tf ( italic) Tj ET');
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >> /Contents 4 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Length ${drawing.length} >>\nstream\n`), drawing, Buffer.from('\nendstream')]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>')
  ];
  const document = await pdfjs.getDocument({ data: pdfBytes(objects) }).promise;
  try {
    const page = await document.getPage(1);
    page.render = () => ({ promise: Promise.resolve() });
    const converted = await convertPdfToJri(pdfjs, document, 'Fonts', fakeCanvas);
    const runs = converted.sections[0].blocks[0].runs;
    assert.ok(runs.some((run) => run.bold && run.text.includes('bold')));
    assert.ok(runs.some((run) => run.italic && run.text.includes('italic')));
  } finally { await document.destroy(); }
});

test('keeps printed index entries and PDF link destinations in JRI sections', async () => {
  const pages = [
    ['Contents', 'Chapter One ........ 2', 'Linked Chapter'],
    ['First chapter'], ['Second chapter'], ['Linked destination']
  ];
  const pdf = {
    numPages: pages.length,
    getPageLabels: async () => ['i', '1', '2', '3'],
    getPage: async (pageNumber) => ({
      pageNumber,
      getViewport: ({ scale }) => ({
        width: 300 * scale, height: 400 * scale,
        convertToViewportPoint: (x, y) => [x * scale, (400 - y) * scale],
        convertToViewportRectangle: ([x1, y1, x2, y2]) =>
          [x1 * scale, (400 - y1) * scale, x2 * scale, (400 - y2) * scale]
      }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      getTextContent: async () => ({ items: pages[pageNumber - 1].map((str, index) => ({
        str, height: 12, width: str.length * 6,
        transform: [12, 0, 0, 12, 20, 350 - index * 30]
      })) }),
      getAnnotations: async () => pageNumber === 1
        ? [{ subtype: 'Link', dest: [3, { name: 'Fit' }], rect: [20, 275, 200, 305] }]
        : [],
      render: () => ({ promise: Promise.resolve() }),
      cleanup() {}
    })
  };
  const converted = await convertPdfToJri({ OPS: {} }, pdf, 'Index', fakeCanvas);
  assert.deepEqual(converted.sections[0].blocks.map((block) => [block.text, block.targetPage]), [
    ['Contents', undefined],
    ['Chapter One ........ 2', 3],
    ['Linked Chapter', 4]
  ]);
  assert.deepEqual(await decodeJri(await encodeJri(converted)), converted);
});

test('printed index page 1 targets source page 2 when the PDF has an unlabelled cover', async () => {
  const pdf = {
    numPages: 4,
    getPageLabels: async () => null,
    getPage: async (pageNumber) => ({
      pageNumber,
      getViewport: ({ scale }) => ({
        width: 300 * scale, height: 400 * scale,
        convertToViewportPoint: (x, y) => [x * scale, (400 - y) * scale]
      }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      getTextContent: async () => ({ items: (pageNumber === 1
        ? [{ str: 'Contents', y: 350 }, { str: 'Chapter One ...... 1', y: 320 }]
        : [{ str: `Chapter ${pageNumber - 1}`, y: 350 }, { str: String(pageNumber - 1), y: 20 }])
        .map(({ str, y }) => ({
          str, height: 12, width: str.length * 6,
          transform: [12, 0, 0, 12, 20, y]
        })) }),
      render: () => ({ promise: Promise.resolve() }),
      cleanup() {}
    })
  };
  const converted = await convertPdfToJri({ OPS: {} }, pdf, 'Index', fakeCanvas);
  assert.equal(converted.sections[0].blocks[1].targetPage, 2);
  assert.equal(converted.sections[0].blocks[1]._printedPage, undefined);
});

test('preserves distinct subchapter positions on the same PDF page', async () => {
  const pdf = {
    numPages: 2,
    getPage: async (pageNumber) => ({
      pageNumber,
      getViewport: ({ scale }) => ({
        width: 300 * scale, height: 400 * scale,
        convertToViewportPoint: (x, y) => [x * scale, (400 - y) * scale],
        convertToViewportRectangle: ([x1, y1, x2, y2]) =>
          [x1 * scale, (400 - y1) * scale, x2 * scale, (400 - y2) * scale]
      }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      getTextContent: async () => ({ items: (pageNumber === 1
        ? [{ str: 'Contents', y: 350 }, { str: 'First', y: 300 }, { str: 'Second', y: 280 }, { str: 'Not linked', y: 260 }]
        : [{ str: 'Introduction', y: 350 }, { str: 'First', y: 300 }, { str: 'Second', y: 200 }])
        .map(({ str, y }) => ({ str, height: 12, width: 100, transform: [12, 0, 0, 12, 20, y] })) }),
      getAnnotations: async () => pageNumber === 1 ? [
        { subtype: 'Link', dest: [1, { name: 'XYZ' }, 0, 305, null], rect: [20, 285, 120, 310] },
        { subtype: 'Link', dest: [1, { name: 'FitH' }, 205], rect: [20, 265, 120, 290] }
      ] : [],
      render: () => ({ promise: Promise.resolve() }),
      cleanup() {}
    })
  };
  const converted = await convertPdfToJri({ OPS: {} }, pdf, 'Index', fakeCanvas);
  const links = converted.sections[0].blocks.filter((block) => block.targetPage);
  assert.deepEqual(links.map(({ targetPage, targetBlock }) => [targetPage, targetBlock]), [[2, 1], [2, 2]]);
  assert.deepEqual(await decodeJri(await encodeJri(converted)), converted);
});

test('keeps PDF illustrations as images and text outside them as reflowable text', async () => {
  let renders = 0;
  const formats = [];
  const pdfjs = { OPS: {
    save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintInlineImageXObject: 5,
    paintImageMaskXObject: 6, paintImageXObjectRepeat: 7, paintInlineImageXObjectGroup: 8
  } };
  const page = {
    getViewport: ({ scale }) => ({
      width: 600 * scale, height: 800 * scale,
      convertToViewportPoint: (x, y) => [x * scale, (800 - y) * scale]
    }),
    getTextContent: async () => ({ items: [
      { str: 'Um texto', transform: [1, 0, 0, 1, 20, 720], height: 12 },
      { str: 'contínuo', transform: [1, 0, 0, 1, 20, 703], height: 12 },
      { str: 'Camada OCR sobre a imagem', transform: [1, 0, 0, 1, 50, 350], height: 12 }
    ] }),
    getOperatorList: async () => ({
      fnArray: [1, 3, 4, 2, 1, 3, 5, 2],
      argsArray: [[], [200, 0, 0, 150, 40, 250], ['img'], [], [], [20, 0, 0, 20, 400, 300], ['icon'], []]
    }),
    render: () => { renders++; return { promise: Promise.resolve() }; },
    cleanup: () => {}
  };
  const canvasFactory = () => ({
    width: 0, height: 0,
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL: (format) => { formats.push(format); return 'data:image/png;base64,aGVsbG8='; }
  });
  const result = await convertPdfToJri(pdfjs, { numPages: 1, getPage: async () => page }, 'Livro', canvasFactory);
  assert.equal(renders, 1);
  assert.deepEqual(formats, ['image/jpeg', 'image/png', 'image/png']);
  assert.match(result.cover, /^data:image\/png;base64,/);
  assert.deepEqual(result.sections[0].blocks.map((block) => block.type), ['paragraph', 'image', 'image']);
  assert.match(result.sections[0].blocks[0].text, /Um texto contínuo/);
  assert.doesNotMatch(JSON.stringify(result.sections[0].blocks), /Camada OCR/);
  assert.equal(result.sections[0].blocks[1].text, undefined);
});

test('converts image-only scanned PDFs into image-only JRI books, without OCR', async () => {
  const pdfjs = { OPS: { save: 1, restore: 2, transform: 3, paintImageXObject: 4 } };
  const page = {
    getViewport: ({ scale }) => ({
      width: 600 * scale, height: 800 * scale,
      convertToViewportPoint: (x, y) => [x * scale, (800 - y) * scale]
    }),
    getTextContent: async () => ({ items: [] }),
    getOperatorList: async () => ({ fnArray: [1, 3, 4, 2], argsArray: [[], [600, 0, 0, 800, 0, 0], ['scan'], []] }),
    render: () => ({ promise: Promise.resolve() }),
    cleanup: () => {}
  };
  const canvasFactory = () => ({
    width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL: () => 'data:image/png;base64,aGVsbG8='
  });
  const scanned = { ...page, getTextContent: async () => ({ items: [] }) };
  const result = await convertPdfToJri(pdfjs, { numPages: 1, getPage: async () => scanned }, 'Imagem', canvasFactory);
  assert.deepEqual(result.sections[0].blocks.map((block) => block.type), ['image']);
  assert.deepEqual(await decodeJri(await encodeJri(result)), result);
});

test('detects an image XObject in a real PDF.js operator list', async () => {
  const drawing = Buffer.from('q 120 0 0 120 40 80 cm /Im1 Do Q');
  const pixels = Buffer.alloc(20 * 20 * 3, 180);
  const stream = (bytes, attributes = '') => Buffer.concat([
    Buffer.from(`<< /Length ${bytes.length} ${attributes} >>\nstream\n`),
    bytes,
    Buffer.from('\nendstream')
  ]);
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>'),
    stream(drawing),
    stream(pixels, '/Type /XObject /Subtype /Image /Width 20 /Height 20 /ColorSpace /DeviceRGB /BitsPerComponent 8')
  ];
  const document = await pdfjs.getDocument({ data: pdfBytes(objects) }).promise;
  try {
    const page = await document.getPage(1);
    const operators = await page.getOperatorList();
    assert.ok(operators.fnArray.includes(pdfjs.OPS.paintImageXObject));
    page.render = () => ({ promise: Promise.resolve() });
    const converted = await convertPdfToJri(pdfjs, document, 'Ilustração', fakeCanvas);
    assert.deepEqual(converted.sections[0].blocks.map((block) => block.type), ['image']);
  } finally {
    await document.destroy();
  }
});

test('captures a real vector diagram and its labels as an image, not loose text', async () => {
  const drawing = Buffer.from([
    'BT /F1 10 Tf 20 350 Td (Paragraph before.) Tj ET',
    'q 45 160 210 110 re S',
    '55 180 60 45 re S 140 180 65 45 re S',
    'BT /F1 8 Tf 55 283 Td (Browser) Tj ET',
    'BT /F1 8 Tf 65 206 Td (User mode) Tj ET Q',
    'BT /F1 8 Tf 20 130 Td (Figure caption.) Tj ET'
  ].join('\n'));
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Length ${drawing.length} >>\nstream\n`), drawing, Buffer.from('\nendstream')]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  ];
  const document = await pdfjs.getDocument({ data: pdfBytes(objects) }).promise;
  try {
    const page = await document.getPage(1);
    assert.ok((await page.getOperatorList()).fnArray.includes(pdfjs.OPS.constructPath));
    page.render = () => ({ promise: Promise.resolve() });
    const converted = await convertPdfToJri(pdfjs, document, 'Diagramas', fakeCanvas);
    assert.deepEqual(converted.sections[0].blocks.map((block) => block.type), ['paragraph', 'image', 'paragraph']);
    assert.match(converted.sections[0].blocks[0].text, /Paragraph before/);
    assert.match(converted.sections[0].blocks[2].text, /Figure caption/);
    assert.doesNotMatch(JSON.stringify(converted.sections[0].blocks), /Browser|User mode/);
    assert.match(converted.cover, /^data:image\/jpeg;base64,/);
  } finally {
    await document.destroy();
  }
});
