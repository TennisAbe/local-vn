import { createReadStream, createWriteStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

export async function resolveArchive(source, temp) {
  if (/\.zip$/i.test(source)) return source;
  const match = source.match(/^(.*\.zip)\.001$/i);
  if (!match) throw new Error('ZIP または .zip.001 ファイルを指定してください。');

  const prefix = basename(match[1]) + '.';
  const partNames = (await readdir(dirname(source))).filter(name =>
    name.startsWith(prefix) && /^\d{3}$/.test(name.slice(prefix.length))
  ).sort();
  if (partNames.length < 2 || partNames.some((name, index) => name !== prefix + String(index + 1).padStart(3, '0'))) {
    throw new Error('すべての分割ファイルを同じフォルダーに置いてください。');
  }

  const archive = join(temp, 'characters.zip');
  async function* parts() {
    for (const name of partNames) yield* createReadStream(join(dirname(source), name));
  }
  await pipeline(parts(), createWriteStream(archive, { flags: 'wx' }));
  return archive;
}
