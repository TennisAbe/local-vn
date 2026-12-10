import { createCharacterImageEditor } from './character-editor.js';
import { speakersOnStage } from './stage-portraits.js';

const select = id => document.getElementById(id);
const reply = select('reply');
const notice = select('notice');
const createForm = select('create-form');
const locationDialog = select('location-dialog');
const locationForm = select('location-form');
const historyDialog = select('history');
const historyContent = select('history-content');
const memoryDialog = select('memory-dialog');
const candidateDialog = select('candidate-dialog');
const modelsForm = select('model-form');
const charactersForm = select('characters-form');
const characterPicker = select('character-picker');

let session;
let cast = {};
let locations = [];
let expressionLabels = {};
let imageGenerationConfigured = false;
let imageGenerationSetup = '';
let candidate;
let busy = false;
let listScroll = 0;
let navigation = 0;
let profileRequest = 0;
let portraitDetailsKey;
let modelProviders = [];
let worldVersion = 0;
let imagePoll;

function updateWorld(world) {
  if (!world) return;
  const version = ++worldVersion;
  clearTimeout(imagePoll);
  cast = world.cast;
  expressionLabels = world.expressionLabels;
  locations = world.locations;
  imageGenerationConfigured = world.imageGenerationConfigured;
  imageGenerationSetup = world.imageGenerationSetup;
  select('location-list').replaceChildren(...locations.map(({ name }) => new Option(name, name)));
  if ([...Object.values(cast), ...locations].some(asset => asset.imageStatus === 'pending')) {
    imagePoll = setTimeout(() => pollImages(version), 700);
  }
}

async function pollImages(version) {
  if (version !== worldVersion) return;
  try {
    const world = await request('/api/world');
    if (version !== worldVersion) return;
    updateWorld(world);
    if (session) renderSceneArtwork();
    if (select('characters-dialog').open) renderProfilePortrait();
  } catch {
    if (version === worldVersion) imagePoll = setTimeout(() => pollImages(version), 1500);
  }
}

function showSession(next) {
  updateWorld(next.world);
  session = next;
}

