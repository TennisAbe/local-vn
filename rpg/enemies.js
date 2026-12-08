// RPGモードの敵定義。敵を増やすときはここに1エントリ足すだけでよい。
// 数値はいずれも設計メモ（docs/rpg/RPG-BATTLE-DESIGN.md）の仮置きで、
// 設定資料の公式数値ではない。
export const enemies = {
  goblin: {
    id: 'goblin',
    name: 'ゴブリン',
    maxHp: 30,
    atk: 8,
    def: 8,
    spd: 5,
    xp: 10,
    sprite: '/rpg/goblin-sprite.png',
    // 脚本のEランク依頼「ゴブリン五匹の討伐」に合わせ、森では3〜5体で出現する。
    minCount: 3,
    maxCount: 5,
    area: '王都近郊の森',
  },
};

export function enemyDefinition(id) {
  return enemies[id];
}

// エリア難易度用の敵レベル補正（仮置き）：レベルが1上がるごとに HP+6・攻撃+2・防御+1・経験値+5。
export function enemyAtLevel(definition, level = 1) {
  const steps = Math.max(0, level - 1);
  return {
    ...definition, level,
    maxHp: definition.maxHp + steps * 6,
    atk: definition.atk + steps * 2,
    def: (definition.def ?? 0) + steps * 1,
    xp: definition.xp + steps * 5,
  };
}

export function publicEnemies() {
  return Object.values(enemies).map(({ id, name, sprite, minCount, maxCount, area }) =>
    ({ id, name, sprite, minCount, maxCount, area }));
}
