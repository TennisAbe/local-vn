import { wildUnits } from './bestiary.js';

const technique = (name, cost, power, options = {}) => ({ name, cost, power, target: 'enemy', ...options });

const supplies = [
  ['herb', '星摘み草', 9, 'ally', 'hp', 26],
  ['ether', '月のしずく', 14, 'ally', 'mp', 10],
  ['salve', '泉守の軟膏', 22, 'ally', 'hp', 55],
  ['crimson', '紅晶の霊薬', 48, 'ally', 'hp', 105],
  ['dawnTonic', '暁光の秘薬', 90, 'ally', 'hp', 175],
  ['elixir', '星冠の霊水', 160, 'ally', 'hp', Infinity],
  ['dew', '水精の涙', 30, 'ally', 'mp', 22],
  ['moon', '満月の霊水', 66, 'ally', 'mp', 46],
  ['dusk', '宵星の蜜', 112, 'ally', 'mp', 82],
  ['incense', '森風の香炉', 78, 'allies', 'hp', 42],
  ['bell', '白鐘の音色', 102, 'allies', 'mp', 20],
  ['feather', '燐火の羽根', 85, 'fallen', 'hp', .5],
  ['emberJar', '熔火の壺', 44, 'enemy', 'fire', 60],
  ['floodFlask', '氷潮の小瓶', 44, 'enemy', 'water', 60],
  ['galePin', '翠風の羽根車', 44, 'enemy', 'wind', 60],
  ['stoneSeal', '砂刻の石印', 44, 'enemy', 'earth', 60],
  ['thunderBead', '雷環の琥珀', 44, 'enemy', 'light', 60],
  ['shadeShard', '夜硝の欠片', 44, 'enemy', 'dark', 60],
  ['sunburst', '白陽の円盤', 120, 'enemies', 'light', 42],
  ['frostburst', '霜冠の氷珠', 120, 'enemies', 'water', 42],
  ['ashburst', '灼灰の火弾', 120, 'enemies', 'fire', 42],
  ['voidburst', '黒蝕の宝珠', 120, 'enemies', 'dark', 42],
];

export const shop = Object.fromEntries(supplies.map(([id, name, price, target, effect, power]) => {
  const recovery = ['hp', 'mp'].includes(effect);
  return [id, { name, price, target, power, sprite: 'item-' + id, category: recovery ? 'recovery' : 'attack',
    ...(recovery ? { field: effect } : { element: effect, fixedDamage: true }) }];
}));

export const moves = {
  strike: technique('通常攻撃', 0, 5),
  guard: technique('防御', 0, 0, { target: 'self' }),
  ember: technique('火の刃', 4, 14, { element: 'fire' }),
  flare: technique('紅焔一閃', 8, 18, { element: 'fire', target: 'enemies' }),
  dawn: technique('夜明けの斬り返し', 4, 15),
  comet: technique('星落とし', 8, 23),
  mend: technique('手当て', 3, 23, { target: 'ally' }),
  balm: technique('扇のいぶき', 7, 17, { target: 'allies' }),
  tide: technique('水の矢', 3, 13, { element: 'water' }),
  surge: technique('青潮', 7, 14, { element: 'water', target: 'enemies' }),
  gust: technique('風切り', 3, 11, { element: 'wind', target: 'enemies' }),
  bolt: technique('雷針', 4, 17, { element: 'light' }),
  tremor: technique('砕石の拳', 4, 17, { element: 'earth' }),
  frost: technique('氷のとげ', 4, 15, { element: 'water' }),
  shine: technique('光の輪', 5, 14, { element: 'light', target: 'enemies' }),
  shade: technique('影の羽', 4, 16, { element: 'dark' }),
  dust: technique('砂煙', 2, 8, { element: 'earth', target: 'enemies' }),
  poison: technique('棘飛ばし', 2, 11, { element: 'earth' }),
  wail: technique('残響', 4, 12, { element: 'dark', target: 'enemies' }),
  glacier: technique('氷晶の矢', 7, 23, { element: 'water' }),
  pyre: technique('熔火の剣', 8, 25, { element: 'fire' }),
  cyclone: technique('天翔の旋風', 8, 19, { element: 'wind', target: 'enemies' }),
  quake: technique('震天の一撃', 8, 18, { element: 'earth', target: 'enemies' }),
  thunderstorm: technique('閃雷の連鎖', 8, 19, { element: 'light', target: 'enemies' }),
  undertow: technique('深海の逆潮', 8, 19, { element: 'water', target: 'enemies' }),
  wardlight: technique('祈りの光', 9, 27, { target: 'allies' }),
  moonfang: technique('宵月の牙', 8, 26, { element: 'dark' }),
  ...Object.fromEntries(Object.entries(shop).map(([id, item]) => [id, technique(item.name, 0, item.power, { ...item, item: id })])),
};

