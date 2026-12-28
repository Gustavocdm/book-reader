import test from 'node:test';
import assert from 'node:assert/strict';
import { bookFilePath, createNativeBookFiles } from '../src/native-files.mjs';

test('creates a public folder, stores and reads a PDF in bounded chunks', async () => {
  const files = new Map();
  const calls = [];
  const fs = {
    checkPermissions: async () => ({ publicStorage: 'granted' }),
    mkdir: async ({ path }) => { calls.push(['mkdir', path]); },
    writeFile: async ({ path, data }) => { files.set(path, Buffer.from(data, 'base64')); },
    appendFile: async ({ path, data }) => { files.set(path, Buffer.concat([files.get(path), Buffer.from(data, 'base64')])); },
    stat: async ({ path }) => ({ size: files.get(path).length }),
    readFile: async ({ path, offset, length }) => ({ data: files.get(path).subarray(offset, offset + length).toString('base64') }),
    deleteFile: async ({ path }) => { files.delete(path); }
  };
  const store = createNativeBookFiles(fs, 'DOCUMENTS');
  const data = new Uint8Array(400_000);
  for (let i = 0; i < data.length; i++) data[i] = i % 251;
  const path = await store.store(new Blob([data]), 'abc', 'Book/Title');
  assert.equal(path, bookFilePath('Book/Title', 'abc'));
  assert.deepEqual(calls, [['mkdir', 'Entrelinhas']]);
  assert.equal(await store.size(path), data.length);
  assert.deepEqual(await store.read(path, 100, 300_100), data.slice(100, 300_100));
  await store.remove(path);
  assert.equal(files.size, 0);
});

test('stores a converted JRI beside PDFs with a distinct extension', async () => {
  const files = new Map();
  const fs = {
    checkPermissions: async () => ({ publicStorage: 'granted' }),
    mkdir: async () => {},
    writeFile: async ({ path, data }) => { files.set(path, Buffer.from(data, 'base64')); },
    appendFile: async ({ path, data }) => { files.set(path, Buffer.concat([files.get(path), Buffer.from(data, 'base64')])); },
    stat: async ({ path }) => ({ size: files.get(path).length }),
    readFile: async ({ path, offset, length }) => ({ data: files.get(path).subarray(offset, offset + length).toString('base64') }),
    deleteFile: async ({ path }) => { files.delete(path); }
  };
  const store = createNativeBookFiles(fs, 'DOCUMENTS');
  const contents = new TextEncoder().encode('JRI1\nbook content');
  const file = new File([contents], 'Book.jri');
  const path = await store.store(file, 'converted', 'Book');
  assert.equal(path, bookFilePath('Book', 'converted', 'jri'));
  assert.deepEqual(await store.read(path, 0, contents.length), contents);
});
