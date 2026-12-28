import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileTranslate } from '../src/i18n.mjs';

test('mobile reuses desktop translations and translates its own labels', () => {
  assert.equal(mobileTranslate('Minha biblioteca', 'en'), 'My library');
  assert.equal(mobileTranslate('Abrir página {page}', 'en', { page: 8 }), 'Open page 8');
  assert.equal(mobileTranslate('Página {page}', 'en', { page: 2 }), 'Page 2');
  assert.equal(mobileTranslate('Remover livro', 'pt'), 'Remover livro');
  assert.equal(mobileTranslate('Categorias', 'en'), 'Categories');
  assert.equal(mobileTranslate('Nenhum livro nas categorias selecionadas.', 'en'), 'No books in the selected categories.');
  assert.equal(mobileTranslate('Já existe uma categoria com esse nome.', 'en'), 'A category with that name already exists.');
});
