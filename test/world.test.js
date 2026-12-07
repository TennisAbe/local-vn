import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import sharp from 'sharp';
import { cast } from '../characters.js';
import { requestImage } from '../deepinfra.js';
import { createImageGenerator } from '../local-diffusion.js';
import { normalizePortrait } from '../portrait-image.js';
import { moveScene, plannedSceneArrival, prepareScene, sceneVisitors } from '../scenes.js';
import { generateReply, opening, parseInput } from '../story.js';
import { createWorldAssets, loadPortraitPrompts, newCharacterNames } from '../world-assets.js';

const testGenerator = createImageGenerator({ IMAGE_PROVIDER: 'deepinfra', DEEPINFRA_API_KEY: 'test-only' });

test('陰より現れる名無しの配下は地の文にし、主人や未登録の配下を話者に加えない', () => {
  const id = 'C000199';
  const roster = { ...cast, [id]: { name: 'アスティリア' } };
  const input = parseInput('アスティリアの配下が陰より現れる');
  assert.deepEqual(input, [{ kind: 'narration', text: 'アスティリアの配下が陰より現れる' }]);
  assert.deepEqual(newCharacterNames(input, roster, 'ミカド'), []);
  assert.deepEqual(prepareScene({ ...opening, participants: ['shuka'] }, input, roster, 'ミカド').scene.participants, ['shuka']);
  assert.deepEqual(newCharacterNames(parseInput('*新キャラ:エリス*'), roster, 'ミカド'), ['エリス']);
});

test('未登録の人物の登場と未登録の場所への移動を、名前の言及から区別する', () => {
  assert.deepEqual(newCharacterNames(parseInput('エリスのことを知っている？'), cast, 'ミカド'), []);
  const input = parseInput('*そこにエリスが現れた。謎の旅人がやって来た。星降る庭へ移動した* エリス、おはよう');
  assert.deepEqual(newCharacterNames(input, cast, 'ミカド'), ['エリス', '謎の旅人']);
  assert.deepEqual(newCharacterNames(parseInput('エリスが現れた。'), cast, 'ミカド'), ['エリス']);
  const roster = { ...cast, newActor: { name: 'エリス' }, traveller: { name: '謎の旅人' } };
  const { scene, addressed } = prepareScene(opening, input, roster, 'ミカド');
  assert.equal(scene.place, '星降る庭');
  assert.deepEqual(scene.participants, ['shuka', 'newActor', 'traveller']);
  assert.deepEqual(addressed, ['newActor']);
  assert.equal(prepareScene(opening, parseInput('*シュカが星降る庭へ行った*'), roster, 'ミカド').scene.place, opening.place);
  assert.equal(prepareScene(opening, parseInput('*場面転換：風が渡る庭*'), roster, 'ミカド').scene.place, '風が渡る庭');
});

test('短い登場指示からキャラを登録し、本人が答えるまで再試行する', async t => {
  const roster = { ...cast };
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const world = createWorldAssets(db, {});
  let scene = opening;
  for (const [raw, name] of [
    ['新人メイド登場', '新人メイド'],
    ['*新人お手伝い登場*', '新人お手伝い'],
  ]) {
    const input = parseInput(raw);
    assert.equal(input[0].kind, 'narration');
    assert.deepEqual(newCharacterNames(input, roster, 'ミカド'), [name]);
    const character = await world.ensure('character', name);
    roster[character.id] = character;
    const prepared = prepareScene(scene, input, roster, 'ミカド');
    scene = prepared.scene;
    assert.equal(scene.companion, character.id);
    assert.ok(scene.participants.includes('shuka'));
    assert.deepEqual(prepared.addressed, [character.id]);
    assert.deepEqual(prepareScene(scene, parseInput(name + '登場。'), roster, 'ミカド').addressed, [character.id]);
  }
  assert.equal(parseInput('新人メイドは登場する？')[0].kind, 'speech');
  assert.deepEqual(newCharacterNames(parseInput('新人メイドは登場する？'), roster, 'ミカド'), []);

  const person = scene.companion;
  const input = parseInput('新人お手伝い登場');
  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    const speech = { kind: 'speech', speaker: 'shuka', text: 'こちらへ案内しよう、若様。' };
    const blocks = ++calls === 1 ? [speech] : [
      { kind: 'speech', speaker: person, text: '本日からお手伝いに参りました。' },
      speech,
    ];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ blocks }) } }] });
  });
  const result = await generateReply({ scene, protagonist: 'ミカド' }, [], input, {
    cast: roster, apiKey: 'test-only', model: 'Qwen/Qwen3-235B-A22B-Instruct-2507', addressed: [person],
  });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.blocks.find(block => block.kind === 'speech').speaker, person);
});

