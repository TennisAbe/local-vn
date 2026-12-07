import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonCharacters } from './character-canon.js';

export const PROTAGONIST = 'protagonist';
export const DEFAULT_COMPANION = 'shuka';

const nameList = (part, separator) => `${part}(?:[ \\t]*(?:${separator})[ \\t]*${part})*`;
const explicitSeparator = '、|,|および|及び';
const namedPart = '(?:謎の|見知らぬ|知らない|怪しい|一人の|旅の)?[\\p{Script=Katakana}\\p{Script=Han}A-Za-z\\p{N}・ー]{2,25}';
const nameShape = new RegExp(`^(?:${namedPart})$`, 'u');
const katakanaName = /^[\p{Script=Katakana}・ー]{2,25}$/u;
const groupSeparator = new RegExp(`\\s*(?:と|${explicitSeparator})\\s*`, 'gu');
const nameHead = '[\\p{L}\\p{N}・ー、, \\t]{1,80}?';
const namedEntrance = new RegExp(
  `^(?:そこに|そこへ|それから|そして|すると|その時|突然)*(?:[、,]\\s*)?(?<name>${nameList(namedPart, 'と|' + explicitSeparator)})(?:が|は)\\s*(?:[^\\p{P}\\n]{1,20}(?:から|に|へ|を開けて))?(?:現れ(?:た|る)|姿を(?:現した|見せた)|登場(?:した|する)|入って(?:きた|来た|くる)|入室した|やって(?:きた|来た|くる)|来た)(?=$|[、,\\s]|ので|けれど)`, 'u',
);
const entranceCommand = new RegExp(`^(?<name>${nameHead})(?:[ \\t]*(?:が|は))?[ \\t]*登場[。!]*$`, 'u');
const contactActor = '^(?:(?:ミカド|主人公|俺|僕|私)[はが]|(?:すると|そこへ|そこに|突然)|(?:廊下|入口|路地|店内|校門|道端|通り|校内|駅前)で)*';
const passiveContact = 'に(?:絡まれ|声を(?:かけ|掛け)られ|話しかけられ|呼び止められ)(?:た|る)';
const spokenContact = '(?:声を(?:かけ|掛け)|話しかけ|呼び止め)(?:た|る|て(?:きた|来た|くる|来る))';
const activeContact = `[がは](?:ミカドに|主人公に|こちらに|俺に|僕に|私に)?(?:${spokenContact}|近づい(?:た|てきた|て来た)|近づいて(?:くる|来る))`;
const encounter = new RegExp(`${contactActor}(?<name>${nameHead})(?:${passiveContact}|${activeContact})(?=$|\\s|ので|けれど)`, 'u');
const arrivalPurpose = '(?:(?:邪魔|妨害|乱入|合流|相談|挨拶|報告)し|会い|逢い|迎え|呼び|誘い|探し|訪ね|助け|止め|話し|聞き|見|伝え|知らせ|連れ戻し)';
const purposefulEntrance = new RegExp(
  `${contactActor}(?<name>${nameHead})[がはも]\\s*(?:[^\\p{P}\\n]{1,24}?(?:を|と|へ|に))?${arrivalPurpose}に(?:来た|来る|きた|くる|やって(?:きた|くる|来た|来る))(?=$|\\s|ので|けれど)`, 'u',
);
export const affiliatedRoles = ['配下', '部下', '手下', '従者', '使者', '側近'];
const incidentalEntrance = new RegExp(
  `${contactActor}(?:[、,]\\s*)?(?<name>(?:(?<owner>[\\p{L}\\p{N}・ー]{1,30})の)?(?<role>${affiliatedRoles.join('|')}))[がはも]\\s*(?:[^\\p{P}\\n]{1,20}?(?:から|より))?(?:現れ(?:た|る|(?=[、,]))|姿を(?:現した|見せた)|やって(?:きた|くる|来た|来る)|入って(?:きた|くる|来た|来る)|登場(?:した|する)?)(?=$|[、,\\s]|ので|けれど)`, 'u',
);

