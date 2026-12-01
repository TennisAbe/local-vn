import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const PROTAGONIST = 'protagonist';
export const DEFAULT_COMPANION = 'shuka';

export const profileFields = {
  pronoun: { label: '一人称', max: 40, context: 40 },
  address: { label: '主人公の呼び方', max: 60, context: 60 },
  voice: { label: '口調・台詞例', max: 1200, context: 330 },
  personality: { label: '性格', max: 1200, context: 230 },
  background: { label: '基本設定', max: 1200, context: 260 },
  relationship: { label: 'ミカドとの関係', max: 1200, context: 220 },
};

export function characterProfile(character) {
  const defaults = typeof character.profile === 'object' && character.profile !== null ? character.profile : {};
  return Object.fromEntries(Object.entries(profileFields).map(([field, { max }]) =>
    [field, typeof defaults[field] === 'string' ? defaults[field].slice(0, max) : '']
  ));
}

export function characterPrompt(character) {
  return Object.entries(characterProfile(character)).flatMap(([field, value]) => {
    const { label, context } = profileFields[field];
    return value ? [`${label}：${value.slice(0, context)}`] : [];
  }).join('\n');
}

const firstPersonForms = 'わたくし/ワタクシ/わたし/ワタシ/あたし/アタシ/あーし/アーシ/ぼく/ボク/俺様/おれ/オレ/俺/僕/私/わらわ/妾/わっち/拙者/わし/儂/我輩/吾輩'.split('/');

function configuredForms(value) {
  return new Set(value.normalize('NFKC').split(/[\n,、/|()「」『』・]+/u).map(form => form.trim()).filter(Boolean));
}

export function dialogueCheck(character, protagonist) {
  const profile = characterProfile(character);
  const allowed = configuredForms(profile.pronoun);
  const addresses = configuredForms(profile.address);
  const name = RegExp.escape(character.name.normalize('NFKC'));
  const otherForms = firstPersonForms.filter(word => !allowed.has(word));
  const pronoun = allowed.size && otherForms.length && new RegExp(
    '(?<![\\p{Script=Han}\\p{Script=Katakana}])(?:' + otherForms.join('|') + ')(?=$|[\\s\\p{P}]|たち|達|ら|は|が|の|を|に|も|と|へ|だ|で|じゃ|から|なら|だけ|さえ)', 'u'
  );
  const selfName = allowed.size && !allowed.has(character.name.normalize('NFKC'))
    && new RegExp(name + '(?:って(?![呼よ])|は|が|の|を|も|なら)', 'u');
  const otherAddress = addresses.size && !addresses.has(protagonist.normalize('NFKC'))
    && new RegExp('(?:^|[。!?…])\\s*' + RegExp.escape(protagonist.normalize('NFKC')) + '(?=[、,!？?]|$)', 'u');

  return text => {
    const ownWords = text.normalize('NFKC').trim()
      .replace(/^(?:「([^」]*)」|『([^』]*)』)$/u, (_, outer, inner) => outer ?? inner)
      .replace(/「[^」]*」|『[^』]*』/gu, ' ');
    const found = pronoun && ownWords.match(pronoun);
    if (found) return `一人称「${found[0]}」を設定の「${profile.pronoun}」に合わせてください。`;
    if (selfName && selfName.test(ownWords)) return `自分を「${character.name}」と第三者のように呼ばず、設定の一人称「${profile.pronoun}」で話してください。`;
    if (otherAddress && otherAddress.test(ownWords)) return `主人公への呼びかけは設定の「${profile.address}」を使ってください。`;
    return '';
  };
}

export const cast = {
  [PROTAGONIST]: { name: 'ミカド' },
  [DEFAULT_COMPANION]: {
    name: 'シュカ',
    profile: { pronoun: 'わらわ', address: '若様', voice: '古風で落ち着いた口調。「来たか、若様。」' },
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
    // Older imports stored the two voice fields together as text.
    const importedProfile = typeof profile === 'string' ? {
      voice: profile.match(/(?:^|\n)口調：([\s\S]*?)(?=\n一人称：|$)/)?.[1],
      pronoun: profile.match(/(?:^|\n)一人称：([^\n]+)/)?.[1],
    } : profile;
    const settings = { ...cast[id]?.profile, ...Object.fromEntries(Object.entries(importedProfile ?? {}).filter(([, value]) => value)) };
    if (!settings.address) {
      const address = [settings.voice, settings.relationship].join('\n')
        .match(/ミカド(?:のこと)?(?:を|は)\s*(?:「([^」\n]{1,30})」|([^\s、。]{1,24}?))と呼(?:ぶ|び|ん)/u);
      if (address) settings.address = address[1] ?? address[2];
    }
    roster[id] = {
      name, world, ref, portrait: `/portraits/${ref}.png`,
      profile: settings,
    };
  }
  return roster;
}
