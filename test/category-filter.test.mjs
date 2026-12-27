import test from 'node:test';
import assert from 'node:assert/strict';
import { toggleCategory, selectSidebarCategory, filterBooks } from '../src/category-filter.mjs';

test('categorias da barra da home podem ser combinadas e desmarcadas individualmente', () => {
  const selected = new Set();
  const books = [
    { name: 'A', categoryIds: ['ficcao'] },
    { name: 'B', categoryIds: ['historia'] },
    { name: 'C', categoryIds: ['ficcao', 'historia'] },
    { name: 'D', categoryIds: [] }
  ];
  toggleCategory(selected, 'ficcao');
  assert.deepEqual(filterBooks(books, selected).map((book) => book.name), ['A', 'C']);
  toggleCategory(selected, 'historia');
  assert.deepEqual([...selected], ['ficcao', 'historia']);
  assert.deepEqual(filterBooks(books, selected).map((book) => book.name), ['A', 'B', 'C']);
  toggleCategory(selected, 'ficcao');
  assert.deepEqual(filterBooks(books, selected).map((book) => book.name), ['B', 'C']);
  selected.clear();
  assert.equal(filterBooks(books, selected), books);
});

test('menu lateral troca de categoria e um segundo clique limpa o filtro', () => {
  const selected = new Set(['ficcao', 'historia']);
  selectSidebarCategory(selected, 'historia');
  assert.deepEqual([...selected], ['historia']);
  selectSidebarCategory(selected, 'ficcao');
  assert.deepEqual([...selected], ['ficcao']);
  selectSidebarCategory(selected, 'ficcao');
  assert.equal(selected.size, 0);
});
