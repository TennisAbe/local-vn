import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { cleanCharacterImage, createCharacterImages, loadExpressionFiles } from './character-images.js';
import { expressions } from './expressions.js';
import { affiliatedEntrance, characterProfile, DEFAULT_COMPANION, loadCast, profileFields, PROTAGONIST } from './characters.js';
import { chatModel, chatProvider, chatProviders } from './chat.js';
import { dialogueExamplesFor } from './dialogue-examples.js';
import intro from './intro.json' with { type: 'json' };
import { loadIntimateDialogue } from './intimate-dialogue.js';
import { createImageGenerator } from './local-diffusion.js';
import { locationFor, locations, moveScene, plannedSceneArrival, prepareScene, readingBlocks, resumeScene, sceneWithParticipants } from './scenes.js';
import { createBattle, createRng, resolveRound } from './rpg/battle.js';
import { publicAreas, areaDefinition } from './rpg/areas.js';
import { enemyDefinition, publicEnemies } from './rpg/enemies.js';
import { advanceRun, createRun, settleRun } from './rpg/explore.js';
import { grantLoot, publicInventory } from './rpg/loot.js';
import { createRpgProgress } from './rpg/progress.js';
import { publicSkillTree } from './rpg/skilltree.js';
import { publicSkills, skillsFor } from './rpg/skills.js';
import { applySkillEffects, baseStatsFor, statsAtLevel, xpForNextLevel } from './rpg/stats.js';
import { createSessionStorage } from './session-storage.js';
import { generateReply, opening, parseInput } from './story.js';
import { memoryNoteLimit } from './story-memory.js';
import { loadWorldLore } from './world-lore.js';
import { createWorldAssets, loadPortraitPrompts, newCharacterNames } from './world-assets.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const host = process.env.HOST || '127.0.0.1';
const password = process.env.NOCTALITH_PASSWORD;
if (!['127.0.0.1', '::1'].includes(host) && !password) {
  throw new Error('ループバック以外で起動するには .env.local に NOCTALITH_PASSWORD を設定してください。');
}
const digest = text => createHash('sha256').update(text).digest();
const expectedLogin = password ? digest('noctalith:' + password) : undefined;
const intimateDialogue = await loadIntimateDialogue(resolve(root, 'data/intimate-dialogue-collection.txt'));
const intimateCount = [...intimateDialogue.values()].reduce((sum, section) => sum + section.lines.length, 0);
if (intimateCount) console.log(`親密な場面の参考台詞を読み込みました（${intimateCount}件）。`);
const worldLore = await loadWorldLore(resolve(root, 'data/settei.txt'));
if (worldLore.length) console.log(`世界観資料を読み込みました（${worldLore.length}項目）。`);
const portraits = resolve(root, 'data/portraits');
const sourceCast = { ...await loadCast(portraits) };
for (const block of intro) {
  if (block.speaker) sourceCast[block.speaker] ??= { name: block.name, world: '八星剣' };
}
const dbPath = resolve(process.env.NOCTALITH_DB || resolve(root, 'data/noctalith.sqlite'));
const apiKeys = Object.fromEntries(Object.values(chatProviders).map(provider => [provider.id, process.env[provider.key]?.trim()]));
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
const expressionFiles = await loadExpressionFiles(resolve(root, 'data/expression-portraits'));
// Homura's original standing pose is the default; keep the pack's other expressions.
const homuraPortrait = resolve(portraits, 'C000129.png');
const homuraPortraitInfo = await stat(homuraPortrait, { throwIfNoEntry: false });
if (homuraPortraitInfo?.isFile()) {
  expressionFiles.set('C000129/neutral', { filename: homuraPortrait, version: Math.trunc(homuraPortraitInfo.mtimeMs) });
}
const images = createCharacterImages(db, expressionFiles);
const imageGenerator = createImageGenerator(process.env, root);
const portraitPrompts = imageGenerator.provider === 'webui' ? await loadPortraitPrompts(resolve(root, 'data')) : undefined;
const assets = createWorldAssets(db, imageGenerator, resolve(dirname(dbPath), 'image-diagnostics'), portraitPrompts);
for (const character of assets.list('character')) sourceCast[character.id] = character;

const sessions = createSessionStorage(db);
// RPGモードの進行は物語セッションと混ぜない（rpg/progress.js の専用テーブル）。
const rpgProgress = createRpgProgress(db);
// 進行中の戦闘はメモリ上にだけ持つ（再起動で消える。永続化は後続ステップ）。
const battles = new Map();
// 進行中の探索（歩行）もメモリ上にだけ持つ。HPと編成は rpgProgress 側が正。
const runs = new Map();

function rpgPartyStats() {
  return Object.fromEntries(Object.entries(activeCast()).map(([id, character]) => {
    const progress = rpgProgress.get(id);
    const skills = rpgProgress.skills(id);
    // スキルツリーの解放効果（ステップ5）をレベル補正後のステータスへ反映する。
    const stats = applySkillEffects(statsAtLevel(baseStatsFor(character), progress.level), skills.unlocked);
    // currentHp / currentMp は探索中の現在値（未保存なら最大値＝全快）。
    return [id, { ...progress, ...skills, stats, currentHp: progress.hp ?? stats.maxHp,
      currentMp: progress.mp ?? stats.maxMp, nextLevelXp: xpForNextLevel(progress.level) }];
  }));
}

