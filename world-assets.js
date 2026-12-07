import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { characterProfile, entranceActor, entranceNames } from './characters.js';
import { chatModel, parseChatAnswer, requestChat } from './chat.js';
import { ImageError } from './image-errors.js';
import { normalizePortrait } from './portrait-image.js';

const normalize = name => name.normalize('NFKC').trim();
const nameKey = name => normalize(name).toLowerCase();
const anonymous = /^(?:誰か|人影|人物|全員|一同|皆|一行|声|影|扉|敵|客)$/u;
const retryablePortrait = new Set(['PORTRAIT_BACKGROUND', 'PORTRAIT_EDGE', 'PORTRAIT_TOO_SHORT', 'PORTRAIT_TOO_WIDE', 'PORTRAIT_EMPTY']);

export function newCharacterNames(input, roster, protagonist, place) {
  const picked = new Set([nameKey(protagonist)]);
  const found = new Set();
  for (const part of input) {
    if (part.kind !== 'narration') continue;
    for (const { name } of entranceNames(part.text, roster, place)) {
      const character = entranceActor(name, roster, place)?.[1];
      const key = nameKey(character?.name ?? name);
      if (anonymous.test(name) || picked.has(key) || (character && (!character.generated || character.portrait))) continue;
      found.add(character?.name ?? name);
      picked.add(key);
    }
  }
  return [...found];
}

export async function loadPortraitPrompts(directory) {
  const [prompt, negativePrompt] = await Promise.all(['prompt.txt', 'negative.txt'].map(async filename => {
    try {
      const text = (await readFile(join(directory, filename), 'utf8')).replace(/^\uFEFF/u, '');
      return text.trim() ? text : undefined;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    }
  }));
  return { prompt, negativePrompt };
}

