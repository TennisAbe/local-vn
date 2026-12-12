import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { grantLoot, lootForEnemies, publicInventory } from '../rpg/loot.js';
import { createRpgProgress } from '../rpg/progress.js';

const battle = (status, enemyCount = 3) => ({
  status,
  units: [
    { side: 'party', refId: 'hero', alive: status !== 'defeat' },
    ...Array.from({ length: enemyCount }, () =>
      ({ side: 'enemy', refId: 'goblin', alive: status !== 'victory' })),
  ],
});

test('ゴブリン3体に勝利すると右耳が3個、所持品に累積される', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const progress = createRpgProgress(db);
  assert.deepEqual(progress.inventory(), {}, '既存セーブ（inventory 無し）でも空で壊れない');

  const loot = grantLoot(progress, battle('victory'));
  assert.deepEqual(loot, [{ itemId: 'goblin-right-ear', name: 'ゴブリンの右耳', count: 3 }]);
  assert.deepEqual(progress.inventory(), { 'goblin-right-ear': 3 });

  grantLoot(progress, battle('victory', 5));
  assert.deepEqual(progress.inventory(), { 'goblin-right-ear': 8 }, '次の勝利で累積される');
  assert.deepEqual(publicInventory(progress.inventory()),
    [{ itemId: 'goblin-right-ear', name: 'ゴブリンの右耳', count: 8 }]);
});

test('敗北・逃走・進行中では戦利品は付与されない', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const progress = createRpgProgress(db);
  for (const status of ['defeat', 'fled', 'ongoing']) {
    assert.deepEqual(grantLoot(progress, battle(status)), []);
  }
  assert.deepEqual(progress.inventory(), {});
});

test('ドロップ表にない敵は落とさず、壊れた所持品データでも表示が壊れない', () => {
  assert.deepEqual(lootForEnemies(['unknown-enemy']), []);
  assert.deepEqual(publicInventory(null), []);
  assert.deepEqual(publicInventory({ 'goblin-right-ear': 0, broken: 'x' }), []);
});