export function affiliatedEntrance(text, roster, owners = Object.keys(roster)) {
  const clauses = text.normalize('NFKC').replace(/「[^」]*」|『[^』]*』/gu, '□').split(/[。.!?\n]/u);
  for (const clause of clauses) {
    const { owner, role } = clause.trim().match(incidentalEntrance)?.groups ?? {};
    if (!owner) continue;
    const ownerId = owners.find(id => id !== PROTAGONIST && roster[id]?.name.normalize('NFKC') === owner);
    if (ownerId) return { ownerId, ownerName: roster[ownerId].name, role };
  }
}

function readEntrance(text) {
  const line = text.normalize('NFKC').trim();
  const declared = line.match(/^新キャラ:\s*([\p{L}\p{N}・ー]{1,30})$/u)?.[1];
  if (declared) return { name: declared, literal: true };
  const incidental = line.match(incidentalEntrance)?.groups.name;
  if (incidental) return { name: incidental, incidental: true };
  const direct = line.match(entranceCommand)?.groups.name;
  if (direct) return { name: direct.trim(), requiresReply: true };
  for (const clause of [line, ...line.split(/[、,]/u)]) {
    const part = clause.trim();
    const command = (part.match(encounter) ?? part.match(purposefulEntrance))?.groups.name;
    if (command) return { name: command.trim(), requiresReply: true };
  }
  const name = line.match(namedEntrance)?.groups.name;
  if (name) return { name };
}

export function entranceName(text) {
  return readEntrance(text)?.name;
}

function splitEntranceSubject(subject, roster, place) {
  const memo = new Map();
  function split(text) {
    if (memo.has(text)) return memo.get(text);
    const character = entranceActor(text, roster, place)?.[1];
    if ((character && !character.generated) || nameShape.test(text)) return [text];
    for (const separator of text.matchAll(/\s*と\s*/gu)) {
      const left = text.slice(0, separator.index).trim();
      const right = text.slice(separator.index + separator[0].length).trim();
      if (!left || !right || (!nameShape.test(left) && !entranceActor(left, roster, place))) continue;
      const rest = split(right);
      if (rest) {
        const group = [left, ...rest];
        memo.set(text, group);
        return group;
      }
    }
    const fallback = character ? [text] : null;
    memo.set(text, fallback);
    return fallback;
  }
  const members = subject.split(new RegExp(explicitSeparator, 'u')).map(part => part.trim());
  // Unrecognized comma-delimited prefixes can be narration leading into the event.
  return members.flatMap((member, index) => {
    const names = split(member) ?? [member];
    return index === members.length - 1 || names.every(name => katakanaName.test(name) || entranceActor(name, roster, place)) ? names : [];
  });
}

export function* entranceNames(narration, roster = cast, place) {
  for (const match of narration.normalize('NFKC').replace(/「[^」]*」|『[^』]*』/gu, '□').matchAll(/[^。.!?\n]+/gu)) {
    const entrance = readEntrance(match[0]);
    if (!entrance) continue;
    if (entrance.incidental && !entranceActor(entrance.name, roster, place)) continue;
    const names = entrance.literal ? [entrance.name] : splitEntranceSubject(entrance.name, roster, place);
    for (const name of names) {
      yield names.length > 1 ? { name, index: match.index, group: entrance.name, requiresReply: true }
        : { name, index: match.index, requiresReply: entrance.requiresReply };
    }
  }
}

export const profileFields = {
  pronoun: { label: '一人称', max: 40, context: 40 },
  address: { label: '主人公の呼び方', max: 60, context: 60 },
  relationship: { label: 'ミカドとの関係', max: 1200, context: 420 },
  voice: { label: '口調・台詞例', max: 1200, context: 330 },
  personality: { label: '性格', max: 1200, context: 230 },
  background: { label: '基本設定', max: 1200, context: 260 },
  arrivalTriggers: { label: '登場トリガー', max: 240 },
};

export function characterProfile(character) {
  const defaults = typeof character.profile === 'object' && character.profile !== null ? character.profile : {};
  return Object.fromEntries(Object.entries(profileFields).map(([field, { max }]) =>
    [field, typeof defaults[field] === 'string' ? defaults[field].slice(0, max) : '']
  ));
}