// 編成・出撃の共通バリデーション。登録済みキャラから重複なく1〜4人。
function validPartyIds(partyIds, { allowEmpty = false } = {}) {
  return Array.isArray(partyIds)
    && (allowEmpty || partyIds.length > 0) && partyIds.length <= 4
    && new Set(partyIds).size === partyIds.length
    && partyIds.every(id => typeof id === 'string' && Object.hasOwn(activeCast(), id));
}

// 戦闘ユニット列を作る。現在HPは専用ストアから引き継ぐ（探索中は減ったまま）。
// ステータスとスキル強化（bonuses）はツリー解放込みの実効値で渡す。
function rpgPartyUnits(partyIds) {
  return partyIds.map(id => {
    const progress = rpgProgress.get(id);
    const stats = applySkillEffects(
      statsAtLevel(baseStatsFor(cast[id]), progress.level), rpgProgress.skills(id).unlocked);
    return { refId: id, name: cast[id].name, level: progress.level, stats, hp: progress.hp, mp: progress.mp,
      skills: skillsFor(cast[id].name) ?? undefined,
      bonuses: { skillPower: stats.skillPowerBonus } };
  });
}

function startRpgBattle(partyIds, { enemyId = 'goblin', count, enemyLevel, runId } = {}) {
  const rng = createRng((Math.random() * 0x100000000) >>> 0);
  const state = createBattle({ party: rpgPartyUnits(partyIds), enemyId, count, enemyLevel, rng });
  const id = randomUUID();
  battles.set(id, { state, rng, runId });
  return { id, state };
}

const publicRun = run => ({
  id: run.id, areaId: run.areaId, areaName: areaDefinition(run.areaId)?.name,
  position: run.position, length: run.length, status: run.status,
  symbols: run.symbols.map(s => ({ id: s.id, position: s.position, count: s.count, defeated: s.defeated })),
  remaining: run.symbols.filter(s => !s.defeated).length,
});
const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const putSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const removeCharacterSettings = db.prepare('DELETE FROM settings WHERE key IN (?, ?)');
const removeCharacterImages = db.prepare('DELETE FROM character_images WHERE id = ?');
const putModelSettings = db.prepare(`
  INSERT INTO settings (key, value) VALUES ('chat:provider', ?), (?, ?), (?, ?), ('deepinfra:mikado', ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value
`);
const generating = new Set();

function setting(key, fallback) {
  const row = getSetting.get(key);
  return row ? JSON.parse(row.value) : fallback;
}

function activeProvider() {
  const defaultProvider = apiKeys.chutes && !apiKeys.deepinfra ? chatProviders.chutes : chatProviders.deepinfra;
  return chatProvider(setting('chat:provider', defaultProvider.id)) ?? defaultProvider;
}

function modelName(provider) {
  const model = setting(provider.id + ':model', provider.models[0].id);
  return chatModel(provider, model)?.id ?? provider.models[0].id;
}

function thinkingFor(provider, option) {
  return option.alwaysThinking === true
    || (option.thinking === true && setting(provider.id + ':thinking:' + option.id, false) === true);
}

function providerSettings(provider) {
  return {
    id: provider.id, name: provider.name, key: provider.key, active: modelName(provider),
    models: provider.models, customModel: provider.customModel === true, configured: Boolean(apiKeys[provider.id]),
    thinkingModes: Object.fromEntries(provider.models.map(option => [option.id, thinkingFor(provider, option)])),
  };
}

function mikadoEnabled() {
  return setting('deepinfra:mikado', true);
}

function withProfile(id, character) {
  const defaults = characterProfile(character);
  const profile = { ...defaults, ...setting('character:' + id, {}) };
  if (character.ref && !profile.address.trim()) profile.address = defaults.address;
  return { ...character, profile };
}
for (const [id, name] of Object.entries(setting('character-library:custom', {}))) {
  sourceCast[id] = { name, world: '追加キャラクター' };
}
const hidden = new Set(setting('character-library:hidden', []));
const cast = Object.fromEntries(Object.entries(sourceCast).map(([id, character]) => [id, withProfile(id, character)]));

function activeCast() {
  return Object.fromEntries(Object.entries(cast).filter(([id]) => !hidden.has(id)));
}

function newSession(id, title, protagonist, scene, intro = []) {
  return { id, title, protagonist, scene: sceneWithParticipants(scene, activeCast()), intro, turns: [], cursor: 0, updatedAt: new Date().toISOString() };
}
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
  const session = { ...JSON.parse(row.state), turns: sessions.turns(row.id) };
  return { ...session, scene: resumeScene(session, activeCast()), revision: row.revision };
}

function store(previous, next, { touch = true, turn, drafts = [], portraitIds = [], retainCandidate = false } = {}) {
  const { revision, ...state } = next;
  if (touch) state.updatedAt = new Date().toISOString();
  const characters = [];
  if (!sessions.save(state, previous.revision, { turn, retainCandidate, beforeCommit: () => {
    for (const draft of drafts) characters.push(assets.commitCharacter(draft));
  } })) {
    throw new RequestError(409, '別の操作で進行が更新されました。シナリオを開き直してください。');
  }
  for (const character of characters) {
    sourceCast[character.id] = character;
    cast[character.id] = withProfile(character.id, character);
  }
  for (const id of portraitIds) assets.queuePortrait(id);
  return { ...state, revision: previous.revision + 1 };
}

