// 探索モード（RPG）の画面側。戦闘計算はすべてサーバ側エンジン（rpg/battle.js）が
// 行い、ここは表示・入力・演出だけを担当する。
const select = id => document.getElementById(id);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = ms => (reducedMotion.matches ? Promise.resolve() : new Promise(r => setTimeout(r, ms)));

let cast = {};
let partyStats = {};
let enemyDefs = [];
let selected = new Set();
let battleId;
let battle;
let pending = {};
let currentActor;
let targetUid;
let resolving = false;
// 演出中だけ使う表示用HP（サーバから返った最終状態を先に見せないため）。
let displayHp;

async function request(path, options = {}) {
  const response = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '通信に失敗しました。');
  return data;
}

const portraitPath = character => character?.expressions?.neutral ?? character?.portrait;
const unitName = uid => battle?.units.find(u => u.uid === uid)?.name ?? uid;
const unitElement = uid => select('rpg-field').querySelector(`[data-uid="${CSS.escape(uid)}"]`);
const aliveUnits = side => battle.units.filter(u => u.alive && u.side === side);

function status(message) {
  select('rpg-status').textContent = message;
}

async function openRpg() {
  select('list-view').hidden = true;
  select('novel-view').hidden = true;
  select('rpg-view').hidden = false;
  select('rpg-setup').hidden = false;
  select('rpg-battle').hidden = true;
  try {
    const [world, rpg] = await Promise.all([request('/api/world'), request('/api/rpg')]);
    cast = world.cast;
    partyStats = rpg.partyStats;
    enemyDefs = rpg.enemies;
    renderRoster();
    const goblin = enemyDefs.find(e => e.id === 'goblin');
    select('rpg-enemy-info').textContent = goblin
      ? `行き先：${goblin.area}（${goblin.name} ${goblin.minCount}〜${goblin.maxCount}体）` : '';
    status('');
  } catch (error) {
    status(error.message);
  }
}

function closeRpg() {
  select('rpg-view').hidden = true;
  select('list-view').hidden = false;
}

function renderRoster() {
  const roster = select('rpg-roster');
  roster.replaceChildren();
  for (const [id, character] of Object.entries(cast)) {
    if (character.hidden) continue;
    const info = partyStats[id];
    if (!info) continue;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'rpg-card';
    card.classList.toggle('rpg-selected', selected.has(id));
    card.setAttribute('aria-pressed', String(selected.has(id)));
    const image = document.createElement('img');
    image.className = 'rpg-card-image';
    image.alt = '';
    const path = portraitPath(character);
    if (path) image.src = path;
    else image.hidden = true;
    const name = document.createElement('strong');
    name.textContent = character.name;
    const detail = document.createElement('span');
    detail.textContent = `Lv ${info.level}　HP ${info.stats.maxHp}　攻撃 ${info.stats.atk}`;
    card.append(image, name, detail);
    card.addEventListener('click', () => {
      if (selected.has(id)) selected.delete(id);
      else if (selected.size >= 4) { status('パーティは最大4人です。'); return; }
      else selected.add(id);
      status('');
      select('rpg-start').disabled = !selected.size;
      renderRoster();
    });
    roster.append(card);
  }
}

async function startBattle() {
  select('rpg-start').disabled = true;
  try {
    const data = await request('/api/rpg/battles', {
      method: 'POST',
      body: JSON.stringify({ partyIds: [...selected], enemyId: 'goblin' }),
    });
    battleId = data.id;
    battle = data.battle;
    pending = {};
    const setup = select('rpg-setup');
    setup.classList.add('rpg-leaving');
    await sleep(150);
    setup.hidden = true;
    setup.classList.remove('rpg-leaving');
    select('rpg-battle').hidden = false;
    select('rpg-result').hidden = true;
    select('rpg-log').replaceChildren();
    targetUid = aliveUnits('enemy')[0]?.uid;
    renderField();
    log('ゴブリンが あらわれた！');
    nextPrompt();
  } catch (error) {
    status(error.message);
    select('rpg-start').disabled = false;
  }
}

const hpOf = unit => displayHp?.get(unit.uid) ?? unit.hp;

function hpBar(unit) {
  const hp = hpOf(unit);
  const wrap = document.createElement('div');
  wrap.className = 'rpg-hp';
  const fill = document.createElement('div');
  fill.className = 'rpg-hp-fill';
  fill.style.width = `${Math.max(0, hp / unit.maxHp * 100)}%`;
  if (hp / unit.maxHp <= 0.25) fill.classList.add('rpg-hp-low');
  wrap.append(fill);
  return wrap;
}

