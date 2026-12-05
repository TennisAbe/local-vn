export const deepInfraModels = [
  { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash', label: 'Flash', thinking: true, note: '初期設定。日本語の会話を低コストで続けたい場合に。', input: 0.14, output: 0.42 },
  { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro', label: 'V4 Pro', thinking: true, note: '複数人で話す場面や、長い文脈に沿った応答を重視する場合に。', input: 1.3, output: 2.6 },
  { id: 'deepseek-ai/DeepSeek-V3.2', name: 'DeepSeek V3.2', label: 'V3.2', thinking: true, note: 'V4 系と台詞の調子を比較できる、比較的低単価な選択肢。', input: 0.26, output: 0.38 },
  { id: 'Qwen/Qwen3-235B-A22B-Instruct-2507', name: 'Qwen3 235B Instruct', label: 'Qwen3', thinking: false, note: '日本語を含む多言語の指示応答向け。Thinking 切り替えなし。', input: 0.09, output: 0.55 },
  { id: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506', name: 'Mistral Small 3.2', label: 'Mistral', thinking: false, note: '低単価で会話を試せる24Bモデル。日本語のキャラ口調は比較が必要。', input: 0.075, output: 0.2 },
  { id: 'moonshotai/Kimi-K2.6', name: 'Kimi K2.6', label: 'Kimi', thinking: true, note: '長い文脈や複数の条件に対応する比較候補。出力単価は高め。', input: 0.75, output: 3.5 },
];

export function deepInfraModel(id) {
  return deepInfraModels.find(model => model.id === id);
}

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
        ...(deepInfraModel(model)?.thinking && { reasoning_effort: thinking ? 'high' : 'none' }),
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

export async function requestImage({ apiKey, prompt, size }) {
  const response = await fetch('https://api.deepinfra.com/v1/openai/images/generations', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, size, n: 1, response_format: 'b64_json' }),
  });
  if (!response.ok) throw new Error(`DeepInfra の画像生成に失敗しました（HTTP ${response.status}）。`);
  const encoded = (await response.json())?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 12_000_000) throw new Error('画像を読み取れませんでした。');
  const bytes = Buffer.from(encoded, 'base64');
  const mime = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw new Error('画像の形式を確認できませんでした。');
  return { bytes, mime };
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
