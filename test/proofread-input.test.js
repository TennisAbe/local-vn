import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatProviders } from '../chat.js';
import { proofreadInput } from '../proofread-input.js';

const chat = { provider: chatProviders.deepinfra, apiKey: 'test-only', model: 'deepseek-ai/DeepSeek-V4.1-Flash' };
const completion = text => Response.json({ usage: { prompt_tokens: 50, completion_tokens: 12 },
  choices: [{ message: { content: JSON.stringify({ text }) } }] });

test('名前と変換ミスを直し、行動と台詞の区切りや使用量を維持する', async t => {
  const raw = '*食銅へ向かう*\nスイイ、待ってくれ';
  const names = ['ミカド', 'スイ'];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { messages } = JSON.parse(body);
    assert.deepEqual(JSON.parse(messages.at(-1).content), { text: raw, names });
    return completion('*食堂へ向かう*\nスイ、待ってくれ');
  });
  const result = await proofreadInput(raw, names, chat);
  assert.equal(result.text, '*食堂へ向かう*\nスイ、待ってくれ');
  assert.deepEqual(result.usage, { input: 50, output: 12, cached: 0 });
  assert.equal(fetch.mock.callCount(), 1);
});

test('校正で入力の構文や数字が変わった場合とAPIエラー時は原文のまま進める', async t => {
  const responses = [completion('3時に出発する'), completion('*4時に出発する*'), new Response(null, { status: 429 })];
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const raw = '*3時に出発する*';
  for (let i = 0; i < 3; i++) assert.equal((await proofreadInput(raw, [], chat)).text, raw);
  assert.equal(fetch.mock.callCount(), 3);
});
