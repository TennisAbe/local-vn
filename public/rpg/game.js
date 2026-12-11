import { createAudio } from './audio.js';
import { moves, shop, units } from './data.js';
import { monsterFamilies } from './bestiary.js';
import { columns, rows, floorAt, floorKey, stages } from './dungeons.js';
import { advancePopulation, createPopulation, describeEncounter, enemyAt, removeSymbol } from './encounters.js';
import {
  actionTargets, actions, editParty, finishBattle, learned, living, nextLevel, partyLimit, recruit,
  rest, restore, result, saveKey, startBattle, stats, takeAction, turnQueue,
} from './rules.js';
import { drawWorld, shortestPath, tile, tileAt, viewColumns, viewRows, walkable } from './world.js';

const $ = id => document.getElementById(id);
const wait = millis => new Promise(resolve => setTimeout(resolve, millis));
const asset = file => '/rpg/assets/' + file + '.webp';
const dialog = $('game-dialog');
const audioDialog = $('audio-dialog');
const audio = createAudio();
const menuOpen = () => dialog.open || audioDialog.open;

for (const input of ['click','keydown']) document.addEventListener(input,audio.unlock,true);
document.addEventListener('visibilitychange',audio.visibility);

function syncAudioControls() {
  const { music, effects, muted } = audio.settings();
  $('music-volume').value = music;
  $('effect-volume').value = effects;
  $('music-value').textContent = music + '%';
  $('effect-value').textContent = effects + '%';
  $('audio-mute').checked = muted;
}

$('audio-settings').addEventListener('click', () => {
  syncAudioControls();
  audioDialog.showModal();
});
$('audio-close').addEventListener('click', () => audioDialog.close());
audioDialog.addEventListener('input', () => {
  audio.update({ music: $('music-volume').valueAsNumber, effects: $('effect-volume').valueAsNumber,
    muted: $('audio-mute').checked });
  syncAudioControls();
});
let stored;
try { stored = localStorage.getItem(saveKey); } catch {}
const state = restore(stored);
if (!walkable(state,state.x,state.y)) [state.x,state.y]=floorAt(state).camp;
const images={};
const floors=new Map();
const fieldSprite = new Image();
fieldSprite.src = asset(units.mikado.sprite + '-walk');
const stepDuration = 185;

function imageFor(id) {
  if (!images[id]) {
    const unit=units[id];
    const image=new Image();
    image.src=asset(unit.sprite+(unit.wild?'':'-idle'));
    images[id]=image;
  }
  return images[id];
}

function population() {
  const key=floorKey(state.stage,state.floor);
  if (!floors.has(key)) floors.set(key,createPopulation(state));
  return floors.get(key);
}

function paintField(time) {
  const { x,y } = state;
  const progress = travel ? Math.min(Math.max(0,(time-travel.started)/stepDuration),1) : 0;
  drawWorld($('map'),state,time,imageFor,population().symbols,fieldSprite,{
    x: x + (travel?.dx ?? 0) * progress,
    y: y + (travel?.dy ?? 0) * progress,
    facing,
    frame: progress >= .18 && progress < .86 ? stride : 0,
  });
}

let engagedSymbol;
let walking = false;
let facing = 'right';
let stride = 2;
let travel;
let nextDirection;
let active;
let beforeBattle;
let commands = {};
let orderIndex = 0;
let picked;
let resolving = false;
let encounterSummary;
let announcements = [];

function save(explicit = false) {
  try {
    localStorage.setItem(saveKey, JSON.stringify(state));
    if (explicit) fieldMessage('冒険の記録を保存しました。');
  } catch {
    fieldMessage('このブラウザでは冒険の記録を保存できません。');
  }
}

function fieldMessage(text) {
  $('field-message').textContent = text;
}

function meter(value, max, kind = 'hp') {
  const percentage = Math.round(100 * value / max);
  return `<div class="gauge ${kind}" aria-hidden="true"><i style="width:${percentage}%"></i></div>`;
}