export const elements = { fire:'炎', water:'水・氷', wind:'風', earth:'土', light:'光・雷', dark:'闇' };

export function moveDescription(id) {
  const move = moves[id];
  if (id === 'guard') return '自分を守り、このラウンドに受けるダメージを半分以下に抑える。';
  if (id === 'strike') return '敵1体に武器で攻撃する。MP消費なし。';
  if (move.target === 'fallen') return '戦闘不能の味方1人を、最大HPの50%で復活させる。';
  if (move.target.startsWith('all')) {
    const target = move.target === 'allies' ? '味方全員' : '味方1人';
    const amount = move.power === Infinity ? '全' : move.item ? move.power+' ' : move.power+'＋使用者のLv.×2 ';
    return target+'の'+(move.field ?? 'hp').toUpperCase()+'を'+amount+'回復する。';
  }
  const target = move.target === 'enemies' ? '敵全体' : '敵1体';
  return target+'に'+(elements[move.element] ?? '無')+'属性のダメージを与える。基本威力 '+move.power+'。';
}

const character = (name, sprite, hp, mp, atk, def, speed, skills, extra = {}) =>
  ({ name, sprite, hp, mp, atk, def, speed, skills, ...extra });

export const officers = ['shuka', 'seira', 'param', 'lua', 'quina', 'sorbet', 'lumi', 'shino'];

