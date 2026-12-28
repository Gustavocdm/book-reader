const MIN_SESSION_MS = 30000;

function settle(session, now) {
  if (session.activeSince !== null) {
    session.elapsedMs += Math.max(0, now - session.activeSince);
    session.activeSince = now;
  }
  session.lastUpdatedAt = new Date(now).toISOString();
}

function startSession(id, page, totalPages, active, now) {
  return {
    id,
    startedAt: new Date(now).toISOString(),
    endedAt: null,
    lastUpdatedAt: new Date(now).toISOString(),
    totalPages,
    pages: [page],
    elapsedMs: 0,
    activeSince: active ? now : null
  };
}

function visitPage(session, page, now) {
  if (session.endedAt) throw new Error('Esta sessão já foi encerrada.');
  if (!Number.isSafeInteger(page) || page < 1 || page > session.totalPages) throw new Error('Página inválida.');
  settle(session, now);
  if (!session.pages.includes(page)) session.pages.push(page);
}

function changeActivity(session, active, now) {
  if (session.endedAt) return;
  settle(session, now);
  session.activeSince = active ? now : null;
}

function finishSession(session, now) {
  if (session.endedAt) return;
  settle(session, now);
  session.activeSince = null;
  session.endedAt = new Date(now).toISOString();
}

function recoverSessions(sessions) {
  let recovered = false;
  for (const history of Object.values(sessions)) {
    if (!Array.isArray(history)) continue;
    for (const session of history) {
      if (session.endedAt) continue;
      // After an unexpected exit, don't count time since the last saved heartbeat.
      session.endedAt = session.lastUpdatedAt || session.startedAt;
      session.activeSince = null;
      recovered = true;
    }
  }
  return recovered;
}

function summarizeSessionsByDay(sessions) {
  const days = new Map();
  for (const session of sessions) {
    if (!Number.isFinite(session.elapsedMs) || session.elapsedMs < MIN_SESSION_MS) continue;
    const started = new Date(session.startedAt);
    if (Number.isNaN(started.getTime())) continue;
    const date = `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}`;
    if (!days.has(date)) days.set(date, { date, sessionCount: 0, pages: new Set(), elapsedMs: 0 });
    const day = days.get(date);
    day.sessionCount++;
    for (const page of Array.isArray(session.pages) ? session.pages : []) day.pages.add(page);
    if (Number.isFinite(session.elapsedMs) && session.elapsedMs > 0) day.elapsedMs += session.elapsedMs;
  }
  return [...days.values()]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ date, sessionCount, pages, elapsedMs }) => ({ date, sessionCount, pagesRead: pages.size, elapsedMs }));
}

module.exports = { startSession, visitPage, changeActivity, finishSession, recoverSessions, summarizeSessionsByDay };
