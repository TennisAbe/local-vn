// 探索モード（RPG）の画面側。戦闘計算はすべてサーバ側エンジン（rpg/battle.js）が
// 行い、ここは表示・入力・演出だけを担当する。
const select = id => document.getElementById(id);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = ms => (reducedMotion.matches ? Promise.resolve() : new Promise(r => setTimeout(r, ms)));
const wait = ms => new Promise(r => setTimeout(r, ms));

// フレームアニメ（ステップ3・7）：完成版モーションWebPから抽出したタイミングを
// マニフェスト（public/rpg/anims/*.json）に落とし、対象キャラの行動だけ
// フレーム再生に差し替える。素材は反転表示しない（眼帯の位置が変わるため）。
// 通常攻撃はキャラ単位、技は技ごとにマニフェストを引く（ステップ7）。
// 読み込みに失敗したキャラ・技は従来の突進＋点滅演出にフォールバックする。
const ATTACK_ANIM_SOURCES = {
  'ホムラ': '/rpg/anims/homura-attack.json',
};
const skillAnimUrls = new Map(); // skillId → マニフェストURL
const frameAnimCache = new Map();
const frameAnimLoads = new Map();

// 技データ（/api/rpg の skills、戦闘ユニットの skills）からモーション付きの
// 技を登録する。登録は冪等で、後から増えた技も次の ensure で読み込まれる。
function registerSkillAnims(lists) {
  for (const list of lists ?? []) {
    for (const skill of list ?? []) {
      if (skill?.anim && skill?.id) skillAnimUrls.set(skill.id, skill.anim);
    }
  }
}

function loadFrameAnim(key, url) {
  if (!frameAnimLoads.has(key)) {
    frameAnimLoads.set(key, (async () => {
      try {
        const manifest = await request(url);
        const images = await Promise.all(manifest.frames.map(frame => new Promise((resolveImage, rejectImage) => {
          const image = new Image();
          image.onload = () => resolveImage(image);
          image.onerror = rejectImage;
          image.src = manifest.base + frame.src;
        })));
        frameAnimCache.set(key, { manifest, images });
      } catch {
        frameAnimCache.set(key, null);
      }
    })());
  }
  return frameAnimLoads.get(key);
}

function ensureFrameAnims() {
  const jobs = Object.entries(ATTACK_ANIM_SOURCES)
    .map(([name, url]) => loadFrameAnim(`${name}:attack`, url));
  for (const [id, url] of skillAnimUrls) jobs.push(loadFrameAnim(`skill:${id}`, url));
  return Promise.all(jobs);
}

let cast = {};
let partyStats = {};
let enemyDefs = [];
let areaDefs = [];
let skillTreeDef = null;
let skillsByName = {};
let skillsCharId = null;
let skillsNodeId = null;
let selected = new Set();
let run = null;
let battleId;
let battle;
let pending = {};
let currentActor;
let targetUid;
let resolving = false;
// 演出中だけ使う表示用HP（サーバから返った最終状態を先に見せないため）。
let displayHp;

// RPG内のサブ画面（拠点／編成／エリア選択／探索／戦闘）の切り替え。
// 退場は 150ms・-12px（モーショントークン）、入場は各パネルのCSSアニメーション。
const SCREEN_IDS = ['rpg-hub', 'rpg-setup', 'rpg-areas', 'rpg-skills', 'rpg-explore', 'rpg-battle'];
let currentScreen = null;

async function showScreen(id) {
  const next = select(id);
  if (currentScreen === next) return;
  if (currentScreen && !currentScreen.hidden) {
    currentScreen.classList.add('rpg-leaving');
    await sleep(150);
    currentScreen.classList.remove('rpg-leaving');
  }
  for (const screenId of SCREEN_IDS) select(screenId).hidden = screenId !== id;
  currentScreen = next;
}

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

function hubStatus(message) {
  select('rpg-hub-status').textContent = message;
}

async function refreshRpgData() {
  const [world, rpg] = await Promise.all([request('/api/world'), request('/api/rpg')]);
  cast = world.cast;
  partyStats = rpg.partyStats;
  enemyDefs = rpg.enemies;
  areaDefs = rpg.areas;
  skillTreeDef = rpg.skillTree;
  skillsByName = rpg.skills ?? {};
  registerSkillAnims(Object.values(skillsByName));
  return rpg;
}

