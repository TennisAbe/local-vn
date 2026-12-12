import { statusInfo } from './battle-master.js';

export const S = {
  burn:'ST001', freeze:'ST002', paralysis:'ST003', confusion:'ST004', sleep:'ST005', poison:'ST006',
  atkUp:'ST007', atkDown:'ST008', defUp:'ST009', defDown:'ST010', speedUp:'ST011', speedDown:'ST012',
  magicUp:'ST013', magicDown:'ST014', resistUp:'ST015', resistDown:'ST016', blind:'ST017', bind:'ST018',
  flinch:'ST019', silence:'ST020', bleed:'ST021', charm:'ST022', regen:'ST023', barrier:'ST024',
  evade:'ST025', accuracy:'ST026', ailmentGuard:'ST027', thrift:'ST028', manaLeak:'ST029', exposed:'ST030',
  stealth:'ST031', wet:'ST032', healUp:'ST033', fear:'ST034', gold:'ST035', stop:'ST036', rage:'ST037',
  awakened:'ST038', copied:'ST039', backlash:'ST040', absorb:'ST041', hunger:'ST042', contract:'ST043',
  sealing:'ST044', delay:'ST045', elementGuard:'ST046', fireUp:'ST047', disableGuard:'ST048',
};

const stages = {
  atk:[S.atkUp,S.atkDown], def:[S.defUp,S.defDown], speed:[S.speedUp,S.speedDown],
  magic:[S.magicUp,S.magicDown], resist:[S.resistUp,S.resistDown],
};
const modifiers = Object.values(stages).flat();
const hardStops = new Set([S.freeze,S.sleep,S.flinch,S.gold,S.stop]);
const groups = { 身体弱体:[S.atkDown,S.defDown,S.speedDown], 精神異常:[S.confusion,S.fear,S.charm], 能力変化:modifiers };
const periodic = [[S.burn,.04],[S.poison,.05],[S.bleed,.03]];

export const hasStatus = (person,id) => person.statuses.has(id);
export const actionStop = person => [...person.statuses.values()].find(entry=>hardStops.has(entry.id));

export function statusKey(id,element) {
  return id===S.elementGuard ? id+':'+element : id;
}

export function statusName(entry) {
  return statusInfo[entry.id].name;
}

export function hpRecovery(person,amount) {
  const multiplier = 1 + (hasStatus(person,S.healUp) ? .25 : 0) - (hasStatus(person,S.bleed) ? .20 : 0);
  return Math.floor(amount*multiplier);
}

export function effectiveStat(person,stat) {
  const [up,down]=stages[stat];
  let bonus=.25*((person.statuses.get(up)?.stacks ?? 0) - Number(hasStatus(person,down)));
  if (hasStatus(person,S.rage)) bonus+=({atk:.4,magic:.4,def:-.2}[stat] ?? 0);
  if (stat==='magic') {
    if (hasStatus(person,S.awakened)) bonus+=.25;
    if (hasStatus(person,S.hunger)) bonus+=.4;
  }
  if (stat==='speed' && hasStatus(person,S.paralysis)) bonus-=.2;
  return Math.max(1,person[stat]*(1+bonus));
}

export function clearStatus(battle,person,key) {
  const entry=person.statuses.get(key);
  if (!person.statuses.delete(key)) return null;
  if (hardStops.has(entry.id) && person.hp>0) {
    addStatus(battle,person,S.disableGuard,person,1);
  }
  return statusName(entry);
}

export function addStatus(battle, person, id, source, turns = statusInfo[id].turns, options = {}) {
  if (!person.hp || (hardStops.has(id) && (actionStop(person) || hasStatus(person,S.disableGuard)))) return '';
  const key=statusKey(id,options.element);
  const current=person.statuses.get(key);
  if (current && statusInfo[id].locked) return '';
  const index=modifiers.indexOf(id);
  if (index >= 0) {
    const opposite=person.statuses.get(modifiers[index^1]);
    if (opposite) {
      opposite.stacks-=1;
      if (opposite.stacks===0) clearStatus(battle,person,opposite.id);
      return statusName(opposite)+'を1段階相殺';
    }
  }
  if (id===S.exposed) clearStatus(battle,person,S.stealth);
  if (id===S.wet) clearStatus(battle,person,S.burn);
  if (id===S.burn) clearStatus(battle,person,S.wet);
  const stacking=index>=0 && index%2===0;
  const entry=current ?? { id, stacks:0, remaining:0 };
  Object.assign(entry,options,{ source:source.key, remaining:Math.max(turns,entry.remaining), order:++battle.statusOrder });
  entry.stacks=stacking ? Math.min(6,entry.stacks+1) : 1;
  person.statuses.set(key,entry);
  return statusName(entry)+(stacking ? ' '+entry.stacks+'段階' : '');
}

export function statusChance(person,id,base) {
  const resistance=person.grade==='boss' ? (hardStops.has(id) ? .25 : .5) : person.grade==='elite' ? .7 : 1;
  const ward=statusInfo[id].category==='ailment' && hasStatus(person,S.ailmentGuard) ? .5 : 1;
  const wetBonus=id===S.freeze && hasStatus(person,S.wet) ? .1 : 0;
  return Math.min(1,Math.max(0,(base+wetBonus)*resistance*ward));
}

export function removeStatuses(battle,person,id,limit) {
  const entries=[...person.statuses].filter(([,entry])=>entry.id===id ||
    (groups[id]?.includes(entry.id) ?? false) ||
    (id==='異常' && statusInfo[entry.id].category==='ailment') ||
    (id==='弱体' && statusInfo[entry.id].category==='debuff') ||
    (id==='強化' && statusInfo[entry.id].category==='buff'));
  entries.sort(([,a],[,b])=>id==='能力変化' ? b.order-a.order : b.remaining-a.remaining || a.order-b.order);
  return entries.slice(0,id==='能力変化'?1:limit ?? entries.length)
    .map(([key])=>clearStatus(battle,person,key));
}

export function endStatusTurn(battle,person,snapshot) {
  if (!person.hp) {
    person.statuses.clear();
    return [];
  }
  const active=snapshot.filter(([key,entry])=>person.statuses.get(key)===entry);
  const ids=new Set(active.map(([,entry])=>entry.id));
  const messages=[];
  const damage=periodic.reduce((total,[id,ratio])=>total+(ids.has(id)?Math.max(1,Math.floor(person.maxHp*ratio)):0),0);
  if (damage) {
    const amount=Math.min(damage,person.hp,Math.max(1,Math.floor(person.maxHp*.12)));
    person.hp-=amount;
    messages.push(person.name+'に状態異常で '+amount+' ダメージ'+(person.hp?'':'、戦闘不能'));
  }
  if (!person.hp) {
    person.statuses.clear();
    return messages;
  }
  if (ids.has(S.regen)) {
    const amount=Math.min(person.maxHp-person.hp,hpRecovery(person,person.maxHp*.05));
    person.hp+=amount;
    if (amount) messages.push(person.name+'の継続回復でHP +'+amount);
  }
  if (ids.has(S.manaLeak)) {
    const amount=Math.min(person.mp,Math.floor(person.maxMp*.05));
    person.mp-=amount;
    if (amount) messages.push(person.name+'の魔力流出でMP −'+amount);
  }
  for (const [key,entry] of active) {
    if (entry.id===S.delay && !entry.queued) continue;
    if (--entry.remaining<=0) {
      messages.push(person.name+'の'+clearStatus(battle,person,key)+'が終了');
    }
  }
  return messages;
}