async function request(path, payload) {
  const response = await fetch(path, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function api(path, payload) {
  return request('/api/sessions' + path, payload);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function blocks() {
  return session.awaitingReply ? [] : session.turns.at(-1)?.blocks ?? session.intro;
}

function companionId(scene) {
  const id = scene?.companion;
  return id && Object.hasOwn(cast, id) ? id : 'shuka';
}

function speakerName(id) {
  return id === 'protagonist' ? session.protagonist : cast[id]?.name;
}

function turnSpeakerName(turn, id) {
  return speakerName(id) || turn?.characterVoices?.find(voice => voice.id === id)?.name
    || (turn?.characterVoice?.id === id ? turn.characterVoice.name : '');
}

const preparedPortraits = new Map();

function preloadPortrait(path) {
  if (!preparedPortraits.has(path)) {
    const preload = new Image();
    preload.src = path;
    preparedPortraits.set(path, preload.decode().catch(error => {
      preparedPortraits.delete(path);
      throw error;
    }));
    if (preparedPortraits.size > 24) preparedPortraits.delete(preparedPortraits.keys().next().value);
  }
  return preparedPortraits.get(path);
}

function portrait(image, character, expression = 'neutral') {
  image.alt = character?.name ?? '';
  image.toggleAttribute('data-generated', character?.generated === true);
  const path = character?.expressions?.[expression]
    ?? (expression === 'smile' ? character?.expressions?.happy : undefined)
    ?? character?.expressions?.neutral ?? character?.portrait;
  const request = path ?? '';
  if (image.dataset.requested === request) return;
  image.dataset.requested = request;
  const show = () => {
    image.toggleAttribute('data-transparent', character?.transparentPortrait === true || Boolean(character?.expressions?.neutral));
    delete image.dataset.failed;
    if (path) image.src = path;
    else { image.hidden = true; image.removeAttribute('src'); }
  };
  if (!path || image.hidden || !image.hasAttribute('src')) show();
  else if (image.getAttribute('src') !== path) {
    // Decode the next image while the current one remains visible.
    preloadPortrait(path).then(() => {
      if (image.dataset.requested === request) show();
    }).catch(() => {
      if (image.dataset.requested !== request) return;
      delete image.dataset.requested;
      if (expression !== 'neutral') portrait(image, character);
    });
  }
}

function watchPortrait(image, onChange = () => {}) {
  image.addEventListener('load', () => {
    image.hidden = false;
    delete image.dataset.failed;
    onChange();
  });
  image.addEventListener('error', () => {
    image.hidden = true;
    image.dataset.failed = 'true';
    onChange();
  });
}

function renderPortraits(items, speaker, introStart) {
  const row = select('cast-row');
  const actor = Object.values(cast).find(character => character.name === session.protagonist);
  const inPrologue = !session.turns.length && !session.awaitingReply;
  const read = items.slice(introStart ?? 0, session.cursor + 1);
  const earlier = [];
  if (!inPrologue) {
    const previous = session.awaitingReply ? session.turns : session.turns.slice(0, -1);
    const changesPlace = !session.awaitingReply && session.turns.at(-1)?.sceneBefore?.place !== session.scene.place
      && Boolean(session.turns.at(-1)?.sceneBefore?.place);
    if (!changesPlace) {
      const boundary = previous.findLastIndex(turn => turn.scene?.place !== session.scene.place);
      const samePlace = previous.slice(boundary + 1);
      const introPlace = session.intro.findLastIndex(block => block.place);
      if (!session.awaitingReply && boundary === -1 && session.intro[introPlace]?.place === session.scene.place) {
        earlier.push(...session.intro.slice(introPlace));
      }
      for (const turn of samePlace) earlier.push(...turn.blocks);
    }
  }
  const visible = speakersOnStage([...earlier, ...read], id => id === 'protagonist' ? Boolean(actor) :
    Object.hasOwn(cast, id) && !cast[id].hidden && (inPrologue || session.scene.participants.includes(id)));
  const moods = new Map();
  if (introStart === undefined && session.turns.length) {
    const earlier = session.awaitingReply ? session.turns.slice(-3) : session.turns.slice(-4, -1);
    for (const turn of earlier.reverse()) {
      if (turn.scene?.place !== session.scene.place) break;
      for (const block of [...turn.blocks].reverse()) {
        const actor = block.expressionActor ?? block.speaker;
        if (block.expression && actor && !moods.has(actor)) moods.set(actor, block.expression);
      }
    }
  }
  for (const block of read) {
    const actor = block.expressionActor ?? block.speaker;
    if (block.expression && actor) moods.set(actor, block.expression);
  }
  const slots = new Map([...row.children].map(slot => [slot.dataset.character, slot]));
  for (const [index, id] of visible.entries()) {
    const character = id === 'protagonist' ? actor : cast[id];
    let slot = slots.get(id);
    slots.delete(id);
    if (!slot) {
      slot = element('div', '', 'cast-slot');
      slot.dataset.character = id;
      const image = element('img', '', 'cast-portrait');
      image.hidden = true;
      watchPortrait(image, updatePortraitStatus);
      const loading = element('span', '立ち絵を生成中', 'asset-loading');
      loading.setAttribute('role', 'status');
      const icon = element('span', '', 'asset-spinner');
      icon.setAttribute('aria-hidden', 'true');
      loading.prepend(icon);
      slot.append(image, loading);
    }
    if (row.children[index] !== slot) row.insertBefore(slot, row.children[index] ?? null);
    portrait(slot.firstElementChild, character, moods.get(id));
    slot.style.setProperty('--portrait-scale', (character?.portraitScale ?? 100) / 100);
    slot.dataset.speaking = String(id === speaker);
    slot.lastElementChild.hidden = character?.imageStatus !== 'pending' || Boolean(character.expressions?.neutral);
  }
  for (const slot of slots.values()) slot.remove();
  for (const block of items.slice(session.cursor + 1, session.cursor + 4)) {
    const id = block.expressionActor ?? block.speaker;
    const path = cast[id]?.expressions?.[block.expression];
    if (path) preloadPortrait(path).catch(() => {});
  }
  row.dataset.count = visible.length;
  row.classList.toggle('has-speaker', Boolean(speaker));
  updatePortraitStatus();
}

function updatePortraitStatus() {
  const messages = [];
  const missing = session ? [...select('cast-row').querySelectorAll('img')]
    .filter(image => image.alt && (!image.hasAttribute('src') || image.dataset.failed)) : [];
  const generated = missing.filter(image => image.hasAttribute('data-generated'));
  const library = missing.filter(image => !image.hasAttribute('data-generated')
    && !cast[image.parentElement.dataset.character]?.manual);
  const manual = missing.filter(image => cast[image.parentElement.dataset.character]?.manual);
  const unavailable = generated.filter(image => cast[image.parentElement.dataset.character]?.imageStatus !== 'pending');
  if (unavailable.length && imageGenerationConfigured) {
    messages.push(`${unavailable.map(image => image.alt).join('・')}の立ち絵を表示できません。キャラ設定から再生成できます。`);
  }
  const needsImport = !Object.values(cast).some(character => (character.portrait || character.expressions?.neutral) && !character.generated);
  select('portrait-help').hidden = !needsImport && !library.length;
  if (needsImport) {
    messages.push('既存キャラの立ち絵を表示するには、キャラクター資料を取り込んでください。');
  } else if (library.length) {
    messages.push(`${library.map(image => image.alt).join('・')}の立ち絵を読み込めません。キャラ資料を確認してください。`);
  }
  if (manual.length) messages.push(`${manual.map(image => image.alt).join('・')}の立ち絵はキャラ設定で登録できます。`);
  const place = locations.find(location => location.name === select('place').textContent);
  const missingBackground = session && place?.generated && !place.image;
  if (session && place?.imageStatus === 'failed') {
    messages.push(`背景の生成に失敗しました［${place.imageError.code}］${place.imageError.message}`);
  } else if (missingBackground && imageGenerationConfigured && place.imageStatus !== 'pending') {
    messages.push('背景を表示できません。同じ場所を選び直すと生成を試せます。');
  }
  if ((generated.length || missingBackground) && !imageGenerationConfigured) {
    messages.push(imageGenerationSetup);
  }
  const message = messages.join(' ');
  select('portrait-status-text').textContent = message;
  select('portrait-status').hidden = !message;
}

function backgroundFor(place) {
  const image = locations.find(location => location.name === place)?.image;
  return image ? `url("${image}")` : null;
}

function providerName(id) {
  return id === 'chutes' ? 'Chutes' : 'DeepInfra';
}

function modelLabel(model, provider, configured) {
  const options = modelProviders.find(option => option.id === provider)?.models;
  select('model-label').textContent = options?.find(option => option.id === model)?.label
    ?? model.split('/').at(-1).replace(/^DeepSeek-V\d+(?:\.\d+)?-/u, '');
  select('model-button').title = configured ? `${providerName(provider)} · ${model}` : `${providerName(provider)} API キー未設定`;
  select('model-button').dataset.state = configured ? 'configured' : 'unconfigured';
}

function fillCompanions(form, active = 'shuka') {
  const picker = form.elements.namedItem('companion');
  const groups = new Map();
  for (const [id, character] of Object.entries(cast)) {
    if (id === 'protagonist' || character.hidden) continue;
    const label = character.world || '登場キャラ';
    if (!groups.has(label)) {
      const group = document.createElement('optgroup');
      group.label = label;
      groups.set(label, group);
    }
    const option = element('option', character.name);
    option.value = id;
    groups.get(label).append(option);
  }
  picker.replaceChildren(...(groups.size ? groups.values() : [new Option('会話相手なし', '')]));
  if (cast[active] && !cast[active].hidden) picker.value = active;
}

function controls() {
  const active = Boolean(session);
  const readingIntro = active && !session.turns.length && !session.awaitingReply
    && session.intro[0]?.place && session.cursor < session.intro.length - 1;
  select('back').disabled = busy;
  select('send').disabled = busy || readingIntro || !reply.value.trim();
  reply.placeholder = readingIntro ? 'プロローグを最後まで読むと入力できます' : '台詞を入力、行動は * で囲む';
  reply.readOnly = Boolean(readingIntro);
  select('previous').disabled = busy || !active || session.cursor === 0;
  select('next').disabled = busy || !active || session.cursor >= blocks().length - 1;
  select('regenerate').disabled = busy || !active || !session.turns.length || session.awaitingReply === true;
  select('model-button').disabled = busy;
  select('characters-button').disabled = busy || !Object.keys(cast).length;
  select('accept').disabled = busy || candidate?.turn.replyStatus === 'empty';
  select('location-button').disabled = busy;
  select('save-memory').disabled = busy || !active;
  select('memory-button').disabled = select('history-memory').disabled = busy || !active;
  if (historyDialog.open) {
    for (const button of historyContent.querySelectorAll('.restart-turn')) button.disabled = busy;
  }
}

function renderSceneArtwork(items = blocks()) {
  const introStart = !session.turns.length && !session.awaitingReply
    ? items.slice(0, session.cursor + 1).findLastIndex(block => block.place) : -1;
  const place = items[introStart]?.place ?? session.scene.place;
  select('place').textContent = place;
  select('stage').style.setProperty('--place-image', backgroundFor(place));
  const block = items[session.cursor];
  select('background-loading').hidden = locations.find(location => location.name === place)?.imageStatus !== 'pending';
  renderPortraits(items, block?.kind === 'speech' ? block.speaker : null, introStart < 0 ? undefined : introStart);
}

function render(changedLine = true) {
  const items = blocks();
  const block = items[session.cursor];
  select('novel-title').textContent = session.title;
  const speaker = block?.kind === 'speech' ? turnSpeakerName(session.turns.at(-1), block.speaker) || block.name : '';
  select('speaker').textContent = speaker || '';
  select('speaker').hidden = !speaker;
  renderSceneArtwork(items);
  select('line').textContent = block?.text ?? (session.draftInput
    ? '入力を編集して、このターンからやり直せます。' : '入力欄から物語をはじめてください。');
  select('reply-status').hidden = session.awaitingReply || session.turns.at(-1)?.replyStatus !== 'empty';
  if (changedLine) select('reading').scrollTop = 0;
  select('page').textContent = items.length ? `${session.cursor + 1} / ${items.length}` : '';
  if (changedLine && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    select('reading').animate([{ opacity: 0.4 }, { opacity: 1 }], 180);
  }
  controls();
}

function setPlaying(playing) {
  document.body.classList.toggle('is-playing', playing);
  select('home').hidden = playing;
  select('novel-heading').hidden = !playing;
  select('novel-view').hidden = !playing;
  select('list-view').hidden = playing;
  select('history-button').hidden = !playing;
  select('memory-button').hidden = !playing;
}

async function showList(ticket) {
  session = undefined;
  setPlaying(false);
  const { sessions, model, provider, configured, ...world } = await api('');
  if (ticket !== navigation) return;
  updateWorld(world);
  updatePortraitStatus();
  select('characters-button').disabled = busy;
  modelLabel(model, provider, configured);
  select('session-list').replaceChildren(...sessions.map(item => {
    const link = element('a', '', 'session-card');
    link.href = '#' + item.id;
    const details = element('div', '', 'session-details');
    details.append(
      element('span', item.scene.place, 'session-location'),
      element('h2', item.title),
      element('p', '主人公　' + item.protagonist),
    );
    const footer = element('div', '', 'session-footer');
    const date = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.updatedAt));
    footer.append(element('time', date), element('span', '再開 →'));
    link.append(details, footer);
    link.style.setProperty('--place-image', backgroundFor(item.scene.place));
    return link;
  }));
  scrollTo(0, listScroll);
}

async function route() {
  const ticket = ++navigation;
  candidateDialog.close();
  memoryDialog.close();
  historyDialog.close();
  const id = location.hash.slice(1);
  try {
    select('list-status').textContent = '';
    if (!id) return await showList(ticket);
    if (!select('list-view').hidden) listScroll = scrollY;
    if (!Object.keys(cast).length) {
      await showList(ticket);
      if (ticket !== navigation) return;
    }
    const next = await api('/' + encodeURIComponent(id));
    if (ticket !== navigation) return;
    showSession(next);
    reply.value = next.draftInput ?? '';
    notice.textContent = '';
    setPlaying(true);
    render();
    if (next.draftInput) reply.focus({ preventScroll: true });
    if (next.candidate) showCandidate(next.candidate);
    scrollTo(0, 0);
  } catch (error) {
    if (ticket !== navigation) return;
    if (select('list-view').hidden) notice.textContent = error.message;
    else select('list-status').textContent = error.message;
  }
}

async function perform(work, { message = '', status = notice } = {}) {
  if (busy || !session) return;
  const active = session;
  busy = true;
  status.textContent = message;
  select('save-state').textContent = '処理中';
  controls();
  try {
    await work(active, (action, data) => api('/' + active.id + '/' + action, { ...data, revision: active.revision }));
    status.textContent = '';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = false;
    select('save-state').textContent = '自動保存';
    controls();
  }
}

function historyBlock(block, turn) {
  const line = element('p', block.text, 'history-line');
  if (block.kind === 'speech') {
    line.prepend(element('strong', turnSpeakerName(turn, block.speaker) || block.name || '不明'));
  } else {
    line.classList.add('narration');
  }
  return line;
}

function turnVoice(turn) {
  const details = document.createElement('details');
  details.className = 'turn-voice';
  details.append(element('summary', '生成時のキャラ設定'));
  const voices = turn.characterVoices ?? (turn.characterVoice ? [turn.characterVoice] : []);
  if (!voices.length) {
    details.append(element('p', 'このターンの生成時設定は記録されていません。'));
  }
  const settings = document.createElement('dl');
  const rows = voices.flatMap(voice => [
    ['話者', `${voice.name}（${voice.id}）`],
    ['一人称', voice.pronoun],
    ['主人公の呼び方', voice.address],
  ]);
  if (typeof turn.thinking === 'boolean') rows.push(['Thinking', turn.thinking ? 'ON' : 'OFF']);
  if (turn.usage) {
    const { input, output, cached } = turn.usage;
    rows.push(['使用トークン', `入力 ${input.toLocaleString('ja-JP')}（キャッシュ ${cached.toLocaleString('ja-JP')}） / 出力 ${output.toLocaleString('ja-JP')}`]);
  }
  for (const [label, value] of rows) {
    settings.append(element('dt', label), element('dd', value || '未設定'));
  }
  if (rows.length) details.append(settings);
  return details;
}

reply.addEventListener('input', controls);
reply.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    select('composer').requestSubmit();
  }
});

