export function fitPageScale(pageWidth, pageHeight, availableWidth, availableHeight) {
  if (pageWidth <= 0 || pageHeight <= 0 || availableWidth <= 0 || availableHeight <= 0) return 0;
  return Math.min(1.12, availableWidth / pageWidth, availableHeight / pageHeight);
}