function sprite(id, side = 'allies') {
  const unit = units[id];
  if (unit.wild) return `<img class="monster ${side === 'allies' ? 'friendly' : ''}" src="${asset(unit.sprite)}" alt="">`;
  const base = unit.sprite;
  return `<span class="sprite ally" aria-hidden="true" style="--idle:url(${asset(base + '-idle')});--attack:url(${asset(base + '-attack')});--hit:url(${asset(base + '-hit')})"></span>`;
}

function renderField() {
  audio.track(state.stage === 'ruin' ? 'ruins' : 'forest');
  $('location').textContent = stages[state.stage].name + ' ' + state.floor + 'F';
  $('field-position').textContent = floorAt(state).name + (state.cleared.includes('eclipse') ? ' ・ 遠征完了' : '');
  $('objective').textContent = state.cleared.includes('eclipse') ? '星蝕の番人を倒し、遠征を終えた。' : floorAt(state).landmark;
  $('coins').textContent = state.coins + ' G';
  $('party-count').textContent = state.party.length + ' / ' + partyLimit;
  $('party').innerHTML = state.party.map(id => {
    const member = state.members[id];
    const max = stats(id, member.level);
    return `<article class="member">
      <div class="member-portrait">${sprite(id)}</div>
      <div class="member-info">
        <div class="member-line"><b>${units[id].name}</b><small>Lv.${member.level}</small></div>
        <div class="resource"><span>HP</span>${meter(member.hp,max.hp)}<span>${member.hp}/${max.hp}</span></div>
        <div class="resource"><span>MP</span>${meter(member.mp,max.mp,'mp')}<span>${member.mp}/${max.mp}</span></div>
      </div>
    </article>`;
  }).join('');
  paintField(performance.now());
}

function animate(time) {
  if (!active && !document.hidden) paintField(time);
  if (travel) requestAnimationFrame(animate);
  else setTimeout(() => requestAnimationFrame(animate), 38);
}
requestAnimationFrame(animate);
setInterval(() => {
  if (active || menuOpen() || document.hidden) return;
  const time=performance.now();
  const enemy=advancePopulation(population(),state,time);
  if (enemy) startContact(enemy,[state.x,state.y]);
},760);

function open(title, content) {
  $('dialog-title').textContent = title;
  $('dialog-content').innerHTML = content;
  if (!dialog.open) dialog.showModal();
}

function showFormation() {
  const roster = Object.entries(state.members);
  open('パーティ編成', `<p class="dialog-note">編成中 ${state.party.length} / ${partyLimit}</p>${roster.map(([id, member]) => {
    const inParty = state.party.includes(id);
    const skills = learned(id, member.level).map(skill => moves[skill].name).join(' ・ ') || '通常攻撃';
    const xp = nextLevel(member.level);
    const disabled = inParty ? state.party.length === 1
      : state.party.length >= partyLimit || member.hp === 0;
    return `<div class="dialog-line"><div><b>${units[id].name}</b> <small>Lv.${member.level} · ${xp ? `${member.xp}/${xp} EXP` : '最高レベル'}</small>
      <p class="dialog-note">${skills}</p></div>
      <button type="button" data-roster="${id}" ${disabled ? 'disabled' : ''}>${inParty ? '外す' : '加える'}</button></div>`;
  }).join('')}`);
}

function showInventory(item) {
  open('道具袋', `<p class="dialog-note">星摘み草はHPを26、月のしずくはMPを10回復します。</p>
    ${Object.entries(shop).map(([id, entry]) => `<div class="dialog-line"><div><b>${entry.name}</b> <small>× ${state.items[id]}</small></div>
      <button type="button" data-item="${id}" ${state.items[id] ? '' : 'disabled'}>使う相手を選ぶ</button></div>`).join('')}
    ${item ? `<p>${shop[item].name}を使う相手</p><div class="dialog-buttons">${state.party.map(id => {
      const member = state.members[id];
      const field = item === 'herb' ? 'hp' : 'mp';
      return `<button type="button" data-use="${item}" data-member="${id}"
        ${member.hp === 0 || member[field] >= stats(id,member.level)[field] ? 'disabled' : ''}>${units[id].name}</button>`;
    }).join('')}</div>` : ''}`);
}

