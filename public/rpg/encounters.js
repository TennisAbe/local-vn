import { floorAt } from './dungeons.js';
import { units } from './data.js';
import { directions, reachableCells, walkable } from './world.js';

export const respawnDelay = 9_000;
const wild = Object.entries(units).filter(([, unit]) => Number.isInteger(unit.rank));
const distance = (x,y,a,b) => Math.abs(x-a) + Math.abs(y-b);
const choose = (items,rng) => items[Math.floor(rng()*items.length)];

export function poolFor(floor) {
  const [low,high]=floor.ranks;
  return [...(floor.natives ?? []), ...wild.filter(([,unit])=>unit.rank>=low && unit.rank<=high).map(([id])=>id)];
}

function protectedCells(floor) {
  return [floor.camp, floor.chest.at, ...floor.exits.map(exit=>exit.at),
    ...(floor.boss ? [floor.boss.at] : [])];
}

function add(population,state,rng,near) {
  const floor=floorAt(state);
  const rate=near ? 2 : 3;
  const candidates=population.cells.filter(([x,y]) =>
    distance(x,y,state.x,state.y)>=rate
    && !population.symbols.some(enemy=>distance(x,y,enemy.x,enemy.y)<2)
    && (!near || distance(x,y,...near)<=2));
  if (!candidates.length) return false;
  const [x,y]=choose(candidates,rng);
  const icon=choose(population.pool,rng);
  population.symbols.push({ id:'wild-'+population.next++,icon,x,y });
  return true;
}

export function createPopulation(state,rng=Math.random) {
  const floor=floorAt(state);
  const safe=protectedCells(floor);
  const population={
    symbols:[],cooldowns:[],next:1,pool:poolFor(floor),
    cells:reachableCells(state).filter(([x,y])=>distance(x,y,...floor.camp)>3 &&
      !safe.some(([a,b])=>a===x && b===y)),
    safe,
  };
  if (floor.boss && !state.cleared.includes(floor.boss.id)) {
    const [x,y]=floor.boss.at;
    population.symbols.push({ id:floor.boss.id,icon:floor.boss.icon,x,y,boss:floor.boss });
  }
  if (!add(population,state,rng,floor.hunt)) add(population,state,rng);
  for (let i=1; i<floor.density; i++) add(population,state,rng);
  return population;
}

export function enemyAt(population,x,y,now) {
  return population.symbols.find(enemy=>enemy.x===x && enemy.y===y && !(enemy.calmUntil>now));
}

export function advancePopulation(population,state,now,rng=Math.random) {
  const waiting=[];
  for (const cooldown of population.cooldowns) {
    if (now < cooldown || !add(population,state,rng)) waiting.push(cooldown);
  }
  population.cooldowns=waiting;
  const floor=floorAt(state);
  for (const enemy of population.symbols) {
    if (enemy.boss || enemy.calmUntil>now || rng()<.26) continue;
    const next=directions.map(([dx,dy])=>[enemy.x+dx,enemy.y+dy]).filter(([x,y])=>
      walkable(state,x,y) && distance(x,y,...floor.camp)>3
      && !population.safe.some(([sx,sy])=>sx===x && sy===y)
      && !population.symbols.some(other=>other.x===x && other.y===y));
    if (!next.length) continue;
    const near=distance(enemy.x,enemy.y,state.x,state.y)<=3;
    const approaching=near ? next.filter(([x,y])=>distance(x,y,state.x,state.y)<distance(enemy.x,enemy.y,state.x,state.y)) : [];
    [enemy.x,enemy.y]=choose(approaching.length && rng()<.67 ? approaching : next,rng);
    if (enemy.x===state.x && enemy.y===state.y) return enemy;
  }
  return null;
}

export function describeEncounter(symbol,state,rng=Math.random) {
  if (symbol.boss) return symbol.boss;
  const floor=floorAt(state);
  const [min,max]=floor.packs;
  const count=min+Math.floor(rng()*(max-min+1));
  const foes=[symbol.icon, ...Array.from({length:count-1},()=>choose(poolFor(floor),rng))];
  return {
    id:symbol.id, name:count===1 ? units[symbol.icon].name : units[symbol.icon].name+'の群れ',
    foes, level:floor.level, repeatable:true, xp:6+count*(4+floor.level*2), coins:count*(4+floor.level),
    recruit:choose(foes,rng),
  };
}

export function removeSymbol(population,symbol,now) {
  population.symbols=population.symbols.filter(enemy=>enemy!==symbol);
  if (!symbol.boss) population.cooldowns.push(now+respawnDelay);
}
