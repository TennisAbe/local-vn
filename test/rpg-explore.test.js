import assert from 'node:assert/strict';
import test from 'node:test';
import { areas, areaDefinition, publicAreas } from '../rpg/areas.js';
import { createBattle, createRng, resolveRound } from '../rpg/battle.js';
import { enemyAtLevel, enemyDefinition } from '../rpg/enemies.js';
import { advanceRun, createRun, settleRun } from '../rpg/explore.js';

test('エリアは設計メモの3つで、難易度順に敵が強くなる（仮置き）', () => {
  assert.deepEqual(Object.values(areas).map(a => a.name), ['学園裏手', '王都近郊の森', '洞窟']);
  assert.deepEqual(Object.values(areas).map(a => a.stars), [1, 2, 3]);
  const list = publicAreas(id => enemyDefinition(id)?.name);
  assert.equal(list.length, 3);
  assert.equal(list[1].enemyName, 'ゴブリン');
  assert.ok(list[0].enemyLevel < list[1].enemyLevel && list[1].enemyLevel < list[2].enemyLevel);
  assert.equal(areaDefinition('nowhere'), undefined);
});

test('敵レベル補正は Lv1 で素の数値、上がるごとに HP・攻撃・経験値が増える', () => {
  const goblin = enemyDefinition('goblin');
  assert.equal(enemyAtLevel(goblin, 1).maxHp, goblin.maxHp);
  const lv3 = enemyAtLevel(goblin, 3);
  assert.ok(lv3.maxHp > goblin.maxHp && lv3.atk > goblin.atk && lv3.xp > goblin.xp);
  assert.equal(lv3.level, 3);
});

test('探索は最終歩で必ずエンカウントし、歩ごとの抽選でも当たる', () => {
  const run = createRun({ areaId: 'schoolyard', partyIds: ['hero'] });
  assert.equal(run.totalSteps, 3);
  const noLuck = () => 0.99;
  assert.deepEqual(advanceRun(run, noLuck), { type: 'step' });
  assert.deepEqual(advanceRun(run, noLuck), { type: 'step' });
  assert.deepEqual(advanceRun(run, noLuck), { type: 'encounter' });
  assert.equal(run.status, 'encounter');
  assert.throws(() => advanceRun(run, noLuck));

  const lucky = createRun({ areaId: 'forest', partyIds: ['hero'] });
  assert.deepEqual(advanceRun(lucky, () => 0), { type: 'encounter' });
  settleRun(lucky, 'victory');
  assert.equal(lucky.status, 'cleared');
});

test('探索の生成はエリアとパーティを検証する', () => {
  assert.throws(() => createRun({ areaId: 'nowhere', partyIds: ['hero'] }));
  assert.throws(() => createRun({ areaId: 'forest', partyIds: [] }));
});

test('戦闘は探索中の現在HPを引き継ぎ、敵レベルで敵が強くなる', () => {
  const member = (refId, hp) => ({
    refId, name: refId, level: 1, hp,
    stats: { maxHp: 100, atk: 20, def: 12, spd: 10, maxMp: 10 },
  });
  const state = createBattle({
    party: [member('hero', 40), member('downed', 0)],
    enemyId: 'goblin', count: 2, enemyLevel: 3, rng: createRng(7),
  });
  const hero = state.units.find(u => u.uid === 'party:hero');
  const downed = state.units.find(u => u.uid === 'party:downed');
  assert.equal(hero.hp, 40);
  assert.equal(downed.alive, false);
  const foe = state.units.find(u => u.side === 'enemy');
  assert.equal(foe.maxHp, enemyAtLevel(enemyDefinition('goblin'), 3).maxHp);
  assert.equal(foe.level, 3);

  // 勝利時の経験値は敵レベル補正後の値で合計される。
  const win = createBattle({ party: [member('hero')], enemyId: 'goblin', count: 1, enemyLevel: 2, rng: createRng(3) });
  const rng = createRng(3);
  while (win.status === 'ongoing') {
    resolveRound(win, { 'party:hero': { type: 'attack' } }, rng);
  }
  assert.equal(win.status, 'victory');
  assert.equal(win.result.xpTotal, enemyAtLevel(enemyDefinition('goblin'), 2).xp);
});