test('連名の登場指示では既存キャラそれぞれの登場と台詞を要求する', async t => {
  const roster = {
    ...cast,
    C000149: { name: 'クイナ' },
    C000150: { name: 'ソルベ' },
    kotone: { name: 'ことね' },
    legacy: { name: 'クイナとソルベ', generated: true },
  };
  const before = { ...opening, companion: 'legacy', participants: ['legacy'] };
  for (const raw of ['クイナとソルベが迎えに来る', 'クイナ と ソルベが現れた', 'クイナ、ソルベ登場']) {
    const input = parseInput(raw);
    assert.equal(input[0].kind, 'narration');
    assert.deepEqual(newCharacterNames(input, roster, 'ミカド'), []);
    const { scene, addressed, departed } = prepareScene(before, input, roster, 'ミカド');
    assert.deepEqual(scene.participants, ['C000149', 'C000150']);
    assert.deepEqual(addressed, ['C000149', 'C000150']);
    assert.ok(departed.has('legacy'));
  }
  const others = parseInput('エリスとマリアが迎えに来る');
  assert.deepEqual(newCharacterNames(others, roster, 'ミカド'), ['エリス', 'マリア']);
  const kotone = prepareScene(opening, parseInput('ことねとクイナが迎えに来た'), roster, 'ミカド');
  assert.deepEqual(kotone.addressed, ['kotone', 'C000149']);
  const context = parseInput('朝方、エリスに声をかけられる');
  assert.deepEqual(newCharacterNames(context, roster, 'ミカド'), ['エリス']);

  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const prompt = JSON.parse(body).messages[0].content;
    assert.match(prompt, /「クイナ」の話者 ID は C000149/u);
    assert.match(prompt, /「ソルベ」の話者 ID は C000150/u);
    assert.doesNotMatch(prompt, /「クイナとソルベ」の話者 ID/u);
    const blocks = [{ kind: 'speech', speaker: 'C000149', text: 'ミカド様、支度はできたっすか？' }];
    if (++calls === 2) {
      assert.match(prompt, /話者 ID C000150 の本人の台詞/u);
      blocks.push({ kind: 'speech', speaker: 'C000150', text: '二人で迎えに来たわよ。' });
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify({ blocks }) } }] });
  });
  const input = parseInput('クイナとソルベが迎えに来る');
  const { scene, addressed, departed } = prepareScene(before, input, roster, 'ミカド');
  const result = await generateReply({ scene, protagonist: 'ミカド' }, [], input, {
    cast: roster, addressed, departed, apiKey: 'test-only', model: 'deepseek-ai/DeepSeek-V4.1-Flash',
  });
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(result.blocks.filter(block => block.kind === 'speech').map(block => block.speaker), ['C000149', 'C000150']);
});

test('声をかけられる・絡まれる入力から、実際に関わる人物を会話に追加する', () => {
  for (const [raw, name] of [
    ['男に絡まれる', '男'],
    ['*廊下を歩いていると、エリスに声をかけられた*', 'エリス'],
    ['新人お手伝いがこちらに話しかけてきた', '新人お手伝い'],
  ]) {
    const input = parseInput(raw);
    assert.equal(input[0].kind, 'narration');
    assert.deepEqual(newCharacterNames(input, cast, 'ミカド'), [name]);
    const { scene, addressed } = prepareScene(opening, input, { ...cast, guest: { name } }, 'ミカド');
    assert.deepEqual(scene.participants, ['shuka', 'guest']);
    assert.deepEqual(addressed, ['guest']);
  }
  for (const raw of ['エリスに声をかけられるかも', '男に絡まれたらどうする？', '「エリスに声をかけられた」']) {
    assert.equal(parseInput(raw)[0].kind, 'speech');
    assert.deepEqual(newCharacterNames(parseInput(raw), cast, 'ミカド'), []);
  }
});

