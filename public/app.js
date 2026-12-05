const select = id => document.getElementById(id);
const reply = select('reply');
const notice = select('notice');
const createForm = select('create-form');
const locationDialog = select('location-dialog');
const locationForm = select('location-form');
const candidateDialog = select('candidate-dialog');
const modelsForm = select('model-form');
const charactersForm = select('characters-form');
const characterPicker = select('character-picker');

let session;
let cast = {};
let locations = [];
let candidate;
let busy = false;
let listScroll = 0;
let navigation = 0;
let profileRequest = 0;
let thinkingModes = {};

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

function portrait(image, character) {
  image.alt = character?.name ?? '';
  const path = character?.portrait;
  if (image.getAttribute('src') === (path ?? null)) return;
  image.hidden = true;
  delete image.dataset.failed;
  if (path) image.src = path;
  else image.removeAttribute('src');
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

function renderPortraits(items, speaker) {
  const row = select('cast-row');
  const upcoming = new Set(items.slice(session.cursor + 1).map(block => block.arrival).filter(Boolean));
  const present = session.scene.participants.filter(id => Object.hasOwn(cast, id) && !upcoming.has(id));
  const actor = Object.values(cast).find(character => character.name === session.protagonist);
  const lineup = [...(actor ? ['protagonist'] : []), ...present];
  const previousSpeakers = items.slice(0, session.cursor).reverse().filter(block => block.kind === 'speech').map(block => block.speaker);
  const priority = [speaker, previousSpeakers[0], session.scene.companion, 'protagonist', ...present];
  const selected = [...new Set(priority)].filter(id => lineup.includes(id)).slice(0, 2);
  const visible = lineup.filter(id => selected.includes(id));
  const signature = JSON.stringify([session.protagonist, visible]);
  if (row.dataset.characters !== signature) {
    row.dataset.characters = signature;
    row.replaceChildren(...visible.map(id => {
      const slot = element('div', '', 'cast-slot');
      slot.dataset.character = id;
      const image = element('img', '', 'cast-portrait');
      image.hidden = true;
      watchPortrait(image, updatePortraitStatus);
      slot.append(image);
      portrait(image, id === 'protagonist' ? actor : cast[id]);
      return slot;
    }));
  }
  for (const slot of row.children) {
    slot.dataset.speaking = String(slot.dataset.character === speaker);
  }
  row.dataset.count = visible.length;
  row.classList.toggle('has-speaker', Boolean(speaker));
  updatePortraitStatus();
}

function updatePortraitStatus() {
  let message = '';
  if (!Object.values(cast).some(character => character.portrait)) {
    message = 'キャラクター資料が未取り込みです。立ち絵と追加キャラを使うには資料を取り込んでください。';
  } else if (session) {
    const missing = [...select('cast-row').querySelectorAll('img')]
      .filter(image => image.alt && (!image.hasAttribute('src') || image.dataset.failed))
      .map(image => image.alt);
    if (missing.length) message = `${missing.join('・')}の立ち絵を読み込めません。data/portraits を確認してください。`;
  }
  select('portrait-status-text').textContent = message;
  select('portrait-status').hidden = !message;
}

function backgroundFor(place) {
  const image = locations.find(location => location.name === place)?.image;
  return image ? `url("${image}")` : null;
}

function modelLabel(model, configured) {
  select('model-label').textContent = model.split('/').at(-1).replace(/^DeepSeek-V\d+(?:\.\d+)?-/u, '');
  select('model-button').title = configured ? model : 'DeepInfra API キー未設定';
  select('model-button').dataset.state = configured ? 'configured' : 'unconfigured';
}

function fillCompanions(form, active = 'shuka') {
  const picker = form.elements.namedItem('companion');
  const groups = new Map();
  for (const [id, character] of Object.entries(cast)) {
    if (id === 'protagonist') continue;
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
  picker.replaceChildren(...groups.values());
  picker.value = Object.hasOwn(cast, active) ? active : 'shuka';
}

function controls() {
  const active = Boolean(session);
  select('back').disabled = busy;
  select('send').disabled = busy || !reply.value.trim();
  select('previous').disabled = busy || !active || session.cursor === 0;
  select('next').disabled = busy || !active || session.cursor >= blocks().length - 1;
  select('regenerate').disabled = busy || !active || !session.turns.length || !blocks().length;
  select('model-button').disabled = busy;
  select('characters-button').disabled = busy || !Object.keys(cast).length;
  select('accept').disabled = busy;
  select('location-button').disabled = busy;
}

function render(changedLine = true) {
  const { place } = session.scene;
  select('novel-title').textContent = session.title;
  select('place').textContent = place;
  select('stage').style.setProperty('--place-image', backgroundFor(place));

  const items = blocks();
  const block = items[session.cursor];
  const speaker = block?.kind === 'speech' ? speakerName(block.speaker) : '';
  select('speaker').textContent = speaker || '';
  select('speaker').hidden = !speaker;
  renderPortraits(items, block?.kind === 'speech' ? block.speaker : null);
  select('line').textContent = block?.text ?? '入力欄から物語をはじめてください。';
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
}

async function showList(ticket) {
  session = undefined;
  setPlaying(false);
  const { sessions, model, configured, cast: roster, locations: places } = await api('');
  if (ticket !== navigation) return;
  cast = roster;
  locations = places;
  select('location-list').replaceChildren(...locations.map(({ name }) => new Option(name, name)));
  updatePortraitStatus();
  select('characters-button').disabled = busy;
  modelLabel(model, configured);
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
    session = next;
    reply.value = '';
    notice.textContent = '';
    setPlaying(true);
    render();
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

function historyBlock(block) {
  const line = element('p', block.text, 'history-line');
  if (block.kind === 'speech') {
    line.prepend(element('strong', speakerName(block.speaker) || '不明'));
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
    return details;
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
  details.append(settings);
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
  if (!raw.trim()) return;
  perform(async (active, post) => {
    const saved = await post('turns', { raw });
    if (session !== active) return;
    session = saved;
    if (reply.value === raw) reply.value = '';
    if (document.activeElement === reply && matchMedia('(pointer: coarse)').matches) reply.blur();
    render();
  }, { message: '返信を生成中…' });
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

select('location-button').addEventListener('click', () => {
  const picker = locationForm.elements.namedItem('place');
  const groups = [new Option('移動先を選択', ''), ...[false, true].map(privateRoom => {
    const group = document.createElement('optgroup');
    group.label = privateRoom ? '自室' : '共用室';
    group.append(...locations.filter(location => location.privateRoom === privateRoom).map(({ name }) => new Option(name, name)));
    return group;
  })];
  picker.replaceChildren(...groups);
  picker.value = locations.some(location => location.name === session.scene.place) ? session.scene.place : '';
  locationForm.querySelector('.dialog-error').textContent = '';
  locationDialog.showModal();
});
locationForm.addEventListener('submit', event => {
  event.preventDefault();
  const status = locationForm.querySelector('.dialog-error');
  perform(async (active, post) => {
    const saved = await post('location', { place: locationForm.elements.namedItem('place').value });
    if (session !== active) return;
    session = saved;
    locationDialog.close();
    render();
  }, { status });
});

select('history-button').addEventListener('click', () => {
  const entries = session.turns.map((turn, index) => {
    const entry = element('section', '', 'history-entry');
    entry.append(element('h3', `ターン ${index + 1} · ${turn.model}`));
    if (turn.model !== 'デモ応答') entry.append(turnVoice(turn));
    entry.append(...turn.input.map(historyBlock), ...turn.blocks.filter(block => !block.playerAction).map(historyBlock));
    return entry;
  });
  if (session.intro.length) {
    const entry = element('section', '', 'history-entry');
    entry.append(element('h3', 'プロローグ'), ...session.intro.map(historyBlock));
    entries.unshift(entry);
  }
  select('history-content').replaceChildren(...(entries.length ? entries : [element('p', 'まだ会話がありません。')]));
  select('history').showModal();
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

select('regenerate').addEventListener('click', () => perform(async (active, post) => {
  const result = await post('regenerate', {});
  if (session !== active) return;
  candidate = result;
  candidateDialog.querySelector('.dialog-error').textContent = '';
  const content = select('candidate-content');
  content.replaceChildren(...candidate.turn.blocks.map(historyBlock));
  if (candidate.turn.characterVoice || candidate.turn.characterVoices) content.prepend(turnVoice(candidate.turn));
  candidateDialog.showModal();
}, { message: '返信を再生成中…' }));

select('accept').addEventListener('click', () => perform(async (active, post) => {
  const saved = await post('accept', { token: candidate.token });
  if (session !== active) return;
  session = saved;
  candidateDialog.close();
  render();
}, { status: candidateDialog.querySelector('.dialog-error') }));

function updateThinkingOption() {
  const name = select('model-picker').value;
  select('thinking-option').hidden = !Object.hasOwn(thinkingModes, name);
  select('model-thinking').checked = thinkingModes[name] === true;
}

async function loadModels() {
  const picker = select('model-picker');
  const submit = modelsForm.querySelector('[type="submit"]');
  const status = select('model-status');
  picker.disabled = submit.disabled = true;
  select('thinking-option').hidden = true;
  status.textContent = 'モデル設定を読み込み中…';
  try {
    const { active, models, configured, thinkingModes: modes } = await request('/api/settings/models');
    picker.replaceChildren(...models.map(({ id, name }) => new Option(name, id)));
    picker.value = active;
    thinkingModes = modes;
    updateThinkingOption();
    modelLabel(active, configured);
    status.textContent = configured ? '' : '.env.local に DEEPINFRA_API_KEY を設定し、NOCTALITH を再起動してください。';
    picker.disabled = submit.disabled = false;
  } catch (error) {
    status.textContent = error.message;
  }
}

select('model-button').addEventListener('click', () => {
  select('model-dialog').showModal();
  loadModels();
});
select('model-picker').addEventListener('change', updateThinkingOption);
modelsForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = modelsForm.querySelector('[type="submit"]');
  const picker = select('model-picker');
  const thinking = select('model-thinking');
  submit.disabled = picker.disabled = thinking.disabled = true;
  try {
    const { active, configured } = await request('/api/settings/models', { model: picker.value, thinking: thinking.checked });
    modelLabel(active, configured);
    select('model-dialog').close();
  } catch (error) {
    select('model-status').textContent = error.message;
  } finally {
    submit.disabled = picker.disabled = thinking.disabled = false;
  }
});

async function loadCharacter() {
  const ticket = ++profileRequest;
  const id = characterPicker.value;
  const fields = select('profile-fields');
  const submit = charactersForm.querySelector('[type="submit"]');
  const status = select('character-status');
  const examples = select('dialogue-examples');
  examples.hidden = true;
  examples.open = false;
  fields.disabled = submit.disabled = true;
  portrait(select('profile-portrait'), cast[id]);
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

select('characters-button').addEventListener('click', () => {
  characterPicker.replaceChildren(...Object.entries(cast).map(([id, { name }]) => new Option(name, id)));
  characterPicker.value = session ? companionId(session.scene) : 'shuka';
  select('characters-dialog').showModal();
  loadCharacter();
});
characterPicker.addEventListener('change', loadCharacter);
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
