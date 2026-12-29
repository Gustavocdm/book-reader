import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { App } from '@capacitor/app';
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { destinationPage, hasIndexHeading, indexEntryPage, resolvePrintedPage, findPdfIndex, findJriIndex } from '../../src/pdf-index.mjs';
import { createJumpHistory } from '../../src/jump-navigation.mjs';
import { toggleCategory } from '../../src/category-filter.mjs';
import {
  addBook, replaceBookFile, getBookFile, getBookCover, saveBookCover, listBooks, listCategories,
  createCategory, setBookCategories, migrateBooks, removeBook, saveBook,
  startReadingSession, visitReadingPage, setReadingActivity, pulseReadingSession,
  endReadingSession, recoverReadingSessions, readingHistory
} from './storage.js';
import { createRangeTransport } from './pdf-source.mjs';
import { renderPdfCover, renderJriCover } from './book-covers.mjs';
import { nativeBookFiles } from './native-files.mjs';
import { initialLanguage, mobileTranslate } from './i18n.mjs';
import { swipePageDirection } from './swipe.mjs';
import { isReaderChromeTap } from './reader-chrome.mjs';
import { searchBooks, progressPercent } from './library-view.mjs';
import { convertPdfToJri, decodeJri, encodeJri } from '../../src/jri.mjs';
import { mountJri } from '../../src/jri-reader.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const $ = (selector) => document.querySelector(selector);
let language = initialLanguage();
let theme = localStorage.getItem('entrelinhas-mobile:theme') === 'dark' ? 'dark' : 'light';
const t = (key, params) => mobileTranslate(key, language, params);
const deviceFiles = Capacitor.getPlatform() === 'android' ? nativeBookFiles : null;
const jumpHistory = createJumpHistory();
let book = null;
let pdf = null;
let jriReader = null;
let jriIndex = null;
let pdfIndexSearch = null;
let loadingTask = null;
let pageNumber = 1;
let scaleFactor = 1;
let openToken = 0;
let renderToken = 0;
let renderTask = null;
let textTask = null;
let pendingQuote = '';
let notePage = 1;
let resizeTimer;
let swipeStart = null;
let chromeTapStart = null;
let readerSession = null;
let sessionWrite = Promise.resolve();
let appActive = true;
let historyVersion = 0;
let libraryVersion = 0;
let libraryBooks = [];
let categories = [];
const activeCategories = new Set();
const coverCache = new Map();
const coverQueue = [];
const coverItems = new WeakMap();
let activeCovers = 0;
const coverObserver = 'IntersectionObserver' in window
  ? new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      showBookCover(entry.target, coverItems.get(entry.target));
    }
  }, { rootMargin: '200px' })
  : null;

function applyPreferences() {
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : 'en';
  document.documentElement.dataset.theme = theme;
  if (deviceFiles) {
    SystemBars.setStyle({
      bar: SystemBarType.StatusBar,
      style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light
    }).catch((error) => console.warn('Unable to update status bar style:', error));
  }
  $('#language').value = language;
  $('#theme').value = theme;
  $('#folder-hint').hidden = !deviceFiles;
  for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll('[data-i18n-aria-label]')) {
    element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel));
  }
  for (const element of document.querySelectorAll('[data-i18n-placeholder]')) {
    element.placeholder = t(element.dataset.i18nPlaceholder);
  }
  if (pdf) updatePageStatus();
  updateJumpBack();
  if (book) renderNotes();
  if (book && !$('#detail-view').hidden) renderReadingHistory(book.id);
}

function updateJumpBack() {
  const previous = jumpHistory.previousPage;
  const button = $('#jump-back');
  button.hidden = (!pdf && !jriReader) || previous === null || !$('#add-selection-note').hidden;
  if (previous !== null) {
    button.textContent = t('Voltar à página {page}', { page: previous });
    button.setAttribute('aria-label', button.textContent);
  }
}

function showScreen(id) {
  for (const screen of document.querySelectorAll('.screen, .reader-screen')) screen.hidden = screen.id !== id;
  $('#open-settings').hidden = id === 'reader-view';
  window.scrollTo(0, 0);
}

function setReaderChrome(visible) {
  $('#reader-view').classList.toggle('chrome-visible', visible);
}

function message(target, text = '') {
  const element = $(target);
  element.textContent = text;
  element.hidden = !text;
}

function runCoverQueue() {
  while (activeCovers < 2 && coverQueue.length) {
    const job = coverQueue.shift();
    activeCovers++;
    loadBookCover(job.item).then(job.resolve, job.reject).finally(() => {
      activeCovers--;
      runCoverQueue();
    });
  }
}

