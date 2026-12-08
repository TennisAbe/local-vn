import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattle, createRng, damageBase, resolveRound, rollDamage, turnOrder } from '../rpg/battle.js';
import { applyXp, baseStatsFor, statsAtLevel } from '../rpg/stats.js';

const member = (refId, stats = {}, level = 1) => ({
  refId, name: refId, level,
  stats: { maxHp: 100, atk: 20, def: 12, spd: 10, maxMp: 10, ...stats },
});
const commandsFor = (state, command) => Object.fromEntries(
  state.units.filter(u => u.side === 'party').map(u => [u.uid, command]));

test('ダメージはポケモン方式の基礎値に乱数補正 0.85〜1.00 を掛けた範囲に収まる', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const rng = createRng(seed);
    const state = createBattle({ party: [member('hero')], enemyId: 'goblin', count: 1, rng });
    const events = resolveRound(state, commandsFor(state, { type: 'attack' }), rng);
    // 味方：基礎値 ⌊⌊2×50×20÷8⌋÷50⌋+2 = 7 → 5〜7
    const hit = events.find(e => e.type === 'attack' && e.actor === 'party:hero');
    assert.ok(hit.damage >= 5 && hit.damage <= 7, `seed ${seed}: ${hit.damage}`);
    // ゴブリン：基礎値 ⌊⌊2×50×8÷12⌋÷50⌋+2 = 3 → 2〜3
    const goblinHit = events.find(e => e.type === 'attack' && e.actor === 'enemy:0');
    assert.ok(goblinHit.damage >= 2 && goblinHit.damage <= 3, `seed ${seed}: ${goblinHit.damage}`);
  }
});

test('ダメージ式はレベル・威力・攻防比で単調に増え、+2 の最低保証がある', () => {
  assert.ok(damageBase(10, 50, 20, 12) > damageBase(1, 50, 20, 12), 'レベルが高いほど大きい');
  assert.ok(damageBase(1, 90, 20, 12) > damageBase(1, 50, 20, 12), '威力が高いほど大きい');
  assert.ok(damageBase(1, 50, 40, 12) > damageBase(1, 50, 20, 12), '攻撃が高いほど大きい');
  assert.ok(damageBase(1, 50, 20, 24) < damageBase(1, 50, 20, 12), '防御が高いほど小さい');
  assert.equal(damageBase(1, 50, 1, 100000), 2, 'どれだけ防御が高くても基礎値は 2');
  assert.ok(damageBase(1, 50, 20, 0) >= 2, '防御 0 でもゼロ除算しない');
  const base = damageBase(5, 90, 30, 10);
  for (let seed = 1; seed <= 50; seed += 1) {
    const value = rollDamage(createRng(seed), { level: 5, power: 90, atk: 30, def: 10 });
    assert.ok(value >= Math.floor(base * 0.85) && value <= base, `seed ${seed}: ${value}（基礎 ${base}）`);
    assert.ok(value >= 1, '実ダメージは最低 1');
  }
  assert.equal(rollDamage(() => 0, { level: 5, power: 90, atk: 30, def: 10 }),
    Math.floor(base * 0.85), '乱数 0 で下限 0.85 倍');
  assert.equal(rollDamage(() => 1, { level: 5, power: 90, atk: 30, def: 10 }),
    base, '乱数 1 で基礎値どおり');
});

test('行動順は素早さの降順（同速は味方優先）', () => {
  const state = createBattle({
    party: [member('slow', { spd: 3 }), member('fast', { spd: 15 }), member('mid', { spd: 10 })],
    enemyId: 'goblin', count: 1, rng: createRng(1),
  });
  assert.deepEqual(turnOrder(state).map(u => u.uid),
    ['party:fast', 'party:mid', 'enemy:0', 'party:slow']);
});

test('ぼうぎょ中は被ダメージが半減する', () => {
  for (let seed = 1; seed <= 10; seed += 1) {
    const rng = createRng(seed);
    const state = createBattle({
      party: [member('hero', { maxHp: 10000, atk: 1, spd: 20 })],
      enemyId: 'goblin', count: 1, rng,
    });
    const events = resolveRound(state, commandsFor(state, { type: 'defend' }), rng);
    const hit = events.find(e => e.type === 'attack' && e.actor === 'enemy:0');
    assert.equal(hit.defended, true);
    assert.equal(hit.damage, 1, `seed ${seed}: 基礎値3の半減（2〜3→1）: ${hit.damage}`);
  }
});

