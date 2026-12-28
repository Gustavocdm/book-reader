export function resolveNoteAnchor(text, note) {
  const { start, end } = note.anchor || {};
  if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start && end <= text.length) {
    return { start, end };
  }
  if (typeof note.quote !== 'string' || !note.quote) return null;
  const exact = text.indexOf(note.quote);
  if (exact >= 0) return { start: exact, end: exact + note.quote.length };
  const words = note.quote.trim().split(/\s+/);
  const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
  const match = new RegExp(pattern).exec(text);
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}
