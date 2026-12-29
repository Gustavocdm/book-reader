import * as pdfjs from '../node_modules/pdfjs-dist/build/pdf.mjs';
import { toggleCategory, selectSidebarCategory, filterBooks } from './category-filter.mjs';
import { translate } from './translations.mjs';
import { findNarratablePage } from './audiobook.mjs';
import { resolveNoteAnchor } from './note-anchors.mjs';
import { createJumpHistory } from './jump-navigation.mjs';
import { pageDirectionForKey } from './reader-keys.mjs';
import { fitPageScale, renderPageScale } from './fit-page.mjs';
import { destinationPage, hasIndexHeading, indexEntryPage, resolvePrintedPage, findPdfIndex, findJriIndex } from './pdf-index.mjs';
import { convertPdfToJri, decodeJri, encodeJri } from './jri.mjs';
import { mountJri } from './jri-reader.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.mjs';
const $ = (selector) => document.querySelector(selector);
let library = { books: [], folder: null, categories: [] };
let selectedBook = null;
let pdf = null;
let jriReader = null;
let pageNumber = 1;
let renderVersion = 0;
let libraryVersion = 0;
let currentBook = null;
let progressWrite = Promise.resolve();
let readerSession = null;
let sessionWrite = Promise.resolve();
const activeCategories = new Set();
let renderedCategoryIds = '';
let expandedSidebarCategory = null;
let detailBookId = null;
let detailVersion = 0;
let draggedBookId = null;
let pendingMove = null;
const collapsedCategories = new Set();
let contextMenu = null;
const previewCache = new Map();
const previewQueue = [];
let activePreviews = 0;
const maxActivePreviews = 2;
let language = 'pt';
let preferences = { language: 'pt', startupMode: 'fullscreen', theme: 'light' };
const t = (key, params) => translate(key, language, params);
const dateLocale = () => language === 'pt' ? 'pt-BR' : 'en-US';
let audioState = 'stopped';
let audioToken = 0;
let audioFoundText = false;
let audioStatusKey = 'Pronto para ouvir.';
let textLayerTask = null;
let pendingNote = null;
let sidebarNotesVersion = 0;
let currentNotes = [];
let hoveredNotePin = null;
let viewedNote = null;
let sidebarNoteMenuSelection = null;
const jumpHistory = createJumpHistory();
let jriIndex = null;
let pdfIndexSearch = null;
let readerFit = 1;

function updateAudioUi() {
  const supported = !!(window.speechSynthesis && window.SpeechSynthesisUtterance);
  $('#audio-play').textContent = t(audioState === 'paused' ? 'Continuar' : audioState === 'playing' ? 'Pausar' : 'Reproduzir');
  $('#audio-play').disabled = !pdf || !supported || audioState === 'loading';
  $('#audio-stop').disabled = audioState === 'stopped';
  $('#audio-status').textContent = t(supported ? audioStatusKey : 'Narração não disponível neste sistema.', { page: pageNumber });
}

function refreshVoices() {
  if (!window.speechSynthesis) return;
  const select = $('#audio-voice');
  const selected = select.value || localStorage.getItem('entrelinhas:audio-voice') || '';
  const defaultVoice = new Option(t('Voz padrão do sistema'), '');
  select.replaceChildren(defaultVoice);
  for (const voice of window.speechSynthesis.getVoices()) {
    select.add(new Option(`${voice.name} (${voice.lang})`, voice.voiceURI));
  }
  select.value = Array.from(select.options).some((option) => option.value === selected) ? selected : '';
}

function applyLanguage(value) {
  language = value;
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : 'en';
  for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
  for (const attribute of ['title', 'placeholder', 'aria-label']) {
    const key = `i18n${attribute.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}`;
    for (const element of document.querySelectorAll(`[data-i18n-${attribute}]`)) element.setAttribute(attribute, t(element.dataset[key]));
  }
  renderedCategoryIds = '';
  renderLibrary(library);
  refreshVoices();
  updateAudioUi();
  if (currentBook && !$('#reader-view').hidden) {
    updateBookSidebarProgress();
    loadBookSidebarNotes(currentBook.id);
    updateJumpBackUi();
  }
}

function closeDialog(dialog) {
  if (!dialog.open || dialog.classList.contains('is-closing')) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dialog.close();
    syncSessionActivity();
    return;
  }
  dialog.classList.add('is-closing');
  let timeout;
  const finish = () => {
    clearTimeout(timeout);
    dialog.removeEventListener('animationend', onAnimationEnd);
    dialog.close();
    dialog.classList.remove('is-closing');
    syncSessionActivity();
  };
  const onAnimationEnd = (event) => {
    if (event.target === dialog && !event.pseudoElement) finish();
  };
  dialog.addEventListener('animationend', onAnimationEnd);
  timeout = setTimeout(finish, 350);
}

function openSettings() {
  const dialog = $('#settings-dialog');
  if (dialog.open) return;
  $('#settings-folder-path').textContent = library.folder || t('Nenhuma pasta selecionada');
  $('#settings-error').hidden = true;
  for (const [name, value] of [['app-language', preferences.language], ['startup-mode', preferences.startupMode], ['app-theme', preferences.theme]]) {
    const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (input) input.checked = true;
  }
  selectSettingsTab('library');
  dialog.showModal();
  syncSessionActivity();
}

function selectSettingsTab(tabName) {
  for (const button of document.querySelectorAll('.settings-tab')) {
    const selected = button.id === `tab-${tabName}`;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
  }
}

document.querySelectorAll('dialog').forEach((dialog) => {
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog(dialog);
  });
});
window.library.onOpenSettings(openSettings);
const sidebarResizer = $('#sidebar-resizer');
const sidebar = $('.sidebar');
const sidebarMinWidth = 180;
const sidebarStorageKey = 'entrelinhas:sidebar-width';

function sidebarMaxWidth() {
  return Math.max(sidebarMinWidth, Math.floor(window.innerWidth * 0.4) - sidebarResizer.offsetWidth);
}

function setSidebarWidth(width, persist = true) {
  const clamped = Math.max(sidebarMinWidth, Math.min(sidebarMaxWidth(), width));
  document.documentElement.style.setProperty('--sidebar-width', `${clamped}px`);
  sidebarResizer.setAttribute('aria-valuemin', String(sidebarMinWidth));
  sidebarResizer.setAttribute('aria-valuemax', String(sidebarMaxWidth()));
  sidebarResizer.setAttribute('aria-valuenow', String(clamped));
  if (persist) localStorage.setItem(sidebarStorageKey, String(clamped));
}

const savedSidebarWidth = Number(localStorage.getItem(sidebarStorageKey));
setSidebarWidth(Number.isFinite(savedSidebarWidth) && savedSidebarWidth > 0 ? savedSidebarWidth : 242, false);
sidebarResizer.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  sidebarResizer.setPointerCapture(event.pointerId);
  document.body.classList.add('resizing-sidebar');
});
sidebarResizer.addEventListener('pointermove', (event) => {
  if (sidebarResizer.hasPointerCapture(event.pointerId)) setSidebarWidth(event.clientX);
});
function endSidebarResize() {
  document.body.classList.remove('resizing-sidebar');
}
sidebarResizer.addEventListener('pointerup', endSidebarResize);
sidebarResizer.addEventListener('pointercancel', endSidebarResize);
sidebarResizer.addEventListener('lostpointercapture', endSidebarResize);
sidebarResizer.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const step = event.shiftKey ? 30 : 10;
  setSidebarWidth(sidebar.getBoundingClientRect().width + (event.key === 'ArrowRight' ? step : -step));
});
window.addEventListener('resize', () => setSidebarWidth(sidebar.getBoundingClientRect().width, false));

function runPreviewQueue() {
  while (activePreviews < maxActivePreviews && previewQueue.length) {
    const job = previewQueue.shift();
    activePreviews++;
    loadPreview(job.book).then(job.resolve, job.reject).finally(() => {
      activePreviews--;
      runPreviewQueue();
    });
  }
}

function getPreview(book) {
  if (!previewCache.has(book.id)) {
    const promise = new Promise((resolve, reject) => {
      previewQueue.push({ book, resolve, reject });
      runPreviewQueue();
    });
    previewCache.set(book.id, promise);
    promise.catch(() => {
      if (previewCache.get(book.id) === promise) previewCache.delete(book.id);
    });
  }
  return previewCache.get(book.id);
}

async function loadPreview(book) {
  if (book.format === 'jri') {
    const converted = await decodeJri(await window.library.readBook(book.id));
    return {
      total: book.progress?.total,
      image: converted.cover || converted.sections[0]?.blocks.find((block) => block.type === 'image')?.data
    };
  }
  let document;
  try {
    const data = await window.library.readBook(book.id);
    document = await pdfjs.getDocument({ data }).promise;
    const page = await document.getPage(1);
    const original = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1, 240 / original.width, 340 / original.height) });
    const canvas = window.document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return { total: document.numPages, image: canvas.toDataURL('image/png') };
  } finally {
    if (document) await document.destroy();
  }
}

