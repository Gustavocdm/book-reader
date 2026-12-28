export function extractPageText(items) {
  let text = '';
  for (const item of items) {
    if (typeof item.str !== 'string' || !item.str) continue;
    if (text && !/\s$/.test(text) && !/^\s|^[.,;:!?)}\]]/.test(item.str) && !/[(\[{/-]$/.test(text)) text += ' ';
    text += item.str;
    if (item.hasEOL) text += '\n';
  }
  return text.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

export function splitForSpeech(text, limit = 220) {
  let remaining = text.replace(/\s+/g, ' ').trim();
  const chunks = [];
  while (remaining.length > limit) {
    const portion = remaining.slice(0, limit + 1);
    const sentenceEnd = Math.max(...['. ', '? ', '! ', '; '].map((mark) => portion.lastIndexOf(mark) + 1));
    const space = portion.lastIndexOf(' ');
    const end = sentenceEnd > limit / 3 && sentenceEnd <= limit ? sentenceEnd : space > 0 && space <= limit ? space : limit;
    chunks.push(remaining.slice(0, end).trim());
    remaining = remaining.slice(end).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export async function findNarratablePage(pdf, fromPage, maxPages = 15) {
  for (let number = fromPage; number <= Math.min(pdf.numPages, fromPage + maxPages - 1); number++) {
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    const chunks = splitForSpeech(extractPageText(content.items));
    if (chunks.length) return { number, chunks };
  }
  return null;
}
