import { elements, moves, shop, stats, units } from './data.js';
import { statusInfo } from './battle-master.js';
import { S, actionStop, addStatus, clearStatus, effectiveStat, endStatusTurn, hasStatus,
  hpRecovery, removeStatuses, statusChance, statusKey, statusName } from './combat-status.js';

export const living = team => team.filter(member=>member.hp>0);
export const partyLimit = 4;
export const result = battle => !living(battle.allies).length ? 'loss' : !living(battle.enemies).length ? 'win' : null;
export const learned = (id,level) => units[id].skills.filter(([at])=>at<=level).map(([,skill])=>skill);
export const isGroup = shape => ['allies','enemies','others'].includes(shape);

const opposite = side => side==='allies'?'enemies':'allies';
const choose = (list,rng) => list[Math.floor(rng()*list.length)];
const hasTag = (move,tag) => move.tags?.includes(tag) ?? false;
const roundTeam = (battle,side) => [...battle[side], ...battle.summons.filter(actor=>actor.side===side)];
const battlefield = battle => [...roundTeam(battle,'allies'),...roundTeam(battle,'enemies')];
const isHungry = person => person.mp<=person.maxMp*.5;
const attackMove = move => move?.power>0 && move.type!=='support';
const awakening = 'C000144-03';
const copy = 'C000194-01';
const reflection = 'C000194-05';
const calm = 'C000195-07';
const contract = 'C000197-02';
const armor = 'C000158-06';
const returnGolem = 'C000149-13';

function actor(type,key,side,level,grade,current) {
  const maximum=stats(type,level);
  return { type,key,side,level,grade,hp:current?.hp ?? maximum.hp,mp:current?.mp ?? maximum.mp,
    maxHp:maximum.hp,maxMp:maximum.mp,atk:maximum.atk,def:maximum.def,magic:maximum.magic,resist:maximum.resist,
    speed:maximum.speed,guarding:false,name:units[type].name,statuses:new Map() };
}

export function startBattle(state, encounter) {
  if (state.party.length<1 || state.party.length>partyLimit || encounter.foes.length<1 || encounter.foes.length>partyLimit) {
    throw new RangeError('戦闘パーティは1〜4人です。');
  }
  return { encounter,round:1,items:{...state.items},statusOrder:0,summons:[],lastEnemySkill:null,
    allies:state.party.map(id=>actor(id,id,'allies',state.members[id].level,'normal',state.members[id])),
    enemies:encounter.foes.map((id,i)=>actor(id,'foe-'+i,'enemies',encounter.level ?? 1,
      encounter.boss && i===0 ? 'boss' : encounter.elite || encounter.boss || units[id].rank>=7 ? 'elite' : 'normal')) };
}

export function resolveMove(person,id) {
  const move=moves[id];
  const original=person.statuses.get(S.copied)?.move;
  if (id!==reflection || !original) return move;
  return { ...move, power:original.power*.7, cost:original.cost, hits:original.hits,
    element:original.element, type:original.type, tags:original.tags };
}

export function moveCost(person,id) {
  const cost=resolveMove(person,id).cost;
  return hasStatus(person,S.thrift) ? Math.ceil(cost*.8) : cost;
}

export function actions(person,battle) {
  return ['strike', ...learned(person.type,person.level),'guard',
    ...Object.keys(shop).filter(id=>battle.items[id]>0 && person.side==='allies')];
}

function isWeaponTarget(person) {
  return !units[person.type].wild || person.type==='golem';
}