select('composer').addEventListener('submit', event => {
  event.preventDefault();
  const raw = reply.value;
  if (select('send').disabled) return;
  perform(async (active, post) => {
    const saved = await post('turns', { raw });
    if (session !== active) return;
    showSession(saved);
    if (reply.value === raw) reply.value = '';
    if (document.activeElement === reply && matchMedia('(pointer: coarse)').matches) reply.blur();
    render();
  }, { message: '入力を校正して返信を生成中…' });
});

function stepLine(offset) {
  return perform(async (active, post) => {
    const saved = await post('cursor', { cursor: active.cursor + offset });
    if (session !== active) return;
    session = saved;
    render();
  });
}

select('previous').addEventListener('click', () => stepLine(-1));
select('next').addEventListener('click', () => stepLine(1));

const placePicker = locationForm.elements.namedItem('place');
const newPlace = locationForm.elements.namedItem('newPlace');
const backgroundRetry = locationForm.elements.namedItem('regenerate');
const backgroundDetail = locationForm.elements.namedItem('detail');
function toggleBackgroundDetail() {
  const editing = !newPlace.disabled || (backgroundRetry.checked && !backgroundRetry.disabled);
  select('background-detail-option').hidden = !editing;
  backgroundDetail.disabled = !editing;
}
function toggleNewPlace() {
  const typing = placePicker.value === '__new__';
  const location = locations.find(item => item.name === placePicker.value);
  select('new-place-option').hidden = !typing;
  newPlace.required = typing;
  newPlace.disabled = !typing;
  const canRegenerate = location?.generated && imageGenerationConfigured;
  select('background-retry-option').hidden = !canRegenerate;
  backgroundRetry.disabled = !canRegenerate || location.imageStatus === 'pending';
  backgroundRetry.checked = !backgroundRetry.disabled && !location.image;
  backgroundDetail.value = location?.backgroundDetail ?? '';
  toggleBackgroundDetail();
  if (typing) newPlace.focus();
}
placePicker.addEventListener('change', toggleNewPlace);
backgroundRetry.addEventListener('change', toggleBackgroundDetail);
select('location-button').addEventListener('click', () => {
  const groups = [['共用室', location => !location.privateRoom && !location.generated],
    ['自室', location => location.privateRoom], ['生成した場所', location => location.generated]].flatMap(([label, filter]) => {
    const entries = locations.filter(filter);
    if (!entries.length) return [];
    const group = document.createElement('optgroup');
    group.label = label;
    group.append(...entries.map(({ name }) => new Option(name, name)));
    return [group];
  });
  placePicker.replaceChildren(new Option('移動先を選択', ''), ...groups, new Option('＋ 新しい場所', '__new__'));
  placePicker.value = locations.some(place => place.name === select('place').textContent) ? select('place').textContent : '';
  newPlace.value = '';
  toggleNewPlace();
  locationForm.querySelector('.dialog-error').textContent = '';
  locationDialog.showModal();
});
locationForm.addEventListener('submit', event => {
  event.preventDefault();
  const status = locationForm.querySelector('.dialog-error');
  perform(async (active, post) => {
    const saved = await post('location', {
      place: newPlace.disabled ? placePicker.value : newPlace.value,
      regenerate: !backgroundRetry.disabled && backgroundRetry.checked,
      detail: backgroundDetail.disabled ? undefined : backgroundDetail.value,
    });
    if (session !== active) return;
    showSession(saved);
    locationDialog.close();
    render();
  }, { status, message: '移動先を準備中…' });
});

