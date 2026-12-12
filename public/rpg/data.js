import { wildUnits } from './bestiary.js';
import { masterLearnSets, masterMoves, masterProfiles, statusInfo } from './battle-master.js';

const technique = (name, cost, power, options = {}) => ({ name, cost, power, target: 'enemy', type: options.element ? 'magic' : 'physical', hits: 1, ...options });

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
  strike: technique('通常攻撃', 0, 25),
  guard: technique('防御', 0, 0, { target: 'self', type: 'support', priority: true }),
  ember: technique('火の刃', 4, 14, { element: 'fire' }),
  flare: technique('紅焔一閃', 8, 18, { element: 'fire', target: 'enemies' }),
  dawn: technique('夜明けの斬り返し', 4, 15),
  comet: technique('星落とし', 8, 23),
  mend: technique('手当て', 3, 23, { target: 'ally' }),
  balm: technique('扇のいぶき', 7, 17, { target: 'allies' }),
  tide: technique('水の矢', 3, 13, { element: 'water' }),
  surge: technique('青潮', 7, 14, { element: 'water', target: 'enemies' }),
  gust: technique('風切り', 3, 11, { element: 'wind', target: 'enemies' }),
  bolt: technique('雷針', 4, 17, { element: 'thunder' }),
  tremor: technique('砕石の拳', 4, 17, { element: 'earth' }),
  frost: technique('氷のとげ', 4, 15, { element: 'ice' }),
  shine: technique('光の輪', 5, 14, { element: 'light', target: 'enemies' }),
  shade: technique('影の羽', 4, 16, { element: 'dark' }),
  dust: technique('砂煙', 2, 8, { element: 'earth', target: 'enemies' }),
  poison: technique('棘飛ばし', 2, 11, { element: 'earth' }),
  wail: technique('残響', 4, 12, { element: 'dark', target: 'enemies' }),
  ...masterMoves,
  ...Object.fromEntries(Object.entries(shop).map(([id, item]) => [id, technique(item.name, 0, item.power, { ...item, item: id })])),
};

export const elements = { fire:'炎', water:'水', ice:'氷', thunder:'雷', wind:'風', earth:'土', light:'光', dark:'闇', space:'空間' };

export function moveDescription(id, move = moves[id]) {
  if (move.level) {
    const parts=[move.description];
    if (move.hits) parts.push('威力 '+move.power+' × '+move.hits+'発'+(move.element?'（'+elements[move.element]+'）':''));
    if (move.ratio) parts.push('回復倍率 '+Math.round(move.ratio*100)+'%');
    if (move.priority) parts.push('先制');
    for (const [op,status,scope,chance,turns,limit] of move.effects) {
      const name=statusInfo[status]?.name ?? status;
      const receiver={self:'自身',enemies:'敵全体',allies:'味方全体',others:'自身以外',target:'対象'}[scope];
      parts.push(`${receiver}に${name}${{apply:'付与',remove:'解除',consume:'消費'}[op]}${op==='apply'?' '+Math.round(chance*100)+'%・'+turns+'ターン':limit?' 最大'+limit+'件':''}`);
    }
    if (move.condition) parts.push(move.condition);
    return parts.filter(Boolean).map(part=>part.replace(/。$/u,'')).join('。 ')+'。';
  }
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

const player = (name, sprite, legacyHp, legacyMp) => ({ name, sprite, legacyHp, legacyMp, skills: masterLearnSets.get(sprite) });

export const levelLimit = 100;

export function stats(id, level) {
  const unit = units[id];
  const profile = masterProfiles[unit.sprite];
  const growth = level-1;
  if (profile) {
    const [hp,mp,atk,def,magic,resist,speed]=profile.start.map((base,i)=>
      Math.round(base+(profile.end[i]-base)*growth/99));
    return {hp,mp,atk,def,magic,resist,speed};
  }
  return {
    hp: unit.hp*9+growth*(35+unit.hp), mp: unit.mp*6+growth*18,
    atk: unit.atk*4+growth*5, def: unit.def*6+growth*5,
    magic: unit.atk*4+growth*5, resist: unit.def*6+growth*5, speed: unit.speed*4+growth*5,
  };
}

export const officers = ['shuka', 'seira', 'param', 'lua', 'quina', 'sorbet', 'lumi', 'shino'];

export const units = {
  mikado: player('ミカド', 'C000161', 41, 11),
  homura: player('ホムラ', 'C000129', 36, 12),
  shuka: player('シュカ', 'C000145', 32, 17),
  sui: player('スイ', 'C000130', 34, 16),
  fuu: player('フウ', 'C000131', 30, 13),
  rai: player('ライ', 'C000132', 33, 14),
  yuki: player('ユキ', 'C000134', 35, 14),
  chika: player('チカ', 'C000133', 44, 10),
  hikari: player('ヒカリ', 'C000135', 34, 16),
  yami: player('ヤミ', 'C000136', 35, 14),
  seira: player('セイラ', 'C000146', 30, 19),
  param: player('パラム', 'C000147', 34, 18),
  lua: player('ルア', 'C000148', 32, 14),
  quina: player('クイナ', 'C000149', 36, 13),
  sorbet: player('ソルベ', 'C000150', 39, 11),
  lumi: player('ルミ', 'C000151', 32, 15),
  shino: player('シノ', 'C000152', 34, 16),
  ayame: player('アヤメ', 'C000160', 29, 15),
  mikoto: player('ミコト', 'C000141', 32, 18),
  medi: player('メディ', 'C000153', 37, 14),
  sena: player('セナ', 'C000154', 30, 20),
  keto: player('ケト', 'C000155', 33, 20),
  wise: player('ワイズ', 'C000156', 31, 19),
  shizu: player('シズ', 'C000157', 34, 18),
  schmeer: player('シュミール', 'C000158', 41, 11),
  mizel: player('ミゼル', 'C000159', 30, 20),
  sakuya: player('サクヤ', 'C000137', 32, 16),
  konoha: player('コノハ', 'C000138', 35, 14),
  chiaki: player('チアキ', 'C000139', 34, 13),
  mafuyu: player('マフユ', 'C000140', 31, 15),
  charles: player('シャルル', 'C000142', 38, 15),
  asche: player('アッシェ', 'C000143', 39, 12),
  hele: player('ヘレ', 'C000144', 33, 16),
  luciferia: player('ルシフェリア', 'C000193', 36, 19),
  leviana: player('レヴィアナ', 'C000194', 37, 18),
  satania: player('サタニア', 'C000195', 39, 13),
  fina: player('フィナ', 'C000196', 32, 19),
  monica: player('モニカ', 'C000197', 35, 16),
  bell: player('ベル', 'C000198', 40, 17),
  astilia: player('アスティリア', 'C000199', 34, 18),
  yuri: player('ユーリ', 'C000226', 31, 18),
  aera: player('アエラ', 'C000225', 29, 14),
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
