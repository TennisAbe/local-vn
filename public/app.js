const select = id => document.getElementById(id);
const reply = select('reply');
const notice = select('notice');
const sceneForm = select('scene-form');
const createForm = select('create-form');
const candidateDialog = select('candidate-dialog');

let session;
let cast = {};
let candidate;
let busy = false;
let sceneDraftSession;
let listScroll = 0;
let navigation = 0;

async function api(path, payload) {
  const response = await fetch('/api/sessions' + path, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function blocks() {
  const lastTurn = session.turns.at(-1);
  if (companionId(lastTurn?.scene) !== companionId(session.scene)) return [];
  return lastTurn?.blocks ?? session.intro;
}

function companionId(scene) {
  const id = scene?.companion;
  return id && Object.hasOwn(cast, id) ? id : 'shuka';
}

function speakerName(id) {
  return id === 'protagonist' ? session.protagonist : cast[id]?.name;
}

function portrait(id, character) {
  const image = select(id);
  const path = character?.portrait;
  if (image.getAttribute('src') === (path ?? null)) return;
  image.hidden = true;
  if (path) image.src = path;
  else image.removeAttribute('src');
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
  select('next').disabled = busy || !active || session.cursor >= blocks().length - 1;
  select('regenerate').disabled = busy || !active || !session.turns.length || !blocks().length;
  select('scene-button').disabled = busy;
  select('accept').disabled = busy;
}

function render(changedLine = true) {
  const { place, time, weather, mood } = session.scene;
  select('novel-title').textContent = session.title;
  select('place').textContent = place;
  select('scene-meta').textContent = [time, weather, mood].join(' · ');
  select('protagonist').textContent = session.protagonist;
  portrait('protagonist-portrait', Object.values(cast).find(character => character.name === session.protagonist));
  select('stage').classList.toggle('library', place === '古書庫');

  const items = blocks();
  const block = items[session.cursor];
  const speaker = block?.kind === 'speech' ? speakerName(block.speaker) : '';
  select('speaker').textContent = speaker || '';
  select('speaker').hidden = !speaker;
  const supporting = items.slice(0, session.cursor + 1).findLast(item => item.kind === 'speech' && item.speaker !== 'protagonist');
  const visible = supporting?.speaker ?? companionId(session.scene);
  const companion = cast[visible];
  select('speaker-slot').textContent = companion?.name ?? '会話相手';
  portrait('companion-portrait', companion);
  select('line').textContent = block?.text ?? '入力欄から物語をはじめてください。';
  if (changedLine) select('reading').scrollTop = 0;
  select('page').textContent = items.length ? `${session.cursor + 1} / ${items.length}` : '';
  select('next').hidden = items.length < 2;
  if (changedLine && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    select('reading').animate([{ opacity: 0.4 }, { opacity: 1 }], 180);
  }
  controls();
}

async function showList(ticket) {
  session = undefined;
  select('novel-view').hidden = true;
  select('list-view').hidden = false;
  select('history-button').hidden = true;
  select('scene-button').hidden = true;
  const { sessions, model, demo, cast: roster } = await api('');
  if (ticket !== navigation) return;
  cast = roster;
  select('model-label').textContent = model;
  select('model-label').parentElement.dataset.mode = demo ? 'demo' : 'ollama';
  select('session-list').replaceChildren(...sessions.map(item => {
    const link = element('a', '', 'session-card');
    link.href = '#' + item.id;
    const details = element('div', '', 'session-details');
    details.append(
      element('span', item.scene.place + ' · ' + item.scene.time, 'session-location'),
      element('h2', item.title),
      element('p', '主人公　' + item.protagonist),
    );
    const footer = element('div', '', 'session-footer');
    const date = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.updatedAt));
    footer.append(element('time', date), element('span', '再開 →'));
    link.append(details, footer);
    if (item.scene.place === '古書庫') link.classList.add('library');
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
    select('list-view').hidden = true;
    select('novel-view').hidden = false;
    select('history-button').hidden = false;
    select('scene-button').hidden = false;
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
    render();
  }, { message: '返信を生成中…' });
});

select('next').addEventListener('click', () => perform(async (active, post) => {
  const saved = await post('cursor', { cursor: active.cursor + 1 });
  if (session !== active) return;
  session = saved;
  render();
}));

select('history-button').addEventListener('click', () => {
  const entries = session.turns.map((turn, index) => {
    const entry = element('section', '', 'history-entry');
    entry.append(element('h3', `ターン ${index + 1} · ${turn.model}`), ...turn.input.map(historyBlock), ...turn.blocks.map(historyBlock));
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

select('scene-button').addEventListener('click', () => {
  if (sceneDraftSession !== session.id) {
    for (const name of ['place', 'time', 'weather', 'mood']) sceneForm.elements.namedItem(name).value = session.scene[name];
    fillCompanions(sceneForm, session.scene.companion);
    sceneDraftSession = session.id;
  }
  sceneForm.querySelector('.dialog-error').textContent = '';
  select('scene-dialog').showModal();
});

sceneForm.addEventListener('submit', event => {
  event.preventDefault();
  perform(async (active, post) => {
    const saved = await post('scene', { scene: Object.fromEntries(new FormData(sceneForm)) });
    if (session !== active) return;
    session = saved;
    sceneDraftSession = undefined;
    select('scene-dialog').close();
    render(false);
  }, { status: sceneForm.querySelector('.dialog-error') });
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
  select('candidate-content').replaceChildren(...candidate.turn.blocks.map(historyBlock));
  candidateDialog.showModal();
}, { message: '返信を再生成中…' }));

select('accept').addEventListener('click', () => perform(async (active, post) => {
  const saved = await post('accept', { token: candidate.token });
  if (session !== active) return;
  session = saved;
  sceneDraftSession = undefined;
  candidateDialog.close();
  render();
}, { status: candidateDialog.querySelector('.dialog-error') }));

document.querySelectorAll('[data-close]').forEach(button => {
  button.addEventListener('click', () => button.closest('dialog').close());
});
document.querySelectorAll('.cast-portrait').forEach(image => {
  image.addEventListener('load', () => { image.hidden = false; });
  image.addEventListener('error', () => { image.hidden = true; });
});
select('back').addEventListener('click', () => { location.hash = ''; });
select('home').addEventListener('click', event => { if (busy) event.preventDefault(); });
window.addEventListener('hashchange', route);
route();
