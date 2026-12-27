const test = require('node:test');
const assert = require('node:assert/strict');
const { startSession, visitPage, changeActivity, finishSession, recoverSessions } = require('../src/reading-sessions');

test('registra páginas distintas e desconta o tempo fora da janela de leitura', () => {
  const session = startSession('sessao-1', 10, 100, true, 1000);
  visitPage(session, 11, 6000);
  visitPage(session, 10, 11000);
  changeActivity(session, false, 16000);
  changeActivity(session, true, 116000);
  visitPage(session, 12, 121000);
  finishSession(session, 126000);
  assert.deepEqual(session.pages, [10, 11, 12]);
  assert.equal(session.elapsedMs, 25000);
  assert.equal(session.elapsedMs / session.pages.length, 25000 / 3);
  assert.equal(session.startedAt, new Date(1000).toISOString());
  assert.equal(session.endedAt, new Date(126000).toISOString());
  finishSession(session, 200000);
  assert.equal(session.elapsedMs, 25000);
});

test('recuperação fecha sessões interrompidas sem contar tempo após o último registro', () => {
  const session = startSession('sessao-2', 1, 50, true, 1000);
  changeActivity(session, true, 16000);
  assert.equal(recoverSessions({ livro: [session] }), true);
  assert.equal(session.elapsedMs, 15000);
  assert.equal(session.endedAt, new Date(16000).toISOString());
  assert.equal(session.activeSince, null);
  assert.equal(recoverSessions({ livro: [session] }), false);
});

test('não permite páginas fora do PDF nem continuar sessão encerrada', () => {
  const session = startSession('sessao-3', 1, 2, false, 1000);
  assert.throws(() => visitPage(session, 3, 2000), /Página inválida/);
  finishSession(session, 3000);
  assert.throws(() => visitPage(session, 2, 4000), /encerrada/);
});