function renderField() {
  const enemies = select('rpg-enemies');
  enemies.replaceChildren();
  for (const unit of battle.units.filter(u => u.side === 'enemy')) {
    const box = document.createElement('div');
    box.className = 'rpg-unit rpg-enemy';
    box.dataset.uid = unit.uid;
    if (hpOf(unit) <= 0) box.classList.add('rpg-down');
    if (unit.uid === targetUid && unit.alive) box.classList.add('rpg-target');
    const label = document.createElement('span');
    label.className = 'rpg-unit-name';
    label.textContent = unit.name;
    const image = document.createElement('img');
    image.className = 'rpg-sprite';
    image.alt = unit.name;
    image.src = enemyDefs.find(e => e.id === unit.refId)?.sprite ?? '';
    box.append(label, hpBar(unit), image);
    box.addEventListener('click', () => {
      if (unit.alive && !resolving) { targetUid = unit.uid; renderField(); }
    });
    enemies.append(box);
  }

  const party = select('rpg-party');
  party.replaceChildren();
  for (const unit of battle.units.filter(u => u.side === 'party')) {
    const box = document.createElement('div');
    box.className = 'rpg-unit rpg-ally';
    box.dataset.uid = unit.uid;
    if (hpOf(unit) <= 0) box.classList.add('rpg-down');
    if (unit.uid === currentActor) box.classList.add('rpg-active');
    const label = document.createElement('span');
    label.className = 'rpg-unit-name';
    label.textContent = `${unit.name} Lv${unit.level}`;
    const image = document.createElement('img');
    image.className = 'rpg-ally-image';
    image.alt = unit.name;
    const path = portraitPath(cast[unit.refId]);
    if (path) image.src = path;
    else image.hidden = true;
    const hpText = document.createElement('span');
    hpText.className = 'rpg-hp-text';
    hpText.textContent = `HP ${hpOf(unit)}/${unit.maxHp}`;
    box.append(label, hpBar(unit), image, hpText);
    party.append(box);
  }

  const foes = battle.units.filter(u => u.side === 'enemy' && hpOf(u) > 0);
  const totalHp = foes.reduce((sum, u) => sum + hpOf(u), 0);
  const totalMax = battle.units.filter(u => u.side === 'enemy').reduce((sum, u) => sum + u.maxHp, 0);
  select('rpg-enemy-card').textContent = foes.length
    ? `${foes[0].name}　残り ${foes.length}体　合計HP ${totalHp}/${totalMax}` : '';

  // 行動順の表示（エンジンと同じ並び：素早さ降順、同速は味方優先）。
  const order = [...battle.units].filter(u => hpOf(u) > 0).sort((a, b) =>
    b.spd - a.spd || (a.side === b.side ? a.uid.localeCompare(b.uid) : a.side === 'party' ? -1 : 1));
  const orderBox = select('rpg-order');
  orderBox.replaceChildren();
  for (const unit of order) {
    const icon = document.createElement('span');
    icon.className = 'rpg-order-icon';
    icon.textContent = unit.side === 'party' ? unit.name.slice(0, 1) : '敵';
    icon.title = unit.name;
    if (unit.uid === currentActor) icon.classList.add('rpg-active');
    orderBox.append(icon);
  }
}

function log(text) {
  const line = document.createElement('p');
  line.textContent = text;
  const box = select('rpg-log');
  box.append(line);
  box.scrollTop = box.scrollHeight;
}

function nextPrompt() {
  const queue = [...battle.units].filter(u => u.alive && u.side === 'party')
    .sort((a, b) => b.spd - a.spd || a.uid.localeCompare(b.uid));
  currentActor = queue.find(u => !(u.uid in pending))?.uid;
  renderField();
  if (!currentActor) {
    void submitRound();
    return;
  }
  const actor = battle.units.find(u => u.uid === currentActor);
  select('rpg-actor').textContent = `${actor.name} の行動を選んでください`;
  const skill = select('rpg-skill');
  // TODO: スキル名は仮置き（全員共通の強攻撃）。キャラ別の技名は後続ステップで個別化する。
  skill.textContent = `強撃（仮） あと${actor.skillUses}回`;
  skill.disabled = !actor.skillUses;
}

