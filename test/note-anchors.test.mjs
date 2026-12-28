import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveNoteAnchor } from '../src/note-anchors.mjs';

test('localiza a seleção salva e encontra notas anteriores pelo trecho', () => {
  assert.deepEqual(resolveNoteAnchor('Texto repetido. Texto repetido.', {
    anchor: { start: 16, end: 31 }, quote: 'Texto repetido.'
  }), { start: 16, end: 31 });
  assert.deepEqual(resolveNoteAnchor('Primeiro parágrafo', { quote: 'Primeiro parágrafo' }), { start: 0, end: 18 });
  assert.deepEqual(resolveNoteAnchor('Uma frase sem espaços', { quote: 'frase sem' }), { start: 4, end: 13 });
  assert.deepEqual(resolveNoteAnchor('Primeira\n  segunda', { quote: 'Primeira segunda' }), { start: 0, end: 18 });
  assert.equal(resolveNoteAnchor('Sem correspondência', { quote: 'outro trecho' }), null);
});
