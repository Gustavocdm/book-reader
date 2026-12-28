import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addBook, replaceBookFile, getBook, getBookFile, getBookCover, saveBookCover, saveBook, migrateBooks, removeBook,
  listBooks, listCategories, createCategory, setBookCategories,
  startReadingSession, visitReadingPage, setReadingActivity, pulseReadingSession,
  endReadingSession, recoverReadingSessions, readingHistory
} from '../src/storage.js';

test('upgrades the old library without losing books or files', async () => {
  const request = indexedDB.open('entrelinhas-mobile', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('books', { keyPath: 'id' });
    request.result.createObjectStore('files');
  };
  const db = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  const book = await addBook(new File(['%PDF-old'], 'Before.pdf'));
  assert.ok(await getBookFile(book.id));
  assert.ok((await getBook(book.id)).name === 'Before');
  assert.deepEqual((await getBook(book.id)).categoryIds, []);
  await removeBook(book.id);
});

test('creates categories and assigns multiple categories without changing PDFs or other books', async () => {
  const first = await addBook(new File(['%PDF-one'], 'One.pdf'));
  const second = await addBook(new File(['%PDF-two'], 'Two.pdf'));
  await createCategory(' Ficção ');
  await createCategory('Ciência');
  const categories = await listCategories();
  assert.equal(categories.length, 2);
  assert.deepEqual(categories.map((item) => item.name).sort(), ['Ciência', 'Ficção']);
  await assert.rejects(createCategory('FICÇÃO'), /Já existe uma categoria/);
  await assert.rejects(createCategory(' '), /Informe um nome/);
  await assert.rejects(createCategory('a'.repeat(61)), /Informe um nome/);
  await assert.rejects(setBookCategories(first.id, ['missing']), /Categoria inválida/);
  assert.deepEqual((await getBook(first.id)).categoryIds, []);
  const ids = categories.map((item) => item.id);
  await setBookCategories(first.id, [...ids, ids[0]]);
  assert.deepEqual((await getBook(first.id)).categoryIds, ids);
  assert.deepEqual((await getBook(second.id)).categoryIds, []);
  assert.ok(await getBookFile(first.id));
  assert.deepEqual((await listBooks()).find((item) => item.id === first.id).categoryIds, ids);
  await setBookCategories(first.id, []);
  assert.deepEqual((await getBook(first.id)).categoryIds, []);
  await removeBook(first.id);
  await removeBook(second.id);
  assert.equal((await listCategories()).length, 2);
});

test('migrates an existing book to the folder without losing metadata or keeping two copies', async () => {
  const old = await addBook(new File(['%PDF-1.4\nold'], 'Legacy.pdf', { type: 'application/pdf' }));
  const paths = new Map();
  const native = {
    async store(file, id) {
      const path = `Entrelinhas/${id}.pdf`;
      paths.set(path, await file.arrayBuffer());
      return path;
    },
    async remove(path) { paths.delete(path); }
  };
  await migrateBooks(native);
  const book = await getBook(old.id);
  assert.equal(book.name, 'Legacy');
  assert.equal(book.page, 1);
  assert.equal(book.filePath, `Entrelinhas/${old.id}.pdf`);
  assert.equal((await getBookFile(old.id)), undefined);
  assert.equal(paths.size, 1);
  await migrateBooks(native);
  assert.equal(paths.size, 1);
  await removeBook(old.id, native);
  assert.equal(paths.size, 0);
});

test('failed migration keeps the original book and PDF intact', async () => {
  const old = await addBook(new File(['%PDF-1.4\nold'], 'Keep.pdf', { type: 'application/pdf' }));
  await assert.rejects(migrateBooks({ store: async () => { throw new Error('disk full'); } }), /disk full/);
  assert.equal((await getBook(old.id)).filePath, undefined);
  assert.ok(await getBookFile(old.id));
  await removeBook(old.id);
});

test('reconverts a JRI without deleting its notes, progress or old file on failure', async () => {
  const paths = new Map();
  const native = {
    async store(file, id) {
      const path = `Entrelinhas/${id}.jri`;
      paths.set(path, await file.text());
      return path;
    },
    async remove(path) { paths.delete(path); }
  };
  const original = await addBook(new File(['old'], 'Reconvert.jri'), native);
  original.notes = [{ id: 'note', page: 2, content: 'Lembrete' }];
  original.page = 2;
  original.total = 4;
  await saveBook(original);
  const oldPath = original.filePath;
  await assert.rejects(replaceBookFile(original, new File(['new'], 'Reconvert.jri'),
    { store: async () => { throw new Error('disk full'); } }), /disk full/);
  assert.equal(paths.get(oldPath), 'old');
  const updated = await replaceBookFile(original, new File(['new'], 'Reconvert.jri'), native);
  assert.equal(updated.id, original.id);
  assert.notEqual(updated.filePath, oldPath);
  assert.equal(paths.get(updated.filePath), 'new');
  assert.equal(paths.has(oldPath), false);
  assert.equal((await getBook(original.id)).page, 2);
  assert.deepEqual((await getBook(original.id)).notes, original.notes);
  await removeBook(original.id, native);
  assert.equal(paths.size, 0);
});

test('persists a thumbnail separately and deletes it with the book', async () => {
  const book = await addBook(new File(['%PDF-cover'], 'Cover.pdf'));
  await saveBookCover(book.id, 'data:image/jpeg;base64,cover');
  assert.equal(await getBookCover(book.id), 'data:image/jpeg;base64,cover');
  assert.ok(await getBookFile(book.id));
  await removeBook(book.id);
  assert.equal(await getBookCover(book.id), undefined);
  await saveBookCover(book.id, 'data:image/jpeg;base64,stale');
  assert.equal(await getBookCover(book.id), undefined);
});

test('persists sessions and removes their history when a book is removed', async () => {
  const book = await addBook(new File(['%PDF-new'], 'History.pdf'));
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const id = await startReadingSession(book.id, 1, 3, true);
    now += 15000;
    await visitReadingPage(id, 2);
    await visitReadingPage(id, 1);
    await setReadingActivity(id, false);
    now += 60000;
    await pulseReadingSession(id);
    assert.deepEqual(await readingHistory(book.id), []);
    await setReadingActivity(id, true);
    now += 15000;
    await endReadingSession(id);
    const days = await readingHistory(book.id);
    assert.equal(days.length, 1);
    assert.equal(days[0].sessionCount, 1);
    assert.equal(days[0].pagesRead, 2);
    assert.equal(days[0].elapsedMs, 30000);
    await recoverReadingSessions();
    assert.deepEqual(await readingHistory(book.id), days);
    await removeBook(book.id);
    assert.deepEqual(await readingHistory(book.id), []);
  } finally {
    Date.now = originalNow;
  }
});