export function createWorldAssets(db, generator, diagnosticsDirectory, portraitPrompts) {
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
    SET image = ?, mime = ?, record = json_remove(
      json_set(record, '$.imageVersion', coalesce(json_extract(record, '$.imageVersion'), 0) + 1,
        '$.portraitGeneration', json(?)), '$.imageError'
    )
    WHERE id = ?
  `);
  const saveImageError = db.prepare("UPDATE world_assets SET record = json_set(record, '$.imageError', json(?)) WHERE id = ?");
  const saveBackgroundDetail = db.prepare("UPDATE world_assets SET record = json_set(record, '$.backgroundDetail', ?) WHERE id = ?");
  const imageFor = db.prepare('SELECT image, mime FROM world_assets WHERE id = ? AND mime IS NOT NULL');
  const deleteCharacter = db.prepare("DELETE FROM world_assets WHERE id = ? AND kind = 'character'");
  const preparing = new Map();
  const drafting = new Map();
  const imageJobs = new Map();
  let diagnostics = Promise.resolve();

  function asset(row) {
    const { imagePrompt, appearance, imageVersion, portraitGeneration, ...record } = JSON.parse(row.record);
    const portrait = row.id.startsWith('n');
    const imageStatus = imageJobs.has(row.id) ? 'pending' : record.imageError ? 'failed' : undefined;
    return { id: row.id, ...record, generated: true,
      imageStatus, ...(portrait && row.mime && imageVersion && { transparentPortrait: true }),
      ...(row.mime && { [portrait ? 'portrait' : 'image']: '/generated/' + row.id + (imageVersion ? '?v=' + imageVersion : '') }) };
  }

  async function createRecord(id, kind, name, context) {
    const record = kind === 'character'
      ? await makeCharacter(name, context)
      : { name, backgroundDetail: context.detail ?? '' };
    save.run(id, kind, JSON.stringify(record));
  }

  function queueImage(row, regenerate = false) {
    if (!generator.generate || (row.mime && !regenerate)) return;
    const { id } = row;
    if (!imageJobs.has(id)) {
      imageJobs.set(id, generateImage(row).catch(error => {
        console.warn(`画像生成の診断情報を保存できませんでした（${id}）`, error.code ?? '');
      }).finally(() => imageJobs.delete(id)));
    }
    return imageJobs.get(id);
  }

  async function generateImage(row) {
    const record = JSON.parse(row.record);
    const isPortrait = row.id.startsWith('n');
    const webuiPortrait = isPortrait && generator.provider === 'webui';
    const options = isPortrait ? portraitOptions(record, webuiPortrait, portraitPrompts) : backgroundPrompt(record);
    let original;
    let firstFailure;
    try {
      original = await generator.generate(options);
      if (!isPortrait) {
        saveImage.run(original.bytes, original.mime, 'null', row.id);
        return;
      }
      let image;
      try {
        image = await normalizePortrait(original.bytes);
      } catch (error) {
        if (!webuiPortrait || !(error instanceof ImageError) || !retryablePortrait.has(error.code)) throw error;
        firstFailure = { code: error.code, details: error.details };
        original = await generator.generate(portraitOptions(record, true, portraitPrompts, true));
        image = await normalizePortrait(original.bytes);
      }
      saveImage.run(image, 'image/png', JSON.stringify(original.generation ?? null), row.id);
    } catch (error) {
      const known = error instanceof ImageError;
      const code = known ? error.code : 'IMAGE_STORAGE';
      const details = firstFailure
        ? { ...error.details, attempts: [firstFailure, { code, details: error.details }] }
        : error.details;
      const failure = {
        time: new Date().toISOString(), provider: generator.provider, id: row.id, kind: isPortrait ? 'portrait' : 'background',
        code,
        message: known ? error.message : '生成した画像を保存できませんでした。',
        ...(details && { details }),
      };
      console.warn(`${generator.label} の画像生成を完了できませんでした（${row.id}）`, JSON.stringify(failure));
      saveImageError.run(JSON.stringify(failure), row.id);
      if (diagnosticsDirectory) {
        diagnostics = diagnostics.catch(() => {}).then(() => saveDiagnostics(diagnosticsDirectory, failure, original));
        await diagnostics;
      }
    }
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
    if (kind === 'place' && context.regenerate && typeof context.detail === 'string' && !imageJobs.has(id)) {
      saveBackgroundDetail.run(context.detail, id);
      row = get.get(id);
    }
    const job = queueImage(row, context.regenerate);
    if (!context.deferImage) await job;
    return asset(get.get(id));
  }

  return {
    ensure,
    async prepareCharacter(name, context) {
      const { affiliation, storyId } = context;
      const key = affiliation ? JSON.stringify([affiliation.ownerId, affiliation.role])
        : storyId ? JSON.stringify(['story', storyId, nameKey(name)]) : name;
      const id = idFor('character', key);
      const row = get.get(id);
      if (row) return { character: asset(row) };
      if (!drafting.has(id)) drafting.set(id, makeCharacter(normalize(name), context).finally(() => drafting.delete(id)));
      const record = JSON.stringify(await drafting.get(id));
      return { character: asset({ id, record }), draft: { id, record } };
    },
    commitCharacter({ id, record }) {
      save.run(id, 'character', record);
      return asset(get.get(id));
    },
    queuePortrait(id) {
      const row = get.get(id);
      if (row) queueImage(row);
    },
    deleteCharacter(id) {
      return deleteCharacter.run(id).changes > 0;
    },
    isGenerating(id) {
      return imageJobs.has(id);
    },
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
    portraitDetails(id) {
      const row = id.startsWith('n') && get.get(id);
      if (!row) return undefined;
      const record = JSON.parse(row.record);
      return { generation: record.portraitGeneration ?? null, appearance: storedAppearance(record) };
    },
    list: kind => list.all(kind).map(asset),
    imageFor: id => imageFor.get(id),
  };
}

async function saveDiagnostics(directory, failure, original) {
  await mkdir(directory, { recursive: true });
  const suffix = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[original?.mime];
  if (suffix && failure.kind === 'portrait') {
    const timestamp = failure.time.replace(/[:.]/gu, '-');
    const file = `${failure.id}-${timestamp}-rejected.${suffix}`;
    await writeFile(join(directory, file), original.bytes);
    failure = { ...failure, rawImage: file };
  }
  const filename = join(directory, 'image-errors.jsonl');
  const previous = await readFile(filename, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  const lines = [...previous.trimEnd().split('\n').filter(Boolean).slice(-199), JSON.stringify(failure)];
  await writeFile(filename + '.tmp', lines.join('\n') + '\n');
  await rename(filename + '.tmp', filename);
  const files = (await readdir(directory)).map(name => ({ name, time: name.match(/^n[a-f\d]{24}-(\d{4}-[\dTZ-]+)-rejected\.(?:png|jpg|webp)$/u)?.[1] }))
    .filter(file => file.time).sort((a, b) => b.time.localeCompare(a.time));
  await Promise.all(files.slice(20).map(({ name }) => rm(join(directory, name), { force: true })));
}

function backgroundPrompt({ name, backgroundDetail }) {
  let description = '';
  let excluded = '';
  if (/筋トレ|トレーニング(?:ルーム|室)|フィットネス|(?:^|の)ジム$/u.test(name)) {
    description = 'Modern indoor strength-training gym. Visible dumbbell racks, barbells, power racks, benches, rubber flooring and overhead lighting.';
    excluded = 'library, bookshelves, medieval decoration';
  } else if (/^(?:大阪(?:府|市)?|Osaka(?:, Japan)?)$/iu.test(name)) {
    description = 'Osaka, Japan, in the present day. Authentic contemporary Japanese urban streetscape with modern buildings and ordinary streets.';
    excluded = 'medieval town, castle village, fantasy architecture';
  }
  const detail = backgroundDetail ? ` Use these requested visual details for this location: ${backgroundDetail}.` : '';
  return {
    prompt: `Background illustration of the named location “${name}”. ${description}${detail} Show the architecture and objects that belong to this specific destination. Use present-day surroundings for a modern location. Use a historical or fantasy style only when specified for this place. Vertical mobile composition at eye level, an empty environment, no characters, no interface, no lettering.`,
    kind: 'background',
    negativePrompt: ['people, character, portrait, watermark, text, interface', excluded].filter(Boolean).join(', '),
  };
}

function storedAppearance(record) {
  const oldAppearance = record.imagePrompt?.match(/gothic fantasy visual novel\. ([\s\S]*?) Visible from head to shoes,/u)?.[1];
  return record.appearance || oldAppearance || '';
}

function portraitOptions(record, webui, templates, retry = false) {
  const appearance = storedAppearance(record) || record.profile?.background || '';
  if (webui) {
    const framing = retry ? '(full body:1.45), (zoomed out:1.3), wide shot' : '(full body:1.35), wide shot';
    const backdrop = retry ? '(light blue background:1.35)' : '(white background:1.35)';
    const composition = `standing, front view, centered, (simple background:1.3), ${backdrop}, flat solid color, head to toe, both shoes visible, blank space above head and below shoes`;
    const base = templates?.prompt?.trimEnd();
    const character = appearance || record.name;
    return {
      kind: 'portrait',
      prompt: base
        ? `${base}${base.endsWith(',') ? ' ' : ', '}${character}, ${framing}, ${composition}`
        : `${framing}, solo, ${composition}, anime visual novel sprite, ${character}`,
      negativePrompt: templates?.negativePrompt
        ?? 'close-up, cropped, out of frame, cropped head, cropped feet, upper body, scenery, horizon, floor, textured background, gradient background, cast shadow, border, text, watermark',
    };
  }
  return {
    kind: 'portrait',
    prompt: `FULL-BODY visual novel standing sprite of one anime fantasy character, ${record.name}. Full figure from the top of the hair to the soles of both shoes, including both legs and both feet. Wide framing, zoomed out, standing upright with arms close to the body, facing forward at eye level. Leave visible empty margins above the head, on both sides and below the shoes. Figure fills about 85 percent of the image height. ${appearance} Use a flat, uniform bright green chroma-key background (#00FF00), including the area under the feet. Reserve bright screen green for the background. No close-up, green screen reflections, cast shadow, floor, scenery, letters or borders.`,
    negativePrompt: 'close-up, cropped head, cropped feet, bust, scenery, gradient background, cast shadow, green clothing, text, watermark',
  };
}

