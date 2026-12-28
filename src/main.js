const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { startSession, visitPage, changeActivity, finishSession, recoverSessions } = require('./reading-sessions');

let window;
let settings = { folder: null, covers: {}, progress: {}, categories: [], bookCategories: {}, readingSessions: {}, notes: {}, language: null, startupMode: 'fullscreen', theme: 'light' };
let settingsWrite = Promise.resolve();
let translate = (key) => key;
let rebuildMenu = () => {};
const t = (key, params) => translate(key, params);
const getLanguage = () => settings.language || (/^pt(?:-|_|$)/i.test(app.getLocale()) ? 'pt' : 'en');
const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');
const coverDir = () => path.join(app.getPath('userData'), 'covers');
const bookId = (file) => crypto.createHash('sha256').update(file).digest('hex');

async function saveSettings() {
  settingsWrite = settingsWrite.catch(() => {}).then(async () => {
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await fs.writeFile(settingsPath(), JSON.stringify(settings, null, 2));
  });
  return settingsWrite;
}

async function loadSettings() {
  try {
    const saved = JSON.parse(await fs.readFile(settingsPath(), 'utf8'));
    settings = {
      folder: saved.folder || null, covers: saved.covers || {}, progress: saved.progress || {},
      categories: saved.categories || [], bookCategories: saved.bookCategories || {}, readingSessions: saved.readingSessions || {}, notes: saved.notes || {},
      language: ['pt', 'en'].includes(saved.language) ? saved.language : null,
      startupMode: ['window', 'maximized', 'fullscreen'].includes(saved.startupMode) ? saved.startupMode : 'fullscreen',
      theme: ['light', 'dark'].includes(saved.theme) ? saved.theme : 'light'
    };
    if (recoverSessions(settings.readingSessions)) await saveSettings();
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Não foi possível carregar as configurações:', error);
  }
}

async function listBooks() {
  if (!settings.folder) return { folder: null, books: [], categories: settings.categories };
  try {
    const entries = await fs.readdir(settings.folder, { withFileTypes: true });
    const books = entries.filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === '.pdf')
      .map((entry) => {
        const file = path.join(settings.folder, entry.name);
        const id = bookId(file);
        return { id, name: entry.name.slice(0, -4), cover: settings.covers[id] ? pathToFileURL(settings.covers[id]).href : null, progress: settings.progress[id] || null, categoryIds: settings.bookCategories[id] || [] };
      })
      .sort((a, b) => (b.progress?.lastOpened || '').localeCompare(a.progress?.lastOpened || '') || a.name.localeCompare(b.name, getLanguage() === 'en' ? 'en' : 'pt-BR', { numeric: true }));
    return { folder: settings.folder, books, categories: settings.categories };
  } catch {
    return { folder: settings.folder, books: [], categories: settings.categories, error: t('Não foi possível acessar a pasta. Escolha outra pasta ou tente atualizar.') };
  }
}

async function findBook(id) {
  if (!settings.folder || !/^[a-f0-9]{64}$/.test(id)) throw new Error(t('Livro inválido.'));
  const entries = await fs.readdir(settings.folder, { withFileTypes: true });
  const entry = entries.find((item) => item.isFile() && path.extname(item.name).toLowerCase() === '.pdf' && bookId(path.join(settings.folder, item.name)) === id);
  if (!entry) throw new Error(t('Livro não encontrado. Atualize a biblioteca.'));
  return path.join(settings.folder, entry.name);
}

async function saveCover(id, data) {
  await findBook(id);
  if (data.length > 10 * 1024 * 1024) throw new Error(t('A imagem deve ter no máximo 10 MB.'));
  const png = data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpg = data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (!png && !jpg) throw new Error(t('Escolha uma imagem JPG ou PNG válida.'));
  await fs.mkdir(coverDir(), { recursive: true });
  const target = path.join(coverDir(), `${id}.${png ? 'png' : 'jpg'}`);
  await fs.writeFile(target, data);
  settings.covers[id] = target;
  await saveSettings();
}

