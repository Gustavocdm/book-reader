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
