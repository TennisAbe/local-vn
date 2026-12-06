import { cast, characterCues, companionFor, PROTAGONIST } from './characters.js';

const rooms = [
  [PROTAGONIST, 'ミカド', 'mikado'],
  ['C000129', 'ホムラ', 'homura'], ['shuka', 'シュカ', 'shuka'],
  ['C000130', 'スイ', 'sui'], ['C000146', 'セイラ', 'seira'],
  ['C000131', 'フウ', 'fuu'], ['C000147', 'パラム', 'param'],
  ['C000132', 'ライ', 'rai'], ['C000148', 'ルア', 'lua'],
  ['C000133', 'チカ', 'chika'], ['C000149', 'クイナ', 'kuina'],
  ['C000134', 'ユキ', 'yuki'], ['C000150', 'ソルベ', 'sorbet'],
  ['C000135', 'ヒカリ', 'hikari'], ['C000151', 'ルミ', 'lumi'],
  ['C000136', 'ヤミ', 'yami'], ['C000152', 'シノ', 'shino'],
];

export const locations = [
  { id: 'library', name: '古書庫', image: '/library.webp', visitors: ['shuka', 'C000156', 'C000130'] },
  { id: 'dining', name: '食堂', visitors: ['C000147', 'C000129', 'C000131', 'C000153', 'C000134'] },
  { id: 'study', name: '書斎', visitors: ['shuka', 'C000156', 'C000130'] },
  { id: 'research', name: '研究室', visitors: ['C000146', 'C000159', 'C000130'] },
  { id: 'office', name: '執務室', visitors: ['C000153', 'C000154', 'shuka', 'C000129'] },
  { id: 'council', name: '会議室', visitors: ['C000129', 'C000130', 'C000133', 'C000135', 'C000136'] },
  ...rooms.map(([owner, name, key]) => ({ id: `${key}-room`, name: `${name}の自室`, owner })),
].map(location => ({ image: `/backgrounds/${location.id}.webp`, ...location }));

const byId = new Map(locations.map(location => [location.id, location]));
const normalizePlace = text => text.normalize('NFKC').replace(/\s+/gu, '');
const aliases = new Map(locations.map(location => [location.name, location]));
for (const [name, id] of Object.entries({ 書庫: 'library', 図書室: 'library', 大食堂: 'dining', 研究所: 'research', 実験室: 'research', 会議場: 'council', 自室: 'mikado-room' })) {
  aliases.set(name, byId.get(id));
}
for (const [, name, key] of rooms) {
  for (const suffix of ['の部屋', 'の寝室', 'の私室', '自室']) aliases.set(name + suffix, byId.get(`${key}-room`));
}

export function locationFor(place) {
  return aliases.get(normalizePlace(place ?? ''));
}

export function sceneWithParticipants(scene, roster = cast, legacy = []) {
  const registered = id => id !== PROTAGONIST && Object.hasOwn(roster, id);
  const stored = scene.participants ?? [...legacy, companionFor(scene, roster)];
  const participants = [...new Set(stored.filter(registered))];
  return { ...scene, place: locationFor(scene.place)?.name ?? scene.place, participants,
    companion: participants.includes(scene.companion) ? scene.companion : participants.at(-1) ?? null };
}

export function resumeScene(session, roster) {
  if (session.scene.participants) return sceneWithParticipants(session.scene, roster);
  // Older saves only kept the current speaker. Recover recent participants at this location.
  const legacy = [];
  let samePlace = true;
  for (const turn of [...session.turns].reverse()) {
    if (turn.scene?.place !== session.scene.place) { samePlace = false; break; }
    legacy.unshift(turn.scene?.companion);
  }
  if (samePlace) legacy.unshift(...(session.intro ?? []).filter(block => block.kind === 'speech').map(block => block.speaker));
  return sceneWithParticipants(session.scene, roster, legacy);
}

