import assert from 'node:assert/strict';
import test from 'node:test';
import { masterMoves,masterProfiles,statusInfo } from './public/rpg/battle-master.js';
import { moves,playable,stats,units } from './public/rpg/data.js';
import { actionTargets,baseDamage,commandIssue,commandOptions,learned,moveCost,resolveMove,startBattle,takeAction,turnQueue } from './public/rpg/combat.js';
import { S,addStatus,clearStatus,effectiveStat,hasStatus,removeStatuses,statusChance } from './public/rpg/combat-status.js';
import { homuraFrameRate,homuraScenes } from './public/rpg/homura-animation.js';
import { newGame,restore } from './public/rpg/rules.js';

const fixed=()=>.5;
function scenario(ids,level=100,foes=['warden','golem'],foeLevel=99,flags={}) {
  const game=newGame();
  game.party=ids;
  for (const id of ids) {
    const {hp,mp}=stats(id,level);
    game.members[id]={hp,mp,level,xp:0};
  }
  return startBattle(game,{foes,level:foeLevel,...flags});
}
const use=(battle,person,id,target,option,rng=fixed)=>takeAction(battle,{person,command:{id,target,option}},rng);

test('ホムラの全15技で資料の尺・命中・補助効果の時刻を使用する',()=>{
  const skills=learned('homura',100).sort();
  assert.deepEqual(Object.keys(homuraScenes),skills);
  assert.equal(homuraFrameRate,24);
  const timing=[
    [4000,1000,3350,[2000],0], [8000,1350,7350,[4170],0], [4000,1000,3350,[2000],0],
    [8000,1350,7350,[4170],0], [6000,1350,5350,[1350,5000],0], [4000,1000,3350,[2000],0],
    [4000,550,3350,[1770],0], [6000,1350,5350,[],1700], [6000,1350,5350,[3170],0],
    [6000,1350,5350,[3170],0], [4000,1000,3350,[],1350], [4000,1000,3350,[],1350],
    [4000,1000,3350,[],1350], [6000,1350,5350,[3170],0], [8000,1350,7350,[4170],0],
  ];
  assert.deepEqual(skills.map(id=>{
    const {duration,release,fade,hits,effect}=homuraScenes[id];
    assert.equal(hits.length,moves[id].hits);
    return [duration,release,fade,hits,effect];
  }),timing);
});

test('ホムラの補助技は対象と付与に成功した状態だけを演出へ渡す',()=>{
  const b=scenario(['homura','shuka'],100,undefined,99,{boss:true});
  const [homura]=b.allies;
  const [boss,foe]=b.enemies;
  const field=use(b,homura,'C000129-08',boss.key,undefined,()=>.78);
  assert.deepEqual(field.recipients,[boss,foe]);
  assert.deepEqual(field.hits,[]);
  assert.deepEqual(field.statusEffects,[]);
  const bind=use(b,homura,'C000129-12',boss.key,undefined,()=>.01);
  assert.deepEqual(bind.hits,[]);
  assert.deepEqual(bind.statusEffects.map(({victim,entry})=>[victim,entry.id]),[[boss,S.bind]]);
  const bridge=use(b,homura,'C000129-13');
  assert.deepEqual(bridge.hits,[]);
  assert.deepEqual(bridge.statusEffects.map(({victim})=>victim),b.allies);
});

test('マスタの42人630技、48状態と習得Lv・成長値を網羅する',()=>{
  assert.equal(Object.keys(masterMoves).length,630);
  assert.equal(Object.keys(statusInfo).length,48);
  const applied=new Set();
  for (const id of playable) {
    const {sprite}=units[id];
    const skills=learned(id,100);
    assert.equal(skills.length,15);
    assert.equal(learned(id,1).length,1);
    for (const key of skills) {
      const move=masterMoves[key];
      assert(key.startsWith(sprite+'-') && move.cost>0);
      for (const [op,status] of move.effects) if (op==='apply') applied.add(status);
    }
    assert.deepEqual(Object.values(stats(id,1)),masterProfiles[sprite].start);
    assert.deepEqual(Object.values(stats(id,100)),masterProfiles[sprite].end);
  }
  assert.deepEqual([...applied].sort(),Object.keys(statusInfo).sort());
  assert.equal(baseDamage(100,100,700,700),800);
  assert.equal(Math.floor(baseDamage(30,1,40,40)),61);
});