app.whenReady().then(async () => {
  await loadSettings();
  const localization = await import('./translations.mjs');
  translate = (key, params) => localization.translate(key, getLanguage(), params);
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 800, minHeight: 600,
    backgroundColor: settings.theme === 'dark' ? '#1d2420' : '#f7f6f2',
    title: 'Entrelinhas',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  let wasMaximized = false;
  let windowBounds = window.getBounds();
  let inFullscreen = false;
  window.on('maximize', () => { if (!inFullscreen && !window.isFullScreen()) wasMaximized = true; });
  window.on('unmaximize', () => { if (!inFullscreen && !window.isFullScreen()) wasMaximized = false; });
  const rememberBounds = () => {
    if (!inFullscreen && !window.isFullScreen() && !window.isMaximized()) windowBounds = window.getBounds();
  };
  window.on('move', rememberBounds);
  window.on('resize', rememberBounds);
  window.on('enter-full-screen', () => { inFullscreen = true; });
  window.on('leave-full-screen', () => {
    if (wasMaximized) {
      window.maximize();
    } else {
      window.unmaximize();
      window.setBounds(windowBounds);
    }
    inFullscreen = false;
  });
  const toggleFullScreen = () => {
    if (!window.isFullScreen()) {
      wasMaximized = window.isMaximized();
      if (!wasMaximized) windowBounds = window.getBounds();
      inFullscreen = true;
    }
    window.setFullScreen(!window.isFullScreen());
  };
  const openSettings = () => window.webContents.send('app:open-settings');
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      event.preventDefault();
      toggleFullScreen();
    } else if (input.type === 'keyDown' && !input.isAutoRepeat &&
      (input.code === 'Comma' || input.key === ',' || input.key === 'Comma') &&
      (process.platform === 'darwin' ? input.meta : input.control) && !input.alt && !input.shift) {
      event.preventDefault();
      openSettings();
    }
  });
  rebuildMenu = () => Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{
      label: 'Entrelinhas',
      submenu: [{ role: 'about', label: t('Sobre o Entrelinhas') }, { type: 'separator' }, { role: 'quit', label: t('Sair') }]
    }] : []),
    {
      label: t('Arquivo'),
      submenu: [
        { label: `${t('Configurações')} (${process.platform === 'darwin' ? '⌘+,' : 'Ctrl+,'})`, click: openSettings },
        ...(process.platform === 'darwin' ? [] : [{ type: 'separator' }, { label: t('Sair'), role: 'quit' }])
      ]
    },
    {
      label: t('Editar'),
      submenu: [
        { label: t('Desfazer'), role: 'undo' },
        { label: t('Refazer'), role: 'redo' },
        { type: 'separator' },
        { label: t('Recortar'), role: 'cut' },
        { label: t('Copiar'), role: 'copy' },
        { label: t('Colar'), role: 'paste' },
        { label: t('Selecionar tudo'), role: 'selectAll' }
      ]
    },
    {
      label: t('Exibir'),
      submenu: [
        { label: t('Recarregar'), role: 'reload' },
        { type: 'separator' },
        { label: t('Tamanho real'), role: 'resetZoom' },
        { label: t('Aumentar zoom'), role: 'zoomIn' },
        { label: t('Diminuir zoom'), role: 'zoomOut' },
        { type: 'separator' },
        { label: t('Tela cheia'), click: toggleFullScreen }
      ]
    }
  ]));
  rebuildMenu();
  if (settings.startupMode !== 'window') window.maximize();
  if (settings.startupMode === 'fullscreen') {
    inFullscreen = true;
    window.setFullScreen(true);
  }
  window.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) app.relaunch(), app.exit(); });
