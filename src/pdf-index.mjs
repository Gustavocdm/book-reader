export async function resolveDestination(pdf, destination) {
  const resolved = typeof destination === 'string' ? await pdf.getDestination(destination) : destination;
  if (!Array.isArray(resolved) || !resolved.length) return null;
  const reference = resolved[0];
  const index = Number.isInteger(reference) ? reference : reference && typeof reference === 'object'
    ? await pdf.getPageIndex(reference) : null;
  if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages) return null;
  const kind = resolved[1]?.name;
  let top = kind === 'XYZ' ? resolved[3] : ['FitH', 'FitBH'].includes(kind) ? resolved[2] :
    kind === 'FitR' ? resolved[5] : null;
  if (!Number.isFinite(top)) top = null;
  return { page: index + 1, top };
}

export async function destinationPage(pdf, destination) {
  return (await resolveDestination(pdf, destination))?.page ?? null;
}

export function hasIndexHeading(lines) {
  return lines.slice(0, 15).some((line) =>
    /^(?:s\s*um[aá]rio(?: geral)?|[ií]\s*ndice(?: geral)?|c\s*ontents|table of contents)$/i.test(line.trim()));
}

export function findJriIndex(book) {
  if (book.indexSourcePage) {
    const section = book.sections.find((item) => item.sourcePage === book.indexSourcePage);
    if (section) return { sourcePage: section.sourcePage, block: 0 };
  }
  for (const section of book.sections) {
    const index = section.blocks.findIndex((block) =>
      typeof block.text === 'string' && hasIndexHeading(block.text.split('\n')));
    if (index !== -1) return { sourcePage: section.sourcePage, block: index };
  }
  return null;
}

export async function findOutlineIndex(pdf) {
  const visit = async (items) => {
    for (const item of items || []) {
      if (hasIndexHeading([item.title || '']) && item.dest) {
        const page = await destinationPage(pdf, item.dest);
        if (page !== null) return page;
      }
      const nested = await visit(item.items);
      if (nested !== null) return nested;
    }
    return null;
  };
  return visit(await pdf.getOutline?.());
}

export async function findPdfIndex(pdf, isCurrent = () => true) {
  try {
    const outlinePage = await findOutlineIndex(pdf);
    if (outlinePage !== null) return isCurrent() ? outlinePage : null;
  } catch { /* Some PDFs have no usable outline. Try the page text. */ }
  for (let number = 1; number <= pdf.numPages && isCurrent(); number++) {
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    if (!isCurrent()) return null;
    const lines = [];
    for (const item of content.items) {
      if (typeof item.str !== 'string' || !item.str.trim()) continue;
      const y = item.transform?.[5];
      const previous = lines.at(-1);
      if (previous && Number.isFinite(y) && Number.isFinite(previous.y) &&
          Math.abs(previous.y - y) < Math.max(3, (item.height || 12) * .45)) {
        previous.text += ` ${item.str.trim()}`;
      } else lines.push({ y, text: item.str.trim() });
    }
    if (hasIndexHeading(lines.map((line) => line.text))) return number;
  }
  return null;
}

export function indexEntryPage(line, total, labels = null) {
  const match = /^(.{3,}?)\s*(?:\.{2,}|…+|\s{2,}|\s)(\d{1,4})\s*$/.exec(line.trim());
  if (!match || !/\p{L}/u.test(match[1])) return null;
  const printed = match[2];
  if (labels?.length) {
    const index = labels.findIndex((label) => label === printed || /^\d+$/.test(label) && Number(label) === Number(printed));
    return index >= 0 ? index + 1 : null;
  }
  const page = Number(printed);
  return page >= 1 && page <= total ? page : null;
}

export function printedFolios(content, viewport, total) {
  const numbers = [];
  for (const item of content.items) {
    if (typeof item.str !== 'string' || !item.transform) continue;
    const match = /^\s*(?:page|página)?\s*(\d{1,4})\s*$/i.exec(item.str);
    if (!match) continue;
    const number = Number(match[1]);
    if (number < 1 || number > total) continue;
    const [, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    if (y > viewport.height * .85 || y < viewport.height * .15) numbers.push(number);
  }
  return [...new Set(numbers)];
}

export function inferPrintedPage(folios, printed, total) {
  const votes = new Map();
  for (let index = 0; index < folios.length; index++) {
    for (const number of folios[index] || []) {
      const offset = index + 1 - number;
      if (offset < 0 || printed + offset < 1 || printed + offset > total) continue;
      const vote = votes.get(offset) || { count: 0, consecutive: 0 };
      vote.count++;
      if (folios[index + 1]?.includes(number + 1)) vote.consecutive++;
      votes.set(offset, vote);
    }
  }
  const best = [...votes].sort((a, b) =>
    b[1].consecutive - a[1].consecutive || b[1].count - a[1].count)[0];
  if (!best || (best[1].consecutive < 1 && best[1].count < 3)) return null;
  return printed + best[0];
}

const folioCache = new WeakMap();

export async function resolvePrintedPage(pdf, printed) {
  if (!Number.isSafeInteger(printed) || printed < 1 || printed > pdf.numPages) return null;
  let folios = folioCache.get(pdf);
  if (!folios) {
    folios = [];
    folioCache.set(pdf, folios);
  }
  for (let physical = Math.max(1, printed - 2); physical <= Math.min(pdf.numPages, printed + 16); physical++) {
    if (folios[physical - 1]) continue;
    const page = await pdf.getPage(physical);
    const viewport = page.getViewport({ scale: 1 });
    folios[physical - 1] = printedFolios(await page.getTextContent(), viewport, pdf.numPages);
  }
  return inferPrintedPage(folios, printed, pdf.numPages) ?? printed;
}
