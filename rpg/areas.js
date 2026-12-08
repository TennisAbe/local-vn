// RPGモードのエリア定義（数値・難易度はすべて仮置き。設定資料の公式値ではない）。
// 敵は当面ゴブリンのみとし、難易度は出現数と敵レベルで付ける。
// 洞窟のキリュウ／アークデーモンは設計メモどおり後続ステップのボスとして温存する。
export const areas = {
  schoolyard: {
    id: 'schoolyard', name: '学園裏手', stars: 1, steps: 3,
    enemyId: 'goblin', minCount: 1, maxCount: 2, enemyLevel: 1,
    description: '学園の裏手。弱いゴブリンがうろついている。',
  },
  forest: {
    id: 'forest', name: '王都近郊の森', stars: 2, steps: 5,
    enemyId: 'goblin', minCount: 3, maxCount: 5, enemyLevel: 2,
    description: '脚本のEランク依頼「ゴブリン五匹の討伐」の舞台。群れで出てくる。',
  },
  cave: {
    id: 'cave', name: '洞窟', stars: 3, steps: 7,
    enemyId: 'goblin', minCount: 4, maxCount: 6, enemyLevel: 3,
    description: '奥深い洞窟。手強いゴブリンが巣くっている。',
  },
};

// 1歩ごとのエンカウント率（仮置き）。最終歩では必ずエンカウントする。
export const ENCOUNTER_CHANCE = 0.3;

export function areaDefinition(id) {
  return areas[id];
}

export function publicAreas(enemyName) {
  return Object.values(areas).map(area => ({
    id: area.id, name: area.name, stars: area.stars, steps: area.steps,
    description: area.description, enemyLevel: area.enemyLevel,
    minCount: area.minCount, maxCount: area.maxCount,
    enemyName: enemyName(area.enemyId) ?? area.enemyId,
  }));
}
