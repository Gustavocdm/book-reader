import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPageText, splitForSpeech, findNarratablePage } from '../src/audiobook.mjs';

test('extrai texto de uma página e ignora itens sem conteúdo', () => {
  assert.equal(extractPageText([
    { str: 'Olá', hasEOL: false },
    { str: ', mundo.', hasEOL: true },
    { str: 'Próxima página', hasEOL: false },
    { str: '', hasEOL: true }
  ]), 'Olá, mundo.\nPróxima página');
  assert.equal(extractPageText([{ type: 'annotation' }]), '');
});

test('procura páginas com texto sem avançar o progresso das páginas vazias', async () => {
  const visited = [];
  const pdf = {
    numPages: 3,
    getPage: async (number) => {
      visited.push(number);
      return { getTextContent: async () => ({ items: number === 3 ? [{ str: 'Capítulo um' }] : [] }) };
    }
  };
  assert.deepEqual(await findNarratablePage(pdf, 1), { number: 3, chunks: ['Capítulo um'] });
  assert.deepEqual(visited, [1, 2, 3]);
  assert.equal(await findNarratablePage(pdf, 1, 2), null);
});

test('divide a narração em trechos curtos sem perder o texto', () => {
  const text = 'Uma frase curta. Outra frase com palavras suficientes para ultrapassar o limite.';
  const chunks = splitForSpeech(text, 36);
  assert.ok(chunks.every((chunk) => chunk.length <= 36));
  assert.equal(chunks.join(' '), text);
  assert.deepEqual(splitForSpeech('   '), []);
  assert.ok(splitForSpeech('Palavra. '.repeat(15), 20).every((chunk) => chunk.length <= 20));
});