async function loadBookCover(item) {
  const saved = await getBookCover(item.id);
  if (saved) return saved;
  if (item.format === 'jri') {
    let image;
    const original = libraryBooks.find((candidate) => candidate.id === item.convertedFrom && candidate.format !== 'jri');
    if (original) {
      try {
        image = await getBookCover(original.id);
        if (!image) {
          const source = original.filePath && deviceFiles
            ? { size: await deviceFiles.size(original.filePath), read: (begin, end) => deviceFiles.read(original.filePath, begin, end) }
            : await getBookFile(original.id);
          if (source) {
            image = await renderPdfCover(pdfjs, source, document.createElement('canvas'));
            await saveBookCover(original.id, image);
          }
        }
      }
      catch (error) { console.warn('Unable to reuse PDF cover:', error); }
    }
    if (!image) {
      const bytes = item.filePath && deviceFiles
        ? await deviceFiles.read(item.filePath, 0, await deviceFiles.size(item.filePath))
        : await getBookFile(item.id).then((file) => file.arrayBuffer());
      image = renderJriCover(await decodeJri(bytes), document.createElement('canvas'));
    }
    await saveBookCover(item.id, image);
    return image;
  }
  const source = item.filePath && deviceFiles
    ? { size: await deviceFiles.size(item.filePath), read: (begin, end) => deviceFiles.read(item.filePath, begin, end) }
    : await getBookFile(item.id);
  if (!source) throw new Error('Missing PDF');
  const image = await renderPdfCover(pdfjs, source, document.createElement('canvas'));
  await saveBookCover(item.id, image);
  return image;
}

function getCover(item) {
  if (!coverCache.has(item.id)) {
    const promise = new Promise((resolve, reject) => {
      coverQueue.push({ item, resolve, reject });
      runCoverQueue();
    });
    coverCache.set(item.id, promise);
    promise.catch(() => {
      if (coverCache.get(item.id) === promise) coverCache.delete(item.id);
    });
  }
  return coverCache.get(item.id);
}

async function showBookCover(container, item) {
  const id = item.id;
  try {
    const image = await getCover(item);
    if (!container.isConnected || container.dataset.bookId !== id) return;
    const preview = document.createElement('img');
    preview.src = image;
    preview.alt = '';
    container.replaceChildren(preview);
  } catch (error) {
    console.warn('Unable to render PDF cover:', error);
  }
}

function pageText(page, total) {
  return total ? t('Página {page} de {total}', { page, total }) : t('Página {page}', { page });
}

function detailProgressText(page, total) {
  return `${pageText(page, total)} · ${progressPercent(page, total)}%`;
}

function queueSession(operation) {
  sessionWrite = sessionWrite.catch(() => {}).then(operation);
  sessionWrite.catch((error) => {
    console.error('Unable to record reading session:', error);
    if (!$('#reader-view').hidden) message('#reader-error', t('Não foi possível registrar a sessão de leitura.'));
  });
}

function sessionActive() {
  return appActive && !$('#reader-view').hidden && !document.hidden &&
    document.hasFocus() && !document.querySelector('dialog[open]');
}

function syncSessionActivity() {
  const session = readerSession;
  if (!session) return;
  const active = sessionActive();
  if (session.active === active) return;
  session.active = active;
  queueSession(() => session.id ? setReadingActivity(session.id, active) : undefined);
}

function showDialog(selector) {
  $(selector).showModal();
  syncSessionActivity();
}

function stopReadingSession() {
  const session = readerSession;
  readerSession = null;
  if (session) queueSession(() => session.id ? endReadingSession(session.id) : undefined);
}

