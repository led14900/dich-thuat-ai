const { getDb } = require('../db');
const { CABIN_ERRORS } = require('./protocol');

// Next bundle các route độc lập với custom server. Dùng chung một Map trong tiến trình web.
// Giữ chỗ cả khi đang chờ setup_complete, không để hai lệnh start cùng vượt giới hạn.
const active = globalThis[Symbol.for('dichai.cabin.sessions')] ??= new Map();

function reserve(id, userId, settings, end, seconds) {
  if (active.size >= Number(settings.cabin_max_sessions)) return false;
  let count = 0;
  for (const entry of active.values()) if (entry.userId === userId) count++;
  if (count >= Number(settings.cabin_max_sessions_per_user)) return false;
  active.set(id, { userId, end, seconds });
  return true;
}

function release(id) {
  active.delete(id);
}

function stopSession(id) {
  const entry = active.get(id);
  if (!entry) return false;
  entry.end(CABIN_ERRORS.ADMIN_ENDED);
  return true;
}

function activeSessions() {
  const rows = getDb().prepare(`SELECT s.*, u.email, u.name FROM cabin_sessions s JOIN users u ON u.id = s.user_id
                                WHERE s.ended_at IS NULL ORDER BY s.started_at DESC`).all();
  for (const row of rows) row.seconds = active.get(row.id)?.seconds() ?? row.seconds;
  return rows;
}

function history({ page, size, offset }, userId) {
  const admin = userId === undefined;
  const fields = admin ? 's.*, u.email, u.name' : 's.*';
  const join = admin ? 'JOIN users u ON u.id = s.user_id' : '';
  const where = `WHERE s.ended_at IS NOT NULL${admin ? '' : ' AND s.user_id = ?'}`;
  const params = admin ? [] : [userId];
  const db = getDb();
  const rows = db.prepare(`SELECT ${fields} FROM cabin_sessions s ${join} ${where}
                           ORDER BY s.started_at DESC, s.id DESC LIMIT ? OFFSET ?`).all(...params, size, offset);
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM cabin_sessions s ${where}`).get(...params);
  return { rows, total, page, size };
}

module.exports = { reserve, release, stopSession, activeSessions, history };