select('history-button').addEventListener('click', () => {
  select('history-status').textContent = '';
  const entries = session.turns.map((turn, index) => {
    const entry = element('section', '', 'history-entry');
    const model = turn.provider === 'chutes' ? `Chutes · ${turn.model}` : turn.model;
    entry.append(element('h3', `ターン ${index + 1} · ${model}`));
    if (turn.model !== 'デモ応答') entry.append(turnVoice(turn));
    const player = turn.blocks.filter(block => block.playerAction || block.playerInput);
    const input = player.some(block => block.playerInput) ? player : turn.input;
    const writeBlock = block => historyBlock(block, turn);
    entry.append(...input.map(writeBlock), ...turn.blocks.filter(block => !block.playerAction && !block.playerInput).map(writeBlock));
    if (turn.correctedInput) {
      const original = element('details', '', 'turn-voice');
      original.append(element('summary', '校正前の入力'), element('p', turn.raw, 'history-line'));
      entry.append(original);
    }
    if (turn.replyStatus === 'empty') entry.append(element('p', '表示できる返答がありませんでした。', 'settings-status'));
    if (turn.raw?.trim() || turn.input?.length) {
      const restart = element('button', 'このターンからやり直す', 'restart-turn');
      restart.type = 'button';
      restart.dataset.restartIndex = index;
      restart.disabled = busy;
      entry.append(restart);
    }
    return entry;
  });
  if (session.intro.length) {
    const entry = element('section', '', 'history-entry');
    entry.append(element('h3', 'プロローグ'), ...session.intro.map(block => historyBlock(block)));
    entries.unshift(entry);
  }
  historyContent.replaceChildren(...(entries.length ? entries : [element('p', 'まだ会話がありません。')]));
  historyDialog.showModal();
});

