import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { App } from '@capacitor/app';
import { destinationPage } from '../../src/pdf-index.mjs';
import { addBook, getBookFile, listBooks, removeBook, saveBook } from './storage.js';
import { createBlobRangeTransport } from './pdf-source.mjs';
import { initialLanguage, mobileTranslate } from './i18n.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const $ = (selector) => document.querySelector(selector);
let language = initialLanguage();
let theme = localStorage.getItem('entrelinhas-mobile:theme') === 'dark' ? 'dark' : 'light';
const t = (key, params) => mobileTranslate(key, language, params);
let book = null;
let pdf = null;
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

function applyPreferences() {
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : 'en';
  document.documentElement.dataset.theme = theme;
  $('#language').value = language;
  $('#theme').value = theme;
  for (const element of document.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll('[data-i18n-aria-label]')) {
    element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel));
  }
  if (pdf) updatePageStatus();
  if (book) renderNotes();
}

function showScreen(id) {
  for (const screen of document.querySelectorAll('.screen, .reader-screen')) screen.hidden = screen.id !== id;
  $('#open-settings').hidden = id === 'reader-view';
  window.scrollTo(0, 0);
}

function message(target, text = '') {
  const element = $(target);
  element.textContent = text;
  element.hidden = !text;
}

function pageText(page, total) {
  return total ? t('Página {page} de {total}', { page, total }) : t('Página {page}', { page });
}

async function refreshBooks() {
  const books = await listBooks();
  $('#library-empty').hidden = books.length > 0;
  const grid = $('#books');
  grid.replaceChildren();
  for (const item of books) {
    const button = document.createElement('button');
    button.className = 'book-card';
    button.type = 'button';
    const cover = document.createElement('span');
    cover.className = 'book-cover';
    cover.textContent = 'e.';
    const title = document.createElement('strong');
    title.textContent = item.name;
    const meta = document.createElement('small');
    meta.textContent = pageText(item.page, item.total);
    button.append(cover, title, meta);
    button.addEventListener('click', () => openDetail(item));
    grid.append(button);
  }
}

function openDetail(item) {
  book = item;
  $('#detail-title').textContent = item.name;
  $('#detail-progress').textContent = pageText(item.page, item.total);
  renderNotes();
  showScreen('detail-view');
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
  openToken++;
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
  $('#page-frame').hidden = true;
  $('#add-selection-note').hidden = true;
}

function showReaderError() {
  message('#reader-error', t('Não foi possível abrir este PDF.'));
  $('#jump-open').textContent = '';
}

async function openReader(requestedPage) {
  if (pdf) {
    showScreen('reader-view');
    if (requestedPage) await jumpTo(requestedPage);
    return;
  }
  showScreen('reader-view');
  message('#reader-error');
  $('#reader-title').textContent = book.name;
  $('#jump-open').textContent = t('Aguarde...');
  await closeReader();
  const currentToken = ++openToken;
  const file = await getBookFile(book.id);
  if (openToken !== currentToken) return;
  if (!file) throw new Error('Missing PDF');
  const task = pdfjs.getDocument({ range: createBlobRangeTransport(pdfjs, file), disableStream: true, disableAutoFetch: true });
  loadingTask = task;
  try {
    const document = await task.promise;
    if (openToken !== currentToken) { await document.destroy(); return; }
    loadingTask = null;
    pdf = document;
    pageNumber = Math.min(Math.max(1, requestedPage || book.page || 1), pdf.numPages);
    book = { ...book, total: pdf.numPages, lastOpened: new Date().toISOString() };
    await saveBook(book);
    if (openToken !== currentToken) return;
    await renderPage();
  } catch (error) {
    if (openToken === currentToken) showReaderError();
    throw error;
  }
}

function updatePageStatus() {
  $('#jump-open').textContent = pageText(pageNumber, pdf?.numPages);
  $('#previous-page').disabled = !pdf || pageNumber <= 1;
  $('#next-page').disabled = !pdf || pageNumber >= pdf.numPages;
}

async function renderLinks(page, viewport, token) {
  const layer = $('#pdf-links');
  layer.replaceChildren();
  let annotations;
  try { annotations = await page.getAnnotations({ intent: 'display' }); }
  catch { return; }
  if (token !== renderToken) return;
  for (const annotation of annotations) {
    if (annotation.subtype !== 'Link' || !annotation.dest || !annotation.rect) continue;
    let target;
    try { target = await destinationPage(pdf, annotation.dest); }
    catch { continue; }
    if (token !== renderToken) return;
    if (!target) continue;
    const rect = viewport.convertToViewportRectangle(annotation.rect);
    const left = Math.min(rect[0], rect[2]);
    const top = Math.min(rect[1], rect[3]);
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'pdf-link';
    link.style.left = `${left}px`;
    link.style.top = `${top}px`;
    link.style.width = `${Math.abs(rect[2] - rect[0])}px`;
    link.style.height = `${Math.abs(rect[3] - rect[1])}px`;
    link.setAttribute('aria-label', t('Abrir página {page}', { page: target }));
    link.addEventListener('click', () => jumpTo(target));
    layer.append(link);
  }
}

