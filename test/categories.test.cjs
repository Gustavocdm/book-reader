const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeApp(locale = 'pt-BR', bookNames = ['Livro.pdf'], clock = () => Date.now()) {
  const handlers = {};
  const files = new Map();
  const mockFs = {
    mkdir: async () => {},
    writeFile: async (file, data) => { files.set(file, data); },
    readdir: async () => bookNames.map((name) => ({ name, isFile: () => true }))
  };
  const electron = {
    app: { getPath: () => 'app-data', getLocale: () => locale, whenReady: () => new Promise(() => {}), on: () => {} },
    BrowserWindow: class {},
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ['books'] }) },
    ipcMain: { handle: (name, handler) => { handlers[name] = handler; } }
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (name) => name === 'electron' ? electron : name === 'node:fs/promises' ? mockFs : name === './reading-sessions' ? require('../src/reading-sessions') : require(name),
    __dirname: path.join(__dirname, '..', 'src'),
    console, Buffer, URL, process,
    Date: class extends Date { static now() { return clock(); } }
  });
  return { handlers, files };
}

test('categorias são criadas, associadas e persistidas sem alterar os PDFs', async () => {
  const { handlers, files } = makeApp();
  const invoke = (name, ...args) => handlers[name]({}, ...args);
  let library = await invoke('category:create', '  Ficção  ');
  assert.equal(library.categories[0].name, 'Ficção');
  await assert.rejects(invoke('category:create', 'ficção'), /Já existe/);
  library = await invoke('category:create', 'Aventura');
  const ids = Array.from(library.categories, (category) => category.id);
  library = await invoke('library:choose');
  const book = library.books[0];
  library = await invoke('book:categories', book.id, ids);
  assert.deepEqual(Array.from(library.books[0].categoryIds), ids);
  library = await invoke('book:categories', book.id, [ids[1]]);
  assert.deepEqual(Array.from(library.books[0].categoryIds), [ids[1]]);
  await assert.rejects(invoke('book:categories', book.id, ['inexistente']), /Categoria inválida/);
  const saved = JSON.parse(files.get(path.join('app-data', 'settings.json')));
  assert.deepEqual(saved.bookCategories[book.id], [ids[1]]);
  assert.equal(files.size, 1);
});

test('configurações de idioma, tema e modo de abertura são persistidas com validação', async () => {
  const { handlers, files } = makeApp();
  const invoke = (name, ...args) => handlers[name]({}, ...args);
  assert.deepEqual(JSON.parse(JSON.stringify(await invoke('settings:get'))), { language: 'pt', startupMode: 'fullscreen', theme: 'light' });
  const updated = await invoke('settings:update', { language: 'en', startupMode: 'window', theme: 'dark' });
  assert.deepEqual(JSON.parse(JSON.stringify(updated)), { language: 'en', startupMode: 'window', theme: 'dark' });
  await assert.rejects(invoke('settings:update', { startupMode: 'invalid' }), /Modo de exibição inválido/);
  await assert.rejects(invoke('settings:update', { theme: 'invalid' }), /Tema inválido/);
  const saved = JSON.parse(files.get(path.join('app-data', 'settings.json')));
  assert.equal(saved.language, 'en');
  assert.equal(saved.startupMode, 'window');
  assert.equal(saved.theme, 'dark');
});

test('idioma inicial usa inglês quando o sistema não está em português', async () => {
  const { handlers } = makeApp('es-ES');
  assert.equal((await handlers['settings:get']()).language, 'en');
});

test('histórico de sessões é salvo e retornado para o livro', async () => {
  let now = Date.now();
  const { handlers, files } = makeApp('pt-BR', ['Livro.pdf'], () => now);
  const invoke = (name, ...args) => handlers[name]({}, ...args);
  const { books } = await invoke('library:choose');
  const id = books[0].id;
  const sessionId = await invoke('book:session:start', id, 4, 20, false);
  await invoke('book:session:visit', id, sessionId, 5);
  await invoke('book:session:visit', id, sessionId, 4);
  await invoke('book:session:activity', id, sessionId, true);
  now += 15000;
  await invoke('book:session:pulse', id, sessionId);
  assert.deepEqual(await invoke('book:sessions:list', id), []);
  now += 15000;
  await invoke('book:session:end', id, sessionId);
  const history = await invoke('book:sessions:list', id);
  assert.equal(history.length, 1);
  assert.equal(history[0].pagesRead, 2);
  assert.equal(history[0].sessionCount, 1);
  assert.match(history[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(typeof history[0].elapsedMs, 'number');
  const saved = JSON.parse(files.get(path.join('app-data', 'settings.json')));
  assert.deepEqual(saved.readingSessions[id][0].pages, [4, 5]);
  await assert.rejects(invoke('book:session:visit', id, sessionId, 21), /encerrada/);
});

test('anotações guardam o trecho e a página e permanecem isoladas por livro', async () => {
  const { handlers, files } = makeApp('pt-BR', ['Livro.pdf', 'Outro.pdf']);
  const invoke = (name, ...args) => handlers[name]({}, ...args);
  const { books } = await invoke('library:choose');
  const id = books[0].id;
  await assert.rejects(invoke('book:notes:add', id, 0, 'Um trecho', 'Minha nota'), /Página inválida/);
  await assert.rejects(invoke('book:notes:add', id, 1, '  ', 'Minha nota'), /Seleção inválida/);
  await assert.rejects(invoke('book:notes:add', id, 1, 'Um trecho', '  '), /Escreva uma nota/);
  await assert.rejects(invoke('book:notes:add', id, 2, 'Um trecho', 'Minha nota', { start: 8, end: 3 }), /Seleção inválida/);
  await invoke('book:notes:add', id, 2, '  Um trecho  ', '  Minha nota  ', { start: 12, end: 22 });
  const notes = await invoke('book:notes:list', id);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].page, 2);
  assert.equal(notes[0].quote, 'Um trecho');
  assert.equal(notes[0].content, 'Minha nota');
  assert.deepEqual(JSON.parse(JSON.stringify(notes[0].anchor)), { start: 12, end: 22 });
  assert.ok(notes[0].createdAt);
  assert.equal((await invoke('book:notes:list', books[1].id)).length, 0);
  await assert.rejects(invoke('book:notes:list', 'inexistente'), /Livro inválido/);
  const saved = JSON.parse(files.get(path.join('app-data', 'settings.json')));
  assert.equal(saved.notes[id][0].content, 'Minha nota');
  await assert.rejects(invoke('book:notes:remove', books[1].id, notes[0].id), /Nota não encontrada/);
  await assert.rejects(invoke('book:notes:remove', id, 'inexistente'), /Nota inválida/);
  assert.equal(await invoke('book:notes:remove', id, notes[0].id), true);
  assert.equal((await invoke('book:notes:list', id)).length, 0);
  assert.equal(JSON.parse(files.get(path.join('app-data', 'settings.json'))).notes[id].length, 0);
});
