import { startSession, visitPage, changeActivity, pulseSession, finishSession, recoverSessions, summarizeSessionsByDay } from './reading-history.mjs';

const DB_NAME = 'entrelinhas-mobile';
const DB_VERSION = 4;
let connection;

function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('bookId', 'bookId');
        }
        if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers');
        if (!db.objectStoreNames.contains('categories')) db.createObjectStore('categories', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      connection = null;
      throw error;
    });
  }
  return connection;
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted'));
  });
}

export async function listBooks() {
  const db = await database();
  const tx = db.transaction('books', 'readonly');
  const books = await result(tx.objectStore('books').getAll());
  return books
    .map((book) => ({ ...book, categoryIds: book.categoryIds || [] }))
    .sort((a, b) => (b.lastOpened || b.addedAt).localeCompare(a.lastOpened || a.addedAt));
}

export async function getBook(id) {
  const db = await database();
  const book = await result(db.transaction('books', 'readonly').objectStore('books').get(id));
  return book ? { ...book, categoryIds: book.categoryIds || [] } : undefined;
}

export async function listCategories() {
  const db = await database();
  const categories = await result(db.transaction('categories', 'readonly').objectStore('categories').getAll());
  return categories.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function createCategory(input) {
  if (typeof input !== 'string') throw new Error('Nome de categoria inválido.');
  const name = input.trim();
  if (!name || name.length > 60) throw new Error('Informe um nome com até 60 caracteres.');
  const db = await database();
  const tx = db.transaction('categories', 'readwrite');
  const finished = done(tx);
  const store = tx.objectStore('categories');
  const existing = store.getAll();
  let duplicate = false;
  existing.onsuccess = () => {
    if (existing.result.some((category) => category.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
      duplicate = true;
      tx.abort();
      return;
    }
    store.put({ id: crypto.randomUUID(), name, createdAt: new Date().toISOString() });
  };
  try { await finished; }
  catch (error) {
    if (duplicate) throw new Error('Já existe uma categoria com esse nome.');
    throw error;
  }
}

export async function setBookCategories(id, categoryIds) {
  if (!Array.isArray(categoryIds)) throw new Error('Categoria inválida.');
  const db = await database();
  const tx = db.transaction(['books', 'categories'], 'readwrite');
  const finished = done(tx);
  const categories = tx.objectStore('categories').getAllKeys();
  const bookRequest = tx.objectStore('books').get(id);
  const [validIds, book] = await Promise.all([result(categories), result(bookRequest)]);
  if (!book || categoryIds.some((categoryId) => !validIds.includes(categoryId))) {
    tx.abort();
    await finished.catch(() => {});
    throw new Error('Categoria inválida.');
  }
  const updated = { ...book, categoryIds: [...new Set(categoryIds)] };
  tx.objectStore('books').put(updated);
  await finished;
  return updated;
}

export async function getBookFile(id) {
  const db = await database();
  return result(db.transaction('files', 'readonly').objectStore('files').get(id));
}

export async function getBookCover(id) {
  const db = await database();
  return result(db.transaction('covers', 'readonly').objectStore('covers').get(id));
}

export async function saveBookCover(id, image) {
  const db = await database();
  const tx = db.transaction(['books', 'covers'], 'readwrite');
  const finished = done(tx);
  const exists = tx.objectStore('books').get(id);
  exists.onsuccess = () => {
    if (exists.result) tx.objectStore('covers').put(image, id);
  };
  await finished;
}

export async function addBook(file, nativeFiles = null, extra = {}) {
  const format = /\.jri$/i.test(file.name) ? 'jri' : 'pdf';
  const book = {
    id: crypto.randomUUID(),
    name: file.name.replace(/\.(pdf|jri)$/i, ''),
    format,
    size: file.size,
    addedAt: new Date().toISOString(),
    lastOpened: null,
    page: 1,
    total: null,
    categoryIds: extra.categoryIds || [],
    convertedFrom: extra.convertedFrom || null,
    notes: []
  };
  if (nativeFiles) book.filePath = await nativeFiles.store(file, book.id, book.name);
  try {
    const db = await database();
    const tx = db.transaction(['books', 'files'], 'readwrite');
    const finished = done(tx);
    if (!nativeFiles) tx.objectStore('files').put(file, book.id);
    tx.objectStore('books').put(book);
    await finished;
    return book;
  } catch (error) {
    if (book.filePath) await nativeFiles.remove(book.filePath).catch(() => {});
    throw error;
  }
}

export async function replaceBookFile(book, file, nativeFiles = null) {
  if (book.format !== 'jri' || !/\.jri$/i.test(file.name)) throw new Error('Arquivo JRI inválido.');
  const updated = { ...book, size: file.size };
  if (nativeFiles) {
    // Write to a new path first. A failed copy must never destroy the old JRI.
    const path = await nativeFiles.store(file, crypto.randomUUID(), book.name);
    try {
      updated.filePath = path;
      await saveBook(updated);
    } catch (error) {
      await nativeFiles.remove(path).catch(() => {});
      throw error;
    }
    if (book.filePath) await nativeFiles.remove(book.filePath).catch(() => {});
    else await removeStoredFile(book.id).catch(() => {});
  } else {
    const db = await database();
    const tx = db.transaction(['books', 'files'], 'readwrite');
    const finished = done(tx);
    tx.objectStore('files').put(file, book.id);
    tx.objectStore('books').put(updated);
    await finished;
  }
  return updated;
}

export async function saveBook(book) {
  const db = await database();
  const tx = db.transaction('books', 'readwrite');
  const finished = done(tx);
  tx.objectStore('books').put(book);
  await finished;
}

export async function removeStoredFile(id) {
  const db = await database();
  const tx = db.transaction('files', 'readwrite');
  const finished = done(tx);
  tx.objectStore('files').delete(id);
  await finished;
}

export async function migrateBooks(nativeFiles, onProgress = () => {}) {
  const books = await listBooks();
  for (const book of books) {
    const file = await getBookFile(book.id);
    if (!file) continue;
    if (book.filePath) {
      await removeStoredFile(book.id);
      continue;
    }
    onProgress(book);
    const path = await nativeFiles.store(file, book.id, book.name);
    try {
      await saveBook({ ...book, filePath: path });
    } catch (error) {
      await nativeFiles.remove(path).catch(() => {});
      throw error;
    }
    await removeStoredFile(book.id);
  }
}

export async function removeBook(id, nativeFiles = null) {
  const book = await getBook(id);
  if (book?.filePath && nativeFiles) {
    try { await nativeFiles.remove(book.filePath); }
    catch (error) {
      if (error.code !== 'OS-PLUG-FILE-0008') throw error;
    }
  }
  const db = await database();
  const tx = db.transaction(['books', 'files', 'sessions', 'covers'], 'readwrite');
  const finished = done(tx);
  tx.objectStore('books').delete(id);
  tx.objectStore('files').delete(id);
  tx.objectStore('covers').delete(id);
  const sessions = tx.objectStore('sessions');
  const cursor = sessions.index('bookId').openKeyCursor(IDBKeyRange.only(id));
  cursor.onsuccess = () => {
    if (!cursor.result) return;
    sessions.delete(cursor.result.primaryKey);
    cursor.result.continue();
  };
  await finished;
}

export async function startReadingSession(bookId, page, total, active) {
  const session = startSession(crypto.randomUUID(), bookId, page, total, active, Date.now());
  const db = await database();
  const tx = db.transaction('sessions', 'readwrite');
  const finished = done(tx);
  tx.objectStore('sessions').put(session);
  await finished;
  return session.id;
}

async function updateSession(id, update) {
  const db = await database();
  const tx = db.transaction('sessions', 'readwrite');
  const finished = done(tx);
  const store = tx.objectStore('sessions');
  const request = store.get(id);
  request.onsuccess = () => {
    if (!request.result) return;
    update(request.result, Date.now());
    store.put(request.result);
  };
  await finished;
}

export const visitReadingPage = (id, page) => updateSession(id, (session, now) => visitPage(session, page, now));
export const setReadingActivity = (id, active) => updateSession(id, (session, now) => changeActivity(session, active, now));
export const pulseReadingSession = (id) => updateSession(id, (session, now) => pulseSession(session, now));
export const endReadingSession = (id) => updateSession(id, (session, now) => finishSession(session, now));

export async function recoverReadingSessions() {
  const db = await database();
  const tx = db.transaction('sessions', 'readwrite');
  const finished = done(tx);
  const store = tx.objectStore('sessions');
  const request = store.getAll();
  request.onsuccess = () => {
    for (const session of recoverSessions(request.result)) store.put(session);
  };
  await finished;
}

export async function readingHistory(bookId) {
  const db = await database();
  const sessions = await result(db.transaction('sessions', 'readonly').objectStore('sessions').index('bookId').getAll(IDBKeyRange.only(bookId)));
  return summarizeSessionsByDay(sessions);
}
