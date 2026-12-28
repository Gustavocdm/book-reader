const test = require('node:test');
const assert = require('node:assert/strict');
const { startSession, visitPage, changeActivity, finishSession, recoverSessions, summarizeSessionsByDay } = require('../src/reading-sessions');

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

test('histórico agrupa por dia local e conta sessões, páginas únicas e tempo', () => {
  const at = (day, hour) => new Date(2026, 11, day, hour).toISOString();
  const days = summarizeSessionsByDay([
    { startedAt: at(26, 20), pages: [1, 2], elapsedMs: 60000 },
    { startedAt: at(26, 23), endedAt: at(27, 1), pages: [2, 3], elapsedMs: 120000 },
    { startedAt: at(27, 10), pages: [4], elapsedMs: 30000 }
  ]);
  assert.deepEqual(days, [
    { date: '2026-12-27', sessionCount: 1, pagesRead: 1, elapsedMs: 30000 },
    { date: '2026-12-26', sessionCount: 2, pagesRead: 3, elapsedMs: 180000 }
  ]);
  assert.deepEqual(summarizeSessionsByDay([]), []);
});

test('só contabiliza sessões com pelo menos 30 segundos de leitura ativa', () => {
  const start = new Date(2026, 11, 28, 10).getTime();
  const short = startSession('curta', 1, 100, true, start);
  visitPage(short, 2, start + 14000);
  changeActivity(short, false, start + 15000);
  changeActivity(short, true, start + 60000);
  finishSession(short, start + 74999);
  assert.equal(short.elapsedMs, 29999);
  assert.deepEqual(summarizeSessionsByDay([short]), []);

  const valid = startSession('valida', 2, 100, true, start + 100000);
  visitPage(valid, 3, start + 115000);
  finishSession(valid, start + 130000);
  assert.deepEqual(summarizeSessionsByDay([short, valid]), [{
    date: '2026-12-28',
    sessionCount: 1,
    pagesRead: 2,
    elapsedMs: 30000
  }]);
});
