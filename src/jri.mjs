const MAGIC = new TextEncoder().encode('JRI1\n');
const MAX_BYTES = 200 * 1024 * 1024;

export function parseJri(value) {
  if (!value || value.format !== 'entrelinhas-jri' || value.version !== 1 ||
    typeof value.title !== 'string' || !Array.isArray(value.sections) ||
    !value.sections.length || value.sections.length > 10000) {
    throw new Error('Arquivo JRI inválido ou versão não suportada.');
  }
  if (value.cover !== undefined && (typeof value.cover !== 'string' ||
    !/^data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/=]+$/.test(value.cover))) {
    throw new Error('Imagem JRI inválida.');
  }
  for (const section of value.sections) {
    if (!Number.isSafeInteger(section.sourcePage) || section.sourcePage < 1 ||
      !Array.isArray(section.blocks) || section.blocks.length > 1000) {
      throw new Error('Conteúdo JRI inválido.');
    }
    for (const block of section.blocks) {
      if (block.type === 'image') {
        if (typeof block.data !== 'string' || !/^data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/=]+$/.test(block.data)) {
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

function textBlocks(content, viewport, images = []) {
  const fragments = content.items
    .filter((item) => typeof item.str === 'string' && item.str.trim() && item.transform)
    .map((item) => {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      return { x, y, height: Math.max(6, Math.abs(item.height) || 12), text: item.str.trim() };
    })
    // Text painted over a PDF image (for example, an OCR layer on a scan)
    // belongs to that image. Keep the pictured words only in the image block.
    .filter((item) => !images.some((box) =>
      item.x >= box.left && item.x <= box.right &&
      item.y >= box.top && item.y - item.height <= box.bottom))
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

function pageBox(matrix, rect, viewport) {
  const points = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[0], rect[3]], [rect[2], rect[3]]]
    .map(([x, y]) => viewport.convertToViewportPoint(
      matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]));
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    left: Math.max(0, Math.min(...xs)), top: Math.max(0, Math.min(...ys)),
    right: Math.min(viewport.width, Math.max(...xs)), bottom: Math.min(viewport.height, Math.max(...ys))
  };
}

function joinedBox(a, b) {
  return {
    left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom)
  };
}

function overlaps(a, b, gap = 0) {
  return a.left <= b.right + gap && b.left <= a.right + gap &&
    a.top <= b.bottom + gap && b.top <= a.bottom + gap;
}

function imageBounds(operators, viewport, ops) {
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const boxes = [];
  const addImage = (transform) => {
    const combined = multiply(matrix, transform);
    const { left, top, right, bottom } = pageBox(combined, [0, 0, 1, 1], viewport);
    if (right - left < 8 || bottom - top < 8 ||
      boxes.some((box) => Math.abs(box.left - left) < 1 && Math.abs(box.top - top) < 1 &&
        Math.abs(box.right - right) < 1 && Math.abs(box.bottom - bottom) < 1)) return;
    boxes.push({ left, top, right, bottom });
  };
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
    else if ([ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageMaskXObject].includes(type))
      addImage([1, 0, 0, 1, 0, 0]);
    else if (type === ops.paintImageXObjectRepeat) {
      const [, scaleX, scaleY, positions] = args;
      if (positions) for (let j = 0; j < positions.length; j += 2)
        addImage([scaleX, 0, 0, scaleY, positions[j], positions[j + 1]]);
    } else if (type === ops.paintImageMaskXObjectRepeat) {
      const [, scaleX, skewX, skewY, scaleY, positions] = args;
      if (positions) for (let j = 0; j < positions.length; j += 2)
        addImage([scaleX, skewX, skewY, scaleY, positions[j], positions[j + 1]]);
    } else if (type === ops.paintInlineImageXObjectGroup) {
      for (const image of args?.[1] || []) addImage(image.transform);
    } else if (type === ops.paintImageMaskXObjectGroup) {
      for (const image of args?.[0] || []) addImage(image.transform);
    }
  }
  return boxes.sort((a, b) => a.top - b.top);
}

