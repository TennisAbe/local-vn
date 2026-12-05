export const deepInfraModels = [
  { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash' },
  { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro' },
];

export async function requestDeepInfra({ apiKey, model, thinking, messages, maxTokens, signal }) {
  let response;
  try {
    response = await fetch('https://api.deepinfra.com/v1/openai/chat/completions', {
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
        response_format: { type: 'json_object' },
        reasoning_effort: thinking ? 'high' : 'none',
        max_tokens: maxTokens,
        ...(!thinking ? { temperature: 0.8 } : {}),
      }),
    });
  } catch {
    if (signal.aborted) throw new Error('DeepInfra の返信がタイムアウトしました。');
    throw new Error('DeepInfra API に接続できませんでした。インターネット接続を確認してください。');
  }

  if (!response.ok) {
    const errors = {
      401: 'DeepInfra API キーが無効です。.env.local の DEEPINFRA_API_KEY を確認してください。',
      402: 'DeepInfra の API 残高が不足しています。管理画面で残高を確認してください。',
      403: 'DeepInfra が API リクエストを許可しませんでした。アカウントとキーの設定を確認してください。',
      404: '選んだモデルを DeepInfra で利用できません。モデル選択から別のモデルをお試しください。',
      429: 'DeepInfra の利用制限に達しました。少し待ってから再送してください。',
    };
    throw new Error(errors[response.status] || `DeepInfra API がエラーを返しました（HTTP ${response.status}）。`);
  }

  try {
    return await response.json();
  } catch {
    if (signal.aborted) throw new Error('DeepInfra の返信がタイムアウトしました。');
    throw new Error('DeepInfra API の応答を読み取れませんでした。');
  }
}

export function parseDeepInfraAnswer(choice) {
  const content = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
  const fenced = content.match(/^```(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n```$/i);
  if (content) {
    try {
      return JSON.parse(fenced?.[1] ?? content);
    } catch {
      // Distinguish a truncated response from other malformed replies.
    }
  }
  if (choice?.finish_reason === 'length') throw new Error('DeepInfra の最終回答が生成上限で途中までになりました。');
  if (!content) throw new Error('DeepInfra から最終回答が届きませんでした。');
  throw new Error('DeepInfra の最終回答を JSON として読み取れませんでした。');
}

export function readDeepInfraUsage(usage) {
  if (!Number.isSafeInteger(usage?.prompt_tokens) || usage.prompt_tokens < 0
    || !Number.isSafeInteger(usage.completion_tokens) || usage.completion_tokens < 0) return undefined;
  const cache = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    input: usage.prompt_tokens,
    output: usage.completion_tokens,
    cached: Number.isSafeInteger(cache) && cache >= 0 && cache <= usage.prompt_tokens ? cache : 0,
  };
}
