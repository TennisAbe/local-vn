import { columns, rows, floorAt, floorKey, stages } from './dungeons.js';

export const tile = 24;
export const viewColumns = 21;
export const viewRows = 13;
export const directions = [[1,0],[-1,0],[0,1],[0,-1]];
const size = columns * rows;
const maps = new Map();
const reachable = new Map();
const index = (x,y) => y * columns + x;
const gridNoise = (x, y, n = 0) => ((Math.imul(x + n + 314, 116531) ^ Math.imul(y + 689, 3209913)) >>> 3) % 97;
const passable = new Set(['grass','road','bridge']);

function terrain(stage, floor, layout) {
  const tiles = Array(size).fill('forest');
  function paint(x, y, kind) {
    if (x > 0 && x < columns - 1 && y > 0 && y < rows - 1) tiles[index(x,y)] = kind;
  }
  function square(x1,y1,x2,y2,kind) {
    for (let y=y1; y<=y2; y++) for (let x=x1; x<=x2; x++) paint(x,y,kind);
  }
  const pattern = stage === 'wood' ? floor * 11 : floor * 17 + 7;
  for (let y=1; y<rows-1; y++) {
    for (let x=1; x<columns-1; x++) {
      if (gridNoise(x,y,pattern) >= 29) paint(x,y,'grass');
    }
  }
  for (const area of layout.water) square(...area,'water');
  function route(x,y) {
    for (let dy=-1; dy<=1; dy++) for (let dx=-1; dx<=1; dx++) {
      const xx=x+dx;
      const yy=y+dy;
      paint(xx,yy,tiles[index(xx,yy)] === 'water' || tiles[index(xx,yy)] === 'bridge' ? 'bridge' : 'road');
    }
  }
  for (const path of layout.road) {
    let [x,y]=path[0];
    route(x,y);
    for (const [goalX,goalY] of path.slice(1)) {
      while (x !== goalX) { x += Math.sign(goalX-x); route(x,y); }
      while (y !== goalY) { y += Math.sign(goalY-y); route(x,y); }
    }
  }
  for (const [x,y] of layout.rooms) {
    square(x-1,y-1,x+1,y+1,'road');
  }
  return tiles;
}

for (const [stage, entry] of Object.entries(stages)) {
  entry.floors.forEach((layout,i) => maps.set(floorKey(stage,i+1),terrain(stage,i+1,layout)));
}

export function walkable(state, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < columns && y >= 0 && y < rows
    && passable.has(maps.get(floorKey(state.stage,state.floor))?.[index(x,y)]);
}

function traverse(state, x, y, goal) {
  const parents = new Map([[index(x,y),null]]);
  const cells = [[x,y]];
  for (const [cx,cy] of cells) {
    const current=index(cx,cy);
    if (current === goal) break;
    for (const [dx,dy] of directions) {
      const nx=cx+dx;
      const ny=cy+dy;
      const next=index(nx,ny);
      if (!walkable(state,nx,ny) || parents.has(next)) continue;
      parents.set(next,current);
      cells.push([nx,ny]);
    }
  }
  return { parents,cells };
}

export function reachableCells(state) {
  const key=floorKey(state.stage,state.floor);
  if (!reachable.has(key)) reachable.set(key,traverse(state,...floorAt(state).camp).cells);
  return reachable.get(key);
}

export function shortestPath(state, x, y, goalX, goalY) {
  if (!walkable(state,goalX,goalY)) return [];
  const goal=index(goalX,goalY);
  const { parents }=traverse(state,x,y,goal);
  if (!parents.has(goal)) return [];
  const route=[];
  for (let p=goal; parents.get(p)!==null; p=parents.get(p)) route.unshift([p%columns,Math.floor(p/columns)]);
  return route;
}

export function camera(canvas, state) {
  const wide=canvas.width===columns*tile;
  return wide ? [0,0] : [
    Math.min(columns-viewColumns,Math.max(0,state.x-Math.floor(viewColumns/2))),
    Math.min(rows-viewRows,Math.max(0,state.y-Math.floor(viewRows/2))),
  ];
}