test('場所に合う役割と登録キャラのトリガーを使い、店員は移動先へ連れていかない', () => {
  const roster = { ...cast, shop: { name: '服屋の店員', homePlace: '服屋' }, wise: {
    name: 'ワイズ', profile: { arrivalTriggers: '調査報告、蔵書整理\n目録' },
  } };
  const original = { ...opening, participants: ['shuka'] };
  const shopInput = parseInput('服屋に入った');
  const shop = prepareScene(original, shopInput, roster, 'ミカド').scene;
  assert.equal(shop.place, '服屋');
  const shopArrival = plannedSceneArrival(shop, [{ scene: original }], shopInput, roster, new Set());
  assert.equal(shopArrival.id, 'shop');
  assert.match(shopArrival.reason, /服を一つ勧める/u);
  assert.equal(plannedSceneArrival(shop, [{ scene: shop }], shopInput, roster, new Set()), undefined);
  const staffScene = { ...shop, participants: ['shuka', 'shop'], companion: 'shop' };
  assert.deepEqual(newCharacterNames(parseInput('店員に声をかけられる'), roster, 'ミカド', shop.place), []);
  assert.deepEqual(prepareScene(staffScene, parseInput('店員に声をかけられる'), roster, 'ミカド').addressed, ['shop']);
  const school = moveScene(staffScene, '学校', roster);
  assert.deepEqual(school.participants, ['shuka']);
  assert.equal(plannedSceneArrival(school, [{ scene: staffScene }], parseInput('校内を見回す'), roster, new Set()).name, '学校の生徒');
  const triggerInput = parseInput('そろそろ蔵書整理を始めようか');
  assert.equal(plannedSceneArrival(original, [], triggerInput, roster, new Set()).id, 'wise');
  assert.equal(plannedSceneArrival(original, [], triggerInput, roster, new Set(['wise'])), undefined);
  assert.equal(plannedSceneArrival(school, [], parseInput('*誰もいない教室を見回す*'), roster, new Set()), undefined);
  const quiet = { ...original, place: '温室' };
  const earlier = Array.from({ length: 2 }, () => ({ scene: quiet, blocks: [] }));
  assert.deepEqual(sceneVisitors(quiet, earlier, parseInput('植物を眺める'), roster), ['wise']);
});

test('登場トリガーは名前を優先し、続いて一致した単語の数を優先する', () => {
  const roster = {
    earthLeader: { name: 'アヤメ', profile: { arrivalTriggers: 'アヤメ、土軍団、軍団長' } },
    iceDeputy: { name: 'ソルベ', profile: { arrivalTriggers: 'ソルベ、氷軍団、副官' } },
    earthDeputy: { name: 'クイナ', profile: { arrivalTriggers: 'クイナ、土軍団、副官' } },
  };
  const scene = { ...opening, participants: [] };
  assert.equal(plannedSceneArrival(scene, [], parseInput('土軍団の副官はいる？'), roster).id, 'earthDeputy');
  assert.equal(plannedSceneArrival(scene, [], parseInput('副官と土軍団について話す'), roster).id, 'earthDeputy');
  assert.equal(plannedSceneArrival(scene, [], parseInput('アヤメ、土軍団の副官を知らない？'), roster).id, 'earthLeader');
});

