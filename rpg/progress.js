// RPGモード専用の進行セーブ。物語側のセッション（sessions テーブル）とは
// 混ぜず、専用テーブル rpg_progress にキャラごとの { level, xp, hp? } を、
// 専用テーブル rpg_state に編成などのモード全体の状態を保存する。
// hp は探索中の現在HP（未保存＝全快）。戦闘をまたいで引き継ぎ、拠点で休むと消える。
// 保存パターンは session-storage.js の流儀（DatabaseSync + prepared statement）に倣う。
import { applyXp } from './stats.js';

export const DEFAULT_PROGRESS = { level: 1, xp: 0 };

export function createRpgProgress(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rpg_progress (
      character_id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rpg_state (
      key TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `);
  const getRow = db.prepare('SELECT data FROM rpg_progress WHERE character_id = ?');
  const listRows = db.prepare('SELECT character_id, data FROM rpg_progress');
  const putRow = db.prepare(`INSERT INTO rpg_progress VALUES (?, ?)
    ON CONFLICT(character_id) DO UPDATE SET data = excluded.data`);
  const getStateRow = db.prepare('SELECT data FROM rpg_state WHERE key = ?');
  const putStateRow = db.prepare(`INSERT INTO rpg_state VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET data = excluded.data`);

  function get(id) {
    const row = getRow.get(id);
    return row ? { ...DEFAULT_PROGRESS, ...JSON.parse(row.data) } : { ...DEFAULT_PROGRESS };
  }

  function write(id, progress) {
    const data = { level: progress.level, xp: progress.xp };
    if (typeof progress.hp === 'number') data.hp = progress.hp;
    putRow.run(id, JSON.stringify(data));
  }

  function getState(key, fallback) {
    const row = getStateRow.get(key);
    return row ? JSON.parse(row.data) : fallback;
  }

  return {
    get,
    all() {
      return Object.fromEntries(listRows.all().map(row =>
        [row.character_id, { ...DEFAULT_PROGRESS, ...JSON.parse(row.data) }]));
    },
    save(id, progress) {
      write(id, progress);
    },
    // 現在HPだけを更新する。null を渡すと全快（hp フィールドを取り除く）。
    setHp(id, hp) {
      const current = get(id);
      if (hp === null || hp === undefined) delete current.hp;
      else current.hp = Math.max(0, hp);
      write(id, current);
    },
    // 拠点で休む：対象キャラの現在HPを全快に戻す。ids 省略時は全キャラ。
    heal(ids) {
      const targets = ids ?? listRows.all().map(row => row.character_id);
      for (const id of targets) {
        const current = get(id);
        if ('hp' in current) {
          delete current.hp;
          write(id, current);
        }
      }
    },
    // { characterId: gainedXp } をまとめて適用し、{ characterId: { progress, levelUps } } を返す。
    // 現在HPなどの他フィールドは保持する。
    award(gains) {
      const results = {};
      for (const [id, gained] of Object.entries(gains)) {
        if (!gained) continue;
        const current = get(id);
        const { progress, levelUps } = applyXp(current, gained);
        write(id, { ...current, ...progress });
        results[id] = { progress, levelUps };
      }
      return results;
    },
    // 編成（パーティ選択）はモード全体の状態として rpg_state に保持する。
    party() {
      const ids = getState('party', []);
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
    },
    setParty(ids) {
      putStateRow.run('party', JSON.stringify([...ids]));
    },
    getState,
    setState(key, value) {
      putStateRow.run(key, JSON.stringify(value));
    },
  };
}
