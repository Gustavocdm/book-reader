const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeApp() {
  const handlers = {};
  const files = new Map();
  const mockFs = {
    mkdir: async () => {},
    writeFile: async (file, data) => { files.set(file, data); },
    readdir: async () => [{ name: 'Livro.pdf', isFile: () => true }]
  };
  const electron = {
    app: { getPath: () => 'app-data', whenReady: () => new Promise(() => {}), on: () => {} },
    BrowserWindow: class {},
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: ['books'] }) },
    ipcMain: { handle: (name, handler) => { handlers[name] = handler; } }
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (name) => name === 'electron' ? electron : name === 'node:fs/promises' ? mockFs : require(name),
    __dirname: path.join(__dirname, '..', 'src'),
    console, Buffer, URL, process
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
