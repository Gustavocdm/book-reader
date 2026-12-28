const MAGIC = new TextEncoder().encode('JRI1\n');
const MAX_BYTES = 200 * 1024 * 1024;

export function parseJri(value) {
  if (!value || value.format !== 'entrelinhas-jri' || value.version !== 1 ||
    typeof value.title !== 'string' || !Array.isArray(value.sections) ||
    !value.sections.length || value.sections.length > 10000) {
    throw new Error('Arquivo JRI inválido ou versão não suportada.');
  }
  for (const section of value.sections) {
    if (!Number.isSafeInteger(section.sourcePage) || section.sourcePage < 1 ||
      !Array.isArray(section.blocks) || section.blocks.length > 1000) {
      throw new Error('Conteúdo JRI inválido.');
    }
    for (const block of section.blocks) {
      if (block.type === 'image') {
        if (typeof block.data !== 'string' || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(block.data)) {
          throw new Error('Imagem JRI inválida.');
        }
      } else if (!['paragraph', 'heading'].includes(block.type) || typeof block.text !== 'string') {
        throw new Error('Texto JRI inválido.');
      }
    }
  }
  return value;
}

export async function encodeJri(value) {
  const json = JSON.stringify(parseJri(value));
  const compressed = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const body = new Uint8Array(await new Response(compressed).arrayBuffer());
  const result = new Uint8Array(MAGIC.length + body.length);
  result.set(MAGIC);
  result.set(body, MAGIC.length);
  return result;
}

export async function decodeJri(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > MAX_BYTES || !MAGIC.every((byte, index) => bytes[index] === byte)) {
    throw new Error('Arquivo JRI inválido ou muito grande.');
  }
  const stream = new Blob([bytes.subarray(MAGIC.length)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new Error('Arquivo JRI muito grande.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof TypeError) throw new Error('Arquivo JRI inválido.');
    throw error;
  }
  const json = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { json.set(chunk, offset); offset += chunk.length; }
  try { return parseJri(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json))); }
  catch { throw new Error('Arquivo JRI inválido.'); }
}

function textBlocks(content, viewport) {
  const fragments = content.items
    .filter((item) => typeof item.str === 'string' && item.str.trim() && item.transform)
    .map((item) => {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      return { x, y, height: Math.max(6, Math.abs(item.height) || 12), text: item.str.trim() };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const fragment of fragments) {
    const line = lines.at(-1);
    if (line && Math.abs(line.y - fragment.y) < Math.max(3, fragment.height * .45)) {
      line.parts.push(fragment);
    } else {
      lines.push({ y: fragment.y, height: fragment.height, parts: [fragment] });
    }
  }
  const median = [...lines].map((line) => line.height).sort((a, b) => a - b)[Math.floor(lines.length / 2)] || 12;
  const blocks = [];
  for (const line of lines) {
    const text = line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(' ');
    const heading = line.height > median * 1.35 && text.length < 130;
    const previous = blocks.at(-1);
    if (!heading && previous?.type === 'paragraph' && line.y - previous.lastY < median * 1.7) {
      previous.text += `${previous.text.endsWith('-') ? '' : ' '}${text}`;
      previous.lastY = line.y;
    } else {
      blocks.push({ type: heading ? 'heading' : 'paragraph', text, y: line.y, lastY: line.y });
    }
  }
  return blocks.map(({ lastY, ...block }) => block);
}

function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

function imageBounds(operators, viewport, ops) {
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const boxes = [];
  for (let i = 0; i < operators.fnArray.length; i++) {
    const type = operators.fnArray[i];
    const args = operators.argsArray[i];
    if (type === ops.save) stack.push(matrix);
    else if (type === ops.restore) matrix = stack.pop() || matrix;
    else if (type === ops.transform) matrix = multiply(matrix, args);
    else if (type === ops.paintFormXObjectBegin) {
      stack.push(matrix);
      if (Array.isArray(args?.[0])) matrix = multiply(matrix, args[0]);
    } else if (type === ops.paintFormXObjectEnd) matrix = stack.pop() || matrix;
    else if ([ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageMaskXObject].includes(type)) {
      const points = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) =>
        viewport.convertToViewportPoint(matrix[0] * x + matrix[2] * y + matrix[4],
          matrix[1] * x + matrix[3] * y + matrix[5]));
      const xs = points.map((point) => point[0]);
      const ys = points.map((point) => point[1]);
      const left = Math.max(0, Math.min(...xs));
      const top = Math.max(0, Math.min(...ys));
      const right = Math.min(viewport.width, Math.max(...xs));
      const bottom = Math.min(viewport.height, Math.max(...ys));
      if (right - left >= 40 && bottom - top >= 30 && (right - left) * (bottom - top) > viewport.width * viewport.height * .01) {
        boxes.push({ left, top, right, bottom });
      }
    }
  }
  return boxes.sort((a, b) => a.top - b.top).slice(0, 12);
}

export async function convertPdfToJri(pdfjs, pdf, title, canvasFactory, onProgress = () => {}) {
  const sections = [];
  let textLength = 0;
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const blocks = textBlocks(await page.getTextContent(), viewport);
    textLength += blocks.reduce((sum, block) => sum + block.text.length, 0);
    const boxes = imageBounds(await page.getOperatorList(), viewport, pdfjs.OPS);
    if (boxes.length || !blocks.length) {
      const scale = Math.min(1, 900 / Math.max(viewport.width, viewport.height));
      const preview = page.getViewport({ scale });
      const canvas = canvasFactory();
      canvas.width = Math.ceil(preview.width);
      canvas.height = Math.ceil(preview.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: preview }).promise;
      const images = boxes.length ? boxes : [{ left: 0, top: 0, right: viewport.width, bottom: viewport.height }];
      for (const box of images) {
        const crop = canvasFactory();
        crop.width = Math.max(1, Math.ceil((box.right - box.left) * scale));
        crop.height = Math.max(1, Math.ceil((box.bottom - box.top) * scale));
        const context = crop.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, crop.width, crop.height);
        context.drawImage(canvas, box.left * scale, box.top * scale, crop.width, crop.height,
          0, 0, crop.width, crop.height);
        blocks.push({ type: 'image', data: crop.toDataURL('image/jpeg', .8), y: box.top });
        crop.width = crop.height = 0;
      }
      canvas.width = canvas.height = 0;
    }
    sections.push({ sourcePage: number, blocks: blocks.sort((a, b) => a.y - b.y).map(({ y, ...block }) => block) });
    page.cleanup();
    onProgress(number, pdf.numPages);
  }
  if (!textLength) throw new Error('Este PDF não tem texto selecionável. É necessário OCR antes de converter.');
  return parseJri({ format: 'entrelinhas-jri', version: 1, title, sections });
}