test('雷神連撃は4発の会心・命中を別々に処理し、状態判定とMP消費は技ごとに一度',()=>{
  const battle=scenario(['rai'],1);
  const [source]=battle.allies;
  const [target]=battle.enemies;
  const before=source.mp;
  addStatus(battle,source,S.blind,target,3);
  const random=[.9,.2,.01,.5,.2,.4,.5,.2,.5,.5,.01];
  let calls=0;
  const event=use(battle,source,'C000132-01',target.key,undefined,()=>random[calls++] ?? .5);
  assert.equal(source.mp,before-44);
  assert.equal(event.hits.length,4);
  assert(event.hits[0].miss);
  assert(event.hits[1].critical);
  assert(!event.hits[2].critical);
  assert.equal(calls,11);
  assert(hasStatus(target,S.paralysis));
});

test('能力UPは6段階まで、逆の効果は一段だけ相殺し、解除時は全段階を消す',()=>{
  const b=scenario(['shuka']);
  const [a]=b.allies;
  const [f]=b.enemies;
  for(let i=0;i<7;i++) addStatus(b,a,S.atkUp,a,3);
  assert.equal(effectiveStat(a,'atk'),a.atk*2.5);
  addStatus(b,a,S.atkDown,f,4);
  assert.equal(a.statuses.get(S.atkUp).remaining,3);
  assert.equal(a.statuses.get(S.atkUp).stacks,5);
  assert(!hasStatus(a,S.atkDown));
  removeStatuses(b,a,'強化');
  assert.equal(effectiveStat(a,'atk'),a.atk);
  addStatus(b,a,S.atkDown,f,3);
  addStatus(b,a,S.atkUp,a,4);
  assert.equal(effectiveStat(a,'atk'),a.atk);
});

test('継続ダメージ、行動不能と次の行動までの耐性、ボス耐性を処理する',()=>{
  const b=scenario(['homura'],5,undefined,99,{boss:true});
  const [a]=b.allies;
  const [f]=b.enemies;
  for (const id of [S.freeze,S.burn,S.poison,S.bleed]) addStatus(b,a,id,f,3);
  assert.equal(addStatus(b,a,S.sleep,f,2),'');
  const mp=a.mp;
  const hp=a.hp;
  const event=use(b,a,'C000129-01',f.key);
  assert.match(event.text,/凍結/);
  assert.equal(a.mp,mp);
  assert.equal(a.hp,hp-[.04,.05,.03].reduce((total,ratio)=>total+Math.floor(a.maxHp*ratio),0));
  assert(hasStatus(a,S.freeze));
  clearStatus(b,a,S.freeze);
  assert(hasStatus(a,S.disableGuard));
  assert.equal(addStatus(b,a,S.flinch,f,1),'');
  use(b,a,'guard');
  assert(!hasStatus(a,S.disableGuard));
  assert.equal(statusChance(f,S.freeze,.8),.2);
});

test('水濡れ→凍結粉砕、行動遅延、属性外装と武具の対象制限',()=>{
  const b=scenario(['sorbet','schmeer','fox']);
  const [a,smith,fox]=b.allies;
  const [f]=b.enemies;
  addStatus(b,f,S.burn,a,3);
  addStatus(b,f,S.wet,a,3);
  assert(!hasStatus(f,S.burn));
  assert.equal(statusChance(f,S.freeze,.3),.4);
  const command={'sorbet':{id:'C000150-13',target:f.key}};
  const normal=use(b,a,'C000150-13',f.key).hits[0].amount;
  addStatus(b,f,S.freeze,a,1);
  const crush=use(b,a,'C000150-13',f.key).hits[0].amount;
  assert(crush===Math.floor(normal*1.5) || crush===Math.floor(normal*1.5)+1);
  assert(!hasStatus(f,S.freeze) && hasStatus(f,S.disableGuard));
  addStatus(b,a,S.delay,f,1);
  use(b,a,'guard');
  assert(hasStatus(a,S.delay));
  const order=turnQueue(b,command,fixed);
  assert.equal(order.at(-1).person,a);
  use(b,a,'guard');
  assert(!hasStatus(a,S.delay));
  assert(!actionTargets(b,smith,'C000158-06').includes(fox));
  assert(commandOptions(b,'C000158-06',a.key).some(([id])=>id==='ice'));
  use(b,smith,'C000158-06',a.key,'ice');
  assert(hasStatus(a,S.elementGuard+':ice'));
});

