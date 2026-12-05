import { DEFAULT_COMPANION, PROTAGONIST } from './characters.js';

export const recentTurnCount = 6;
export const memoryNoteLimit = 1200;
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });
const normalize = text => text.normalize('NFKC').toLowerCase();
const important = /約束|待ち合わせ|預け|受け取|渡す|引き渡|借り|見つけ|手に入れ|壊し|なくし|取り消|決めた|明[日朝晩]|今[晩夜]|打ち明け|秘密|鍵|行方|名前は/u;

function actorIds(turn) {
  return turn.scene?.participants ?? [turn.scene?.companion ?? DEFAULT_COMPANION];
}

function compact(blocks, label, include = () => true) {
  return (blocks ?? []).filter(block => typeof block.text === 'string' && include(block))
    .map(block => `${label(block)} ${block.text.trim().replace(/\s+/gu, ' ')}`);
}

function words(text) {
  const normalized = normalize(text);
  const terms = new Set();
  for (const { segment, isWordLike } of segmenter.segment(normalized)) {
    if (isWordLike && (/[\p{Script=Han}\p{Script=Katakana}\p{Script=Latin}]/u.test(segment) && segment.length >= 2
      || /^[本鍵剣薬手紙]$/u.test(segment))) terms.add(segment);
  }
  // Fictional names are sometimes split into separate kanji by the word segmenter.
  for (const match of normalized.matchAll(/\p{Script=Han}{2,12}/gu)) terms.add(match[0]);
  return [...terms].sort((a, b) => b.length - a.length).slice(0, 40);
}

function summarizeTurn(turn, index, speakerName, checks) {
  const input = compact(turn.input, block => block.kind === 'speech' ? speakerName(PROTAGONIST) : '入力の地の文');
  const reply = compact(turn.blocks, block => block.kind === 'speech' ? speakerName(block.speaker ?? turn.scene?.companion) : '地の文',
    block => !block.playerAction && !block.playerInput
      && (block.kind !== 'speech' || !checks.get(block.speaker ?? turn.scene?.companion ?? DEFAULT_COMPANION)?.(block.text)));
  return { turn: index + 1, place: turn.scene?.place, actors: actorIds(turn), lines: [...input, ...reply] };
}

function shorten(line, terms) {
  if (line.length <= 180) return line;
  const separator = line.indexOf(' ');
  const label = line.slice(0, separator + 1);
  const text = line.slice(separator + 1);
  const normalized = normalize(text);
  const hits = terms.map(term => normalized.indexOf(term)).filter(index => index >= 0);
  const keyword = hits.length ? Math.min(...hits) : text.search(important);
  const start = Math.min(Math.max(0, text.length - 145), Math.max(0, keyword - 50));
  const snippet = text.slice(start, start + 145);
  return label + (start ? '…' : '') + snippet + (start + snippet.length < text.length ? '…' : '');
}

function excerpt({ turn, place, lines }, terms) {
  const ranked = lines.map((line, index) => {
    const normalized = normalize(line);
    const score = terms.reduce((sum, term) => sum + Number(normalized.includes(term)) * 2, Number(important.test(line)));
    return { line, index, score };
  });
  return {
    turn, place, excerpts: ranked.sort((a, b) => b.score - a.score).slice(0, 3)
      .sort((a, b) => a.index - b.index).map(({ line }) => shorten(line, terms)),
  };
}

export function recallStory(session, turns, input, roster, checks, omittedRecent) {
  const protagonist = session.protagonist ?? roster[PROTAGONIST]?.name ?? '主人公';
  const speakerName = id => id === PROTAGONIST ? protagonist : roster[id]?.name ?? '話者';
  const terms = words(input.map(block => block.text).join(' ')).filter(term => term !== normalize(protagonist));
  const recentStart = Math.max(0, turns.length - recentTurnCount);
  const { place, participants } = session.scene;
  const priorScenes = [];
  const related = [];
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = summarizeTurn(turns[index], index, speakerName, checks);
    if (!turn.lines.length) continue;
    const sharesActors = turn.actors.some(id => participants.includes(id));
    if (index >= recentStart) {
      if (priorScenes.length < 2 && ((turn.place && turn.place !== place) || !sharesActors || omittedRecent.has(index))) {
        priorScenes.push(turn);
      }
      continue;
    }
    const text = normalize([turn.place, ...turn.actors.map(speakerName), ...turn.lines].join(' '));
    const matches = terms.filter(term => text.includes(term)).length;
    const samePlace = Boolean(place && turn.place === place);
    const durable = turn.lines.some(line => important.test(line));
    if (matches || (durable && (sharesActors || samePlace))) {
      related.push({ turn, score: matches * 4 + Number(sharesActors) + Number(samePlace) + Number(durable) });
    }
  }
  if (turns.length) {
    const lines = compact(session.intro, block => block.name ?? (block.kind === 'speech' ? speakerName(block.speaker) : '地の文'));
    for (let index = 0; index < lines.length; index += 3) {
      const excerpt = lines.slice(index, index + 3);
      const text = normalize(excerpt.join(' '));
      const matches = terms.filter(term => text.includes(term)).length;
      if (matches) related.push({ turn: { turn: 'プロローグ', lines: excerpt }, score: matches * 4 });
    }
  }
  const older = related.sort((a, b) => b.score - a.score).slice(0, 3).map(({ turn }) => excerpt(turn, terms));
  const nearby = priorScenes.reverse().map(turn => excerpt(turn, terms));
  return [...older.sort((a, b) => (Number(a.turn) || 0) - (Number(b.turn) || 0)), ...nearby];
}
