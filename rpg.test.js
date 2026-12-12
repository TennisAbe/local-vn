import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formationGroups, moveDescription, moves, officers, playable, shop, units } from './public/rpg/data.js';
import { monsterFamilies, wildUnits } from './public/rpg/bestiary.js';
import { audioSettings } from './public/rpg/audio.js';
import { floorAt, stageAvailable, stageCleared, stageOrder, stages } from './public/rpg/dungeons.js';
import { advancePopulation, createPopulation, describeEncounter, enemyAt, poolFor, removeSymbol, respawnDelay } from './public/rpg/encounters.js';
import { actionTargets, buyItem, editParty, enterDungeon, fieldLeader, finishBattle, learned, living, moveToFront,
  newGame, recruit, restore, startBattle, stats, takeAction, turnQueue, useFieldItem } from './public/rpg/rules.js';
import { shortestPath, walkable } from './public/rpg/world.js';

const fixed = () => .5;
const training = { id: 'training', foes: ['scarab','fox','bloom','scarab'], xp:35, coins:22, recruit:'fox', repeatable:true };

test('RPGの消音と音量を復元し、不正な設定は安全な範囲に収める', () => {
  assert.deepEqual(audioSettings('{"music":0,"effects":71,"muted":true}'), { music:0, effects:71, muted:true });
  assert.deepEqual(audioSettings('{"music":-9,"effects":190,"muted":"false"}'), { music:0, effects:100, muted:false });
  assert.deepEqual(audioSettings('{'), { music:52, effects:64, muted:false });
});

test('道具屋の22種類を説明でき、旧セーブの道具を引き継いで残金の範囲で購入できる', () => {
  assert.equal(Object.keys(shop).length,22);
  assert(Object.keys(moves).every(id=>moveDescription(id).length>0));
  const old = newGame();
  old.items = { herb: 7, ether: 3 };
  const state = restore(JSON.stringify(old));
  assert.equal(state.items.herb,7);
  assert.equal(state.items.ether,3);
  assert.equal(state.items.emberJar,0);
  assert.equal(buyItem(state,'salve'),false);
  assert.equal(buyItem(state,'herb'),true);
  assert.equal(state.items.herb,8);
  assert.equal(state.coins,6);
  assert.equal(enterDungeon(state,'wood'),true);
  assert.equal(buyItem(state,'herb'),false);
});

test('回復・復活・属性攻撃の道具が対象に効果を与え、使った時だけ個数が減る', () => {
  const state = newGame();
  Object.assign(state.items,{ incense:1, feather:1, emberJar:1, bell:1 });
  state.members.mikado.hp = 1;
  state.members.homura.hp = 0;
  assert.equal(useFieldItem(state,'incense'),true);
  assert.equal(state.members.mikado.hp,43);
  assert.equal(state.members.homura.hp,0);
  assert.equal(state.items.incense,0);
  assert.equal(useFieldItem(state,'emberJar','mikado'),false);
  const battle = startBattle(state,{ ...training, level:18 });
  const [mikado,homura]=battle.allies;
  assert.deepEqual(actionTargets(battle,mikado,'feather'),[homura]);
  assert.equal(takeAction(battle,{person:mikado,command:{id:'feather',target:homura.key}},fixed).hits[0].revived,true);
  assert.equal(homura.hp,220);
  assert.equal(battle.items.feather,0);
  const enemy = battle.enemies[0];
  const attack = takeAction(battle,{person:mikado,command:{id:'emberJar',target:enemy.key}},fixed);
  assert.equal(attack.hits[0].victim,enemy);
  assert.equal(attack.hits[0].amount,120);
  assert.equal(battle.items.emberJar,0);
  assert.equal(takeAction(battle,{person:mikado,command:{id:'bell'}},fixed).hits.length,0);
  assert.equal(battle.items.bell,1);
  homura.mp = 0;
  const restoreMp=takeAction(battle,{person:mikado,command:{id:'bell'}},fixed);
  assert.deepEqual(restoreMp.hits.map(hit=>[hit.victim.key,hit.field,hit.amount]),[['homura','mp',20]]);
  assert.equal(battle.items.bell,0);
});

