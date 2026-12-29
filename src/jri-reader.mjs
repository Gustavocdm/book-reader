export function appendJriText(element, block, document = globalThis.document) {
  for (const run of block.runs || [{ text: block.text }]) {
    if (!run.bold && !run.italic && !run.family) {
      element.append(document.createTextNode(run.text));
      continue;
    }
    const span = document.createElement('span');
    span.textContent = run.text;
    if (run.bold) span.style.fontWeight = '700';
    if (run.italic) span.style.fontStyle = 'italic';
    if (run.family) span.style.fontFamily = run.family;
    element.append(span);
  }
}

export function reflowPageAt(x, width, total) {
  if (!Number.isFinite(x) || width <= 0) return null;
  return Math.min(total, Math.max(1, Math.floor((x + .01) / width) + 1));
}

export function mountJri(view, book, {
  page = 1, total = 0, onPage = () => {}, onJump = () => {},
  labelForTarget = (target) => `Ir para página ${target}`
} = {}) {
  view.replaceChildren();
  view.classList.add('jri-view');
  const flow = document.createElement('div');
  flow.className = 'jri-flow';
  const sourceMarkers = new Map();
  const blockMarkers = new Map();
  const linkedTargets = new Set(book.sections.flatMap((section) =>
    section.blocks.flatMap((block) => block.targetPage
      ? [`${block.targetPage}:${block.targetBlock ?? 0}`] : [])));
  for (const section of book.sections) {
    let marker;
    const markers = [];
    for (const [index, block] of section.blocks.entries()) {
      let element;
      if (block.type === 'image') {
        element = document.createElement('img');
        element.src = block.data;
        element.alt = `Ilustração da página ${section.sourcePage}`;
        element.addEventListener('load', () => requestAnimationFrame(measure));
      } else {
        element = document.createElement(block.type === 'heading' ? 'h2' : 'p');
        if (block.targetPage) {
          const link = document.createElement('button');
          link.type = 'button';
          link.className = 'jri-index-link';
          link.setAttribute('aria-label', labelForTarget(block.targetPage));
          appendJriText(link, block);
          link.addEventListener('click', () => {
            const target = pageForSource(block.targetPage, block.targetBlock);
            if (target !== null) onJump(target, block.targetPage);
          });
          element.append(link);
        } else appendJriText(element, block);
      }
      element.className = `jri-${block.type}`;
      if (block.runs && block.type === 'heading') element.classList.add('jri-styled-heading');
      if (linkedTargets.has(`${section.sourcePage}:${index}`) &&
        !(section === book.sections[0] && index === 0))
        element.classList.add('jri-target-start');
      marker ||= element;
      markers.push(element);
      flow.append(element);
    }
    if (!marker) {
      marker = document.createElement('span');
      marker.className = 'jri-section-marker';
      if (linkedTargets.has(`${section.sourcePage}:0`) && section !== book.sections[0])
        marker.classList.add('jri-target-start');
      flow.append(marker);
    }
    sourceMarkers.set(section.sourcePage, marker);
    blockMarkers.set(section.sourcePage, markers);
  }
  view.append(flow);

  let currentPage = 1;
  let pageCount = 1;
  let initialRatio = total > 0 ? (page - 1) / Math.max(1, total - 1) : 0;
  let disposed = false;
  const observer = new ResizeObserver(() => requestAnimationFrame(measure));

  function pageForSource(sourcePage, blockIndex) {
    const marker = (blockIndex === undefined ? null : blockMarkers.get(sourcePage)?.[blockIndex]) ||
      sourceMarkers.get(sourcePage);
    if (!marker || !view.clientWidth) return null;
    const rect = marker.getClientRects()[0];
    if (!rect) return null;
    const x = rect.left - view.getBoundingClientRect().left + view.scrollLeft;
    return reflowPageAt(x, view.clientWidth, pageCount);
  }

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
    pageForSource,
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