async function submitRound() {
  resolving = true;
  select('rpg-commands').classList.add('rpg-busy');
  displayHp = new Map(battle.units.map(u => [u.uid, u.hp]));
  try {
    const data = await request(`/api/rpg/battles/${battleId}/commands`, {
      method: 'POST',
      body: JSON.stringify({ commands: pending }),
    });
    battle = data.battle;
    pending = {};
    await playEvents(data.events);
    displayHp = undefined;
    renderField();
    if (battle.status !== 'ongoing') showResult(data);
    else nextPrompt();
  } catch (error) {
    displayHp = undefined;
    log(error.message);
    nextPrompt();
  } finally {
    resolving = false;
    select('rpg-commands').classList.remove('rpg-busy');
  }
}

async function playEvents(events) {
  for (const event of events) {
    const actor = unitElement(event.actor);
    if (event.type === 'attack' || event.type === 'skill') {
      const target = unitElement(event.target);
      const side = battle.units.find(u => u.uid === event.actor)?.side;
      actor?.classList.add(side === 'party' ? 'rpg-dash-right' : 'rpg-dash-left');
      await sleep(260);
      target?.classList.add('rpg-hit');
      displayHp?.set(event.target, event.targetHp);
      log(`${unitName(event.actor)} の${event.type === 'skill' ? '強撃（仮）' : 'こうげき'}！ ${unitName(event.target)} に ${event.damage} のダメージ${event.defended ? '（防御で軽減）' : ''}`);
      renderField();
      await sleep(220);
      actor?.classList.remove('rpg-dash-right', 'rpg-dash-left');
      target?.classList.remove('rpg-hit');
    } else if (event.type === 'defend') {
      log(`${unitName(event.actor)} は みをまもっている`);
    } else if (event.type === 'flee') {
      log(event.success ? 'うまく 逃げ切った！' : 'しかし 逃げられなかった！');
      await sleep(200);
    } else if (event.type === 'death') {
      const dead = battle.units.find(u => u.uid === event.actor);
      log(dead?.side === 'enemy' ? `${unitName(event.actor)} を たおした！` : `${unitName(event.actor)} は たおれた！`);
      renderField();
      await sleep(200);
    }
  }
}

function showResult(data) {
  const panel = select('rpg-result');
  const body = select('rpg-result-body');
  body.replaceChildren();
  if (battle.status === 'victory') {
    select('rpg-result-title').textContent = '勝利！';
    log(`勝利！ 経験値 ${battle.result.xpTotal} を獲得`);
    for (const unit of battle.units.filter(u => u.side === 'party')) {
      const award = data.awards?.[unit.refId];
      const line = document.createElement('p');
      line.textContent = award?.levelUps?.length
        ? `${unit.name} は 経験値 ${battle.result.xpTotal} を得て Lv${award.progress.level} に上がった！`
        : `${unit.name} は 経験値 ${battle.result.xpTotal} を得た`;
      body.append(line);
    }
  } else if (battle.status === 'defeat') {
    select('rpg-result-title').textContent = '敗北…';
    const line = document.createElement('p');
    // 拠点帰還・全回復は次ステップで実装する。ここでは敗北の表示まで。
    line.textContent = 'パーティは全滅した。（拠点への帰還と回復は次ステップで実装します）';
    body.append(line);
  } else {
    select('rpg-result-title').textContent = '戦闘終了';
  }
  panel.hidden = false;
}

select('rpg-button').addEventListener('click', openRpg);
select('rpg-back').addEventListener('click', closeRpg);
select('home').addEventListener('click', () => { select('rpg-view').hidden = true; });
select('rpg-start').addEventListener('click', startBattle);
select('rpg-again').addEventListener('click', () => { void openRpg(); });
select('rpg-commands').addEventListener('click', event => {
  const type = event.target.closest('[data-command]')?.dataset.command;
  if (!type || !currentActor || resolving) return;
  const actor = battle.units.find(u => u.uid === currentActor);
  if (type === 'skill' && !actor.skillUses) return;
  if ((type === 'attack' || type === 'skill')
      && !aliveUnits('enemy').some(u => u.uid === targetUid)) {
    targetUid = aliveUnits('enemy')[0]?.uid;
  }
  pending[currentActor] = { type, targetUid };
  currentActor = undefined;
  nextPrompt();
});