test('にげるは乱数で成否が決まり、成功すると戦闘が終わる', () => {
  const fled = createBattle({ party: [member('hero')], enemyId: 'goblin', count: 3, rng: createRng(1) });
  const fleeEvents = resolveRound(fled, commandsFor(fled, { type: 'flee' }), () => 0);
  assert.equal(fleeEvents.at(-1).type, 'flee');
  assert.equal(fleeEvents.at(-1).success, true);
  assert.equal(fled.status, 'fled');

  const stuck = createBattle({
    party: [member('hero', { maxHp: 10000 })], enemyId: 'goblin', count: 1, rng: createRng(1),
  });
  const failEvents = resolveRound(stuck, commandsFor(stuck, { type: 'flee' }), () => 0.99);
  assert.equal(failEvents.find(e => e.type === 'flee').success, false);
  assert.equal(stuck.status, 'ongoing');
});

test('技はMPを消費し、MPが不足すると通常攻撃になる（使用回数制限なし）', () => {
  const rng = createRng(7);
  const state = createBattle({
    party: [member('hero', { maxHp: 10000, spd: 20 })],
    enemyId: 'goblin', count: 5, rng,
  });
  const hero = state.units.find(u => u.uid === 'party:hero');
  assert.equal(hero.maxMp, 10);
  const heroEvent = events => events.find(e => e.actor === 'party:hero');
  const first = heroEvent(resolveRound(state, commandsFor(state, { type: 'skill' }), rng));
  assert.equal(first.type, 'skill');
  // 技の基礎値 ⌊⌊2×90×20÷8⌋÷50⌋+2 = 11 → 9〜11
  assert.ok(first.damage >= 9 && first.damage <= 11, `1回目: ${first.damage}`);
  assert.equal(hero.mp, 6, 'MP 10 − 消費 4');
  const second = heroEvent(resolveRound(state, commandsFor(state, { type: 'skill' }), rng));
  assert.equal(second.type, 'skill');
  assert.equal(hero.mp, 2);
  const third = heroEvent(resolveRound(state, commandsFor(state, { type: 'skill' }), rng));
  assert.equal(third.type, 'attack', 'MP不足で通常攻撃にフォールバックする');
  assert.ok(third.damage >= 5 && third.damage <= 7, `3回目: ${third.damage}`);
  assert.equal(hero.mp, 2, '通常攻撃ではMPを消費しない');
});

test('敵を全て倒すと勝利になり、経験値合計が返る', () => {
  const rng = createRng(3);
  const state = createBattle({
    party: [member('a', { atk: 200 }), member('b', { atk: 200 }), member('c', { atk: 200 })],
    enemyId: 'goblin', count: 3, rng,
  });
  const events = resolveRound(state, commandsFor(state, { type: 'attack' }), rng);
  assert.equal(state.status, 'victory');
  assert.equal(state.result.xpTotal, 30);
  assert.equal(events.at(-1).type, 'victory');
});

test('味方が全滅すると敗北になる', () => {
  const rng = createRng(5);
  const state = createBattle({
    party: [member('hero', { maxHp: 5, atk: 1, spd: 1 })],
    enemyId: 'goblin', count: 5, rng,
  });
  resolveRound(state, commandsFor(state, { type: 'attack' }), rng);
  assert.equal(state.status, 'defeat');
  assert.equal(state.result.xpTotal, 0);
});

test('敵の出現数は定義の範囲（ゴブリン3〜5体）で抽選される', () => {
  const counts = new Set();
  for (let seed = 1; seed <= 30; seed += 1) {
    const state = createBattle({ party: [member('hero')], enemyId: 'goblin', rng: createRng(seed) });
    const count = state.units.filter(u => u.side === 'enemy').length;
    assert.ok(count >= 3 && count <= 5, `seed ${seed}: ${count}`);
    counts.add(count);
  }
  assert.ok(counts.size >= 2);
});

test('経験値を適用するとレベルが上がり、成長が反映される', () => {
  const once = applyXp({ level: 1, xp: 0 }, 50);
  assert.deepEqual(once, { progress: { level: 2, xp: 0 }, levelUps: [2] });
  const twice = applyXp({ level: 1, xp: 0 }, 160);
  assert.deepEqual(twice, { progress: { level: 3, xp: 10 }, levelUps: [2, 3] });
  assert.deepEqual(statsAtLevel({ maxHp: 100, atk: 20, def: 0, spd: 10, maxMp: 10 }, 3),
    { maxHp: 120, atk: 24, def: 2, spd: 10, maxMp: 14 });
});

test('仮置きステータスは設計メモの表と既定値から引かれる', () => {
  assert.deepEqual(baseStatsFor({ name: 'ミカド' }), { maxHp: 120, atk: 25, def: 14, spd: 10, maxMp: 12 });
  assert.deepEqual(baseStatsFor({ name: 'ホムラ' }), { maxHp: 100, atk: 20, def: 12, spd: 14, maxMp: 10 });
  assert.deepEqual(baseStatsFor({ name: 'アエラ' }), { maxHp: 80, atk: 18, def: 10, spd: 12, maxMp: 14 });
  assert.deepEqual(baseStatsFor({ name: '未設定キャラ' }), { maxHp: 100, atk: 20, def: 12, spd: 10, maxMp: 10 });
});
