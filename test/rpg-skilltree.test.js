import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createBattle, createRng, resolveRound } from '../rpg/battle.js';
import { createRpgProgress } from '../rpg/progress.js';
import { SP_PER_LEVEL, publicSkillTree, skillNode } from '../rpg/skilltree.js';
import { applySkillEffects, baseStatsFor, statsAtLevel } from '../rpg/stats.js';

const openProgress = t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, progress: createRpgProgress(db) };
};
const commandsFor = (state, command) => Object.fromEntries(
  state.units.filter(u => u.side === 'party').map(u => [u.uid, command]));

test('レベルアップでスキルポイントが付与される（仮置き：1レベルごとに SP+3）', t => {
  const { progress } = openProgress(t);
  assert.equal(SP_PER_LEVEL, 3);
  progress.award({ hero: 10 });
  assert.deepEqual(progress.skills('hero'), { sp: 0, unlocked: [] }, 'レベルが上がらなければ付与なし');
  progress.award({ hero: 40 });
  assert.equal(progress.skills('hero').sp, 3, 'Lv2 への上昇で +3');
  progress.award({ hero: 260 });
  assert.equal(progress.skills('hero').sp, 3 + 6, '2レベル分まとめて上がれば +6');
  assert.deepEqual(progress.get('hero'), { level: 4, xp: 10 }, '進行本体の形は変わらない');
});

test('解放は前提ノードが必要で、SP不足・二重解放・未知ノードは失敗する', t => {
  const { progress } = openProgress(t);
  assert.deepEqual(progress.unlockSkill('hero', 'atk-1'),
    { ok: false, reason: 'insufficient-sp' }, 'SPゼロでは解放できない');
  progress.award({ hero: 150 });
  assert.equal(progress.skills('hero').sp, 6, 'Lv3 までで SP 6');

  assert.deepEqual(progress.unlockSkill('hero', 'atk-2'),
    { ok: false, reason: 'locked' }, '前提の atk-1 未解放では進めない');
  assert.deepEqual(progress.unlockSkill('hero', 'no-such-node'),
    { ok: false, reason: 'unknown-node' });

  const first = progress.unlockSkill('hero', 'atk-1');
  assert.deepEqual(first, { ok: true, sp: 5, unlocked: ['atk-1'] });
  assert.deepEqual(progress.unlockSkill('hero', 'atk-1'),
    { ok: false, reason: 'already-unlocked' }, '二重解放はできない');

  assert.equal(progress.unlockSkill('hero', 'atk-2').ok, true, '前提を満たせば解放できる');
  assert.equal(progress.skills('hero').sp, 3);
  assert.equal(progress.unlockSkill('hero', 'skill-power-1').ok, true);
  assert.deepEqual(progress.unlockSkill('hero', 'atk-3'),
    { ok: false, reason: 'insufficient-sp' }, '残高 1 ではコスト 3 を払えない');
  assert.deepEqual(progress.skills('hero').unlocked, ['atk-1', 'atk-2', 'skill-power-1'],
    '失敗した解放は状態を変えない');
});

test('SPと解放状態は専用テーブルに永続化され、進行・現在HPと干渉しない', t => {
  const { db, progress } = openProgress(t);
  progress.award({ hero: 150 });
  progress.setHp('hero', 42);
  assert.equal(progress.unlockSkill('hero', 'hp-1').ok, true);

  const reopened = createRpgProgress(db);
  assert.deepEqual(reopened.skills('hero'), { sp: 5, unlocked: ['hp-1'] });
  assert.deepEqual(reopened.get('hero'), { level: 3, xp: 0, hp: 42 }, '解放でHPやレベルは変わらない');
  assert.deepEqual(reopened.skills('mage'), { sp: 0, unlocked: [] }, '他キャラは独立');
});

