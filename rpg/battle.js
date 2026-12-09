// RPGモードの戦闘エンジン（純粋ロジック）。
// ダメージ計算はすべてアプリ側の決定論的計算で、乱数は rng として注入する
// （テストではシード固定、本番ではサーバがシードを渡す）。
// 計算式はポケモン方式（仮置き）：
//   基礎値 = ⌊⌊⌊レベル×2÷5＋2⌋ × 威力 × 攻撃 ÷ 防御⌋ ÷ 50⌋ ＋ 2
//   ダメージ = ⌊基礎値 × 乱数補正（0.85〜1.00）⌋（最低1）
// 通常攻撃も威力のある技（ATTACK_POWER）として同じ式で計算する。
// 技はMPを消費して使う（使用回数制限なし）。防御中は被ダメージ半減。
// 技はキャラごとに複数あり（rpg/skills.js）、コマンドの skillId で選ぶ。
// 全ての技は平等なスキルとして扱い、「奥義」のような格付けは置かない。
import { enemyAtLevel, enemyDefinition } from './enemies.js';
import { DEFAULT_SKILL } from './skills.js';
import { ATTACK_POWER } from './stats.js';

// にげるの成功率（仮置き）。
export const FLEE_CHANCE = 0.6;

// mulberry32：シード固定で再現可能な乱数列。
export function createRng(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6D2B79F5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rollInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

// ポケモン方式の基礎ダメージ（乱数補正を掛ける前）。防御が 0 以下でも
// ゼロ除算しないよう 1 で頭打ちにする。+2 の最低保証により常に 2 以上。
export function damageBase(level, power, atk, def) {
  const levelFactor = Math.floor(level * 2 / 5 + 2);
  const scaled = Math.floor(levelFactor * power * atk / Math.max(1, def));
  return Math.floor(scaled / 50) + 2;
}

// 乱数補正（0.85〜1.00）を掛けた実ダメージ。最低 1 を保証する。
export function rollDamage(rng, { level, power, atk, def }) {
  return Math.max(1, Math.floor(damageBase(level, power, atk, def) * (0.85 + rng() * 0.15)));
}

function unit(uid, side, refId, name, stats, level, currentHp, bonuses = {}, currentMp) {
  // 探索中のHP・MPは戦闘をまたいで引き継ぐ。省略時は全快から始まる。
  const hp = Math.max(0, Math.min(currentHp ?? stats.maxHp, stats.maxHp));
  const maxMp = stats.maxMp ?? 0;
  const mp = Math.max(0, Math.min(currentMp ?? maxMp, maxMp));
  // 技一覧（bonuses.skills は skills.js の定義列）。実効威力は基礎威力＋
  // スキルツリーの解放効果（bonuses.skillPower。全技共通の加算）。
  // 技リストが無い味方はフォールバックの仮置き技1つ、敵は技を持たない。
  const skillDefs = side === 'party' ? (bonuses.skills?.length ? bonuses.skills : [DEFAULT_SKILL]) : [];
  return {
    uid, side, refId, name, level,
    maxHp: stats.maxHp, hp, maxMp, mp,
    atk: stats.atk, def: stats.def, spd: stats.spd, xp: stats.xp ?? 0,
    defending: false, alive: hp > 0,
    skills: skillDefs.map(skill => ({
      id: skill.id, name: skill.name,
      power: skill.power + (bonuses.skillPower ?? 0),
      mpCost: skill.mpCost, anim: skill.anim ?? null,
    })),
  };
}

// party: [{ refId, name, level, stats, hp?, mp?, skills?, bonuses? }]（ステータスは
// 呼び出し側がレベル補正・ツリー効果込みで渡す。hp/mp は探索中の現在値で、
// 戦闘開始時に引き継ぐ。skills は skills.js の技定義列、bonuses = { skillPower } は
// ツリー解放による技威力の加算分で全技へ共通に効く）
// 敵は敵定義から count 体を生成する。count 省略時は定義の minCount〜maxCount を rng で抽選。
// enemyLevel はエリア難易度による補正（仮置き。enemies.js の enemyAtLevel）。
export function createBattle({ party, enemyId, count, rng, enemyLevel = 1 }) {
  const definition = enemyDefinition(enemyId);
  if (!definition) throw new Error(`未定義の敵です: ${enemyId}`);
  if (!party.length || party.length > 4) throw new Error('パーティは1〜4人で指定してください。');
  const enemyStats = enemyAtLevel(definition, enemyLevel);
  const enemyCount = count ?? rollInt(rng, definition.minCount, definition.maxCount);
  const units = [
    ...party.map(member => unit(`party:${member.refId}`, 'party', member.refId, member.name, member.stats, member.level, member.hp,
      { skillPower: member.bonuses?.skillPower ?? 0, skills: member.skills }, member.mp)),
    ...Array.from({ length: enemyCount }, (_, index) =>
      unit(`enemy:${index}`, 'enemy', definition.id, definition.name, enemyStats, enemyLevel)),
  ];
  return { status: 'ongoing', round: 1, enemyId, units, result: null };
}

const alive = (state, side) => state.units.filter(u => u.alive && (!side || u.side === side));

// 行動順：素早さ降順。同速は味方優先→uid順で安定させる。
export function turnOrder(state) {
  return alive(state).sort((a, b) =>
    b.spd - a.spd || (a.side === b.side ? a.uid.localeCompare(b.uid) : a.side === 'party' ? -1 : 1));
}

function strike(state, events, rng, source, target, { power, skill = null } = {}) {
  let amount = rollDamage(rng, {
    level: source.level, atk: source.atk, def: target.def, power,
  });
  if (target.defending) amount = Math.max(1, Math.floor(amount / 2));
  target.hp = Math.max(0, target.hp - amount);
  events.push({
    type: skill ? 'skill' : 'attack',
    ...(skill && { skillId: skill.id, skillName: skill.name }),
    actor: source.uid, target: target.uid,
    damage: amount, targetHp: target.hp, defended: target.defending,
  });
  if (!target.hp) {
    target.alive = false;
    events.push({ type: 'death', actor: target.uid });
  }
}

function finishIfEnded(state, events) {
  if (!alive(state, 'enemy').length) {
    const xpTotal = state.units.filter(u => u.side === 'enemy')
      .reduce((sum, u) => sum + u.xp, 0);
    state.status = 'victory';
    state.result = { xpTotal };
    events.push({ type: 'victory', xpTotal });
    return true;
  }
  if (!alive(state, 'party').length) {
    state.status = 'defeat';
    state.result = { xpTotal: 0 };
    events.push({ type: 'defeat' });
    return true;
  }
  return false;
}

// 1ラウンド分を解決する。commands は味方 uid → { type, targetUid, skillId? }。
// 敵の行動はアプリ側AI（ランダムな生存味方を攻撃）。state を直接更新し、
// 演出・ログ用のイベント列を返す。
export function resolveRound(state, commands, rng) {
  if (state.status !== 'ongoing') return [];
  const events = [];
  for (const actor of turnOrder(state)) {
    if (state.status !== 'ongoing') break;
    if (!actor.alive) continue;
    // 防御の効果は自分の次のターン開始まで。
    actor.defending = false;
    if (actor.side === 'enemy') {
      const targets = alive(state, 'party');
      if (!targets.length) break;
      strike(state, events, rng, actor, targets[rollInt(rng, 0, targets.length - 1)], { power: ATTACK_POWER });
    } else {
      const command = commands[actor.uid] ?? { type: 'attack' };
      if (command.type === 'defend') {
        actor.defending = true;
        events.push({ type: 'defend', actor: actor.uid });
      } else if (command.type === 'flee') {
        const success = rng() < FLEE_CHANCE;
        events.push({ type: 'flee', actor: actor.uid, success });
        if (success) {
          state.status = 'fled';
          state.result = { xpTotal: 0 };
          break;
        }
      } else {
        const foes = alive(state, 'enemy');
        if (!foes.length) break;
        const target = foes.find(u => u.uid === command.targetUid) ?? foes[0];
        // 技はコマンドの skillId で選ぶ（省略時は先頭の技）。技はMPを消費し、
        // MPが足りなければ通常攻撃にフォールバックする。
        const chosen = command.type === 'skill'
          ? (actor.skills.find(s => s.id === command.skillId) ?? actor.skills[0] ?? null) : null;
        if (chosen && actor.mp >= chosen.mpCost) {
          actor.mp -= chosen.mpCost;
          strike(state, events, rng, actor, target, { power: chosen.power, skill: chosen });
        } else {
          strike(state, events, rng, actor, target, { power: ATTACK_POWER });
        }
      }
    }
    if (finishIfEnded(state, events)) break;
  }
  if (state.status === 'ongoing') state.round += 1;
  return events;
}