function formatDuration(milliseconds) {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ''}`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

async function renderReadingHistory(bookId) {
  const version = ++historyVersion;
  const container = $('#detail-sessions');
  container.textContent = t('Carregando histórico...');
  try {
    await sessionWrite.catch(() => {});
    const days = await readingHistory(bookId);
    if (version !== historyVersion || $('#detail-view').hidden || book?.id !== bookId) return;
    container.replaceChildren();
    if (!days.length) {
      container.textContent = t('Nenhuma sessão de leitura registrada.');
      return;
    }
    for (const day of days) {
      const card = document.createElement('article');
      card.className = 'detail-session';
      const header = document.createElement('div');
      header.className = 'detail-session-header';
      const date = document.createElement('span');
      date.className = 'detail-session-date';
      date.textContent = new Date(`${day.date}T12:00:00`).toLocaleDateString(language === 'pt' ? 'pt-BR' : 'en-US', { dateStyle: 'full' });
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
    if (version === historyVersion) container.textContent = t('Não foi possível carregar o histórico. {error}', { error: error.message || '' });
  }
}

function renderCategoryFilters() {
  const filters = $('#category-filters');
  filters.replaceChildren();
  for (const category of [{ id: null, name: t('Todos os livros') }, ...categories]) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'category-filter';
    const selected = category.id ? activeCategories.has(category.id) : !activeCategories.size;
    chip.classList.toggle('selected', selected);
    chip.setAttribute('aria-pressed', String(selected));
    chip.textContent = category.name;
    chip.addEventListener('click', () => {
      if (!category.id) activeCategories.clear();
      else toggleCategory(activeCategories, category.id);
      renderLibraryBooks();
    });
    filters.append(chip);
  }
}

function renderLibraryBooks() {
  renderCategoryFilters();
  $('#library-empty').hidden = libraryBooks.length > 0;
  const query = $('#book-search').value;
  const categoryBooks = searchBooks(libraryBooks, activeCategories, '', language === 'pt' ? 'pt-BR' : 'en-US');
  const visible = searchBooks(libraryBooks, activeCategories, query, language === 'pt' ? 'pt-BR' : 'en-US');
  $('#category-empty').hidden = !libraryBooks.length || !!query.trim() || categoryBooks.length > 0;
  $('#search-empty').hidden = !libraryBooks.length || !query.trim() || visible.length > 0;
  const grid = $('#books');
  if (coverObserver) for (const cover of grid.querySelectorAll('.book-cover')) coverObserver.unobserve(cover);
  grid.replaceChildren();
  for (const item of visible) {
    const button = document.createElement('button');
    button.className = 'book-card';
    button.type = 'button';
    const cover = document.createElement('span');
    cover.className = 'book-cover';
    cover.classList.toggle('jri-cover', item.format === 'jri');
    cover.textContent = item.format === 'jri' ? 'j.' : 'e.';
    cover.dataset.bookId = item.id;
    const title = document.createElement('strong');
    title.textContent = item.name;
    const meta = document.createElement('small');
    meta.textContent = detailProgressText(item.page, item.total);
    button.append(cover, title, meta);
    const labels = categories.filter((category) => item.categoryIds.includes(category.id));
    if (labels.length) {
      const tags = document.createElement('span');
      tags.className = 'book-categories';
      for (const category of labels) {
        const tag = document.createElement('span');
        tag.className = 'category-tag';
        tag.textContent = category.name;
        tags.append(tag);
      }
      button.append(tags);
    }
    button.addEventListener('click', () => openDetail(item));
    grid.append(button);
    if (coverObserver) {
      coverItems.set(cover, item);
      coverObserver.observe(cover);
    } else showBookCover(cover, item);
  }
}

async function refreshBooks() {
  const version = ++libraryVersion;
  const [books, savedCategories] = await Promise.all([listBooks(), listCategories()]);
  if (version !== libraryVersion) return;
  libraryBooks = books;
  categories = savedCategories;
  for (const id of activeCategories) {
    if (!categories.some((category) => category.id === id)) activeCategories.delete(id);
  }
  renderLibraryBooks();
}

function renderDetailCategories() {
  const labels = $('#detail-categories');
  labels.replaceChildren();
  const assigned = categories.filter((category) => (book.categoryIds || []).includes(category.id));
  for (const category of assigned) {
    const tag = document.createElement('span');
    tag.className = 'category-tag';
    tag.textContent = category.name;
    labels.append(tag);
  }
  if (!assigned.length) labels.textContent = t('Sem categoria');
}

function openDetail(item) {
  book = item;
  $('#detail-title').textContent = item.name;
  const type = $('#detail-type');
  type.dataset.i18n = item.format === 'jri' ? 'DOCUMENTO JRI' : 'DOCUMENTO PDF';
  type.textContent = t(type.dataset.i18n);
  $('#detail-progress').textContent = detailProgressText(item.page, item.total);
  renderDetailCategories();
  const detailCover = $('.detail-cover');
  detailCover.textContent = item.format === 'jri' ? 'j.' : 'e.';
  detailCover.dataset.bookId = item.id;
  showBookCover(detailCover, item);
  $('#detail-convert').hidden = item.format === 'jri';
  message('#detail-convert-status');
  renderNotes();
  showScreen('detail-view');
  renderReadingHistory(item.id);
}

function noteEntry(note, removable) {
  const row = document.createElement('article');
  row.className = 'note-entry';
  const heading = document.createElement('button');
  heading.type = 'button';
  heading.className = 'note-page';
  heading.textContent = pageText(note.page);
  heading.addEventListener('click', () => {
    $('#notes-dialog').close();
    openReader(note.page).catch(showReaderError);
  });
  const quote = document.createElement('blockquote');
  quote.textContent = note.quote;
  const content = document.createElement('p');
  content.textContent = note.content;
  row.append(heading, quote, content);
  if (removable) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-danger';
    remove.textContent = t('Excluir');
    remove.addEventListener('click', async () => {
      if (!confirm(t('Remover esta nota?'))) return;
      const updated = { ...book, notes: book.notes.filter((entry) => entry.id !== note.id) };
      try {
        await saveBook(updated);
        book = updated;
        renderNotes();
      } catch { message('#library-error', t('Não foi possível salvar a nota.')); }
    });
    row.append(remove);
  }
  return row;
}

function renderNotes() {
  if (!book) return;
  for (const selector of ['#detail-notes-list', '#reader-notes-list']) {
    const container = $(selector);
    container.replaceChildren();
    if (!book.notes.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = t('Nenhuma nota neste livro.');
      container.append(empty);
    }
    for (const note of book.notes) container.append(noteEntry(note, true));
  }
}

async function closeReader() {
  setReaderChrome(false);
  stopReadingSession();
  scaleFactor = 1;
  $('#reader-viewport').classList.remove('zoomed');
  jumpHistory.clear();
  updateJumpBack();
  openToken++;
  jriIndex = null;
  pdfIndexSearch = null;
  $('#reader-index').disabled = true;
  renderToken++;
  renderTask?.cancel();
  textTask?.cancel();
  renderTask = null;
  textTask = null;
  const oldLoading = loadingTask;
  loadingTask = null;
  if (oldLoading) await oldLoading.destroy();
  const oldPdf = pdf;
  pdf = null;
  if (oldPdf) await oldPdf.destroy();
  if (jriReader) { jriReader.destroy(); jriReader = null; }
  $('#reader-viewport').classList.remove('jri-mode');
  $('#reader-view').classList.remove('jri-reading');
  $('#jri-view').hidden = true;
  $('#page-frame').hidden = true;
  $('#add-selection-note').hidden = true;
}

function showReaderError() {
  message('#reader-error', t(book?.format === 'jri' ? 'Não foi possível abrir este livro.' : 'Não foi possível abrir este PDF.'));
  $('#jump-open').textContent = '';
}

async function openReader(requestedPage) {
  if (pdf || jriReader) {
    showScreen('reader-view');
    if (requestedPage) await jumpTo(requestedPage, true);
    return;
  }
  setReaderChrome(false);
  showScreen('reader-view');
  message('#reader-error');
  $('#reader-title').textContent = book.name;
  $('#jump-open').textContent = t('Aguarde...');
  await closeReader();
  const currentToken = ++openToken;
  if (book.format === 'jri') {
    try {
      const saved = book.filePath && deviceFiles
        ? await deviceFiles.read(book.filePath, 0, await deviceFiles.size(book.filePath))
        : await getBookFile(book.id).then((file) => file.arrayBuffer());
      const converted = await decodeJri(saved);
      if (openToken !== currentToken) return;
      jriIndex = findJriIndex(converted);
      $('#reader-viewport').classList.add('jri-mode');
      $('#reader-view').classList.add('jri-reading');
      $('#jri-view').hidden = false;
      $('#zoom-in').hidden = $('#zoom-out').hidden = true;
      let opened = false;
      let lastPage = 0;
      let lastTotal = 0;
      let jriSave = Promise.resolve();
      jriReader = mountJri($('#jri-view'), converted, {
        page: requestedPage || book.page || 1, total: book.total || 0,
        onJump: (target) => jumpTo(target, true),
        labelForTarget: (target) => t('Abrir página {page}', { page: target }),
        onPage: (page, total) => {
          if (openToken !== currentToken || !jriReader) return;
          pageNumber = page;
          updatePageStatus();
          if (opened && lastPage === page && lastTotal === total) return;
          const justOpened = !opened;
          opened = true;
          lastPage = page;
          lastTotal = total;
          book = { ...book, page, total, lastOpened: new Date().toISOString() };
          const snapshot = book;
          jriSave = jriSave.catch(() => {}).then(() => saveBook(snapshot));
          jriSave.catch((error) => message('#reader-error', error.message));
          if (justOpened) {
            const session = { id: null, bookId: book.id, active: sessionActive() };
            readerSession = session;
            queueSession(async () => { session.id = await startReadingSession(session.bookId, page, total, session.active); });
          } else {
            const session = readerSession;
            if (session) queueSession(() => session.id ? visitReadingPage(session.id, page) : undefined);
          }
        }
      });
      $('#reader-index').disabled = false;
    } catch (error) {
      if (openToken === currentToken) message('#reader-error', t('Não foi possível abrir este livro.'));
      console.error('Unable to open JRI:', error);
    }
    return;
  }
  $('#zoom-in').hidden = $('#zoom-out').hidden = false;
  const source = book.filePath && deviceFiles
    ? { size: await deviceFiles.size(book.filePath), read: (begin, end) => deviceFiles.read(book.filePath, begin, end) }
    : await getBookFile(book.id);
  if (openToken !== currentToken) return;
  if (!source) throw new Error('Missing PDF');
  const task = pdfjs.getDocument({ range: createRangeTransport(pdfjs, source), disableStream: true, disableAutoFetch: true });
  loadingTask = task;
  try {
    const document = await task.promise;
    if (openToken !== currentToken) { await document.destroy(); return; }
    loadingTask = null;
    pdf = document;
    $('#reader-index').disabled = false;
    pageNumber = Math.min(Math.max(1, requestedPage || book.page || 1), pdf.numPages);
    book = { ...book, total: pdf.numPages, lastOpened: new Date().toISOString() };
    await saveBook(book);
    if (openToken !== currentToken) return;
    const shown = await renderPage();
    if (shown && openToken === currentToken) {
      const session = { id: null, bookId: book.id, active: sessionActive() };
      const initialPage = pageNumber;
      const total = pdf.numPages;
      readerSession = session;
      queueSession(async () => {
        session.id = await startReadingSession(session.bookId, initialPage, total, session.active);
      });
    }
  } catch (error) {
    if (openToken === currentToken) showReaderError();
    throw error;
  }
}

function updatePageStatus() {
  const total = pdf?.numPages || jriReader?.total;
  $('#jump-open').textContent = pageText(pageNumber, total);
  $('#previous-page').disabled = !total || pageNumber <= 1;
  $('#next-page').disabled = !total || pageNumber >= total;
}

async function renderLinks(page, viewport, token, content) {
  const layer = $('#pdf-links');
  layer.replaceChildren();
  const current = pdf;
  let annotations;
  try { annotations = await page.getAnnotations({ intent: 'display' }); }
  catch { annotations = []; }
  if (token !== renderToken || current !== pdf) return;
  const linkedRects = [];
  const addLink = (left, top, right, bottom, target, printed = false) => {
    if ((!printed && target === page.pageNumber) || right <= left || bottom <= top) return;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'pdf-link';
    link.style.left = `${left}px`;
    link.style.top = `${top}px`;
    link.style.width = `${right - left}px`;
    link.style.height = `${bottom - top}px`;
    link.setAttribute('aria-label', t('Abrir página {page}', { page: target }));
    link.addEventListener('click', async () => {
      let destination = target;
      if (printed) {
        try { destination = await resolvePrintedPage(current, target); }
        catch { /* Fall back to the physical PDF page. */ }
      }
      if (current === pdf) jumpTo(destination, true);
    });
    layer.append(link);
  };
  for (const annotation of annotations) {
    if (annotation.subtype !== 'Link' || !annotation.dest || !annotation.rect) continue;
    let target;
    try { target = await destinationPage(current, annotation.dest); }
    catch { continue; }
    if (token !== renderToken || current !== pdf) return;
    if (!target) continue;
    const rect = viewport.convertToViewportRectangle(annotation.rect);
    const left = Math.min(rect[0], rect[2]);
    const top = Math.min(rect[1], rect[3]);
    const bounds = { left, top, right: Math.max(rect[0], rect[2]), bottom: Math.max(rect[1], rect[3]) };
    linkedRects.push(bounds);
    addLink(bounds.left, bounds.top, bounds.right, bounds.bottom, target);
  }
  const spans = content.items.filter((item) => typeof item.str === 'string' && item.str.trim() && item.transform)
    .map((item) => {
      const [left, baseline] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      return {
        text: item.str.trim(), left, right: left + (item.width || 0) * viewport.scale,
        top: baseline - (item.height || 12) * viewport.scale, bottom: baseline + 3
      };
    }).sort((a, b) => a.top - b.top || a.left - b.left);
  const lines = [];
  for (const span of spans) {
    const line = lines.at(-1);
    if (line && Math.abs(line.top - span.top) < Math.max(4, (span.bottom - span.top) * .45))
      line.spans.push(span);
    else lines.push({ top: span.top, spans: [span] });
  }
  const lineText = (line) => line.spans.map((span) => span.text).join(' ');
  if (!hasIndexHeading(lines.map(lineText))) return;
  let labels = null;
  try { labels = await current.getPageLabels(); } catch { /* Use physical page numbers. */ }
  if (token !== renderToken || current !== pdf) return;
  for (const line of lines) {
    const target = indexEntryPage(lineText(line), current.numPages, labels);
    if (target === null) continue;
    const bounds = {
      left: Math.min(...line.spans.map((span) => span.left)),
      right: Math.max(...line.spans.map((span) => span.right)),
      top: Math.min(...line.spans.map((span) => span.top)),
      bottom: Math.max(...line.spans.map((span) => span.bottom))
    };
    if (linkedRects.some((rect) => rect.left < bounds.right && rect.right > bounds.left &&
      rect.top < bounds.bottom && rect.bottom > bounds.top)) continue;
    addLink(bounds.left, bounds.top, bounds.right, bounds.bottom, target, !labels?.length);
  }
}

async function renderPage() {
  if (!pdf) return;
  const token = ++renderToken;
  const previousTask = renderTask;
  previousTask?.cancel();
  textTask?.cancel();
  $('#add-selection-note').hidden = true;
  updateJumpBack();
  $('#page-frame').hidden = true;
  updatePageStatus();
  const current = pdf;
  const number = pageNumber;
  try {
    const page = await current.getPage(number);
    if (token !== renderToken) return;
    const viewportWidth = Math.max(100, $('#reader-viewport').clientWidth - 20);
    const natural = page.getViewport({ scale: 1 });
    const scale = Math.min(3, viewportWidth / natural.width) * scaleFactor;
    const viewport = page.getViewport({ scale });
    const frame = $('#page-frame');
    frame.style.width = `${viewport.width}px`;
    frame.style.height = `${viewport.height}px`;
    const canvas = $('#pdf-canvas');
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewport.width * ratio);
    canvas.height = Math.round(viewport.height * ratio);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    const layer = $('#text-layer');
    layer.replaceChildren();
    layer.style.setProperty('--scale-factor', String(scale));
    $('#pdf-links').replaceChildren();
    if (previousTask) {
      try { await previousTask.promise; } catch { /* Expected after cancel. */ }
    }
    if (token !== renderToken) return;
    renderTask = page.render({
      canvasContext: canvas.getContext('2d'),
      viewport,
      transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0]
    });
    await renderTask.promise;
    if (token !== renderToken) return;
    frame.hidden = false;
    const content = await page.getTextContent();
    if (token !== renderToken) return;
    textTask = new pdfjs.TextLayer({ textContentSource: content, container: layer, viewport });
    await textTask.render();
    if (token !== renderToken) return;
    await renderLinks(page, viewport, token, content);
    return token === renderToken;
  } catch (error) {
    if (error?.name === 'RenderingCancelledException' || token !== renderToken) return;
    showReaderError();
  }
}

async function jumpTo(target, recordJump = false) {
  if (jriReader) {
    if (target === jriReader.page) return;
    if (!Number.isSafeInteger(target) || target < 1 || target > jriReader.total) return;
    if (recordJump) jumpHistory.record(jriReader.page, target);
    else jumpHistory.clear();
    updateJumpBack();
    jriReader.goTo(target);
    return;
  }
  if (!pdf || target < 1 || target > pdf.numPages || target === pageNumber) return;
  if (recordJump) jumpHistory.record(pageNumber, target);
  else jumpHistory.clear();
  pageNumber = target;
  updateJumpBack();
  book = { ...book, page: pageNumber, total: pdf.numPages, lastOpened: new Date().toISOString() };
  $('#reader-viewport').scrollTo(0, 0);
  renderPage().then((shown) => {
    const session = readerSession;
    if (shown && session?.bookId === book.id && pageNumber === target) {
      queueSession(() => session.id ? visitReadingPage(session.id, target) : undefined);
    }
  });
  try { await saveBook(book); }
  catch { message('#reader-error', t('Não foi possível salvar a nota.')); }
}

function selectionQuote() {
  const selection = window.getSelection();
  const layer = jriReader ? $('#jri-view') : $('#text-layer');
  if (!selection || selection.isCollapsed || !layer.contains(selection.anchorNode) || !layer.contains(selection.focusNode)) return '';
  return selection.toString().trim().slice(0, 2000);
}

function showSelectionAction() {
  pendingQuote = selectionQuote();
  $('#add-selection-note').hidden = !pendingQuote;
  updateJumpBack();
}

function openNoteDialog() {
  if (!pdf && !jriReader) return;
  notePage = pageNumber;
  pendingQuote = selectionQuote() || pendingQuote;
  $('#selected-page').textContent = pageText(notePage);
  $('#selected-quote').textContent = pendingQuote;
  $('#selected-quote').hidden = !pendingQuote;
  $('#note-text').value = '';
  message('#note-error');
  showDialog('#note-dialog');
}

$('#add-files').addEventListener('change', async (event) => {
  message('#library-error');
  const files = [...event.target.files];
  event.target.value = '';
  for (const file of files) {
    if (!/\.(pdf|jri)$/i.test(file.name) || !file.size) {
      message('#library-error', t('Selecione um arquivo PDF ou JRI válido.'));
      continue;
    }
    try {
      if (/\.jri$/i.test(file.name)) await decodeJri(await file.arrayBuffer());
      await addBook(file, deviceFiles);
    } catch (error) {
      message('#library-error', /\.jri$/i.test(file.name) ? t('Arquivo JRI inválido.') :
        t('Não foi possível salvar o arquivo. Verifique o espaço livre no aparelho.'));
      console.error('Unable to import book:', error);
    }
  }
  await refreshBooks();
});
$('#detail-convert').addEventListener('click', async () => {
  const sourceBook = book;
  if (!sourceBook || sourceBook.format === 'jri') return;
  const existing = (await listBooks()).find((item) => item.format === 'jri' &&
    (item.convertedFrom === sourceBook.id || (!item.convertedFrom && item.name === sourceBook.name)));
  const confirmation = existing
    ? 'Reconverter “{name}” para JRI? O arquivo JRI anterior será substituído; notas e progresso serão mantidos. O PDF original não será alterado.'
    : 'Converter “{name}” para JRI? O PDF original será mantido. Texto selecionável se ajusta à tela; imagens e páginas digitalizadas permanecem imagens, sem OCR. Tabelas podem perder a disposição.';
  if (!confirm(t(confirmation, { name: sourceBook.name }))) return;
  const button = $('#detail-convert');
  button.disabled = true;
  let document;
  try {
    const source = sourceBook.filePath && deviceFiles
      ? { size: await deviceFiles.size(sourceBook.filePath), read: (begin, end) => deviceFiles.read(sourceBook.filePath, begin, end) }
      : await getBookFile(sourceBook.id);
    const task = pdfjs.getDocument({ range: createRangeTransport(pdfjs, source), disableStream: true, disableAutoFetch: true });
    document = await task.promise;
    const converted = await convertPdfToJri(pdfjs, document, sourceBook.name, () => window.document.createElement('canvas'),
      (page, total) => message('#detail-convert-status', t('Convertendo página {page} de {total}...', { page, total })));
    const bytes = await encodeJri(converted);
    const file = new File([bytes], `${sourceBook.name}.jri`, { type: 'application/octet-stream' });
    const created = existing
      ? await replaceBookFile({ ...existing, convertedFrom: sourceBook.id }, file, deviceFiles)
      : await addBook(file, deviceFiles, { convertedFrom: sourceBook.id, categoryIds: sourceBook.categoryIds });
    coverCache.delete(created.id);
    if (converted.cover) await saveBookCover(created.id, converted.cover)
      .catch((error) => console.warn('Unable to cache JRI cover:', error));
    await refreshBooks();
    message('#detail-convert-status', t('Arquivo JRI criado ao lado do PDF.'));
  } catch (error) {
    message('#detail-convert-status', t(error.message || 'Não foi possível converter este PDF.'));
  } finally {
    if (document) await document.destroy();
    button.disabled = false;
  }
});
$('#book-search').addEventListener('input', renderLibraryBooks);
$('#detail-back').addEventListener('click', () => { book = null; showScreen('library-view'); refreshBooks(); });
$('#add-category').addEventListener('click', () => {
  $('#category-name').value = '';
  message('#new-category-error');
  showDialog('#new-category-dialog');
});
$('#new-category-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = $('#new-category-form button[type="submit"]');
  submit.disabled = true;
  try {
    await createCategory($('#category-name').value);
    $('#new-category-dialog').close();
    await refreshBooks();
    if (book && !$('#detail-view').hidden) openBookCategories();
  } catch (error) {
    message('#new-category-error', t(error.message));
  } finally {
    submit.disabled = false;
  }
});
function openBookCategories() {
  if (!book) return;
  $('#book-category-description').textContent = t('Selecione as categorias de “{name}”.', { name: book.name });
  message('#book-category-error');
  const options = $('#category-options');
  options.replaceChildren();
  if (!categories.length) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'category-edit';
    button.textContent = t('Criar categoria');
    button.addEventListener('click', () => {
      $('#book-category-dialog').close();
      $('#add-category').click();
    });
    options.append(button);
  }
  for (const category of categories) {
    const label = document.createElement('label');
    label.className = 'category-option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = category.id;
    input.checked = (book.categoryIds || []).includes(category.id);
    const text = document.createElement('span');
    text.textContent = category.name;
    label.append(input, text);
    options.append(label);
  }
  showDialog('#book-category-dialog');
}
$('#edit-book-categories').addEventListener('click', openBookCategories);
$('#book-category-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = $('#book-category-form button[type="submit"]');
  submit.disabled = true;
  try {
    const ids = [...$('#category-options').querySelectorAll('input:checked')].map((input) => input.value);
    book = await setBookCategories(book.id, ids);
    $('#book-category-dialog').close();
    renderDetailCategories();
    await refreshBooks();
  } catch (error) {
    message('#book-category-error', t(error.message));
  } finally {
    submit.disabled = false;
  }
});
$('#detail-read').addEventListener('click', () => openReader().catch(showReaderError));
$('#detail-remove').addEventListener('click', async () => {
  if (!confirm(t('Remover este livro e suas notas do aparelho?'))) return;
  try {
    const id = book.id;
    await removeBook(id, deviceFiles);
    coverCache.delete(id);
    book = null;
    showScreen('library-view');
    await refreshBooks();
  } catch { message('#library-error', t('Não foi possível remover o livro. Confira o arquivo na pasta.')); }
});
$('#reader-back').addEventListener('click', async () => {
  await closeReader();
  openDetail(book);
});
$('#reader-index').addEventListener('click', async () => {
  const button = $('#reader-index');
  const token = openToken;
  const currentPdf = pdf;
  const currentJri = jriReader;
  if (!currentPdf && !currentJri) return;
  button.disabled = true;
  try {
    let target;
    if (currentJri) {
      target = jriIndex ? currentJri.pageForSource(jriIndex.sourcePage, jriIndex.block) : null;
    } else {
      pdfIndexSearch ||= findPdfIndex(currentPdf, () => openToken === token && pdf === currentPdf);
      target = await pdfIndexSearch;
    }
    if (openToken !== token || pdf !== currentPdf || jriReader !== currentJri) return;
    if (target === null) message('#reader-error', t('Não foi possível localizar o início do índice.'));
    else {
      message('#reader-error');
      await jumpTo(target, true);
    }
  } catch (error) {
    if (openToken !== token) return;
    pdfIndexSearch = null;
    message('#reader-error', t('Não foi possível localizar o início do índice.'));
  } finally {
    if (openToken === token) button.disabled = false;
  }
});
$('#previous-page').addEventListener('click', () => jumpTo(pageNumber - 1));
$('#next-page').addEventListener('click', () => jumpTo(pageNumber + 1));
$('#jump-back').addEventListener('click', () => {
  const previous = jumpHistory.previousPage;
  if (previous === null) return;
  jumpHistory.clear();
  updateJumpBack();
  jumpTo(previous);
});
function zoom(direction) {
  scaleFactor = direction > 0 ? Math.min(3, scaleFactor * 1.3) : Math.max(1, scaleFactor / 1.3);
  $('#reader-viewport').classList.toggle('zoomed', scaleFactor > 1.01);
  renderPage();
}
$('#zoom-in').addEventListener('click', () => zoom(1));
$('#zoom-out').addEventListener('click', () => zoom(-1));
$('#jump-open').addEventListener('click', () => {
  if (!pdf && !jriReader) return;
  $('#jump-page').max = String(pdf?.numPages || jriReader.total);
  $('#jump-page').value = String(pageNumber);
  showDialog('#jump-dialog');
});
$('#jump-form').addEventListener('submit', (event) => {
  event.preventDefault();
  jumpTo(Number($('#jump-page').value), true);
  $('#jump-dialog').close();
});
$('#reader-notes').addEventListener('click', () => { renderNotes(); showDialog('#notes-dialog'); });
$('#text-layer').addEventListener('touchend', () => setTimeout(showSelectionAction, 150));
$('#text-layer').addEventListener('mouseup', showSelectionAction);
$('#jri-view').addEventListener('touchend', () => setTimeout(showSelectionAction, 150));
$('#jri-view').addEventListener('mouseup', showSelectionAction);
$('#add-selection-note').addEventListener('click', openNoteDialog);
$('#note-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const content = $('#note-text').value.trim();
  if (!content) return;
  const updated = {
    ...book,
    notes: [...book.notes, { id: crypto.randomUUID(), page: notePage, quote: pendingQuote, content }]
  };
  try {
    await saveBook(updated);
    book = updated;
    $('#note-dialog').close();
    $('#add-selection-note').hidden = true;
    updateJumpBack();
    window.getSelection()?.removeAllRanges();
    renderNotes();
  } catch { message('#note-error', t('Não foi possível salvar a nota.')); }
});
$('#open-settings').addEventListener('click', () => showDialog('#settings-dialog'));
$('#language').addEventListener('change', (event) => {
  language = event.target.value;
  localStorage.setItem('entrelinhas-mobile:language', language);
  applyPreferences();
  refreshBooks();
  if (book && !pdf) openDetail(book);
});
$('#theme').addEventListener('change', (event) => {
  theme = event.target.value;
  localStorage.setItem('entrelinhas-mobile:theme', theme);
  applyPreferences();
});
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => $(`#${button.dataset.close}`).close());
}
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', syncSessionActivity);
window.addEventListener('focus', syncSessionActivity);
window.addEventListener('blur', syncSessionActivity);
document.addEventListener('visibilitychange', syncSessionActivity);
App.addListener('appStateChange', ({ isActive }) => {
  appActive = isActive;
  syncSessionActivity();
});
setInterval(() => {
  const session = readerSession;
  if (session?.active) queueSession(() => session.id ? pulseReadingSession(session.id) : undefined);
}, 15000);
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (pdf) renderPage(); }, 180);
});
const viewport = $('#reader-viewport');
viewport.addEventListener('pointerdown', (event) => {
  if (!pdf && !jriReader) return;
  if (chromeTapStart) { chromeTapStart.multiTouch = true; return; }
  chromeTapStart = {
    id: event.pointerId, x: event.clientX, y: event.clientY,
    scrollTop: viewport.scrollTop, scrollLeft: viewport.scrollLeft,
    startedAt: Date.now(), multiTouch: false
  };
});
viewport.addEventListener('pointerup', (event) => {
  if (!chromeTapStart) return;
  if (event.pointerId !== chromeTapStart.id) {
    chromeTapStart.multiTouch = true;
    return;
  }
  const start = chromeTapStart;
  chromeTapStart = null;
  if ((!pdf && !jriReader) || $('#reader-view').hidden || !isReaderChromeTap({
    dx: event.clientX - start.x,
    dy: event.clientY - start.y,
    scrollDelta: Math.max(Math.abs(viewport.scrollTop - start.scrollTop), Math.abs(viewport.scrollLeft - start.scrollLeft)),
    duration: Date.now() - start.startedAt,
    multiTouch: start.multiTouch,
    selected: !!window.getSelection()?.toString().trim(),
    interactive: !!event.target.closest('button, a')
  })) return;
  setReaderChrome(!$('#reader-view').classList.contains('chrome-visible'));
});
viewport.addEventListener('pointercancel', () => { chromeTapStart = null; });
viewport.addEventListener('pointerdown', (event) => {
  if (event.pointerType !== 'touch' || (!pdf && !jriReader)) return;
  if (swipeStart) { swipeStart.multiTouch = true; return; }
  swipeStart = {
    id: event.pointerId, x: event.clientX, y: event.clientY,
    scrollLeft: viewport.scrollLeft, multiTouch: false
  };
});
viewport.addEventListener('pointerup', (event) => {
  if (!swipeStart || event.pointerId !== swipeStart.id) return;
  const direction = swipePageDirection({
    dx: event.clientX - swipeStart.x,
    dy: event.clientY - swipeStart.y,
    scrollDelta: viewport.scrollLeft - swipeStart.scrollLeft,
    zoomed: scaleFactor > 1.01,
    selected: !!window.getSelection()?.toString().trim(),
    multiTouch: swipeStart.multiTouch
  });
  swipeStart = null;
  if (direction) jumpTo(pageNumber + direction);
});
viewport.addEventListener('pointercancel', () => { swipeStart = null; });
App.addListener('backButton', async () => {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (dialog) { dialog.close(); return; }
  if (!$('#reader-view').hidden) {
    await closeReader();
    openDetail(book);
  } else if (!$('#detail-view').hidden) {
    book = null;
    showScreen('library-view');
    await refreshBooks();
  } else {
    await App.exitApp();
  }
});

applyPreferences();
async function start() {
  await recoverReadingSessions();
  if (deviceFiles) {
    $('#library-loading').hidden = false;
    $('#add-files').disabled = true;
    try {
      await deviceFiles.ensureFolder();
      await migrateBooks(deviceFiles, (item) => {
        $('#library-loading').textContent = t('Migrando {name} para Documentos/Entrelinhas...', { name: item.name });
      });
    } catch (error) {
      console.error('Unable to prepare the book folder:', error);
      message('#library-error', t('Não foi possível acessar a pasta Documentos/Entrelinhas.'));
    } finally {
      $('#library-loading').hidden = true;
      $('#add-files').disabled = false;
    }
  }
  await refreshBooks();
}
start().catch(() => message('#library-error', t('Não foi possível abrir a biblioteca.')));
