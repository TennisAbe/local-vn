// 複数スキルシステム（ステップ7）：技データの出典・フォールバック・
// 戦闘での技選択（威力・MP消費・スキルツリー加算）を検証する。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattle, createRng, resolveRound } from '../rpg/battle.js';
import { DEFAULT_SKILL, publicSkills, skillById, skillsFor } from '../rpg/skills.js';

// 設定集 20261201 パックの各キャラ「能力」欄に明記された技名リスト（原文どおり）。
const EXPECTED = {
  'ホムラ': ['炎神剣（スルト）', '灼界終焉（ラグナロク）', '紅焔巨神（ムスペル）', '焔王魔剣（レーヴァテイン）', '獄炎狼牙（フェンリル）', '炎槍天穿（グングニル）', '焔翼天翔（フレースヴェルグ）', '灼熱神域（ムスペルヘイム）', '紅蓮巨狼（ガルム）', '神火永劫（シンモラ）'],
  'スイ': ['黄金水瓶（アクエリアス）', '双魚幻海（ピスケス）', '巨蟹蒼壁（キャンサー）', '天蝎水獄（スコーピオ）', '双子水鏡（ジェミニ）', '天秤蒼刃（リブラ）', '人馬星矢（サジタリウス）', '磨羯深淵（カプリコーン）', '金牛大瀑（タウラス）', '獅子蒼波（レオ）', '処女清流（ヴァルゴ）', '白羊水槍（アリエス）'],
  'フウ': ['くるくる風車', 'びゅーびゅーかぜあそび', 'ふわふわ風船', 'ぐるぐるかざぐるま', 'そよそよ鬼ごっこ', 'ぴゅーっと大空滑り'],
  'ライ': ['雷神連撃（ライトニング・コンボ）', '超電磁砲（レールガン）', '迅雷限界突破（リミットブレイク）', '雷撃必殺（クリティカル・ストライク）', '天雷終極（ファイナル・ボス）'],
  'チカ': ['岩星天砕', '星降岩陣', '天星岩轟', '巨岩星落とし', '星砕大地穿ち'],
  'ユキ': ['雪桜', '氷蓮', '雪椿', '氷華', '雪梅', '氷菊', '雪藤', '氷蘭'],
  'ヒカリ': ['光剣クラウ・ソラス', '聖槍ロンゴミニアド', '輝弓アポロン', '光盾イージス', '聖杯ホーリー・グレイル'],
  'ヤミ': ['黒衣影縫', '闇布幻衣', '夜帳黒装', '影衣断裁', '漆黒装束', '冥衣黒幕'],
  'シュカ': ['紅蓮扇（ぐれんあふぎ）', '陽炎扇（かげろふあふぎ）', '灰燼扇（くわいじんあふぎ）', '蝙蝠扇（かはほりあふぎ）'],
};

test('技名が明記された9キャラは設定集の技名リストをそのまま持つ（計61技）', () => {
  let total = 0;
  for (const [name, techniques] of Object.entries(EXPECTED)) {
    const skills = skillsFor(name);
    assert.ok(skills, `${name} の技リストが無い`);
    assert.deepEqual(skills.map(s => s.name), techniques, `${name} の技名が設定集と一致しない`);
    total += skills.length;
    // IDはキャラ内で一意、威力・消費MPは正の整数（仮置き）。
    assert.equal(new Set(skills.map(s => s.id)).size, skills.length, `${name} の技IDが重複`);
    for (const skill of skills) {
      assert.ok(Number.isInteger(skill.power) && skill.power > 0);
      assert.ok(Number.isInteger(skill.mpCost) && skill.mpCost > 0);
      assert.ok(skill.anim === null || skill.anim.startsWith('/rpg/anims/'));
    }
  }
  assert.equal(total, 61);
  assert.deepEqual(Object.keys(publicSkills()).sort(), Object.keys(EXPECTED).sort());
});

test('モーション制作済みの技にはマニフェストが紐づく', () => {
  const animOf = (name, technique) => skillsFor(name).find(s => s.name === technique)?.anim;
  assert.equal(animOf('スイ', '金牛大瀑（タウラス）'), '/rpg/anims/sui-taurus.json');
  assert.equal(animOf('フウ', 'ぐるぐるかざぐるま'), '/rpg/anims/fuu-kazaguruma.json');
  assert.equal(animOf('チカ', '巨岩星落とし'), '/rpg/anims/chika-kyogan.json');
  assert.equal(animOf('ユキ', '氷華'), '/rpg/anims/yuki-hyoka.json');
  assert.equal(animOf('ヒカリ', '聖槍ロンゴミニアド'), '/rpg/anims/hikari-longominiad.json');
  assert.equal(animOf('ホムラ', '焔王魔剣（レーヴァテイン）'), '/rpg/anims/homura-skill.json');
  // モーション未制作の技は null（従来演出にフォールバックする）。
  assert.equal(animOf('スイ', '黄金水瓶（アクエリアス）'), null);
  assert.equal(animOf('ライ', '超電磁砲（レールガン）'), null);
});

