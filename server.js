import { randomUUID } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { characterProfile, companionAfterEntrance, DEFAULT_COMPANION, loadCast, profileFields, PROTAGONIST } from './characters.js';
import { installedModels, suggestedModels, supportsThinking } from './models.js';
import { generateReply, initialBlocks, opening, parseInput } from './story.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const portraits = resolve(root, 'data/portraits');
const sourceCast = await loadCast(portraits);
const dbPath = resolve(process.env.NOCTALITH_DB || resolve(root, 'data/noctalith.sqlite'));
const initialModel = process.env.OLLAMA_MODEL?.trim() || null;
const ollamaUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
await mkdir(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const get = db.prepare('SELECT * FROM sessions WHERE id = ?');
const insert = db.prepare('INSERT OR IGNORE INTO sessions (id, state) VALUES (?, ?)');
const update = db.prepare('UPDATE sessions SET state = ?, revision = revision + 1 WHERE id = ? AND revision = ?');
const list = db.prepare('SELECT * FROM sessions');
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const putModelAndThinking = db.prepare(`
  INSERT INTO settings (key, value) VALUES ('model', ?), (?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value
`);
const generating = new Set();
const pending = new Map();

function setting(key, fallback) {
  const row = getSetting.get(key);
  return row ? JSON.parse(row.value) : fallback;
}

function modelName() {
  return setting('model', initialModel);
}

function thinkingFor(model) {
  return supportsThinking(model) && setting('thinking:' + model, false) === true;
}

const cast = Object.fromEntries(Object.entries(sourceCast).map(([id, character]) => [id, {
  ...character, profile: { ...characterProfile(character), ...setting('character:' + id, {}) },
}]));

function newSession(id, title, protagonist, scene, intro = []) {
  return { id, title, protagonist, scene, intro, turns: [], cursor: 0, updatedAt: new Date().toISOString() };
}
insert.run('dawn', JSON.stringify(newSession('dawn', '夜明けの書庫', cast.protagonist.name, opening, initialBlocks)));
db.prepare(`
  UPDATE sessions
  SET state = json_set(state, '$.protagonist', ?), revision = revision + 1
  WHERE id = 'dawn' AND json_extract(state, '$.protagonist') = '若様'
`).run(cast.protagonist.name);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function load(row) {
  return { ...JSON.parse(row.state), revision: row.revision };
}

function store(previous, next, touch = true) {
  const { revision, ...state } = next;
  if (touch) state.updatedAt = new Date().toISOString();
  if (!update.run(JSON.stringify(state), state.id, previous.revision).changes) {
    throw new RequestError(409, '別の操作で進行が更新されました。シナリオを開き直してください。');
  }
  return { ...state, revision: previous.revision + 1 };
}

function field(value, name, max = 80) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new RequestError(400, `${name}を1〜${max}文字で入力してください。`);
  }
  return value.trim();
}

function sceneFrom(data) {
  const companion = data?.companion ?? DEFAULT_COMPANION;
  if (typeof companion !== 'string' || companion === PROTAGONIST || !Object.hasOwn(cast, companion)) {
    throw new RequestError(400, '登録済みの会話相手を選んでください。');
  }
  return {
    place: field(data?.place, '場所'),
    time: field(data?.time, '時間帯'),
    weather: field(data?.weather, '天候'),
    mood: field(data?.mood, '雰囲気'),
    companion,
  };
}

async function body(req) {
  if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'JSON 形式で送信してください。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16000) throw new RequestError(413, '入力が大きすぎます。');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new RequestError(400, 'リクエストの形式が不正です。');
  }
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function makeTurn(session, history, raw, attempt, scene) {
  const input = parseInput(raw);
  if (!input.length) throw new RequestError(400, '発言または地の文を入力してください。');
  const nextScene = { ...scene, companion: companionAfterEntrance(scene, input, cast) };
  const model = modelName();
  let reply;
  try {
    reply = await generateReply({ ...session, scene: nextScene }, history, input, attempt, {
      cast, model, thinking: thinkingFor(model), ollamaUrl,
    });
  } catch (error) {
    throw new RequestError(502, error.message);
  }
  return { raw, input, ...reply, attempt, scene: nextScene, createdAt: new Date().toISOString() };
}

async function modelsSettings(req, res) {
  const active = modelName();
  if (req.method === 'GET') {
    let installed = [];
    let available = true;
    try {
      installed = await installedModels(ollamaUrl);
    } catch {
      available = false;
    }
    const thinkingModes = Object.fromEntries([active, ...installed].filter(supportsThinking).map(model => [model, thinkingFor(model)]));
    return json(res, 200, { active, installed, available, thinkingModes, candidates: suggestedModels });
  }
  if (req.method !== 'POST') throw new RequestError(405, 'この操作は利用できません。');
  const { model, thinking } = await body(req);
  if (model !== null && (typeof model !== 'string' || !model || model.length > 256)) {
    throw new RequestError(400, 'モデルを一覧から選んでください。');
  }
  if ((thinking !== undefined && typeof thinking !== 'boolean') || (thinking === true && !supportsThinking(model))) {
    throw new RequestError(400, '思考モードに対応するモデルを選んでください。');
  }
  if (model !== null && model !== active) {
    let installed;
    try {
      installed = await installedModels(ollamaUrl);
    } catch {
      throw new RequestError(503, 'Ollama のモデル一覧を取得できません。Ollama を起動してから試してください。');
    }
    if (!installed.includes(model)) throw new RequestError(400, '選んだモデルがまだ Ollama にありません。');
  }
  if (supportsThinking(model) && thinking !== undefined) {
    putModelAndThinking.run(JSON.stringify(model), 'thinking:' + model, JSON.stringify(thinking));
  } else {
    putSetting.run('model', JSON.stringify(model));
  }
  return json(res, 200, { active: model, thinking: thinkingFor(model) });
}

