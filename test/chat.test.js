import assert from 'node:assert/strict';
import test from 'node:test';
import { chatModel, chatProviders, requestChat } from '../chat.js';
import { generateReply, opening, parseInput } from '../story.js';

const chutes = chatProviders.chutes;

test('Chutesの会話ではモデル別の思考設定を送り、JSONとトークン使用量を読み取る', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    calls.push({ url, headers: request.headers, payload: JSON.parse(request.body) });
    return Response.json({
      choices: [{ message: { content: JSON.stringify({
        blocks: [{ kind: 'speech', speaker: 'shuka', text: 'よいとも、若様。少し歩こうではないか。' }],
      }) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 77, prompt_tokens_details: { cached_tokens: 400 } },
    });
  });
  const modes = [
    ['dealignai/DeepSeek-V4.1-Flash-1017-UNCENSORED-TEE', false, { thinking: false }],
    ['orcarouter/Qwen3.8-27B-Uncensored-TEE', true, { enable_thinking: true }],
    ['dealignai/GLM-5.3-Flash-UNCENSORED-TEE', true, { reasoning_effort: 'low' }],
  ];
  for (const [model, thinking] of modes) {
    const reply = await generateReply({ scene: opening }, [], parseInput('一緒に散歩しよう'), {
      provider: chutes, apiKey: 'test-chutes-only', model, thinking,
    });
    assert.equal(reply.model, model);
    assert.deepEqual(reply.usage, { input: 1000, output: 77, cached: 400 });
  }
  assert.equal(calls.length, 3);
  for (const [index, { url, headers, payload }] of calls.entries()) {
    assert.equal(url, 'https://llm.chutes.ai/v1/chat/completions');
    assert.equal(headers.Authorization, 'Bearer test-chutes-only');
    assert.equal(payload.model, modes[index][0]);
    assert.deepEqual(payload.chat_template_kwargs, modes[index][2]);
    assert.deepEqual(payload.response_format, { type: 'json_object' });
    assert.ok(!Object.hasOwn(payload, 'reasoning_effort'));
  }
});

test('Chutesに直接入力したモデルでは、プロンプトで指定したJSON回答を読み取る', async t => {
  const model = 'example/Alternate-Uncensored';
  assert.equal(chatModel(chutes, model).custom, true);
  assert.equal(chatModel(chatProviders.deepinfra, model), undefined);
  assert.equal(chatModel(chutes, 'https://example.com/v1'), undefined);
  let payload;
  t.mock.method(globalThis, 'fetch', async (_, request) => {
    payload = JSON.parse(request.body);
    return Response.json({ choices: [{ message: { content: [
      '<think>テスト用の思考</think>',
      '```json',
      JSON.stringify({ blocks: [{ kind: 'speech', speaker: 'shuka', text: '若様、楽しみにしておるぞ。' }] }),
      '```',
    ].join('\n') } }] });
  });
  const reply = await generateReply({ scene: opening }, [], parseInput('ピクニックに行こう'), {
    provider: chutes, apiKey: 'test-only', model,
  });
  assert.equal(payload.model, model);
  assert.ok(!Object.hasOwn(payload, 'response_format'));
  assert.equal(reply.blocks[0].speaker, 'shuka');
});

test('Chutes のキーが拒否されたら、設定するキーを特定できる', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  await assert.rejects(requestChat({
    provider: chutes, apiKey: 'invalid-test-key', model: chutes.models[0].id, messages: [],
    maxTokens: 1000, signal: AbortSignal.timeout(3000),
  }), /Chutes API キーが無効です。.*CHUTES_API_KEY/u);
});