test('前の行動を施設名に入れず、目的を持って来たキャラ本人の返答を要求する', async t => {
  const roster = { ...cast, yami: { name: 'ヤミ' }, ayame: { name: 'アヤメ' } };
  const starting = { ...opening, participants: ['yami'], companion: 'yami' };
  for (const [raw, place] of [
    ['デートを楽しんでラブホテルに来た', 'ラブホテル'],
    ['食事を済ませて、星夜のホテルに着いた', '星夜のホテル'],
    ['*ヤミとデートしてから木立の中で光る宿屋に来た*', '木立の中で光る宿屋'],
  ]) {
    const input = parseInput(raw);
    const { scene, departed } = prepareScene(starting, input, roster, 'ミカド');
    assert.equal(scene.place, place);
    assert.equal(input[0].kind, 'narration');
    assert.equal(plannedSceneArrival(scene, [], input, roster, departed).name, place + 'の受付係');
  }
  const hotel = { ...starting, place: 'ラブホテル' };
  assert.equal(prepareScene(hotel, parseInput('アヤメが邪魔しに来るかも？'), roster, 'ミカド').scene.companion, 'yami');
  assert.deepEqual(newCharacterNames(parseInput('旅人が迎えに来た'), roster, 'ミカド'), ['旅人']);

  const input = parseInput('アヤメが邪魔しに来る');
  const { scene, addressed } = prepareScene(hotel, input, roster, 'ミカド');
  assert.equal(input[0].kind, 'narration');
  assert.equal(scene.place, 'ラブホテル');
  assert.deepEqual(scene.participants, ['yami', 'ayame']);
  assert.deepEqual(addressed, ['ayame']);
  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const system = JSON.parse(body).messages[0].content;
    assert.match(system, /「アヤメ」が直接呼ばれました/u);
    const business = { kind: 'speech', speaker: ++calls === 1 ? 'yami' : 'ayame', text: 'ミカド様、急ぎの件でお迎えに来ました。' };
    return Response.json({ choices: [{ message: { content: JSON.stringify({ blocks: [
      business, { kind: 'speech', speaker: 'yami', text: 'アヤメ、少しだけ待ってちょうだい。' },
    ] }) } }] });
  });
  const reply = await generateReply({ scene, protagonist: 'ミカド' }, [], input, {
    cast: roster, addressed, apiKey: 'test-only', model: 'deepseek-ai/DeepSeek-V4-Pro',
  });
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(reply.blocks.filter(block => block.kind === 'speech').map(block => block.speaker), ['ayame', 'yami']);
});

test('同時に同じ場所を生成しても一度だけ課金 API を呼び、保存した画像を再利用する', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+sAAAAASUVORK5CYII=';
  const fetch = t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://api.deepinfra.com/v1/openai/images/generations');
    const { prompt, ...settings } = JSON.parse(request.body);
    assert.match(prompt, /星降る庭/u);
    assert.match(prompt, /Keep these elements out of the image: people/u);
    assert.deepEqual(settings, {
      model: 'black-forest-labs/FLUX-1.1-pro',
      size: '768x1024', n: 1, response_format: 'b64_json',
    });
    return Response.json({ data: [{ b64_json: png }] });
  });
  const first = createWorldAssets(db, testGenerator);
  const [left, right] = await Promise.all([first.ensure('place', '星降る庭'), first.ensure('place', '星降る庭')]);
  assert.deepEqual(left, right);
  assert.match(left.image, /^\/generated\/l[a-f0-9]+\?v=1$/u);
  const reopened = createWorldAssets(db, testGenerator);
  assert.deepEqual(await reopened.ensure('place', '星降る庭'), left);
  assert.equal(reopened.imageFor(left.id).mime, 'image/png');
  assert.equal(fetch.mock.callCount(), 1);
});

test('画像生成の422では、入力値を出さずに検証項目を案内する', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    assert.equal(JSON.parse(request.body).size, '832x1216');
    return Response.json({
      detail: [{ loc: ['body', 'size'], input: 'private-text' }, { loc: ['body', 'something-else'] }],
    }, { status: 422 });
  });
  await assert.rejects(requestImage({ apiKey: 'test-only', prompt: 'test prompt', kind: 'portrait' }), {
    message: 'DeepInfra の画像生成に失敗しました（HTTP 422）。 検証項目 size',
  });
});

test('透過できなかった原因と判定前の画像を残し、再起動後も最新の失敗を確認できる', async t => {
  const db = new DatabaseSync(':memory:');
  const directory = await mkdtemp(join(tmpdir(), 'noctalith-diagnostics-'));
  t.after(() => db.close());
  t.after(() => rm(directory, { recursive: true, force: true }));
  const history = Array.from({ length: 200 }, (_, index) => JSON.stringify({ index })).join('\n');
  await writeFile(join(directory, 'image-errors.jsonl'), history + '\n');
  await Promise.all(Array.from({ length: 21 }, (_, index) =>
    writeFile(join(directory, `n${'a'.repeat(24)}-2020-01-01T00-00-${String(index).padStart(2, '0')}-000Z-rejected.png`), 'old')));
  await writeFile(join(directory, 'keep.png'), 'other');
  const bytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: 'white' } }).png().toBuffer();
  const generator = { provider: 'webui', label: 'WebUI', generate: async () => ({ bytes, mime: 'image/png' }) };
  const assets = createWorldAssets(db, generator, directory);
  const failed = await assets.ensure('character', '試験のメイド');
  assert.equal(failed.imageStatus, 'failed');
  assert.equal(failed.imageError.code, 'PORTRAIT_BACKGROUND');
  assert.deepEqual(failed.imageError.details.failedChecks, ['PORTRAIT_BACKGROUND', 'PORTRAIT_TOO_WIDE', 'PORTRAIT_EDGE']);
  assert.equal(failed.imageError.details.requiredMargin, 8);
  assert.deepEqual(failed.imageError.details.attempts.map(attempt => attempt.code), ['PORTRAIT_BACKGROUND', 'PORTRAIT_BACKGROUND']);
  const lines = (await readFile(join(directory, 'image-errors.jsonl'), 'utf8')).trim().split('\n');
  const log = JSON.parse(lines.at(-1));
  assert.equal(lines.length, 200);
  assert.equal(JSON.parse(lines[0]).index, 1);
  assert.equal((await readdir(directory)).filter(name => name.endsWith('-rejected.png')).length, 20);
  assert.equal(await readFile(join(directory, 'keep.png'), 'utf8'), 'other');
  assert.equal(log.id, failed.id);
  assert.deepEqual(await readFile(join(directory, log.rawImage)), bytes);
  assert.equal(createWorldAssets(db, generator, directory).get(failed.id).imageStatus, 'failed');
});