function showCamp() {
  open('野営地', `<p class="dialog-note">全員のHPとMPを回復できます。所持金 ${state.coins} G</p>
    <div class="dialog-buttons"><button class="primary" type="button" data-rest>休む（無料）</button></div>
    ${Object.entries(shop).map(([id, entry]) => `<div class="dialog-line"><div><b>${entry.name}</b> <small>所持 ${state.items[id]}</small></div>
      <button type="button" data-buy="${id}" ${state.coins >= entry.price ? '' : 'disabled'}>${entry.price} G で買う</button></div>`).join('')}`);
}

const elements={fire:'炎',water:'水・氷',wind:'風',earth:'土',light:'光・雷',dark:'闇'};
function showBestiary(selection=0) {
  const current=monsterFamilies[selection] ?? monsterFamilies[0];
  const count=monsterFamilies.reduce((total,family)=>total+family.designs.length,0);
  open('魔物図鑑',`<label class="catalog-filter">系統 <select id="monster-family">
    ${monsterFamilies.map((family,index)=>`<option value="${index}" ${family===current?'selected':''}>${family.name}</option>`).join('')}
    </select> ${count}種</label>
    <div class="catalog-list">${current.designs.map(({key,name})=>`<article class="catalog-entry">
      <img src="${asset(key)}" alt="" loading="lazy"><b>${name}</b><p><small>弱点 ${elements[units[key].weak]}</small></p>
    </article>`).join('')}</div>`);
}
$('bestiary').addEventListener('click',()=>showBestiary());
$('dialog-content').addEventListener('change',event=>{
  if (event.target.id==='monster-family') {
    showBestiary(Number(event.target.value));
    $('monster-family').focus();
  }
});

function same([x,y], ax, ay) { return x === ax && y === ay; }

function startContact(symbol,previous) {
  travel = undefined;
  beforeBattle=previous;
  engagedSymbol=symbol;
  begin(describeEncounter(symbol,state));
}

async function step(x,y) {
  if (active || menuOpen()) return false;
  const previous=[state.x,state.y];
  const dx=x-state.x;
  const dy=y-state.y;
  facing=dx<0 ? 'left' : dx>0 ? 'right' : dy<0 ? 'up' : 'down';
  if (!walkable(state,x,y)) return false;
  const motion={dx,dy,started:performance.now()};
  travel=motion;
  stride=3-stride;
  await wait(stepDuration);
  if (travel!==motion) return false;
  travel=undefined;
  if (menuOpen()) return false;
  [state.x,state.y]=[x,y];
  const layout=floorAt(state);
  const threat=enemyAt(population(),x,y,performance.now());
  if (threat) {
    startContact(threat,previous);
    return false;
  }
  const exit=layout.exits.find(candidate=>same(candidate.at,x,y));
  if (exit) {
    if (exit.needs && !state.cleared.includes(exit.needs)) {
      fieldMessage('森の門番を倒すと、この門を通れます。');
    } else {
      state.stage=exit.stage ?? state.stage;
      state.floor=exit.floor;
      [state.x,state.y]=exit.arrival;
      void audio.play('steps');
      fieldMessage(stages[state.stage].name+' '+state.floor+'F「'+floorAt(state).name+'」に着きました。');
      renderField();
      save();
      return false;
    }
  }
  const key=floorKey(state.stage,state.floor);
  if (same(layout.chest.at,x,y) && !state.opened.includes(key)) {
    state.opened.push(key);
    void audio.play('treasure');
    state.items[layout.chest.item]+=1;
    state.coins+=layout.chest.coins;
    fieldMessage('宝箱から'+shop[layout.chest.item].name+'と '+layout.chest.coins+' G を手に入れた。');
    renderField();
  }
  if (same(layout.camp,x,y)) fieldMessage('野営地に着きました。「野営地」から休息や買い物ができます。');
  save();
  return true;
}

async function moveBy(dx,dy) {
  if (walking || active || menuOpen()) return;
  if (travel) {
    nextDirection=[dx,dy];
    return;
  }
  let direction=[dx,dy];
  while (direction) {
    nextDirection=undefined;
    if (!await step(state.x+direction[0],state.y+direction[1])) break;
    direction=nextDirection;
  }
  nextDirection=undefined;
}

