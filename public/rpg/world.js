import { stages } from './data.js';

export const columns = 27;
export const rows = 17;
export const tile = 24;
const size = columns * rows;
const maps = {};
const index = (x, y) => y * columns + x;
const gridNoise = (x, y, n = 0) => ((Math.imul(x + n + 314, 116531) ^ Math.imul(y + 689, 3209913)) >>> 3) % 97;
const directions = [[1,0], [-1,0], [0,1], [0,-1]];

function terrain(stage) {
  const tiles = Array(size).fill('grass');
  function rectangle(x1, y1, x2, y2, kind) {
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) tiles[index(x, y)] = kind;
  }
  rectangle(0, 0, 26, 0, 'forest');
  rectangle(0, 16, 26, 16, 'forest');
  rectangle(0, 1, 0, 15, 'forest');
  rectangle(26, 1, 26, 15, 'forest');
  for (let y = 1; y < 16; y++) {
    for (let x = 1; x < 26; x++) {
      if (gridNoise(x, y) < 15) tiles[index(x, y)] = 'forest';
    }
  }
  if (stage === 'wood') {
    rectangle(14, 1, 15, 15, 'water');
    rectangle(1, 7, 13, 9, 'road');
    rectangle(16, 7, 25, 9, 'road');
    rectangle(14, 7, 15, 9, 'bridge');
    rectangle(7, 5, 9, 7, 'road');
    rectangle(18, 5, 20, 7, 'road');
    rectangle(5, 10, 8, 12, 'grass');
  } else {
    rectangle(1, 7, 25, 9, 'road');
    rectangle(16, 8, 18, 12, 'road');
    rectangle(17, 5, 19, 7, 'road');
    rectangle(10, 1, 12, 6, 'water');
    rectangle(20, 10, 23, 13, 'water');
    rectangle(3, 3, 6, 6, 'grass');
  }
  return tiles;
}

for (const stage of Object.keys(stages)) maps[stage] = terrain(stage);

export function walkable(stage, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < columns && y >= 0 && y < rows
    && ['grass','road','bridge'].includes(maps[stage]?.[index(x, y)]);
}

export function shortestPath(stage, x, y, goalX, goalY) {
  if (!walkable(stage, goalX, goalY)) return [];
  const origin = index(x, y);
  const goal = index(goalX, goalY);
  const parents = new Map([[origin, null]]);
  const queue = [[x, y]];
  for (const [cx, cy] of queue) {
    const current = index(cx, cy);
    if (current === goal) {
      const route = [];
      for (let step = goal; step !== origin; step = parents.get(step)) route.unshift([step % columns, Math.floor(step / columns)]);
      return route;
    }
    for (const [dx, dy] of directions) {
      const nx = cx + dx;
      const ny = cy + dy;
      const next = index(nx, ny);
      if (!walkable(stage, nx, ny) || parents.has(next)) continue;
      parents.set(next, current);
      queue.push([nx, ny]);
    }
  }
  return [];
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

function ground(stage) {
  if (backdrop.has(stage)) return backdrop.get(stage);
  const image = document.createElement('canvas');
  image.width = columns * tile;
  image.height = rows * tile;
  const ctx = image.getContext('2d');
  const colors = scenes[stage];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const xx = x * tile;
      const yy = y * tile;
      const n = gridNoise(x, y);
      const kind = maps[stage][index(x, y)];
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
  backdrop.set(stage, image);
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

function sceneObjects(ctx, state, time, images) {
  const { camp, chest, encounters, portal } = stages[state.stage];
  const [cx, cy] = camp.map(n => n * tile);
  ink(ctx, '#27282a', cx + 3, cy + 9, 17, 12);
  ink(ctx, '#a48a63', cx + 6, cy + 5, 12, 13);
  ink(ctx, '#e1bc81', cx + 10, cy + 3, 4, 6);
  ink(ctx, '#473847', cx + 10, cy + 11, 5, 8);
  mark(ctx, camp, '⌂', '#f0c982');

  const [tx, ty] = chest.at.map(n => n * tile);
  const opened = state.opened.includes(state.stage);
  ink(ctx, '#30242e', tx + 4, ty + 10, 17, 10);
  ink(ctx, opened ? '#695d50' : '#b19962', tx + 5, ty + 7, 15, 9);
  ink(ctx, '#5a4438', tx + 5, ty + 12, 15, 2);
  if (!opened) ink(ctx, '#ffe0a0', tx + 11, ty + 10, 3, 5);

  const [px, py] = portal.at.map(n => n * tile);
  ink(ctx, '#30283b', px + 1, py + 7, 22, 14);
  ink(ctx, '#9f8077', px + 2, py + 5, 4, 14);
  ink(ctx, '#9f8077', px + 18, py + 5, 4, 14);
  ink(ctx, '#b69583', px + 5, py + 2, 14, 4);
  const unlocked = !portal.needs || state.cleared.includes(portal.needs);
  ink(ctx, unlocked ? '#68ada3' : '#514455', px + 8, py + 8, 8, 11);
  mark(ctx, portal.at, '↗', unlocked ? '#a6f6d1' : '#edd1a5');

  for (const enemy of encounters) {
    if (state.cleared.includes(enemy.id)) continue;
    const [x,y] = enemy.at.map(n => n * tile);
    const bob = Math.round(Math.sin(time / 255 + x) * 2);
    ink(ctx, '#17202baf', x + 3, y + 18, 22, 5);
    const sprite = images[enemy.icon];
    if (sprite?.complete && sprite.naturalWidth) ctx.drawImage(sprite, x - 6, y - 8 + bob, 35, 33);
    else ink(ctx, '#c67969', x + 7, y + 7 + bob, 12, 13);
    mark(ctx, enemy.at, enemy.boss ? '◆' : '!', enemy.boss ? '#edc889' : '#ffaba1', bob - 4);
  }
}

export function drawWorld(canvas, state, time, images) {
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(ground(state.stage), 0, 0);
  sceneObjects(ctx, state, time, images);
  const x = state.x * tile;
  const y = state.y * tile;
  ink(ctx, '#d4b87588', x + 1, y + 21, tile - 2, 2);
  ink(ctx, '#111824c9', x + 4, y + 18, 16, 5);
  const hero = images.mikado;
  if (hero?.complete && hero.naturalWidth) ctx.drawImage(hero, 0, 0, 224, 184, x - 5, y - 12, 37, 35);
  else {
    ink(ctx, '#e0e3ed', x + 8, y + 3, 8, 7);
    ink(ctx, '#7f89ac', x + 6, y + 10, 12, 10);
  }
  const border = ctx.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height / 3,
    canvas.width / 2, canvas.height / 2, canvas.width * .57);
  border.addColorStop(0, 'transparent');
  border.addColorStop(1, '#0c111cb0');
  ctx.fillStyle = border;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