historyContent.addEventListener('click', event => {
  const button = event.target.closest('.restart-turn');
  if (!button) return;
  perform(async (active, post) => {
    const fork = await post('restart', { index: Number(button.dataset.restartIndex) });
    if (session !== active) return;
    historyDialog.close();
    location.hash = fork.id;
  }, { status: select('history-status'), message: 'やり直し用のシナリオを作成中…' });
});

for (const id of ['memory-button', 'history-memory']) select(id).addEventListener('click', () => {
  select('memory-note').value = session.memoryNote ?? '';
  select('memory-status').textContent = '';
  memoryDialog.showModal();
});

select('memory-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = select('memory-note');
  const status = select('memory-status');
  const note = input.value;
  let stored = false;
  await perform(async (active, post) => {
    const saved = await post('memory', { note });
    if (session !== active) return;
    showSession(saved);
    if (input.value === note) input.value = saved.memoryNote;
    stored = true;
  }, { status, message: '記憶メモを保存中…' });
  if (stored) status.textContent = '記憶メモを保存しました。';
});

select('create-button').addEventListener('click', () => {
  fillCompanions(createForm, createForm.elements.namedItem('companion').value || 'shuka');
  select('create-dialog').showModal();
});
createForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = createForm.querySelector('[type="submit"]');
  const errorLabel = createForm.querySelector('.dialog-error');
  submit.disabled = true;
  errorLabel.textContent = '';
  try {
    const { title, protagonist, ...scene } = Object.fromEntries(new FormData(createForm));
    const created = await api('', { title, protagonist, scene });
    select('create-dialog').close();
    createForm.reset();
    location.hash = created.id;
  } catch (error) {
    errorLabel.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

function showCandidate(result) {
  candidate = result;
  candidateDialog.querySelector('.dialog-error').textContent = '';
  const content = select('candidate-content');
  select('candidate-status').hidden = result.turn.replyStatus !== 'empty';
  content.replaceChildren(...candidate.turn.blocks.map(block => historyBlock(block, candidate.turn)));
  if (candidate.turn.characterVoice || candidate.turn.characterVoices || candidate.turn.usage) content.prepend(turnVoice(candidate.turn));
  controls();
  candidateDialog.showModal();
}

select('regenerate').addEventListener('click', () => perform(async (active, post) => {
  const result = await post('regenerate', {});
  if (session !== active) return;
  updateWorld(result.world);
  showCandidate(result);
}, { message: '返信を再生成中…' }));

select('accept').addEventListener('click', () => perform(async (active, post) => {
  const saved = await post('accept', { token: candidate.token });
  if (session !== active) return;
  showSession(saved);
  candidateDialog.close();
  render();
}, { status: candidateDialog.querySelector('.dialog-error') }));

select('discard-candidate').addEventListener('click', () => perform(async (active, post) => {
  await post('discard', { token: candidate.token });
  if (session === active) candidateDialog.close();
}, { status: candidateDialog.querySelector('.dialog-error') }));

function selectedModelProvider() {
  return modelProviders.find(provider => provider.id === select('model-provider').value);
}

function updateModelOption() {
  const provider = selectedModelProvider();
  const id = select('model-picker').value;
  const model = provider.models.find(option => option.id === id);
  const custom = id === '__custom__';
  select('custom-model-option').hidden = !custom;
  select('custom-model').disabled = !custom;
  select('thinking-option').hidden = !model?.thinking;
  select('model-thinking').checked = model?.thinking === true && provider.thinkingModes[id] === true;
  const description = select('model-description');
  description.replaceChildren();
  if (model) description.append(element('p', model.note),
    element('p', `参考価格（100万トークンあたり） 入力 $${model.input} ／ 出力 $${model.output}`));
  if (custom) description.append(element('p', 'ChutesのカタログにあるモデルIDを入力してください。'));
  select('model-status').textContent = provider.configured ? ''
    : `.env.local に ${provider.key} を設定し、NOCTALITH を再起動してください。`;
}

function updateProviderOption() {
  const provider = selectedModelProvider();
  const picker = select('model-picker');
  const options = provider.models.map(({ id, name }) => new Option(name, id));
  if (provider.customModel) options.push(new Option('モデルIDを入力', '__custom__'));
  picker.replaceChildren(...options);
  const custom = provider.customModel && !provider.models.some(model => model.id === provider.active);
  picker.value = custom ? '__custom__' : provider.active;
  select('custom-model').value = custom ? provider.active : '';
  updateModelOption();
}

async function loadModels() {
  const providerPicker = select('model-provider');
  const picker = select('model-picker');
  const submit = modelsForm.querySelector('[type="submit"]');
  const status = select('model-status');
  providerPicker.disabled = picker.disabled = submit.disabled = true;
  select('custom-model-option').hidden = true;
  select('custom-model').disabled = true;
  select('thinking-option').hidden = true;
  status.textContent = 'モデル設定を読み込み中…';
  try {
    const { active, provider, providers, configured, mikado } = await request('/api/settings/models');
    modelProviders = providers;
    providerPicker.replaceChildren(...providers.map(item => new Option(item.name, item.id)));
    providerPicker.value = provider;
    updateProviderOption();
    select('model-mikado').checked = mikado;
    select('model-mikado').disabled = false;
    modelLabel(active, provider, configured);
    providerPicker.disabled = picker.disabled = submit.disabled = false;
  } catch (error) {
    status.textContent = error.message;
  }
}

select('model-button').addEventListener('click', () => {
  select('model-dialog').showModal();
  loadModels();
});
select('model-picker').addEventListener('change', updateModelOption);
select('model-provider').addEventListener('change', updateProviderOption);
modelsForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = modelsForm.querySelector('[type="submit"]');
  const providerPicker = select('model-provider');
  const picker = select('model-picker');
  const custom = select('custom-model');
  const thinking = select('model-thinking');
  const mikado = select('model-mikado');
  const useCustom = picker.value === '__custom__';
  const model = useCustom ? custom.value.trim() : picker.value;
  submit.disabled = providerPicker.disabled = picker.disabled = custom.disabled = thinking.disabled = mikado.disabled = true;
  try {
    const { active, provider, configured } = await request('/api/settings/models', {
      provider: providerPicker.value, model, thinking: thinking.checked, mikado: mikado.checked,
    });
    modelLabel(active, provider, configured);
    select('model-dialog').close();
  } catch (error) {
    select('model-status').textContent = error.message;
  } finally {
    submit.disabled = providerPicker.disabled = picker.disabled = thinking.disabled = mikado.disabled = false;
    custom.disabled = !useCustom;
  }
});

