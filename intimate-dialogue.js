import { readFile } from 'node:fs/promises';

const heading = /^(?:■?カテゴリ|#\s+)([A-L])(?:[:：]|「)(.+?)」?$/u;
const phases = [
  { cue: /行為(?:が終わ|の後)|(?:セックス|性交)の後/u, groups: ['E', 'G', 'H'] },
  { cue: /絶頂|[いイ]きそう|[いイ]っちゃ|達しそう/u, groups: ['K', 'E', 'L'] },
  { cue: /セックス(?:を)?(?:始め|する|した)|(?:性行為|性交)(?:の最中|を始め|をする|をした)/u,
    groups: ['D', 'J', 'F'] },
  { cue: /(?:焦ら|じら).{0,12}(?:触|愛撫|キス)/u, groups: ['C', 'I', 'L'] },
  { cue: /キス(?:を)?(?:して|した|する|しよう)|口[づ付]け|唇(?:を重ね|が触れ)|愛撫/u,
    groups: ['B', 'I', 'H'] },
  { cue: /抱かれたい|抱いて(?:ほしい|ください)|ベッドに(?:行こ|おいで)|今夜(?:は)?一緒に寝/u, groups: ['A', 'F', 'G'] },
];
const continuation = /^(?:(?:もっと|もう(?:一度|少し|ちょっと)(?:だけ)?|そのまま|続けて|ゆっくり|動こうか|いいよ|気持ちいい)[\s…。！？.!?*]*$|(?:そっと)?(?:腰を動か|動きを続け|触り続け)|焦ら|じら|余韻|事後|挿入|自分で入れ|シャツを(?:捲|まく))/u;

export function parseIntimateDialogue(content) {
  const sections = new Map();
  let section;
  for (const raw of content.split(/\r?\n/u)) {
    const line = raw.trim();
    const header = line.match(heading);
    if (header) {
      const [, id, label] = header;
      section = { label, lines: [] };
      sections.set(id, section);
    } else if (section && line && !line.startsWith('#')) {
      section.lines.push(line);
    }
  }
  return sections;
}

export async function loadIntimateDialogue(path) {
  try {
    return parseIntimateDialogue(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  }
}

const textOf = blocks => blocks.map(block => block.text.trim()).join(' ').normalize('NFKC');
const phaseFor = text => phases.find(({ cue }) => cue.test(text))?.groups;

function continuationPhase(text) {
  if (/^(?:余韻|事後)/u.test(text)) return ['E', 'G', 'H'];
  if (/^(?:焦ら|じら)/u.test(text)) return ['C', 'I', 'L'];
  if (/^(?:挿入|自分で入れ)/u.test(text)) return ['D', 'J', 'F'];
}

function sceneGroups(input, turns, scene, moved) {
  const current = textOf(input);
  const direct = phaseFor(current);
  if (direct) return direct;
  if (moved || !continuation.test(current)) return [];
  let phase = continuationPhase(current);
  for (let index = turns.length - 1; index >= 0; index--) {
    const previous = turns[index];
    if (previous.scene?.place !== scene.place) break;
    const actors = previous.scene.participants ?? [previous.scene.companion];
    if (!actors.some(id => scene.participants.includes(id))) break;
    const earlier = textOf(previous.input);
    const groups = phaseFor(earlier);
    if (groups) return phase ?? groups;
    if (!continuation.test(earlier)) break;
    phase ??= continuationPhase(earlier);
  }
  return [];
}

export function selectIntimateDialogue(sections, input, turns, scene, moved) {
  if (!sections?.size || !scene.participants.length) return [];
  return sceneGroups(input, turns, scene, moved).flatMap((id, offset) => {
    const section = sections.get(id);
    if (!section?.lines.length) return [];
    const index = (turns.length + offset * 11) % section.lines.length;
    return [{ phase: section.label, text: section.lines[index] }];
  });
}
