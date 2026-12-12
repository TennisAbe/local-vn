// RPGモード専用の進行セーブ。物語側のセッション（sessions テーブル）とは
// 混ぜず、専用テーブル rpg_progress にキャラごとの { level, xp, hp? } を、
// 専用テーブル rpg_state に編成などのモード全体の状態を、専用テーブル
// rpg_skills にスキルツリーの { sp, unlocked } を保存する。
// hp / mp は探索中の現在HP・現在MP（未保存＝全快）。戦闘をまたいで引き継ぎ、
// 拠点で休むと消える。
// 保存パターンは session-storage.js の流儀（DatabaseSync + prepared statement）に倣う。
import { applyXp } from './stats.js';
import { SP_PER_LEVEL, tryUnlock } from './skilltree.js';

export const DEFAULT_PROGRESS = { level: 1, xp: 0 };
export const DEFAULT_SKILLS = { sp: 0, unlocked: [] };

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
    CREATE TABLE IF NOT EXISTS rpg_skills (
      character_id TEXT PRIMARY KEY,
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
  const getSkillRow = db.prepare('SELECT data FROM rpg_skills WHERE character_id = ?');
  const putSkillRow = db.prepare(`INSERT INTO rpg_skills VALUES (?, ?)
    ON CONFLICT(character_id) DO UPDATE SET data = excluded.data`);

  function skills(id) {
    const row = getSkillRow.get(id);
    if (!row) return { ...DEFAULT_SKILLS, unlocked: [] };
    const data = JSON.parse(row.data);
    return {
      sp: typeof data.sp === 'number' ? data.sp : 0,
      unlocked: Array.isArray(data.unlocked) ? [...new Set(data.unlocked)] : [],
    };
  }

  function writeSkills(id, value) {
    putSkillRow.run(id, JSON.stringify({ sp: value.sp, unlocked: [...value.unlocked] }));
  }

  function get(id) {
    const row = getRow.get(id);
    return row ? { ...DEFAULT_PROGRESS, ...JSON.parse(row.data) } : { ...DEFAULT_PROGRESS };
  }

  function write(id, progress) {
    const data = { level: progress.level, xp: progress.xp };
    if (typeof progress.hp === 'number') data.hp = progress.hp;
    if (typeof progress.mp === 'number') data.mp = progress.mp;
    putRow.run(id, JSON.stringify(data));
  }

  function getState(key, fallback) {
    const row = getStateRow.get(key);
    return row ? JSON.parse(row.data) : fallback;
  }

  function inventory() {
    const data = getState('inventory', {});
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data)
      .filter(([, count]) => typeof count === 'number' && count > 0));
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
    // 現在MPだけを更新する。null を渡すと全快（mp フィールドを取り除く）。
    setMp(id, mp) {
      const current = get(id);
      if (mp === null || mp === undefined) delete current.mp;
      else current.mp = Math.max(0, mp);
      write(id, current);
    },
    // 拠点で休む：対象キャラの現在HP・現在MPを全快に戻す。ids 省略時は全キャラ。
    heal(ids) {
      const targets = ids ?? listRows.all().map(row => row.character_id);
      for (const id of targets) {
        const current = get(id);
        if ('hp' in current || 'mp' in current) {
          delete current.hp;
          delete current.mp;
          write(id, current);
        }
      }
    },
    // { characterId: gainedXp } をまとめて適用し、{ characterId: { progress, levelUps } } を返す。
    // 現在HPなどの他フィールドは保持する。レベルアップしたキャラには
    // スキルポイントも付与する（仮置き：1レベルごとに SP +SP_PER_LEVEL。
    // skilltree.js）。SP残高は skills(id) で読む。
    award(gains) {
      const results = {};
      for (const [id, gained] of Object.entries(gains)) {
        if (!gained) continue;
        const current = get(id);
        const { progress, levelUps } = applyXp(current, gained);
        write(id, { ...current, ...progress });
        if (levelUps.length) {
          const currentSkills = skills(id);
          writeSkills(id, { ...currentSkills, sp: currentSkills.sp + levelUps.length * SP_PER_LEVEL });
        }
        results[id] = { progress, levelUps };
      }
      return results;
    },
    // スキルツリーの状態（SP残高と解放済みノード）。キャラごとに保持する。
    skills,
    // ノードの解放を試みる。前提条件・SP残高の検証は skilltree.js の
    // tryUnlock が行い、成功したときだけ専用テーブルへ保存する。
    unlockSkill(id, nodeId) {
      const result = tryUnlock(skills(id), nodeId);
      if (!result.ok) return result;
      writeSkills(id, { sp: result.sp, unlocked: result.unlocked });
      return { ok: true, sp: result.sp, unlocked: result.unlocked };
    },
    // 編成（パーティ選択）はモード全体の状態として rpg_state に保持する。
    party() {
      const ids = getState('party', []);
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : [];
    },
    setParty(ids) {
      putStateRow.run('party', JSON.stringify([...ids]));
    },
    // 戦利品の所持品 { itemId: count }（ステップ8）。モード全体の状態として
    // rpg_state に保持する。inventory が無い既存セーブでは空として扱う。
    inventory,
    // 獲得した戦利品 [{ itemId, count }] を所持品へ累積し、更新後を返す。
    addLoot(loot) {
      const current = inventory();
      for (const { itemId, count } of loot) {
        if (typeof itemId !== 'string' || typeof count !== 'number' || count <= 0) continue;
        current[itemId] = (current[itemId] ?? 0) + count;
      }
      putStateRow.run('inventory', JSON.stringify(current));
      return current;
    },
    getState,
    setState(key, value) {
      putStateRow.run(key, JSON.stringify(value));
    },
  };
}