test('解放効果はステータスと技威力へ集計される', () => {
  const base = { maxHp: 100, atk: 20, def: 0, spd: 10, maxMp: 10 };
  assert.deepEqual(applySkillEffects(base, []),
    { ...base, skillPowerBonus: 0 });
  assert.deepEqual(applySkillEffects(base, ['atk-1', 'atk-2', 'hp-1', 'def-1']),
    { maxHp: 115, atk: 25, def: 2, spd: 10, maxMp: 10, skillPowerBonus: 0 });
  const skillSide = applySkillEffects(base, ['skill-power-1', 'skill-power-2', 'mp-1', 'mp-2']);
  assert.equal(skillSide.skillPowerBonus, 25, '技威力アップ I+II で +25');
  assert.equal(skillSide.maxMp, 20, '最大MPアップ I+II で +10');
  const mastery = applySkillEffects(base, ['mastery']);
  assert.deepEqual([mastery.maxHp, mastery.atk, mastery.def], [120, 22, 1], '総合強化は複合効果');
});

test('ツリー効果は戦闘ユニットへ反映される（HP・攻撃・MP・技威力）', () => {
  const stats = applySkillEffects(statsAtLevel(baseStatsFor({ name: 'ホムラ' }), 1), ['atk-1', 'hp-1', 'mp-1']);
  assert.deepEqual([stats.maxHp, stats.atk, stats.maxMp], [115, 22, 14]);
  const state = createBattle({
    party: [{ refId: 'homura', name: 'ホムラ', level: 1, stats, hp: 9999, mp: 3,
      bonuses: { skillPower: stats.skillPowerBonus } }],
    enemyId: 'goblin', count: 5, rng: createRng(7),
  });
  const hero = state.units.find(u => u.uid === 'party:homura');
  assert.equal(hero.maxHp, 115);
  assert.equal(hero.hp, 115, '現在HPは増えた最大HPで頭打ち');
  assert.equal(hero.atk, 22);
  assert.equal(hero.maxMp, 14);
  assert.equal(hero.mp, 3, '現在MPは探索中の値を引き継ぐ');

  // 技威力アップ込みの技：威力 90+25=115、攻撃 20、ゴブリン防御 8
  // → 基礎値 ⌊⌊2×115×20÷8⌋÷50⌋+2 = 13 → 乱数で 11〜13。MPも消費する。
  const boosted = applySkillEffects(statsAtLevel(baseStatsFor({ name: 'ホムラ' }), 1),
    ['skill-power-1', 'skill-power-2']);
  assert.equal(boosted.skillPowerBonus, 25);
  const state2 = createBattle({
    party: [{ refId: 'homura', name: 'ホムラ', level: 1, stats: boosted,
      bonuses: { skillPower: boosted.skillPowerBonus } }],
    enemyId: 'goblin', count: 5, rng: createRng(7),
  });
  const event = resolveRound(state2, commandsFor(state2, { type: 'skill' }), createRng(11))
    .find(e => e.actor === 'party:homura');
  assert.equal(event.type, 'skill');
  assert.ok(event.damage >= 11 && event.damage <= 13, `技ダメージ: ${event.damage}`);
  const unit2 = state2.units.find(u => u.uid === 'party:homura');
  assert.equal(unit2.mp, unit2.maxMp - 4, '技でMPを消費する');
});

test('ツリー定義は3分岐で前提が実在し、公開データに効果の内部表現を含まない', () => {
  const tree = publicSkillTree();
  assert.deepEqual(tree.branches.map(b => b.id), ['attack', 'defense', 'ougi']);
  const ids = new Set(tree.nodes.map(n => n.id));
  assert.equal(ids.size, tree.nodes.length, 'ノードIDは一意');
  for (const node of tree.nodes) {
    assert.ok(!('effect' in node), `${node.id}: effect は公開しない`);
    for (const req of node.requires) assert.ok(ids.has(req), `${node.id} の前提 ${req} が実在する`);
    assert.ok(node.cost > 0 && node.depth >= 1);
    assert.equal(skillNode(node.id)?.name, node.name);
  }
  const mastery = tree.nodes.find(n => n.id === 'mastery');
  assert.deepEqual([...mastery.requires].sort(), ['atk-3', 'hp-3', 'mp-2'],
    '頂点ノードは3分岐すべての到達を前提にする');
  assert.equal(mastery.depth, 5);
});
