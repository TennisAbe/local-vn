export function createSessionStorage(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_turns (
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (session_id, position)
    );
    CREATE TABLE IF NOT EXISTS session_candidates (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      data TEXT NOT NULL
    );
  `);

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => db.exec(`
    INSERT OR IGNORE INTO session_turns (session_id, position, data)
    SELECT sessions.id, CAST(turn.key AS INTEGER), turn.value
    FROM sessions, json_each(sessions.state, '$.turns') AS turn
    WHERE json_type(sessions.state, '$.turns') = 'array';
    UPDATE sessions SET state = json_remove(state, '$.turns')
    WHERE json_type(state, '$.turns') = 'array';
  `));

  const get = db.prepare('SELECT * FROM sessions WHERE id = ?');
  const list = db.prepare('SELECT state FROM sessions');
  const insert = db.prepare('INSERT OR IGNORE INTO sessions (id, state) VALUES (?, ?)');
  const update = db.prepare('UPDATE sessions SET state = ?, revision = revision + 1 WHERE id = ? AND revision = ?');
  const readTurns = db.prepare('SELECT data FROM session_turns WHERE session_id = ? ORDER BY position');
  const copyTurns = db.prepare(`INSERT INTO session_turns (session_id, position, data)
    SELECT ?, position, data FROM session_turns WHERE session_id = ? AND position < ?`);
  const writeTurn = db.prepare(`INSERT INTO session_turns VALUES (?, ?, ?)
    ON CONFLICT(session_id, position) DO UPDATE SET data = excluded.data`);
  const readCandidate = db.prepare('SELECT data FROM session_candidates WHERE session_id = ? AND revision = ?');
  const keepCandidate = db.prepare('UPDATE session_candidates SET revision = ? WHERE session_id = ? AND revision = ?');
  const dropCandidate = db.prepare('DELETE FROM session_candidates WHERE session_id = ?');
  const writeCandidate = db.prepare(`INSERT INTO session_candidates VALUES (?, ?, ?)
    ON CONFLICT(session_id) DO UPDATE SET revision = excluded.revision, data = excluded.data`);

  return {
    get: id => get.get(id),
    list: () => list.all().map(row => JSON.parse(row.state)),
    insert({ id, turns, ...meta }) {
      insert.run(id, JSON.stringify({ id, ...meta }));
    },
    restart({ id, turns, ...meta }, sourceId, sourceRevision, beforeTurn) {
      return transaction(() => {
        if (get.get(sourceId)?.revision !== sourceRevision) return false;
        if (!insert.run(id, JSON.stringify({ id, ...meta })).changes) return false;
        copyTurns.run(id, sourceId, beforeTurn);
        return true;
      });
    },
    turns: id => readTurns.all(id).map(row => JSON.parse(row.data)),
    save({ id, turns, revision, ...meta }, expected, { turn, retainCandidate, beforeCommit } = {}) {
      return transaction(() => {
        const updated = update.run(JSON.stringify({ id, ...meta }), id, expected).changes;
        if (!updated) return false;
        if (turn) writeTurn.run(id, turns.length - 1, JSON.stringify(turn));
        if (retainCandidate) keepCandidate.run(expected + 1, id, expected);
        else dropCandidate.run(id);
        beforeCommit?.();
        return true;
      });
    },
    candidate(id, revision) {
      const row = readCandidate.get(id, revision);
      return row ? JSON.parse(row.data) : undefined;
    },
    saveCandidate(id, revision, candidate) {
      writeCandidate.run(id, revision, JSON.stringify(candidate));
    },
    discardCandidate: id => dropCandidate.run(id),
    clearCandidates: () => db.exec('DELETE FROM session_candidates'),
    transaction,
  };
}
