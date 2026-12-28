export function mountJri(view, book, { page = 1, total = 0, onPage = () => {} } = {}) {
  view.replaceChildren();
  view.classList.add('jri-view');
  const flow = document.createElement('div');
  flow.className = 'jri-flow';
  for (const section of book.sections) {
    for (const block of section.blocks) {
      let element;
      if (block.type === 'image') {
        element = document.createElement('img');
        element.src = block.data;
        element.alt = `Ilustração da página ${section.sourcePage}`;
        element.addEventListener('load', () => requestAnimationFrame(measure));
      } else {
        element = document.createElement(block.type === 'heading' ? 'h2' : 'p');
        element.textContent = block.text;
      }
      element.className = `jri-${block.type}`;
      flow.append(element);
    }
  }
  view.append(flow);

  let currentPage = 1;
  let pageCount = 1;
  let initialRatio = total > 0 ? (page - 1) / Math.max(1, total - 1) : 0;
  let disposed = false;
  const observer = new ResizeObserver(() => requestAnimationFrame(measure));

  function measure() {
    if (disposed || !view.clientWidth || !view.clientHeight) return;
    const ratio = initialRatio ?? (currentPage - 1) / Math.max(1, pageCount - 1);
    flow.style.setProperty('--jri-page-width', `${view.clientWidth}px`);
    flow.style.setProperty('--jri-page-height', `${view.clientHeight}px`);
    pageCount = Math.max(1, Math.ceil(view.scrollWidth / view.clientWidth));
    currentPage = Math.min(pageCount, Math.max(1, Math.round(ratio * (pageCount - 1)) + 1));
    view.scrollLeft = (currentPage - 1) * view.clientWidth;
    initialRatio = null;
    onPage(currentPage, pageCount);
  }

  observer.observe(view);
  requestAnimationFrame(measure);
  return {
    get page() { return currentPage; },
    get total() { return pageCount; },
    goTo(target) {
      if (disposed || !Number.isSafeInteger(target) || target < 1 || target > pageCount) return false;
      currentPage = target;
      view.scrollLeft = (target - 1) * view.clientWidth;
      onPage(currentPage, pageCount);
      return true;
    },
    destroy() {
      disposed = true;
      observer.disconnect();
      view.replaceChildren();
      view.classList.remove('jri-view');
    }
  };
}
