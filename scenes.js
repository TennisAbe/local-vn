import { cast, characterCues, characterProfile, companionFor, entranceName, PROTAGONIST } from './characters.js';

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

export function moveScene(scene, place, roster) {
  if (scene.place === place) return scene;
  const participants = scene.participants.filter(id => !roster[id]?.homePlace || roster[id].homePlace === place);
  return sceneWithParticipants({ ...scene, place, participants }, roster);
}

const placeNames = [...aliases.keys()].sort((a, b) => b.length - a.length).map(RegExp.escape).join('|');
const travel = '(?:へ|に)(?:着(?:いた|いて|く)|到着(?:した|する)|移動(?:した|する|し)?|移っ(?:た|てきた)|戻(?:った|る)|入(?:った|る)|行(?:った|く)|来た|向かった|変わ(?:った|る))(?=$|[、,])';
const movement = new RegExp(`^(${placeNames})${travel}`, 'u');
const sceneCut = new RegExp(`^場面転換[:、]?(${placeNames})$`, 'u');
const newMovement = new RegExp(`^([^、,:]{1,40}?)${travel}`, 'u');
const newSceneCut = /^場面転換[:,、]([^、,:]{1,40})$/u;
const relativePlace = /^(?:どこ(?:か)?|そこ(?:ら)?|ここ(?:ら)?|こちら|そちら|あちら|あっち|こっち|外|中|部屋|先|奥|手前|上|下|向こう|近く|実家|いつもの場所|別の場所)$/u;
const beforeTravel = /^(?:(?:[^、,]{1,36}?(?:を|で|と)[^、,]{0,24}?(?:楽しんで|終えて|済ませて|食べて|飲んで|歩いて|休んで|見て|して)|(?:デート|食事|談笑|散歩|買い物|合流)して)(?:から)?(?:、|,)?(?:そのまま|それから|そして)?(?:、|,)?)+/u;
const localRoles = [
  [/服屋|衣料品店|洋服店|仕立て屋|ブティック|アパレル|服飾店/u, '店員', '売り場から歩み寄ってきた。', '用途や好みを聞き、具体的な服を一つ勧める。'],
  [/学校|学園|学院|教室|キャンパス|大学|校舎/u, '生徒', 'こちらに気づき、声をかけてきた。', '授業や校内の話題など、そこにいる生徒らしく会話を始める。'],
  [/喫茶|カフェ|レストラン|食堂|酒場|飲食店/u, '店員', '客席に近づいてきた。', '席や注文、店のおすすめなど、その場に合う案内をする。'],
  [/書店|本屋|雑貨屋|薬屋|市場|商店|売店|スーパー|百貨店/u, '店員', '売り場から歩み寄ってきた。', '探し物を聞き、その売り場に合う品を案内する。'],
  [/宿屋|旅館|ホテル/u, '受付係', '受付から声をかけてきた。', '宿泊や施設について用件を尋ねる。'],
  [/病院|診療所|医院|クリニック/u, '受付係', '窓口から声をかけてきた。', '受付の用件を丁寧に尋ねる。'],
  [/美術館|博物館|動物園|水族館/u, '案内係', '展示のそばから声をかけてきた。', '見どころや順路を一つ案内する。'],
  [/駅|空港|船着場/u, '係員', '近くの案内所から声をかけてきた。', '行き先を聞き、必要な案内をする。'],
];

function localRole(place) {
  return localRoles.find(([match]) => match.test(place));
}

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
    const namedCut = action.match(sceneCut) ?? (allowNew ? action.match(newSceneCut) : null);
    if (namedCut) {
      destination = locationFor(namedCut[1])?.name ?? namedCut[1];
      continue;
    }
    const npcMoves = Object.values(roster).some(actor => actor.name !== protagonist
      && new RegExp(`^${RegExp.escape(normalizePlace(actor.name))}[がはも]`, 'u').test(action));
    if (npcMoves || entranceName(action)) continue;
    // A prior activity in the same sentence does not form part of the destination.
    action = action.replace(beforeTravel, '');
    if (!allowNew && /[、,]/u.test(action)) continue;
    const match = action.match(movement);
    if (match) {
      destination = locationFor(match[1]).name;
    } else {
      const name = action.match(newMovement)?.[1];
      if (name && !relativePlace.test(name) && (allowNew || (localRole(name) && !/[がはもに、,]/u.test(name)))) destination = name;
    }
  }
  return destination;
}