function closeContextMenu() {
  if (contextMenu) contextMenu.remove();
  contextMenu = null;
}

function showError(error) {
  $('#message').textContent = error.message || t('Ocorreu um erro. Tente novamente.');
  $('#message').hidden = false;
}

function queueSession(operation) {
  sessionWrite = sessionWrite.catch(() => {}).then(operation);
  sessionWrite.catch((error) => {
    console.error('Não foi possível registrar a sessão:', error);
    if (!$('#reader-view').hidden) {
      $('#reader-error').textContent = t('Não foi possível registrar a sessão de leitura. {error}', { error: error.message || '' });
      $('#reader-error').hidden = false;
    }
  });
}

function recordSessionPage(bookId, page, total, opened) {
  if (opened) {
    const session = { bookId, id: null, active: document.hasFocus() && !document.hidden };
    readerSession = session;
    queueSession(async () => { session.id = await window.library.startSession(bookId, page, total, session.active); });
  } else if (readerSession?.bookId === bookId) {
    const session = readerSession;
    queueSession(() => session.id ? window.library.visitPage(bookId, session.id, page) : undefined);
  }
}

function syncSessionActivity() {
  const session = readerSession;
  if (!session) return;
  const active = !$('#reader-view').hidden && !document.hidden && document.hasFocus() && !document.querySelector('dialog[open]');
  if (session.active === active) return;
  session.active = active;
  queueSession(() => session.id ? window.library.sessionActivity(session.bookId, session.id, active) : undefined);
}

function stopReadingSession() {
  const session = readerSession;
  readerSession = null;
  if (session) queueSession(() => session.id ? window.library.endSession(session.bookId, session.id) : undefined);
}

window.addEventListener('focus', syncSessionActivity);
window.addEventListener('blur', syncSessionActivity);
document.addEventListener('visibilitychange', syncSessionActivity);
setInterval(() => {
  const session = readerSession;
  if (session?.active) queueSession(() => session.id ? window.library.sessionPulse(session.bookId, session.id) : undefined);
}, 15000);

async function refresh() {
  try { renderLibrary(await window.library.list()); } catch (error) { showError(error); }
}

async function chooseFolder() {
  try {
    const data = await window.library.chooseFolder();
    if (data.folder !== library.folder) previewCache.clear();
    renderLibrary(data);
  } catch (error) { showError(error); }
}

function renderLibrary(data) {
  closeContextMenu();
  library = data;
  const version = ++libraryVersion;
  for (const id of activeCategories) {
    if (!data.categories.some((category) => category.id === id)) activeCategories.delete(id);
  }
  if (expandedSidebarCategory && !activeCategories.has(expandedSidebarCategory)) expandedSidebarCategory = null;
  const categoryIds = JSON.stringify(data.categories.map((category) => [category.id, category.name]));
  if (categoryIds !== renderedCategoryIds) {
    renderCategories();
    renderedCategoryIds = categoryIds;
  }
  updateCategorySelection();
  renderSidebarBooks();
  if (detailBookId && !$('#detail-view').hidden) {
    const detailBook = data.books.find((book) => book.id === detailBookId);
    if (detailBook) renderBookDetails(detailBook);
    else goHome();
  }
  $('#folder-path').textContent = data.folder || t('Nenhuma pasta selecionada');
  $('#message').hidden = !data.error;
  $('#message').textContent = data.error || '';
  const query = $('#search').value.trim().toLocaleLowerCase(dateLocale());
  const categoryBooks = filterBooks(data.books, activeCategories);
  const books = categoryBooks.filter((book) => book.name.toLocaleLowerCase(dateLocale()).includes(query));
  $('#collection-title').textContent = t('Todos os livros');
  $('#book-count').textContent = categoryBooks.length;
  $('#books').replaceChildren();
  $('#empty').hidden = books.length > 0 || !!data.error;
  $('#empty-text').textContent = t(query ? 'Nenhum livro encontrado para esta busca.' : activeCategories.size ? 'Nenhum livro nas categorias selecionadas. Adicione livros pelo menu ou arraste-os para uma categoria.' : data.folder ? 'Não encontramos PDFs nesta pasta. Adicione seus livros e atualize a biblioteca.' : 'Escolha uma pasta com seus livros em PDF para começar a sua coleção.');
  $('#empty-button').hidden = !!data.folder;
  if (!books.length) return;
  const categories = activeCategories.size ? data.categories.filter((category) => activeCategories.has(category.id)) : data.categories;
  const sections = categories.map((category) => ({
    id: category.id,
    name: category.name,
    category,
    books: books.filter((book) => book.categoryIds.includes(category.id))
  }));
  if (!activeCategories.size) {
    const uncategorized = books.filter((book) => !book.categoryIds.some((id) => data.categories.some((category) => category.id === id)));
    if (uncategorized.length) sections.push({ id: 'uncategorized', name: t('Sem categoria'), books: uncategorized });
  }
  for (const section of sections) {
    if (query && !section.books.length) continue;
    const group = document.createElement('section');
    group.className = 'book-section';
    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'book-section-header';
    const title = document.createElement('span');
    title.className = 'book-section-name';
    title.textContent = section.name;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = section.books.length;
    const arrow = document.createElement('span');
    arrow.className = 'book-section-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    header.append(title, count, arrow);
    const content = document.createElement('div');
    content.className = 'book-section-content';
    const inner = document.createElement('div');
    inner.className = 'book-section-inner';
    const grid = document.createElement('div');
    grid.className = 'books';
    inner.append(grid);
    content.append(inner);
    const updateCollapsed = () => {
      const collapsed = collapsedCategories.has(section.id);
      header.setAttribute('aria-expanded', String(!collapsed));
      inner.inert = collapsed;
    };
    header.addEventListener('click', () => {
      if (collapsedCategories.has(section.id)) collapsedCategories.delete(section.id);
      else collapsedCategories.add(section.id);
      updateCollapsed();
    });
    if (section.category) makeCategoryDropTarget(header, section.category);
    updateCollapsed();
    if (!section.books.length) {
      const empty = document.createElement('p');
      empty.className = 'book-section-empty';
      empty.textContent = t('Nenhum livro nesta categoria.');
      inner.append(empty);
    }
    group.append(header, content);
    $('#books').append(group);
    for (const book of section.books) {
    const card = document.createElement('article');
    card.className = 'book-card';
    card.draggable = true;
    card.addEventListener('dragstart', (event) => {
      draggedBookId = book.id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-entrelinhas-book', book.id);
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => {
      draggedBookId = null;
      card.classList.remove('dragging');
      document.querySelectorAll('.drop-active').forEach((element) => element.classList.remove('drop-active'));
    });
    const cover = document.createElement('button');
    cover.className = 'book-cover';
    cover.classList.toggle('jri-cover', book.format === 'jri');
    cover.setAttribute('aria-label', t('Ler {name}', { name: book.name }));
    const fallback = document.createElement('span');
    fallback.className = 'cover-fallback';
    fallback.textContent = book.name;
    cover.append(fallback);
    if (book.cover) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.onerror = () => {
        img.remove();
        makeThumbnail(book, cover, version, progress, true);
      };
      img.src = `${book.cover}?v=${Date.now()}`;
      cover.append(img);
    }
    const progress = document.createElement('div');
    progress.className = 'reading-progress';
    const lastOpened = document.createElement('div');
    lastOpened.className = 'last-opened';
    lastOpened.textContent = book.progress?.lastOpened ? t('Última abertura: {date}', { date: new Date(book.progress.lastOpened).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' }) }) : t('Nunca lido');
    updateProgressLabel(progress, book.progress?.page || 0, book.progress?.total);
    if (!book.cover) makeThumbnail(book, cover, version, progress);
    cover.addEventListener('click', () => openBook(book));
    const info = document.createElement('div');
    info.className = 'book-info';
    const title = document.createElement('h3');
    title.textContent = book.name;
    title.title = book.name;
    const details = document.createElement('div');
    details.className = 'book-details';
    details.textContent = t(book.format === 'jri' ? 'DOCUMENTO JRI' : 'DOCUMENTO PDF');
    const menu = document.createElement('details');
    menu.className = 'book-menu';
    const menuButton = document.createElement('summary');
    menuButton.textContent = '⋯';
    menuButton.setAttribute('aria-label', t('Opções de {name}', { name: book.name }));
    card.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      closeContextMenu();
      document.querySelectorAll('.book-menu[open]').forEach((other) => { other.open = false; });
      contextMenu = document.createElement('div');
      contextMenu.className = 'book-menu-items book-context-menu';
      contextMenu.setAttribute('role', 'menu');
      for (const original of menuItems.querySelectorAll('button')) {
        if (original.hidden) continue;
        const option = document.createElement('button');
        option.type = 'button';
        option.textContent = original.textContent;
        option.setAttribute('role', 'menuitem');
        option.addEventListener('click', () => {
          closeContextMenu();
          original.click();
        });
        contextMenu.append(option);
      }
      document.body.append(contextMenu);
      const rect = contextMenu.getBoundingClientRect();
      contextMenu.style.left = `${Math.max(0, Math.min(event.clientX, window.innerWidth - rect.width))}px`;
      contextMenu.style.top = `${Math.max(0, Math.min(event.clientY, window.innerHeight - rect.height))}px`;
      contextMenu.querySelector('button').focus();
    });
    menu.addEventListener('toggle', () => {
      if (menu.open) document.querySelectorAll('.book-menu[open]').forEach((other) => { if (other !== menu) other.open = false; });
    });
    const menuItems = document.createElement('div');
    menuItems.className = 'book-menu-items';
    const viewDetails = document.createElement('button');
    viewDetails.type = 'button';
    viewDetails.textContent = t('Ver detalhes');
    viewDetails.addEventListener('click', () => {
      menu.open = false;
      showBookDetails(book);
    });
    const categoryButton = document.createElement('button');
    categoryButton.type = 'button';
    categoryButton.textContent = t('Adicionar à categoria');
    categoryButton.addEventListener('click', () => {
      menu.open = false;
      openBookCategories(book);
    });
    const convert = document.createElement('button');
    convert.type = 'button';
    convert.textContent = t('Converter para JRI');
    convert.hidden = book.format === 'jri';
    convert.addEventListener('click', () => {
      menu.open = false;
      convertBook(book);
    });
    menuItems.append(viewDetails, categoryButton, convert);
    menu.append(menuButton, menuItems);
    const titleRow = document.createElement('div');
    titleRow.className = 'book-title-row';
    titleRow.append(title, menu);
    const labels = document.createElement('div');
    labels.className = 'book-categories';
    for (const category of data.categories.filter((item) => book.categoryIds.includes(item.id))) {
      const label = document.createElement('span');
      label.textContent = category.name;
      labels.append(label);
    }
    info.append(titleRow, details, progress, lastOpened, labels);
    card.append(cover, info);
    grid.append(card);
    }
  }
}