async function walkTo(x, y) {
  if (travel || walking || active || menuOpen()) return;
  const route = shortestPath(state,state.x,state.y,x,y);
  walking = true;
  try {
    for (const [cx,cy] of route) {
      if (!await step(cx,cy)) break;
    }
  } finally { walking = false; }
}

function begin(encounter) {
  active = startBattle(state, encounter);
  audio.track(encounter.boss ? 'boss' : 'battle');
  void audio.play('encounter');
  encounterSummary = null;
  commands = {};
  orderIndex = 0;
  picked = null;
  resolving = false;
  announcements = [];
  $('combat').hidden = false;
  $('expedition').hidden = true;
  $('save').disabled = true;
  $('enemy-group').textContent = encounter.name;
  battleNotice(encounter.name + 'が行く手をふさいだ。');
  renderBattle();
  $('combat').scrollIntoView({ block: 'nearest' });
}

function battleNotice(text) {
  $('battle-message').textContent = text;
  announcements.unshift(text);
  $('battle-history').replaceChildren(...announcements.slice(1,4).map(line => {
    const node = document.createElement('li');
    node.textContent = line;
    return node;
  }));
}

function renderFighters(side) {
  const current = !resolving ? living(active.allies)[orderIndex]?.key : null;
  $(side).innerHTML = active[side].map(person => `<article data-fighter="${person.key}"
    class="fighter${person.hp === 0 ? ' dead' : ''}${current === person.key ? ' current' : ''}">
    ${sprite(person.type,side)}
    <div class="label"><b>${person.name}</b>${meter(person.hp,person.maxHp)}
      <small>HP ${person.hp}/${person.maxHp}${side === 'allies' ? ' ・ MP ' + person.mp : ''}</small>
    </div></article>`).join('');
}

function renderOrders() {
  const team = living(active.allies);
  const current = team[orderIndex];
  $('round').textContent = '第 ' + active.round + ' ラウンド';
  $('ordered').textContent = orderIndex + ' / ' + team.length;
  $('order-title').textContent = current ? current.name + 'の行動' : '行動を選びました';
  $('commands').innerHTML = current ? actions(current, active).map(id => {
    const move = moves[id];
    return `<button type="button" data-command="${id}" aria-pressed="${picked === id}" ${move.cost > current.mp ? 'disabled' : ''}>
      ${move.name}${move.cost ? `<small>MP ${move.cost}</small>` : move.item ? `<small>残り ${active.items[move.item]}</small>` : ''}
    </button>`;
  }).join('') : '';
  $('targets').innerHTML = current && picked ? actionTargets(active, current, picked).map((target,index,all) =>
    `<button type="button" data-target="${target.key}">${target.name}${all.filter(p => p.name === target.name).length > 1 ? ' ' + (index+1) : ''}</button>`).join('') : '';
  if (!current && orderIndex) $('targets').innerHTML = '<button type="button" data-order-back>最後の指示を変更</button>';
  $('fight').disabled = orderIndex !== team.length || resolving;
  $('basic').disabled = resolving;
  $('retreat').disabled = resolving;
  $('orders').hidden = resolving;
}

function renderBattle() {
  renderFighters('allies');
  renderFighters('enemies');
  renderOrders();
}

function commitCommand(id, target) {
  const member = living(active.allies)[orderIndex];
  if (!member) return;
  commands[member.key] = { id, target };
  orderIndex += 1;
  picked = null;
  renderBattle();
}

function cue(person, motion, hit) {
  const fighter = $(person.side).querySelector(`[data-fighter="${person.key}"]`);
  const art = fighter?.querySelector('.sprite,.monster');
  if (!art) return;
  art.dataset.motion = motion;
  art.style.animation = 'none';
  void art.offsetWidth;
  art.style.animation = '';
  if (hit) {
    const label = document.createElement('span');
    label.className = 'damage' + (hit.heal ? ' heal' : '');
    label.textContent = (hit.heal ? '+' : '−') + hit.amount;
    fighter.append(label);
  }
}

