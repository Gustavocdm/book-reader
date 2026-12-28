import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  startSession, visitPage, changeActivity, pulseSession,
  finishSession, recoverSessions, summarizeSessionsByDay
} from '../src/reading-history.mjs';

const desktop = createRequire(import.meta.url)('../../src/reading-sessions.js');

test('mobile time and daily aggregates match the desktop model', () => {
  const from = new Date(2026, 11, 28, 9).getTime();
  const mobile = startSession('s1', 'book', 1, 10, true, from);
  const original = desktop.startSession('s1', 1, 10, true, from);
  visitPage(mobile, 2, from + 10000);
  desktop.visitPage(original, 2, from + 10000);
  changeActivity(mobile, false, from + 15000);
  desktop.changeActivity(original, false, from + 15000);
  pulseSession(mobile, from + 25000);
  changeActivity(mobile, true, from + 30000);
  desktop.changeActivity(original, true, from + 30000);
  visitPage(mobile, 1, from + 35000);
  desktop.visitPage(original, 1, from + 35000);
  finishSession(mobile, from + 40000);
  desktop.finishSession(original, from + 40000);
  assert.deepEqual({ ...mobile, bookId: undefined }, { ...original, bookId: undefined });
  assert.deepEqual(summarizeSessionsByDay([mobile]), desktop.summarizeSessionsByDay([original]));
  assert.equal(mobile.elapsedMs, 25000);
  assert.deepEqual(mobile.pages, [1, 2]);
  assert.deepEqual(summarizeSessionsByDay([mobile]), []);
});

test('an interrupted session ends at its last saved pulse, without counting background time', () => {
  const from = Date.now();
  const session = startSession('s', 'book', 1, 5, true, from);
  pulseSession(session, from + 15000);
  assert.equal(recoverSessions([session]).length, 1);
  assert.equal(session.elapsedMs, 15000);
  assert.equal(session.endedAt, new Date(from + 15000).toISOString());
  assert.equal(session.activeSince, null);
  assert.deepEqual(summarizeSessionsByDay([session]), []);
});

test('30 seconds of active reading are required on mobile and desktop, even across pauses', () => {
  const from = new Date(2026, 11, 28, 9).getTime();
  const sessions = [];
  for (const [id, elapsed] of [['short', 29999], ['valid', 30000]]) {
    const session = startSession(id, 'book', 1, 10, true, from);
    visitPage(session, id === 'short' ? 2 : 3, from + 15000);
    changeActivity(session, false, from + 15000);
    changeActivity(session, true, from + 60000);
    finishSession(session, from + 60000 + elapsed - 15000);
    sessions.push(session);
  }
  assert.equal(sessions[0].elapsedMs, 29999);
  assert.equal(sessions[1].elapsedMs, 30000);
  const expected = [{ date: '2026-12-28', sessionCount: 1, pagesRead: 2, elapsedMs: 30000 }];
  assert.deepEqual(summarizeSessionsByDay(sessions), expected);
  assert.deepEqual(desktop.summarizeSessionsByDay(sessions), expected);
});
