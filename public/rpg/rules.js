import { levelLimit, playable, shop, stats, units } from './data.js';
import { learned, partyLimit, result } from './combat.js';
export { stats };
export { actions, actionTargets, commandIssue, commandOptions, isGroup, learned, living, moveCost, resolveMove,
  result, startBattle, takeAction, turnQueue } from './combat.js';
import { columns, rows, floorAt, stageAvailable, stageCleared, stages } from './dungeons.js';

export { partyLimit };
export const saveKey = 'noctalith:rpg:v1';
export const nextLevel = level => level >= levelLimit ? 0 : 28 + (level - 1) * 23;

export function recruit(state, id, level = 1) {
  if (!Object.hasOwn(units, id) || Object.hasOwn(state.members, id)) return false;
  const { hp, mp } = stats(id, level);
  state.members[id] = { level, xp: 0, hp, mp };
  return true;
}

export function newGame() {
  const items = Object.fromEntries(Object.keys(shop).map(id => [id, 0]));
  Object.assign(items, { herb: 3, ether: 1 });
  const state = { version: 4, inPalace: true, stage: 'wood', floor: 1, x: 4, y: 12, coins: 15, items,
    members: {}, party: ['mikado', 'homura', 'shuka', 'sui'], cleared: [], opened: [], wins: 0 };
  for (const id of playable) recruit(state, id);
  return state;
}

export function restore(json) {
  try {
    const state = JSON.parse(json);
    if (state?.version === 1 && Object.hasOwn(stages,state.stage)) {
      state.version = 2;
      state.floor = 1;
      [state.x,state.y] = floorAt(state).camp;
      if (Array.isArray(state.opened)) state.opened = state.opened.map(id => id + ':1');
    }
    if (state?.version === 2) {
      state.version = 3;
      state.inPalace = true;
      if (Array.isArray(state.cleared) && (state.stage === 'ruin' || state.cleared.includes('eclipse'))
          && !state.cleared.includes('moss')) state.cleared.push('moss');
    }
    const legacy = state?.version === 3;
    if (legacy) state.version = 4;
    if (state?.version !== 4 || typeof state.inPalace !== 'boolean' || !Object.hasOwn(stages, state.stage)
        || !Number.isInteger(state.floor) || state.floor < 1 || state.floor > stages[state.stage].floors.length
        || !Number.isInteger(state.x) || state.x < 1 || state.x >= columns-1
        || !Number.isInteger(state.y) || state.y < 1 || state.y >= rows-1
        || !Number.isInteger(state.coins) || state.coins < 0
        || !Number.isInteger(state.wins) || state.wins < 0
        || !Array.isArray(state.cleared) || !Array.isArray(state.opened)
        || !state.items || !['herb','ether'].every(id => Number.isSafeInteger(state.items[id]) && state.items[id] >= 0)
        || !state.members || !Array.isArray(state.party) || state.party.length < 1
        || state.party.length > partyLimit || new Set(state.party).size !== state.party.length
        || !state.party.every(id => Object.hasOwn(state.members, id))) return newGame();
    for (const [id, member] of Object.entries(state.members)) {
      if (!Object.hasOwn(units, id) || !member || !Number.isInteger(member.level)
          || member.level < 1 || member.level > levelLimit || !Number.isSafeInteger(member.xp) || member.xp < 0
          || !Number.isInteger(member.hp) || !Number.isInteger(member.mp)) return newGame();
      const max = stats(id, member.level);
      if (legacy) {
        const unit=units[id];
        const hp=(unit.legacyHp ?? unit.hp)+(member.level-1)*6;
        const mp=(unit.legacyMp ?? unit.mp)+(member.level-1)*3;
        member.hp=member.hp>0 ? Math.max(1,Math.round(max.hp*member.hp/hp)) : 0;
        member.mp=Math.round(max.mp*member.mp/mp);
      }
      member.hp = Math.max(0, Math.min(member.hp, max.hp));
      member.mp = Math.max(0, Math.min(member.mp, max.mp));
    }
    state.items = Object.fromEntries(Object.keys(shop).map(id => {
      const count = state.items[id];
      return [id, Number.isSafeInteger(count) && count >= 0 ? count : 0];
    }));
    for (const id of playable) recruit(state, id);
    return state;
  } catch {
    return newGame();
  }
}