let quitting = false;
app.on('before-quit', (event) => {
  if (quitting) return;
  const active = Object.values(settings.readingSessions).flat().filter((session) => !session.endedAt);
  if (!active.length) return;
  event.preventDefault();
  quitting = true;
  for (const session of active) finishSession(session, Date.now());
  saveSettings().catch((error) => console.error('Não foi possível salvar as sessões:', error)).finally(() => app.quit());
});

ipcMain.handle('library:list', () => listBooks());
ipcMain.handle('settings:get', async () => {
  return { language: getLanguage(), startupMode: settings.startupMode, theme: settings.theme };
});
ipcMain.handle('settings:update', async (_event, changes) => {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error(t('Configurações inválidas.'));
  if (Object.keys(changes).some((key) => !['language', 'startupMode', 'theme'].includes(key))) throw new Error(t('Configurações inválidas.'));
  if ('language' in changes && !['pt', 'en'].includes(changes.language)) throw new Error(t('Idioma inválido.'));
  if ('startupMode' in changes && !['window', 'maximized', 'fullscreen'].includes(changes.startupMode)) throw new Error(t('Modo de exibição inválido.'));
  if ('theme' in changes && !['light', 'dark'].includes(changes.theme)) throw new Error(t('Tema inválido.'));
  Object.assign(settings, changes);
  await saveSettings();
  if ('language' in changes) rebuildMenu();
  if ('theme' in changes && window) window.setBackgroundColor(settings.theme === 'dark' ? '#1d2420' : '#f7f6f2');
  return { language: getLanguage(), startupMode: settings.startupMode, theme: settings.theme };
});
ipcMain.handle('library:choose', async () => {
  const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: t('Escolha a pasta dos seus livros') });
  if (!result.canceled && result.filePaths[0]) {
    settings.folder = result.filePaths[0];
    await saveSettings();
  }
  return listBooks();
});
ipcMain.handle('book:read', async (_event, id) => new Uint8Array(await fs.readFile(await findBook(id))));
ipcMain.handle('book:notes:list', async (_event, id) => {
  await findBook(id);
  return [...(settings.notes[id] || [])].reverse();
});
ipcMain.handle('book:notes:add', async (_event, id, page, quote, content, anchor) => {
  await findBook(id);
  if (!Number.isSafeInteger(page) || page < 1 || (settings.progress[id]?.total && page > settings.progress[id].total)) throw new Error(t('Página inválida.'));
  if (typeof quote !== 'string' || !quote.trim() || quote.trim().length > 2000) throw new Error(t('Seleção inválida.'));
  if (typeof content !== 'string' || !content.trim() || content.trim().length > 5000) throw new Error(t('Escreva uma nota com até 5000 caracteres.'));
  if (anchor != null && (typeof anchor !== 'object' || !Number.isSafeInteger(anchor.start) ||
    !Number.isSafeInteger(anchor.end) || anchor.start < 0 || anchor.end <= anchor.start || anchor.end > 10000000)) {
    throw new Error(t('Seleção inválida.'));
  }
  const note = { id: crypto.randomUUID(), page, quote: quote.trim(), content: content.trim(), createdAt: new Date().toISOString() };
  if (anchor) note.anchor = { start: anchor.start, end: anchor.end };
  (settings.notes[id] ||= []).push(note);
  await saveSettings();
  return note;
});
ipcMain.handle('book:notes:remove', async (_event, id, noteId) => {
  await findBook(id);
  if (typeof noteId !== 'string' || !/^[0-9a-f-]{36}$/.test(noteId)) throw new Error(t('Nota inválida.'));
  const notes = settings.notes[id] || [];
  const index = notes.findIndex((note) => note.id === noteId);
  if (index < 0) throw new Error(t('Nota não encontrada.'));
  notes.splice(index, 1);
  await saveSettings();
  return true;
});
function getSession(bookId, sessionId) {
  const session = settings.readingSessions[bookId]?.find((item) => item.id === sessionId);
  if (!session) throw new Error(t('Sessão de leitura não encontrada.'));
  return session;
}

