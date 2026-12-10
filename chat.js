import { deepInfraModels } from './deepinfra.js';
import { setTimeout as delay } from 'node:timers/promises';

const chutesModels = [
  { id: 'dealignai/DeepSeek-V4.1-Flash-1017-UNCENSORED-TEE', name: 'DeepSeek V4.1 Flash UNCENSORED', label: 'Flash UC', thinking: true,
    thinkingKey: 'thinking', note: 'DeepSeek V4.1 Flash の調整版。現在の DeepSeek 系の台詞と同じ場面で比較しやすい候補です。', input: 0.25, output: 1.07 },
  { id: 'dealignai/GLM-5.3-Flash-UNCENSORED-TEE', name: 'GLM 5.3 Flash UNCENSORED', label: 'GLM UC', alwaysThinking: true,
    note: 'GLM系の調整版。思考を低強度で使用します。', input: 0.12, output: 0.45 },
  { id: 'orcarouter/Qwen3.8-27B-Uncensored-TEE', name: 'Qwen3.8 27B Uncensored', label: 'Qwen UC', thinking: true,
    thinkingKey: 'enable_thinking', note: 'Qwenの27B調整版。日本語の掛け合いやキャラごとの口調を比べられます。', input: 0.039, output: 1.25 },
  { id: 'coder3101/gemma-4-31B-it-heretic-TEE', name: 'Gemma 4 31B Heretic', label: 'Gemma Heretic', thinking: true,
    thinkingKey: 'enable_thinking', note: 'Gemma系の調整版。参考出力単価が低めの比較候補です。', input: 0.12, output: 0.37 },
  { id: 'OpenUncensored/Inkling-2-Mini-Uncensored-TEE', name: 'Inkling 2 Mini Uncensored', label: 'Inkling UC', thinking: true,
    thinkingKey: 'reasoning_effort', note: 'Inkling系の調整版。DeepSeekやQwenと台詞の運びを比べられます。', input: 0.1, output: 0.4 },
  { id: 'deepseek-ai/DeepSeek-V4.1-Flash-1017-TEE', name: 'DeepSeek V4.1 Flash 1017', label: 'Flash 1017', thinking: true,
    thinkingKey: 'thinking', note: 'Chutesで配信されるベースモデル。同じ接続先でUNCENSORED版との違いを比較できます。', input: 0.25, output: 1.07 },
];

export const chatProviders = {
  deepinfra: {
    id: 'deepinfra', name: 'DeepInfra', key: 'DEEPINFRA_API_KEY',
    endpoint: 'https://api.deepinfra.com/v1/openai/chat/completions', models: deepInfraModels,
  },
  chutes: {
    id: 'chutes', name: 'Chutes', key: 'CHUTES_API_KEY',
    endpoint: 'https://llm.chutes.ai/v1/chat/completions', models: chutesModels, customModel: true,
  },
};

export function chatProvider(id) {
  return typeof id === 'string' && Object.hasOwn(chatProviders, id) ? chatProviders[id] : undefined;
}

export function chatModel(provider, id) {
  const option = provider.models.find(model => model.id === id);
  if (option) return option;
  if (provider.customModel && typeof id === 'string' && id.length <= 160
    && /^[a-z\d][a-z\d_.-]*(?:\/[a-z\d][a-z\d_.-]*)?$/i.test(id)) {
    return { id, name: id, custom: true };
  }
}

function chatTemplate(option, thinking) {
  if (option?.alwaysThinking) return { reasoning_effort: 'low' };
  const key = option?.thinkingKey;
  if (!key) return undefined;
  return { [key]: key === 'reasoning_effort' ? (thinking ? 'high' : 'none') : thinking };
}

export async function requestChat({ provider, apiKey, model, thinking, messages, maxTokens, signal, maxRetries = 2 }) {
  const { name, key, endpoint } = provider;
  const option = chatModel(provider, model);
  const template = chatTemplate(option, thinking);
  let response;
  try {
    const options = {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
      },
      signal,
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        ...(!option?.custom && { response_format: { type: 'json_object' } }),
        ...(provider.id === 'deepinfra' && option?.thinking && { reasoning_effort: thinking ? 'high' : 'none' }),
        ...(template && { chat_template_kwargs: template }),
        max_tokens: maxTokens,
        ...(!thinking ? { temperature: 0.8 } : {}),
      }),
    };
    for (let attempt = 0; ; attempt++) {
      response = await fetch(endpoint, options);
      if (attempt === maxRetries || (response.status !== 429 && (response.status < 500 || response.status > 599))) break;
      const retryAfter = response.headers.get('Retry-After');
      const retryMs = retryAfter == null ? NaN : /^\d+$/u.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      if (retryMs > 10_000) break;
      await response.body?.cancel();
      await delay(Math.max(250 * 2 ** attempt, retryMs || 0), undefined, { signal });
    }
  } catch {
    if (signal?.aborted) throw new Error(`${name} の返信がタイムアウトしました。`);
    throw new Error(`${name} API に接続できませんでした。インターネット接続を確認してください。`);
  }

  if (!response.ok) {
    const errors = {
      401: `${name} API キーが無効です。.env.local の ${key} を確認してください。`,
      402: `${name} の API 残高が不足しています。管理画面で残高を確認してください。`,
      403: `${name} が API リクエストを許可しませんでした。アカウントとキーの設定を確認してください。`,
      404: `選んだモデルを ${name} で利用できません。モデルIDや配信状況を確認してください。`,
      429: `${name} の利用制限に達しました。少し待ってから再送してください。`,
    };
    throw new Error(errors[response.status] || `${name} API がエラーを返しました（HTTP ${response.status}）。`);
  }

  try {
    return await response.json();
  } catch {
    if (signal?.aborted) throw new Error(`${name} の返信がタイムアウトしました。`);
    throw new Error(`${name} API の応答を読み取れませんでした。`);
  }
}

export function parseChatAnswer(choice, provider) {
  let content = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
  if (provider.id === 'chutes') content = content.replace(/^<think>[\s\S]*?<\/think>\s*/u, '');
  const fenced = content.match(/^```(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n```$/i);
  if (content) {
    try {
      return JSON.parse(fenced?.[1] ?? content);
    } catch {
      // Distinguish a truncated response from other malformed replies.
    }
  }
  if (choice?.finish_reason === 'length') throw new Error(`${provider.name} の最終回答が生成上限で途中までになりました。`);
  if (!content) throw new Error(`${provider.name} から最終回答が届きませんでした。`);
  throw new Error(`${provider.name} の最終回答を JSON として読み取れませんでした。`);
}

export function readChatUsage(usage) {
  if (!Number.isSafeInteger(usage?.prompt_tokens) || usage.prompt_tokens < 0
    || !Number.isSafeInteger(usage.completion_tokens) || usage.completion_tokens < 0) return undefined;
  const cache = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    input: usage.prompt_tokens,
    output: usage.completion_tokens,
    cached: Number.isSafeInteger(cache) && cache >= 0 && cache <= usage.prompt_tokens ? cache : 0,
  };
}
