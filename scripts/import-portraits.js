import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

async function resolveArchive(source, temp) {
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

async function importPortraits(source, temp) {
  const archive = await resolveArchive(source, temp);
  const extraction = join(temp, 'extracted');
  await mkdir(extraction);
  const result = process.platform === 'win32'
    ? spawnSync('tar.exe', ['-xf', archive, '-C', extraction], { encoding: 'utf8', windowsHide: true })
    : spawnSync('unzip', ['-q', archive, '-d', extraction], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr?.trim() || 'ZIP を展開できませんでした。');

  const folders = await readdir(extraction, { withFileTypes: true });
  const pack = folders.find(folder => folder.isDirectory() && folder.name.startsWith('noctalith-comic-reference-'));
  if (!pack) throw new Error('NOCTALITH のキャラクター資料パックが見つかりませんでした。');
  const root = await realpath(join(extraction, pack.name));
  const index = await readFile(join(root, '02_IMAGE_INDEX.csv'), 'utf8');
  const portraits = new Map();
  for (const line of index.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    // The reference pack exports all fields quoted, with embedded quotes doubled.
    const fields = [...line.matchAll(/(?:^|,)"((?:[^"]|"")*)"(?=,|$)/g)].map(match => match[1].replaceAll('""', '"'));
    if (fields.length !== 8) throw new Error('画像一覧の行を読み取れませんでした。');
    const [ref, name, world, , image, role, , path] = fields;
    if (role !== '代表画像') continue;
    if (!/^C\d{6}$/.test(ref) || !/^I\d{6}$/.test(image) || path !== `images/${ref}/${image}.png` || !name.trim() || portraits.has(ref)) {
      throw new Error('画像一覧に無効または重複したキャラクター参照があります。');
    }
    const imagePath = await realpath(join(root, path));
    if (!imagePath.startsWith(root + sep)) throw new Error('パック内の画像パスが無効です。');
    const detail = await readFile(join(root, 'characters', ref + '.md'), 'utf8');
    const fieldsByLabel = { 一人称: 'pronoun', 口調: 'voice', 性格: 'personality', 基本設定: 'background', ミカドへの思い: 'relationship' };
    const profile = Object.fromEntries([...detail.matchAll(/^### (口調|一人称|性格|基本設定|ミカドへの思い)\s*\r?\n\s*\x60\x60\x60\r?\n([\s\S]*?)\r?\n\x60\x60\x60/gm)]
      .filter(([, , value]) => value.trim() && value.trim() !== '未設定')
      .map(([, label, value]) => [fieldsByLabel[label], value.trim()]));
    portraits.set(ref, { ref, name, world, profile, imagePath });
  }
  if (!portraits.size) throw new Error('代表画像が登録されていません。');

  const output = fileURLToPath(new URL('../data/portraits/', import.meta.url));
  await mkdir(output, { recursive: true });
  for (const { ref, imagePath } of portraits.values()) {
    await copyFile(imagePath, join(output, ref + '.png'));
  }
  const records = Array.from(portraits.values(), ({ imagePath, ...character }) => character);
  const pending = join(output, 'characters.json.tmp');
  await writeFile(pending, JSON.stringify(records, null, 2), 'utf8');
  await rename(pending, join(output, 'characters.json'));
  return records.length;
}

const source = process.argv[2];
if (!source) {
  console.error('使用方法: npm run import-portraits -- "<ZIP または .zip.001 のパス>"');
  process.exitCode = 1;
} else {
  const temp = await mkdtemp(join(tmpdir(), 'noctalith-portraits-'));
  try {
    const count = await importPortraits(resolve(source), temp);
    console.log(`立ち絵を ${count} 人分取り込みました。NOCTALITH を起動してください。`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
