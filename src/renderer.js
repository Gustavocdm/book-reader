import * as pdfjs from '../node_modules/pdfjs-dist/build/pdf.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.mjs';
const $ = (selector) => document.querySelector(selector);
let library = { books: [], folder: null };
let selectedBook = null;
let pdf = null;
let pageNumber = 1;
let renderVersion = 0;
let libraryVersion = 0;
let currentBook = null;
let progressWrite = Promise.resolve();

function showError(error) {
  $('#message').textContent = error.message || 'Ocorreu um erro. Tente novamente.';
  $('#message').hidden = false;
}

async function refresh() {
  try { renderLibrary(await window.library.list()); } catch (error) { showError(error); }
}

async function chooseFolder() {
  try { renderLibrary(await window.library.chooseFolder()); } catch (error) { showError(error); }
}

function renderLibrary(data) {
  library = data;
  const version = ++libraryVersion;
  $('#folder-path').textContent = data.folder || 'Nenhuma pasta selecionada';
  $('#message').hidden = !data.error;
  $('#message').textContent = data.error || '';
  const query = $('#search').value.trim().toLocaleLowerCase('pt-BR');
  const books = data.books.filter((book) => book.name.toLocaleLowerCase('pt-BR').includes(query));
  $('#book-count').textContent = data.books.length;
  $('#books').replaceChildren();
  $('#empty').hidden = books.length > 0 || !!data.error;
  $('#empty-text').textContent = query ? 'Nenhum livro encontrado para esta busca.' : data.folder ? 'Não encontramos PDFs nesta pasta. Adicione seus livros e atualize a biblioteca.' : 'Escolha uma pasta com seus livros em PDF para começar a sua coleção.';
  $('#empty-button').hidden = !!data.folder;
  for (const book of books) {
    const card = document.createElement('article');
    card.className = 'book-card';
    const cover = document.createElement('button');
    cover.className = 'book-cover';
    cover.setAttribute('aria-label', `Ler ${book.name}`);
    const fallback = document.createElement('span');
    fallback.className = 'cover-fallback';
    fallback.textContent = book.name;
    cover.append(fallback);
    if (book.cover) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = `${book.cover}?v=${Date.now()}`;
      img.onerror = () => img.remove();
      cover.append(img);
    }
    const progress = document.createElement('div');
    progress.className = 'reading-progress';
    const lastOpened = document.createElement('div');
    lastOpened.className = 'last-opened';
    lastOpened.textContent = book.progress?.lastOpened ? `Última abertura: ${new Date(book.progress.lastOpened).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : 'Nunca lido';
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
    details.textContent = 'DOCUMENTO PDF';
    const edit = document.createElement('button');
    edit.className = 'edit-cover';
    edit.textContent = '✎  Alterar capa';
    edit.addEventListener('click', () => {
      selectedBook = book;
      $('#cover-url').value = '';
      $('#cover-error').hidden = true;
      $('#cover-dialog').showModal();
    });
    info.append(title, details, progress, lastOpened, edit);
    card.append(cover, info);
    $('#books').append(card);
  }
}

function updateProgressLabel(element, page, total) {
  const percentage = total ? Math.round(page / total * 100) : 0;
  element.textContent = `${page} / ${total || '—'} páginas · ${percentage}%`;
}

async function makeThumbnail(book, cover, version, progress) {
  let document;
  try {
    const data = await window.library.readBook(book.id);
    if (version !== libraryVersion) return;
    document = await pdfjs.getDocument({ data }).promise;
    if (version !== libraryVersion) return;
    updateProgressLabel(progress, book.progress?.page || 0, document.numPages);
    if (book.cover) return;
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 0.45 });
    const canvas = window.document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    if (version === libraryVersion) cover.append(canvas);
  } catch { /* Keep the title as a fallback for unreadable PDFs. */ }
  finally { if (document) await document.destroy(); }
}

async function openBook(book) {
  const version = ++renderVersion;
  $('#library-view').hidden = true;
  $('#reader-view').hidden = false;
  $('#reader-title').textContent = book.name;
  $('#reader-error').hidden = true;
  $('#page-canvas').hidden = true;
  $('#page-info').textContent = 'Carregando...';
  if (pdf) { await pdf.destroy(); pdf = null; }
  try {
    const data = await window.library.readBook(book.id);
    const loaded = await pdfjs.getDocument({ data }).promise;
    if (version !== renderVersion) { await loaded.destroy(); return; }
    pdf = loaded;
    currentBook = book;
    pageNumber = Math.min(book.progress?.page || 1, pdf.numPages);
    await renderPage(true);
  } catch (error) {
    if (version !== renderVersion) return;
    $('#reader-error').textContent = `Não foi possível abrir este PDF. ${error.message || ''}`;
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
  progressWrite = progressWrite.catch(() => {}).then(() => window.library.saveProgress(book.id, savedPage, current.numPages, opened));
  try {
    await progressWrite;
  } catch (error) {
    $('#reader-error').textContent = `Não foi possível salvar o progresso. ${error.message || ''}`;
    $('#reader-error').hidden = false;
  }
}

let rendering = false;
async function turnPage(direction) {
  if (!pdf || rendering || pageNumber + direction < 1 || pageNumber + direction > pdf.numPages) return;
  rendering = true;
  pageNumber += direction;
  try { await renderPage(); } catch (error) { console.error(error); } finally { rendering = false; }
}

function goHome() {
  ++renderVersion;
  $('#reader-view').hidden = true;
  $('#library-view').hidden = false;
  if (pdf) { pdf.destroy(); pdf = null; }
  currentBook = null;
  progressWrite.catch(() => {}).then(refresh);
}

$('#select-folder').addEventListener('click', chooseFolder);
$('#empty-button').addEventListener('click', chooseFolder);
$('#change-folder').addEventListener('click', chooseFolder);
$('#refresh').addEventListener('click', refresh);
$('#search').addEventListener('input', () => renderLibrary(library));
$('#back').addEventListener('click', goHome);
$('#home-button').addEventListener('click', goHome);
$('#previous').addEventListener('click', () => turnPage(-1));
$('#next').addEventListener('click', () => turnPage(1));
$('#close-dialog').addEventListener('click', () => $('#cover-dialog').close());
$('#upload-cover').addEventListener('click', async () => {
  try { const data = await window.library.chooseCover(selectedBook.id); $('#cover-dialog').close(); renderLibrary(data); }
  catch (error) { $('#cover-error').textContent = error.message; $('#cover-error').hidden = false; }
});
$('#cover-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try { const data = await window.library.coverFromUrl(selectedBook.id, $('#cover-url').value); $('#cover-dialog').close(); renderLibrary(data); }
  catch (error) { $('#cover-error').textContent = error.message; $('#cover-error').hidden = false; }
  finally { button.disabled = false; }
});
refresh();
