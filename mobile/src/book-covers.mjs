import { createRangeTransport } from './pdf-source.mjs';

export async function renderPdfCover(pdfjs, source, canvas) {
  const task = pdfjs.getDocument({
    range: createRangeTransport(pdfjs, source),
    disableStream: true,
    disableAutoFetch: true
  });
  let document;
  try {
    document = await task.promise;
    const page = await document.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1, 240 / natural.width, 340 / natural.height) });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    if (document) await document.destroy();
    else await task.destroy();
  }
}

export function renderJriCover(jri, canvas) {
  if (jri.cover) return jri.cover;
  const first = jri.sections[0]?.blocks || [];
  if (first.length && first.every((block) => block.type === 'image')) return first[0].data;
  canvas.width = 240;
  canvas.height = 340;
  const context = canvas.getContext('2d');
  context.fillStyle = '#e8eee3';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#536c51';
  context.font = 'bold 22px Georgia, serif';
  const words = jri.title.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && context.measureText(candidate).width > 196) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  lines.slice(0, 8).forEach((text, index) => context.fillText(text, 22, 95 + index * 29, 196));
  return canvas.toDataURL('image/png');
}