function seedPrologue() {
  const row = sessions.get('dawn');
  const scene = { ...opening, place: 'ミカドの自室', time: '朝', companion: null, participants: [] };
  const prologue = id => newSession(id, 'オルタパレスの翌朝', cast.protagonist.name, scene, intro);
  if (!row) {
    sessions.insert(prologue('dawn'));
    return;
  }
  const session = load(row);
  if (session.intro[0]?.text === intro[0].text) return;
  if (!session.turns.length && !session.awaitingReply && session.scene.place === opening.place && session.cursor === 0) {
    store(session, prologue('dawn'));
  } else {
    sessions.insert(prologue('palace'));
  }
}
seedPrologue();

function field(value, name, max = 80) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new RequestError(400, `${name}を1〜${max}文字で入力してください。`);
  }
  return value.trim();
}

function sceneFrom(data) {
  const companions = Object.keys(activeCast()).filter(id => id !== PROTAGONIST);
  const companion = data?.companion || (companions.includes(DEFAULT_COMPANION) ? DEFAULT_COMPANION : companions[0]) || null;
  if (companion !== null && !companions.includes(companion)) {
    throw new RequestError(400, '登録済みの会話相手を選んでください。');
  }
  const place = field(data?.place, '場所');
  return {
    place: locationFor(place)?.name ?? place,
    time: field(data?.time, '時間帯'),
    weather: field(data?.weather, '天候'),
    mood: field(data?.mood, '雰囲気'),
    companion, participants: companion ? [companion] : [],
  };
}

