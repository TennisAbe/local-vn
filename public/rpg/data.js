const technique = (name, cost, power, options = {}) => ({ name, cost, power, target: 'enemy', ...options });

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
  herb: technique('星摘み草', 0, 26, { target: 'ally', item: 'herb' }),
  ether: technique('月のしずく', 0, 10, { target: 'ally', item: 'ether' }),
};

const character = (name, sprite, hp, mp, atk, def, speed, skills, extra = {}) =>
  ({ name, sprite, hp, mp, atk, def, speed, skills, ...extra });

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
  scarab: character('晶殻虫', 'scarab', 17, 4, 7, 3, 6, [[2, 'dust']], { weak: 'fire', wild: true }),
  fox: character('こだま狐', 'fox', 19, 6, 8, 2, 11, [[2, 'gust']], { weak: 'earth', wild: true }),
  bloom: character('棘つぼみ', 'bloom', 16, 6, 7, 3, 7, [[1, 'poison']], { weak: 'fire', wild: true }),
  golem: character('苔の衛兵', 'golem', 36, 5, 11, 8, 4, [[2, 'dust']], { weak: 'water', wild: true }),
  moth: character('夜灰蛾', 'moth', 27, 9, 11, 4, 14, [[2, 'shade']], { weak: 'light', wild: true }),
  warden: character('星蝕の番人', 'warden', 61, 13, 13, 7, 7, [[1, 'wail']], { weak: 'light', wild: true }),
};

export const shop = { herb: { name: '星摘み草', price: 9 }, ether: { name: '月のしずく', price: 14 } };

export const stages = {
  wood: {
    name: '星影の森', camp: [4, 8], chest: { at: [8, 5], item: 'herb', coins: 12 },
    portal: { at: [25, 8], to: 'ruin', needs: 'moss' },
    encounters: [
      { id: 'tracks', at: [9, 8], name: '晶の群れ', icon: 'scarab', foes: ['scarab', 'fox', 'bloom', 'scarab'], xp: 35, coins: 22, recruit: 'fox' },
      { id: 'grove', at: [19, 5], name: '茂みの影', icon: 'bloom', foes: ['bloom', 'fox', 'bloom'], xp: 33, coins: 18, recruit: 'bloom' },
      { id: 'moss', at: [23, 8], name: '森の門番', icon: 'golem', foes: ['golem', 'golem', 'bloom'], level: 2, xp: 62, coins: 35, recruit: 'golem', boss: true },
    ],
  },
  ruin: {
    name: '灰燼の回廊', camp: [4, 8], chest: { at: [17, 12], item: 'ether', coins: 20 },
    portal: { at: [2, 8], to: 'wood' },
    encounters: [
      { id: 'wings', at: [9, 8], name: '灰翼の群れ', icon: 'moth', foes: ['moth', 'bloom', 'moth', 'golem'], level: 2, xp: 54, coins: 32, recruit: 'moth' },
      { id: 'debris', at: [18, 5], name: '残骸の護り手', icon: 'golem', foes: ['golem', 'moth', 'golem'], level: 2, xp: 55, coins: 30 },
      { id: 'eclipse', at: [23, 8], name: '星蝕の番人', icon: 'warden', foes: ['warden', 'moth', 'golem', 'moth'], level: 3, xp: 100, coins: 80, boss: true },
    ],
  },
};
