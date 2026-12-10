import { expressionId } from './expressions.js';
import { cast, characterCues, DEFAULT_COMPANION, PROTAGONIST } from './characters.js';

const normalize = value => typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';
const speechKinds = new Set(['speech', 'dialogue', '台詞', 'セリフ']);
const narrationKinds = new Set(['narration', 'narrative', '地の文', '描写']);

export class ReplyFormatError extends Error {}
export const replyBlockLimit = 12;

export function recoverReplyBlocks(content) {
  const text = typeof content === 'string' ? content.trim().replace(/^<think>[\s\S]*?<\/think>\s*/u, '') : '';
  const start = !text.startsWith('<think>') && /(?:^|[,{])\s*"blocks"\s*:\s*\[/u.exec(text);
  if (!start) return [];
  const blocks = [];
  let depth = 0, opening, quoted = false, escaped = false;
  for (let i = start.index + start[0].length; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ']' && !depth) break;
    else if (char === '{') {
      if (!depth) opening = i;
      depth++;
    } else if (char === '}' && depth && --depth === 0) {
      try {
        blocks.push(JSON.parse(text.slice(opening, i + 1)));
      } catch {
        // An invalid block is skipped without discarding complete neighbors.
      }
      if (blocks.length === replyBlockLimit) break;
    }
  }
  return blocks;
}

export function resolveSpeaker(value, participants, roster) {
  const label = normalize(value);
  if (!label) return undefined;
  const exactId = participants.find(id => normalize(id) === label);
  const names = participants.filter(id => normalize(roster[id]?.name) === label);
  return exactId ?? (names.length === 1 ? names[0] : undefined);
}

function readBlock(block, present, roster, index, allowProtagonist) {
  const content = block?.text ?? block?.content;
  const text = typeof content === 'string' ? content.trim() : '';
  const position = `返信の${index + 1}ブロック目`;
  if (!text || text.length > 1200) throw new ReplyFormatError(`${position}に有効な text がありません。`);
  const kindValue = block.kind ?? block.type;
  const kind = normalize(kindValue);
  const expression = expressionId(block.expression);
  if (narrationKinds.has(kind)) {
    const actor = expression && resolveSpeaker(block.speaker, [...present, PROTAGONIST], roster);
    return { kind: 'narration', text, ...(actor && { expression, expressionActor: actor }) };
  }

  const prefix = text.match(/^([^:：\n「]{1,60})[:：]\s*([\s\S]+)$|^\*\*([^*\n]{1,60})\*\*\s*([\s\S]+)$|^([^「\n]{1,60})「([^「」]+)」$/u);
  const named = prefix && resolveSpeaker(prefix[1] ?? prefix[3] ?? prefix[5], Object.keys(roster), roster);
  const label = block.speaker ?? block.name;
  const hasLabel = label != null && (typeof label !== 'string' || normalize(label) !== '');
  if (!speechKinds.has(kind) && !(kindValue == null && (hasLabel || named))) {
    throw new ReplyFormatError(`${position}の kind は speech または narration にしてください。`);
  }
  const allowed = allowProtagonist ? [...present, PROTAGONIST] : present;
  const speaker = hasLabel ? resolveSpeaker(label, allowed, roster)
    : named ? (allowed.includes(named) ? named : undefined) : present.length === 1 ? present[0] : undefined;
  if (!speaker || (named && named !== speaker)) {
    throw new ReplyFormatError(`${position}の話者を確認できません。台詞の speaker は発言時にその場にいる人物の ID を指定してください。`);
  }
  return { kind: 'speech', speaker, text: named ? (prefix[2] ?? prefix[4] ?? prefix[6]).trim() : text, ...(expression && { expression }) };
}

export function validateBlocks(reply, participants = [DEFAULT_COMPANION], roster = cast, maxBlocks = replyBlockLimit,
  { partial = false, visitors = [], scene, allowProtagonist = false } = {}) {
  if (!Array.isArray(reply?.blocks) || (!partial && (reply.blocks.length < 1 || reply.blocks.length > maxBlocks))) {
    throw new ReplyFormatError(`返信の blocks を1〜${maxBlocks}件にしてください。`);
  }
  const present = [...participants];
  const visitorCast = Object.fromEntries(visitors.map(id => [id, roster[id]]));
  const blocks = [];
  let joined = false;
  for (const [index, item] of reply.blocks.slice(0, maxBlocks).entries()) {
    let block;
    try {
      block = readBlock(item, present, roster, index, allowProtagonist);
    } catch (error) {
      if (!partial || !(error instanceof ReplyFormatError)) throw error;
      continue;
    }
    if (block.kind === 'narration' && visitors.length && !joined) {
      const arrivals = new Set([...characterCues(scene, [block], visitorCast, { allowSpeaking: false })]
        .filter(cue => cue.action === 'enter').map(cue => cue.id));
      if (arrivals.size === 1) {
        const [id] = arrivals;
        block.arrival = id;
        present.push(id);
        joined = true;
      }
    }
    blocks.push(block);
  }
  return blocks;
}