function makeCategoryDropTarget(button, category) {
  button.addEventListener('dragover', (event) => {
    if (!draggedBookId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    button.classList.add('drop-active');
  });
  button.addEventListener('dragleave', () => button.classList.remove('drop-active'));
  button.addEventListener('drop', (event) => {
    event.preventDefault();
    button.classList.remove('drop-active');
    const book = library.books.find((item) => item.id === draggedBookId);
    if (!book) return;
    pendingMove = { book, category };
    $('#move-description').textContent = t('Mover “{name}” para “{category}”? As outras categorias deste livro serão substituídas.', { name: book.name, category: category.name });
    $('#move-error').hidden = true;
    $('#move-dialog').showModal();
  });
}

function renderCategories() {
  const sidebar = $('#sidebar-categories');
  const targets = $('#category-targets');
  sidebar.replaceChildren();
  targets.replaceChildren();
  $('#category-shelf').hidden = false;
  const allButton = document.createElement('button');
  allButton.type = 'button';
  allButton.className = 'category-target';
  allButton.textContent = t('Todos os livros');
  allButton.addEventListener('click', () => {
    activeCategories.clear();
    expandedSidebarCategory = null;
    renderLibrary(library);
  });
  targets.append(allButton);
  for (const category of library.categories) {
    for (const [container, className] of [[sidebar, 'category-nav'], [targets, 'category-target']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.dataset.categoryId = category.id;
      button.textContent = category.name;
      button.title = category.name;
      button.addEventListener('click', () => {
        if (container === sidebar) {
          if (expandedSidebarCategory === category.id) {
            selectSidebarCategory(activeCategories, category.id);
            expandedSidebarCategory = null;
          } else {
            activeCategories.clear();
            activeCategories.add(category.id);
            expandedSidebarCategory = category.id;
          }
        } else {
          toggleCategory(activeCategories, category.id);
          expandedSidebarCategory = null;
        }
        if (!$('#reader-view').hidden || !$('#detail-view').hidden) goHome();
        renderLibrary(library);
      });
      makeCategoryDropTarget(button, category);
      container.append(button);
    }
  }
}

function renderSidebarBooks() {
  const sidebar = $('#sidebar-categories');
  sidebar.querySelectorAll('.sidebar-book-list').forEach((list) => list.remove());
  if (!expandedSidebarCategory) return;
  const categoryButton = Array.from(sidebar.querySelectorAll('.category-nav'))
    .find((button) => button.dataset.categoryId === expandedSidebarCategory);
  if (!categoryButton) return;
  const list = document.createElement('div');
  list.className = 'sidebar-book-list';
  const books = library.books.filter((book) => book.categoryIds.includes(expandedSidebarCategory));
  for (const book of books) {
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'sidebar-book-title';
    title.textContent = book.name;
    title.title = book.name;
    title.addEventListener('click', () => showBookDetails(book));
    list.append(title);
  }
  categoryButton.after(list);
}

function showBookDetails(book) {
  if (!$('#reader-view').hidden) goHome();
  $('#library-view').hidden = true;
  $('#reader-view').hidden = true;
  $('#detail-view').hidden = false;
  detailBookId = book.id;
  renderBookDetails(book);
}

function renderBookDetails(book) {
  const version = ++detailVersion;
  $('#detail-title').textContent = book.name;
  $('.detail-type').textContent = t(book.format === 'jri' ? 'DOCUMENTO JRI' : 'DOCUMENTO PDF');
  $('#detail-audio').hidden = book.format === 'jri';
  const cover = $('#detail-cover');
  const fallback = document.createElement('span');
  fallback.textContent = book.name;
  cover.replaceChildren(fallback);
  const showPreview = (replaceCover = false) => {
    getPreview(book).then((preview) => {
      if (version !== detailVersion || $('#detail-view').hidden) return;
      updateProgressLabel($('#detail-progress'), book.progress?.page || 0, preview.total);
      if ((!replaceCover && book.cover) || !preview.image) return;
      const image = document.createElement('img');
      image.alt = t('Prévia de {name}', { name: book.name });
      image.src = preview.image;
      cover.append(image);
    }).catch(() => {});
  };
  if (book.cover) {
    const img = document.createElement('img');
    img.alt = t('Capa de {name}', { name: book.name });
    img.onerror = () => {
      img.remove();
      showPreview(true);
    };
    img.src = `${book.cover}?v=${Date.now()}`;
    cover.append(img);
  }
  updateProgressLabel($('#detail-progress'), book.progress?.page || 0, book.progress?.total);
  $('#detail-last-opened').textContent = book.progress?.lastOpened
    ? new Date(book.progress.lastOpened).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' })
    : t('Nunca lido');
  const categories = $('#detail-categories');
  categories.replaceChildren();
  for (const category of library.categories.filter((item) => book.categoryIds.includes(item.id))) {
    const label = document.createElement('span');
    label.textContent = category.name;
    categories.append(label);
  }
  if (!categories.childElementCount) {
    const label = document.createElement('span');
    label.textContent = t('Sem categoria');
    categories.append(label);
  }
  if (!book.cover || (book.format !== 'jri' && !book.progress?.total)) {
    showPreview();
  }
  renderReadingHistory(book.id, version);
  renderBookNotes(book.id, version);
}

function updateBookSidebarProgress() {
  if ((!pdf && !jriReader) || !currentBook) return;
  const total = pdf?.numPages || jriReader.total;
  const percent = Math.round(pageNumber / total * 100);
  $('#book-sidebar-percent').textContent = `${percent}%`;
  $('#book-sidebar-progress-text').textContent = t('Página {page} de {total}', { page: pageNumber, total });
  $('#book-sidebar-progress-bar').firstElementChild.style.width = `${percent}%`;
  $('#book-sidebar-progress-bar').setAttribute('aria-valuenow', String(percent));
  for (const button of $('#book-sidebar-notes').querySelectorAll('.book-sidebar-note')) {
    const onPage = Number(button.dataset.page) === pageNumber;
    button.classList.toggle('on-page', onPage);
    if (onPage) button.setAttribute('aria-current', 'location');
    else button.removeAttribute('aria-current');
  }
}

function readerAvailableSize() {
  const view = $('#reader-scroll');
  const style = getComputedStyle(view);
  const jumpBack = $('#reader-jump-back');
  const error = $('#reader-error');
  const gap = parseFloat(style.rowGap) || 0;
  const extra = (jumpBack.hidden ? 0 : jumpBack.offsetHeight + gap) +
    (error.hidden ? 0 : error.offsetHeight + gap);
  const width = view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = view.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - extra;
  return { width, height };
}

async function convertBook(book) {
  const existing = library.books.find((item) => item.format === 'jri' && item.name === book.name);
  const confirmation = existing
    ? 'Reconverter “{name}” para JRI? O arquivo JRI anterior será substituído; notas e progresso serão mantidos. O PDF original não será alterado.'
    : 'Converter “{name}” para JRI? O PDF original será mantido. Texto selecionável se ajusta à tela; imagens e páginas digitalizadas permanecem imagens, sem OCR. Tabelas podem perder a disposição.';
  if (!window.confirm(t(confirmation, { name: book.name }))) return;
  let document;
  const message = $('#message');
  message.hidden = false;
  try {
    const data = await window.library.readBook(book.id);
    document = await pdfjs.getDocument({ data }).promise;
    const converted = await convertPdfToJri(pdfjs, document, book.name, () => window.document.createElement('canvas'),
      (page, total) => { message.textContent = t('Convertendo página {page} de {total}...', { page, total }); });
    const bytes = await encodeJri(converted);
    await window.library.saveConvertedBook(book.id, bytes, !!existing);
    await refresh();
    message.textContent = t('Arquivo JRI criado ao lado do PDF.');
    message.hidden = false;
  } catch (error) {
    showError(error);
  } finally {
    if (document) await document.destroy();
  }
}

function fitReaderPage() {
  const wrapper = $('#reader-page');
  if (wrapper.hidden || $('#reader-view').hidden) return;
  const { width, height } = readerAvailableSize();
  const pageWidth = parseFloat(wrapper.style.width);
  const pageHeight = parseFloat(wrapper.style.height);
  const scale = fitPageScale(pageWidth, pageHeight, width, height);
  if (!scale) return;
  readerFit = scale;
  const frame = $('#reader-page-frame');
  frame.style.width = `${pageWidth * scale}px`;
  frame.style.height = `${pageHeight * scale}px`;
  wrapper.style.transform = `scale(${scale})`;
}

new ResizeObserver(fitReaderPage).observe($('#reader-scroll'));

function updateJumpBackUi() {
  const previous = jumpHistory.previousPage;
  $('#reader-jump-back').hidden = previous === null;
  if (previous !== null) $('#reader-jump-back-action').textContent = t('Voltar à página {page}', { page: previous });
  fitReaderPage();
}

function clearJumpBack() {
  jumpHistory.clear();
  updateJumpBackUi();
}

function showBookSidebar(book, version) {
  $('#book-sidebar-index').disabled = true;
  hideSidebarNoteMenu();
  currentNotes = [];
  $('#page-note-markers').replaceChildren();
  sidebar.classList.add('reading-book');
  $('#library-sidebar-content').hidden = true;
  $('#book-sidebar-content').hidden = false;
  $('#book-sidebar-title').textContent = book.name;
  $('#book-sidebar-title').title = book.name;
  $('#book-sidebar-percent').textContent = '0%';
  $('#book-sidebar-progress-text').textContent = t('Carregando...');
  $('#book-sidebar-progress-bar').firstElementChild.style.width = '0%';
  $('#book-sidebar-progress-bar').setAttribute('aria-valuenow', '0');
  $('#book-sidebar-notes-count').textContent = '0';
  $('#book-sidebar-notes').textContent = t('Carregando notas...');
  $('#book-sidebar-jump-page').value = '';
  $('#book-sidebar-jump-page').removeAttribute('max');
  $('#book-sidebar-jump-page').disabled = true;
  $('#book-sidebar-jump-form button').disabled = true;
  clearJumpBack();
  const cover = $('#book-sidebar-cover');
  cover.textContent = 'e.';
  const setCover = (src, fallback = false) => {
    if (!src || version !== renderVersion || $('#reader-view').hidden) return;
    const img = document.createElement('img');
    img.alt = '';
    img.onerror = () => {
      img.remove();
      if (fallback) getPreview(book).then((preview) => setCover(preview.image)).catch(() => {});
    };
    img.src = src;
    cover.append(img);
  };
  if (book.cover) setCover(`${book.cover}?v=${Date.now()}`, true);
  else getPreview(book).then((preview) => setCover(preview.image)).catch(() => {});
}

function showLibrarySidebar() {
  hideSidebarNoteMenu();
  ++sidebarNotesVersion;
  currentNotes = [];
  $('#page-note-markers').replaceChildren();
  sidebar.classList.remove('reading-book');
  $('#book-sidebar-content').hidden = true;
  $('#library-sidebar-content').hidden = false;
}

async function loadBookSidebarNotes(bookId) {
  const version = ++sidebarNotesVersion;
  const container = $('#book-sidebar-notes');
  container.textContent = t('Carregando notas...');
  try {
    const notes = await window.library.listNotes(bookId);
    if (version !== sidebarNotesVersion || currentBook?.id !== bookId || $('#reader-view').hidden) return;
    currentNotes = notes;
    container.replaceChildren();
    $('#book-sidebar-notes-count').textContent = String(notes.length);
    if (!notes.length) {
      const empty = document.createElement('p');
      empty.className = 'book-sidebar-empty';
      empty.textContent = t('Nenhuma nota neste livro ainda.');
      container.append(empty);
      renderNoteMarkers();
      return;
    }
    for (const note of notes) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'book-sidebar-note';
      button.dataset.page = String(note.page);
      button.dataset.noteId = note.id;
      const page = document.createElement('span');
      page.className = 'book-sidebar-note-page';
      page.textContent = t('Página {page}', { page: note.page });
      const quote = document.createElement('span');
      quote.className = 'book-sidebar-note-quote';
      quote.textContent = `“${note.quote}”`;
      const content = document.createElement('span');
      content.className = 'book-sidebar-note-content';
      content.textContent = note.content;
      button.append(page, quote, content);
      button.setAttribute('aria-label', `${page.textContent}: ${note.quote}`);
      button.addEventListener('click', async () => {
        if (!pdf || currentBook?.id !== bookId || $('#reader-view').hidden) return;
        if (pageNumber !== note.page && !await jumpToPage(note.page)) return;
        const pin = Array.from($('#page-note-markers').querySelectorAll('.page-note-pin'))
          .find((item) => item.dataset.noteId === note.id);
        pin?.focus({ preventScroll: true });
      });
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        hideSidebarNoteMenu();
        sidebarNoteMenuSelection = { bookId, note };
        const menu = $('#sidebar-note-context-menu');
        menu.hidden = false;
        const bounds = button.getBoundingClientRect();
        const x = event.clientX || bounds.left + 12;
        const y = event.clientY || bounds.top + 12;
        menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
        menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
        $('#sidebar-note-view').focus();
      });
      container.append(button);
    }
    updateBookSidebarProgress();
    renderNoteMarkers();
  } catch (error) {
    if (version === sidebarNotesVersion && currentBook?.id === bookId) {
      container.textContent = t('Não foi possível carregar as notas. {error}', { error: error.message || '' });
    }
  }
}