async function openRpg() {
  select('list-view').hidden = true;
  select('novel-view').hidden = true;
  select('rpg-view').hidden = false;
  currentScreen = null;
  try {
    const rpg = await refreshRpgData();
    // 編成は専用ストアの保存値を初期選択にする（未保存なら空）。
    selected = new Set((rpg.party ?? []).filter(id => cast[id] && !cast[id].hidden));
    void ensureFrameAnims();
    renderHub();
    select('rpg-hub').hidden = false;
    for (const id of SCREEN_IDS) if (id !== 'rpg-hub') select(id).hidden = true;
    currentScreen = select('rpg-hub');
    hubStatus('');
  } catch (error) {
    hubStatus(error.message);
  }
}

function closeRpg() {
  select('rpg-view').hidden = true;
  select('list-view').hidden = false;
}

// 拠点：パーティの状態（Lv・経験値・現在HP）と、編成／出発／休憩への導線。
function renderHub() {
  const box = select('rpg-hub-party');
  box.replaceChildren();
  const members = [...selected].filter(id => partyStats[id]);
  if (!members.length) {
    const line = document.createElement('p');
    line.className = 'rpg-note';
    line.textContent = 'パーティが編成されていません。「パーティ編成」から選んでください。';
    box.append(line);
  }
  for (const id of members) {
    const info = partyStats[id];
    const card = document.createElement('div');
    card.className = 'rpg-status-card';
    const image = document.createElement('img');
    image.className = 'rpg-status-image';
    image.alt = '';
    const path = portraitPath(cast[id]);
    if (path) image.src = path;
    else image.hidden = true;
    const main = document.createElement('div');
    main.className = 'rpg-status-main';
    const name = document.createElement('strong');
    name.textContent = `${cast[id].name}　Lv ${info.level}`;
    const hpText = document.createElement('span');
    hpText.className = 'rpg-hp-text rpg-status-hp';
    hpText.textContent = `HP ${info.currentHp}/${info.stats.maxHp}　MP ${info.currentMp}/${info.stats.maxMp}`;
    const hp = document.createElement('div');
    hp.className = 'rpg-hp';
    const fill = document.createElement('div');
    fill.className = 'rpg-hp-fill';
    fill.style.width = `${Math.max(0, info.currentHp / info.stats.maxHp * 100)}%`;
    if (info.currentHp / info.stats.maxHp <= 0.25) fill.classList.add('rpg-hp-low');
    hp.append(fill);
    const xp = document.createElement('span');
    xp.className = 'rpg-note';
    xp.textContent = `経験値 ${info.xp} / 次のレベルまで ${info.nextLevelXp}　SP ${info.sp ?? 0}`;
    main.append(name, hpText, hp, xp);
    card.append(image, main);
    box.append(card);
  }
  select('rpg-hub-explore').disabled = !members.length;
}

async function restAtHub() {
  try {
    const data = await request('/api/rpg/rest', { method: 'POST', body: '{}' });
    partyStats = data.partyStats;
    renderHub();
    hubStatus('休んだ。パーティ全員のHPが回復した。');
  } catch (error) {
    hubStatus(error.message);
  }
}

function renderAreas() {
  const list = select('rpg-area-list');
  list.replaceChildren();
  for (const area of areaDefs) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'rpg-area-card';
    const name = document.createElement('strong');
    name.textContent = `${area.name}　${'★'.repeat(area.stars)}`;
    const detail = document.createElement('span');
    detail.textContent = area.description;
    const enemy = document.createElement('span');
    enemy.className = 'rpg-note';
    enemy.textContent = `${area.enemyName} ${area.minCount}〜${area.maxCount}体 × シンボル${area.symbolCount}（敵Lv ${area.enemyLevel}）`;
    card.append(name, detail, enemy);
    card.addEventListener('click', () => { void startExplore(area.id); });
    list.append(card);
  }
}

// 探索画面のメッセージ（雰囲気づけの仮置きテキスト）。
const EXPLORE_LINES = [
  '草むらがざわついている…',
  '静かだ。このまま進もう。',
  '遠くで何か動いた気がする…',
  '足音を忍ばせて進む。',
];