export function characterPrompt(character) {
  const affiliation = character.affiliation;
  const fields = Object.entries(characterProfile(character)).flatMap(([field, value]) => {
    const { label, context } = profileFields[field];
    return value && context ? [`${label}：${value.slice(0, context)}`] : [];
  });
  if (affiliation) fields.unshift(`所属：${affiliation.ownerName}の${affiliation.role}`);
  return fields.join('\n');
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
  const selfAddress = new RegExp(`(?:^|[。.!?…\\n])\\s*(${name}(?:様|さま|さん|殿|どの|ちゃん|くん|君|氏|先生|閣下|陛下|殿下|卿))(?=$|[、,。.!?…:：])`, 'u');
  const otherAddress = addresses.size && !addresses.has(protagonist.normalize('NFKC'))
    && new RegExp('(?:^|[。!?…])\\s*' + RegExp.escape(protagonist.normalize('NFKC')) + '(?=[、,!？?]|$)', 'u');

  return text => {
    const ownWords = text.normalize('NFKC').trim()
      .replace(/^(?:「([^」]*)」|『([^』]*)』)$/u, (_, outer, inner) => outer ?? inner)
      .replace(/「[^」]*」|『[^』]*』/gu, ' ');
    const addressedSelf = ownWords.match(selfAddress);
    if (addressedSelf) return `「${addressedSelf[1]}」は話者本人への呼びかけです。実際の話者の ID を使い、未登録の人物が話した内容は地の文で間接的に伝えてください。`;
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

export function entranceActor(name, roster, place) {
  const key = name.normalize('NFKC').toLowerCase();
  return Object.entries(roster).find(([id, character]) => {
    if (id === PROTAGONIST) return false;
    const actor = character.name.normalize('NFKC').toLowerCase();
    return actor === key || (place && character.homePlace === place
      && actor === (place + 'の' + name).normalize('NFKC').toLowerCase());
  });
}

function groupKey(name) {
  return name.normalize('NFKC').replace(groupSeparator, 'と').toLowerCase();
}

function leadingCharacter(line, names) {
  const actor = names.find(({ name }) => line.startsWith(name));
  if (!actor) return;
  const rest = line.slice(actor.name.length).replace(/^(?:さん|さま|様|ちゃん|くん|君|殿)/u, '').trimStart();
  return { id: actor.id, rest };
}

function* addressedCharacters(text, names, present) {
  const speech = text.trim().replace(/^「([^「」]*)」$|^『([^『』]*)』$/u, (_, outer, inner) => outer ?? inner);
  const greeting = /^(?:おはよ(?:う)?|こんにちは|こんばんは|おやすみ|ありがとう|お疲れさま|やあ|ねえ|ねぇ|なあ|おい)[、,\s]*/u;
  const prompt = /^(?:おはよ|こんにち[はわ]|こんばん[はわ]|おやすみ|おかえり|お疲れ|ありがとう|久しぶり|やあ|よう$|どうした|どう思う|なにして|何して|元気|大丈夫|こっち|待って|聞いて|話そう|来て|起きて|いる$)/u;
  const personalQuestion = /^は[、,\s]*(?:(?:今|さっき|最近)[、,\s]*)?(?:何|なに)(?:を|が|に)?(?:読|書|見|食|飲|作|探|選|考|し(?:て|た)|やって)/u;
  for (const sentence of speech.replace(/「[^」]*」|『[^』]*』/gu, '□').split(/[。.!?\n]+/u)) {
    const line = sentence.trim();
    const salutation = line.match(greeting);
    let match = leadingCharacter(line.slice(salutation?.[0].length ?? 0), names);
    while (match) {
      const { id, rest } = match;
      const separator = salutation && rest.match(/^(?:も(?=$|[、,]))?(?:(?:[、,]\s*)?(?:それに|あと(?:は)?|それから)[、,\s]*|[、,]\s*|と\s*)/u);
      const next = separator && leadingCharacter(rest.slice(separator[0].length), names);
      if (rest === '' || /^[、,:]/u.test(rest) || prompt.test(rest) || next || (salutation && rest === 'も')
        || (present.has(id) && personalQuestion.test(rest))) {
        yield id;
      }
      match = next;
    }
  }
}

export function* characterCues(scene, input, roster = cast, { allowSpeaking = true } = {}) {
  const location = scene?.place ? '|' + RegExp.escape(scene.place.normalize('NFKC')) : '';
  const approach = `(?:(?:ここ|そこ|その場|部屋|室内|書庫|廊下|入口|戸口${location})(?:に|へ|から)|(?:扉|ドア)を開けて)*`;
  const carrying = '(?:[^。.!?、,\\n]{1,24}を(?:手に|持って|抱えて|携えて)\\s*)?';
  const speaking = '(?:(?:[^。.!?、,\n]{1,18}ながら|小声で|静かに|ぽつりと)[、,\\s]*)?(?:口を開(?:いた|く)|話しかけ(?:た|る|てきた|てくる)|言(?:った|う)|答え(?:た|る)|尋ね(?:た|る)|返事を(?:した|する)|(?:つぶや|呟)(?:いた|く))';
  const cue = '(?:現れ(?:た|る)|姿を(?:現した|見せた|現す|見せる)|入って(?:きた|来た|くる|来る)|入室(?:した|する)|やって(?:きた|来た|くる|来る)|来(?:た|る)|登場(?:した|する))';
  const end = '(?=$|[、。.!\\s]|ので|から|けれど)';
  const names = Object.entries(roster).filter(([id]) => id !== PROTAGONIST).map(([id, character]) => {
    const name = character.name.normalize('NFKC');
    const subject = RegExp.escape(name) + '(?:が|は|も)\\s*';
    const leave = '(?:(?:その場|部屋|食堂|書庫' + location + ')(?:を|から))?(?:出(?:た|る|ていった|て行った)|(?:立ち)?去(?:った|る)|退室(?:した|する))';
    return { id, name, entrance: new RegExp(subject + carrying + approach + cue + end, 'g'),
      speech: new RegExp(subject + speaking + end, 'g'), departure: new RegExp(subject + leave + end, 'g') };
  }).sort((left, right) => right.name.length - left.name.length);
  const present = new Set(scene.participants ?? [scene.companion]);
  for (const { kind, text } of input) {
    const line = text.normalize('NFKC');
    if (kind === 'speech') {
      for (const id of addressedCharacters(line, names, present)) yield { id, action: 'address' };
      continue;
    }
    const narration = line.replace(/「[^」]*」|『[^』]*』/gu, ' ');
    const arrivals = allowSpeaking ? [...entranceNames(narration, roster, scene.place)] : [];
    const groups = new Map(arrivals.filter(({ group }) => group).map(({ group, index }) => [groupKey(group), index]));
    const replaced = new Map();
    if (groups.size) {
      for (const [id, character] of Object.entries(roster)) {
        if (!character.generated) continue;
        const index = groups.get(groupKey(character.name));
        if (index !== undefined) replaced.set(id, index);
      }
    }
    const cues = names.flatMap(({ id, entrance, speech, departure }) => [
      ...Array.from(narration.matchAll(entrance), match => ({ id, action: 'enter', index: match.index })),
      ...(allowSpeaking ? Array.from(narration.matchAll(speech), match => ({ id, action: 'speak', index: match.index })) : []),
      ...Array.from(narration.matchAll(departure), match => ({ id, action: 'leave', index: match.index })),
    ]).filter(cue => !replaced.has(cue.id));
    for (const [id, index] of replaced) cues.push({ id, action: 'leave', index });
    for (const { name, index, requiresReply } of arrivals) {
      const id = entranceActor(name, roster, scene.place)?.[0];
      if (id && (requiresReply || !cues.some(cue => cue.id === id && cue.action === 'enter'))) {
        cues.push({ id, action: 'enter', index, requiresReply });
      }
    }
    cues.sort((left, right) => left.index - right.index);
    for (const { id, action, requiresReply } of cues) yield { id, action, ...(requiresReply && { requiresReply }) };
  }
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
    const defaults = canonCharacters[ref];
    if (defaults) {
      const [address, titles] = defaults;
      settings.address ||= address;
      settings.arrivalTriggers ||= name + '、' + titles;
    }
    roster[id] = {
      name, world, ref, portrait: `/portraits/${ref}.png`,
      profile: settings,
    };
  }
  return roster;
}