test('覚醒・複製・封印・召喚・空腹を実際のコマンドから扱う',()=>{
  const b=scenario(['hele','leviana','monica','quina'],100,['warden','fox'],80);
  const [hele,leviana,monica,quina]=b.allies;
  const [warden,fox]=b.enemies;
  assert(commandIssue(b,hele,'C000144-03'));
  hele.hp=Math.floor(hele.maxHp*.4);
  use(b,hele,'C000144-03',hele.key);
  assert(hasStatus(hele,S.awakened));
  use(b,warden,'wail');
  assert(!commandIssue(b,leviana,'C000194-01'));
  use(b,leviana,'C000194-01',leviana.key);
  assert.equal(resolveMove(leviana,'C000194-05').power,moves.wail.power*.7);
  assert.equal(moveCost(leviana,'C000194-05'),moves.wail.cost);
  use(b,leviana,'C000194-01',leviana.key);
  assert(hasStatus(leviana,S.backlash));
  fox.hp=100;
  use(b,monica,'C000197-02',fox.key,'gust');
  assert.equal(fox.statuses.get(S.contract)?.skill,'gust');
  assert.equal(commandIssue(b,fox,'gust'),'契約で封印中');
  assert(commandIssue(b,quina,'C000149-13'));
  use(b,quina,'C000149-01',warden.key);
  assert.equal(b.summons.length,1);
  b.summons[0].hp=100;
  assert.equal(use(b,quina,'C000149-08',b.summons[0].key).hits[0].victim.name,'召喚ゴーレム');
  use(b,quina,'C000149-13',quina.key);
  assert.equal(b.summons.length,0);
  const h=scenario(['bell']);
  const [bell]=h.allies;
  assert(commandIssue(h,bell,'C000198-03'));
  bell.mp=Math.floor(bell.maxMp*.5);
  use(h,bell,'C000198-03',bell.key);
  assert(hasStatus(bell,S.hunger) && !commandIssue(h,bell,'C000198-12'));
});

test('旧能力のセーブはHP/MPの割合と習得Lvを再読込で維持する',()=>{
  const game=newGame();
  game.version=3;
  game.members.homura={hp:18,mp:6,level:1,xp:17};
  game.members.sui={hp:0,mp:0,level:1,xp:0};
  const migrated=restore(JSON.stringify(game));
  assert.deepEqual(migrated.members.homura,{hp:220,mp:50,level:1,xp:17});
  assert.equal(migrated.members.sui.hp,0);
  assert.deepEqual(restore(JSON.stringify(migrated)),migrated);
});

test('味方を指定する技の敵全体への副次効果、隠密を暴く索敵、格下限定の全体技',()=>{
  const b=scenario(['yuki','wise','luciferia'],100,['fox','warden'],98);
  const [yuki,wise,lord]=b.allies;
  const [fox,warden]=b.enemies;
  use(b,yuki,'C000134-13');
  assert(b.enemies.every(unit=>hasStatus(unit,S.blind)));
  addStatus(b,fox,S.stealth,fox,2);
  assert(!actionTargets(b,wise,'strike').includes(fox));
  assert(actionTargets(b,wise,'C000156-01').includes(fox));
  use(b,wise,'C000156-01',fox.key);
  assert(!hasStatus(fox,S.stealth));
  warden.level=lord.level;
  use(b,lord,'C000193-14');
  assert(!hasStatus(warden,S.atkDown) && !hasStatus(warden,S.defDown));
});
