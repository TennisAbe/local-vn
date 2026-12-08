// RPGモード専用の進行セーブ。物語側のセッション（sessions テーブル）とは
// 混ぜず、専用テーブル rpg_progress にキャラごとの { level, xp } だけを保存する。
// 保存パターンは session-storage.js の流儀（DatabaseSync + prepared statement）に倣う。
import { applyXp } from './stats.js';

export const DEFAULT_PROGRESS = { level: 1, xp: 0 };

export function createRpgProgress(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rpg_progress (
      character_id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `);
  const getRow = db.prepare('SELECT data FROM rpg_progress WHERE character_id = ?');
  const listRows = db.prepare('SELECT character_id, data FROM rpg_progress');
  const putRow = db.prepare(`INSERT INTO rpg_progress VALUES (?, ?)
    ON CONFLICT(character_id) DO UPDATE SET data = excluded.data`);

  function get(id) {
    const row = getRow.get(id);
    return row ? { ...DEFAULT_PROGRESS, ...JSON.parse(row.data) } : { ...DEFAULT_PROGRESS };
  }

  return {
    get,
    all() {
      return Object.fromEntries(listRows.all().map(row =>
        [row.character_id, { ...DEFAULT_PROGRESS, ...JSON.parse(row.data) }]));
    },
    save(id, progress) {
      putRow.run(id, JSON.stringify({ level: progress.level, xp: progress.xp }));
    },
    // { characterId: gainedXp } をまとめて適用し、{ characterId: { progress, levelUps } } を返す。
    award(gains) {
      const results = {};
      for (const [id, gained] of Object.entries(gains)) {
        if (!gained) continue;
        const { progress, levelUps } = applyXp(get(id), gained);
        putRow.run(id, JSON.stringify(progress));
        results[id] = { progress, levelUps };
      }
      return results;
    },
  };
}
