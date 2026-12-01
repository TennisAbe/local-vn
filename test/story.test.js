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
    assert.deepEqual(messages.map(message => message.role), ['system', 'user', 'assistant', 'user']);
    assert.deepEqual(JSON.parse(messages.at(-1).content), coffeeInput);
    assert.equal(JSON.parse(messages[2].content).blocks.length, 2);
    const retry = messages[0].content.includes('前回の生成は転載が含まれ');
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
  await assert.rejects(generateReply(storySession, repeatedTurns, coffeeInput, 0, ollamaConfig), /繰り返しが続いた/);
  assert.equal(fetch.mock.callCount(), 2);
});

test('過去の返答とミカドの入力を連結した返信から新しいシュカの台詞だけを残す', async t => {
  const greeting = { kind: 'speech', text: 'おはよう、若様。' };
  const echo = { kind: 'speech', text: '漫画とか？' };
  const latestInput = parseInput('どうした具合でも悪いのか？');
  const history = [
    { input: parseInput('おはよう'), blocks: [greeting, repeatedNarration] },
    { input: parseInput(echo.text), blocks: [greeting, repeatedNarration, echo] },
  ];
  const newSpeech = { kind: 'speech', text: '元気じゃよ、若様。返事が遅くなってすまぬ。' };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /"protagonist":"ミカド"/);
    assert.match(messages[0].content, /「若様」はシュカが主人公に使う呼び名/);
    assert.equal(messages.at(-1).role, 'user');
    assert.deepEqual(JSON.parse(messages.at(-1).content), latestInput);
    assert.deepEqual(JSON.parse(messages.find(message => message.role === 'assistant').content).blocks, [greeting, repeatedNarration]);
    const blocks = [greeting, repeatedNarration, echo, { kind: 'speech', text: '「どうした、具合でも悪いのか？」' }];
    if (++calls === 1) blocks.push({ kind: 'narration', text: 'シュカは首をかしげる。' });
    else blocks.push(newSpeech);
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply(storySession, history, latestInput, 0, ollamaConfig);
  assert.equal(calls, 2);
  assert.deepEqual(reply.blocks, [{ ...newSpeech, speaker: 'shuka' }]);
});
