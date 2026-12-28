export function pageDirectionForKey(event) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  if (event.target?.closest?.('input, textarea, select, [contenteditable], [role="separator"], [role="slider"]')) return 0;
  return event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
}