test('シンボルの戦闘は味方と敵を最大4人に制限する', () => {
  const game = newGame();
  const encounter = training;
  const battle = startBattle(game, encounter);
  assert.equal(battle.allies.length, 4);
  assert.equal(battle.enemies.length, 4);
  assert.equal(editParty(game, 'fuu'), false);
  assert.equal(editParty(game, 'sui'), true);
  assert.equal(editParty(game, 'fuu'), true);
  assert.throws(() => startBattle(game, { foes: [...encounter.foes, 'fox'] }), RangeError);
});

test('ミカドが不在の時は先頭の仲間がマップを歩き、編成順を引き継ぐ', () => {
  const state=newGame();
  assert.equal(fieldLeader(state),'mikado');
  assert.equal(moveToFront(state,'shuka'),false);
  assert(editParty(state,'mikado'));
  assert.equal(fieldLeader(state),'homura');
  assert(moveToFront(state,'shuka'));
  assert.deepEqual(state.party,['shuka','homura','sui']);
  assert.equal(fieldLeader(restore(JSON.stringify(state))),'shuka');
  assert(recruit(state,'fox'));
  assert(editParty(state,'fox'));
  assert(moveToFront(state,'fox'));
  assert.equal(fieldLeader(state),'fox');
  assert(editParty(state,'sui'));
  assert(editParty(state,'mikado'));
  assert.equal(fieldLeader(state),'mikado');
});

test('副官8人を編成でき、既存の冒険には未加入の副官だけが加わる', () => {
  const oldGame = newGame();
  for (const id of officers.slice(1)) delete oldGame.members[id];
  oldGame.members.shuka.xp = 17;
  oldGame.x = 5;
  oldGame.coins = 64;
  const restored = restore(JSON.stringify(oldGame));
  assert.deepEqual(restored.party, oldGame.party);
  assert.deepEqual(restored.members.shuka, oldGame.members.shuka);
  assert.equal(restored.x, 5);
  assert.equal(restored.coins, 64);
  assert.deepEqual(officers.map(id => units[id].name), ['シュカ','セイラ','パラム','ルア','クイナ','ソルベ','ルミ','シノ']);
  for (const game of [newGame(), restored]) {
    assert.equal(editParty(game, 'mikado'), true);
    for (const id of officers.slice(1)) {
      assert.equal(editParty(game, id), true);
      const officer = startBattle(game, training).allies.at(-1);
      assert.equal(officer.type, id);
      const skills = learned(id, 5);
      assert(skills.length > 0 && skills.every(skill => Object.hasOwn(moves, skill)));
      assert.equal(editParty(game, id), true);
    }
  }
});

test('登録キャラ42人を編成でき、旧セーブに未加入の控えだけを補う', () => {
  const registered = JSON.parse(readFileSync(new URL('./data/portraits/characters.json',import.meta.url),'utf8'));
  const byRef = entries => entries.map(({ref,name})=>[ref,name]).sort();
  assert.equal(playable.length,42);
  assert.deepEqual(byRef(playable.map(id=>({ref:units[id].sprite,name:units[id].name}))),byRef(registered));
  assert.deepEqual(Object.values(formationGroups).flatMap(group=>group.members).sort(),[...playable].sort());
  const game=newGame();
  assert.deepEqual(Object.keys(game.members),playable);
  for (const id of playable) {
    assert(learned(id,7).every(skill=>Object.hasOwn(moves,skill)));
    const state=restore(JSON.stringify(game));
    if (!state.party.includes(id)) {
      assert(editParty(state,'mikado'));
      assert(editParty(state,id));
    }
    assert(startBattle(state,training).allies.some(member=>member.type===id));
  }
  game.coins=64;
  const { hp,mp }=stats('yuki',6);
  game.members.yuki={ hp,mp,level:6,xp:17 };
  delete game.members.leviana;
  delete game.members.aera;
  const restored=restore(JSON.stringify(game));
  assert.equal(restored.coins,64);
  assert.equal(restored.members.yuki.level,6);
  assert.equal(restored.members.yuki.xp,17);
  assert.equal(restored.members.leviana.level,1);
  assert.equal(restored.members.aera.level,1);
  assert.deepEqual(restored.party,game.party);
});

