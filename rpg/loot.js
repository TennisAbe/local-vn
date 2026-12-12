// RPGモードの戦利品（ステップ8）。敵ごとのドロップ表で、敵を増やすときは
// ここに1行足すだけでよい。換金・ギルド報告への接続はまだ入れず、
// 所持（rpg_state の inventory）とリザルト表示まで。
// ゴブリンの右耳は脚本のEランク依頼「ゴブリン五匹の討伐」の討伐証明
// なので、確率ではなく1体につき確定1個。
export const lootTable = {
  goblin: { itemId: 'goblin-right-ear', name: 'ゴブリンの右耳', count: 1 },
};

export const itemNames = Object.fromEntries(
  Object.values(lootTable).map(({ itemId, name }) => [itemId, name]));

// 倒した敵の列（敵ID）から戦利品を集計する。表にない敵は落とさない。
export function lootForEnemies(enemyIds) {
  const totals = new Map();
  for (const enemyId of enemyIds) {
    const drop = lootTable[enemyId];
    if (!drop) continue;
    const current = totals.get(drop.itemId) ?? { ...drop, count: 0 };
    current.count += drop.count;
    totals.set(drop.itemId, current);
  }
  return [...totals.values()];
}

// 戦闘の決着に応じて戦利品を付与する。勝利時のみ、倒した敵ぶんを
// progress の inventory へ累積し、獲得分を返す。敗北・逃走・進行中は
// 何も付与せず空配列を返す。
export function grantLoot(progress, battle) {
  if (battle?.status !== 'victory') return [];
  const loot = lootForEnemies(
    battle.units.filter(u => u.side === 'enemy' && !u.alive).map(u => u.refId));
  if (loot.length) progress.addLoot(loot);
  return loot;
}

// 所持品 { itemId: count } を表示用の列にする。未知の itemId は
// そのまま名前として出し、0以下は落とす（古いセーブでも壊れない）。
export function publicInventory(inventory) {
  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) return [];
  return Object.entries(inventory)
    .filter(([, count]) => typeof count === 'number' && count > 0)
    .map(([itemId, count]) => ({ itemId, name: itemNames[itemId] ?? itemId, count }));
}
