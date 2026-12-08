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
  // シンボルエンカウント用の全長とシンボル数が公開される。
  assert.ok(list.every(a => a.length > 0 && a.symbolCount > 0));
  assert.equal(areaDefinition('nowhere'), undefined);
});

test('敵レベル補正は Lv1 で素の数値、上がるごとに HP・攻撃・経験値が増える', () => {
  const goblin = enemyDefinition('goblin');
  assert.equal(enemyAtLevel(goblin, 1).maxHp, goblin.maxHp);
  const lv3 = enemyAtLevel(goblin, 3);
  assert.ok(lv3.maxHp > goblin.maxHp && lv3.atk > goblin.atk && lv3.xp > goblin.xp);
  assert.equal(lv3.level, 3);
});

test('シンボル配置はエリア設定どおりで、シードを固定すれば決定的（仮置き）', () => {
  const run = createRun({ areaId: 'forest', partyIds: ['hero'], rng: createRng(42) });
  assert.equal(run.length, areas.forest.length);
  assert.equal(run.position, 0);
  assert.equal(run.symbols.length, areas.forest.symbolCount);
  const positions = run.symbols.map(s => s.position);
  // 開始直後（位置2未満）と終端には置かず、進路順に単調増加する。
  assert.ok(positions.every(p => p >= 2 && p < run.length));
  assert.ok(positions.every((p, i) => i === 0 || p > positions[i - 1]));
  for (const symbol of run.symbols) {
    assert.ok(symbol.count >= areas.forest.minCount && symbol.count <= areas.forest.maxCount);
    assert.equal(symbol.defeated, false);
  }
  const again = createRun({ areaId: 'forest', partyIds: ['hero'], rng: createRng(42) });
  assert.deepEqual(again.symbols, run.symbols);
});

test('歩数抽選はなく、シンボルへ到達した歩だけが接触になる', () => {
  const run = createRun({ areaId: 'schoolyard', partyIds: ['hero'], rng: createRng(5) });
  const first = run.symbols[0];
  let event;
  let guard = 0;
  do {
    event = advanceRun(run);
    guard += 1;
    if (event.type === 'step') assert.ok(run.position < first.position);
  } while (event.type === 'step' && guard < 20);
  assert.equal(event.type, 'encounter');
  assert.equal(event.symbolId, first.id);
  assert.equal(event.count, first.count);
  assert.equal(run.position, first.position);
  assert.equal(run.status, 'encounter');
  assert.throws(() => advanceRun(run));
});

test('勝利でシンボルが消え、同じ位置から探索を再開できる', () => {
  const run = createRun({ areaId: 'schoolyard', partyIds: ['hero'], rng: createRng(5) });
  let event = advanceRun(run);
  while (event.type === 'step') event = advanceRun(run);
  assert.equal(event.type, 'encounter');
  settleRun(run, 'victory');
  assert.equal(run.status, 'exploring');
  assert.equal(run.symbols[0].defeated, true);
  assert.equal(run.activeSymbolId, null);
  // 再開後の歩行で、倒したシンボルには二度と接触しない。
  const position = run.position;
  const next = advanceRun(run);
  assert.ok(run.position > position);
  if (next.type === 'encounter') assert.equal(next.symbolId, run.symbols[1].id);
});

test('全シンボルを倒すと終端へ到達して探索完了になる', () => {
  const run = createRun({ areaId: 'schoolyard', partyIds: ['hero'], rng: createRng(9) });
  let event;
  let guard = 0;
  do {
    event = advanceRun(run);
    if (event.type === 'encounter') settleRun(run, 'victory');
    guard += 1;
  } while (event.type !== 'complete' && guard < 50);
  assert.equal(event.type, 'complete');
  assert.equal(run.status, 'completed');
  assert.equal(run.position, run.length);
  assert.ok(run.symbols.every(s => s.defeated));
  assert.throws(() => advanceRun(run));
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
