import assert from 'node:assert/strict';
import test from 'node:test';
import { cast } from '../characters.js';
import { generateReply, opening, parseInput } from '../story.js';

const roster = { ...cast, wise: { name: 'ワイズ' } };
const library = { ...opening, participants: ['shuka'] };
const garden = { ...opening, place: '温室', companion: 'wise', participants: ['wise'] };
const turn = (scene, raw, text) => ({
  scene, input: parseInput(raw), blocks: [{ kind: 'speech', speaker: scene.companion, text }],
});

test('別の場面の前のターンと古い約束を同じ物語から思い出す', async t => {
  const history = [
    turn(library, 'この天文台の鍵、持っていてくれる？', 'よかろう。明朝、若様にこの鍵を渡す約束じゃ。'),
    ...Array.from({ length: 9 }, (_, number) => turn(library, `雑談 ${number}`, `シュカの返事 ${number}`)),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const { messages } = JSON.parse(request.body);
    const prompt = messages[0].content;
    assert.match(prompt, /天文台の鍵/);
    assert.match(prompt, /明朝、若様にこの鍵を渡す約束/);
    assert.match(prompt, /シュカの返事 8/);
    assert.match(prompt, /「温室」へ移動済み/);
    assert.match(prompt, /現在発言できる話者の ID: wise（ワイズ）/);
    assert.match(prompt, /天文台の地図はワイズが持っている/);
    assert.equal(messages.length, 2);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      blocks: [{ kind: 'speech', speaker: 'wise', text: '地図なら私の手元にある。' }],
    }) } }] });
  });
  const result = await generateReply({
    scene: garden, protagonist: 'ミカド', memoryNote: '天文台の地図はワイズが持っている。',
  }, history, parseInput('天文台の鍵のこと、わかる？'), {
    cast: roster, model: 'deepseek-ai/DeepSeek-V4.1-Flash', apiKey: 'test-only',
  });
  assert.equal(result.blocks[0].speaker, 'wise');
  assert.equal(fetch.mock.callCount(), 1);
});

test('同じ場面の直近6ターンと関連するプロローグを送る', async t => {
  const history = Array.from({ length: 6 }, (_, number) => turn(library, `質問 ${number}`, `若様、返答 ${number} じゃ。`));
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const { messages } = JSON.parse(request.body);
    assert.equal(messages.filter(message => message.role === 'assistant').length, 6);
    assert.match(messages[0].content, /プロローグ.*星見祭は三年に一度だけ開かれる/u);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      blocks: [{ kind: 'speech', speaker: 'shuka', text: '若様、今年は晴れるとよいのう。' }],
    }) } }] });
  });
  await generateReply({
    scene: library, protagonist: 'ミカド',
    intro: [{ kind: 'narration', text: '星見祭は三年に一度だけ開かれる。' }],
  }, history, parseInput('星見祭について教えて'), {
    cast: roster, model: 'Qwen/Qwen3-235B-A22B-Instruct-2507', apiKey: 'test-only',
  });
});
