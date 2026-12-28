import * as pdfjs from '../node_modules/pdfjs-dist/build/pdf.mjs';
import { toggleCategory, selectSidebarCategory, filterBooks } from './category-filter.mjs';
import { translate } from './translations.mjs';
import { findNarratablePage } from './audiobook.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.mjs';
const $ = (selector) => document.querySelector(selector);
let library = { books: [], folder: null, categories: [] };
let selectedBook = null;
let pdf = null;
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
    cover.setAttribute('aria-label', t('Ler {name}', { name: book.name }));
    const fallback = document.createElement('span');
    fallback.className = 'cover-fallback';
    fallback.textContent = book.name;
    cover.append(fallback);
    if (book.cover) {
      const img = document.createElement('img');
      img.alt = '';
      img.draggable = false;
      img.src = `${book.cover}?v=${Date.now()}`;
      img.onerror = () => img.remove();
      cover.append(img);
    }
    const progress = document.createElement('div');
    progress.className = 'reading-progress';
    const lastOpened = document.createElement('div');
    lastOpened.className = 'last-opened';
    lastOpened.textContent = book.progress?.lastOpened ? t('Última abertura: {date}', { date: new Date(book.progress.lastOpened).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' }) }) : t('Nunca lido');
    updateProgressLabel(progress, book.progress?.page || 0, book.progress?.total);
    if (!book.cover || !book.progress?.total) makeThumbnail(book, cover, version, progress);
    cover.addEventListener('click', () => openBook(book));
    const info = document.createElement('div');
    info.className = 'book-info';
    const title = document.createElement('h3');
    title.textContent = book.name;
    title.title = book.name;
    const details = document.createElement('div');
    details.className = 'book-details';
    details.textContent = t('DOCUMENTO PDF');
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
    const categoryButton = document.createElement('button');
    categoryButton.type = 'button';
    categoryButton.textContent = t('Adicionar à categoria');
    categoryButton.addEventListener('click', () => {
      menu.open = false;
      openBookCategories(book);
    });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = t('Alterar capa');
    edit.addEventListener('click', () => {
      menu.open = false;
      selectedBook = book;
      $('#cover-url').value = '';
      $('#cover-error').hidden = true;
      $('#cover-dialog').showModal();
    });
    menuItems.append(categoryButton, edit);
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
  const cover = $('#detail-cover');
  const fallback = document.createElement('span');
  fallback.textContent = book.name;
  cover.replaceChildren(fallback);
  if (book.cover) {
    const img = document.createElement('img');
    img.alt = t('Capa de {name}', { name: book.name });
    img.src = `${book.cover}?v=${Date.now()}`;
    img.onerror = () => img.remove();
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
  if (!book.cover || !book.progress?.total) {
    getPreview(book).then((preview) => {
      if (version !== detailVersion || $('#detail-view').hidden) return;
      updateProgressLabel($('#detail-progress'), book.progress?.page || 0, preview.total);
      if (book.cover) return;
      const image = document.createElement('img');
      image.alt = t('Prévia de {name}', { name: book.name });
      image.src = preview.image;
      cover.append(image);
    }).catch(() => {});
  }
  renderReadingHistory(book.id, version);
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
    const sessions = await window.library.readingSessions(bookId);
    if (version !== detailVersion || $('#detail-view').hidden) return;
    container.replaceChildren();
    if (!sessions.length) {
      const empty = document.createElement('p');
      empty.className = 'detail-history-empty';
      empty.textContent = t('Nenhuma sessão de leitura registrada.');
      container.append(empty);
      return;
    }
    for (const session of sessions) {
      const card = document.createElement('article');
      card.className = 'detail-session';
      const date = document.createElement('span');
      date.className = 'detail-session-date';
      const started = new Date(session.startedAt).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' });
      const ended = session.endedAt ? new Date(session.endedAt).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' }) : t('em andamento');
      date.textContent = `${started} → ${ended}`;
      const stats = document.createElement('div');
      stats.className = 'detail-session-stats';
      for (const [label, value] of [
        [t('PÁGINAS LIDAS'), String(session.pagesRead)],
        [t('MÉDIA POR PÁGINA'), formatDuration(session.pagesRead ? session.elapsedMs / session.pagesRead : 0)],
        [t('TEMPO DE LEITURA'), formatDuration(session.elapsedMs)]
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
      card.append(date, stats);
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

async function makeThumbnail(book, cover, version, progress) {
  try {
    const preview = await getPreview(book);
    if (version !== libraryVersion) return;
    updateProgressLabel(progress, book.progress?.page || 0, preview.total);
    if (book.cover) return;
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
  stopNarration('Pronto para ouvir.');
  $('#audio-panel').hidden = true;
  $('#audio-toggle').setAttribute('aria-expanded', 'false');
  ++detailVersion;
  detailBookId = null;
  $('#library-view').hidden = true;
  $('#detail-view').hidden = true;
  $('#reader-view').hidden = false;
  $('#reader-title').textContent = book.name;
  $('#reader-error').hidden = true;
  $('#page-canvas').hidden = true;
  $('#page-info').textContent = t('Carregando...');
  if (pdf) { await pdf.destroy(); pdf = null; }
  try {
    const data = await window.library.readBook(book.id);
    const loaded = await pdfjs.getDocument({ data }).promise;
    if (version !== renderVersion) { await loaded.destroy(); return; }
    pdf = loaded;
    currentBook = book;
    pageNumber = Math.min(book.progress?.page || 1, pdf.numPages);
    await renderPage(true);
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
    $('#page-info').textContent = '';
  }
}

async function renderPage(opened = false) {
  if (!pdf) return;
  const current = pdf;
  const page = await current.getPage(pageNumber);
  if (current !== pdf) return;
  const viewport = page.getViewport({ scale: 1.5 });
  const canvas = $('#page-canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  if (current !== pdf) return;
  canvas.hidden = false;
  $('#page-info').textContent = `${pageNumber} / ${pdf.numPages}`;
  $('#previous').disabled = pageNumber <= 1;
  $('#next').disabled = pageNumber >= pdf.numPages;
  $('#reader-scroll').scrollTop = 0;
  const book = currentBook;
  const savedPage = pageNumber;
  recordSessionPage(book.id, savedPage, current.numPages, opened);
  progressWrite = progressWrite.catch(() => {}).then(() => window.library.saveProgress(book.id, savedPage, current.numPages, opened));
  try {
    await progressWrite;
  } catch (error) {
    $('#reader-error').textContent = t('Não foi possível salvar o progresso. {error}', { error: error.message || '' });
    $('#reader-error').hidden = false;
  }
}

let rendering = false;
async function turnPage(direction, manual = true) {
  if (!pdf || rendering || pageNumber + direction < 1 || pageNumber + direction > pdf.numPages) return false;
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

function goHome() {
  ++renderVersion;
  stopNarration('Pronto para ouvir.');
  $('#audio-panel').hidden = true;
  $('#audio-toggle').setAttribute('aria-expanded', 'false');
  stopReadingSession();
  ++detailVersion;
  detailBookId = null;
  $('#reader-view').hidden = true;
  $('#detail-view').hidden = true;
  $('#library-view').hidden = false;
  if (pdf) { pdf.destroy(); pdf = null; }
  currentBook = null;
  Promise.allSettled([progressWrite, sessionWrite]).then(refresh);
}

document.addEventListener('click', (event) => {
  if (!event.target.closest('.book-menu')) document.querySelectorAll('.book-menu[open]').forEach((menu) => { menu.open = false; });
  if (!event.target.closest('.book-context-menu')) closeContextMenu();
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeContextMenu(); });
window.addEventListener('resize', closeContextMenu);
window.addEventListener('scroll', closeContextMenu, true);
$('#empty-button').addEventListener('click', chooseFolder);
$('#change-folder').addEventListener('click', chooseFolder);
$('#refresh').addEventListener('click', () => { previewCache.clear(); refresh(); });
$('#search').addEventListener('input', () => renderLibrary(library));
$('#back').addEventListener('click', goHome);
$('#detail-back').addEventListener('click', goHome);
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
$('#close-dialog').addEventListener('click', () => closeDialog($('#cover-dialog')));
$('#upload-cover').addEventListener('click', async () => {
  try { const data = await window.library.chooseCover(selectedBook.id); closeDialog($('#cover-dialog')); renderLibrary(data); }
  catch (error) { $('#cover-error').textContent = error.message; $('#cover-error').hidden = false; }
});
$('#cover-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try { const data = await window.library.coverFromUrl(selectedBook.id, $('#cover-url').value); closeDialog($('#cover-dialog')); renderLibrary(data); }
  catch (error) { $('#cover-error').textContent = error.message; $('#cover-error').hidden = false; }
  finally { button.disabled = false; }
});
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