function renderExplore(message) {
  select('rpg-explore-area').textContent = run.areaName ?? '';
  select('rpg-explore-progress').textContent = `位置 ${run.position}/${run.length} ・ 残りシンボル ${run.remaining ?? 0}`;
  select('rpg-explore-bar-fill').style.width = `${run.length ? run.position / run.length * 100 : 0}%`;
  select('rpg-explore-field').dataset.area = run.areaId;
  // 敵シンボル：進路上にゴブリンのドット絵を配置する（素材は左向きのまま反転しない）。
  // 倒したシンボルは表示から消える。
  const symbols = select('rpg-explore-symbols');
  symbols.replaceChildren();
  for (const symbol of run.symbols ?? []) {
    if (symbol.defeated) continue;
    const img = document.createElement('img');
    img.className = 'rpg-explore-symbol';
    img.src = '/rpg/goblin-sprite.png';
    img.alt = '';
    img.title = `ゴブリン ${symbol.count}体`;
    img.style.left = `${Math.min(94, symbol.position / run.length * 100)}%`;
    symbols.append(img);
  }
  // パーティの先頭キャラを進路上で移動させる（移動は transform で滑らかに）。
  const leader = (run.partyIds ?? [...selected])[0];
  const runnerImage = select('rpg-explore-runner-image');
  const leaderPath = leader ? portraitPath(cast[leader]) : null;
  if (leaderPath) { runnerImage.src = leaderPath; runnerImage.hidden = false; }
  else runnerImage.hidden = true;
  select('rpg-explore-runner').style.transform = `translateX(${run.length ? run.position / run.length * 88 : 0}%)`;
  select('rpg-explore-next').disabled = run.status !== 'exploring';
  const party = select('rpg-explore-party');
  party.replaceChildren();
  for (const id of run.partyIds ?? [...selected]) {
    const info = partyStats[id];
    if (!info) continue;
    const chip = document.createElement('div');
    chip.className = 'rpg-explore-chip rpg-glass';
    const image = document.createElement('img');
    image.className = 'rpg-explore-chip-image';
    image.alt = '';
    const path = portraitPath(cast[id]);
    if (path) image.src = path;
    else image.hidden = true;
    const label = document.createElement('span');
    label.textContent = `${cast[id].name} HP ${info.currentHp}/${info.stats.maxHp}`;
    chip.append(image, label);
    party.append(chip);
  }
  if (message !== undefined) select('rpg-explore-message').textContent = message;
}

async function startExplore(areaId) {
  try {
    const data = await request('/api/rpg/explore', {
      method: 'POST',
      body: JSON.stringify({ areaId }),
    });
    run = { ...data.run, partyIds: [...selected] };
    // 新規探索ではランナーをアニメーションなしで開始位置へ戻す。
    const runner = select('rpg-explore-runner');
    runner.style.transition = 'none';
    runner.style.transform = 'translateX(0%)';
    renderExplore('探索をはじめた。ゴブリンの姿が見える…');
    requestAnimationFrame(() => { runner.style.transition = ''; });
    await showScreen('rpg-explore');
  } catch (error) {
    hubStatus(error.message);
  }
}

async function stepExplore() {
  const button = select('rpg-explore-next');
  button.disabled = true;
  try {
    const data = await request(`/api/rpg/explore/${run.id}/step`, { method: 'POST', body: '{}' });
    run = { ...data.run, partyIds: run.partyIds };
    if (data.event.type === 'encounter') {
      renderExplore('ゴブリンの群れに接触した！');
      await sleep(250);
      initBattle(data.event);
      await showScreen('rpg-battle');
    } else if (data.event.type === 'complete') {
      renderExplore('エリアの終端に到達した。探索完了！');
    } else {
      renderExplore(EXPLORE_LINES[Math.floor(Math.random() * EXPLORE_LINES.length)]);
    }
  } catch (error) {
    hubStatus(error.message);
    renderHub();
    await showScreen('rpg-hub');
  } finally {
    button.disabled = false;
  }
}

async function retreatToHub() {
  if (run) {
    try { await request(`/api/rpg/explore/${run.id}/abandon`, { method: 'POST', body: '{}' }); } catch { /* 探索は破棄済みでもよい */ }
    run = null;
  }
  renderHub();
  await showScreen('rpg-hub');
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
      renderRoster();
      // 編成はその場で専用ストアへ保存する（拠点・探索はこの保存値を正とする）。
      void request('/api/rpg/party', {
        method: 'PUT',
        body: JSON.stringify({ partyIds: [...selected] }),
      }).catch(error => status(error.message));
    });
    roster.append(card);
  }
}

