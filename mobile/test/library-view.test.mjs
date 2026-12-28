import test from 'node:test';
import assert from 'node:assert/strict';
import { searchBooks, progressPercent } from '../src/library-view.mjs';

test('searches titles without changing category selection, including combined filters', () => {
  const books = [
    { name: 'Física básica', categoryIds: ['science'] },
    { name: 'Física avançada', categoryIds: ['study'] },
    { name: 'Romance', categoryIds: ['fiction'] }
  ];
  const selected = new Set(['science', 'study']);
  assert.deepEqual(searchBooks(books, selected, ' FÍSICA ', 'pt-BR'), books.slice(0, 2));
  assert.deepEqual(searchBooks(books, selected, 'avançada', 'pt-BR'), [books[1]]);
  assert.deepEqual(searchBooks(books, selected, 'romance', 'pt-BR'), []);
  assert.deepEqual(searchBooks(books, new Set(), '', 'pt-BR'), books);
  assert.deepEqual([...selected], ['science', 'study']);
});

test('shows rounded reading percentage without inventing a total for unread PDFs', () => {
  assert.equal(progressPercent(15, 801), 2);
  assert.equal(progressPercent(1, 3), 33);
  assert.equal(progressPercent(3, 3), 100);
  assert.equal(progressPercent(1, null), 0);
  assert.equal(progressPercent(0, 0), 0);
  assert.equal(progressPercent(5, 3), 100);
});
