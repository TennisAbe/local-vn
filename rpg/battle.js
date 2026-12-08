// RPGモードの戦闘エンジン（純粋ロジック）。
// ダメージ計算はすべてアプリ側の決定論的計算で、乱数は rng として注入する
// （テストではシード固定、本番ではサーバがシードを渡す）。
// 数値・計算式は設計メモの仮置き：ダメージ = 攻撃力 − 防御力 ＋ 乱数±2。
import { enemyAtLevel, enemyDefinition } from './enemies.js';
import { SKILL_MAX_USES, SKILL_POWER } from './stats.js';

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

function unit(uid, side, refId, name, stats, level, currentHp) {
  // 探索中のHPは戦闘をまたいで引き継ぐ。currentHp 省略時は全快から始まる。
  const hp = Math.max(0, Math.min(currentHp ?? stats.maxHp, stats.maxHp));
  return {
    uid, side, refId, name, level,
    maxHp: stats.maxHp, hp,
    atk: stats.atk, def: stats.def, spd: stats.spd, xp: stats.xp ?? 0,
    defending: false, skillUses: SKILL_MAX_USES, alive: hp > 0,
  };
}

// party: [{ refId, name, level, stats, hp? }]（ステータスは呼び出し側がレベル補正済みで渡す。
// hp は探索中の現在HPで、戦闘開始時に引き継ぐ）
// 敵は敵定義から count 体を生成する。count 省略時は定義の minCount〜maxCount を rng で抽選。
// enemyLevel はエリア難易度による補正（仮置き。enemies.js の enemyAtLevel）。
export function createBattle({ party, enemyId, count, rng, enemyLevel = 1 }) {
  const definition = enemyDefinition(enemyId);
  if (!definition) throw new Error(`未定義の敵です: ${enemyId}`);
  if (!party.length || party.length > 4) throw new Error('パーティは1〜4人で指定してください。');
  const enemyStats = enemyAtLevel(definition, enemyLevel);
  const enemyCount = count ?? rollInt(rng, definition.minCount, definition.maxCount);
  const units = [
    ...party.map(member => unit(`party:${member.refId}`, 'party', member.refId, member.name, member.stats, member.level, member.hp)),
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

function damageRoll(rng, atk, def, power = 1) {
  return Math.max(1, Math.round(atk * power) - def + rollInt(rng, -2, 2));
}

function strike(state, events, rng, source, target, { skill = false } = {}) {
  let amount = damageRoll(rng, source.atk, target.def, skill ? SKILL_POWER : 1);
  if (target.defending) amount = Math.max(1, Math.floor(amount / 2));
  target.hp = Math.max(0, target.hp - amount);
  events.push({
    type: skill ? 'skill' : 'attack', actor: source.uid, target: target.uid,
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

// 1ラウンド分を解決する。commands は味方 uid → { type, targetUid }。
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
      strike(state, events, rng, actor, targets[rollInt(rng, 0, targets.length - 1)]);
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
        // TODO: スキル名・効果は原作未確定のため全員共通の仮置き「強撃（仮）」。
        // アエラの『影喰らい』など脚本で確定している技の個別化は後続ステップで行う。
        const skill = command.type === 'skill' && actor.skillUses > 0;
        if (skill) actor.skillUses -= 1;
        strike(state, events, rng, actor, target, { skill });
      }
    }
    if (finishIfEnded(state, events)) break;
  }
  if (state.status === 'ongoing') state.round += 1;
  return events;
}