test('勝利時に経験値を一度だけ加算し、レベルに応じた技を習得する', () => {
  const game = newGame();
  game.members.homura.level=4;
  game.members.homura.xp=70;
  Object.assign(game.members.homura,{hp:stats('homura',4).hp,mp:stats('homura',4).mp});
  const battle = startBattle(game, training);
  assert.deepEqual(learned('homura', 1), ['C000129-01']);
  for (const enemy of battle.enemies) enemy.hp = 0;
  const victory = finishBattle(game, battle);
  assert.deepEqual(victory.growth.find(member => member.id === 'homura'), { id: 'homura', level: 5, skills: ['C000129-03'] });
  assert.equal(victory.offer, 'fox');
  assert.equal(game.members.homura.hp, stats('homura', 5).hp);
  assert.equal(game.wins, 1);
  assert.deepEqual(game.cleared, []);
  assert.equal(finishBattle(game, battle), null);
  assert.equal(game.wins, 1);
  assert.deepEqual(restore(JSON.stringify(game)), game);
});

test('素早い敵より先に防御でき、技はMPを消費し、倒れた対象を選び直す', () => {
  const game = newGame();
  game.members.homura.level = 2;
  const battle = startBattle(game, training);
  const [mikado, homura] = battle.allies;
  const commands = { mikado: { id: 'guard' }, homura: { id: 'C000129-01', target: 'foe-0' } };
  const queue = turnQueue(battle, commands, fixed);
  assert.equal(queue[0].person, mikado);
  takeAction(battle, queue[0], fixed);
  assert.equal(mikado.guarding, true);
  const before = homura.mp;
  battle.enemies[0].hp = 0;
  const event = takeAction(battle, queue.find(turn => turn.person === homura), fixed);
  assert.equal(event.hits[0].victim.key, 'foe-1');
  assert.equal(homura.mp, before - 38);
  assert.equal(living(battle.enemies).some(foe => foe.key === 'foe-0'), false);
});

test('20ステージ60階層の宝箱、階段、ボスに到達でき、階段の着地先も歩ける', () => {
  let count=0;
  for (const [stage,place] of Object.entries(stages)) {
    place.floors.forEach((layout,index) => {
      const state={ stage,floor:index+1 };
      count++;
      for (const [x,y] of [layout.chest.at,...layout.exits.map(exit=>exit.at),...(layout.boss?[layout.boss.at]:[])]) {
        assert.equal(walkable(state,x,y),true);
        assert.deepEqual(shortestPath(state,...layout.camp,x,y).at(-1),[x,y]);
      }
      for (const exit of layout.exits) {
        assert.equal(exit.stage,undefined);
        const target={stage,floor:exit.floor};
        assert.equal(walkable(target,...exit.arrival),true);
        const camp=floorAt(target).camp;
        if (camp[0]!==exit.arrival[0] || camp[1]!==exit.arrival[1]) {
          assert.deepEqual(shortestPath(target,...exit.arrival,...camp).at(-1),camp);
        }
      }
    });
  }
  assert.equal(stageOrder.length,20);
  assert.equal(count,60);
  assert.equal(stages.ruin.floors.at(-1).boss.id,'eclipse');
});

test('オルタパレスから踏破済みの行き先を選べ、各ボスが次の遠征先を解放する', () => {
  const state=newGame();
  assert.equal(state.inPalace,true);
  for (const [i,id] of stageOrder.entries()) {
    const next=stageOrder[i+1];
    if (next) assert.equal(enterDungeon(state,next),false);
    assert.equal(enterDungeon(state,id),true);
    assert.equal(state.stage,id);
    assert.equal(state.floor,1);
    const boss=stages[id].floors.at(-1).boss;
    const battle=startBattle(state,boss);
    for (const enemy of battle.enemies) enemy.hp=0;
    assert.equal(finishBattle(state,battle).outcome,'win');
    assert(stageCleared(state,id));
    state.inPalace=true;
    if (next) assert(stageAvailable(state,next));
  }
  assert.deepEqual(restore(JSON.stringify(state)),state);
  assert.equal(enterDungeon(state,'wood'),true);
});