async function body(req, limit = 16000) {
  if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'JSON 形式で送信してください。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, '入力が大きすぎます。');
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

async function placeAsset(place, options = {}) {
  return locationFor(place) ?? await assets.ensure('place', place, { ...options, deferImage: true });
}

async function makeTurn(session, history, raw, sceneBefore) {
  const provider = activeProvider();
  const apiKey = apiKeys[provider.id];
  if (!apiKey) throw new RequestError(503, `.env.local に ${provider.key} を設定し、NOCTALITH を再起動してください。`);
  const input = parseInput(raw);
  if (!input.length) throw new RequestError(400, '発言または地の文を入力してください。');
  const belongsToStory = character => !character.storyId || character.storyId === session.id
    || sceneBefore.participants?.includes(character.id);
  const roster = Object.fromEntries(Object.entries(activeCast()).filter(([, character]) => belongsToStory(character)));
  sceneBefore = sceneWithParticipants(sceneBefore, roster);
  const model = modelName(provider);
  const option = chatModel(provider, model);
  const chat = { provider, apiKey, model, thinking: thinkingFor(provider, option) };
  const detail = input.filter(block => block.kind === 'narration').map(block => block.text).join(' ').slice(0, 450);
  const tentative = prepareScene(sceneBefore, input.map(block => ({ ...block })), roster, session.protagonist);
  const normalizeName = name => name.normalize('NFKC').trim().toLowerCase();
  const hiddenName = name => [...hidden].some(id => cast[id] && belongsToStory(cast[id]) && normalizeName(cast[id].name) === normalizeName(name));
  const newPeople = newCharacterNames(input, roster, session.protagonist, tentative.scene.place)
    .filter(name => !hiddenName(name));
  const drafts = new Map();
  const portraitsToQueue = new Set();
  const registerCharacter = async (name, description, homePlace, affiliation, storyId) => {
    const { character, draft } = await assets.prepareCharacter(name, {
      chat, place: tentative.scene.place, protagonist: session.protagonist, detail: description, homePlace, affiliation, storyId,
    });
    if (hidden.has(character.id)) return;
    roster[character.id] = withProfile(character.id, character);
    if (draft) drafts.set(character.id, draft);
    portraitsToQueue.add(character.id);
    return character.id;
  };
  const affiliatedDrafts = new Map();
  const registerAffiliated = (affiliation, description) => {
    const key = `${affiliation.ownerId}/${affiliation.role}`;
    if (!affiliatedDrafts.has(key)) affiliatedDrafts.set(key,
      registerCharacter(`${affiliation.ownerName}の${affiliation.role}`, description, undefined, affiliation));
    return affiliatedDrafts.get(key);
  };
  const newcomerDrafts = new Map();
  const registerNewcomer = (name, description, participants) => {
    const key = normalizeName(name);
    if (key === normalizeName(session.protagonist) || hiddenName(name)) return;
    const prior = Object.values(roster).find(character => normalizeName(character.name) === key);
    if (prior) {
      if (prior.storyId !== session.id || participants.includes(prior.id)) return;
      portraitsToQueue.add(prior.id);
      return prior.id;
    }
    if (!newcomerDrafts.has(key)) newcomerDrafts.set(key, registerCharacter(name, description, undefined, undefined, session.id));
    return newcomerDrafts.get(key);
  };
  const registeredAffiliates = new Set(Object.values(roster).filter(character => character.affiliation).map(character => character.name));
  const explicitAffiliates = await Promise.all(input.filter(block => block.kind === 'narration')
    .flatMap(block => block.text.split(/[。.!?！？\n]/u))
    .flatMap(text => {
      const affiliation = affiliatedEntrance(text, roster);
      return affiliation ? [registerAffiliated(affiliation, text)] : [];
    }));
  await Promise.all(newPeople.filter(name => !registeredAffiliates.has(name)).map(name => {
    const previous = Object.values(roster).find(character => character.name === name);
    return registerCharacter(name, detail, previous?.homePlace, undefined, previous?.storyId);
  }));
  const { scene, addressed, departed } = prepareScene(sceneBefore, input, roster, session.protagonist);
  for (const id of new Set(explicitAffiliates)) {
    if (scene.participants.includes(id) && !addressed.includes(id)) addressed.push(id);
  }
  const playerAdded = addressed.length || scene.participants.some(id => !sceneBefore.participants.includes(id));
  const plan = !playerAdded && plannedSceneArrival(scene, history, input, roster, departed);
  let reply;
  try {
    let suggestedArrival;
    if (plan && (plan.id || !hiddenName(plan.name))) {
      const id = plan.id ?? await registerCharacter(plan.name, plan.reason, scene.place);
      suggestedArrival = { id, reason: plan.reason };
    }
    const [generated, place] = await Promise.all([
      generateReply({ ...session, scene }, history, input, {
        ...chat, cast: roster, sourceCast, addressed, departed, intimateDialogue, suggestedArrival, worldLore, registerAffiliated, registerNewcomer,
        portraitExpressions: id => Object.keys(images.forCharacter(id)),
        speakAsMikado: mikadoEnabled() && session.protagonist === cast.protagonist.name,
      }),
      scene.place !== sceneBefore.place ? placeAsset(scene.place) : null,
    ]);
    reply = generated;
    if (place) scene.place = place.name;
  } catch (error) {
    throw new RequestError(502, error.message);
  }
  const arrival = reply.blocks.find(block => block.arrival)?.arrival;
  if (arrival && !scene.participants.includes(arrival)) {
    scene.participants.push(arrival);
    scene.companion ??= arrival;
  }
  if (option.custom) delete reply.thinking;
  const included = id => scene.participants.includes(id);
  return {
    turn: { raw, input, ...reply, provider: provider.id, scene, sceneBefore, createdAt: new Date().toISOString() },
    drafts: [...drafts.values()].filter(draft => included(draft.id)),
    portraitIds: [...portraitsToQueue].filter(included),
  };
}

async function modelsSettings(req, res) {
  if (req.method === 'GET') {
    const provider = activeProvider();
    return json(res, 200, { ...providerSettings(provider), provider: provider.id,
      providers: Object.values(chatProviders).map(providerSettings), mikado: mikadoEnabled() });
  }
  if (req.method !== 'POST') throw new RequestError(405, 'この操作は利用できません。');
  const { provider: providerId = activeProvider().id, model, thinking, mikado } = await body(req);
  const provider = chatProvider(providerId);
  if (!provider) throw new RequestError(400, '接続先を一覧から選んでください。');
  const option = chatModel(provider, typeof model === 'string' ? model.trim() : model);
  if (!option) throw new RequestError(400, provider.customModel
    ? 'Chutes のモデルを選ぶか、カタログにあるモデルIDを入力してください。'
    : 'DeepInfra のモデルを一覧から選んでください。');
  if (thinking !== undefined && typeof thinking !== 'boolean') throw new RequestError(400, '思考モードの設定が不正です。');
  if (mikado !== undefined && typeof mikado !== 'boolean') throw new RequestError(400, 'ミカドの自動会話設定が不正です。');
  const mode = option.alwaysThinking === true || (option.thinking === true && (thinking ?? thinkingFor(provider, option)));
  const automatic = mikado ?? mikadoEnabled();
  putModelSettings.run(JSON.stringify(provider.id), provider.id + ':model', JSON.stringify(option.id),
    provider.id + ':thinking:' + option.id, JSON.stringify(mode), JSON.stringify(automatic));
  return json(res, 200, { active: option.id, provider: provider.id, thinking: mode,
    configured: Boolean(apiKeys[provider.id]), mikado: automatic });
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
      return [key, value.trim() || (key === 'address' && character.ref ? source.address : '')];
    }));
    const overrides = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== source[key]));
    putSetting.run('character:' + id, JSON.stringify(overrides));
    cast[id] = { ...character, profile: next };
  } else if (req.method !== 'GET') {
    throw new RequestError(405, 'この操作は利用できません。');
  }
  const character = cast[id];
  const portrait = images.forCharacter(id).neutral
    ?? (character.generated ? assets.get(id)?.portrait : character.portrait);
  return json(res, 200, {
    id, name: character.name, portrait, profile: characterProfile(character), affiliation: character.affiliation,
    dialogueExamples: dialogueExamplesFor(id).map(([scene, , text]) => ({ scene, text })),
  });
}

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/character-editor.js', ['character-editor.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/rpg.js', ['rpg.js', 'text/javascript; charset=utf-8']],
  ['/rpg/goblin-sprite.png', ['rpg/goblin-sprite.png', 'image/png']],
  ['/stage-portraits.js', ['stage-portraits.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ...locations.map(({ image }) => [image, [image.slice(1), 'image/webp']]),
]);
const portraitFiles = new Map(Object.values(cast).filter(character => character.portrait && character.ref).map(character =>
  [character.portrait, resolve(portraits, character.ref + '.png')]
));
const publicLocations = locations.map(({ name, image, owner }) => ({ name, image, privateRoom: Boolean(owner) }));