function rangeForTextOffsets(layer, start, end) {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  let node;
  let position = 0;
  let startPoint = null;
  let endPoint = null;
  while ((node = walker.nextNode())) {
    const limit = position + node.length;
    if (!startPoint && start <= limit) startPoint = [node, Math.max(0, start - position)];
    if (end <= limit) { endPoint = [node, Math.max(0, end - position)]; break; }
    position = limit;
  }
  if (!startPoint || !endPoint) return null;
  const range = document.createRange();
  range.setStart(...startPoint);
  range.setEnd(...endPoint);
  return range;
}

function renderNoteMarkers() {
  const markers = $('#page-note-markers');
  hoveredNotePin = null;
  markers.replaceChildren();
  const wrapper = $('#reader-page');
  if (wrapper.hidden || !pdf || !currentNotes.length) return;
  const layer = $('#page-text-layer');
  const text = layer.textContent;
  const bounds = wrapper.getBoundingClientRect();
  const x = (clientX) => (clientX - bounds.left) / readerFit;
  const y = (clientY) => (clientY - bounds.top) / readerFit;
  let unlocated = 0;
  for (const note of currentNotes.filter((item) => item.page === pageNumber)) {
    const anchor = resolveNoteAnchor(text, note);
    const range = anchor ? rangeForTextOffsets(layer, anchor.start, anchor.end) : null;
    const rects = range ? Array.from(range.getClientRects()).filter((rect) => rect.width > 1 && rect.height > 1) : [];
    for (const rect of rects) {
      const highlight = document.createElement('div');
      highlight.className = 'page-note-highlight';
      highlight.dataset.noteId = note.id;
      highlight.style.left = `${x(rect.left)}px`;
      highlight.style.top = `${y(rect.top)}px`;
      highlight.style.width = `${rect.width / readerFit}px`;
      highlight.style.height = `${rect.height / readerFit}px`;
      markers.append(highlight);
    }
    const last = rects.at(-1);
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'page-note-pin';
    pin.dataset.noteId = note.id;
    pin.textContent = '✎';
    const afterText = last ? x(last.right) + 2 : wrapper.clientWidth - 29;
    const fitsBeside = afterText <= wrapper.clientWidth - 25;
    pin.style.left = `${fitsBeside ? afterText : wrapper.clientWidth - 29}px`;
    const top = last ? y(fitsBeside ? last.top : last.bottom) + (fitsBeside ? 0 : 2) : 20 + unlocated++ * 31;
    pin.style.top = `${Math.max(0, Math.min(wrapper.clientHeight - 25, top))}px`;
    pin.title = `${t('Página {page}', { page: note.page })}: ${note.content}`;
    pin.setAttribute('aria-label', pin.title);
    pin.addEventListener('click', () => openNoteViewer(note, currentBook.id));
    markers.append(pin);
  }
}