async function renderPage() {
  if (!pdf) return;
  const token = ++renderToken;
  const previousTask = renderTask;
  previousTask?.cancel();
  textTask?.cancel();
  $('#add-selection-note').hidden = true;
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
    await renderLinks(page, viewport, token);
  } catch (error) {
    if (error?.name === 'RenderingCancelledException' || token !== renderToken) return;
    showReaderError();
  }
}

async function jumpTo(target) {
  if (!pdf || target < 1 || target > pdf.numPages || target === pageNumber) return;
  pageNumber = target;
  book = { ...book, page: pageNumber, total: pdf.numPages, lastOpened: new Date().toISOString() };
  $('#reader-viewport').scrollTo(0, 0);
  renderPage();
  try { await saveBook(book); }
  catch { message('#reader-error', t('Não foi possível salvar a nota.')); }
}

function selectionQuote() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !$('#text-layer').contains(selection.anchorNode) || !$('#text-layer').contains(selection.focusNode)) return '';
  return selection.toString().trim().slice(0, 2000);
}

function showSelectionAction() {
  pendingQuote = selectionQuote();
  $('#add-selection-note').hidden = !pendingQuote;
}

function openNoteDialog() {
  if (!pdf) return;
  notePage = pageNumber;
  pendingQuote = selectionQuote() || pendingQuote;
  $('#selected-page').textContent = pageText(notePage);
  $('#selected-quote').textContent = pendingQuote;
  $('#selected-quote').hidden = !pendingQuote;
  $('#note-text').value = '';
  message('#note-error');
  $('#note-dialog').showModal();
}

$('#add-files').addEventListener('change', async (event) => {
  message('#library-error');
  const files = [...event.target.files];
  event.target.value = '';
  for (const file of files) {
    if (!/\.pdf$/i.test(file.name) || !file.size) {
      message('#library-error', t('Selecione um arquivo PDF válido.'));
      continue;
    }
    try { await addBook(file); }
    catch { message('#library-error', t('Não foi possível salvar o arquivo. Verifique o espaço livre no aparelho.')); }
  }
  await refreshBooks();
});
$('#detail-back').addEventListener('click', () => { book = null; showScreen('library-view'); refreshBooks(); });
$('#detail-read').addEventListener('click', () => openReader().catch(showReaderError));
$('#detail-remove').addEventListener('click', async () => {
  if (!confirm(t('Remover este livro e suas notas do aparelho?'))) return;
  try {
    await removeBook(book.id);
    book = null;
    showScreen('library-view');
    await refreshBooks();
  } catch { message('#library-error', t('Não foi possível salvar a nota.')); }
});
$('#reader-back').addEventListener('click', async () => {
  await closeReader();
  openDetail(book);
});
$('#previous-page').addEventListener('click', () => jumpTo(pageNumber - 1));
$('#next-page').addEventListener('click', () => jumpTo(pageNumber + 1));
$('#zoom-in').addEventListener('click', () => { scaleFactor = Math.min(3, scaleFactor * 1.3); renderPage(); });
$('#zoom-out').addEventListener('click', () => { scaleFactor = Math.max(1, scaleFactor / 1.3); renderPage(); });
$('#jump-open').addEventListener('click', () => {
  if (!pdf) return;
  $('#jump-page').max = String(pdf.numPages);
  $('#jump-page').value = String(pageNumber);
  $('#jump-dialog').showModal();
});
$('#jump-form').addEventListener('submit', (event) => {
  event.preventDefault();
  jumpTo(Number($('#jump-page').value));
  $('#jump-dialog').close();
});
$('#reader-notes').addEventListener('click', () => { renderNotes(); $('#notes-dialog').showModal(); });
$('#text-layer').addEventListener('touchend', () => setTimeout(showSelectionAction, 150));
$('#text-layer').addEventListener('mouseup', showSelectionAction);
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
    window.getSelection()?.removeAllRanges();
    renderNotes();
  } catch { message('#note-error', t('Não foi possível salvar a nota.')); }
});
$('#open-settings').addEventListener('click', () => $('#settings-dialog').showModal());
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
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (pdf) renderPage(); }, 180);
});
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
refreshBooks().catch(() => message('#library-error', t('Não foi possível salvar o arquivo. Verifique o espaço livre no aparelho.')));
