export function createJumpHistory() {
  let previousPage = null;
  return {
    get previousPage() { return previousPage; },
    record(from, to) {
      if (from !== to) previousPage = from;
      return previousPage;
    },
    clear() { previousPage = null; }
  };
}