export function prepareScene(scene, input, roster, protagonist) {
  let next = sceneWithParticipants(scene, roster);
  const addressed = new Set();
  const departed = new Set();
  for (const part of input) {
    const completedAction = !/[。.!！？?\n]/u.test(part.text.trim().replace(/[。！!]+$/u, ''));
    const destination = part.kind === 'narration' || completedAction
      ? movementIn(part.text, roster, protagonist, part.kind === 'narration') : undefined;
    if (destination) {
      next = moveScene(next, destination, roster);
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
        if (!next.companion || action !== 'enter') next.companion = id;
        departed.delete(id);
        if (action === 'address' || action === 'speak' || requiresReply) addressed.add(id);
      }
    }
  }
  return { scene: next, addressed: [...addressed], departed };
}

function recentlyDeparted(turn, scene, id) {
  return turn?.scene?.place === scene.place && turn.sceneBefore?.participants?.includes(id)
    && !turn.scene.participants?.includes(id);
}

export function quietScene(input) {
  return input.some(({ text }) => /誰もいない|誰も入れない|誰も呼ばない|二人きり|二人だけで|一人きり/u.test(text));
}

export function plannedSceneArrival(scene, turns, input, roster, departed) {
  if (quietScene(input)) return;
  const last = turns.at(-1);
  const text = input.map(part => part.text).join('\n').normalize('NFKC').toLowerCase();
  const candidates = [];
  for (const [id, character] of Object.entries(roster)) {
    if (id === PROTAGONIST || scene.participants.includes(id) || departed?.has(id) || recentlyDeparted(last, scene, id)
      || (character.homePlace && character.homePlace !== scene.place)) continue;
    const triggers = characterProfile(character).arrivalTriggers.normalize('NFKC').toLowerCase().split(/[、,;\n]+/u);
    const matches = [...new Set(triggers.map(word => word.trim()).filter(word => word && text.includes(word)))];
    if (matches.length) candidates.push({
      id, matches,
      named: text.includes(character.name.normalize('NFKC').toLowerCase()),
      longest: Math.max(...matches.map(word => word.length)),
    });
  }
  if (candidates.length) {
    const compare = (a, b) => Number(b.named) - Number(a.named)
      || b.matches.length - a.matches.length || b.longest - a.longest;
    candidates.sort(compare);
    const tied = candidates.filter(entry => compare(entry, candidates[0]) === 0);
    const { id, matches } = tied[turns.length % tied.length];
    return { id, reason: `入力に「${matches.join('、')}」が含まれている。` };
  }
  if (last?.scene?.place === scene.place || /(?:自室|寝室|私室|自宅)$/u.test(scene.place)) return;
  const role = localRole(scene.place);
  if (!role) return;
  const [, job, cue, reason] = role;
  const name = `${scene.place}の${job}`;
  const id = Object.entries(roster).find(([id, character]) => id !== PROTAGONIST && character.name === name)?.[0];
  if (id && (scene.participants.includes(id) || departed?.has(id))) return;
  return { id, name, cue: 'が' + cue, reason };
}

export function sceneVisitors(scene, turns, input, roster, departed) {
  const previous = turns.at(-1);
  if (scene.participants.length >= 3 || previous?.blocks.some(block => block.arrival) || quietScene(input)) return [];
  const location = locationFor(scene.place);
  const text = input.map(part => part.text).join('\n').normalize('NFKC');
  const mentioned = Object.entries(roster).filter(([, character]) => text.includes(character.name.normalize('NFKC'))).map(([id]) => id);
  const eligible = id => id !== PROTAGONIST && Object.hasOwn(roster, id) && !recentlyDeparted(previous, scene, id)
    && !scene.participants.includes(id) && !departed?.has(id)
    && (!roster[id].homePlace || roster[id].homePlace === scene.place);
  const preferred = [...new Set([...mentioned, ...(location?.visitors ?? [])])].filter(eligible);
  if (location?.owner) return [...new Set([location.owner, ...preferred])].filter(eligible).slice(0, 3);
  const settled = turns.length >= 2 && turns.slice(-2).every(turn => turn.scene?.place === scene.place);
  if (!settled) return preferred.slice(0, 3);
  const regulars = Object.keys(roster).filter(id => eligible(id) && !roster[id].generated && !preferred.includes(id));
  if (!regulars.length) return preferred.slice(0, 3);
  const offset = turns.length % regulars.length;
  return [...preferred.slice(0, 2), ...regulars.slice(offset), ...regulars.slice(0, offset)].slice(0, 3);
}

export function readingBlocks(session) {
  return session.awaitingReply ? [] : session.turns.at(-1)?.blocks ?? session.intro;
}
