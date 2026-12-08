import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattle, createRng, resolveRound, turnOrder } from '../rpg/battle.js';
import { applyXp, baseStatsFor, statsAtLevel } from '../rpg/stats.js';

const member = (refId, stats = {}, level = 1) => ({
  refId, name: refId, level,
  stats: { maxHp: 100, atk: 20, def: 0, spd: 10, ...stats },
});
const commandsFor = (state, command) => Object.fromEntries(
  state.units.filter(u => u.side === 'party').map(u => [u.uid, command]));

test('ダメージは 攻撃力−防御力±2 の範囲に収まる', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const rng = createRng(seed);
    const state = createBattle({ party: [member('hero')], enemyId: 'goblin', count: 1, rng });
    const events = resolveRound(state, commandsFor(state, { type: 'attack' }), rng);
    const hit = events.find(e => e.type === 'attack' && e.actor === 'party:hero');
    assert.ok(hit.damage >= 18 && hit.damage <= 22, `seed ${seed}: ${hit.damage}`);
    const goblinHit = events.find(e => e.type === 'attack' && e.actor === 'enemy:0');
    assert.ok(goblinHit.damage >= 6 && goblinHit.damage <= 10, `seed ${seed}: ${goblinHit.damage}`);
  }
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
    assert.ok(hit.damage >= 3 && hit.damage <= 5, `seed ${seed}: ${hit.damage}`);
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

test('スキルは強攻撃になり、使用回数を使い切ると通常攻撃に戻る', () => {
  const rng = createRng(7);
  const state = createBattle({
    party: [member('hero', { maxHp: 10000, spd: 20 })],
    enemyId: 'goblin', count: 5, rng,
  });
  const heroEvent = events => events.find(e => e.actor === 'party:hero');
  const first = heroEvent(resolveRound(state, commandsFor(state, { type: 'skill' }), rng));
  assert.equal(first.type, 'skill');
  assert.ok(first.damage >= 28 && first.damage <= 32, `1回目: ${first.damage}`);
  const second = heroEvent(resolveRound(state, commandsFor(state, { type: 'skill' }), rng));
  assert.equal(second.type, 'skill');
  const third = heroEvent(resolveRound(state, commandsFor(state, { type: 'skill' }), rng));
  assert.equal(third.type, 'attack');
  assert.ok(third.damage >= 18 && third.damage <= 22, `3回目: ${third.damage}`);
  assert.equal(state.units.find(u => u.uid === 'party:hero').skillUses, 0);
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
  assert.deepEqual(statsAtLevel({ maxHp: 100, atk: 20, def: 0, spd: 10 }, 3),
    { maxHp: 120, atk: 24, def: 0, spd: 10 });
});

test('仮置きステータスは設計メモの表と既定値から引かれる', () => {
  assert.deepEqual(baseStatsFor({ name: 'ミカド' }), { maxHp: 120, atk: 25, def: 0, spd: 10 });
  assert.deepEqual(baseStatsFor({ name: 'ホムラ' }), { maxHp: 100, atk: 20, def: 0, spd: 14 });
  assert.deepEqual(baseStatsFor({ name: 'アエラ' }), { maxHp: 80, atk: 18, def: 0, spd: 12 });
  assert.deepEqual(baseStatsFor({ name: '未設定キャラ' }), { maxHp: 100, atk: 20, def: 0, spd: 10 });
});