export function tileAt(canvas, state, fractionX, fractionY) {
  const [x,y]=camera(canvas,state);
  return [x+Math.floor(fractionX*canvas.width/tile),y+Math.floor(fractionY*canvas.height/tile)];
}

const scenes = {
  wood: { grass: ['#263e38','#2b443b','#274039'], leaf: ['#132b2b','#1c372e','#254b3b','#38604a'],
    road: ['#4c5145','#515646','#575949'], detail: '#656450', water: ['#18383e','#1a3d43','#235257'], flower: '#bba56f' },
  ruin: { grass: ['#393742','#3e3b46','#3b3844'], leaf: ['#201e2b','#292936','#393849','#4c4556'],
    road: ['#514851','#594c53','#554b53'], detail: '#76616b', water: ['#2c263c','#342842','#443152'], flower: '#d28b74' },
};
const backdrop = new Map();
const ink = (ctx, color, x, y, w, h) => { ctx.fillStyle = color; ctx.fillRect(x,y,w,h); };

function tree(ctx, x, y, colors, n) {
  const shift = n % 4;
  ink(ctx, '#141c24', x + 4, y + 15, 18, 7);
  ink(ctx, '#3b3930', x + 10, y + 10, 4, 13);
  ink(ctx, colors[0], x + 1, y + 6, 22, 11);
  ink(ctx, colors[0], x + 5, y + 2, 15, 18);
  ink(ctx, colors[1], x + 3, y + 6, 17, 9);
  ink(ctx, colors[2], x + 6, y + 3, 12, 10);
  ink(ctx, colors[3], x + 6 + shift, y + 3, 8, 4);
  ink(ctx, colors[2], x + 3, y + 8, 7, 4);
  ink(ctx, colors[1], x + 15, y + 12, 7, 4);
  if (n % 3 === 0) ink(ctx, '#b5845b', x + 16, y + 10, 2, 2);
}

function ground(state) {
  const { stage, floor }=state;
  const key=floorKey(stage,floor);
  if (backdrop.has(key)) return backdrop.get(key);
  const image = document.createElement('canvas');
  image.width = columns * tile;
  image.height = rows * tile;
  const ctx = image.getContext('2d');
  const colors = scenes[stage];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const xx = x * tile;
      const yy = y * tile;
      const n = gridNoise(x,y,floor*13);
      const kind = maps.get(key)[index(x,y)];
      ink(ctx, colors.grass[n % 3], xx, yy, tile, tile);
      if (kind === 'forest') {
        tree(ctx, xx, yy, colors.leaf, n);
      } else if (kind === 'water') {
        ink(ctx, colors.water[n % 2], xx, yy, tile, tile);
        for (let i = 0; i < 4; i++) ink(ctx, colors.water[2], xx + (n + i * 9) % 15, yy + 3 + i * 5, 3 + i, 1);
      } else if (kind === 'bridge') {
        ink(ctx, '#705745', xx, yy, tile, tile);
        for (let i = 0; i < 6; i++) {
          ink(ctx, '#463d39', xx + i * 4, yy, 1, tile);
          ink(ctx, '#9a7753', xx + i * 4 + 1, yy + (n + i * 3) % 15, 1, 6);
        }
      } else if (kind === 'road') {
        ink(ctx, colors.road[n % 3], xx, yy, tile, tile);
        for (let i = 0; i < 5; i++) ink(ctx, colors.detail, xx + (n + i * 13) % 20, yy + (n + i * 7) % 22, 2 + i % 3, 1);
      } else {
        for (let i = 0; i < 5; i++) {
          ink(ctx, colors.leaf[2 + i % 2], xx + (n + i * 9) % 21, yy + (n + i * 7) % 20, 2, 2);
        }
        if (n % 7 === 0) ink(ctx, colors.flower, xx + 12, yy + 14, 2, 2);
      }
    }
  }
  backdrop.set(key, image);
  return image;
}

