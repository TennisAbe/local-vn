import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { cast } from '../characters.js';
import { requestImage } from '../deepinfra.js';
import { prepareScene } from '../scenes.js';
import { generateReply, opening, parseInput } from '../story.js';
import { createWorldAssets, newCharacterNames } from '../world-assets.js';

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

test('同時に同じ場所を生成しても一度だけ課金 API を呼び、保存した画像を再利用する', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+sAAAAASUVORK5CYII=';
  const fetch = t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://api.deepinfra.com/v1/openai/images/generations');
    const { prompt, ...settings } = JSON.parse(request.body);
    assert.match(prompt, /星降る庭/u);
    assert.deepEqual(settings, {
      model: 'black-forest-labs/FLUX-1-schnell',
      size: '1024x1024', n: 1, response_format: 'b64_json',
    });
    return Response.json({ data: [{ b64_json: png }] });
  });
  const first = createWorldAssets(db, 'test-only');
  const [left, right] = await Promise.all([first.ensure('place', '星降る庭'), first.ensure('place', '星降る庭')]);
  assert.deepEqual(left, right);
  assert.match(left.image, /^\/generated\/l[a-f0-9]+$/u);
  const reopened = createWorldAssets(db, 'test-only');
  assert.deepEqual(await reopened.ensure('place', '星降る庭'), left);
  assert.equal(reopened.imageFor(left.id).mime, 'image/png');
  assert.equal(fetch.mock.callCount(), 1);
});

test('画像生成の422では、入力値を出さずに検証項目を案内する', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    detail: [{ loc: ['body', 'size'], input: 'private-text' }, { loc: ['body', 'something-else'] }],
  }, { status: 422 }));
  await assert.rejects(requestImage({ apiKey: 'test-only', prompt: 'test prompt' }), {
    message: 'DeepInfra の画像生成に失敗しました（HTTP 422）。 検証項目 size',
  });
});

test('ミカドは入力を整え、相手のあとに一度だけ自動で話す', async t => {
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    const payload = JSON.parse(request.body);
    assert.ok(!Object.hasOwn(payload, 'reasoning_effort'));
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      playerLines: ['シュカ、支度はできたか？'],
      blocks: [
        { kind: 'speech', speaker: 'protagonist', text: '相手より先に喋る台詞' },
        { kind: 'speech', speaker: 'shuka', text: 'もう済ませたぞ、若様。' },
        { kind: 'speech', speaker: 'ミカド', text: 'じゃあ、そろそろ出るか。' },
        { kind: 'speech', speaker: 'protagonist', text: '二度目の自動返答' },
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
    ['protagonist', 'じゃあ、そろそろ出るか。'],
  ]);
  assert.equal(result.blocks[0].playerInput, true);
});
