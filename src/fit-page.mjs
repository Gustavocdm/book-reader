export function fitPageScale(pageWidth, pageHeight, availableWidth, availableHeight) {
  if (pageWidth <= 0 || pageHeight <= 0 || availableWidth <= 0 || availableHeight <= 0) return 0;
  return Math.min(availableWidth / pageWidth, availableHeight / pageHeight);
}

export function renderPageScale(pageWidth, pageHeight, availableWidth, availableHeight) {
  return Math.max(1.5, Math.min(6, fitPageScale(pageWidth, pageHeight, availableWidth, availableHeight)));
}
