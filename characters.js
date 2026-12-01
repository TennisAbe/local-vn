import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const PROTAGONIST = 'protagonist';
export const DEFAULT_COMPANION = 'shuka';

export const cast = {
  [PROTAGONIST]: { name: 'ミカド' },
  [DEFAULT_COMPANION]: {
    name: 'シュカ',
    profile: '一人称は「わらわ」。主人公のミカドを「若様」と呼ぶ。',
  },
};

export function companionFor(scene, roster = cast) {
  const id = scene?.companion;
  return id && id !== PROTAGONIST && Object.hasOwn(roster, id) ? id : DEFAULT_COMPANION;
}

export function companionAfterEntrance(scene, input, roster = cast) {
  const location = scene?.place ? '|' + RegExp.escape(scene.place) : '';
  const approach = `(?:(?:ここ|そこ|その場|部屋|室内|書庫|廊下|入口|戸口${location})(?:に|へ|から)|(?:扉|ドア)を開けて)*`;
  const arrival = '(?:現れ(?:た|る)|姿を(?:現した|見せた|現す|見せる)|入って(?:きた|来た|くる|来る)|入室(?:した|する)|やって(?:きた|来た|くる|来る)|来(?:た|る)|登場(?:した|する))';
  const end = '(?=$|[、。！!…\\s]|ので|から|けれど)';
  const entrances = Object.entries(roster).filter(([id]) => id !== PROTAGONIST).map(([id, { name }]) =>
    [id, new RegExp(RegExp.escape(name) + '(?:が|は|も)\\s*' + approach + arrival + end, 'g')]
  );
  let companion = companionFor(scene, roster);
  for (const part of input) {
    if (part.kind !== 'narration') continue;
    const narration = part.text.replace(/「[^」]*」|『[^』]*』/g, '');
    let last = -1;
    for (const [id, pattern] of entrances) {
      const match = [...narration.matchAll(pattern)].at(-1);
      if (match && match.index >= last) {
        last = match.index;
        companion = id;
      }
    }
  }
  return companion;
}

export async function loadCast(directory) {
  let records;
  try {
    records = JSON.parse(await readFile(join(directory, 'characters.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return cast;
    throw error;
  }
  const roster = { ...cast };
  for (const { ref, name, world, profile } of records) {
    if (!/^C\d{6}$/.test(ref) || typeof name !== 'string' || !name.trim()) {
      throw new Error('立ち絵の登録データを読み込めません。もう一度インポートしてください。');
    }
    const id = ref === 'C000161' ? PROTAGONIST : ref === 'C000145' ? DEFAULT_COMPANION : ref;
    roster[id] = {
      name, world, ref, portrait: `/portraits/${ref}.png`,
      profile: [cast[id]?.profile, profile].filter(Boolean).join('\n'),
    };
  }
  return roster;
}
