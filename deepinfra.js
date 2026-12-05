export const deepInfraModels = [
  { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash', label: 'Flash', thinking: true, note: '初期設定。日本語の会話を低コストで続けたい場合に。', input: 0.14, output: 0.42 },
  { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro', label: 'V4 Pro', thinking: true, note: '複数人で話す場面や、長い文脈に沿った応答を重視する場合に。', input: 1.3, output: 2.6 },
  { id: 'deepseek-ai/DeepSeek-V3.2', name: 'DeepSeek V3.2', label: 'V3.2', thinking: true, note: 'V4 系と台詞の調子を比較できる、比較的低単価な選択肢。', input: 0.26, output: 0.38 },
  { id: 'Qwen/Qwen3-235B-A22B-Instruct-2507', name: 'Qwen3 235B Instruct', label: 'Qwen3', thinking: false, note: '日本語を含む多言語の指示応答向け。Thinking 切り替えなし。', input: 0.09, output: 0.55 },
  { id: 'mistralai/Mistral-Small-3.2-24B-Instruct-2506', name: 'Mistral Small 3.2', label: 'Mistral', thinking: false, note: '低単価で会話を試せる24Bモデル。日本語のキャラ口調は比較が必要。', input: 0.075, output: 0.2 },
  { id: 'moonshotai/Kimi-K2.6', name: 'Kimi K2.6', label: 'Kimi', thinking: true, note: '長い文脈や複数の条件に対応する比較候補。出力単価は高め。', input: 0.75, output: 3.5 },
];

export async function requestImage({ apiKey, prompt }) {
  const response = await fetch('https://api.deepinfra.com/v1/openai/images/generations', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'black-forest-labs/FLUX-1-schnell',
      prompt,
      size: '1024x1024',
      n: 1,
      response_format: 'b64_json',
    }),
  });
  if (!response.ok) {
    const body = response.status === 422 ? await response.json().catch(() => null) : null;
    const fields = new Set();
    const detail = Array.isArray(body?.detail) ? body.detail : [];
    for (const error of detail) {
      const field = Array.isArray(error?.loc) ? error.loc.at(-1) : null;
      if (['model', 'size', 'prompt', 'n', 'response_format'].includes(field)) fields.add(field);
    }
    const param = body?.error?.param;
    if (['model', 'size', 'prompt', 'n', 'response_format'].includes(param)) fields.add(param);
    const validation = fields.size ? ` 検証項目 ${[...fields].join('、')}` : '';
    throw new Error(`DeepInfra の画像生成に失敗しました（HTTP ${response.status}）。${validation}`);
  }
  const encoded = (await response.json())?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || encoded.length > 12_000_000) throw new Error('画像を読み取れませんでした。');
  const bytes = Buffer.from(encoded, 'base64');
  const mime = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw new Error('画像の形式を確認できませんでした。');
  return { bytes, mime };
}