// スキルツリー（ステップ5）：モックアップの構成（左にキャラタブ、中央に
// 3分岐ツリー、右に選択中ノードの詳細）。ツリー定義とSP・解放状態はサーバが正で、
// ここは表示と解放リクエストだけを行う。配置座標は viewBox 300x520 の論理座標。
const TREE_COLUMNS = { attack: 50, defense: 150, ougi: 250 };
const TREE_ROW_Y = { 1: 392, 2: 306, 3: 220, 4: 134, 5: 48 };
const TREE_ROOT = { x: 150, y: 478 };
const skillNodeDef = id => skillTreeDef?.nodes.find(node => node.id === id);
const skillBranchName = id => skillTreeDef?.branches.find(branch => branch.id === id)?.name ?? '';

function skillsStatus(message) {
  select('rpg-skills-status').textContent = message;
}

function openSkills() {
  const candidates = [...selected].filter(id => partyStats[id]);
  if (!skillsCharId || !partyStats[skillsCharId]) {
    skillsCharId = candidates[0] ?? Object.keys(partyStats)[0] ?? null;
  }
  if (!skillsNodeId || !skillNodeDef(skillsNodeId)) skillsNodeId = skillTreeDef?.nodes[0]?.id ?? null;
  renderSkills();
  skillsStatus('');
  void showScreen('rpg-skills');
}

function renderSkills() {
  renderSkillTabs();
  renderSkillTree();
  renderSkillDetail(false);
  const info = partyStats[skillsCharId];
  select('rpg-skills-sp').textContent = info?.sp ?? 0;
}

function renderSkillTabs() {
  const box = select('rpg-skills-tabs');
  box.replaceChildren();
  for (const [id, character] of Object.entries(cast)) {
    if (character.hidden || !partyStats[id]) continue;
    const info = partyStats[id];
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'rpg-skills-tab';
    tab.classList.toggle('rpg-selected', id === skillsCharId);
    tab.setAttribute('aria-pressed', String(id === skillsCharId));
    const image = document.createElement('img');
    image.className = 'rpg-skills-tab-image';
    image.alt = '';
    const path = portraitPath(character);
    if (path) image.src = path;
    else image.hidden = true;
    const name = document.createElement('strong');
    name.textContent = character.name;
    const sub = document.createElement('span');
    sub.className = 'rpg-note';
    sub.textContent = `Lv ${info.level}・SP ${info.sp ?? 0}`;
    tab.append(image, name, sub);
    tab.addEventListener('click', () => {
      skillsCharId = id;
      renderSkills();
    });
    box.append(tab);
  }
}

function renderSkillTree() {
  const box = select('rpg-skills-tree');
  box.replaceChildren();
  if (!skillTreeDef || !skillsCharId) return;
  const unlocked = new Set(partyStats[skillsCharId]?.unlocked ?? []);

  const legend = document.createElement('div');
  legend.className = 'rpg-tree-legend';
  for (const branch of skillTreeDef.branches) {
    const chip = document.createElement('span');
    chip.className = `rpg-tree-chip rpg-branch-${branch.id}`;
    chip.textContent = branch.name;
    legend.append(chip);
  }
  box.append(legend);

  const canvas = document.createElement('div');
  canvas.className = 'rpg-tree-canvas';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 300 520');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.classList.add('rpg-tree-lines');
  const position = node => ({ x: TREE_COLUMNS[node.branch], y: TREE_ROW_Y[node.depth] });
  const addLine = (from, to, on) => {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', from.x); line.setAttribute('y1', from.y);
    line.setAttribute('x2', to.x); line.setAttribute('y2', to.y);
    if (on) line.classList.add('rpg-line-on');
    svg.append(line);
  };
  for (const node of skillTreeDef.nodes) {
    const at = position(node);
    if (!node.requires.length) addLine(at, TREE_ROOT, unlocked.has(node.id));
    for (const reqId of node.requires) {
      addLine(at, position(skillNodeDef(reqId)), unlocked.has(reqId) && unlocked.has(node.id));
    }
  }
  canvas.append(svg);

  const root = document.createElement('div');
  root.className = 'rpg-node rpg-node-root';
  root.style.left = `${TREE_ROOT.x / 300 * 100}%`;
  root.style.top = `${TREE_ROOT.y / 520 * 100}%`;
  root.textContent = '基礎';
  canvas.append(root);

  for (const node of skillTreeDef.nodes) {
    const at = position(node);
    const state = unlocked.has(node.id) ? 'unlocked'
      : node.requires.every(id => unlocked.has(id)) ? 'available' : 'locked';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `rpg-node rpg-branch-${node.branch} rpg-node-${state}`;
    if (node.id === skillsNodeId) button.classList.add('rpg-node-selected');
    button.style.left = `${at.x / 300 * 100}%`;
    button.style.top = `${at.y / 520 * 100}%`;
    button.textContent = node.name;
    button.setAttribute('aria-label',
      `${node.name}（${skillBranchName(node.branch)}、必要SP ${node.cost}、${state === 'unlocked' ? '解放済み' : state === 'available' ? '解放可能' : '前提未解放'}）`);
    button.addEventListener('click', () => {
      skillsNodeId = node.id;
      renderSkillTree();
      renderSkillDetail(true);
    });
    canvas.append(button);
    const caption = document.createElement('span');
    caption.className = 'rpg-node-caption';
    caption.style.left = `${at.x / 300 * 100}%`;
    caption.style.top = `${(at.y + 46) / 520 * 100}%`;
    caption.textContent = state === 'unlocked' ? '解放済み' : `SP ${node.cost}`;
    canvas.append(caption);
  }
  box.append(canvas);
}

