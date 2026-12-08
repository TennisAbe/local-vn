// RPGモードのエリア定義（数値・難易度はすべて仮置き。設定資料の公式値ではない）。
// 敵は当面ゴブリンのみとし、難易度はシンボル数・1シンボルの敵数と敵レベルで付ける。
// 洞窟のキリュウ／アークデーモンは設計メモどおり後続ステップのボスとして温存する。
//
// ステップ6で歩数抽選エンカウント（旧 ENCOUNTER_CHANCE）は廃止し、
// シンボルエンカウントに全面移行した。length はエリア全長（位置の単位）、
// symbolCount は進路上に配置する敵シンボルの数、minCount〜maxCount は
// 1シンボル（＝1戦闘）の敵数。配置位置は explore.js が注入RNGで決める。
export const areas = {
  schoolyard: {
    id: 'schoolyard', name: '学園裏手', stars: 1, length: 12, symbolCount: 2,
    enemyId: 'goblin', minCount: 1, maxCount: 2, enemyLevel: 1,
    description: '学園の裏手。弱いゴブリンがうろついている。',
  },
  forest: {
    id: 'forest', name: '王都近郊の森', stars: 2, length: 20, symbolCount: 4,
    enemyId: 'goblin', minCount: 3, maxCount: 5, enemyLevel: 2,
    description: '脚本のEランク依頼「ゴブリン五匹の討伐」の舞台。群れで出てくる。',
  },
  cave: {
    id: 'cave', name: '洞窟', stars: 3, length: 28, symbolCount: 5,
    enemyId: 'goblin', minCount: 4, maxCount: 6, enemyLevel: 3,
    description: '奥深い洞窟。手強いゴブリンが巣くっている。',
  },
};

export function areaDefinition(id) {
  return areas[id];
}

export function publicAreas(enemyName) {
  return Object.values(areas).map(area => ({
    id: area.id, name: area.name, stars: area.stars, length: area.length,
    symbolCount: area.symbolCount,
    description: area.description, enemyLevel: area.enemyLevel,
    minCount: area.minCount, maxCount: area.maxCount,
    enemyName: enemyName(area.enemyId) ?? area.enemyId,
  }));
}