function worldCatalogue() {
  const generatedCast = Object.fromEntries(assets.list('character').map(character => [character.id, character]));
  const roster = Object.fromEntries(Object.entries({ ...cast, ...generatedCast }).map(
    ([id, { name, portrait, world, generated, imageStatus, imageError, transparentPortrait, affiliation }]) =>
      [id, { name, portrait, world, generated, imageStatus, imageError, transparentPortrait, affiliation,
        hidden: hidden.has(id), manual: id.startsWith('m'), expressions: images.forCharacter(id),
        portraitScale: setting('portrait-scale:' + id, 100) }],
  ));
  return { cast: roster, expressionLabels: expressions, locations: [...publicLocations, ...assets.list('place')],
    imageGenerationConfigured: Boolean(imageGenerator.generate), imageGenerationSetup: imageGenerator.setup };
}

function sendSession(res, status, session, restoreCandidate = false) {
  const candidate = restoreCandidate && sessions.candidate(session.id, session.revision);
  return json(res, status, { ...session, world: worldCatalogue(),
    ...(candidate && { candidate: { token: candidate.token, turn: candidate.turn } }) });
}

const server = createServer(async (req, res) => {
  try {
    if (expectedLogin) {
      const credentials = req.headers.authorization?.match(/^Basic ([A-Za-z0-9+/]+={0,2})$/i)?.[1];
      if (!credentials || !timingSafeEqual(expectedLogin, digest(Buffer.from(credentials, 'base64')))) {
        res.setHeader('WWW-Authenticate', 'Basic realm="NOCTALITH", charset="UTF-8"');
        return json(res, 401, { error: 'NOCTALITH にログインしてください。' });
      }
    }
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/settings/models') return await modelsSettings(req, res);
    if (req.method === 'GET' && path === '/api/world') return json(res, 200, worldCatalogue());
    const portraitDetails = path.match(/^\/api\/characters\/(n[a-f0-9]{24})\/portrait-details$/u);
    if (req.method === 'GET' && portraitDetails) {
      const info = assets.portraitDetails(portraitDetails[1]);
      if (!info) throw new RequestError(404, '生成キャラクターが見つかりません。');
      return json(res, 200, info);
    }
    const portraitPath = path.match(/^\/api\/characters\/(n[a-f0-9]{24})\/portrait$/u);
    if (req.method === 'POST' && portraitPath) {
      if (!imageGenerator.generate) throw new RequestError(503, imageGenerator.setup);
      if (!assets.regeneratePortrait(portraitPath[1])) throw new RequestError(404, '生成キャラクターが見つかりません。');
      return json(res, 202, worldCatalogue());
    }
    if (req.method === 'POST' && path === '/api/characters') {
      const { name: rawName } = await body(req);
      const name = field(rawName, 'キャラクター名', 40);
      if (Object.values(cast).some(character => character.name.normalize('NFKC') === name.normalize('NFKC'))) {
        throw new RequestError(409, '同じ名前のキャラクターが登録されています。');
      }
      const id = 'm' + randomUUID().replaceAll('-', '');
      const names = setting('character-library:custom', {});
      putSetting.run('character-library:custom', JSON.stringify({ ...names, [id]: name }));
      sourceCast[id] = { name, world: '追加キャラクター' };
      cast[id] = withProfile(id, sourceCast[id]);
      return json(res, 201, { id, world: worldCatalogue() });
    }
    const visibility = path.match(/^\/api\/characters\/([a-zA-Z0-9]+)\/visibility$/u);
    if (req.method === 'POST' && visibility) {
      const [, id] = visibility;
      if (!Object.hasOwn(cast, id)) throw new RequestError(404, 'キャラクターが見つかりません。');
      const { hidden: value } = await body(req);
      if (typeof value !== 'boolean' || id === PROTAGONIST) {
        throw new RequestError(400, '主人公は削除できません。');
      }
      const next = new Set(hidden);
      if (value) next.add(id);
      else next.delete(id);
      putSetting.run('character-library:hidden', JSON.stringify([...next]));
      if (value) hidden.add(id);
      else hidden.delete(id);
      sessions.clearCandidates();
      return json(res, 200, worldCatalogue());
    }
    const permanentDelete = path.match(/^\/api\/characters\/(n[a-f0-9]{24})\/permanent-delete$/u);
    if (permanentDelete && req.method === 'POST') {
      const id = permanentDelete[1];
      const { confirmation } = await body(req);
      if (!cast[id]?.generated) throw new RequestError(404, '生成キャラクターが見つかりません。');
      if (confirmation !== cast[id].name) throw new RequestError(400, '削除するキャラ名を確認してください。');
      if (generating.size || assets.isGenerating(id)) throw new RequestError(409, '生成が終わってから削除してください。');
      sessions.transaction(() => {
        assets.deleteCharacter(id);
        removeCharacterSettings.run('character:' + id, 'portrait-scale:' + id);
        removeCharacterImages.run(id);
        putSetting.run('character-library:hidden', JSON.stringify([...hidden].filter(value => value !== id)));
        sessions.clearCandidates();
      });
      hidden.delete(id);
      delete cast[id];
      delete sourceCast[id];
      return json(res, 200, worldCatalogue());
    }
    const portraitScale = path.match(/^\/api\/characters\/([a-zA-Z0-9]+)\/portrait-scale$/u);
    if (portraitScale && req.method === 'POST') {
      const id = portraitScale[1];
      if (!Object.hasOwn(cast, id)) throw new RequestError(404, 'キャラクターが見つかりません。');
      const { scale } = await body(req);
      if (!Number.isInteger(scale) || scale < 50 || scale > 200) {
        throw new RequestError(400, '全表情の拡大率は50〜200%で指定してください。');
      }
      putSetting.run('portrait-scale:' + id, JSON.stringify(scale));
      return json(res, 200, worldCatalogue());
    }
    const characterImage = path.match(/^\/(api\/characters|character-images)\/([a-zA-Z0-9]+)\/([a-z]+)$/u);
    if (characterImage) {
      const [, route, id, expression] = characterImage;
      if (!Object.hasOwn(cast, id) || !Object.hasOwn(expressions, expression)) throw new RequestError(404, '対象の立ち絵が見つかりません。');
      if (route === 'character-images' && req.method === 'GET') {
        const asset = images.get(id, expression);
        if (!asset) throw new RequestError(404, '立ち絵が未登録です。');
        const data = asset.image ?? await readFile(asset.filename);
        const isPng = asset.image || asset.filename.endsWith('.png');
        res.writeHead(200, { 'Content-Type': isPng ? 'image/png' : 'image/webp', 'Cache-Control': 'private, no-cache' });
        return res.end(data);
      }
      if (route === 'api/characters' && req.method === 'POST') {
        const { image } = await body(req, 9_000_000);
        if (image === null) images.remove(id, expression);
        else {
          const encoded = typeof image === 'string' && image.match(/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u);
          if (!encoded) throw new RequestError(400, 'PNG、JPEG、WebP の画像を指定してください。');
          let cleaned;
          try {
            cleaned = await cleanCharacterImage(Buffer.from(encoded[1], 'base64'));
          } catch {
            throw new RequestError(400, '画像を読み込めません。PNG、JPEG、WebP の静止画（最大2000万画素）を指定してください。');
          }
          images.save(id, expression, cleaned);
        }
        return json(res, 200, worldCatalogue());
      }
      throw new RequestError(405, 'この操作は利用できません。');
    }
    const characterPath = path.match(/^\/api\/characters\/([a-zA-Z0-9]+)$/);
    if (characterPath) return await characterSettings(req, res, characterPath[1]);
    const generatedImage = path.match(/^\/generated\/([nl][a-f0-9]{24})$/u);
    if (req.method === 'GET' && generatedImage) {
      const asset = assets.imageFor(generatedImage[1]);
      if (!asset) throw new RequestError(404, '生成画像が見つかりません。');
      res.writeHead(200, { 'Content-Type': asset.mime, 'Cache-Control': 'private, max-age=31536000, immutable' });
      return res.end(asset.image);
    }
    const file = files.get(path);
    if (req.method === 'GET' && file) {
      const data = await readFile(resolve(root, 'public', file[0]));
      res.writeHead(200, { 'Content-Type': file[1] });
      return res.end(data);
    }
    // RPGモードのフレームアニメ素材（マニフェストJSONとフレーム画像）。
    // ファイル名は英小文字・数字・ハイフンのみ許可し、パストラバーサルを防ぐ。
    const animFile = path.match(/^\/rpg\/anims\/([a-z0-9-]+(?:\/[a-z0-9-]+)?\.(?:webp|json))$/u);
    if (req.method === 'GET' && animFile) {
      const data = await readFile(resolve(root, 'public', 'rpg/anims', animFile[1])).catch(() => null);
      if (!data) throw new RequestError(404, 'アニメ素材が見つかりません。');
      res.writeHead(200, {
        'Content-Type': animFile[1].endsWith('.json') ? 'application/json; charset=utf-8' : 'image/webp',
        'Cache-Control': 'private, no-cache',
      });
      return res.end(data);
    }
    const portraitFile = portraitFiles.get(path);
    if (req.method === 'GET' && portraitFile) {
      const data = await readFile(portraitFile);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      return res.end(data);
    }
    if (path === '/api/rpg') {
      if (req.method !== 'GET') throw new RequestError(405, 'この操作は利用できません。');
      return json(res, 200, {
        progress: rpgProgress.all(), partyStats: rpgPartyStats(), enemies: publicEnemies(),
        areas: publicAreas(id => enemyDefinition(id)?.name), party: rpgProgress.party(),
        skillTree: publicSkillTree(), skills: publicSkills(),
        inventory: publicInventory(rpgProgress.inventory()),
      });
    }
    if (path === '/api/rpg/skills/unlock' && req.method === 'POST') {
      const data = await body(req);
      if (typeof data.characterId !== 'string' || !Object.hasOwn(activeCast(), data.characterId)
          || typeof data.nodeId !== 'string') {
        throw new RequestError(400, 'キャラクターとスキルの指定が不正です。');
      }
      const result = rpgProgress.unlockSkill(data.characterId, data.nodeId);
      if (!result.ok) {
        const messages = {
          'unknown-node': 'スキルの指定が不正です。',
          'already-unlocked': 'すでに解放済みです。',
          'locked': '前提スキルを先に解放してください。',
          'insufficient-sp': 'SPが不足しています。',
        };
        throw new RequestError(400, messages[result.reason] ?? '解放できませんでした。');
      }
      return json(res, 200, {
        characterId: data.characterId, sp: result.sp, unlocked: result.unlocked,
        partyStats: rpgPartyStats(),
      });
    }
    if (path === '/api/rpg/party' && req.method === 'PUT') {
      const data = await body(req);
      if (!validPartyIds(data.partyIds, { allowEmpty: true })) {
        throw new RequestError(400, '編成は登録済みキャラクターから最大4人を選んでください。');
      }
      rpgProgress.setParty(data.partyIds);
      return json(res, 200, { party: rpgProgress.party() });
    }
    if (path === '/api/rpg/rest' && req.method === 'POST') {
      // 拠点で休むと全回復する。編成済みパーティを対象にする（未編成なら全キャラ）。
      const saved = rpgProgress.party();
      rpgProgress.heal(saved.length ? saved : undefined);
      return json(res, 200, { partyStats: rpgPartyStats() });
    }
    if (path === '/api/rpg/explore' && req.method === 'POST') {
      const data = await body(req);
      const area = typeof data.areaId === 'string' ? areaDefinition(data.areaId) : undefined;
      if (!area) throw new RequestError(400, 'エリアの指定が不正です。');
      const partyIds = rpgProgress.party().filter(id => Object.hasOwn(activeCast(), id));
      if (!partyIds.length) throw new RequestError(400, '先にパーティを編成してください。');
      const rng = createRng((Math.random() * 0x100000000) >>> 0);
      const run = { ...createRun({ areaId: area.id, partyIds, rng }), id: randomUUID() };
      runs.set(run.id, { run });
      return json(res, 201, { run: publicRun(run) });
    }
    const exploreStep = path.match(/^\/api\/rpg\/explore\/([a-z0-9-]+)\/(step|abandon)$/u);
    if (req.method === 'POST' && exploreStep) {
      const entry = runs.get(exploreStep[1]);
      if (!entry) throw new RequestError(404, '探索が見つかりません。');
      if (exploreStep[2] === 'abandon') {
        runs.delete(exploreStep[1]);
        return json(res, 200, { abandoned: true });
      }
      if (entry.run.status !== 'exploring') throw new RequestError(409, 'この探索は進行中ではありません。');
      const event = advanceRun(entry.run);
      if (event.type !== 'encounter') return json(res, 200, { run: publicRun(entry.run), event });
      const area = areaDefinition(entry.run.areaId);
      const { id, state } = startRpgBattle(entry.run.partyIds,
        { enemyId: area.enemyId, count: event.count, enemyLevel: area.enemyLevel, runId: entry.run.id });
      return json(res, 200, { run: publicRun(entry.run), event: { type: 'encounter', battleId: id, battle: state, symbolId: event.symbolId, count: event.count } });
    }
    if (req.method === 'POST' && path === '/api/rpg/battles') {
      const data = await body(req);
      if (!validPartyIds(data.partyIds)) {
        throw new RequestError(400, 'パーティは登録済みキャラクターから1〜4人を選んでください。');
      }
      let started;
      try {
        started = startRpgBattle(data.partyIds,
          { enemyId: typeof data.enemyId === 'string' ? data.enemyId : 'goblin' });
      } catch {
        throw new RequestError(400, '敵の指定が不正です。');
      }
      return json(res, 201, { id: started.id, battle: started.state });
    }
    const battleCommands = path.match(/^\/api\/rpg\/battles\/([a-z0-9-]+)\/commands$/u);
    if (req.method === 'POST' && battleCommands) {
      const entry = battles.get(battleCommands[1]);
      if (!entry) throw new RequestError(404, '戦闘が見つかりません。');
      if (entry.state.status !== 'ongoing') throw new RequestError(409, 'この戦闘は終了しています。');
      const data = await body(req);
      const commands = data.commands && typeof data.commands === 'object' && !Array.isArray(data.commands)
        ? data.commands : {};
      const events = resolveRound(entry.state, commands, entry.rng);
      let awards;
      let loot;
      let returnedToBase = false;
      let runUpdate;
      if (entry.state.status !== 'ongoing') {
        // 戦闘後の現在HP・現在MPを専用ストアへ書き戻す（次の戦闘・探索へ引き継ぐ）。
        const partyUnits = entry.state.units.filter(u => u.side === 'party');
        for (const u of partyUnits) {
          rpgProgress.setHp(u.refId, u.hp);
          rpgProgress.setMp(u.refId, u.mp);
        }
        if (entry.state.status === 'victory') {
          // 経験値はパーティ全員へ（仮置き。生存者のみ等の配分ルールは後続ステップで調整）。
          awards = rpgProgress.award(Object.fromEntries(partyUnits.map(u => [u.refId, entry.state.result.xpTotal])));
          // 戦利品は勝利時のみ付与（ゴブリンの右耳＝討伐証明。loot.js）。
          loot = grantLoot(rpgProgress, entry.state);
        }
        if (entry.state.status === 'defeat') {
          // 敗北時は拠点へ運ばれ、全回復して再出撃できる（設計メモの敗北の扱い）。
          rpgProgress.heal(partyUnits.map(u => u.refId));
          returnedToBase = true;
        }
        if (entry.runId) {
          const runEntry = runs.get(entry.runId);
          if (runEntry) {
            if (entry.state.status === 'victory') {
              settleRun(runEntry.run, 'victory');
              // 勝利後の探索状態（シンボル消滅・再開可能）をクライアントへ返す。
              runUpdate = publicRun(runEntry.run);
            } else runs.delete(entry.runId);
          }
        }
        battles.delete(battleCommands[1]);
      }
      return json(res, 200, { battle: entry.state, events, ...(awards && { awards }),
        ...(loot && { loot, inventory: publicInventory(rpgProgress.inventory()) }),
        returnedToBase, ...(runUpdate && { run: runUpdate }) });
    }
    if (path === '/api/sessions') {
      if (req.method === 'GET') {
        const entries = sessions.list().map(({ id, title, protagonist, scene, updatedAt }) => {
          return { id, title, protagonist, scene, updatedAt };
        }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const provider = activeProvider();
        return json(res, 200, { sessions: entries, model: modelName(provider), provider: provider.id,
          configured: Boolean(apiKeys[provider.id]), ...worldCatalogue() });
      }
      if (req.method === 'POST') {
        const data = await body(req);
        const session = newSession(randomUUID(), field(data.title, 'タイトル'), field(data.protagonist, '主人公'), sceneFrom(data.scene));
        session.scene.place = (await placeAsset(session.scene.place)).name;
        sessions.insert(session);
        return json(res, 201, { ...session, revision: 0 });
      }
    }
    const match = path.match(/^\/api\/sessions\/([a-z0-9-]+)(?:\/(turns|regenerate|accept|discard|cursor|location|memory))?$/);
    if (!match) throw new RequestError(404, '指定されたページが見つかりません。');
    const [, id, action] = match;
    const row = sessions.get(id);
    if (!row) throw new RequestError(404, 'シナリオが見つかりません。');
    const session = load(row);
    if (req.method === 'GET' && !action) return sendSession(res, 200, session, true);
    if (req.method !== 'POST' || !action) throw new RequestError(405, 'この操作は利用できません。');
    const data = await body(req);
    if (generating.has(id) || data.revision !== session.revision) {
      throw new RequestError(409, '生成中、または進行が更新されています。シナリオを開き直してください。');
    }
    const { turns } = session;
    const previous = turns.at(-1);

    if (action === 'discard') {
      const candidate = sessions.candidate(id, session.revision);
      if (candidate?.token === data.token) sessions.discardCandidate(id);
      return json(res, 200, { discarded: true });
    }
    if (action === 'memory') {
      if (typeof data.note !== 'string' || data.note.length > memoryNoteLimit) {
        throw new RequestError(400, `記憶メモは${memoryNoteLimit}文字以内で入力してください。`);
      }
      const saved = store(session, { ...session, memoryNote: data.note.trim() });
      return sendSession(res, 200, saved);
    }
    if (action === 'cursor') {
      const count = readingBlocks(session).length;
      if (!Number.isInteger(data.cursor) || data.cursor < 0 || data.cursor >= count) {
        throw new RequestError(400, '発言の位置が不正です。');
      }
      return json(res, 200, store(session, { ...session, cursor: data.cursor }, { touch: false, retainCandidate: true }));
    }
    if (action === 'location') {
      const name = field(data.place, '場所');
      const regenerate = data.regenerate === true;
      if (regenerate && !imageGenerator.generate) throw new RequestError(503, imageGenerator.setup);
      let detail;
      if (data.detail !== undefined) {
        if (typeof data.detail !== 'string' || data.detail.length > 450) {
          throw new RequestError(400, '背景の説明は450文字以内で入力してください。');
        }
        detail = data.detail.trim();
      }
      generating.add(id);
      try {
        const location = await placeAsset(name, { detail, regenerate });
        if (location.name === session.scene.place) return sendSession(res, 200, session);
        const moved = store(session, { ...session, scene: moveScene(session.scene, location.name, activeCast()), cursor: 0, awaitingReply: true });
        return sendSession(res, 200, moved);
      } finally {
        generating.delete(id);
      }
    }
    if (action === 'accept') {
      const candidate = sessions.candidate(id, session.revision);
      if (!candidate || candidate.token !== data.token) {
        throw new RequestError(409, 'もう一度再生成して、採用する返信を選んでください。');
      }
      const saved = store(session, { ...session, turns: [...turns.slice(0, -1), candidate.turn], scene: candidate.turn.scene, cursor: 0, awaitingReply: false }, candidate);
      return sendSession(res, 200, saved);
    }

    generating.add(id);
    try {
      if (action === 'turns') {
        field(data.raw, '入力', 1000);
        const result = await makeTurn(session, turns, data.raw, session.scene);
        const { turn } = result;
        const saved = store(session, { ...session, turns: [...turns, turn], scene: turn.scene, cursor: 0, awaitingReply: false }, result);
        return sendSession(res, 201, saved);
      }
      if (!previous || session.awaitingReply) throw new RequestError(400, '再生成できる返信がありません。');
      const result = await makeTurn(session, turns.slice(0, -1), previous.raw, previous.sceneBefore ?? session.scene);
      const token = randomUUID();
      sessions.saveCandidate(id, session.revision, { token, ...result });
      return json(res, 200, { token, turn: result.turn, world: worldCatalogue() });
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
server.listen(port, host, () => {
  console.log(`NOCTALITH listening on ${host}:${server.address().port}`);
  if (imageGenerator.generate) console.log(`画像生成先 ${imageGenerator.label}`);
  const promptFiles = [portraitPrompts?.prompt && 'data/prompt.txt', portraitPrompts?.negativePrompt && 'data/negative.txt'].filter(Boolean);
  if (promptFiles.length) console.log(`立ち絵用プロンプト ${promptFiles.join('、')}`);
});