export function actionTargets(battle,source,id) {
  const move=resolveMove(source,id);
  const team=roundTeam(battle,source.side);
  const foes=living(roundTeam(battle,opposite(source.side)));
  if (move.target==='self') return [source];
  if (move.target==='fallen') return battle[source.side].filter(person=>!person.hp);
  if (move.target==='summon') return living(team).filter(person=>person.type==='golem');
  if (move.target==='others') return living([...team,...foes]).filter(person=>person!==source);
  if (move.target==='ally' || move.target==='allies') return living(team).filter(person=>
    (!hasTag(move,'装備') || isWeaponTarget(person)) &&
    (!move.field || person[move.field]<person[move.field==='mp'?'maxMp':'maxHp']));
  let eligible=foes.filter(person=>
    (!move.condition?.includes('格下') || person.level<source.level) &&
    (id!==contract || person.grade!=='boss' && person.hp<=person.maxHp/2 && learned(person.type,person.level).length));
  if (move.target!=='enemies') {
    const charm=source.statuses.get(S.charm);
    eligible=eligible.filter(person=>person.key!==charm?.source);
    if (attackMove(move)) {
      const visible=eligible.filter(person=>!hasStatus(person,S.stealth));
      if (visible.length) eligible=visible;
    }
  }
  return move.target==='both' ? [...eligible,...living(team)] : eligible;
}

export function commandOptions(battle,id,target) {
  if (id===armor) return Object.entries(elements);
  if (id!==contract) return [];
  const enemy=battlefield(battle).find(person=>person.key===target);
  return enemy ? learned(enemy.type,enemy.level).map(skill=>[skill,moves[skill].name]) : [];
}

export function commandIssue(battle,person,id) {
  const move=resolveMove(person,id);
  if (hasStatus(person,S.rage) && !['strike',calm].includes(id)) return '暴走中';
  if (person.statuses.get(S.contract)?.skill===id) return '契約で封印中';
  if (hasStatus(person,S.silence) && (hasTag(move,'魔法') || move.type==='magic' && !move.item)) return '沈黙中';
  if (hasStatus(person,S.bind) && ['移動','突進','離脱'].some(tag=>hasTag(move,tag))) return '拘束中';
  if (hasStatus(person,S.sealing) && hasTag(move,'転移')) return '転移封印中';
  if (move.condition?.startsWith('別人格覚醒中') && !hasStatus(person,S.awakened)) return '別人格覚醒が必要';
  if (id===awakening && person.hp>person.maxHp*.5 &&
      ![...person.statuses.values()].some(entry=>['ailment','uniqueAilment'].includes(statusInfo[entry.id].category))) {
    return 'HP半分以下、または状態異常を受けている時に使用可能';
  }
  if (id===copy && !battle.lastEnemySkill) return '敵の直接攻撃を受けた戦況で使用可能';
  if (id===reflection && !hasStatus(person,S.copied)) return '能力複製が必要';
  if (move.condition?.includes('空腹条件') && !isHungry(person)) return 'MPが半分以下の時に使用可能';
  if (move.condition==='飢餓解放中のみ' && !hasStatus(person,S.hunger)) return '飢餓解放が必要';
  if (move.condition?.startsWith('実際に吸収対象') &&
      !living(battle[opposite(person.side)]).some(foe=>learned(foe.type,foe.level).some(skill=>
        moves[skill].type==='magic' && moves[skill].target==='enemy' && foe.mp>=moveCost(foe,skill)))) {
    return '敵に吸収できる単体魔法が必要';
  }
  if (id===returnGolem && !living(battle.summons).some(golem=>golem.owner===person.key)) return '自軍ゴーレムが必要';
  if (moveCost(person,id)>person.mp) return 'MP不足';
  if (!actionTargets(battle,person,id).length) return id===contract?'同意可能な敵がいない':'使用できる対象がいない';
  return '';
}

function enemyCommand(battle,person,rng) {
  const skills=learned(person.type,person.level).filter(id=>!commandIssue(battle,person,id));
  const id=skills.length && rng()<.44 ? choose(skills,rng) : 'strike';
  const target=choose(actionTargets(battle,person,id),rng)?.key;
  return {id,target};
}

export function turnQueue(battle,commands,rng=Math.random) {
  const team=[...living(battle.allies),...living(battle.enemies)];
  for (const person of team) person.guarding=false;
  return team.map(person=>{
    const command=person.side==='allies' ? commands[person.key] ?? {id:'strike'} : enemyCommand(battle,person,rng);
    const delay=person.statuses.get(S.delay);
    if (delay) delay.queued=true;
    return { person, command, delayed:Boolean(delay), speed:effectiveStat(person,'speed'),
      priority:Boolean(moves[command.id]?.priority), tie:rng() };
  }).sort((a,b)=>Number(a.delayed)-Number(b.delayed) || Number(b.priority)-Number(a.priority)
    || b.speed-a.speed || a.tie-b.tie);
}

