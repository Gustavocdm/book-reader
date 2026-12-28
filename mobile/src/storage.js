const DB_NAME = 'entrelinhas-mobile';
const DB_VERSION = 1;
let connection;

function database() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('books', { keyPath: 'id' });
        request.result.createObjectStore('files');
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
  return books.sort((a, b) => (b.lastOpened || b.addedAt).localeCompare(a.lastOpened || a.addedAt));
}

export async function getBook(id) {
  const db = await database();
  return result(db.transaction('books', 'readonly').objectStore('books').get(id));
}

export async function getBookFile(id) {
  const db = await database();
  return result(db.transaction('files', 'readonly').objectStore('files').get(id));
}

export async function addBook(file) {
  const book = {
    id: crypto.randomUUID(),
    name: file.name.replace(/\.pdf$/i, ''),
    size: file.size,
    addedAt: new Date().toISOString(),
    lastOpened: null,
    page: 1,
    total: null,
    notes: []
  };
  const db = await database();
  const tx = db.transaction(['books', 'files'], 'readwrite');
  const finished = done(tx);
  tx.objectStore('files').put(file, book.id);
  tx.objectStore('books').put(book);
  await finished;
  return book;
}

export async function saveBook(book) {
  const db = await database();
  const tx = db.transaction('books', 'readwrite');
  const finished = done(tx);
  tx.objectStore('books').put(book);
  await finished;
}

export async function removeBook(id) {
  const db = await database();
  const tx = db.transaction(['books', 'files'], 'readwrite');
  const finished = done(tx);
  tx.objectStore('books').delete(id);
  tx.objectStore('files').delete(id);
  await finished;
}