async function round() {
  if (!active || resolving || orderIndex !== living(active.allies).length) return;
  resolving = true;
  renderBattle();
  for (const turn of turnQueue(active,commands)) {
    const event = takeAction(active, turn);
    if (!event) continue;
    battleNotice(event.text);
    const guarding = event.move.target === 'self';
    if (guarding) void audio.play('guard');
    else {
      cue(event.person,'attack');
      if (!event.hits[0]?.heal) void audio.play(event.move.element ? 'cast' : 'slash');
    }
    await wait(150);
    if (event.hits.length) {
      const sound = event.hits[0].heal ? 'heal' : event.hits.some(hit => hit.weak) ? 'weak' : 'hit';
      void audio.play(sound);
    }
    for (const hit of event.hits) cue(hit.victim, hit.heal ? 'idle' : 'hit', hit);
    if (event.hits.length) {
      battleNotice(event.hits.map(hit => hit.heal ? `${hit.victim.name}の${hit.field.toUpperCase()} +${hit.amount}`
        : `${hit.victim.name}に ${hit.amount} ダメージ${hit.weak ? '（弱点）' : ''}${hit.defeated ? '、撃破' : ''}`).join(' ・ '));
    }
    await wait(600);
    renderFighters('allies');
    renderFighters('enemies');
    if (result(active)) break;
  }
  if (result(active)) {
    conclude();
  } else {
    active.round += 1;
    resolving = false;
    orderIndex = 0;
    commands = {};
    picked = null;
    renderBattle();
  }
}

function conclude() {
  if (audioDialog.open) audioDialog.close();
  encounterSummary = finishBattle(state,active);
  audio.track(null);
  void audio.play(encounterSummary.outcome === 'loss' ? 'defeat' : 'victory');
  if (encounterSummary.outcome === 'win') removeSymbol(population(),engagedSymbol,performance.now());
  save();
  $('retreat').disabled = true;
  if (encounterSummary.outcome === 'loss') {
    open('野営地に戻った', '<p>一行は敗れ、所持金の一部を落としました。野営地で回復しました。</p><button class="primary" type="button" data-continue>探索に戻る</button>');
    return;
  }
  const { xp, coins, growth, unlocks, offer } = encounterSummary;
  const title = active.encounter.id === 'eclipse' ? '遠征完了' : '勝利';
  const unlocked = unlocks.length ? `<p>${unlocks.map(id => units[id].name).join('、')}が控えに加わった。</p>` : '';
  const offerButton = offer ? `<button type="button" data-recruit="${offer}">${units[offer].name}を仲間に迎える</button>` : '';
  open(title, `<p>経験値 +${xp} ・ ${coins} G 獲得</p>
    ${growth.map(({ id, level, skills }) => `<div class="growth">${units[id].name}が Lv.${level} になった。
      ${skills.length ? `<p>新しい技「${skills.map(skill => moves[skill].name).join('」「')}」を習得。</p>` : ''}</div>`).join('')}
    ${unlocked}<div class="dialog-buttons">${offerButton}<button class="primary" type="button" data-continue>探索に戻る</button></div>`);
}

function exitBattle(message) {
  const outcome = encounterSummary?.outcome;
  active = null;
  engagedSymbol = null;
  encounterSummary = null;
  resolving = false;
  $('combat').hidden = true;
  $('expedition').hidden = false;
  $('save').disabled = false;
  fieldMessage(message ?? (outcome === 'win' ? '一行は探索を再開した。' : '野営地で体勢を立て直しました。'));
  renderField();
  save();
}