function renderSkillDetail(animate) {
  const panel = select('rpg-skills-detail');
  panel.replaceChildren();
  const node = skillNodeDef(skillsNodeId);
  const info = partyStats[skillsCharId];
  if (!node || !info) {
    const line = document.createElement('p');
    line.className = 'rpg-note';
    line.textContent = 'ノードを選んでください。';
    panel.append(line);
    return;
  }
  const unlocked = new Set(info.unlocked ?? []);
  const isUnlocked = unlocked.has(node.id);
  const prereqsMet = node.requires.every(id => unlocked.has(id));
  const canUnlock = !isUnlocked && prereqsMet && info.sp >= node.cost;

  const title = document.createElement('h3');
  title.textContent = node.name;
  const meta = document.createElement('p');
  meta.className = 'rpg-detail-meta';
  meta.textContent = `${skillBranchName(node.branch)}　必要SP ${node.cost}`;
  const description = document.createElement('p');
  description.textContent = node.description;
  panel.append(title, meta, description);

  const condTitle = document.createElement('p');
  condTitle.className = 'rpg-detail-cond-title';
  condTitle.textContent = '解放条件';
  panel.append(condTitle);
  if (!node.requires.length) {
    const line = document.createElement('p');
    line.className = 'rpg-detail-cond';
    line.textContent = '前提なし（いつでも解放可能）';
    panel.append(line);
  }
  for (const reqId of node.requires) {
    const line = document.createElement('p');
    line.className = 'rpg-detail-cond';
    line.textContent = `${skillNodeDef(reqId)?.name ?? reqId}：${unlocked.has(reqId) ? '解放済み ✓' : '未解放'}`;
    panel.append(line);
  }

  const state = document.createElement('p');
  state.className = 'rpg-detail-state';
  state.textContent = isUnlocked ? '解放済みです。効果は戦闘に反映されています。'
    : !prereqsMet ? '前提スキルが未解放です。'
    : info.sp < node.cost ? `SPが ${node.cost - info.sp} 不足しています。`
    : '解放できます。';
  panel.append(state);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'primary rpg-unlock-button';
  button.textContent = isUnlocked ? '解放済み' : `解放する（SP ${node.cost}）`;
  button.disabled = !canUnlock;
  button.addEventListener('click', () => { void unlockSkillNode(node); });
  panel.append(button);

  if (!isUnlocked) {
    const spLine = document.createElement('p');
    spLine.className = 'rpg-note';
    spLine.textContent = `現在SP ${info.sp} / 消費後 ${Math.max(0, info.sp - node.cost)}`;
    panel.append(spLine);
  }
  if (animate && !reducedMotion.matches) {
    panel.classList.remove('rpg-pop');
    void panel.offsetWidth;
    panel.classList.add('rpg-pop');
  }
}

