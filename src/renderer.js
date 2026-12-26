import * as pdfjs from '../node_modules/pdfjs-dist/build/pdf.mjs';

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
const activeCategories = new Set();
let draggedBookId = null;
let pendingMove = null;
const collapsedCategories = new Set();
let contextMenu = null;

function closeContextMenu() {
  if (contextMenu) contextMenu.remove();
  contextMenu = null;
}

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
  closeContextMenu();
  library = data;
  const version = ++libraryVersion;
  for (const id of activeCategories) {
    if (!data.categories.some((category) => category.id === id)) activeCategories.delete(id);
  }
  renderCategories();
  $('#folder-path').textContent = data.folder || 'Nenhuma pasta selecionada';
  $('#message').hidden = !data.error;
  $('#message').textContent = data.error || '';
  const query = $('#search').value.trim().toLocaleLowerCase('pt-BR');
  const categoryBooks = data.books.filter((book) => !activeCategories.size || book.categoryIds.some((id) => activeCategories.has(id)));
  const books = categoryBooks.filter((book) => book.name.toLocaleLowerCase('pt-BR').includes(query));
  $('#collection-title').textContent = 'Todos os livros';
  $('#book-count').textContent = categoryBooks.length;
  $('#books').replaceChildren();
  $('#empty').hidden = books.length > 0 || !!data.error;
  $('#empty-text').textContent = query ? 'Nenhum livro encontrado para esta busca.' : activeCategories.size ? 'Nenhum livro nas categorias selecionadas. Adicione livros pelo menu ou arraste-os para uma categoria.' : data.folder ? 'Não encontramos PDFs nesta pasta. Adicione seus livros e atualize a biblioteca.' : 'Escolha uma pasta com seus livros em PDF para começar a sua coleção.';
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
    if (uncategorized.length) sections.push({ id: 'uncategorized', name: 'Sem categoria', books: uncategorized });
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
    header.append(title, count);
    const content = document.createElement('div');
    content.className = 'book-section-content';
    const grid = document.createElement('div');
    grid.className = 'books';
    content.append(grid);
    const updateCollapsed = () => {
      const collapsed = collapsedCategories.has(section.id);
      header.setAttribute('aria-expanded', String(!collapsed));
      content.hidden = collapsed;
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
      empty.textContent = 'Nenhum livro nesta categoria.';
      content.append(empty);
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
    cover.setAttribute('aria-label', `Ler ${book.name}`);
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
    const menu = document.createElement('details');
    menu.className = 'book-menu';
    const menuButton = document.createElement('summary');
    menuButton.textContent = '⋯';
    menuButton.setAttribute('aria-label', `Opções de ${book.name}`);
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
    categoryButton.textContent = 'Adicionar à categoria';
    categoryButton.addEventListener('click', () => {
      menu.open = false;
      openBookCategories(book);
    });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'Alterar capa';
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
    $('#move-description').textContent = `Mover “${book.name}” para “${category.name}”? As outras categorias deste livro serão substituídas.`;
    $('#move-error').hidden = true;
    $('#move-dialog').showModal();
  });
}

function renderCategories() {
  const sidebar = $('#sidebar-categories');
  const targets = $('#category-targets');
  sidebar.replaceChildren();
  targets.replaceChildren();
  $('#home-button').classList.toggle('active', !activeCategories.size);
  $('#category-shelf').hidden = false;
  const allButton = document.createElement('button');
  allButton.type = 'button';
  allButton.className = 'category-target';
  allButton.textContent = 'Todos os livros';
  allButton.classList.toggle('active', !activeCategories.size);
  allButton.setAttribute('aria-pressed', String(!activeCategories.size));
  allButton.addEventListener('click', () => {
    activeCategories.clear();
    renderLibrary(library);
  });
  targets.append(allButton);
  for (const category of library.categories) {
    for (const [container, className] of [[sidebar, 'category-nav'], [targets, 'category-target']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.classList.toggle('active', activeCategories.has(category.id));
      button.setAttribute('aria-pressed', String(activeCategories.has(category.id)));
      button.textContent = category.name;
      button.title = category.name;
      button.addEventListener('click', () => {
        if (activeCategories.has(category.id)) activeCategories.delete(category.id);
        else activeCategories.add(category.id);
        if (!$('#reader-view').hidden) goHome();
        renderLibrary(library);
      });
      makeCategoryDropTarget(button, category);
      container.append(button);
    }
  }
}

function openBookCategories(book) {
  selectedBook = book;
  $('#book-category-description').textContent = `Selecione as categorias de “${book.name}”.`;
  $('#book-category-error').hidden = true;
  const options = $('#category-options');
  options.replaceChildren();
  if (!library.categories.length) {
    const message = document.createElement('p');
    message.textContent = 'Crie uma categoria no menu lateral para começar.';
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
document.addEventListener('click', (event) => {
  if (!event.target.closest('.book-menu')) document.querySelectorAll('.book-menu[open]').forEach((menu) => { menu.open = false; });
  if (!event.target.closest('.book-context-menu')) closeContextMenu();
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeContextMenu(); });
window.addEventListener('resize', closeContextMenu);
window.addEventListener('scroll', closeContextMenu, true);
$('#empty-button').addEventListener('click', chooseFolder);
$('#change-folder').addEventListener('click', chooseFolder);
$('#refresh').addEventListener('click', refresh);
$('#search').addEventListener('input', () => renderLibrary(library));
$('#back').addEventListener('click', goHome);
$('#home-button').addEventListener('click', () => { activeCategories.clear(); goHome(); renderLibrary(library); });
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
$('#add-category').addEventListener('click', () => {
  $('#category-name').value = '';
  $('#new-category-error').hidden = true;
  $('#new-category-dialog').showModal();
});
$('#shelf-add-category').addEventListener('click', () => $('#add-category').click());
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => document.getElementById(button.dataset.close).close()));
$('#new-category-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const data = await window.library.createCategory($('#category-name').value);
    $('#new-category-dialog').close();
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
    $('#book-category-dialog').close();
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
    $('#move-dialog').close();
    renderLibrary(data);
  } catch (error) {
    $('#move-error').textContent = error.message;
    $('#move-error').hidden = false;
  } finally { button.disabled = false; }
});
refresh();
