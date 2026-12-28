// Ignore gestures, long presses, text selection and PDF links; only a short
// tap on the reading surface changes the navigation controls.
export function isReaderChromeTap({ dx, dy, scrollDelta, duration, multiTouch, selected, interactive }) {
  return !multiTouch && !selected && !interactive
    && duration < 500 && Math.abs(dx) < 12 && Math.abs(dy) < 12
    && Math.abs(scrollDelta) < 3;
}
