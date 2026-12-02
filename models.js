export const suggestedModels = [
  { name: 'qwen3:4b', note: '軽め。日本語の会話を試す候補' },
  { name: 'qwen2.5:3b', note: '軽め。小さいモデルで速度を比較' },
  { name: 'gemma3:4b', note: '軽め。多言語モデルで文章表現を比較' },
  { name: 'llama3.2:3b', note: '軽め。対話のテンポを比較' },
  { name: 'qwen3:8b', note: '現在使っているモデルとの比較基準' },
  { name: 'qwen2.5:7b', note: '日本語の台詞や設定への追従を比較' },
  { name: 'aya-expanse:8b', note: '多言語向け。日本語の語彙や口調を比較' },
  { name: 'mistral:7b', note: '別系統。台詞や地の文の癖を比較' },
  { name: 'llama3.1:8b', note: '別系統。会話の一貫性を比較' },
  { name: 'gemma3:12b', note: '重め。8GB VRAMでは速度が落ちる場合あり' },
  { name: 'mistral-nemo:12b', note: '重め。地の文や語彙を比較' },
];

export function supportsThinking(model) {
  return typeof model === 'string' && /^qwen3(?=[:.-]|$)/i.test(model);
}

export async function installedModels(baseUrl) {
  const response = await fetch(new URL('/api/tags', baseUrl), { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error('Ollama のモデル一覧を取得できませんでした。');
  const { models } = await response.json();
  return [...new Set(models.map(item => item.name || item.model).filter(name => typeof name === 'string' && name))].sort();
}