function hitChance(move,source,target) {
  if (move.fixedDamage || hasTag(move,'必中')) return 1;
  const chance=1-.30*Number(hasStatus(source,S.blind))+.15*Number(hasStatus(source,S.accuracy))
    -.15*Number(hasStatus(target,S.evade))+.15*Number(hasStatus(target,S.exposed));
  return Math.min(1,Math.max(0,chance));
}

function affinity(entity,element) {
  const unit=units[entity.type];
  const inherited=element==='ice'?'water':element==='thunder'?'light':element;
  if (!element) return 1;
  if (unit.immune?.includes(element)) return 0;
  if (unit.resistant?.includes(element)) return .5;
  return unit.weak===inherited || unit.weak===element ? 2 : 1;
}

export function baseDamage(power,level,attack,defense) {
  return power*(2+.06*level)*(2*attack/(attack+defense));
}

function directDamage(source,target,move,rng) {
  const physical=move.type==='physical';
  const type=affinity(target,move.element);
  if (!type) return {amount:0,weak:false,critical:false};
  const critRate=move.id==='C000132-04' ? .25 : .0625;
  const critical=!move.fixedDamage && rng()<critRate;
  const variation=move.fixedDamage ? 1 : (90+Math.floor(rng()*21))/100;
  let mult=target.guarding ? .46 : 1;
  if (hasStatus(target,S.barrier)) mult*=.8;
  if (physical && hasStatus(source,S.burn)) mult*=.9;
  if (physical && hasStatus(target,S.gold)) mult*=.8;
  if (hasStatus(target,S.wet)) mult*=move.element==='thunder'?1.2:move.element==='fire'?.8:1;
  if (move.element==='fire' && hasStatus(source,S.fireUp)) mult*=1.2;
  if (hasStatus(target,statusKey(S.elementGuard,move.element))) mult*=.75;
  if (source.statuses.get(S.fear)?.source===target.key) mult*=.75;
  if (move.id==='C000150-13' && hasStatus(target,S.freeze)) mult*=1.5;
  const base=move.fixedDamage ? move.power : baseDamage(move.power,source.level,
    effectiveStat(source,physical?'atk':'magic'),effectiveStat(target,physical?'def':'resist'));
  return { amount:Math.min(target.hp,Math.max(1,Math.floor(base*variation*(critical?2:1)*type*mult))),weak:type===2,critical };
}

function restoreVital(person,field,points) {
  const max=field==='mp'?person.maxMp:person.maxHp;
  const amount=Math.max(0,Math.min(max-person[field],field==='hp'?hpRecovery(person,points):Math.floor(points)));
  person[field]+=amount;
  return {victim:person,amount,heal:true,field};
}

function attackTarget(battle,person,victim,move,rng) {
  const hits=[];
  const messages=[];
  for (let i=0;i<move.hits && victim.hp>0;i++) {
    const chance=hitChance(move,person,victim);
    if (chance<1 && rng()>=chance) {
      hits.push({victim,miss:true,index:i});
      continue;
    }
    if (move.type==='magic' && move.target==='enemy' && !move.item && person.side!==victim.side
        && hasStatus(victim,S.absorb)) {
      clearStatus(battle,victim,S.absorb);
      const hit=restoreVital(victim,'mp',victim.maxMp*.1);
      hits.push({...hit,index:i});
      messages.push(victim.name+'が魔法を吸収した');
      break;
    }
    const hit=directDamage(person,victim,move,rng);
    victim.hp-=hit.amount;
    if (hit.amount) {
      if (clearStatus(battle,victim,S.sleep)) messages.push(victim.name+'の睡眠が解除された');
      if (move.element==='fire' && clearStatus(battle,victim,S.freeze)) messages.push(victim.name+'が解凍された');
    }
    if (!victim.hp) victim.statuses.clear();
    hits.push({victim,...hit,index:i,defeated:!victim.hp});
  }
  return {hits,messages};
}

