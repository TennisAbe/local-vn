import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateReply, opening, parseInput, validateBlocks } from '../story.js';

test('自由入力を順番に分類し、閉じていない記号を保持する', () => {
  assert.deepEqual(parseInput('おはよう。*窓へ歩く**振り返る*待って*'), [
    { kind: 'speech', speaker: 'protagonist', text: 'おはよう。' },
    { kind: 'narration', text: '窓へ歩く' },
    { kind: 'narration', text: '振り返る' },
    { kind: 'speech', speaker: 'protagonist', text: '待って*' },
  ]);
  assert.deepEqual(parseInput('**待って*'), [
    { kind: 'speech', speaker: 'protagonist', text: '**待って*' },
  ]);
  assert.deepEqual(parseInput(' * * '), []);
});

test('モデルから主人公の台詞・不明な話者・空の返信を受け入れない', () => {
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'protagonist', text: 'こんにちは' }] }));
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'unknown', text: 'こんにちは' }] }));
  assert.throws(() => validateBlocks({ blocks: [] }));
  assert.deepEqual(validateBlocks({ blocks: [{ kind: 'narration', speaker: 'shuka', text: ' 風が止む。 ' }] }),
    [{ kind: 'narration', text: '風が止む。' }]);
});

test('Ollama が話者を省略してもシュカの台詞として受け取る', async t => {
  const blocks = [
    { kind: 'speech', text: 'こんにちは、若様。' },
    { kind: 'narration', text: 'シュカが微笑む。' },
    { kind: 'speech', speaker: 'シュカ', text: '何か用かな？' },
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/api/chat');
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.format.properties.blocks.items.required, ['kind', 'text']);
    assert.equal(payload.format.properties.blocks.items.properties.speaker, undefined);
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply({ title: '夜明けの書庫', scene: opening }, [], parseInput('こんにちは'), 0,
    { model: 'qwen3:8b', ollamaUrl: 'http://127.0.0.1:11434' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply, { model: 'qwen3:8b', blocks: [
    { ...blocks[0], speaker: 'shuka' }, blocks[1], { ...blocks[2], speaker: 'shuka' },
  ] });
});

const repeatedNarration = { kind: 'narration', text: '薄曇りの空の下、書庫の静寂が更に深くなった。' };
const repeatedSpeech = { kind: 'speech', speaker: 'shuka', text: '若様、わらわもお腹が空いて参った。' };
const repeatedTurns = ['そんなことよりご飯食べよう', 'パスタにしよう'].map(raw => ({
  input: parseInput(raw), blocks: [repeatedNarration, repeatedSpeech],
}));
const coffeeInput = parseInput('やっぱりコーヒーにしよう');
const storySession = { title: '夜明けの書庫', scene: opening };
const ollamaConfig = { model: 'qwen3:8b', ollamaUrl: 'http://127.0.0.1:11434' };

test('提案が変わったときは履歴の重複を減らし、同じ台詞なら作り直す', async t => {
  const newSpeech = { kind: 'speech', text: 'コーヒーか。若様、わらわが淹れよう。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const { history, latestInput } = JSON.parse(messages.at(-1).content);
    assert.deepEqual(latestInput, coffeeInput);
    assert.equal(history.flatMap(turn => turn.blocks).length, 2);
    const retry = messages[0].content.includes('直前と同じ返信が生成されました');
    const blocks = retry ? [repeatedNarration, newSpeech] : [repeatedSpeech];
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply(storySession, repeatedTurns, coffeeInput, 0, ollamaConfig);
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(reply.blocks, [{ ...newSpeech, speaker: 'shuka' }]);
});

test('再試行でも同じ台詞なら新しいターン用の返信を返さない', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    message: { content: JSON.stringify({ blocks: [{ ...repeatedSpeech, text: '若様、わらわもお腹が空いて参った！' }] }) },
  }));
  await assert.rejects(generateReply(storySession, repeatedTurns, coffeeInput, 0, ollamaConfig), /直前と同じ返信が続いた/);
  assert.equal(fetch.mock.callCount(), 2);
});
