import { spawn, spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = join(root, 'data');
const downloads = join(homedir(), 'Downloads');
const config = join(root, '.env.local');

async function info(path) {
  try { return await stat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function copyNew(source, destination) {
  try { await copyFile(source, destination, constants.COPYFILE_EXCL); }
  catch (error) { if (error.code !== 'EEXIST' && error.code !== 'ENOENT') throw error; }
}

async function dependencyCheck() {
  await import('sharp');
  await import('yauzl');
}

function run(args) {
  const child = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (child.error) throw child.error;
  return child.status === 0;
}

async function prepare() {
  try {
    await dependencyCheck();
  } catch {
    console.log('初回セットアップで依存パッケージをインストールします。');
    if (!process.env.npm_execpath || !run([process.env.npm_execpath, 'ci', '--include=optional'])) {
      throw new Error('依存パッケージのインストールに失敗しました。表示された npm のエラーを確認してください。');
    }
  }
  await mkdir(data, { recursive: true });
  await copyNew(join(root, '.env.example'), config);
  process.loadEnvFile(config);
  console.log(`設定ファイル ${config}`);
  if (!process.env.DEEPINFRA_API_KEY?.trim() && !process.env.CHUTES_API_KEY?.trim()) {
    console.log('会話を使う初回だけ .env.local に DeepInfra または Chutes の API キーを設定し、再起動してください。');
  }
  for (const filename of ['intimate-dialogue-collection.txt', 'settei.txt']) {
    await copyNew(join(root, filename), join(data, filename));
    await copyNew(join(downloads, filename), join(data, filename));
  }

  const folders = [root, downloads].filter((path, index, all) => all.indexOf(path) === index);
  const promptFiles = ['prompt.txt', 'negative.txt'];
  for (const folder of folders) {
    const sources = await Promise.all(promptFiles.map(filename => info(join(folder, filename))));
    if (sources.every(file => file?.isFile())) {
      for (const filename of promptFiles) await copyNew(join(folder, filename), join(data, filename));
      break;
    }
  }
  const packs = (await Promise.all(folders.map(async folder => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return entries.filter(entry => entry.isFile()).map(entry => ({ path: join(folder, entry.name), name: entry.name }));
  }))).flat();
  const findArchive = pattern => packs.filter(entry => pattern.test(entry.name))
    .sort((a, b) => b.name.localeCompare(a.name))[0]?.path;
  const portraits = findArchive(/^noctalith-comic-reference-.+\.zip(?:\.001)?$/iu);
  const index = join(data, 'portraits', 'characters.json');
  if (portraits && !(await info(index))) {
    console.log('キャラ資料を取り込んでいます。');
    if (!run(['scripts/import-portraits.js', portraits])) console.warn('キャラ資料は次回の起動時に再試行します。');
  }
  const expressions = findArchive(/^noctalith-(?:zeta-images(?:-utf8)?|expressions)(?:[-_][^.]+)?\.zip(?:\.001)?$/iu);
  if (expressions) {
    const stampFile = join(data, 'expression-portraits', '.imported');
    const parts = packs.filter(({ path }) => path === expressions
      || (expressions.endsWith('.001') && /^\d{3}$/u.test(path.slice(expressions.length - 3))
        && path.slice(0, -3) === expressions.slice(0, -3)))
      .sort((a, b) => a.path.localeCompare(b.path));
    const source = await Promise.all(parts.map(async ({ path }) => [path, (await info(path))?.mtimeMs]));
    const stamp = JSON.stringify([source, (await info(index))?.mtimeMs]);
    const previous = await readFile(stampFile, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (stamp !== previous) {
      console.log('表情画像を取り込んでいます。');
      if (run(['scripts/import-expressions.js', expressions])) await writeFile(stampFile, stamp);
      else console.warn('表情画像は次回の起動時に再試行します。');
    }
  }
}

try {
  await prepare();
  const server = spawn(process.execPath, ['--env-file-if-exists=.env.local', 'server.js'], { cwd: root, stdio: 'inherit' });
  const stop = () => { if (server.exitCode === null) server.kill(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.on('exit', code => { process.exitCode = code ?? 0; });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
