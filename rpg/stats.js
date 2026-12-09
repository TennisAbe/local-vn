// RPGモードの味方ステータス（すべてゲーム独自の仮置き。設定資料の数値ではない）。
// 設計メモの仮置き表にあるキャラは名前で上書きし、それ以外は既定値を使う。
// TODO: キャラごとの素早さは設計メモに無いため一律の仮置き。バランス調整は実プレイ後に行う。
import { skillEffectsFor } from './skilltree.js';

export const DEFAULT_BASE = { maxHp: 100, atk: 20, def: 12, spd: 10, maxMp: 10 };

const BASE_BY_NAME = {
  'ミカド': { maxHp: 120, atk: 25, def: 14, spd: 10, maxMp: 12 },
  'ホムラ': { maxHp: 100, atk: 20, def: 12, spd: 14, maxMp: 10 },
  'アエラ': { maxHp: 80, atk: 18, def: 10, spd: 12, maxMp: 14 },
};

// 通常攻撃も「威力のある技」として扱い、技と同じ計算式でダメージを出す（battle.js）。
export const ATTACK_POWER = 50;
// フォールバック技（全員共通の仮置き「強撃（仮）」）。技名が設定集に明記されて
// いないキャラは、この技1つだけを持つ（技リストは rpg/skills.js）。
// 使用回数制限はなく、MPを消費して使う。
export const SKILL = { name: '強撃（仮）', power: 90, mpCost: 4 };

export function baseStatsFor(character) {
  return { ...DEFAULT_BASE, ...(BASE_BY_NAME[character.name] ?? {}) };
}

// レベルアップ成長（仮置き）：レベルが1上がるごとに HP+10・攻撃+2・防御+1・MP+2。
export function statsAtLevel(base, level) {
  const steps = Math.max(0, level - 1);
  return {
    ...base,
    maxHp: base.maxHp + steps * 10,
    atk: base.atk + steps * 2,
    def: (base.def ?? 0) + steps * 1,
    maxMp: (base.maxMp ?? 0) + steps * 2,
  };
}

// スキルツリーの解放効果をステータスへ反映する（ステップ5）。
// ステータス加算は maxHp/atk/def/spd/maxMp へ直接足し、技威力の加算分は
// skillPowerBonus として分けて返す（battle.js が全技の基礎威力へ共通に足す）。
export function applySkillEffects(stats, unlockedIds) {
  const result = { ...stats, skillPowerBonus: 0 };
  for (const effect of skillEffectsFor(unlockedIds)) {
    if (effect.kind === 'stat') result[effect.stat] = (result[effect.stat] ?? 0) + effect.value;
    else if (effect.kind === 'skillPower') result.skillPowerBonus += effect.value;
  }
  return result;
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