const placeNames = [...aliases.keys()].sort((a, b) => b.length - a.length).map(RegExp.escape).join('|');
const travel = '(?:へ|に)(?:着(?:いた|いて|く)|到着(?:した|する)|移動(?:した|する|し)?|移っ(?:た|てきた)|戻(?:った|る)|入(?:った|る)|行(?:った|く)|来た|向かった|変わ(?:った|る))(?=$|[、,])';
const movement = new RegExp(`^(${placeNames})${travel}`, 'u');
const sceneCut = new RegExp(`^場面転換[:、]?(${placeNames})$`, 'u');
const newMovement = new RegExp(`^([^、,:]{1,40}?)${travel}`, 'u');
const newSceneCut = /^場面転換[:,、]([^、,:]{1,40})$/u;
const relativePlace = /^(?:どこ(?:か)?|そこ(?:ら)?|ここ(?:ら)?|こちら|そちら|あちら|あっち|こっち|外|中|部屋|先|奥|手前|上|下|向こう|近く|実家|いつもの場所|別の場所)$/u;

function movementIn(text, roster, protagonist, allowNew) {
  const protagonistName = RegExp.escape(normalizePlace(protagonist));
  const actors = new RegExp(`^(?:(?:主人公|二人|三人|四人|一行|全員|皆|みんな|場面|場所|${protagonistName}(?:と[^はが、]+)?)[はがも]|[^はが、]+と${protagonistName}[はがも])`, 'u');
  let destination;
  for (const clause of text.normalize('NFKC').replace(/「[^」]*」|『[^』]*』/gu, '□').split(/[。.!?\n]+/u)) {
    let action = normalizePlace(clause).replace(/^(?:それから|その後|そして)[、,]?/u, '').replace(actors, '');
    for (const { name } of Object.values(roster)) {
      const together = normalizePlace(name) + 'と';
      if (action.startsWith(together)) { action = action.slice(together.length).replace(/^一緒に/u, ''); break; }
    }
    const match = action.match(sceneCut) ?? action.match(movement);
    if (match) {
      destination = locationFor(match[1]).name;
    } else if (allowNew) {
      const cut = action.match(newSceneCut);
      const name = cut?.[1] ?? action.match(newMovement)?.[1];
      const npcMoves = Object.values(roster).some(actor => actor.name !== protagonist
        && new RegExp(`^${RegExp.escape(normalizePlace(actor.name))}[がはも]`, 'u').test(action));
      if (name && (cut || (!npcMoves && !relativePlace.test(name)))) {
        destination = name;
      }
    }
  }
  return destination;
}

export function prepareScene(scene, input, roster, protagonist) {
  const next = sceneWithParticipants(scene, roster);
  const addressed = new Set();
  const departed = new Set();
  for (const part of input) {
    const completedAction = !/[、,。.!！？?\n]/u.test(part.text.trim().replace(/[。！!]+$/u, ''));
    const destination = part.kind === 'narration' || completedAction
      ? movementIn(part.text, roster, protagonist, part.kind === 'narration') : undefined;
    if (destination) {
      next.place = destination;
      // A plain completed movement also works as an action without asterisks.
      if (part.kind === 'speech') { part.kind = 'narration'; delete part.speaker; }
    }
    for (const { id, action, requiresReply } of characterCues(next, [part], roster)) {
      if (action === 'leave') {
        next.participants = next.participants.filter(person => person !== id);
        departed.add(id);
        addressed.delete(id);
        if (next.companion === id) next.companion = next.participants.at(-1) ?? null;
      } else {
        if (!next.participants.includes(id)) next.participants.push(id);
        next.companion = id;
        departed.delete(id);
        if (action === 'address' || action === 'speak' || requiresReply) addressed.add(id);
      }
    }
  }
  return { scene: next, addressed: [...addressed], departed };
}

export function sceneVisitors(scene, turns, input, roster, departed) {
  const previous = turns.at(-1);
  if (scene.participants.length >= 3 || previous?.blocks.some(block => block.arrival)) return [];
  const location = locationFor(scene.place);
  const text = input.map(part => part.text).join('\n').normalize('NFKC');
  const mentioned = Object.entries(roster).filter(([, character]) => text.includes(character.name.normalize('NFKC'))).map(([id]) => id);
  const candidates = location?.owner ? [location.owner, ...mentioned] : [...mentioned, ...(location?.visitors ?? [])];
  const recentlyLeft = previous?.scene?.place === scene.place ? previous.sceneBefore?.participants : [];
  return [...new Set(candidates)].filter(id => id !== PROTAGONIST && Object.hasOwn(roster, id) && !recentlyLeft?.includes(id)
    && !scene.participants.includes(id) && !departed?.has(id)).slice(0, 3);
}

export function readingBlocks(session) {
  return session.awaitingReply ? [] : session.turns.at(-1)?.blocks ?? session.intro;
}
