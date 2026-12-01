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