export const units = {
  mikado: character('ミカド', 'C000161', 41, 11, 14, 7, 10, [[2, 'dawn'], [4, 'comet']]),
  homura: character('ホムラ', 'C000129', 36, 12, 15, 6, 12, [[2, 'ember'], [4, 'flare']]),
  shuka: character('シュカ', 'C000145', 32, 17, 9, 5, 13, [[1, 'mend'], [3, 'balm']]),
  sui: character('スイ', 'C000130', 34, 16, 11, 6, 9, [[2, 'tide'], [4, 'surge']]),
  fuu: character('フウ', 'C000131', 30, 13, 11, 5, 17, [[2, 'gust'], [4, 'dawn']]),
  rai: character('ライ', 'C000132', 33, 14, 12, 5, 15, [[2, 'bolt'], [4, 'shine']]),
  yuki: character('ユキ', 'C000134', 35, 14, 12, 7, 8, [[2, 'frost'], [4, 'surge']]),
  chika: character('チカ', 'C000133', 44, 10, 14, 10, 7, [[2, 'tremor'], [4, 'dust']]),
  hikari: character('ヒカリ', 'C000135', 34, 16, 10, 7, 10, [[1, 'mend'], [3, 'shine']]),
  yami: character('ヤミ', 'C000136', 35, 14, 13, 5, 14, [[2, 'shade'], [4, 'wail']]),
  seira: character('セイラ', 'C000146', 30, 19, 9, 5, 9, [[1, 'mend'], [2, 'poison'], [4, 'surge']]),
  param: character('パラム', 'C000147', 34, 18, 9, 6, 10, [[1, 'mend'], [2, 'gust'], [4, 'balm']]),
  lua: character('ルア', 'C000148', 32, 14, 13, 5, 15, [[2, 'bolt'], [4, 'shine']]),
  quina: character('クイナ', 'C000149', 36, 13, 11, 8, 8, [[1, 'dust'], [3, 'tremor']]),
  sorbet: character('ソルベ', 'C000150', 39, 11, 14, 8, 9, [[2, 'frost'], [4, 'surge']]),
  lumi: character('ルミ', 'C000151', 32, 15, 11, 5, 14, [[2, 'dawn'], [4, 'shine']]),
  shino: character('シノ', 'C000152', 34, 16, 12, 6, 11, [[2, 'shade'], [4, 'wail']]),
  ayame: character('アヤメ', 'C000160', 29, 15, 12, 5, 18, [[2, 'shade'], [4, 'wail'], [7, 'moonfang']]),
  mikoto: character('ミコト', 'C000141', 32, 18, 10, 6, 12, [[1, 'mend'], [4, 'shine'], [7, 'wardlight']]),
  medi: character('メディ', 'C000153', 37, 14, 12, 7, 10, [[1, 'mend'], [4, 'dawn'], [7, 'balm']]),
  sena: character('セナ', 'C000154', 30, 20, 10, 6, 13, [[2, 'bolt'], [4, 'shine'], [7, 'thunderstorm']]),
  keto: character('ケト', 'C000155', 33, 20, 8, 7, 10, [[1, 'mend'], [4, 'balm'], [7, 'wardlight']]),
  wise: character('ワイズ', 'C000156', 31, 19, 10, 7, 11, [[2, 'shade'], [4, 'comet'], [7, 'thunderstorm']]),
  shizu: character('シズ', 'C000157', 34, 18, 9, 8, 8, [[1, 'mend'], [4, 'shine'], [7, 'wardlight']]),
  schmeer: character('シュミール', 'C000158', 41, 11, 14, 8, 8, [[2, 'ember'], [4, 'tremor'], [7, 'quake']]),
  mizel: character('ミゼル', 'C000159', 30, 20, 10, 5, 9, [[2, 'bolt'], [4, 'comet'], [7, 'undertow']]),
  sakuya: character('サクヤ', 'C000137', 32, 16, 11, 6, 13, [[1, 'mend'], [4, 'gust'], [7, 'cyclone']]),
  konoha: character('コノハ', 'C000138', 35, 14, 13, 6, 12, [[2, 'dawn'], [4, 'tide'], [7, 'glacier']]),
  chiaki: character('チアキ', 'C000139', 34, 13, 13, 7, 14, [[2, 'ember'], [4, 'dawn'], [7, 'flare']]),
  mafuyu: character('マフユ', 'C000140', 31, 15, 13, 5, 16, [[2, 'frost'], [4, 'surge'], [7, 'glacier']]),
  charles: character('シャルル', 'C000142', 38, 15, 13, 8, 11, [[2, 'dawn'], [4, 'shine'], [7, 'comet']]),
  asche: character('アッシェ', 'C000143', 39, 12, 14, 7, 12, [[2, 'tremor'], [4, 'dust'], [7, 'quake']]),
  hele: character('ヘレ', 'C000144', 33, 16, 13, 6, 14, [[2, 'shade'], [4, 'dawn'], [7, 'moonfang']]),
  luciferia: character('ルシフェリア', 'C000193', 36, 19, 12, 7, 11, [[2, 'shine'], [4, 'comet'], [7, 'thunderstorm']]),
  leviana: character('レヴィアナ', 'C000194', 37, 18, 11, 8, 9, [[2, 'tide'], [4, 'surge'], [7, 'undertow']]),
  satania: character('サタニア', 'C000195', 39, 13, 15, 6, 11, [[2, 'ember'], [4, 'flare'], [7, 'pyre']]),
  fina: character('フィナ', 'C000196', 32, 19, 10, 7, 8, [[2, 'bolt'], [4, 'dust'], [7, 'thunderstorm']]),
  monica: character('モニカ', 'C000197', 35, 16, 11, 7, 13, [[2, 'tremor'], [4, 'shine'], [7, 'quake']]),
  bell: character('ベル', 'C000198', 40, 17, 11, 7, 9, [[1, 'mend'], [4, 'balm'], [7, 'pyre']]),
  astilia: character('アスティリア', 'C000199', 34, 18, 12, 6, 14, [[2, 'shade'], [4, 'wail'], [7, 'moonfang']]),
  yuri: character('ユーリ', 'C000226', 31, 18, 9, 6, 15, [[1, 'mend'], [4, 'gust'], [7, 'balm']]),
  aera: character('アエラ', 'C000225', 29, 14, 14, 5, 19, [[2, 'shade'], [4, 'gust'], [7, 'moonfang']]),
  scarab: character('晶殻虫', 'scarab', 17, 4, 7, 3, 6, [[2, 'dust']], { weak: 'fire', wild: true }),
  fox: character('こだま狐', 'fox', 19, 6, 8, 2, 11, [[2, 'gust']], { weak: 'earth', wild: true }),
  bloom: character('棘つぼみ', 'bloom', 16, 6, 7, 3, 7, [[1, 'poison']], { weak: 'fire', wild: true }),
  golem: character('苔の衛兵', 'golem', 36, 5, 11, 8, 4, [[2, 'dust']], { weak: 'water', wild: true }),
  moth: character('夜灰蛾', 'moth', 27, 9, 11, 4, 14, [[2, 'shade']], { weak: 'light', wild: true }),
  warden: character('星蝕の番人', 'warden', 75, 19, 15, 8, 10, [[1, 'wail'], [4, 'shade']], { weak: 'light', wild: true }),
  ...wildUnits,
};

export const playable = Object.keys(units).filter(id => !units[id].wild);

export const formationGroups = {
  swords: { name: 'ミカド・八星剣', members: ['mikado', 'homura', 'sui', 'fuu', 'rai', 'yuki', 'chika', 'hikari', 'yami'] },
  officers: { name: '副官', members: officers },
  palace: { name: 'パレスの仲間', members: ['ayame', 'mikoto', 'medi', 'sena', 'keto', 'wise', 'shizu', 'schmeer', 'mizel'] },
  academy: { name: '魔法学園・関係者', members: ['sakuya', 'konoha', 'chiaki', 'mafuyu', 'charles', 'asche', 'hele'] },
  lords: { name: '七天魔王', members: ['luciferia', 'leviana', 'satania', 'fina', 'monica', 'bell', 'astilia'] },
  adventurers: { name: '異世界の冒険者・ギルド', members: ['yuri', 'aera'] },
};