async function refreshPortraitDetails() {
  const panel = select('portrait-details');
  const id = characterPicker.value;
  const character = cast[id];
  panel.hidden = !character?.generated;
  if (panel.hidden || !panel.open) return;
  const key = id + '|' + (character.portrait ?? '');
  if (key === portraitDetailsKey) return;
  portraitDetailsKey = key;
  const status = select('portrait-details-status');
  const content = select('portrait-details-content');
  status.textContent = '生成情報を読み込み中…';
  content.replaceChildren();
  try {
    const { appearance, generation } = await request('/api/characters/' + encodeURIComponent(id) + '/portrait-details');
    if (portraitDetailsKey !== key) return;
    const rows = [];
    if (generation) {
      const { prompt, negativePrompt, settings, seed } = generation;
      rows.push(['WebUIに送った正のプロンプト', prompt]);
      if (negativePrompt) rows.push(['WebUIに送ったネガティブプロンプト', negativePrompt]);
      if (settings.override_settings) {
        const { sd_model_checkpoint, sd_vae, CLIP_stop_at_last_layers } = settings.override_settings;
        rows.push(['チェックポイント', sd_model_checkpoint], ['VAE', sd_vae], ['Clip skip', String(CLIP_stop_at_last_layers)]);
      }
      rows.push(['生成サイズとステップ数', `${settings.width} × ${settings.height} / ${settings.steps}ステップ`]);
      if (settings.sampler_name) rows.push(['サンプリング', `${settings.sampler_name} / ${settings.scheduler} / CFG ${settings.cfg_scale}`]);
      const hires = settings.enable_hr ? [
        `${settings.hr_scale}倍`, settings.hr_upscaler, `第2パス ${settings.hr_second_pass_steps || settings.steps}ステップ`,
        `Denoising strength ${settings.denoising_strength}`, ...(settings.hr_cfg !== undefined ? [`CFG ${settings.hr_cfg}`] : []),
      ].join(' / ') : 'OFF';
      rows.push(['Hires. fix', hires]);
      if (seed !== undefined) rows.push(['Seed', String(seed)]);
    } else if (appearance) rows.push(['保存済みの外見設定', appearance]);
    content.replaceChildren(...rows.flatMap(([label, value]) => [element('dt', label), element('dd', value)]));
    status.textContent = generation ? '' : '送信プロンプトは更新後にWebUIで生成した立ち絵から表示されます。';
  } catch (error) {
    if (portraitDetailsKey === key) {
      portraitDetailsKey = undefined;
      status.textContent = error.message;
    }
  }
}