async function makeCharacter(name, { chat, place, detail, protagonist, homePlace, affiliation, storyId }) {
  let profile = {};
  let appearance = '';
  if (chat?.apiKey) {
    try {
      const thinking = chatModel(chat.provider, chat.model)?.alwaysThinking === true;
      const response = await requestChat({
        ...chat, thinking, maxTokens: thinking ? 3072 : 650, signal: AbortSignal.timeout(thinking ? 90000 : 40000),
        messages: [
          { role: 'system', content: '日本語のファンタジーラブコメに新しく登場した人物一人の設定を作ります。場面に自然な役割と個性を与え、元の入力に明示された設定を守ります。affiliation が指定された場合は、ownerName に仕える role 本人を作り、主人とは別の口調・外見を与え、background に所属と主人との関係を書きます。出来事の続きを書かず、短い文字列 pronoun（一人称）、address（主人公の呼び方）、voice（口調と短い台詞例）、personality、background（役柄と外見）、relationship、appearance（画像生成用の英語の外見）を持つ JSON を返してください。' },
          { role: 'user', content: JSON.stringify({ name, place, protagonist, introduction: detail, affiliation }) },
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
    ...(homePlace && { homePlace }),
    ...(affiliation && { affiliation }),
    ...(storyId && { storyId }),
  };
}