test('現代の場所を場所名に沿う背景で生成し、古い背景の再生成にも新しい指示が届く', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const calls = [];
  const generator = { generate: async options => {
    calls.push(options);
    return { bytes: Buffer.from('mock-image'), mime: 'image/png' };
  } };
  const assets = createWorldAssets(db, generator);
  const gym = await assets.ensure('place', '筋トレルーム');
  const osaka = await assets.ensure('place', '大阪');
  const replacement = await assets.ensure('place', '大阪', { regenerate: true, detail: 'A view of Umeda at noon' });
  assert.match(calls[0].prompt, /dumbbell racks/u);
  assert.match(calls[1].prompt, /Osaka, Japan, in the present day/u);
  assert.match(calls[2].prompt, /A view of Umeda at noon/u);
  assert.ok(calls.every(call => !call.prompt.includes('gothic palace')));
  assert.match(gym.image, /\?v=1$/u);
  assert.equal(replacement.id, osaka.id);
  assert.match(replacement.image, /\?v=2$/u);
});

test('立ち絵の背景を透過し、登録済みキャラと同じ画像枠で頭の余白と足元をそろえる', async () => {
  const width = 128;
  const height = 128;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const foreground = y >= 11 && y < 117 && x >= 45 && x < 83;
      const offset = (y * width + x) * 3;
      pixels[offset] = foreground ? 180 : 0;
      pixels[offset + 1] = foreground ? 40 : 255;
      pixels[offset + 2] = foreground ? 35 : 0;
    }
  }
  const input = await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const output = await normalizePortrait(input);
  const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 640);
  assert.equal(info.height, 1138);
  assert.equal(info.channels, 4);
  const alpha = (x, y) => data[(y * info.width + x) * 4 + 3];
  assert.equal(alpha(320, 55), 0);
  assert.equal(alpha(320, 56), 255);
  assert.equal(alpha(15, 530), 0);
  assert.equal(alpha(320, 1137), 255);
  const opaque = await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer();
  await assert.rejects(normalizePortrait(opaque), /背景を分離/u);
});

test('WebUIの白い背景を透過し、人物の白い部分と緑の服は残す', async () => {
  const sprite = await sharp(Buffer.from(`
    <svg width="128" height="160" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="white"><stop stop-color="#f7f6f4"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>
      <rect width="128" height="160" fill="url(#white)"/>
      <rect x="44" y="12" width="40" height="136" fill="#252532"/>
      <rect x="55" y="25" width="18" height="18" fill="#fff"/>
      <rect x="50" y="63" width="28" height="44" fill="#00db00"/>
    </svg>
  `)).png().toBuffer();
  const output = await normalizePortrait(sprite);
  const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  assert.deepEqual(pixel(60, 500), [0, 0, 0, 0]);
  assert.deepEqual(pixel(320, 230), [255, 255, 255, 255]);
  assert.deepEqual(pixel(320, 630), [0, 219, 0, 255]);
});