$('#reader-page').addEventListener('pointermove', (event) => {
  const markers = $('#page-note-markers');
  const highlight = Array.from(markers.querySelectorAll('.page-note-highlight')).find((item) => {
    const rect = item.getBoundingClientRect();
    return event.clientX >= rect.left && event.clientX <= rect.right &&
      event.clientY >= rect.top && event.clientY <= rect.bottom;
  });
  const pin = highlight
    ? Array.from(markers.querySelectorAll('.page-note-pin')).find((item) => item.dataset.noteId === highlight.dataset.noteId)
    : hoveredNotePin;
  const pinRect = pin?.getBoundingClientRect();
  const nearPin = pinRect && event.clientX >= pinRect.left - 8 && event.clientX <= pinRect.right &&
    event.clientY >= pinRect.top - 8 && event.clientY <= pinRect.bottom + 8;
  const next = highlight || nearPin ? pin : null;
  if (hoveredNotePin !== next) {
    hoveredNotePin?.classList.remove('is-visible');
    hoveredNotePin = next;
    hoveredNotePin?.classList.add('is-visible');
  }
});
$('#reader-page').addEventListener('pointerleave', () => {
  hoveredNotePin?.classList.remove('is-visible');
  hoveredNotePin = null;
});

async function renderBookNotes(bookId, version) {
  const container = $('#detail-notes-list');
  container.textContent = t('Carregando notas...');
  try {
    const notes = await window.library.listNotes(bookId);
    if (version !== detailVersion || $('#detail-view').hidden) return;
    container.replaceChildren();
    if (!notes.length) {
      const empty = document.createElement('p');
      empty.className = 'detail-note-empty';
      empty.textContent = t('Selecione um trecho no leitor e clique com o botão direito para adicionar uma nota.');
      container.append(empty);
      return;
    }
    for (const note of notes) {
      const card = document.createElement('article');
      card.className = 'detail-note';
      const meta = document.createElement('div');
      meta.className = 'detail-note-meta';
      meta.textContent = `${t('Página {page}', { page: note.page })} · ${new Date(note.createdAt).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' })}`;
      const quote = document.createElement('blockquote');
      quote.className = 'detail-note-quote';
      quote.textContent = note.quote;
      const content = document.createElement('p');
      content.className = 'detail-note-text';
      content.textContent = note.content;
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'detail-note-view';
      view.textContent = t('Ver nota');
      view.addEventListener('click', () => openNoteViewer(note, bookId));
      card.append(meta, quote, content, view);
      container.append(card);
    }
  } catch (error) {
    if (version === detailVersion) container.textContent = t('Não foi possível carregar as notas. {error}', { error: error.message || '' });
  }
}

