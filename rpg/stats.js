// RPGモードの味方ステータス（すべてゲーム独自の仮置き。設定資料の数値ではない）。
// 設計メモの仮置き表にあるキャラは名前で上書きし、それ以外は既定値を使う。
// TODO: キャラごとの素早さは設計メモに無いため一律の仮置き。バランス調整は実プレイ後に行う。
export const DEFAULT_BASE = { maxHp: 100, atk: 20, def: 0, spd: 10 };

const BASE_BY_NAME = {
  'ミカド': { maxHp: 120, atk: 25, def: 0, spd: 10 },
  'ホムラ': { maxHp: 100, atk: 20, def: 0, spd: 14 },
  'アエラ': { maxHp: 80, atk: 18, def: 0, spd: 12 },
};

// スキル（強撃・仮）の1戦闘あたりの使用回数上限＝コスト。
export const SKILL_MAX_USES = 2;
// スキルの威力倍率（通常攻撃の攻撃力に対する倍率）。
export const SKILL_POWER = 1.5;

export function baseStatsFor(character) {
  return { ...DEFAULT_BASE, ...(BASE_BY_NAME[character.name] ?? {}) };
}

// レベルアップ成長（仮置き）：レベルが1上がるごとに HP+10・攻撃+2。
export function statsAtLevel(base, level) {
  const steps = Math.max(0, level - 1);
  return { ...base, maxHp: base.maxHp + steps * 10, atk: base.atk + steps * 2 };
}

// レベル level から次のレベルまでに必要な経験値（仮置き）。
export function xpForNextLevel(level) {
  return level * 50;
}

// progress = { level, xp }（xp は現レベル内での蓄積）。獲得経験値を適用し、
// 上がったレベル一覧を返す。progress 自体は変更しない。
export function applyXp(progress, gained) {
  let { level, xp } = progress;
  xp += gained;
  const levelUps = [];
  while (xp >= xpForNextLevel(level)) {
    xp -= xpForNextLevel(level);
    level += 1;
    levelUps.push(level);
  }
  return { progress: { level, xp }, levelUps };
}