async function unlockSkillNode(node) {
  try {
    const data = await request('/api/rpg/skills/unlock', {
      method: 'POST',
      body: JSON.stringify({ characterId: skillsCharId, nodeId: node.id }),
    });
    partyStats = data.partyStats;
    renderSkills();
    skillsStatus(`「${node.name}」を解放した。`);
  } catch (error) {
    skillsStatus(error.message);
  }
}

// 戦闘画面の初期化（探索のエンカウントから呼ばれる）。
function initBattle({ battleId: id, battle: state }) {
  battleId = id;
  battle = state;
  pending = {};
  // 戦闘ユニットが持つ技からもモーションを登録する（/api/rpg 未取得でも引けるように）。
  registerSkillAnims(battle.units.filter(u => u.side === 'party').map(u => u.skills));
  select('rpg-result').hidden = true;
  select('rpg-log').replaceChildren();
  targetUid = aliveUnits('enemy')[0]?.uid;
  renderField();
  const foe = aliveUnits('enemy')[0];
  log(foe ? `${foe.name}が あらわれた！` : '敵が あらわれた！');
  nextPrompt();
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
    const mpText = document.createElement('span');
    mpText.className = 'rpg-mp-text';
    mpText.textContent = `MP ${unit.mp}/${unit.maxMp}`;
    box.append(label, hpBar(unit), image, hpText, mpText);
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
  closeSkillPanel(true);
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
  // スキルボタンは技一覧パネルを開く（ステップ7）。使える技が1つもない
  // （全てMP不足）ときは開けない。
  skill.textContent = 'スキル';
  skill.disabled = !(actor.skills ?? []).some(s => actor.mp >= s.mpCost);
}

// 技一覧パネル（ステップ7）：現在の行動キャラの技を名前・消費MP・威力つきで
// 並べ、MPが足りる技だけ選べる。出現はメニュー相当 250ms、退場は 150ms。
function openSkillPanel() {
  const actor = battle.units.find(u => u.uid === currentActor);
  if (!actor || resolving) return;
  const list = select('rpg-skill-list');
  list.replaceChildren();
  for (const skill of actor.skills ?? []) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rpg-skill-option';
    button.setAttribute('role', 'option');
    const name = document.createElement('span');
    name.textContent = skill.name;
    const meta = document.createElement('span');
    meta.className = 'rpg-skill-meta';
    meta.textContent = `MP ${skill.mpCost}・威力 ${skill.power}`;
    button.append(name, meta);
    button.disabled = actor.mp < skill.mpCost;
    button.setAttribute('aria-label',
      `${skill.name}（消費MP ${skill.mpCost}、威力 ${skill.power}${button.disabled ? '、MP不足' : ''}）`);
    button.addEventListener('click', () => chooseSkill(skill.id));
    list.append(button);
  }
  select('rpg-command-buttons').hidden = true;
  select('rpg-target-note').hidden = true;
  const panel = select('rpg-skill-panel');
  panel.classList.remove('rpg-closing');
  panel.hidden = false;
}

async function closeSkillPanel(instant = false) {
  const panel = select('rpg-skill-panel');
  if (panel.hidden) return;
  if (!instant && !reducedMotion.matches) {
    panel.classList.add('rpg-closing');
    await wait(150);
    panel.classList.remove('rpg-closing');
  }
  panel.hidden = true;
  select('rpg-command-buttons').hidden = false;
  select('rpg-target-note').hidden = false;
}