test('Hires. fixで高解像度になった立ち絵を通常の透過画像枠に収める', async () => {
  const large = await sharp(Buffer.from(`
    <svg width="2304" height="3072" viewBox="0 0 128 160" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="128" height="160" fill="#fff"/>
      <rect x="44" y="12" width="40" height="136" fill="#252532"/>
    </svg>
  `)).png().toBuffer();
  const result = await sharp(await normalizePortrait(large)).metadata();
  assert.deepEqual([result.width, result.height, result.hasAlpha], [640, 1138, true]);
});

test('WebUIの背景判定に失敗した場合だけ構図を指定し直して1回再生成する', async t => {
  const width = 128;
  const height = 160;
  const invalid = await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer();
  const valid = await sharp(Buffer.from(`
    <svg width="128" height="160" xmlns="http://www.w3.org/2000/svg">
      <rect width="128" height="160" fill="#c2dcf0"/>
      <rect x="44" y="12" width="40" height="136" fill="#303039"/>
    </svg>
  `)).png().toBuffer();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const calls = [];
  const generator = { provider: 'webui', label: 'WebUI', async generate(options) {
    calls.push(options);
    return {
      bytes: calls.length === 1 ? invalid : valid, mime: 'image/png',
      generation: { ...options, seed: calls.length },
    };
  } };
  const assets = createWorldAssets(db, generator);
  const character = await assets.ensure('character', '試験のメイド');
  assert.equal(calls.length, 2);
  assert.match(calls[0].prompt, /white background/u);
  assert.match(calls[1].prompt, /zoomed out.*light blue background/u);
  assert.equal(character.transparentPortrait, true);
  assert.equal(character.imageError, undefined);
  assert.match(character.portrait, /\?v=1$/u);
  assert.equal(character.portraitGeneration, undefined);
  const { generation } = createWorldAssets(db, generator).portraitDetails(character.id);
  assert.deepEqual(generation, { ...calls[1], seed: 2 });
  assert.equal((await assets.ensure('character', '試験のメイド')).portrait, character.portrait);
  assert.equal(calls.length, 2);
});

test('WebUIの立ち絵に共通プロンプトと外見を送り、再生成でもネガティブを固定する', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'noctalith-portrait-prompts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const positive = 'solo, detailed illustration,';
  const negative = 'bad anatomy, cropped body、upper body\r\n';
  await Promise.all([
    writeFile(join(dir, 'prompt.txt'), positive),
    writeFile(join(dir, 'negative.txt'), '\uFEFF' + negative),
  ]);
  const templates = await loadPortraitPrompts(dir);
  const blank = await sharp({ create: { width: 128, height: 160, channels: 3, background: 'white' } }).png().toBuffer();
  const sprite = await sharp(Buffer.from(`
    <svg width="128" height="160" xmlns="http://www.w3.org/2000/svg">
      <rect width="128" height="160" fill="#c2dcf0"/>
      <rect x="44" y="12" width="40" height="136" fill="#303039"/>
    </svg>
  `)).png().toBuffer();
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    requests.push(JSON.parse(body));
    return Response.json({ images: [(requests.length === 1 ? blank : sprite).toString('base64')] });
  });
  const generator = createImageGenerator({ IMAGE_PROVIDER: 'webui', SD_WEBUI_LORA: '<lora:style:0.8>' });
  const assets = createWorldAssets(db, generator, undefined, templates);
  const character = await assets.ensure('character', '試験のメイド', { detail: 'silver hair, holding a tea tray' });
  assert.equal(character.transparentPortrait, true);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.ok(request.prompt.startsWith(positive + ' silver hair, holding a tea tray,'));
    assert.ok(request.prompt.endsWith('<lora:style:0.8>'));
    assert.equal(request.negative_prompt, negative);
  }
  assert.match(requests[0].prompt, /white background/u);
  assert.match(requests[1].prompt, /light blue background/u);
  assert.equal(assets.portraitDetails(character.id).generation.negativePrompt, negative);
  await assets.ensure('place', '星降る庭');
  assert.match(requests[2].prompt, /^Background illustration/u);
  assert.match(requests[2].negative_prompt, /people, character/u);
});

test('背景生成を待たずに場所を返し、完了後は同じ画像を再利用する', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const { promise, resolve } = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, 'fetch', () => promise);
  const world = createWorldAssets(db, testGenerator);
  const place = await world.ensure('place', 'テストの中庭', { deferImage: true });
  assert.equal(place.imageStatus, 'pending');
  assert.equal(place.image, undefined);
  assert.equal(world.list('place')[0].imageStatus, 'pending');
  resolve(Response.json({
    data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+sAAAAASUVORK5CYII=' }],
  }));
  const ready = await world.ensure('place', 'テストの中庭');
  assert.equal(ready.image, '/generated/' + place.id + '?v=1');
  assert.equal(ready.imageStatus, undefined);
  assert.equal(fetch.mock.callCount(), 1);
});