$('orders').addEventListener('click', event => {
  const button = event.target.closest('button:not(:disabled)');
  if (!button || !active || resolving) return;
  const { command, target, orderBack } = button.dataset;
  if (orderBack !== undefined) {
    orderIndex -= 1;
    delete commands[living(active.allies)[orderIndex].key];
    renderBattle();
  }
  if (command) {
    const shape = moves[command].target;
    if (['self','allies','enemies'].includes(shape)) commitCommand(command);
    else { picked = command; renderOrders(); }
  }
  if (target && picked) commitCommand(picked,target);
});
$('basic').addEventListener('click', () => {
  for (const person of living(active.allies)) commands[person.key] = { id: 'strike' };
  orderIndex = living(active.allies).length;
  picked = null;
  renderBattle();
});
$('fight').addEventListener('click', round);
$('retreat').addEventListener('click', () => {
  if (!active || resolving || active.encounter.boss) {
    if (active?.encounter.boss) battleNotice('門番との戦いでは退却できません。');
    return;
  }
  for (const { type, hp, mp } of active.allies) Object.assign(state.members[type], { hp, mp });
  state.items = { ...active.items };
  [state.x,state.y] = beforeBattle;
  engagedSymbol.calmUntil = performance.now()+4700;
  exitBattle('一行は敵から距離を取った。');
});
$('map').addEventListener('click',event=>{
  const canvas=$('map');
  const {left,top,width,height}=canvas.getBoundingClientRect();
  walkTo(...tileAt(canvas,state,(event.clientX-left)/width,(event.clientY-top)/height));
});
$('overview').addEventListener('click',()=>{
  const full=$('overview').getAttribute('aria-pressed')!=='true';
  $('overview').setAttribute('aria-pressed',String(full));
  $('overview').textContent=full?'近くを見る':'全体地図';
  $('map').width=(full?columns:viewColumns)*tile;
  $('map').height=(full?rows:viewRows)*tile;
  paintField(performance.now());
});
const direction = { ArrowLeft:[-1,0], a:[-1,0], ArrowRight:[1,0], d:[1,0],
  ArrowUp:[0,-1], w:[0,-1], ArrowDown:[0,1], s:[0,1] };
document.addEventListener('keydown', event => {
  const movement = direction[event.key];
  if (!movement || event.ctrlKey || event.metaKey || active || menuOpen() || walking) return;
  event.preventDefault();
  void moveBy(...movement);
});
document.querySelectorAll('[data-move]').forEach(button => button.addEventListener('click', () => {
  const [dx,dy] = button.dataset.move.split(',').map(Number);
  void moveBy(dx,dy);
}));
$('save').addEventListener('click', () => save(true));
$('formation').addEventListener('click', showFormation);
$('inventory').addEventListener('click', () => showInventory());
$('camp').addEventListener('click', async () => {
  const [x,y] = floorAt(state).camp;
  if (!same([x,y],state.x,state.y)) await walkTo(x,y);
  if (!active && same([x,y],state.x,state.y)) showCamp();
});
$('dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  if (active && encounterSummary) exitBattle();
});
$('dialog-content').addEventListener('click', event => {
  const button = event.target.closest('button:not(:disabled)');
  if (!button) return;
  const data = button.dataset;
  if (data.continue !== undefined) dialog.close();
  if (data.recruit && encounterSummary?.offer === data.recruit && recruit(state,data.recruit,active.encounter.level ?? 1)) {
    button.replaceWith(Object.assign(document.createElement('p'), { textContent: units[data.recruit].name + 'が控えに加わった。' }));
    encounterSummary.offer = null;
    void audio.play('treasure');
    save();
  }
  if (data.roster && editParty(state,data.roster)) {
    save(); renderField(); showFormation();
  }
  if (data.item) showInventory(data.item);
  if (data.use && state.items[data.use] > 0) {
    const member = state.members[data.member];
    const field = data.use === 'herb' ? 'hp' : 'mp';
    member[field] = Math.min(stats(data.member,member.level)[field],member[field]+moves[data.use].power);
    state.items[data.use] -= 1;
    void audio.play('heal');
    save(); renderField(); showInventory();
    fieldMessage(units[data.member].name + 'に' + shop[data.use].name + 'を使った。');
  }
  if (data.rest !== undefined) {
    rest(state); void audio.play('heal'); save(); renderField(); dialog.close(); fieldMessage('一行は野営地で休み、HPとMPが全回復した。');
  }
  if (data.buy && state.coins >= shop[data.buy].price) {
    state.coins -= shop[data.buy].price;
    state.items[data.buy] += 1;
    save(); renderField(); showCamp();
  }
});
renderField();