function renderProfilePortrait() {
  const character = cast[characterPicker.value];
  const pending = character?.imageStatus === 'pending' && !character?.expressions?.neutral;
  portrait(select('profile-portrait'), character);
  const button = select('regenerate-portrait');
  button.hidden = !character?.generated;
  button.disabled = pending || !imageGenerationConfigured;
  select('profile-image-loading').hidden = !pending;
  const error = select('profile-image-error');
  error.hidden = character?.imageStatus !== 'failed';
  error.textContent = error.hidden ? '' : `［${character.imageError.code}］${character.imageError.message}`;
  refreshPortraitDetails();
}

async function loadCharacter() {
  const ticket = ++profileRequest;
  const id = characterPicker.value;
  const affiliation = cast[id]?.affiliation;
  const affiliationLabel = select('character-affiliation');
  affiliationLabel.hidden = !affiliation;
  affiliationLabel.textContent = affiliation ? `所属　${affiliation.ownerName}の${affiliation.role}` : '';
  const fields = select('profile-fields');
  const submit = charactersForm.querySelector('[type="submit"]');
  const status = select('character-status');
  const examples = select('dialogue-examples');
  examples.hidden = true;
  examples.open = false;
  select('portrait-details').open = false;
  portraitDetailsKey = undefined;
  fields.disabled = submit.disabled = true;
  renderProfilePortrait();
  characterImages.setCharacter(id, cast[id], expressionLabels);
  select('character-visibility').hidden = id === 'protagonist';
  select('character-visibility').textContent = cast[id]?.hidden ? '復元' : '非表示にする';
  select('character-permanent-delete').hidden = !cast[id]?.generated;
  status.textContent = '設定を読み込み中…';
  try {
    const { profile, dialogueExamples } = await request('/api/characters/' + encodeURIComponent(id));
    if (ticket !== profileRequest) return;
    for (const [key, value] of Object.entries(profile)) charactersForm.elements.namedItem(key).value = value;
    select('dialogue-examples-label').textContent = id === 'protagonist'
      ? `入力の参考台詞（${dialogueExamples.length}件）` : `台詞集（${dialogueExamples.length}件）`;
    select('dialogue-examples-list').replaceChildren(...dialogueExamples.flatMap(({ scene, text }) => [element('dt', scene), element('dd', text)]));
    examples.hidden = !dialogueExamples.length;
    status.textContent = '';
    fields.disabled = submit.disabled = false;
  } catch (error) {
    if (ticket === profileRequest) status.textContent = error.message;
  }
}

