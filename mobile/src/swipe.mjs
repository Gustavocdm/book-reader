export function swipePageDirection({ dx, dy, scrollDelta = 0, zoomed = false, selected = false, multiTouch = false }) {
  if (zoomed || selected || multiTouch || Math.abs(scrollDelta) > 8) return 0;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}