function effectRecipients(battle,person,scope,targets) {
  if (scope==='target') return targets;
  if (scope==='self') return [person];
  if (scope==='others') return battlefield(battle).filter(entity=>entity!==person);
  return roundTeam(battle,scope==='enemies'?opposite(person.side):person.side);
}

function applyEffects(battle,person,id,move,targets,landed,option,rng) {
  const messages=[];
  const statusEffects=[];
  const hadCopy=hasStatus(person,S.copied);
  for (const [op,status,scope,chance,turns,limit] of move.effects ?? []) {
    for (const victim of effectRecipients(battle,person,scope,targets)) {
      if (!victim.hp || (move.hits>0 && (victim.side!==person.side || targets.includes(victim)) && !landed.has(victim))) continue;
      if (victim.side!==person.side && move.condition?.includes('格下') && victim.level>=person.level) continue;
      if (op!=='apply') {
        const removed=op==='consume' ? (landed.has(victim)?[clearStatus(battle,victim,status)].filter(Boolean):[])
          : removeStatuses(battle,victim,status,limit);
        if (removed.length) messages.push(victim.name+'の'+removed.join('・')+'を'+(op==='consume'?'消費':'解除'));
        continue;
      }
      if (status===S.backlash && !hadCopy) continue;
      const rate=victim.side===person.side ? 1 : statusChance(victim,status,chance);
      if (rate<=0 || rate<1 && rng()>=rate) continue;
      const options={};
      if (status===S.elementGuard) options.element=option;
      if (status===S.copied) options.move=battle.lastEnemySkill;
      if (status===S.contract) options.skill=option;
      const applied=addStatus(battle,victim,status,person,turns,options);
      if (applied) {
        messages.push(victim.name+'に'+applied+(id===contract?'（'+moves[option].name+'）':''));
        const entry=victim.statuses.get(statusKey(status,options.element));
        if (entry) statusEffects.push({victim,entry:{...entry}});
      }
    }
  }
  return {messages,statusEffects};
}

function summonGolem(battle,person,id,messages) {
  const existing=battle.summons.find(entity=>entity.owner===person.key);
  if (id===returnGolem) {
    battle.summons=battle.summons.filter(entity=>entity.owner!==person.key);
    messages.push('召喚ゴーレムが帰還した');
  } else if (id==='C000149-10' || id.startsWith('C000149-') && ['01','02','03','04','05','06'].includes(id.slice(-2))) {
    if (existing?.hp) return;
    battle.summons=battle.summons.filter(entity=>entity.owner!==person.key);
    const golem=actor('golem',person.key+'-golem',person.side,person.level,'normal');
    golem.owner=person.key;
    golem.name='召喚ゴーレム';
    battle.summons.push(golem);
    messages.push(golem.name+'が現れた');
  }
}

function restriction(person,requested,rng) {
  const stopped=actionStop(person);
  if (stopped) return { blocked:statusName(stopped)+'で動けない' };
  if (hasStatus(person,S.rage) && requested!==calm) return { forced:'暴走' };
  if (hasStatus(person,S.paralysis) && rng()<.30) return { blocked:'麻痺で動けない' };
  if (hasStatus(person,S.backlash) && rng()<.25) return { blocked:'複製反動で行動が不発' };
  if (hasStatus(person,S.confusion) && rng()<.40) return { forced:'混乱' };
  return {};
}

