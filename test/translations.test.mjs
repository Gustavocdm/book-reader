import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLanguage, translate } from '../src/translations.mjs';

test('usa português apenas para locales portugueses e inglês nos demais casos', () => {
  assert.equal(resolveLanguage(null, 'pt-BR'), 'pt');
  assert.equal(resolveLanguage(null, 'pt-PT'), 'pt');
  assert.equal(resolveLanguage(null, 'es-ES'), 'en');
  assert.equal(resolveLanguage(null, 'fr-FR'), 'en');
  assert.equal(resolveLanguage('en', 'pt-BR'), 'en');
  assert.equal(resolveLanguage('pt', 'en-US'), 'pt');
});

test('traduz textos dinâmicos sem modificar nomes de livros', () => {
  assert.equal(translate('Todos os livros', 'en'), 'All books');
  assert.equal(translate('Ler {name}', 'en', { name: 'Meu Livro' }), 'Read Meu Livro');
  assert.equal(translate('1 sessão', 'en'), '1 session');
  assert.equal(translate('{count} sessões', 'en', { count: 3 }), '3 sessions');
});