function chooseSkill(skillId) {
  if (!currentActor || resolving) return;
  if (!aliveUnits('enemy').some(u => u.uid === targetUid)) {
    targetUid = aliveUnits('enemy')[0]?.uid;
  }
  pending[currentActor] = { type: 'skill', skillId, targetUid };
  currentActor = undefined;
  nextPrompt();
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
    // フレーム素材の読み込みが終わっていなければ少しだけ待つ（失敗時はフォールバック）。
    await Promise.race([ensureFrameAnims(), wait(2500)]);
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

// フレーム再生中は renderField() でDOMを作り直せないため、対象ユニットの
// HPバー・HP数値だけを直接更新する。
function updateUnitHp(uid) {
  const unit = battle.units.find(u => u.uid === uid);
  const box = unitElement(uid);
  if (!unit || !box) return;
  const hp = hpOf(unit);
  const fill = box.querySelector('.rpg-hp-fill');
  if (fill) {
    fill.style.width = `${Math.max(0, hp / unit.maxHp * 100)}%`;
    fill.classList.toggle('rpg-hp-low', hp / unit.maxHp <= 0.25);
  }
  const text = box.querySelector('.rpg-hp-text');
  if (text) text.textContent = `HP ${hp}/${unit.maxHp}`;
  if (hp <= 0) box.classList.add('rpg-down');
}

function showDamageNumber(box, damage) {
  const el = document.createElement('span');
  el.className = 'rpg-damage';
  el.textContent = damage;
  box.append(el);
  setTimeout(() => el.remove(), 900);
}

// 炎の残り火のような簡易パーティクル（被弾位置から飛び散る火の粉）。
function spawnEmbers(box) {
  const wrap = document.createElement('span');
  wrap.className = 'rpg-embers';
  for (let i = 0; i < 10; i++) {
    const dot = document.createElement('i');
    const angle = Math.random() * Math.PI * 2;
    const dist = 26 + Math.random() * 46;
    dot.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    dot.style.setProperty('--dy', `${Math.sin(angle) * dist - 18}px`);
    dot.style.animationDelay = `${Math.random() * 90}ms`;
    wrap.append(dot);
  }
  box.append(wrap);
  setTimeout(() => wrap.remove(), 780);
}

function shakeField(strong) {
  const view = select('rpg-battle');
  view.classList.remove('rpg-shake', 'rpg-shake-strong');
  void view.offsetWidth;
  view.classList.add(strong ? 'rpg-shake-strong' : 'rpg-shake');
  setTimeout(() => view.classList.remove('rpg-shake', 'rpg-shake-strong'), 400);
}

// マニフェストのタイミングどおりにフレームを切り替える。インパクトの
// フレームが表示される瞬間に onImpact() を呼び、ダメージ表示を同期させる。
// prefers-reduced-motion では構え→インパクトの静止画2枚に落とす。
async function playFrameAnim(actorBox, anim, onImpact) {
  const frame = document.createElement('img');
  frame.className = 'rpg-anim-frame';
  frame.alt = '';
  actorBox.classList.add('rpg-animating');
  actorBox.append(frame);
  try {
    if (reducedMotion.matches) {
      frame.src = anim.images[0].src;
      await wait(160);
      frame.src = anim.images[anim.manifest.impactIndex].src;
      onImpact();
      await wait(160);
      return;
    }
    for (let i = 0; i < anim.manifest.frames.length; i++) {
      frame.src = anim.images[i].src;
      if (i === anim.manifest.impactIndex) onImpact();
      await wait(anim.manifest.frames[i].duration);
    }
  } finally {
    frame.remove();
    actorBox.classList.remove('rpg-animating');
  }
}

async function playEvents(events) {
  for (const event of events) {
    const actor = unitElement(event.actor);
    if (event.type === 'attack' || event.type === 'skill') {
      const actorUnit = battle.units.find(u => u.uid === event.actor);
      // 通常攻撃はキャラ単位、技は技（skillId）ごとにマニフェストを引く。
      const anim = actorUnit?.side === 'party'
        ? (event.type === 'skill'
          ? frameAnimCache.get(`skill:${event.skillId}`)
          : frameAnimCache.get(`${actorUnit.name}:attack`)) : null;
      const message = `${unitName(event.actor)} の${event.type === 'skill' ? (event.skillName ?? 'スキル') : 'こうげき'}！ ${unitName(event.target)} に ${event.damage} のダメージ${event.defended ? '（防御で軽減）' : ''}`;
      if (anim && actor) {
        await playFrameAnim(actor, anim, () => {
          const target = unitElement(event.target);
          target?.classList.add('rpg-hit');
          displayHp?.set(event.target, event.targetHp);
          log(message);
          if (target) {
            updateUnitHp(event.target);
            showDamageNumber(target, event.damage);
            if (!reducedMotion.matches) {
              shakeField(event.type === 'skill');
              spawnEmbers(target);
            }
          }
        });
        unitElement(event.target)?.classList.remove('rpg-hit');
        continue;
      }
      const target = unitElement(event.target);
      const side = actorUnit?.side;
      actor?.classList.add(side === 'party' ? 'rpg-dash-right' : 'rpg-dash-left');
      await sleep(260);
      target?.classList.add('rpg-hit');
      displayHp?.set(event.target, event.targetHp);
      log(message);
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

async function showResult(data) {
  const panel = select('rpg-result');
  const body = select('rpg-result-body');
  body.replaceChildren();
  // 戦闘後のHP・経験値はサーバ側ストアが正。表示を最新にそろえる。
  try {
    const rpg = await request('/api/rpg');
    partyStats = rpg.partyStats;
  } catch { /* 表示の更新に失敗しても結果表示は続ける */ }
  // 探索から来た戦闘は、サーバが返した最新の探索状態へ同期する。
  // 勝利ならシンボル消滅済みの同じ探索を再開でき、敗北・逃走なら探索は破棄済み。
  if (data.run) run = { ...data.run, partyIds: run?.partyIds ?? [...selected] };
  else if (battle.status !== 'victory') run = null;
  const continueButton = select('rpg-continue');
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
    for (const item of data.loot ?? []) {
      const total = data.inventory?.find(entry => entry.itemId === item.itemId)?.count;
      const line = document.createElement('p');
      line.textContent = `戦利品：${item.name} ×${item.count}`
        + (total ? `（所持 計${total}）` : '');
      body.append(line);
      log(`戦利品 ${item.name} ×${item.count} を手に入れた`);
    }
    const note = document.createElement('p');
    note.textContent = 'HPは回復していない。続けるか、拠点に戻って休むか選べる。';
    body.append(note);
    continueButton.hidden = false;
  } else if (battle.status === 'defeat') {
    select('rpg-result-title').textContent = '敗北…';
    const line = document.createElement('p');
    line.textContent = 'パーティは全滅した。拠点へ運ばれ、全員のHPが回復した。';
    body.append(line);
    continueButton.hidden = true;
  } else {
    select('rpg-result-title').textContent = '戦闘終了';
    const line = document.createElement('p');
    line.textContent = '拠点へ逃げ帰った。';
    body.append(line);
    continueButton.hidden = true;
  }
  panel.hidden = false;
}

select('rpg-button').addEventListener('click', openRpg);
select('rpg-back').addEventListener('click', closeRpg);
select('home').addEventListener('click', () => { select('rpg-view').hidden = true; });
select('rpg-hub-party-button').addEventListener('click', () => { renderRoster(); status(''); void showScreen('rpg-setup'); });
select('rpg-hub-skills').addEventListener('click', openSkills);
select('rpg-skills-back').addEventListener('click', () => { renderHub(); void showScreen('rpg-hub'); });
select('rpg-setup-done').addEventListener('click', () => { renderHub(); void showScreen('rpg-hub'); });
select('rpg-hub-explore').addEventListener('click', () => { renderAreas(); void showScreen('rpg-areas'); });
select('rpg-areas-back').addEventListener('click', () => { void showScreen('rpg-hub'); });
select('rpg-hub-rest').addEventListener('click', () => { void restAtHub(); });
select('rpg-explore-next').addEventListener('click', () => { void stepExplore(); });
select('rpg-explore-retreat').addEventListener('click', () => { void retreatToHub(); });
select('rpg-continue').addEventListener('click', () => {
  // 勝利した探索が残っていれば同じ位置から再開し、なければ同じエリアを新規に始める。
  if (run && run.status === 'exploring') {
    renderExplore('探索をつづける。');
    void showScreen('rpg-explore');
  } else {
    void startExplore(run?.areaId ?? 'forest');
  }
});
select('rpg-to-hub').addEventListener('click', () => {
  run = null;
  renderHub();
  hubStatus('');
  void showScreen('rpg-hub');
});
select('rpg-skill-back').addEventListener('click', () => { void closeSkillPanel(); });
select('rpg-commands').addEventListener('click', event => {
  const type = event.target.closest('[data-command]')?.dataset.command;
  if (!type || !currentActor || resolving) return;
  // スキルボタンは即確定ではなく、技一覧パネルを開く（選択は chooseSkill）。
  if (type === 'skill') { openSkillPanel(); return; }
  if (type === 'attack' && !aliveUnits('enemy').some(u => u.uid === targetUid)) {
    targetUid = aliveUnits('enemy')[0]?.uid;
  }
  pending[currentActor] = { type, targetUid };
  currentActor = undefined;
  nextPrompt();
});