test('図鑑の15系統150種が出現候補に入り、接触ごとに編成が変わる', () => {
  const members=Object.keys(wildUnits);
  assert.equal(members.length,150);
  assert.equal(new Set(members.map(key=>units[key].name)).size,150);
  assert.equal(monsterFamilies.length,15);
  assert(monsterFamilies.every(family => family.designs.length===10));
  assert.deepEqual(monsterFamilies.slice(-5).map(family => family.key),['relic','sigil','vanguard','glaze','hollow']);
  assert(members.every(id => units[id].skills.every(([, skill]) => Object.hasOwn(moves,skill))));
  const coverage=new Set(Object.values(stages).flatMap(entry=>entry.floors.flatMap(poolFor)));
  assert(members.every(id=>coverage.has(id)));
  const state=newGame();
  const pool=poolFor(floorAt(state));
  const symbol={id:'wild-1',icon:pool[0]};
  const small=describeEncounter(symbol,state,()=>0);
  const large=describeEncounter(symbol,state,()=>.98);
  assert.equal(small.foes.length,1);
  assert.equal(large.foes.length,3);
  assert.equal(large.foes[0],symbol.icon);
  assert(large.foes.every(id=>pool.includes(id)));
  assert(!pool.includes('drake01'));
  assert(stages.foundry.floors.every(floor=>poolFor(floor).every(id=>id.startsWith('relic'))));
  for (const stage of Object.values(stages)) for (const floor of stage.floors) {
    assert(poolFor(floor).length>0);
    assert(poolFor(floor).every(id=>units[id]?.wild));
    assert(floor.boss?.foes.every(id=>units[id]?.wild) ?? true);
  }
});

test('徘徊する敵が接触して、倒して9秒経つと別の個体が補充される', () => {
  const state=newGame();
  const population=createPopulation(state,fixed);
  const first=population.symbols[0];
  const initial=population.symbols.length;
  const [x,y]=[first.x,first.y];
  state.x=x+1;
  state.y=y;
  assert.equal(enemyAt(population,x,y,0),first);
  const collision=advancePopulation(population,state,0,()=>.48);
  assert.equal(collision,first);
  assert.equal(first.x,state.x);
  removeSymbol(population,first,100);
  assert.equal(population.symbols.length,initial-1);
  advancePopulation(population,state,100+respawnDelay-1,()=>.11);
  assert.equal(population.symbols.length,initial-1);
  advancePopulation(population,state,100+respawnDelay,()=>.11);
  assert.equal(population.symbols.length,initial);
  assert(!population.symbols.some(enemy=>enemy.id===first.id));
  assert(population.symbols.every(enemy=>walkable(state,enemy.x,enemy.y)));
});

test('旧セーブの進行を引き継ぎ、旧版のボス撃破と宝箱を保持する', () => {
  const game=newGame();
  game.version=1;
  game.stage='ruin';
  delete game.floor;
  game.cleared=['tracks','moss'];
  game.opened=['wood'];
  game.members.homura.level=4;
  const restored=restore(JSON.stringify(game));
  assert.equal(restored.version,4);
  assert.equal(restored.inPalace,true);
  assert.equal(restored.stage,'ruin');
  assert.equal(restored.floor,1);
  assert.equal(restored.members.homura.level,4);
  assert.deepEqual(restored.cleared,['tracks','moss']);
  assert.deepEqual(restored.opened,['wood:1']);
  assert.equal(enterDungeon(restored,'ruin'),true);
  assert.equal(restored.floor,1);
});

test('不正なセーブデータから新しい冒険を始められる', () => {
  const game = newGame();
  game.party.push('fuu');
  assert.equal(restore(JSON.stringify(game)).party.length, 4);
  assert.equal(restore('{').stage, 'wood');
});
