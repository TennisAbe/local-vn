import assert from 'node:assert/strict';
import test from 'node:test';
import { stages } from './public/rpg/data.js';
import { editParty, finishBattle, learned, living, newGame, restore, startBattle, stats, takeAction, turnQueue } from './public/rpg/rules.js';
import { shortestPath, walkable } from './public/rpg/world.js';

const fixed = () => .5;

test('シンボルの戦闘は味方と敵を最大4人に制限する', () => {
  const game = newGame();
  const encounter = stages.wood.encounters[0];
  const battle = startBattle(game, encounter);
  assert.equal(battle.allies.length, 4);
  assert.equal(battle.enemies.length, 4);
  assert.equal(editParty(game, 'fuu'), false);
  assert.equal(editParty(game, 'sui'), true);
  assert.equal(editParty(game, 'fuu'), true);
  assert.throws(() => startBattle(game, { foes: [...encounter.foes, 'fox'] }), RangeError);
});

test('勝利時に経験値を一度だけ加算し、レベルに応じた技を習得する', () => {
  const game = newGame();
  const battle = startBattle(game, stages.wood.encounters[0]);
  assert.deepEqual(learned('homura', 1), []);
  for (const enemy of battle.enemies) enemy.hp = 0;
  const victory = finishBattle(game, battle);
  assert.deepEqual(victory.growth.find(member => member.id === 'homura'), { id: 'homura', level: 2, skills: ['ember'] });
  assert.equal(victory.offer, 'fox');
  assert.equal(game.members.homura.hp, stats('homura', 2).hp);
  assert.equal(game.wins, 1);
  assert.equal(finishBattle(game, battle), null);
  assert.equal(game.wins, 1);
  assert.deepEqual(restore(JSON.stringify(game)), game);
});

test('素早い敵より先に防御でき、技はMPを消費し、倒れた対象を選び直す', () => {
  const game = newGame();
  game.members.homura.level = 2;
  const battle = startBattle(game, stages.wood.encounters[0]);
  const [mikado, homura] = battle.allies;
  const commands = { mikado: { id: 'guard' }, homura: { id: 'ember', target: 'foe-0' } };
  const queue = turnQueue(battle, commands, fixed);
  assert.equal(queue[0].person, mikado);
  takeAction(battle, queue[0], fixed);
  assert.equal(mikado.guarding, true);
  const before = homura.mp;
  battle.enemies[0].hp = 0;
  const event = takeAction(battle, queue.find(turn => turn.person === homura), fixed);
  assert.equal(event.hits[0].victim.key, 'foe-1');
  assert.equal(homura.mp, before - 4);
  assert.equal(living(battle.enemies).some(foe => foe.key === 'foe-0'), false);
});

test('各ステージで野営地から全シンボル、宝箱、出口へ到達できる', () => {
  for (const [id, stage] of Object.entries(stages)) {
    for (const [x,y] of [...stage.encounters.map(encounter => encounter.at), stage.portal.at, stage.chest.at]) {
      assert.equal(walkable(id,x,y), true);
      const path = shortestPath(id,...stage.camp,x,y);
      assert.deepEqual(path.at(-1), [x,y]);
      assert(path.every(([col,row]) => walkable(id,col,row)));
    }
  }
  assert.equal(walkable('wood',14,6),false);
});

test('不正なセーブデータから新しい冒険を始められる', () => {
  const game = newGame();
  game.party.push('fuu');
  assert.equal(restore(JSON.stringify(game)).party.length, 4);
  assert.equal(restore('{').stage, 'wood');
});