function fillCharacterPicker(id) {
  characterPicker.replaceChildren(...Object.entries(cast).map(([key, character]) =>
    new Option(character.name + (character.hidden ? '（削除済み）' : ''), key)));
  if (cast[id]) characterPicker.value = id;
}

async function updateCharacterArtwork(id, action, payload) {
  const world = await request('/api/characters/' + id + '/' + action, payload);
  updateWorld(world);
  renderProfilePortrait();
  if (session) renderSceneArtwork();
  return cast[id];
}

const characterImages = createCharacterImageEditor(updateCharacterArtwork);

select('create-character-button').addEventListener('click', () => {
  select('create-character-status').textContent = '';
  select('create-character-dialog').showModal();
});

select('create-character-form').addEventListener('submit', async event => {
  event.preventDefault();
  const name = select('new-character-name');
  const button = select('add-character');
  if (!name.value.trim()) { name.focus(); return; }
  button.disabled = true;
  try {
    const { id, world } = await request('/api/characters', { name: name.value });
    updateWorld(world);
    fillCharacterPicker(id);
    name.value = '';
    select('create-character-dialog').close();
    select('characters-dialog').showModal();
    await loadCharacter();
    select('character-status').textContent = 'キャラクターを追加しました。';
  } catch (error) {
    select('create-character-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

select('character-visibility').addEventListener('click', async () => {
  const id = characterPicker.value;
  const character = cast[id];
  const value = !character.hidden;
  if (value && !confirm(`「${character.name}」を登場キャラクターから削除しますか？ この画面から復元できます。`)) return;
  const button = select('character-visibility');
  button.disabled = true;
  try {
    updateWorld(await request('/api/characters/' + id + '/visibility', { hidden: value }));
    fillCharacterPicker(id);
    if (session) renderSceneArtwork();
    await loadCharacter();
    select('character-status').textContent = value ? 'キャラクターを削除しました。' : 'キャラクターを復元しました。';
  } catch (error) {
    select('character-status').textContent = error.message;
  } finally { button.disabled = false; }
});

select('character-permanent-delete').addEventListener('click', async event => {
  const id = characterPicker.value;
  const name = cast[id]?.name;
  if (!name || !confirm(`「${name}」のプロフィールと立ち絵を完全に削除しますか？ 過去の会話は残ります。`)) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    updateWorld(await request('/api/characters/' + id + '/permanent-delete', { confirmation: name }));
    fillCharacterPicker('shuka');
    if (session) renderSceneArtwork();
    await loadCharacter();
    select('character-status').textContent = '生成キャラを完全に削除しました。';
  } catch (error) {
    select('character-status').textContent = error.message;
  } finally { button.disabled = false; }
});

select('characters-button').addEventListener('click', () => {
  fillCharacterPicker(session ? companionId(session.scene) : 'shuka');
  select('characters-dialog').showModal();
  loadCharacter();
});
characterPicker.addEventListener('change', loadCharacter);
select('portrait-details').addEventListener('toggle', refreshPortraitDetails);
select('regenerate-portrait').addEventListener('click', async () => {
  const id = characterPicker.value;
  select('regenerate-portrait').disabled = true;
  try {
    updateWorld(await request('/api/characters/' + encodeURIComponent(id) + '/portrait', {}));
    if (session) renderSceneArtwork();
  } catch (error) {
    if (characterPicker.value === id) select('character-status').textContent = error.message;
  } finally {
    if (select('characters-dialog').open) renderProfilePortrait();
  }
});
charactersForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = charactersForm.querySelector('[type="submit"]');
  const status = select('character-status');
  const fields = select('profile-fields');
  const profile = Object.fromEntries(new FormData(charactersForm));
  submit.disabled = fields.disabled = characterPicker.disabled = true;
  try {
    await request('/api/characters/' + encodeURIComponent(characterPicker.value), { profile });
    status.textContent = 'キャラ設定を保存しました。次の返信から使います。';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    submit.disabled = fields.disabled = characterPicker.disabled = false;
  }
});

document.querySelectorAll('[data-close]').forEach(button => {
  button.addEventListener('click', () => button.closest('dialog').close());
});
watchPortrait(select('profile-portrait'));
select('back').addEventListener('click', () => { location.hash = ''; });
select('home').addEventListener('click', event => { if (busy) event.preventDefault(); });
window.addEventListener('hashchange', route);
route();