async function characterSettings(req, res, id) {
  if (!Object.hasOwn(cast, id)) throw new RequestError(404, 'キャラクターが見つかりません。');
  if (req.method === 'POST') {
    const { profile } = await body(req);
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      throw new RequestError(400, 'キャラ設定の形式が不正です。');
    }
    const character = cast[id];
    const current = characterProfile(character);
    const source = characterProfile(sourceCast[id]);
    const next = Object.fromEntries(Object.entries(profileFields).map(([key, { label, max }]) => {
      const value = Object.hasOwn(profile, key) ? profile[key] : current[key];
      if (typeof value !== 'string' || value.length > max) throw new RequestError(400, `${label}は${max}文字以内で入力してください。`);
      return [key, value.trim()];
    }));
    const overrides = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== source[key]));
    putSetting.run('character:' + id, JSON.stringify(overrides));
    cast[id] = { ...character, profile: next };
  } else if (req.method !== 'GET') {
    throw new RequestError(405, 'この操作は利用できません。');
  }
  const character = cast[id];
  return json(res, 200, { id, name: character.name, portrait: character.portrait, profile: characterProfile(character) });
}

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/library.webp', ['library.webp', 'image/webp']],
]);
const portraitFiles = new Map(Object.values(cast).filter(character => character.portrait).map(character =>
  [character.portrait, resolve(portraits, character.ref + '.png')]
));
const publicCast = Object.fromEntries(Object.entries(cast).map(([id, { name, portrait, world }]) =>
  [id, { name, portrait, world }]
));

const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/settings/models') return await modelsSettings(req, res);
    const characterPath = path.match(/^\/api\/characters\/([a-zA-Z0-9]+)$/);
    if (characterPath) return await characterSettings(req, res, characterPath[1]);
    const file = files.get(path);
    if (req.method === 'GET' && file) {
      const data = await readFile(resolve(root, 'public', file[0]));
      res.writeHead(200, { 'Content-Type': file[1] });
      return res.end(data);
    }
    const portraitFile = portraitFiles.get(path);
    if (req.method === 'GET' && portraitFile) {
      const data = await readFile(portraitFile);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      return res.end(data);
    }
    if (path === '/api/sessions') {
      if (req.method === 'GET') {
        const sessions = list.all().map(row => {
          const { id, title, protagonist, scene, updatedAt } = load(row);
          return { id, title, protagonist, scene, updatedAt };
        }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const model = modelName();
        return json(res, 200, { sessions, model: model || 'デモ応答', demo: !model, cast: publicCast });
      }
      if (req.method === 'POST') {
        const data = await body(req);
        const session = newSession(randomUUID(), field(data.title, 'タイトル'), field(data.protagonist, '主人公'), sceneFrom(data.scene));
        insert.run(session.id, JSON.stringify(session));
        return json(res, 201, { ...session, revision: 0 });
      }
    }
    const match = path.match(/^\/api\/sessions\/([a-z0-9-]+)(?:\/(turns|regenerate|accept|cursor))?$/);
    if (!match) throw new RequestError(404, '指定されたページが見つかりません。');
    const [, id, action] = match;
    const row = get.get(id);
    if (!row) throw new RequestError(404, 'シナリオが見つかりません。');
    const session = load(row);
    if (req.method === 'GET' && !action) return json(res, 200, session);
    if (req.method !== 'POST' || !action) throw new RequestError(405, 'この操作は利用できません。');
    const data = await body(req);
    if (generating.has(id) || data.revision !== session.revision) {
      throw new RequestError(409, '生成中、または進行が更新されています。シナリオを開き直してください。');
    }
    const { turns, intro } = session;
    const previous = turns.at(-1);

    if (action === 'cursor') {
      const count = (previous?.blocks ?? intro).length;
      if (!Number.isInteger(data.cursor) || data.cursor < 0 || data.cursor >= count) {
        throw new RequestError(400, '発言の位置が不正です。');
      }
      return json(res, 200, store(session, { ...session, cursor: data.cursor }, false));
    }
    if (action === 'accept') {
      const candidate = pending.get(id);
      if (!candidate || candidate.token !== data.token || candidate.revision !== session.revision) {
        throw new RequestError(409, 'もう一度再生成して、採用する返信を選んでください。');
      }
      const saved = store(session, { ...session, turns: [...turns.slice(0, -1), candidate.turn], scene: candidate.turn.scene, cursor: 0 });
      pending.delete(id);
      return json(res, 200, saved);
    }

    generating.add(id);
    try {
      if (action === 'turns') {
        field(data.raw, '入力', 2000);
        const turn = await makeTurn(session, turns, data.raw, 0, session.scene);
        const saved = store(session, { ...session, turns: [...turns, turn], scene: turn.scene, cursor: 0 });
        pending.delete(id);
        return json(res, 201, saved);
      }
      if (!previous) throw new RequestError(400, '再生成できる返信がありません。');
      const turn = await makeTurn(session, turns.slice(0, -1), previous.raw, previous.attempt + 1, previous.scene);
      const token = randomUUID();
      pending.set(id, { token, turn, revision: session.revision });
      return json(res, 200, { token, turn });
    } finally {
      generating.delete(id);
    }
  } catch (error) {
    if (error.code === 'ENOENT') return json(res, 404, { error: 'ファイルが見つかりません。' });
    if (!error.status) console.error(error);
    json(res, error.status || 500, { error: error.status ? error.message : '処理に失敗しました。' });
  }
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`NOCTALITH listening on ${host}:${server.address().port}`));