export function enterDungeon(state,id) {
  if (!state.inPalace || !stageAvailable(state,id)) return false;
  if (state.stage!==id || stageCleared(state,id)) {
    state.stage=id;
    state.floor=1;
    [state.x,state.y]=floorAt(state).camp;
  }
  state.inPalace=false;
  return true;
}

export function buyItem(state, id) {
  if (!state.inPalace || !Object.hasOwn(shop, id) || state.coins < shop[id].price
      || state.items[id] >= Number.MAX_SAFE_INTEGER) return false;
  state.coins -= shop[id].price;
  state.items[id] = (state.items[id] ?? 0) + 1;
  return true;
}

function recoveryAmount(move, member, max, level = 0) {
  if (move.target === 'fallen') return member.hp === 0 ? Math.ceil(max*move.power) : 0;
  if (member.hp === 0) return 0;
  return Math.max(0, Math.min(max-member[move.field ?? 'hp'], move.power+level*2));
}

export function fieldItemTargets(state, id) {
  if (!Object.hasOwn(shop,id) || shop[id].category !== 'recovery' || !state.items[id]) return [];
  const item = shop[id];
  return state.party.filter(memberId => {
    const member = state.members[memberId];
    return recoveryAmount(item,member,stats(memberId,member.level)[item.field]) > 0;
  });
}

export function useFieldItem(state, id, memberId) {
  const targets = fieldItemTargets(state,id);
  if (!targets.length) return false;
  const item = shop[id];
  const recipients = item.target === 'allies' ? targets : targets.filter(target => target === memberId);
  if (!recipients.length) return false;
  for (const key of recipients) {
    const member = state.members[key];
    member[item.field] += recoveryAmount(item,member,stats(key,member.level)[item.field]);
  }
  state.items[id] -= 1;
  return true;
}

export function editParty(state, id) {
  if (!Object.hasOwn(state.members, id)) return false;
  if (state.party.includes(id)) {
    if (state.party.length === 1) return false;
    const remaining = state.party.filter(member => member !== id);
    if (remaining.every(member => state.members[member].hp === 0)) return false;
    state.party = remaining;
  } else {
    if (state.party.length >= partyLimit || state.members[id].hp === 0) return false;
    state.party.push(id);
  }
  return true;
}

export const fieldLeader = state => state.party.includes('mikado') ? 'mikado' : state.party[0];

export function moveToFront(state, id) {
  if (state.party.includes('mikado') || id === state.party[0] || !state.party.includes(id)) return false;
  state.party = [id, ...state.party.filter(member => member !== id)];
  return true;
}

export function finishBattle(state, battle) {
  const outcome = result(battle);
  if (!outcome || battle.finished) return null;
  battle.finished = true;
  state.items = { ...battle.items };
  for (const { type, hp, mp } of battle.allies) Object.assign(state.members[type], { hp, mp });
  for (const person of [...battle.allies,...battle.enemies]) person.statuses.clear();
  battle.summons.length=0;
  if (outcome === 'loss') {
    state.coins = Math.floor(state.coins * .75);
    [state.x, state.y] = floorAt(state).camp;
    rest(state);
    return { outcome };
  }
  const { encounter } = battle;
  if (!encounter.repeatable && !state.cleared.includes(encounter.id)) state.cleared.push(encounter.id);
  state.wins += 1;
  state.coins += encounter.coins;
  const growth = [];
  for (const id of state.party) {
    const member = state.members[id];
    const before = stats(id, member.level);
    const known = learned(id, member.level);
    const oldLevel = member.level;
    member.xp += encounter.xp;
    while (nextLevel(member.level) && member.xp >= nextLevel(member.level)) {
      member.xp -= nextLevel(member.level);
      member.level += 1;
    }
    if (member.level === oldLevel) continue;
    const after = stats(id, member.level);
    member.hp += after.hp - before.hp;
    member.mp += after.mp - before.mp;
    growth.push({ id, level: member.level, skills: learned(id, member.level).filter(skill => !known.includes(skill)) });
  }
  return { outcome, xp: encounter.xp, coins: encounter.coins, growth,
    offer: encounter.recruit && !Object.hasOwn(state.members, encounter.recruit) ? encounter.recruit : null };
}

export function rest(state) {
  for (const [id, member] of Object.entries(state.members)) {
    const { hp, mp } = stats(id, member.level);
    Object.assign(member, { hp, mp });
  }
}
