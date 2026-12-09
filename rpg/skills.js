// スキル（技）データ（ステップ7）。各キャラクターは複数の必殺技を持ち、
// それらをスキルとして使う。「奥義」という概念・格付けは廃止し、全ての技を
// 平等なスキルとして扱う（2026-12-09 のユーザー指示）。
//
// 技名の出典：設定集 20261201 パック（noctalith-comic-reference-20261201-215802）の
// 各キャラクターファイル「能力」欄に明記された技名リストを、記載順のまま
// 転記した（捏造・改変なし）。対象は技名が明記されている9キャラのみで、
// それ以外のキャラは従来の仮置き技（stats.js の SKILL）1つのままになる。
//
// 威力・消費MPはすべてゲーム独自の仮置き（設定資料の数値ではない）。
// 割り当て方（仮置き）：リスト順に 威力70/MP3 → 90/4 → 110/6 を繰り返し、
// ステップ7でモーション接続した6技だけは 110/6 にそろえた。以後のモーション
// 接続では帯域を変えない（ヤミの6技は接続後もリスト順の帯域のまま）。
// 技ごとの固有効果（防御・回復等の効果違い）は付けていない（ユーザー指示で
// 後日検討）。そのため、設定上は防御・治癒寄りの技も当面はダメージ技として扱う。
import { SKILL } from './stats.js';

// 技名リスト（設定集の記載順・原文どおり）。
const TECHNIQUES = {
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

// スキルID用のキャラキー（IDは `<キー>-<2桁の連番>`）。
const CHARACTER_KEYS = {
  'ホムラ': 'homura', 'スイ': 'sui', 'フウ': 'fuu', 'ライ': 'rai', 'チカ': 'chika',
  'ユキ': 'yuki', 'ヒカリ': 'hikari', 'ヤミ': 'yami', 'シュカ': 'shuka',
};

// モーション制作済みの技 → 再生マニフェスト（public/rpg/anims/ 配下）。
// ホムラの炎の巨剣モーション（ステップ3で「スキル」用に制作した既存素材）は、
// 技リストの中で炎の魔剣にあたる『焔王魔剣（レーヴァテイン）』へ接続した。
// ヤミは6技すべてにモーションがあり、全技を接続した（フレーム・マニフェストは
// 各技の完成版モーションWebPからステップ7と同じ方式で生成）。
const ANIMS = {
  'ホムラ': { '焔王魔剣（レーヴァテイン）': '/rpg/anims/homura-skill.json' },
  'スイ': { '金牛大瀑（タウラス）': '/rpg/anims/sui-taurus.json' },
  'フウ': { 'ぐるぐるかざぐるま': '/rpg/anims/fuu-kazaguruma.json' },
  'チカ': { '巨岩星落とし': '/rpg/anims/chika-kyogan.json' },
  'ユキ': { '氷華': '/rpg/anims/yuki-hyoka.json' },
  'ヒカリ': { '聖槍ロンゴミニアド': '/rpg/anims/hikari-longominiad.json' },
  'ヤミ': {
    '黒衣影縫': '/rpg/anims/yami-kage-nui.json',
    '闇布幻衣': '/rpg/anims/yami-genei.json',
    '夜帳黒装': '/rpg/anims/yami-yocho.json',
    '影衣断裁': '/rpg/anims/yami-dansai.json',
    '漆黒装束': '/rpg/anims/yami-shikkoku.json',
    '冥衣黒幕': '/rpg/anims/yami-meii.json',
  },
};

// 仮置きの威力・消費MPの帯域（リスト順に繰り返す）。
const TIERS = [
  { power: 70, mpCost: 3 },
  { power: 90, mpCost: 4 },
  { power: 110, mpCost: 6 },
];
const ANIM_TIER = { power: 110, mpCost: 6 };
// 110/6 にそろえるのはステップ7で接続した下記6技のみ。以後の接続（ヤミの
// 6技を含む）では帯域を変えず、リスト順の繰り返しをそのまま適用する。
const ANIM_TIER_SKILLS = new Set([
  'ホムラ:焔王魔剣（レーヴァテイン）',
  'スイ:金牛大瀑（タウラス）',
  'フウ:ぐるぐるかざぐるま',
  'チカ:巨岩星落とし',
  'ユキ:氷華',
  'ヒカリ:聖槍ロンゴミニアド',
]);

function buildSkills() {
  const result = {};
  for (const [name, techniques] of Object.entries(TECHNIQUES)) {
    const key = CHARACTER_KEYS[name];
    result[name] = techniques.map((technique, index) => {
      const anim = ANIMS[name]?.[technique] ?? null;
      const tier = ANIM_TIER_SKILLS.has(`${name}:${technique}`)
        ? ANIM_TIER
        : TIERS[index % TIERS.length];
      return {
        id: `${key}-${String(index + 1).padStart(2, '0')}`,
        name: technique,
        power: tier.power,
        mpCost: tier.mpCost,
        anim,
      };
    });
  }
  return result;
}

export const SKILLS_BY_NAME = buildSkills();

// 技リストが明記されていないキャラ向けのフォールバック（従来の仮置き技）。
export const DEFAULT_SKILL = { id: 'default', ...SKILL, anim: null };

// キャラ名 → 技一覧。対象外のキャラは null（呼び出し側で DEFAULT_SKILL を使う）。
export function skillsFor(characterName) {
  return SKILLS_BY_NAME[characterName] ?? null;
}

export function skillById(characterName, skillId) {
  return skillsFor(characterName)?.find(skill => skill.id === skillId) ?? null;
}

// 画面・APIへ渡す技データ（キャラ名 → 技一覧）。
export function publicSkills() {
  return SKILLS_BY_NAME;
}
