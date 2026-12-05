import { createHash } from 'node:crypto';
import { characterProfile, entranceNames } from './characters.js';
import { chatModel, parseChatAnswer, requestChat } from './chat.js';
import { requestImage } from './deepinfra.js';
import { normalizePortrait } from './portrait-image.js';

const normalize = name => name.normalize('NFKC').trim();
const nameKey = name => normalize(name).toLowerCase();
const anonymous = /^(?:誰か|人影|人物|全員|一同|皆|一行|声|影|扉|敵|客)$/u;

export function newCharacterNames(input, roster, protagonist) {
  const known = new Map(Object.values(roster).map(character => [nameKey(character.name), character]));
  const picked = new Set([nameKey(protagonist)]);
  const found = new Set();
  for (const part of input) {
    if (part.kind !== 'narration') continue;
    for (const { name } of entranceNames(part.text)) {
      const key = nameKey(name);
      const character = known.get(key);
      if (anonymous.test(name) || picked.has(key) || (character && (!character.generated || character.portrait))) continue;
      found.add(character?.name ?? name);
      picked.add(key);
    }
  }
  return [...found];
}

export function createWorldAssets(db, imageApiKey) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS world_assets (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      record TEXT NOT NULL,
      image BLOB,
      mime TEXT
    )
  `);
  const get = db.prepare('SELECT id, record, mime FROM world_assets WHERE id = ?');
  const list = db.prepare('SELECT id, record, mime FROM world_assets WHERE kind = ? ORDER BY rowid');
  const save = db.prepare('INSERT OR IGNORE INTO world_assets (id, kind, record) VALUES (?, ?, ?)');
  const saveImage = db.prepare(`
    UPDATE world_assets
    SET image = ?, mime = ?, record = json_set(record, '$.imageVersion', coalesce(json_extract(record, '$.imageVersion'), 0) + 1)
    WHERE id = ?
  `);
  const imageFor = db.prepare('SELECT image, mime FROM world_assets WHERE id = ? AND mime IS NOT NULL');
  const preparing = new Map();
  const imageJobs = new Map();
  const failedImages = new Set();

  function asset(row) {
    const { imagePrompt, appearance, imageVersion, ...record } = JSON.parse(row.record);
    const portrait = row.id.startsWith('n');
    const imageStatus = imageJobs.has(row.id) ? 'pending' : failedImages.has(row.id) ? 'failed' : undefined;
    return { id: row.id, ...record, generated: true,
      imageStatus, ...(portrait && row.mime && imageVersion && { transparentPortrait: true }),
      ...(row.mime && { [portrait ? 'portrait' : 'image']: '/generated/' + row.id + (portrait && imageVersion ? '?v=' + imageVersion : '') }) };
  }

  async function createRecord(id, kind, name, context) {
    const record = kind === 'character'
      ? await makeCharacter(name, context)
      : { name, imagePrompt: `Fantasy visual novel background of the location “${name}” in a gothic palace world. ${context.detail ?? ''}. Vertical composition for mobile, eye-level perspective, detailed architecture, no people, no UI, no text.` };
    save.run(id, kind, JSON.stringify(record));
  }

  function queueImage(row, regenerate = false) {
    if (!imageApiKey || (row.mime && !regenerate)) return;
    const { id } = row;
    if (!imageJobs.has(id)) {
      failedImages.delete(id);
      imageJobs.set(id, generateImage(row).catch(error => {
        failedImages.add(id);
        console.warn(`DeepInfra の画像生成を完了できませんでした（${id}）`, error.message);
      }).finally(() => imageJobs.delete(id)));
    }
    return imageJobs.get(id);
  }

  async function generateImage(row) {
    const record = JSON.parse(row.record);
    const isPortrait = row.id.startsWith('n');
    const prompt = isPortrait ? portraitPrompt(record) : record.imagePrompt;
    const { bytes, mime } = await requestImage({ apiKey: imageApiKey, prompt });
    if (isPortrait) saveImage.run(await normalizePortrait(bytes), 'image/png', row.id);
    else saveImage.run(bytes, mime, row.id);
  }

  function idFor(kind, name) {
    return (kind === 'character' ? 'n' : 'l') + createHash('sha256').update(nameKey(name)).digest('hex').slice(0, 24);
  }

  async function ensure(kind, name, context = {}) {
    const id = idFor(kind, name);
    let row = get.get(id);
    if (!row) {
      if (!preparing.has(id)) {
        preparing.set(id, createRecord(id, kind, normalize(name), context).finally(() => preparing.delete(id)));
      }
      await preparing.get(id);
      row = get.get(id);
    }
    const job = queueImage(row);
    if (!context.deferImage) await job;
    return asset(get.get(id));
  }

  return {
    ensure,
    get(id) {
      const row = get.get(id);
      return row && asset(row);
    },
    regeneratePortrait(id) {
      const row = id.startsWith('n') && get.get(id);
      if (!row) return undefined;
      queueImage(row, true);
      return asset(row);
    },
    list: kind => list.all(kind).map(asset),
    imageFor: id => imageFor.get(id),
  };
}

function portraitPrompt(record) {
  const oldAppearance = record.imagePrompt?.match(/gothic fantasy visual novel\. ([\s\S]*?) Visible from head to shoes,/u)?.[1];
  const appearance = record.appearance || oldAppearance || record.profile?.background || '';
  return `FULL-BODY visual novel standing sprite of one anime fantasy character, ${record.name}. Full figure from the top of the hair to the soles of both shoes, including both legs and both feet. Wide framing, zoomed out, standing upright with arms close to the body, facing forward at eye level. Leave visible empty margins above the head, on both sides and below the shoes. Figure fills about 85 percent of the image height. ${appearance} Use a flat, uniform bright green chroma-key background (#00FF00), including the area under the feet. Reserve bright screen green for the background. No close-up, green screen reflections, cast shadow, floor, scenery, letters or borders.`;
}

async function makeCharacter(name, { chat, place, detail, protagonist }) {
  let profile = {};
  let appearance = '';
  if (chat?.apiKey) {
    try {
      const thinking = chatModel(chat.provider, chat.model)?.alwaysThinking === true;
      const response = await requestChat({
        ...chat, thinking, maxTokens: thinking ? 3072 : 650, signal: AbortSignal.timeout(thinking ? 90000 : 40000),
        messages: [
          { role: 'system', content: '日本語のファンタジーラブコメに新しく登場した人物一人の設定を作ります。場面に自然な役割と個性を与え、元の入力に明示された設定を守ります。出来事の続きを書かず、短い文字列 pronoun（一人称）、address（主人公の呼び方）、voice（口調と短い台詞例）、personality、background（役柄と外見）、relationship、appearance（画像生成用の英語の外見）を持つ JSON を返してください。' },
          { role: 'user', content: JSON.stringify({ name, place, protagonist, introduction: detail }) },
        ],
      });
      const result = parseChatAnswer(response?.choices?.[0], chat.provider);
      profile = characterProfile({ profile: result });
      if (typeof result?.appearance === 'string') appearance = result.appearance.slice(0, 350);
    } catch {
      // Keep the new actor usable if the descriptive profile request fails.
    }
  }
  return {
    name, world: '自動生成',
    profile: { ...profile, background: profile.background || detail?.slice(0, 250) || '新しく登場した人物。' },
    appearance,
  };
}