function vectorBounds(operators, viewport, ops) {
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const paths = [];
  let pending = null;
  const paints = new Set([
    ops.stroke, ops.closeStroke, ops.fill, ops.eoFill, ops.fillStroke,
    ops.eoFillStroke, ops.closeFillStroke, ops.closeEOFillStroke
  ]);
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
    else if (type === ops.constructPath && args?.[2]?.every(Number.isFinite)) {
      const box = pageBox(matrix, args[2], viewport);
      pending = pending ? joinedBox(pending, box) : box;
    } else if (paints.has(type) && pending) {
      if (pending.right >= pending.left && pending.bottom >= pending.top) paths.push({
        left: Math.max(0, pending.left - 1), top: Math.max(0, pending.top - 1),
        right: Math.min(viewport.width, pending.right + 1),
        bottom: Math.min(viewport.height, pending.bottom + 1)
      });
      pending = null;
    } else if (type === ops.endPath) pending = null;
  }
  // Connected vector paths form a figure, unlike isolated underlines or rules.
  const groups = [];
  for (const box of paths) {
    const touching = groups.filter((group) => overlaps(group.box, box, 12));
    const group = { box, count: 1 };
    for (const neighbor of touching) {
      group.box = joinedBox(group.box, neighbor.box);
      group.count += neighbor.count;
      groups.splice(groups.indexOf(neighbor), 1);
    }
    groups.push(group);
  }
  // A long stroke across the text is not a diagram. Ignore solitary page-wide
  // backgrounds too; they should not turn an entire text page into a picture.
  return groups.filter(({ box, count }) => {
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    return width >= viewport.width * .18 && height >= viewport.height * .07 &&
      !(count === 1 && width > viewport.width * .85 && height > viewport.height * .85);
  }).map(({ box }) => ({
    left: Math.max(0, box.left - 12), top: Math.max(0, box.top - 28),
    right: Math.min(viewport.width, box.right + 12),
    bottom: Math.min(viewport.height, box.bottom + 10)
  }));
}

function illustrationBounds(operators, viewport, ops) {
  const images = imageBounds(operators, viewport, ops);
  for (const vector of vectorBounds(operators, viewport, ops)) {
    // Don't duplicate strokes drawn on top of an already captured bitmap.
    if (images.some((image) => overlaps(image, vector) &&
      image.left <= vector.left && image.top <= vector.top &&
      image.right >= vector.right && image.bottom >= vector.bottom)) continue;
    images.push(vector);
  }
  return images.sort((a, b) => a.top - b.top);
}

export async function convertPdfToJri(pdfjs, pdf, title, canvasFactory, onProgress = () => {}) {
  const sections = [];
  let cover;
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const boxes = illustrationBounds(await page.getOperatorList(), viewport, pdfjs.OPS);
    const blocks = textBlocks(await page.getTextContent(), viewport, boxes);
    if (boxes.length || !blocks.length || number === 1) {
      // Keep illustrations as pictures, not OCR text or low-resolution thumbnails.
      const scale = boxes.length || !blocks.length
        ? Math.min(2, 2400 / Math.max(viewport.width, viewport.height))
        : Math.min(1, 240 / viewport.width, 340 / viewport.height);
      const preview = page.getViewport({ scale });
      const canvas = canvasFactory();
      canvas.width = Math.ceil(preview.width);
      canvas.height = Math.ceil(preview.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: preview }).promise;
      if (number === 1) {
        const thumbnail = canvasFactory();
        const fit = Math.min(1, 240 / canvas.width, 340 / canvas.height);
        thumbnail.width = Math.max(1, Math.round(canvas.width * fit));
        thumbnail.height = Math.max(1, Math.round(canvas.height * fit));
        thumbnail.getContext('2d').drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
        cover = thumbnail.toDataURL('image/jpeg', .85);
        thumbnail.width = thumbnail.height = 0;
      }
      const images = boxes.length ? boxes : blocks.length ? [] :
        [{ left: 0, top: 0, right: viewport.width, bottom: viewport.height }];
      for (const box of images) {
        const crop = canvasFactory();
        crop.width = Math.max(1, Math.ceil((box.right - box.left) * scale));
        crop.height = Math.max(1, Math.ceil((box.bottom - box.top) * scale));
        const context = crop.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, crop.width, crop.height);
        context.drawImage(canvas, box.left * scale, box.top * scale, crop.width, crop.height,
          0, 0, crop.width, crop.height);
        blocks.push({ type: 'image', data: crop.toDataURL('image/png'), y: box.top });
        crop.width = crop.height = 0;
      }
      canvas.width = canvas.height = 0;
    }
    sections.push({ sourcePage: number, blocks: blocks.sort((a, b) => a.y - b.y).map(({ y, ...block }) => block) });
    page.cleanup();
    onProgress(number, pdf.numPages);
  }
  return parseJri({ format: 'entrelinhas-jri', version: 1, title, cover, sections });
}