function mark(ctx, position, label, color, offset = 0) {
  const [x,y] = position.map(value => value * tile + tile / 2);
  ink(ctx, '#10151ddc', x - 6, y - 16 + offset, 12, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 11px system-ui';
  ctx.fillStyle = color;
  ctx.fillText(label, x, y - 9 + offset);
}

function sceneObjects(ctx, state, time, imageFor, symbols) {
  const { camp, chest, exits } = floorAt(state);
  const [cx, cy] = camp.map(n => n * tile);
  ink(ctx, '#27282a', cx + 3, cy + 9, 17, 12);
  ink(ctx, '#a48a63', cx + 6, cy + 5, 12, 13);
  ink(ctx, '#e1bc81', cx + 10, cy + 3, 4, 6);
  ink(ctx, '#473847', cx + 10, cy + 11, 5, 8);
  mark(ctx, camp, '⌂', '#f0c982');

  const [tx, ty] = chest.at.map(n => n * tile);
  const opened = state.opened.includes(floorKey(state.stage,state.floor));
  ink(ctx, '#30242e', tx + 4, ty + 10, 17, 10);
  ink(ctx, opened ? '#695d50' : '#b19962', tx + 5, ty + 7, 15, 9);
  ink(ctx, '#5a4438', tx + 5, ty + 12, 15, 2);
  if (!opened) ink(ctx, '#ffe0a0', tx + 11, ty + 10, 3, 5);

  for (const exit of exits) {
    const [x,y]=exit.at.map(n=>n*tile);
    const unlocked=!exit.needs || state.cleared.includes(exit.needs);
    ink(ctx,'#30283b',x+1,y+7,22,14);
    ink(ctx,'#9f8077',x+2,y+5,4,14);
    ink(ctx,'#9f8077',x+18,y+5,4,14);
    ink(ctx,'#b69583',x+5,y+2,14,4);
    ink(ctx,unlocked?'#68ada3':'#514455',x+8,y+8,8,11);
    mark(ctx,exit.at,exit.stage?'↗':exit.floor>state.floor?'↓':'↑',unlocked?'#a6f6d1':'#edd1a5');
  }

  for (const enemy of symbols) {
    const position=[enemy.x,enemy.y];
    const [x,y]=position.map(n=>n*tile);
    const bob=Math.round(Math.sin(time/255+x)*2);
    if (enemy.boss) ink(ctx,'#9c694f78',x,y+19,24,5);
    ink(ctx,'#17202baf',x+3,y+18,22,5);
    const sprite=imageFor(enemy.icon);
    if (sprite?.complete && sprite.naturalWidth) ctx.drawImage(sprite,x-6,y-8+bob,35,33);
    else ink(ctx,'#c67969',x+7,y+7+bob,12,13);
    mark(ctx,position,enemy.boss?'◆':'!',enemy.boss?'#edc889':'#ffaba1',bob-4);
  }
}

const walkRow = { down: 0, right: 1, left: 1, up: 2 };
const walkCell = 112;
const walkSize = 40;

export function drawWorld(canvas, state, time, imageFor, symbols, hero, pose) {
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const [left,top]=camera(canvas,pose).map(value=>Math.round(value*tile));
  ctx.save();
  ctx.translate(-left,-top);
  ctx.drawImage(ground(state),0,0);
  sceneObjects(ctx,state,time,imageFor,symbols);
  ctx.restore();
  const border = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height / 3,
    canvas.width / 2, canvas.height / 2, canvas.width * .57);
  border.addColorStop(0, 'transparent');
  border.addColorStop(1, '#0c111cb0');
  ctx.fillStyle = border;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const x = Math.round(pose.x * tile) - left;
  const y = Math.round(pose.y * tile) - top;
  ink(ctx, '#111824c9', x + 4, y + 19, 16, 5);
  if (hero.complete && hero.naturalWidth) {
    ctx.save();
    ctx.translate(x + tile / 2, y + tile);
    if (pose.facing === 'left') ctx.scale(-1,1);
    ctx.drawImage(hero, pose.frame * walkCell, walkRow[pose.facing] * walkCell, walkCell, walkCell,
      -walkSize / 2, -walkSize + 2, walkSize, walkSize);
    ctx.restore();
  } else {
    const idle = imageFor('mikado');
    if (idle?.complete && idle.naturalWidth) ctx.drawImage(idle, 0, 0, 224, 184, x - 5, y - 12, 37, 35);
  }
}