ipcMain.handle('book:sessions:list', async (_event, id) => {
  await findBook(id);
  return (settings.readingSessions[id] || []).map(({ id: sessionId, startedAt, endedAt, pages, elapsedMs }) => ({
    id: sessionId, startedAt, endedAt, pagesRead: pages.length, elapsedMs
  })).reverse();
});
ipcMain.handle('book:session:start', async (_event, id, page, total, active) => {
  await findBook(id);
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(total) || total < 1 || page < 1 || page > total || typeof active !== 'boolean') throw new Error(t('Sessão de leitura inválida.'));
  const session = startSession(crypto.randomUUID(), page, total, active, Date.now());
  (settings.readingSessions[id] ||= []).push(session);
  await saveSettings();
  return session.id;
});
ipcMain.handle('book:session:visit', async (_event, id, sessionId, page) => {
  visitPage(getSession(id, sessionId), page, Date.now());
  await saveSettings();
});
ipcMain.handle('book:session:activity', async (_event, id, sessionId, active) => {
  if (typeof active !== 'boolean') throw new Error(t('Estado de leitura inválido.'));
  changeActivity(getSession(id, sessionId), active, Date.now());
  await saveSettings();
});
ipcMain.handle('book:session:pulse', async (_event, id, sessionId) => {
  const session = getSession(id, sessionId);
  if (session.endedAt || session.activeSince === null) return;
  changeActivity(session, true, Date.now());
  await saveSettings();
});
ipcMain.handle('book:session:end', async (_event, id, sessionId) => {
  finishSession(getSession(id, sessionId), Date.now());
  await saveSettings();
});
ipcMain.handle('category:create', async (_event, input) => {
  if (typeof input !== 'string') throw new Error(t('Nome de categoria inválido.'));
  const name = input.trim();
  if (!name || name.length > 60) throw new Error(t('Informe um nome com até 60 caracteres.'));
  if (settings.categories.some((category) => category.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) throw new Error(t('Já existe uma categoria com esse nome.'));
  settings.categories.push({ id: crypto.randomUUID(), name });
  await saveSettings();
  return listBooks();
});
ipcMain.handle('book:categories', async (_event, id, categoryIds) => {
  await findBook(id);
  if (!Array.isArray(categoryIds) || categoryIds.some((categoryId) => !settings.categories.some((category) => category.id === categoryId))) throw new Error(t('Categoria inválida.'));
  settings.bookCategories[id] = [...new Set(categoryIds)];
  await saveSettings();
  return listBooks();
});
ipcMain.handle('book:progress', async (_event, id, page, total, opened) => {
  await findBook(id);
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(total) || total < 1 || page < 1 || page > total || typeof opened !== 'boolean') throw new Error(t('Progresso inválido.'));
  const previous = settings.progress[id];
  settings.progress[id] = { page, total, lastOpened: opened ? new Date().toISOString() : previous?.lastOpened || null };
  await saveSettings();
});
ipcMain.handle('cover:choose', async (_event, id) => {
  const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Imagens', extensions: ['jpg', 'jpeg', 'png'] }] });
  if (!result.canceled && result.filePaths[0]) await saveCover(id, await fs.readFile(result.filePaths[0]));
  return listBooks();
});
ipcMain.handle('cover:url', async (_event, id, input) => {
  await findBook(id);
  let url;
  try { url = new URL(input); } catch { throw new Error(t('Informe uma URL válida.')); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error(t('Use uma URL HTTP ou HTTPS.'));
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(t('Não foi possível baixar a imagem.'));
  if (Number(response.headers.get('content-length')) > 10 * 1024 * 1024) throw new Error(t('A imagem deve ter no máximo 10 MB.'));
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 10 * 1024 * 1024) { await reader.cancel(); throw new Error(t('A imagem deve ter no máximo 10 MB.')); }
    chunks.push(Buffer.from(value));
  }
  await saveCover(id, Buffer.concat(chunks));
  return listBooks();
});
