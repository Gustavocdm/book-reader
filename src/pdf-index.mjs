export async function destinationPage(pdf, destination) {
  const resolved = typeof destination === 'string' ? await pdf.getDestination(destination) : destination;
  if (!Array.isArray(resolved) || !resolved.length) return null;
  const reference = resolved[0];
  const index = Number.isInteger(reference) ? reference : reference && typeof reference === 'object'
    ? await pdf.getPageIndex(reference) : null;
  return Number.isInteger(index) && index >= 0 && index < pdf.numPages ? index + 1 : null;
}

export function hasIndexHeading(lines) {
  return lines.slice(0, 15).some((line) =>
    /^(?:sum[aá]rio(?: geral)?|[ií]ndice(?: geral)?|contents|table of contents)$/i.test(line.trim()));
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