test('対象外キャラは技リストを持たず、skillById でも引けない', () => {
  assert.equal(skillsFor('ミカド'), null);
  assert.equal(skillsFor('アエラ'), null);
  assert.equal(skillById('スイ', 'sui-09')?.name, '金牛大瀑（タウラス）');
  assert.equal(skillById('スイ', 'sui-99'), null);
  assert.equal(DEFAULT_SKILL.name, '強撃（仮）');
});

const member = (refId, name, skills, stats = {}, extra = {}) => ({
  refId, name, level: 1, skills,
  stats: { maxHp: 10000, atk: 20, def: 12, spd: 20, maxMp: 20, ...stats },
  ...extra,
});
const suiBattle = (stats, extra) => {
  const rng = createRng(11);
  const state = createBattle({
    party: [member('C000130', 'スイ', skillsFor('スイ'), stats, extra)],
    enemyId: 'goblin', count: 1, rng,
  });
  return { state, rng, sui: state.units.find(u => u.side === 'party') };
};

test('選んだ技の威力でダメージが計算され、その技のMPを消費する', () => {
  const { state, rng, sui } = suiBattle();
  const taurus = skillById('スイ', 'sui-09');
  const events = resolveRound(state, { [sui.uid]: { type: 'skill', skillId: taurus.id, targetUid: 'enemy:0' } }, rng);
  const hit = events.find(e => e.actor === sui.uid);
  assert.equal(hit.type, 'skill');
  assert.equal(hit.skillId, 'sui-09');
  assert.equal(hit.skillName, '金牛大瀑（タウラス）');
  // 威力110：基礎値 ⌊⌊2×110×20÷8⌋÷50⌋+2 = 13 → 11〜13
  assert.ok(hit.damage >= 11 && hit.damage <= 13, `ダメージ ${hit.damage}`);
  assert.equal(sui.mp, 14, 'MP 20 − 消費 6');

  const aquarius = skillById('スイ', 'sui-01');
  const events2 = resolveRound(state, { [sui.uid]: { type: 'skill', skillId: aquarius.id, targetUid: 'enemy:0' } }, rng);
  const hit2 = events2.find(e => e.actor === sui.uid);
  assert.equal(hit2.type, 'skill');
  assert.equal(hit2.skillName, '黄金水瓶（アクエリアス）');
  // 威力70：基礎値 ⌊⌊2×70×20÷8⌋÷50⌋+2 = 9 → 7〜9（威力110の範囲と重ならない）
  assert.ok(hit2.damage >= 7 && hit2.damage <= 9, `ダメージ ${hit2.damage}`);
  assert.equal(sui.mp, 11, 'MP 14 − 消費 3');
});

test('skillId を省略すると先頭の技を使う', () => {
  const { state, rng, sui } = suiBattle();
  const events = resolveRound(state, { [sui.uid]: { type: 'skill', targetUid: 'enemy:0' } }, rng);
  const hit = events.find(e => e.actor === sui.uid);
  assert.equal(hit.type, 'skill');
  assert.equal(hit.skillId, 'sui-01');
  assert.equal(sui.mp, 17, 'MP 20 − 消費 3');
});

test('MPが足りない技は選べず通常攻撃にフォールバックする（MPは減らない）', () => {
  const { state, rng, sui } = suiBattle({ maxMp: 5 });
  const events = resolveRound(state, { [sui.uid]: { type: 'skill', skillId: 'sui-09', targetUid: 'enemy:0' } }, rng);
  const hit = events.find(e => e.actor === sui.uid);
  assert.equal(hit.type, 'attack', '消費MP6 > 所持MP5 なので通常攻撃になる');
  assert.equal(sui.mp, 5);
  // 通常攻撃（威力50）：基礎値 7 → 5〜7
  assert.ok(hit.damage >= 5 && hit.damage <= 7, `ダメージ ${hit.damage}`);
});

test('スキルツリーの技威力加算は全ての技へ共通に効く', () => {
  const { sui } = suiBattle({}, { bonuses: { skillPower: 10 } });
  assert.equal(sui.skills.find(s => s.id === 'sui-09').power, 120, '110 + 10');
  assert.equal(sui.skills.find(s => s.id === 'sui-01').power, 80, '70 + 10');
  assert.equal(sui.skills.find(s => s.id === 'sui-02').power, 100, '90 + 10');
});

test('技リストが無いキャラはフォールバック技（強撃・仮）1つで戦う', () => {
  const rng = createRng(3);
  const state = createBattle({
    party: [member('hero', 'ミカド', undefined)],
    enemyId: 'goblin', count: 1, rng,
  });
  const hero = state.units.find(u => u.side === 'party');
  assert.deepEqual(hero.skills.map(s => s.id), ['default']);
  const events = resolveRound(state, { [hero.uid]: { type: 'skill', targetUid: 'enemy:0' } }, rng);
  const hit = events.find(e => e.actor === hero.uid);
  assert.equal(hit.type, 'skill');
  assert.equal(hit.skillName, '強撃（仮）');
  assert.equal(hero.mp, 16, 'MP 20 − 消費 4');
});