test('ミカドは入力を整え、相手との複数の受け答えを順番どおりに残す', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(request.body);
    assert.ok(!Object.hasOwn(payload, 'reasoning_effort'));
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      playerLines: ['シュカ、支度はできたか？'],
      blocks: [
        { kind: 'speech', speaker: 'protagonist', text: '相手より先に喋る台詞' },
        { kind: 'speech', speaker: 'shuka', text: 'もう済ませたぞ、若様。' },
        { kind: 'speech', speaker: 'ミカド', text: '助かる。雨具はどこだ？' },
        { kind: 'speech', speaker: 'shuka', text: '玄関に置いておいたぞ、若様。' },
        { kind: 'speech', speaker: 'protagonist', text: 'じゃあ、玄関で待ってるぞ。' },
        { kind: 'speech', speaker: 'shuka', text: 'うむ、すぐに行く。' },
      ],
    }) } }] });
  });
  const input = parseInput('シュカ準備できた？');
  const result = await generateReply({ scene: opening }, [], input, {
    model: 'Qwen/Qwen3-235B-A22B-Instruct-2507', apiKey: 'test-only', speakAsMikado: true,
  });
  assert.equal(input[0].text, 'シュカ準備できた？');
  assert.deepEqual(result.blocks.map(({ speaker, text }) => [speaker, text]), [
    ['protagonist', 'シュカ、支度はできたか？'],
    ['shuka', 'もう済ませたぞ、若様。'],
    ['protagonist', '助かる。雨具はどこだ？'],
    ['shuka', '玄関に置いておいたぞ、若様。'],
    ['protagonist', 'じゃあ、玄関で待ってるぞ。'],
    ['shuka', 'うむ、すぐに行く。'],
  ]);
  assert.equal(result.blocks[0].playerInput, true);
  assert.equal(fetch.mock.callCount(), 1);
});

test('ミカドの台詞が省略されたら、その一言だけ補って使用量を合算する', async t => {
  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(request.body);
    const answer = ++calls === 1 ? { blocks: [
      { kind: 'speech', speaker: 'shuka', text: 'もう済ませたぞ、若様。', expression: '喜び' },
      { kind: 'narration', speaker: 'shuka', text: 'シュカは扇を閉じた。', expression: '通常' },
    ] } : { text: 'ありがと。鍵は持ったか？', expression: '疑問' };
    if (calls === 1) assert.match(payload.messages[0].content, /"speaker":"protagonist","text":"直前の台詞/u);
    else assert.match(payload.messages.at(-1).content, /もう済ませたぞ/u);
    return Response.json({
      usage: { prompt_tokens: calls * 10, completion_tokens: calls },
      choices: [{ message: { content: JSON.stringify(answer) } }],
    });
  });
  const result = await generateReply({ scene: opening }, [], parseInput('シュカ準備できた？'), {
    model: 'Qwen/Qwen3-235B-A22B-Instruct-2507', apiKey: 'test-only', speakAsMikado: true,
  });
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(result.blocks.map(({ speaker, expression, expressionActor }) => [speaker, expression, expressionActor]), [
    ['protagonist', undefined, undefined],
    ['shuka', 'happy', undefined],
    ['protagonist', 'puzzled', undefined],
    [undefined, 'neutral', 'shuka'],
  ]);
  assert.deepEqual(result.usage, { input: 30, output: 3, cached: 0 });
});

test('ミカドの補完に失敗しても、生成済みの返答を残す', async t => {
  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (++calls > 1) throw new Error('test connection dropped');
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      blocks: [{ kind: 'speech', speaker: 'shuka', text: 'もちろんじゃ、若様。' }],
    }) } }] });
  });
  const result = await generateReply({ scene: opening }, [], parseInput('シュカも行くか？'), {
    model: 'Qwen/Qwen3-235B-A22B-Instruct-2507', apiKey: 'test-only', speakAsMikado: true,
  });
  assert.equal(result.blocks.at(-1).speaker, 'shuka');
  assert.equal(fetch.mock.callCount(), 2);
});