function execute(battle,{person,command},rng) {
  const {blocked,forced}=restriction(person,command.id,rng);
  if (blocked) return {person,text:person.name+'は'+blocked+'。',hits:[],messages:[]};
  const id=forced || !Object.hasOwn(moves,command.id) ? 'strike' : command.id;
  const move=resolveMove(person,id);
  const fail=reason=>({person,text:person.name+'は'+move.name+'を使えない（'+reason+'）。',hits:[],messages:[]});
  if (!actions(person,battle).includes(id)) return fail('残数または習得条件');
  const issue=forced ? '' : commandIssue(battle,person,id);
  if (issue) return fail(issue);
  const targets=forced ? living(battlefield(battle)).filter(target=>target!==person) : actionTargets(battle,person,id);
  const chosen=targets.find(target=>target.key===command.target);
  const recipients=forced?[choose(targets,rng)]:isGroup(move.target)?targets:[chosen ?? targets[0]];
  if (!recipients[0]) return fail('対象不在');
  if ([armor,contract].includes(id) && !commandOptions(battle,id,chosen?.key).some(([value])=>value===command.option)) {
    return fail('指定条件を満たさない');
  }
  const spent=moveCost(person,id);
  person.mp-=spent;
  if (move.item) battle.items[move.item]-=1;
  if (id==='guard') {
    person.guarding=true;
    return {person,move,text:person.name+'は身を守った。',hits:[],messages:[]};
  }
  if (recipients.some(victim=>victim.side!==person.side)) clearStatus(battle,person,S.stealth);
  const hits=[];
  const messages=[];
  const landed=new Set();
  for (const victim of recipients) {
    if (attackMove(move) && !move.field && !move.target.startsWith('all')) {
      const damage=attackTarget(battle,person,victim,move,rng);
      hits.push(...damage.hits);
      messages.push(...damage.messages);
      if (damage.hits.some(hit=>hit.amount>0 && !hit.heal)) {
        landed.add(victim);
        if (person.side==='enemies' && !move.item) battle.lastEnemySkill=move;
        if (move.recovery==='drain') {
          const total=damage.hits.reduce((sum,hit)=>sum+(hit.heal?0:hit.amount ?? 0),0);
          hits.push(restoreVital(person,'hp',total*move.ratio));
          const drain=Math.min(victim.mp,Math.floor(victim.maxMp*.1),person.maxMp-person.mp);
          victim.mp-=drain;
          if (drain) hits.push(restoreVital(person,'mp',drain));
        }
      }
    } else if (move.field || move.recovery) {
      const revive=move.target==='fallen';
      const field=move.field ?? (move.recovery==='mp'?'mp':'hp');
      const max=field==='mp'?victim.maxMp:victim.maxHp;
      const points=move.ratio ? Math.floor(max*move.ratio) :
        revive ? Math.ceil(max*move.power) : move.power+(move.item?0:person.level*2);
      const hit=restoreVital(victim,field,revive?Math.max(1,points):points);
      hits.push({...hit,revived:revive});
    } else if (!move.level && move.target.startsWith('all')) {
      hits.push(restoreVital(victim,'hp',move.power+person.level*2));
    }
  }
  const effects=applyEffects(battle,person,id,move,recipients,landed,command.option,rng);
  messages.push(...effects.messages);
  summonGolem(battle,person,id,messages);
  return {person,move,text:person.name+(forced?'は'+forced+'で':'の')+'「'+move.name+'」。',
    hits,messages,recipients,spent,statusEffects:effects.statusEffects};
}

export function takeAction(battle,turn,rng=Math.random) {
  const {person}=turn;
  if (!person.hp || result(battle)) return null;
  const snapshot=[...person.statuses];
  const golem=battle.summons.find(entity=>entity.owner===person.key);
  const golemSnapshot=golem?[...golem.statuses]:[];
  const event=execute(battle,turn,rng);
  event.after=endStatusTurn(battle,person,snapshot);
  if (golem && battle.summons.includes(golem)) event.after.push(...endStatusTurn(battle,golem,golemSnapshot));
  for (const summon of battle.summons) {
    if (summon.hp && !battle[summon.side].some(owner=>owner.key===summon.owner && owner.hp>0)) {
      summon.hp=0;
      summon.statuses.clear();
      event.after.push(summon.name+'が停止した');
    }
  }
  for (const actor of battlefield(battle)) {
    if (!isHungry(actor)) clearStatus(battle,actor,S.hunger);
  }
  return event;
}
