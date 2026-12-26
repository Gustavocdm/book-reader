const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

let window;
let settings = { folder: null, covers: {}, progress: {}, categories: [], bookCategories: {} };
let settingsWrite = Promise.resolve();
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
    settings = { folder: saved.folder || null, covers: saved.covers || {}, progress: saved.progress || {}, categories: saved.categories || [], bookCategories: saved.bookCategories || {} };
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
      .sort((a, b) => (b.progress?.lastOpened || '').localeCompare(a.progress?.lastOpened || '') || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
    return { folder: settings.folder, books, categories: settings.categories };
  } catch {
    return { folder: settings.folder, books: [], categories: settings.categories, error: 'Não foi possível acessar a pasta. Escolha outra pasta ou tente atualizar.' };
  }
}

async function findBook(id) {
  if (!settings.folder || !/^[a-f0-9]{64}$/.test(id)) throw new Error('Livro inválido.');
  const entries = await fs.readdir(settings.folder, { withFileTypes: true });
  const entry = entries.find((item) => item.isFile() && path.extname(item.name).toLowerCase() === '.pdf' && bookId(path.join(settings.folder, item.name)) === id);
  if (!entry) throw new Error('Livro não encontrado. Atualize a biblioteca.');
  return path.join(settings.folder, entry.name);
}

async function saveCover(id, data) {
  await findBook(id);
  if (data.length > 10 * 1024 * 1024) throw new Error('A imagem deve ter no máximo 10 MB.');
  const png = data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpg = data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (!png && !jpg) throw new Error('Escolha uma imagem JPG ou PNG válida.');
  await fs.mkdir(coverDir(), { recursive: true });
  const target = path.join(coverDir(), `${id}.${png ? 'png' : 'jpg'}`);
  await fs.writeFile(target, data);
  settings.covers[id] = target;
  await saveSettings();
}

app.whenReady().then(async () => {
  await loadSettings();
  window = new BrowserWindow({
    width: 1440, height: 900, minWidth: 800, minHeight: 600,
    backgroundColor: '#f7f6f2',
    title: 'Entrelinhas',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  let wasMaximized = true;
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
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      if (!window.isFullScreen()) {
        wasMaximized = window.isMaximized();
        if (!wasMaximized) windowBounds = window.getBounds();
        inFullscreen = true;
      }
      window.setFullScreen(!window.isFullScreen());
      event.preventDefault();
    }
  });
  window.maximize();
  inFullscreen = true;
  window.setFullScreen(true);
  window.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) app.relaunch(), app.exit(); });

ipcMain.handle('library:list', () => listBooks());
ipcMain.handle('library:choose', async () => {
  const result = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'Escolha a pasta dos seus livros' });
  if (!result.canceled && result.filePaths[0]) {
    settings.folder = result.filePaths[0];
    await saveSettings();
  }
  return listBooks();
});
ipcMain.handle('book:read', async (_event, id) => new Uint8Array(await fs.readFile(await findBook(id))));
ipcMain.handle('category:create', async (_event, input) => {
  if (typeof input !== 'string') throw new Error('Nome de categoria inválido.');
  const name = input.trim();
  if (!name || name.length > 60) throw new Error('Informe um nome com até 60 caracteres.');
  if (settings.categories.some((category) => category.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) throw new Error('Já existe uma categoria com esse nome.');
  settings.categories.push({ id: crypto.randomUUID(), name });
  await saveSettings();
  return listBooks();
});
ipcMain.handle('book:categories', async (_event, id, categoryIds) => {
  await findBook(id);
  if (!Array.isArray(categoryIds) || categoryIds.some((categoryId) => !settings.categories.some((category) => category.id === categoryId))) throw new Error('Categoria inválida.');
  settings.bookCategories[id] = [...new Set(categoryIds)];
  await saveSettings();
  return listBooks();
});
ipcMain.handle('book:progress', async (_event, id, page, total, opened) => {
  await findBook(id);
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(total) || total < 1 || page < 1 || page > total || typeof opened !== 'boolean') throw new Error('Progresso inválido.');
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
  try { url = new URL(input); } catch { throw new Error('Informe uma URL válida.'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Use uma URL HTTP ou HTTPS.');
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Não foi possível baixar a imagem.');
  if (Number(response.headers.get('content-length')) > 10 * 1024 * 1024) throw new Error('A imagem deve ter no máximo 10 MB.');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 10 * 1024 * 1024) { await reader.cancel(); throw new Error('A imagem deve ter no máximo 10 MB.'); }
    chunks.push(Buffer.from(value));
  }
  await saveCover(id, Buffer.concat(chunks));
  return listBooks();
});
