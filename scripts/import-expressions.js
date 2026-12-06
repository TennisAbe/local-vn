import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buffer } from 'node:stream/consumers';
import sharp from 'sharp';
import yauzl from 'yauzl';
import { loadCast } from '../characters.js';
import { expressionId } from '../expressions.js';
import { resolveArchive } from './portrait-archive.js';

function imageEntry(filename) {
  const parts = filename.normalize('NFKC').split('/');
  const file = parts.pop();
  if (!file.toLowerCase().endsWith('.webp')) return null;
  const parent = parts.at(-1);
  const name = file.slice(0, -5);
  if (parent === 'base' && name.endsWith('_基本')) return [name.slice(0, -3), 'neutral'];
  if (parts.at(-2) === 'expressions' && name.startsWith(parent + '_')) {
    return [parent, expressionId(name.slice(parent.length + 1))];
  }
  return null;
}

export async function importExpressions(source, dataDirectory) {
  const output = join(dataDirectory, 'expression-portraits');
  const roster = await loadCast(join(dataDirectory, 'portraits'));
  const byName = new Map(Object.entries(roster).flatMap(([id, { name, ref }]) =>
    [[name.normalize('NFKC'), id], [id, id], ...(ref ? [[ref, id]] : [])]));
  const temp = await mkdtemp(join(tmpdir(), 'noctalith-expressions-'));
  const files = new Map();
  const unknown = new Set();
  try {
    const archive = await resolveArchive(source, temp);
    const zip = await yauzl.openPromise(archive);
    try {
      if (zip.entryCount > 2000) throw new Error('表情ZIPの項目数が多すぎます。');
      for await (const entry of zip.eachEntry()) {
        const record = imageEntry(entry.fileName);
        if (!record) continue;
        const [name, expression] = record;
        const id = byName.get(name);
        if (!id) { unknown.add(name); continue; }
        if (!expression) continue;
        const key = id + '/' + expression;
        if (files.has(key) || entry.uncompressedSize > 6_000_000) {
          throw new Error('重複またはサイズ超過の画像があります。 ' + basename(entry.fileName));
        }
        const image = await buffer(await zip.openReadStreamPromise(entry));
        const details = await sharp(image, { limitInputPixels: 20_000_000 }).metadata();
        if (details.format !== 'webp' || (details.pages ?? 1) !== 1) {
          throw new Error('静止画の WebP が必要です。 ' + basename(entry.fileName));
        }
        const filename = join(temp, id + '-' + expression + '.webp');
        await writeFile(filename, image);
        files.set(key, filename);
      }
    } finally {
      zip.close();
    }
    if (!files.size) throw new Error('登録キャラと一致する画像が見つかりません。先にキャラクター資料を取り込んでください。');
    for (const [key, filename] of files) {
      const [id, expression] = key.split('/');
      const directory = join(output, id);
      await mkdir(directory, { recursive: true });
      const target = join(directory, expression + '.webp');
      const pending = target + '.tmp-' + basename(temp);
      // The system temporary directory may be on a different drive.
      await copyFile(filename, pending);
      await rename(pending, target);
    }
    console.log(`基本画像と表情画像を ${files.size} 枚取り込みました。`);
    if (unknown.size) console.warn('未登録キャラの画像: ' + [...unknown].join('、') + '。資料パックを追加後に再取り込みできます。');
    return { count: files.size, unknown: unknown.size };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error('npm.cmd run import-expressions -- "<ZIP または .zip.001 のパス>"');
    await importExpressions(resolve(process.argv[2]), fileURLToPath(new URL('../data/', import.meta.url)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