function formatDuration(milliseconds) {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ''}`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

async function renderReadingHistory(bookId, version) {
  const container = $('#detail-sessions');
  container.textContent = t('Carregando histórico...');
  try {
    await sessionWrite.catch(() => {});
    const days = await window.library.readingSessions(bookId);
    if (version !== detailVersion || $('#detail-view').hidden) return;
    container.replaceChildren();
    if (!days.length) {
      const empty = document.createElement('p');
      empty.className = 'detail-history-empty';
      empty.textContent = t('Nenhuma sessão de leitura registrada.');
      container.append(empty);
      return;
    }
    for (const day of days) {
      const card = document.createElement('article');
      card.className = 'detail-session';
      const header = document.createElement('div');
      header.className = 'detail-session-header';
      const date = document.createElement('span');
      date.className = 'detail-session-date';
      date.textContent = new Date(`${day.date}T12:00:00`).toLocaleDateString(dateLocale(), { dateStyle: 'full' });
      const count = document.createElement('span');
      count.className = 'detail-session-count';
      count.textContent = t(day.sessionCount === 1 ? '1 sessão' : '{count} sessões', { count: day.sessionCount });
      header.append(date, count);
      const stats = document.createElement('div');
      stats.className = 'detail-session-stats';
      for (const [label, value] of [
        [t('PÁGINAS LIDAS'), String(day.pagesRead)],
        [t('MÉDIA POR PÁGINA'), formatDuration(day.pagesRead ? day.elapsedMs / day.pagesRead : 0)],
        [t('TEMPO DE LEITURA'), formatDuration(day.elapsedMs)]
      ]) {
        const item = document.createElement('div');
        const heading = document.createElement('span');
        heading.className = 'detail-session-stat-label';
        heading.textContent = label;
        const text = document.createElement('span');
        text.className = 'detail-session-stat-value';
        text.textContent = value;
        item.append(heading, text);
        stats.append(item);
      }
      card.append(header, stats);
      container.append(card);
    }
  } catch (error) {
    if (version === detailVersion) container.textContent = t('Não foi possível carregar o histórico. {error}', { error: error.message || '' });
  }
}

function updateCategorySelection() {
  $('#home-button').classList.toggle('active', !activeCategories.size);
  for (const button of document.querySelectorAll('#sidebar-categories .category-nav, #category-targets .category-target')) {
    const selected = button.dataset.categoryId ? activeCategories.has(button.dataset.categoryId) : !activeCategories.size;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
}

function openBookCategories(book) {
  selectedBook = book;
  $('#book-category-description').textContent = t('Selecione as categorias de “{name}”.', { name: book.name });
  $('#book-category-error').hidden = true;
  const options = $('#category-options');
  options.replaceChildren();
  if (!library.categories.length) {
    const message = document.createElement('p');
    message.textContent = t('Crie uma categoria no menu lateral para começar.');
    options.append(message);
  }
  for (const category of library.categories) {
    const label = document.createElement('label');
    label.className = 'category-option';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = category.id;
    checkbox.checked = book.categoryIds.includes(category.id);
    const name = document.createElement('span');
    name.textContent = category.name;
    label.append(checkbox, name);
    options.append(label);
  }
  $('#book-category-dialog').showModal();
}

function updateProgressLabel(element, page, total) {
  const percentage = total ? Math.round(page / total * 100) : 0;
  element.textContent = `${page} / ${total || '—'} ${t('páginas')} · ${percentage}%`;
}

async function makeThumbnail(book, cover, version, progress, replaceCover = false) {
  try {
    const preview = await getPreview(book);
    if (version !== libraryVersion) return;
    updateProgressLabel(progress, book.progress?.page || 0, preview.total);
    if ((!replaceCover && book.cover) || !preview.image) return;
    const image = window.document.createElement('img');
    image.alt = '';
    image.draggable = false;
    image.src = preview.image;
    cover.append(image);
  } catch { /* Keep the title as a fallback for unreadable PDFs. */ }
}

function stopNarration(status = 'Narração interrompida.') {
  ++audioToken;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  audioState = 'stopped';
  audioStatusKey = status;
  updateAudioUi();
}

function speakChunk(chunks, index, token) {
  if (token !== audioToken || !pdf) return;
  if (index >= chunks.length) {
    continueNarration(token);
    return;
  }
  const utterance = new window.SpeechSynthesisUtterance(chunks[index]);
  const voice = window.speechSynthesis.getVoices().find((item) => item.voiceURI === $('#audio-voice').value);
  if (voice) utterance.voice = voice;
  utterance.rate = Number($('#audio-speed').value);
  utterance.onend = () => {
    if (token === audioToken && audioState === 'playing') speakChunk(chunks, index + 1, token);
  };
  utterance.onerror = (event) => {
    if (token === audioToken && event.error !== 'canceled' && event.error !== 'interrupted') stopNarration('Não foi possível narrar esta página.');
  };
  window.speechSynthesis.speak(utterance);
}

function continueNarration(token) {
  if (token !== audioToken || !pdf) return;
  if (pageNumber >= pdf.numPages) {
    stopNarration('Narração concluída.');
    return;
  }
  narratePage(token, pageNumber + 1);
}

async function narratePage(token, fromPage = pageNumber) {
  if (token !== audioToken || !pdf) return;
  const current = pdf;
  audioState = 'loading';
  audioStatusKey = 'Procurando texto para narrar...';
  updateAudioUi();
  try {
    const lastPage = Math.min(current.numPages, fromPage + 14);
    const result = await findNarratablePage(current, fromPage);
    if (token !== audioToken || current !== pdf) return;
    if (result) {
      if (result.number !== pageNumber) {
        rendering = true;
        clearJumpBack();
        pageNumber = result.number;
        try { await renderPage(); } finally { rendering = false; }
        if (token !== audioToken || current !== pdf) return;
      }
      audioFoundText = true;
      audioState = 'playing';
      audioStatusKey = 'Narrando página {page}';
      updateAudioUi();
      speakChunk(result.chunks, 0, token);
      return;
    }
    stopNarration(audioFoundText && lastPage === current.numPages
      ? 'Narração concluída.'
      : 'Não foi encontrado texto nas próximas páginas. PDFs digitalizados precisam de OCR.');
  } catch (error) {
    if (token === audioToken) {
      console.error('Não foi possível extrair o texto do PDF:', error);
      stopNarration('Não foi possível extrair o texto desta página.');
    }
  }
}

function playNarration() {
  if (!pdf || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    audioStatusKey = 'Narração não disponível neste sistema.';
    updateAudioUi();
    return;
  }
  if (audioState === 'paused') {
    window.speechSynthesis.resume();
    audioState = 'playing';
    audioStatusKey = 'Narrando página {page}';
    updateAudioUi();
    return;
  }
  stopNarration('Carregando texto...');
  audioFoundText = false;
  narratePage(audioToken);
}

async function openBook(book, asAudiobook = false) {
  const version = ++renderVersion;
  stopReadingSession();
  if (jriReader) { jriReader.destroy(); jriReader = null; }
  jriIndex = null;
  pdfIndexSearch = null;
  $('#reader-scroll').classList.toggle('jri-mode', book.format === 'jri');
  $('#jri-view').hidden = book.format !== 'jri';
  $('#reader-page-frame').hidden = book.format === 'jri';
  $('#audio-toggle').hidden = book.format === 'jri';
  hideNoteMenu();
  pendingNote = null;
  if (textLayerTask) { textLayerTask.cancel(); textLayerTask = null; }
  $('#page-text-layer').replaceChildren();
  $('#reader-page').hidden = true;
  $('#reader-page-frame').style.width = '0px';
  $('#reader-page-frame').style.height = '0px';
  stopNarration('Pronto para ouvir.');
  $('#audio-panel').hidden = true;
  $('#audio-toggle').setAttribute('aria-expanded', 'false');
  ++detailVersion;
  detailBookId = null;
  $('#library-view').hidden = true;
  $('#detail-view').hidden = true;
  $('#reader-view').hidden = false;
  showBookSidebar(book, version);
  $('#reader-title').textContent = book.name;
  $('#reader-error').hidden = true;
  $('#page-canvas').hidden = true;
  $('#page-info').textContent = t('Carregando...');
  if (pdf) { await pdf.destroy(); pdf = null; }
  try {
    const data = await window.library.readBook(book.id);
    if (book.format === 'jri') {
      const converted = await decodeJri(data);
      if (version !== renderVersion) return;
      currentBook = book;
      jriIndex = findJriIndex(converted);
      let opened = false;
      let lastPage = 0;
      let lastTotal = 0;
      jriReader = mountJri($('#jri-view'), converted, {
        page: book.progress?.page || 1, total: book.progress?.total || 0,
        onJump: (target) => jumpToPage(target),
        labelForTarget: (target) => t('Ir para página {page}', { page: target }),
        onPage: (page, total) => {
          if (version !== renderVersion || !jriReader) return;
          pageNumber = page;
          $('#page-info').textContent = `${page} / ${total}`;
          $('#previous').disabled = page <= 1;
          $('#next').disabled = page >= total;
          $('#book-sidebar-jump-page').max = String(total);
          updateBookSidebarProgress();
          if (opened && lastPage === page && lastTotal === total) return;
          const justOpened = !opened;
          recordSessionPage(book.id, page, total, justOpened);
          opened = true;
          lastPage = page;
          lastTotal = total;
          progressWrite = progressWrite.catch(() => {}).then(() => window.library.saveProgress(book.id, page, total, justOpened));
        }
      });
      $('#book-sidebar-jump-page').disabled = false;
      $('#book-sidebar-jump-form button').disabled = false;
      $('#book-sidebar-index').disabled = false;
      loadBookSidebarNotes(book.id);
      return;
    }
    const loaded = await pdfjs.getDocument({ data }).promise;
    if (version !== renderVersion) { await loaded.destroy(); return; }
    pdf = loaded;
    currentBook = book;
    $('#book-sidebar-jump-page').max = String(pdf.numPages);
    $('#book-sidebar-jump-page').disabled = false;
    $('#book-sidebar-jump-form button').disabled = false;
    $('#book-sidebar-index').disabled = false;
    pageNumber = Math.min(book.progress?.page || 1, pdf.numPages);
    await renderPage(true);
    if (version !== renderVersion) return;
    loadBookSidebarNotes(book.id);
    updateAudioUi();
    if (asAudiobook && version === renderVersion) {
      $('#audio-panel').hidden = false;
      $('#audio-toggle').setAttribute('aria-expanded', 'true');
      playNarration();
    }
  } catch (error) {
    if (version !== renderVersion) return;
    $('#reader-error').textContent = t('Não foi possível abrir este PDF. {error}', { error: error.message || '' });
    $('#reader-error').hidden = false;
    $('#book-sidebar-notes').textContent = t('Não foi possível carregar as notas. {error}', { error: error.message || '' });
    $('#page-info').textContent = '';
  }
}

async function renderPageIndex(page, viewport, textDivs, current, sourcePage) {
  const links = $('#page-index-links');
  links.replaceChildren();
  const addLink = (left, top, right, bottom, target, printed = false) => {
    if ((!printed && target === sourcePage) || right <= left || bottom <= top) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'page-index-link';
    button.style.left = `${Math.max(0, left)}px`;
    button.style.top = `${Math.max(0, top)}px`;
    button.style.width = `${Math.min(viewport.width, right) - Math.max(0, left)}px`;
    button.style.height = `${Math.min(viewport.height, bottom) - Math.max(0, top)}px`;
    if (parseFloat(button.style.width) <= 0 || parseFloat(button.style.height) <= 0) return;
    button.title = t('Ir para página {page}', { page: target });
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', async () => {
      if (current !== pdf || pageNumber !== sourcePage) return;
      let destination = target;
      if (printed) {
        try { destination = await resolvePrintedPage(current, target); }
        catch { /* Fall back to the physical PDF page. */ }
      }
      if (current === pdf && pageNumber === sourcePage) jumpToPage(destination);
    });
    links.append(button);
  };
  let annotations = [];
  try { annotations = await page.getAnnotations({ intent: 'display' }); }
  catch (error) { console.warn('Não foi possível ler os links desta página:', error); }
  if (current !== pdf || sourcePage !== pageNumber) return;
  const linkedRects = [];
  for (const annotation of annotations) {
    if (annotation.subtype !== 'Link' || !annotation.dest || !annotation.rect) continue;
    let target;
    try { target = await destinationPage(current, annotation.dest); }
    catch { continue; }
    if (current !== pdf || sourcePage !== pageNumber) return;
    if (target === null) continue;
    const bounds = viewport.convertToViewportRectangle(annotation.rect);
    const [left, right] = [Math.min(bounds[0], bounds[2]), Math.max(bounds[0], bounds[2])];
    const [top, bottom] = [Math.min(bounds[1], bounds[3]), Math.max(bounds[1], bounds[3])];
    linkedRects.push({ left, top, right, bottom });
    addLink(left, top, right, bottom, target);
  }
  if (!textDivs.length) return;
  const wrapperBounds = $('#reader-page').getBoundingClientRect();
  const spans = textDivs.filter((span) => span.isConnected && span.textContent.trim()).map((span) => {
    const rect = span.getBoundingClientRect();
    return {
      text: span.textContent.trim(),
      left: (rect.left - wrapperBounds.left) / readerFit,
      right: (rect.right - wrapperBounds.left) / readerFit,
      top: (rect.top - wrapperBounds.top) / readerFit,
      bottom: (rect.bottom - wrapperBounds.top) / readerFit
    };
  }).sort((a, b) => a.top - b.top || a.left - b.left);
  const lines = [];
  for (const span of spans) {
    const line = lines.at(-1);
    if (line && Math.abs(line.top - span.top) < Math.max(4, (span.bottom - span.top) * .45)) {
      line.spans.push(span);
    } else {
      lines.push({ top: span.top, spans: [span] });
    }
  }
  const lineText = (line) => line.spans.map((span) => span.text).join(' ');
  if (!hasIndexHeading(lines.map(lineText))) return;
  let labels = null;
  try { labels = await current.getPageLabels(); } catch { /* Use physical PDF page numbers. */ }
  if (current !== pdf || sourcePage !== pageNumber) return;
  for (const line of lines) {
    const target = indexEntryPage(lineText(line), current.numPages, labels);
    if (target === null) continue;
    const left = Math.min(...line.spans.map((span) => span.left));
    const right = Math.max(...line.spans.map((span) => span.right));
    const top = Math.min(...line.spans.map((span) => span.top));
    const bottom = Math.max(...line.spans.map((span) => span.bottom));
    if (linkedRects.some((rect) => rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top)) continue;
    addLink(left, top, right, bottom, target, !labels?.length);
  }
}

async function renderPage(opened = false) {
  if (!pdf) return;
  const current = pdf;
  const targetPage = pageNumber;
  const page = await current.getPage(targetPage);
  if (current !== pdf || targetPage !== pageNumber) return;
  const base = page.getViewport({ scale: 1 });
  const available = readerAvailableSize();
  const viewport = page.getViewport({ scale: renderPageScale(base.width, base.height, available.width, available.height) });
  const canvas = $('#page-canvas');
  const layer = $('#page-text-layer');
  const wrapper = $('#reader-page');
  $('#page-index-links').replaceChildren();
  hideNoteMenu();
  hideSidebarNoteMenu();
  if (textLayerTask) { textLayerTask.cancel(); textLayerTask = null; }
  layer.replaceChildren();
  wrapper.hidden = true;
  $('#reader-page-frame').style.width = '0px';
  $('#reader-page-frame').style.height = '0px';
  wrapper.style.width = `${viewport.width}px`;
  wrapper.style.height = `${viewport.height}px`;
  wrapper.style.setProperty('--scale-factor', String(viewport.scale));
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  if (current !== pdf || targetPage !== pageNumber) return;
  let textDivs = [];
  try {
    const content = await page.getTextContent();
    if (current !== pdf || targetPage !== pageNumber) return;
    const task = new pdfjs.TextLayer({ textContentSource: content, container: layer, viewport });
    textLayerTask = task;
    await task.render();
    textDivs = task.textDivs;
  } catch (error) {
    if (error.name !== 'AbortException') console.error('Não foi possível selecionar o texto do PDF:', error);
  }
  if (current !== pdf || targetPage !== pageNumber) return;
  textLayerTask = null;
  wrapper.hidden = false;
  fitReaderPage();
  renderNoteMarkers();
  try {
    await renderPageIndex(page, viewport, textDivs, current, targetPage);
  } catch (error) {
    if (current === pdf && targetPage === pageNumber) console.error('Não foi possível carregar os links deste PDF:', error);
  }
  if (current !== pdf || targetPage !== pageNumber) return;
  canvas.hidden = false;
  $('#page-info').textContent = `${pageNumber} / ${pdf.numPages}`;
  updateBookSidebarProgress();
  $('#previous').disabled = pageNumber <= 1;
  $('#next').disabled = pageNumber >= pdf.numPages;
  const book = currentBook;
  const savedPage = pageNumber;
  recordSessionPage(book.id, savedPage, current.numPages, opened);
  progressWrite = progressWrite.catch(() => {}).then(() => window.library.saveProgress(book.id, savedPage, current.numPages, opened));
  try {
    await progressWrite;
  } catch (error) {
    $('#reader-error').textContent = t('Não foi possível salvar o progresso. {error}', { error: error.message || '' });
    $('#reader-error').hidden = false;
    fitReaderPage();
  }
}

let rendering = false;
async function turnPage(direction, manual = true, asJump = false) {
  if (jriReader) {
    if (!asJump) clearJumpBack();
    return jriReader.goTo(jriReader.page + direction);
  }
  if (!pdf || rendering || pageNumber + direction < 1 || pageNumber + direction > pdf.numPages) return false;
  if (!asJump) clearJumpBack();
  const resumeAudio = manual && (audioState === 'playing' || audioState === 'loading');
  if (manual && audioState !== 'stopped') stopNarration('Pronto para ouvir.');
  rendering = true;
  pageNumber += direction;
  try {
    await renderPage();
    if (resumeAudio) playNarration();
    return true;
  } catch (error) {
    console.error(error);
    return false;
  } finally { rendering = false; }
}

async function jumpToPage(target) {
  if (jriReader) {
    const origin = jriReader.page;
    if (!jriReader.goTo(target)) return false;
    if (target !== origin) {
      jumpHistory.record(origin, target);
      updateJumpBackUi();
    }
    return true;
  }
  if (!pdf || rendering || !Number.isSafeInteger(target) || target < 1 || target > pdf.numPages) return false;
  if (target === pageNumber) return true;
  const origin = pageNumber;
  if (!await turnPage(target - origin, true, true)) return false;
  if (pdf && currentBook && !$('#reader-view').hidden && pageNumber === target) {
    jumpHistory.record(origin, target);
    updateJumpBackUi();
  }
  return true;
}

function goHome() {
  ++renderVersion;
  $('#book-sidebar-index').disabled = true;
  clearJumpBack();
  hideNoteMenu();
  pendingNote = null;
  if (textLayerTask) { textLayerTask.cancel(); textLayerTask = null; }
  $('#page-text-layer').replaceChildren();
  $('#reader-page').hidden = true;
  stopNarration('Pronto para ouvir.');
  $('#audio-panel').hidden = true;
  $('#audio-toggle').setAttribute('aria-expanded', 'false');
  stopReadingSession();
  ++detailVersion;
  detailBookId = null;
  $('#reader-view').hidden = true;
  showLibrarySidebar();
  $('#detail-view').hidden = true;
  $('#library-view').hidden = false;
  if (pdf) { pdf.destroy(); pdf = null; }
  if (jriReader) { jriReader.destroy(); jriReader = null; }
  $('#reader-scroll').classList.remove('jri-mode');
  $('#jri-view').hidden = true;
  $('#reader-page-frame').hidden = false;
  currentBook = null;
  Promise.allSettled([progressWrite, sessionWrite]).then(refresh);
}

function hideNoteMenu() {
  $('#note-context-menu').hidden = true;
}

function hideSidebarNoteMenu() {
  $('#sidebar-note-context-menu').hidden = true;
  sidebarNoteMenuSelection = null;
}

function showNoteRemovalConfirmation() {
  $('#view-note-actions').hidden = true;
  $('#view-note-confirm').hidden = false;
  $('#view-note-confirm-remove').focus();
}

function openNoteViewer(note, bookId, confirmRemoval = false) {
  hideSidebarNoteMenu();
  if ($('#view-note-dialog').open) return;
  viewedNote = { bookId, id: note.id };
  $('#view-note-page').textContent = t('Página {page}', { page: note.page });
  $('#view-note-quote').textContent = note.quote;
  $('#view-note-content').textContent = note.content;
  $('#view-note-error').hidden = true;
  $('#view-note-actions').hidden = false;
  $('#view-note-confirm').hidden = true;
  $('#view-note-dialog').showModal();
  if (confirmRemoval) showNoteRemovalConfirmation();
  syncSessionActivity();
}

$('#sidebar-note-view').addEventListener('click', () => {
  const selected = sidebarNoteMenuSelection;
  if (selected) openNoteViewer(selected.note, selected.bookId);
});
$('#sidebar-note-remove').addEventListener('click', () => {
  const selected = sidebarNoteMenuSelection;
  if (selected) openNoteViewer(selected.note, selected.bookId, true);
});
$('#view-note-remove').addEventListener('click', showNoteRemovalConfirmation);
$('#view-note-cancel-remove').addEventListener('click', () => {
  $('#view-note-confirm').hidden = true;
  $('#view-note-actions').hidden = false;
  $('#view-note-remove').focus();
});
$('#view-note-dialog').addEventListener('close', () => { viewedNote = null; });
$('#view-note-confirm-remove').addEventListener('click', async () => {
  if (!viewedNote) return;
  const button = $('#view-note-confirm-remove');
  button.disabled = true;
  $('#view-note-error').hidden = true;
  const { bookId, id } = viewedNote;
  try {
    await window.library.removeNote(bookId, id);
    closeDialog($('#view-note-dialog'));
    if (currentBook?.id === bookId && !$('#reader-view').hidden) loadBookSidebarNotes(bookId);
    if (detailBookId === bookId && !$('#detail-view').hidden) renderBookNotes(bookId, detailVersion);
  } catch (error) {
    $('#view-note-error').textContent = error.message || t('Não foi possível remover a nota.');
    $('#view-note-error').hidden = false;
  } finally { button.disabled = false; }
});

$('#page-text-layer').addEventListener('contextmenu', (event) => {
  hideNoteMenu();
  pendingNote = null;
  if (!currentBook || !pdf || $('#reader-view').hidden) return;
  const selection = window.getSelection();
  const layer = $('#page-text-layer');
  if (!selection || selection.isCollapsed || !layer.contains(selection.anchorNode) || !layer.contains(selection.focusNode)) return;
  const quote = selection.toString().trim();
  if (!quote || quote.length > 2000) return;
  const range = selection.getRangeAt(0);
  const onSelection = Array.from(range.getClientRects()).some((rect) =>
    event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom);
  if (!onSelection) return;
  event.preventDefault();
  const prefix = document.createRange();
  prefix.selectNodeContents(layer);
  prefix.setEnd(range.startContainer, range.startOffset);
  const beforeEnd = document.createRange();
  beforeEnd.selectNodeContents(layer);
  beforeEnd.setEnd(range.endContainer, range.endOffset);
  pendingNote = {
    bookId: currentBook.id, page: pageNumber, quote,
    anchor: { start: prefix.cloneContents().textContent.length, end: beforeEnd.cloneContents().textContent.length }
  };
  const menu = $('#note-context-menu');
  menu.hidden = false;
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8)}px`;
  $('#note-context-add').focus();
});
$('#note-context-add').addEventListener('click', () => {
  hideNoteMenu();
  if (!pendingNote) return;
  $('#note-quote').textContent = pendingNote.quote;
  $('#note-page-label').textContent = t('Página {page}', { page: pendingNote.page });
  $('#note-content').value = '';
  $('#note-error').hidden = true;
  $('#note-dialog').showModal();
  $('#note-content').focus();
  syncSessionActivity();
});
$('#note-dialog').addEventListener('close', () => { pendingNote = null; });
$('#note-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!pendingNote) return;
  const button = event.submitter;
  button.disabled = true;
  try {
    const { bookId, page, quote, anchor } = pendingNote;
    await window.library.addNote(bookId, page, quote, $('#note-content').value, anchor);
    closeDialog($('#note-dialog'));
    if (currentBook?.id === bookId && !$('#reader-view').hidden) loadBookSidebarNotes(bookId);
  } catch (error) {
    $('#note-error').textContent = error.message || t('Não foi possível salvar a nota.');
    $('#note-error').hidden = false;
  } finally { button.disabled = false; }
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('.book-menu')) document.querySelectorAll('.book-menu[open]').forEach((menu) => { menu.open = false; });
  if (!event.target.closest('.book-context-menu')) closeContextMenu();
  if (!event.target.closest('#note-context-menu')) hideNoteMenu();
  if (!event.target.closest('#sidebar-note-context-menu')) hideSidebarNoteMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { closeContextMenu(); hideNoteMenu(); hideSidebarNoteMenu(); }
  if ($('#reader-view').hidden || (!pdf && !jriReader) || document.querySelector('dialog[open]') ||
    !$('#note-context-menu').hidden || !$('#sidebar-note-context-menu').hidden) return;
  const direction = pageDirectionForKey(event);
  if (!direction) return;
  event.preventDefault();
  turnPage(direction);
});
window.addEventListener('resize', () => { closeContextMenu(); hideNoteMenu(); hideSidebarNoteMenu(); });
window.addEventListener('scroll', () => { closeContextMenu(); hideNoteMenu(); hideSidebarNoteMenu(); }, true);
$('#empty-button').addEventListener('click', chooseFolder);
$('#change-folder').addEventListener('click', chooseFolder);
$('#refresh').addEventListener('click', () => { previewCache.clear(); refresh(); });
$('#search').addEventListener('input', () => renderLibrary(library));
$('#back').addEventListener('click', goHome);
$('#detail-back').addEventListener('click', goHome);
$('#book-sidebar-back').addEventListener('click', goHome);
$('#book-sidebar-index').addEventListener('click', async () => {
  const button = $('#book-sidebar-index');
  const version = renderVersion;
  const currentPdf = pdf;
  const currentJri = jriReader;
  if (!currentPdf && !currentJri) return;
  button.disabled = true;
  try {
    let target;
    if (currentJri) {
      target = jriIndex ? currentJri.pageForSource(jriIndex.sourcePage, jriIndex.block) : null;
    } else {
      pdfIndexSearch ||= findPdfIndex(currentPdf, () => version === renderVersion && pdf === currentPdf);
      target = await pdfIndexSearch;
    }
    if (version !== renderVersion || pdf !== currentPdf || jriReader !== currentJri) return;
    if (target === null) {
      $('#reader-error').textContent = t('Não foi possível localizar o início do índice.');
      $('#reader-error').hidden = false;
    } else {
      $('#reader-error').hidden = true;
      await jumpToPage(target);
    }
  } catch (error) {
    if (version !== renderVersion) return;
    pdfIndexSearch = null;
    $('#reader-error').textContent = t('Não foi possível localizar o início do índice.');
    $('#reader-error').hidden = false;
  } finally {
    if (version === renderVersion) button.disabled = false;
  }
});
$('#book-sidebar-start').addEventListener('click', () => {
  if (!pdf && !jriReader) return;
  jumpToPage(1);
});
$('#book-sidebar-jump-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#book-sidebar-jump-page');
  const target = Number(input.value);
  if ((!pdf && !jriReader) || !Number.isSafeInteger(target) || target < 1 || target > (pdf?.numPages || jriReader.total)) {
    input.focus();
    input.reportValidity();
    return;
  }
  if (await jumpToPage(target)) input.value = '';
});
$('#reader-jump-back-action').addEventListener('click', async () => {
  const previous = jumpHistory.previousPage;
  if (previous !== null) await turnPage(previous - pageNumber);
});
$('#reader-jump-back-close').addEventListener('click', clearJumpBack);
$('#detail-read').addEventListener('click', () => {
  const book = library.books.find((item) => item.id === detailBookId);
  if (book) openBook(book);
});
$('#detail-audio').addEventListener('click', () => {
  const book = library.books.find((item) => item.id === detailBookId);
  if (book) openBook(book, true);
});
$('#audio-toggle').addEventListener('click', () => {
  const panel = $('#audio-panel');
  panel.hidden = !panel.hidden;
  $('#audio-toggle').setAttribute('aria-expanded', String(!panel.hidden));
  updateAudioUi();
});
$('#audio-play').addEventListener('click', () => {
  if (audioState === 'playing') {
    window.speechSynthesis.pause();
    audioState = 'paused';
    audioStatusKey = 'Narração pausada.';
    updateAudioUi();
  } else playNarration();
});
$('#audio-stop').addEventListener('click', () => stopNarration());
$('#audio-voice').addEventListener('change', (event) => {
  localStorage.setItem('entrelinhas:audio-voice', event.target.value);
  if (audioState !== 'stopped') stopNarration('Voz alterada. Pressione Reproduzir.');
});
$('#audio-speed').addEventListener('change', () => {
  if (audioState !== 'stopped') stopNarration('Velocidade alterada. Pressione Reproduzir.');
});
if (window.speechSynthesis) {
  window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
  refreshVoices();
}
$('#home-button').addEventListener('click', () => { activeCategories.clear(); expandedSidebarCategory = null; goHome(); renderLibrary(library); });
$('#previous').addEventListener('click', () => turnPage(-1));
$('#next').addEventListener('click', () => turnPage(1));
$('#add-category').addEventListener('click', () => {
  $('#category-name').value = '';
  $('#new-category-error').hidden = true;
  $('#new-category-dialog').showModal();
});
$('#shelf-add-category').addEventListener('click', () => $('#add-category').click());
document.querySelectorAll('.settings-tab').forEach((button, index, tabs) => {
  button.addEventListener('click', () => selectSettingsTab(button.id.slice(4)));
  button.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : tabs.length - 1)) % tabs.length;
    const next = tabs[nextIndex];
    selectSettingsTab(next.id.slice(4));
    next.focus();
  });
});
async function updatePreference(key, value, input) {
  input.disabled = true;
  $('#settings-error').hidden = true;
  try {
    preferences = await window.library.updatePreferences({ [key]: value });
    if (key === 'language') applyLanguage(preferences.language);
    if (key === 'theme') document.documentElement.dataset.theme = preferences.theme;
  } catch (error) {
    const previous = document.querySelector(`input[name="${input.name}"][value="${preferences[key]}"]`);
    if (previous) previous.checked = true;
    $('#settings-error').textContent = error.message || t('Não foi possível salvar as configurações.');
    $('#settings-error').hidden = false;
  } finally { input.disabled = false; }
}
document.querySelectorAll('input[name="app-language"], input[name="startup-mode"], input[name="app-theme"]').forEach((input) => {
  input.addEventListener('change', () => {
    const key = { 'app-language': 'language', 'startup-mode': 'startupMode', 'app-theme': 'theme' }[input.name];
    updatePreference(key, input.value, input);
  });
});
$('#settings-change-folder').addEventListener('click', async () => {
  const button = $('#settings-change-folder');
  button.disabled = true;
  try {
    const data = await window.library.chooseFolder();
    if (data.folder !== library.folder) {
      previewCache.clear();
      if (!$('#reader-view').hidden || !$('#detail-view').hidden) goHome();
    }
    renderLibrary(data);
    $('#settings-folder-path').textContent = data.folder || t('Nenhuma pasta selecionada');
    $('#settings-error').hidden = !data.error;
    $('#settings-error').textContent = data.error || '';
  } catch (error) {
    $('#settings-error').textContent = error.message || t('Não foi possível alterar a pasta.');
    $('#settings-error').hidden = false;
  } finally { button.disabled = false; }
});
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => closeDialog(document.getElementById(button.dataset.close))));
$('#new-category-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const data = await window.library.createCategory($('#category-name').value);
    closeDialog($('#new-category-dialog'));
    renderLibrary(data);
  } catch (error) {
    $('#new-category-error').textContent = error.message;
    $('#new-category-error').hidden = false;
  } finally { button.disabled = false; }
});
$('#book-category-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const ids = Array.from($('#category-options').querySelectorAll('input:checked'), (input) => input.value);
    const data = await window.library.setCategories(selectedBook.id, ids);
    closeDialog($('#book-category-dialog'));
    renderLibrary(data);
  } catch (error) {
    $('#book-category-error').textContent = error.message;
    $('#book-category-error').hidden = false;
  } finally { button.disabled = false; }
});
$('#move-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const data = await window.library.setCategories(pendingMove.book.id, [pendingMove.category.id]);
    closeDialog($('#move-dialog'));
    renderLibrary(data);
  } catch (error) {
    $('#move-error').textContent = error.message;
    $('#move-error').hidden = false;
  } finally { button.disabled = false; }
});
async function initialize() {
  try {
    preferences = await window.library.getPreferences();
    document.documentElement.dataset.theme = preferences.theme;
    applyLanguage(preferences.language);
  } catch (error) {
    showError(error);
  }
  await refresh();
}
initialize();
