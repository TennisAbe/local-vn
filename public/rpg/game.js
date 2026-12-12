import { createAudio } from './audio.js';
import { elements, formationGroups, moveDescription, moves, shop, units } from './data.js';
import { statusInfo } from './battle-master.js';
import { monsterFamilies } from './bestiary.js';
import { columns, rows, finalBossId, floorAt, floorKey, stageAvailable, stageCleared, stageOrder, stages } from './dungeons.js';
import { advancePopulation, createPopulation, describeEncounter, enemyAt, removeSymbol } from './encounters.js';
import { homuraScenes, playHomuraSkill, preloadHomuraEffects } from './homura-animation.js';
import {
  actionTargets, actions, buyItem, commandIssue, commandOptions, editParty, enterDungeon, fieldItemTargets,
  fieldLeader, finishBattle, isGroup, learned, living, moveCost, moveToFront, nextLevel, partyLimit, recruit,
  resolveMove, rest, restore, result, saveKey, startBattle, stats,
  takeAction, turnQueue, useFieldItem,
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
const images=new Map();
const floors=new Map();
const stepDuration = 185;

function imageFor(id, motion='idle') {
  const unit=units[id];
  const name=unit.wild ? unit.sprite : unit.sprite+'-'+motion;
  if (!images.has(name)) {
    const image=new Image();
    image.src=asset(name);
    images.set(name,image);
  }
  return images.get(name);
}

function population() {
  const key=floorKey(state.stage,state.floor);
  if (!floors.has(key)) floors.set(key,createPopulation(state));
  return floors.get(key);
}

function fieldPosition(time) {
  const { x,y } = state;
  const progress = travel ? Math.min(Math.max(0,(time-travel.started)/stepDuration),1) : 0;
  return {
    x: x + (travel?.dx ?? 0) * progress,
    y: y + (travel?.dy ?? 0) * progress,
    progress,
  };
}

function paintField(time) {
  const {x,y,progress}=fieldPosition(time);
  drawWorld($('map'),state,time,imageFor,population().symbols,fieldLeader(state),{
    x,y,
    facing,
    frame: travel && (progress < .32 || progress >= .67) ? stride : 0,
  });
}

let engagedSymbol;
let walking;
let path = [];
const heldDirections = new Map();
let facing = 'right';
let stride = 2;
let travel;
let nextDirection;
let active;
let beforeBattle;
let commands = {};
let orderIndex = 0;
let picked;
let pickedTarget;
let browsingItems = false;
let resolving = false;
let encounterSummary;
let announcements = [];
let formationGroup = 'all';

function save(explicit = false) {
  try {
    localStorage.setItem(saveKey, JSON.stringify(state));
    if (explicit) fieldMessage('冒険の記録を保存しました。');
  } catch {
    fieldMessage('このブラウザでは冒険の記録を保存できません。');
  }
}

function fieldMessage(text) {
  const message = $(state.inPalace ? 'palace-message' : 'field-message');
  message.textContent = text;
  message.hidden = !text;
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

function renderPalace() {
  const completed=stageOrder.filter(id=>stageCleared(state,id)).length;
  $('expedition-progress').textContent='踏破 '+completed+' / '+stageOrder.length;
  $('stage-list').innerHTML=stageOrder.map((id,i)=>{
    const stage=stages[id];
    const cleared=stageCleared(state,id);
    const available=stageAvailable(state,id);
    const status=cleared ? '踏破済み' : available ? '' : stages[stageOrder[i-1]].name+'を踏破すると解放';
    const resume=state.stage===id && !cleared && (state.floor>1 || !same(stage.floors[0].camp,state.x,state.y));
    const label=resume ? '探索を再開' : '出発';
    return `<article class="stage-card ${available ? (cleared ? '' : 'is-next') : 'is-locked'}">
      <h3 id="dungeon-${id}">${stage.name}</h3><p>${stage.description}</p>
      <img src="${asset(units[stage.floors[0].monsters[0]].sprite)}" alt="" loading="lazy">
      <div class="stage-action"><span>推奨 Lv.${stage.level} ・ ${stage.floors.length}階層</span>
        ${status ? `<span>${status}</span>` : ''}
        ${available ? `<button type="button" data-dungeon="${id}" aria-labelledby="dungeon-${id} departure-${id}" id="departure-${id}">${label}</button>` : ''}</div>
    </article>`;
  }).join('');
}

function renderField() {
  const stage=stages[state.stage];
  const leader = fieldLeader(state);
  imageFor(leader,'walk');
  $('palace').hidden=!state.inPalace;
  $('dungeon-field').hidden=state.inPalace;
  $('camp').textContent=state.inPalace ? '休憩所' : '野営地';
  audio.track(state.inPalace || stage.theme==='forest' || stage.theme==='sky' ? 'forest' : 'ruins');
  if (state.inPalace) {
    renderPalace();
    $('objective').textContent=stageOrder.every(id=>stageCleared(state,id)) ? 'すべてのダンジョンを踏破した。' : 'ダンジョンの最深部にいるボスを倒すと、次の遠征先が開きます。';
  } else {
    $('location').textContent=stage.name+' '+state.floor+'F';
    $('field-position').textContent=floorAt(state).name+' ・ 推奨 Lv.'+stage.level+(stageCleared(state,state.stage)?' ・ 踏破済み':'');
    $('objective').textContent=stageCleared(state,state.stage) ? '踏破済み。探索を続けるか、オルタパレスへ戻れます。' : floorAt(state).landmark;
  }
  $('coins').textContent = state.coins + ' G';
  $('party-count').textContent = state.party.length + ' / ' + partyLimit;
  $('party').innerHTML = state.party.map(id => {
    const member = state.members[id];
    const max = stats(id, member.level);
    return `<article class="member">
      <div class="member-portrait">${sprite(id)}</div>
      <div class="member-info">
        <div class="member-line"><b>${units[id].name}</b><small>${id===leader ? '先頭 ・ ' : ''}Lv.${member.level}</small></div>
        <div class="resource"><span>HP</span>${meter(member.hp,max.hp)}<span>${member.hp}/${max.hp}</span></div>
        <div class="resource"><span>MP</span>${meter(member.mp,max.mp,'mp')}<span>${member.mp}/${max.mp}</span></div>
      </div>
    </article>`;
  }).join('');
  $('map').setAttribute('aria-label',units[leader].name+'が先頭のフィールド。矢印キー、WASD、移動ボタンまたはマップをクリックして移動');
  if (!state.inPalace && !walking) paintField(performance.now());
}

function animate(time) {
  if (!state.inPalace && !active && !document.hidden) paintField(time);
  if (travel) requestAnimationFrame(animate);
  else setTimeout(() => requestAnimationFrame(animate), 38);
}
requestAnimationFrame(animate);
setInterval(() => {
  if (state.inPalace || active || menuOpen() || document.hidden) return;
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
  const leader=fieldLeader(state);
  const groups = { all: { name: 'すべて' }, ...formationGroups, monsters: { name: '仲間の魔物' } };
  const bench = Object.keys(state.members).filter(id=>!state.party.includes(id));
  const filtered = formationGroup==='all' ? bench : bench.filter(id=>formationGroup==='monsters'
    ? units[id].wild : groups[formationGroup].members.includes(id));
  const row = id => {
    const member=state.members[id];
    const inParty = state.party.includes(id);
    const skills = learned(id, member.level).map(skill => moves[skill].name).join(' ・ ') || '通常攻撃';
    const xp = nextLevel(member.level);
    const disabled = inParty ? state.party.length === 1
      : state.party.length >= partyLimit || member.hp === 0;
    return `<div class="dialog-line formation-row"><div class="member-portrait">${sprite(id)}</div>
      <div><b>${units[id].name}</b> <small>Lv.${member.level} · ${xp ? `${member.xp}/${xp} EXP` : '最高レベル'}</small>
      <p class="dialog-note">${skills}</p></div>
      <div class="formation-actions">${inParty && leader!=='mikado' && id!==leader ? `<button type="button" data-party-front="${id}">先頭にする</button>` : ''}
      <button type="button" data-roster="${id}" ${disabled ? 'disabled' : ''}>${inParty ? '外す' : '加える'}</button></div></div>`;
  };
  open('パーティ編成', `<p class="dialog-note">編成中 ${state.party.length} / ${partyLimit} ・ マップ先頭 ${units[leader].name}</p>
    <div aria-label="編成中">${state.party.map(row).join('')}</div>
    <div class="formation-filter"><h3>控え</h3><label class="catalog-filter">所属 <select id="formation-group">
    ${Object.entries(groups).map(([key,group])=>`<option value="${key}" ${formationGroup===key ? 'selected' : ''}>${group.name}</option>`).join('')}
    </select></label></div><div aria-label="控え">${filtered.length ? filtered.map(row).join('') : '<p class="dialog-note">該当する控えはいません。</p>'}</div>`);
}

function itemRow(id, action = '') {
  const item = shop[id];
  return `<div class="item-row">
    <img src="${asset(item.sprite)}" alt="" width="56" height="56">
    <div><b>${item.name}</b> <small>所持 ${state.items[id]}</small><p>${moveDescription(id)}</p></div>
    ${action}</div>`;
}

function showInventory(id, notice = '') {
  if (id) {
    const targets = fieldItemTargets(state,id);
    const buttons = shop[id].target === 'allies'
      ? '<button type="button" data-use="'+id+'">味方全員に使う</button>'
      : targets.map(key=>`<button type="button" data-use="${id}" data-member="${key}">${units[key].name}</button>`).join('');
    open('道具袋', itemRow(id)+`<div class="dialog-buttons"><button type="button" data-inventory>一覧に戻る</button>${targets.length ? buttons : ''}</div>`);
    return;
  }
  const held = Object.keys(shop).filter(key=>state.items[key]>0);
  open('道具袋', (notice ? `<p role="status">${notice}</p>` : '')+(held.length ? held.map(key=>itemRow(key,
    shop[key].category === 'attack' ? '<small>戦闘用</small>' :
    `<button type="button" data-item="${key}" ${fieldItemTargets(state,key).length ? '' : 'disabled'}>使う</button>`)).join('') : '<p>道具袋は空です。</p>'));
}

function showShop(category = 'recovery', notice = '') {
  const filter = [['recovery','回復・復活'],['attack','攻撃']].map(([key,label])=>
    `<button type="button" data-goods="${key}" aria-pressed="${category===key}">${label}</button>`).join('');
  open('オルタパレスの道具屋', `<div class="shop-toolbar"><div class="dialog-buttons">${filter}</div><b>所持金 ${state.coins} G</b></div>
    <p class="shop-notice" role="status">${notice}</p>`+Object.entries(shop).filter(([,item])=>item.category===category)
    .map(([id,item])=>itemRow(id,`<button type="button" data-buy="${id}" aria-label="${item.name}を${item.price} Gで買う"
      ${state.coins<item.price ? 'disabled' : ''}>${item.price} G で買う</button>`)).join(''));
}

function showCamp() {
  open(state.inPalace ? 'オルタパレスの休憩所' : '野営地', `<p class="dialog-note">全員のHPとMPを回復できます。</p>
    <div class="dialog-buttons"><button class="primary" type="button" data-rest>休む（無料）</button></div>`);
}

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
  if (event.target.id==='formation-group') {
    formationGroup=event.target.value;
    showFormation();
    $('formation-group').focus();
  }
});

function same([x,y], ax, ay) { return x === ax && y === ay; }

function stopWalking() {
  travel = undefined;
  path = [];
  nextDirection = undefined;
  heldDirections.clear();
}

function returnToPalace(message='',next) {
  stopWalking();
  state.inPalace=true;
  renderField();
  fieldMessage(message);
  save();
  ($(next ? 'departure-'+next : 'palace-title') ?? $('palace-title')).focus();
}

function startContact(symbol,previous) {
  stopWalking();
  beforeBattle=previous;
  engagedSymbol=symbol;
  begin(describeEncounter(symbol,state));
}

async function step(x,y,started) {
  if (state.inPalace || active || menuOpen()) return false;
  const previous=[state.x,state.y];
  const dx=x-state.x;
  const dy=y-state.y;
  facing=dx<0 ? 'left' : dx>0 ? 'right' : dy<0 ? 'up' : 'down';
  if (!walkable(state,x,y)) return false;
  const motion={dx,dy,started};
  travel=motion;
  stride=3-stride;
  await wait(Math.max(0,started+stepDuration-performance.now()));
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
    stopWalking();
    state.floor=exit.floor;
    [state.x,state.y]=exit.arrival;
    void audio.play('steps');
    fieldMessage(stages[state.stage].name+' '+state.floor+'F「'+floorAt(state).name+'」に着きました。');
    renderField();
    save();
    return false;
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

function nextTile() {
  const direction=nextDirection ?? [...heldDirections.values()].at(-1);
  nextDirection=undefined;
  return direction ? [state.x+direction[0],state.y+direction[1]] : path.shift();
}

async function walk() {
  let started=performance.now();
  for (let target=nextTile(); target; target=nextTile()) {
    if (!await step(...target,started)) break;
    started=Math.max(started+stepDuration,performance.now()-16);
  }
}

function startWalking() {
  if (!walking) walking=walk().finally(()=>{
    walking=undefined;
    path=[];
    nextDirection=undefined;
  });
  return walking;
}

function moveBy(dx,dy) {
  if (state.inPalace || active || menuOpen()) return;
  path=[];
  nextDirection=[dx,dy];
  void startWalking();
}

function walkTo(x,y) {
  if (state.inPalace || active || menuOpen()) return;
  heldDirections.clear();
  nextDirection=undefined;
  path=shortestPath(state,state.x+(travel?.dx ?? 0),state.y+(travel?.dy ?? 0),x,y);
  return startWalking();
}

function begin(encounter) {
  active = startBattle(state, encounter);
  if (active.allies.some(person=>person.type==='homura')) preloadHomuraEffects();
  audio.track(encounter.boss ? 'boss' : 'battle');
  void audio.play('encounter');
  encounterSummary = null;
  commands = {};
  orderIndex = 0;
  picked = null;
  pickedTarget = null;
  browsingItems = false;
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
  const current = !resolving ? living(active.allies)[orderIndex] : null;
  const targets=current && picked ? actionTargets(active,current,picked) : [];
  const summons=active.summons.filter(unit=>unit.side===side && unit.hp>0);
  $(side).innerHTML = [...active[side],...summons].map((person,index) => {
    const marked=side==='enemies' && targets.includes(person);
    const arrow=!marked ? '' : !isGroup(moves[picked].target)
      ? `<button type="button" class="target-arrow" data-enemy-target="${person.key}" aria-label="${person.name}（敵${index+1}）を狙う"></button>`
      : '<span class="target-arrow target-mark" aria-hidden="true"></span>';
    return `<article data-fighter="${person.key}"
    class="fighter${person.hp === 0 ? ' dead' : ''}${current?.key === person.key ? ' current' : ''}">
    <div class="fighter-art">${sprite(person.type,side)}${arrow}</div>
    <div class="label"><b>${person.name}</b>${meter(person.hp,person.maxHp)}
      <small><span data-hp="${person.hp}">HP ${person.hp}/${person.maxHp}</span>${side === 'allies'
        ? ` ・ <span data-mp="${person.mp}">MP ${person.mp}</span>` : ''}</small>
      ${person.statuses.size ? `<div class="statuses">${[...person.statuses.values()].map(entry=>
        `<span data-status="${entry.id}" data-category="${statusInfo[entry.id].category}" title="${statusInfo[entry.id].description}">
          ${statusInfo[entry.id].name}${entry.element?'（'+elements[entry.element]+'）':''}${entry.stacks>1?' ×'+entry.stacks:''}・${entry.remaining}</span>`).join('')}</div>` : ''}
    </div></article>`;
  }).join('');
}

function remainingItems(id) {
  return active.items[id]-Object.values(commands).filter(command=>command.id===id).length;
}

function renderOrders() {
  const team = living(active.allies);
  const current = team[orderIndex];
  $('round').textContent = '第 ' + active.round + ' ラウンド';
  $('ordered').textContent = orderIndex + ' / ' + team.length;
  $('order-title').textContent = current ? current.name + 'の行動' : '行動を選びました';
  const available = current ? actions(current,active) : [];
  const items = available.filter(id=>moves[id].item && remainingItems(id)>0);
  const list = browsingItems ? items : available.filter(id=>!moves[id].item);
  $('commands').innerHTML = list.map(id => {
    const move = resolveMove(current,id);
    const issue=commandIssue(active,current,id);
    return `<button type="button" data-command="${id}" aria-pressed="${picked === id}" ${issue ? 'disabled' : ''}>
      ${move.item ? `<img src="${asset(move.sprite)}" width="30" height="30" alt="">` : ''}
      ${move.name}${move.cost ? `<small>MP ${moveCost(current,id)}</small>` : move.item ? `<small>残り ${remainingItems(id)}</small>` : ''}
      ${issue ? `<small>${issue}</small>` : ''}
    </button>`;
  }).join('')+(current && (items.length || browsingItems) ? `<button type="button" data-item-menu>${browsingItems?'技に戻る':'道具'}</button>` : '');
  const detail=$('move-detail');
  detail.hidden=!current || !picked || resolving;
  detail.textContent=detail.hidden ? '' : moveDescription(picked,resolveMove(current,picked));
  const targets=$('targets');
  targets.innerHTML=!current && orderIndex ? '<button type="button" data-order-back>最後の指示を変更</button>' : '';
  if (!detail.hidden) {
    const shape=moves[picked].target;
    const candidates=actionTargets(active,current,picked);
    const options=pickedTarget ? commandOptions(active,picked,pickedTarget) : [];
    if (!candidates.length) targets.textContent='今使える対象がいません。';
    else if (options.length) targets.innerHTML='<span>効果を指定</span>'+options.map(([value,label])=>
      `<button type="button" data-command-option="${value}">${label}</button>`).join('');
    else if (shape==='self' || isGroup(shape)) {
      const label=picked==='guard'?'防御を指示':({self:'自身に使う',allies:'味方全員に使う',enemies:'敵全体に使う',others:'自身以外の全員に使う'}[shape]);
      targets.innerHTML='<button type="button" data-confirm-command>'+label+'</button>';
    } else targets.innerHTML=(candidates.some(target=>target.side==='enemies') ? '<span>敵は頭上の矢印を選んでください。</span>' : '')
      +candidates.filter(target=>target.side==='allies').map(target=>
      `<button type="button" data-target="${target.key}">${target.name}</button>`).join('');
  }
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

function commitCommand(id,target,option) {
  const member = living(active.allies)[orderIndex];
  if (!member) return;
  commands[member.key] = { id,target,option };
  orderIndex += 1;
  picked = null;
  pickedTarget = null;
  browsingItems = false;
  renderBattle();
  ($('commands').querySelector('button:not(:disabled)') ?? $('fight')).focus({preventScroll:true});
}

function selectBattleTarget(target) {
  if (commandOptions(active,picked,target).length) {
    pickedTarget=target;
    renderBattle();
    $('targets').querySelector('button')?.focus({preventScroll:true});
  } else commitCommand(picked,target);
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
    fighter.querySelector('.damage')?.remove();
    const label = document.createElement('span');
    label.className = 'damage' + (hit.heal ? ' heal' : hit.critical ? ' critical' : '');
    label.textContent = hit.miss ? 'MISS' : (hit.heal ? '+' : '−') + hit.amount;
    fighter.append(label);
  }
}

function hitText(hit) {
  if (hit.miss) return hit.victim.name+'への攻撃は外れた';
  if (hit.revived) return hit.victim.name+'がHP '+hit.amount+'で復活';
  if (hit.heal) return hit.victim.name+'の'+hit.field.toUpperCase()+' +'+hit.amount;
  return hit.victim.name+'に '+hit.amount+' ダメージ'+(hit.critical?'（会心）':'')
    +(hit.weak?'（弱点）':'')+(hit.defeated?'、撃破':'');
}

function changeDisplayedVital(person,field,amount) {
  const fighter = $(person.side).querySelector(`[data-fighter="${person.key}"]`);
  const label = fighter?.querySelector(`[data-${field}]`);
  if (!label) return;
  const isHp = field==='hp';
  const maximum = isHp ? person.maxHp : person.maxMp;
  const value = Math.max(0,Math.min(maximum,Number(label.dataset[field])+amount));
  label.dataset[field] = value;
  label.textContent = isHp ? `HP ${value}/${maximum}` : `MP ${value}`;
  if (isHp) {
    fighter.querySelector('.gauge i').style.width = 100*value/maximum+'%';
    fighter.classList.toggle('dead',value===0);
  }
}

function showHomuraHits(hits) {
  for (const hit of hits) {
    if (!hit.miss) changeDisplayedVital(hit.victim,hit.field ?? 'hp',hit.heal ? hit.amount : -hit.amount);
    cue(hit.victim,hit.heal || hit.miss ? 'idle' : 'hit',hit);
  }
  battleNotice(hits.map(hitText).join(' ・ '));
}

function showHomuraStatuses(effects) {
  const labels = new Map();
  for (const {victim,entry} of effects) {
    if (!labels.has(victim)) labels.set(victim,[]);
    labels.get(victim).push(statusInfo[entry.id].name);
  }
  for (const [victim,names] of labels) {
    const badge = document.createElement('span');
    badge.className = 'skill-status';
    badge.textContent = names.join(' ・ ');
    $(victim.side).querySelector(`[data-fighter="${victim.key}"]`)?.append(badge);
  }
}

async function showBasicAction(event) {
  if (event.move === moves.guard) void audio.play('guard');
  else if (event.move) {
    cue(event.person,'attack');
    if (!event.hits[0]?.heal) void audio.play(event.move.type==='physical' ? 'slash' : 'cast');
  }
  await wait(150);
  if (event.hits.length) {
    const last=Math.max(...event.hits.map(hit=>hit.index ?? 0));
    for (let i=0;i<=last;i++) {
      const group=event.hits.filter(hit=>(hit.index ?? 0)===i);
      if (group.some(hit=>!hit.miss)) void audio.play(group.every(hit=>hit.heal) ? 'heal' : group.some(hit=>hit.weak) ? 'weak' : 'hit');
      for (const hit of group) cue(hit.victim,hit.heal||hit.miss?'idle':'hit',hit);
      battleNotice(group.map(hitText).join(' ・ '));
      if (i<last) await wait(120);
    }
  }
  if (event.hits.length && (event.messages.length || event.after.length)) await wait(150);
  if (event.messages.length) {
    battleNotice(event.messages.join(' ・ '));
    if (event.after.length) await wait(150);
  }
  if (event.after.length) battleNotice(event.after.join(' ・ '));
  await wait(600);
}

async function round() {
  if (!active || resolving || orderIndex !== living(active.allies).length) return;
  resolving = true;
  renderBattle();
  for (const turn of turnQueue(active,commands)) {
    const event = takeAction(active, turn);
    if (!event) continue;
    battleNotice(event.text);
    if (event.person.type==='homura' && homuraScenes[event.move?.id]) {
      if (event.spent) changeDisplayedVital(event.person,'mp',-event.spent);
      await playHomuraSkill(document.querySelector('.arena'),event,{
        audio,showHits:showHomuraHits,showStatuses:showHomuraStatuses,notice:battleNotice,
      });
      if (event.after.length) battleNotice(event.after.join(' ・ '));
    } else await showBasicAction(event);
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
    pickedTarget = null;
    browsingItems = false;
    renderBattle();
  }
}

function conclude() {
  if (audioDialog.open) audioDialog.close();
  encounterSummary = finishBattle(state,active);
  renderFighters('allies');
  renderFighters('enemies');
  audio.track(null);
  void audio.play(encounterSummary.outcome === 'loss' ? 'defeat' : 'victory');
  if (encounterSummary.outcome === 'win') removeSymbol(population(),engagedSymbol,performance.now());
  save();
  $('retreat').disabled = true;
  if (encounterSummary.outcome === 'loss') {
    open('野営地に戻った', '<p>一行は敗れ、所持金の一部を落としました。野営地で回復しました。</p><button class="primary" type="button" data-continue>探索に戻る</button>');
    return;
  }
  const { xp, coins, growth, offer } = encounterSummary;
  const cleared=active.encounter.id===finalBossId(state.stage);
  const next=stages[stageOrder[stageOrder.indexOf(state.stage)+1]];
  const title=cleared ? 'ダンジョン踏破' : '勝利';
  const progress=cleared ? `<p>${next ? '新しい遠征先「'+next.name+'」が解放されました。' : '全'+stageOrder.length+'ステージの遠征を終えました。'}</p>` : '';
  const offerButton = offer ? `<button type="button" data-recruit="${offer}">${units[offer].name}を仲間に迎える</button>` : '';
  open(title, `<p>経験値 +${xp} ・ ${coins} G 獲得</p>
    ${growth.map(({ id, level, skills }) => `<div class="growth">${units[id].name}が Lv.${level} になった。
      ${skills.length ? `<p>新しい技「${skills.map(skill => moves[skill].name).join('」「')}」を習得。</p>` : ''}</div>`).join('')}
    ${progress}<div class="dialog-buttons">${offerButton}<button class="primary" type="button" data-continue>${cleared ? 'オルタパレスへ戻る' : '探索に戻る'}</button></div>`);
}

function exitBattle(message) {
  const outcome = encounterSummary?.outcome;
  const cleared=outcome==='win' && active.encounter.id===finalBossId(state.stage);
  active = null;
  engagedSymbol = null;
  encounterSummary = null;
  resolving = false;
  $('combat').hidden = true;
  $('expedition').hidden = false;
  $('save').disabled = false;
  if (cleared) {
    returnToPalace(stages[state.stage].name+'を踏破しました。',stageOrder[stageOrder.indexOf(state.stage)+1]);
    return;
  }
  fieldMessage(message ?? (outcome === 'win' ? '一行は探索を再開した。' : '野営地で体勢を立て直しました。'));
  renderField();
  save();
}

$('orders').addEventListener('click', event => {
  const button = event.target.closest('button:not(:disabled)');
  if (!button || !active || resolving) return;
  const { command, target, orderBack, itemMenu, confirmCommand, commandOption } = button.dataset;
  if (orderBack !== undefined) {
    orderIndex -= 1;
    delete commands[living(active.allies)[orderIndex].key];
    renderBattle();
  }
  if (itemMenu !== undefined) {
    picked = null;
    pickedTarget = null;
    browsingItems = !browsingItems;
    renderBattle();
    $('commands').querySelector('[data-item-menu]')?.focus({preventScroll:true});
  }
  if (command) {
    picked = command;
    pickedTarget = null;
    renderBattle();
    ($('enemies').querySelector('[data-enemy-target]') ??
      $('commands').querySelector(`[data-command="${command}"]`))?.focus({preventScroll:true});
  }
  if (picked && target) selectBattleTarget(target);
  if (picked && confirmCommand !== undefined) commitCommand(picked);
  if (picked && pickedTarget && commandOption) commitCommand(picked,pickedTarget,commandOption);
});
$('enemies').addEventListener('click',event=>{
  if (!active || resolving || !picked || isGroup(moves[picked].target)) return;
  const arrow=event.target.closest('[data-fighter]')?.querySelector('[data-enemy-target]');
  if (arrow) selectBattleTarget(arrow.dataset.enemyTarget);
});
$('enemies').addEventListener('keydown',event=>{
  if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
  const arrows=[...$('enemies').querySelectorAll('[data-enemy-target]')];
  const index=arrows.indexOf(event.target);
  if (index<0) return;
  event.preventDefault();
  const direction=['ArrowRight','ArrowDown'].includes(event.key)?1:-1;
  arrows[(index+direction+arrows.length)%arrows.length].focus({preventScroll:true});
});
$('basic').addEventListener('click', () => {
  for (const person of living(active.allies)) commands[person.key] = { id: 'strike' };
  orderIndex = living(active.allies).length;
  picked = null;
  pickedTarget = null;
  browsingItems = false;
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
  walkTo(...tileAt(canvas,fieldPosition(performance.now()),(event.clientX-left)/width,(event.clientY-top)/height));
});
$('overview').addEventListener('click',()=>{
  const full=$('overview').getAttribute('aria-pressed')!=='true';
  $('overview').setAttribute('aria-pressed',String(full));
  $('overview').textContent=full?'近くを見る':'全体地図';
  $('map').width=(full?columns:viewColumns)*tile;
  $('map').height=(full?rows:viewRows)*tile;
  paintField(performance.now());
});
const direction = { arrowleft:[-1,0], a:[-1,0], arrowright:[1,0], d:[1,0],
  arrowup:[0,-1], w:[0,-1], arrowdown:[0,1], s:[0,1] };
document.addEventListener('keydown', event => {
  const key=event.key.toLowerCase();
  const movement = direction[key];
  if (!movement || event.ctrlKey || event.metaKey || state.inPalace || active || menuOpen()) return;
  event.preventDefault();
  if (event.repeat) return;
  heldDirections.set(key,movement);
  void moveBy(...movement);
});
document.addEventListener('keyup', event=>heldDirections.delete(event.key.toLowerCase()));
window.addEventListener('blur',()=>heldDirections.clear());
document.querySelectorAll('[data-move]').forEach(button => button.addEventListener('click', () => {
  const [dx,dy] = button.dataset.move.split(',').map(Number);
  void moveBy(dx,dy);
}));
$('save').addEventListener('click', () => save(true));
$('shop').addEventListener('click', () => { if (state.inPalace) showShop(); });
$('formation').addEventListener('click', showFormation);
$('inventory').addEventListener('click', () => showInventory());
$('camp').addEventListener('click', async () => {
  if (state.inPalace) return showCamp();
  const [x,y] = floorAt(state).camp;
  if (!same([x,y],state.x,state.y)) await walkTo(x,y);
  if (!state.inPalace && !active && same([x,y],state.x,state.y)) showCamp();
});
$('to-palace').addEventListener('click',()=>returnToPalace());
$('stage-list').addEventListener('click',event=>{
  const button=event.target.closest('button[data-dungeon]');
  if (!button || !enterDungeon(state,button.dataset.dungeon)) return;
  renderField();
  fieldMessage('徘徊する敵に触れると戦闘が始まります。');
  save();
  $('map').focus();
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
  if ((data.roster && editParty(state,data.roster)) || (data.partyFront && moveToFront(state,data.partyFront))) {
    save(); renderField(); showFormation();
  }
  if (data.item || data.inventory !== undefined) showInventory(data.item);
  if (data.use && useFieldItem(state,data.use,data.member)) {
    void audio.play('heal');
    save(); renderField(); showInventory(undefined,shop[data.use].name+'を使いました。');
  }
  if (data.rest !== undefined) {
    rest(state); void audio.play('heal'); save(); renderField(); dialog.close(); fieldMessage('一行は休息し、HPとMPが全回復した。');
  }
  if (data.goods) {
    showShop(data.goods);
    dialog.querySelector(`[data-goods="${data.goods}"]`).focus();
  }
  if (data.buy && buyItem(state,data.buy)) {
    const item=shop[data.buy];
    const scroll=dialog.scrollTop;
    save(); renderField(); showShop(item.category,item.name+'を買いました。');
    dialog.scrollTop=scroll;
    dialog.querySelector(`[data-buy="${data.buy}"]:not(:disabled)`)?.focus({preventScroll:true});
  }
});
renderField();
