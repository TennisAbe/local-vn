import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { expressions } from './expressions.js';

export async function cleanCharacterImage(buffer) {
  const image = sharp(buffer, { limitInputPixels: 20_000_000, failOn: 'warning' });
  const metadata = await image.metadata();
  if (!['png', 'jpeg', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) > 1) {
    throw new Error('PNG、JPEG、WebP の静止画を選んでください。');
  }
  return image.autoOrient().resize(900, 1500, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}

export async function loadExpressionFiles(directory) {
  const result = new Map();
  const folders = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const folder of folders) {
    if (!folder.isDirectory() || !/^[a-zA-Z0-9]+$/u.test(folder.name)) continue;
    for (const expression of Object.keys(expressions)) {
      const filename = join(directory, folder.name, expression + '.webp');
      const info = await stat(filename).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (info?.isFile()) result.set(folder.name + '/' + expression, { filename, version: Math.trunc(info.mtimeMs) });
    }
  }
  return result;
}

export function createCharacterImages(db, imported) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS character_images (
      id TEXT NOT NULL, expression TEXT NOT NULL, image BLOB NOT NULL, version TEXT NOT NULL,
      PRIMARY KEY (id, expression)
    )
  `);
  const keys = db.prepare('SELECT expression, version FROM character_images WHERE id = ?');
  const get = db.prepare('SELECT image FROM character_images WHERE id = ? AND expression = ?');
  const save = db.prepare(`
    INSERT INTO character_images VALUES (?, ?, ?, lower(hex(randomblob(8))))
    ON CONFLICT (id, expression) DO UPDATE SET image = excluded.image, version = excluded.version
  `);
  const remove = db.prepare('DELETE FROM character_images WHERE id = ? AND expression = ?');
  const baseUrl = '/character-images/';

  return {
    forCharacter(id) {
      const variants = Object.fromEntries(keys.all(id).map(({ expression, version }) =>
        [expression, baseUrl + id + '/' + expression + '?edit=' + version]));
      for (const expression of Object.keys(expressions)) {
        const key = id + '/' + expression;
        const file = imported.get(key);
        if (file && !variants[expression]) variants[expression] = baseUrl + key + '?v=' + file.version;
      }
      return variants;
    },
    get(id, expression) {
      return get.get(id, expression) ?? imported.get(id + '/' + expression);
    },
    save(id, expression, buffer) {
      save.run(id, expression, buffer);
    },
    remove(id, expression) {
      remove.run(id, expression);
    },
  };
}
