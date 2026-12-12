import { moves, officers, shop, units } from './data.js';
import { columns, rows, floorAt, stageAvailable, stageCleared, stages } from './dungeons.js';

export const partyLimit = 4;
export const saveKey = 'noctalith:rpg:v1';
const levelLimit = 40;

export function stats(id, level) {
  const { hp, mp, atk, def, speed } = units[id];
  const growth = level - 1;
  return { hp: hp + growth * 6, mp: mp + growth * 3, atk: atk + growth * 2,
    def: def + growth, speed: speed + growth };
}

export function learned(id, level) {
  return units[id].skills.filter(([at]) => at <= level).map(([, skill]) => skill);
}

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
  const state = { version: 3, inPalace: true, stage: 'wood', floor: 1, x: 4, y: 12, coins: 15, items,
    members: {}, party: ['mikado', 'homura', 'shuka', 'sui'], cleared: [], opened: [], wins: 0 };
  for (const id of [...state.party, 'fuu', ...officers]) recruit(state, id);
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
    if (state?.version !== 3 || typeof state.inPalace !== 'boolean' || !Object.hasOwn(stages, state.stage)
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
      member.hp = Math.max(0, Math.min(member.hp, max.hp));
      member.mp = Math.max(0, Math.min(member.mp, max.mp));
    }
    state.items = Object.fromEntries(Object.keys(shop).map(id => {
      const count = state.items[id];
      return [id, Number.isSafeInteger(count) && count >= 0 ? count : 0];
    }));
    for (const id of officers) recruit(state, id);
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

function actor(type, key, side, level, current) {
  const maximum = stats(type, level);
  return { type, key, side, level, hp: current?.hp ?? maximum.hp, mp: current?.mp ?? maximum.mp,
    maxHp: maximum.hp, maxMp: maximum.mp, atk: maximum.atk, def: maximum.def, speed: maximum.speed,
    guarding: false, name: units[type].name };
}

export function startBattle(state, encounter) {
  if (state.party.length < 1 || state.party.length > partyLimit || encounter.foes.length < 1 || encounter.foes.length > partyLimit) {
    throw new RangeError('戦闘パーティは1〜4人です。');
  }
  return { encounter, round: 1, items: { ...state.items },
    allies: state.party.map(id => actor(id, id, 'allies', state.members[id].level, state.members[id])),
    enemies: encounter.foes.map((id, i) => actor(id, 'foe-' + i, 'enemies', encounter.level ?? 1)) };
}

export const living = team => team.filter(member => member.hp > 0);
export const result = battle => !living(battle.allies).length ? 'loss' : !living(battle.enemies).length ? 'win' : null;

export function actions(person, battle) {
  return ['strike', ...learned(person.type, person.level), 'guard',
    ...Object.keys(shop).filter(id => battle.items[id] > 0 && person.side === 'allies')];
}

export function actionTargets(battle, source, id) {
  const move = moves[id];
  const opposing = source.side === 'allies' ? 'enemies' : 'allies';
  if (move.target === 'self') return [source];
  if (move.field) {
    const max = move.field === 'hp' ? 'maxHp' : 'maxMp';
    return battle[source.side].filter(person => recoveryAmount(move,person,person[max]) > 0);
  }
  return living(battle[move.target.startsWith('all') ? source.side : opposing]);
}

function enemyCommand(battle, person, rng) {
  const skills = learned(person.type,person.level).filter(id => moves[id].cost <= person.mp && !moves[id].target.startsWith('all'));
  const id = skills.length && rng() < .27 ? skills[Math.floor(rng()*skills.length)] : 'strike';
  const targets = actionTargets(battle, person, id);
  return { id, target: targets[Math.floor(rng() * targets.length)]?.key };
}

export function turnQueue(battle, commands, rng = Math.random) {
  const allies = living(battle.allies).map(person => ({ person, command: commands[person.key] ?? { id: 'strike' } }));
  const enemies = living(battle.enemies).map(person => ({ person, command: enemyCommand(battle, person, rng) }));
  for (const person of [...battle.allies, ...battle.enemies]) person.guarding = false;
  return [...allies, ...enemies].sort((a, b) =>
    Number(b.command.id === 'guard') - Number(a.command.id === 'guard') || b.person.speed - a.person.speed);
}

export function takeAction(battle, { person, command }, rng = Math.random) {
  if (person.hp <= 0 || result(battle)) return null;
  let { id, target } = command;
  if (!actions(person, battle).includes(id) || moves[id].cost > person.mp) id = 'strike';
  const move = moves[id];
  const targets = actionTargets(battle, person, id);
  const recipients = ['allies','enemies'].includes(move.target) ? targets
    : [targets.find(candidate => candidate.key === target) ?? targets[0]].filter(Boolean);
  if (!recipients.length) return null;
  person.mp -= move.cost;
  if (move.item) battle.items[move.item] -= 1;
  if (id === 'guard') {
    person.guarding = true;
    return { person, move, hits: [], text: person.name + 'は身を守った。' };
  }
  const heal = Boolean(move.field || move.target.startsWith('all'));
  const hits = recipients.map(victim => {
    if (heal) {
      const field = move.field ?? 'hp';
      const max = field === 'mp' ? victim.maxMp : victim.maxHp;
      const amount = recoveryAmount(move,victim,max,move.item ? 0 : person.level);
      victim[field] += amount;
      return { victim, amount, heal: true, field, revived: move.target === 'fallen' };
    }
    const weak = Boolean(move.element && move.element === units[victim.type].weak);
    const base = move.fixedDamage ? move.power : person.atk+move.power-Math.floor(victim.def*.58);
    const spread = move.fixedDamage ? 0 : rng()*4-2;
    const power = base*(weak ? 1.4 : 1)+spread;
    const amount = Math.min(victim.hp, Math.max(1, Math.floor(power*(victim.guarding ? .46 : 1))));
    victim.hp -= amount;
    return { victim, amount, weak, defeated: victim.hp === 0 };
  });
  return { person, move, hits, text: person.name + 'の「' + move.name + '」。' };
}

export function finishBattle(state, battle) {
  const outcome = result(battle);
  if (!outcome || battle.finished) return null;
  battle.finished = true;
  state.items = { ...battle.items };
  for (const { type, hp, mp } of battle.allies) Object.assign(state.members[type], { hp, mp });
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
  const unlocks = [
    ...(state.wins === 1 || encounter.id === 'tracks' ? ['rai', 'chika'].filter(id => recruit(state,id)) : []),
    ...(encounter.id === 'moss' ? ['yuki', 'hikari', 'yami'].filter(id => recruit(state,id,2)) : []),
  ];
  return { outcome, xp: encounter.xp, coins: encounter.coins, growth, unlocks,
    offer: encounter.recruit && !Object.hasOwn(state.members, encounter.recruit) ? encounter.recruit : null };
}

export function rest(state) {
  for (const [id, member] of Object.entries(state.members)) {
    const { hp, mp } = stats(id, member.level);
    Object.assign(member, { hp, mp });
  }
}
