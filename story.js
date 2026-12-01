export const cast = {
  protagonist: { name: '主人公' },
  shuka: { name: 'シュカ', profile: '一人称は「わらわ」。主人公を必ず「若様」と呼ぶ。' },
};

export const opening = {
  place: '古書庫',
  time: '夜明け',
  weather: '薄曇り',
  mood: '静寂',
};

export const initialBlocks = [
  { kind: 'narration', text: '書庫の窓に夜明けの光が差す。' },
  { kind: 'speech', speaker: 'shuka', text: '来たか、若様。' },
];

export const replyFormat = {
  type: 'object',
  additionalProperties: false,
  required: ['blocks'],
  properties: {
    blocks: {
      type: 'array', minItems: 1, maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'text'],
        properties: {
          kind: { type: 'string', enum: ['speech', 'narration'] },
          text: { type: 'string', minLength: 1, maxLength: 1200 },
        },
      },
    },
  },
};

export function parseInput(raw) {
  const segments = [];
  let position = 0;
  const append = (kind, text) => {
    if (text.trim()) segments.push({ kind, text, ...(kind === 'speech' && { speaker: 'protagonist' }) });
  };
  // Empty pairs stay literal. An unmatched delimiter stays in the remaining speech.
  for (const match of raw.matchAll(/\*\*|\*([^*]+)\*/g)) {
    if (match[1] === undefined) continue;
    append('speech', raw.slice(position, match.index));
    append('narration', match[1]);
    position = match.index + match[0].length;
  }
  append('speech', raw.slice(position));
  return segments;
}

export function validateBlocks(reply) {
  if (!Array.isArray(reply?.blocks) || reply.blocks.length < 1 || reply.blocks.length > 8) {
    throw new Error('返信に有効な発言ブロックがありません。');
  }
  return reply.blocks.map(block => {
    if (typeof block?.text !== 'string' || !block.text.trim() || block.text.length > 1200) {
      throw new Error('返信の本文が不正です。');
    }
    if (block.kind === 'narration') return { kind: 'narration', text: block.text.trim() };
    // Shuka is the sole speaker the model can write in this scenario.
    if (block.kind === 'speech' && (block.speaker == null || ['shuka', cast.shuka.name].includes(block.speaker))) {
      return { kind: 'speech', speaker: 'shuka', text: block.text.trim() };
    }
    throw new Error('返信に未対応の話者または発言形式があります。');
  });
}

export async function generateReply(session, turns, input, attempt, config) {
  if (!config.model) {
    const replies = [
      'わらわが戻ったのは夜明け前じゃ。若様、この書を見ていただけるか？',
      '若様、話はゆっくり聞こう。わらわが持ち帰った書にも、妙な書き込みがあってな。',
      'わらわも気になっておった。若様、まずこの頁を開いてみよう。',
    ];
    return { model: 'デモ応答', blocks: [
      { kind: 'narration', text: 'シュカは古びた本に栞を挟み、静かに閉じる。' },
      { kind: 'speech', speaker: 'shuka', text: replies[(turns.length + attempt) % replies.length] },
    ] };
  }

  let response;
  try {
    response = await fetch(new URL('/api/chat', config.ollamaUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        model: config.model, stream: false, think: false, format: replyFormat,
        options: { num_ctx: 4096, num_predict: 450, temperature: 0.7 },
        messages: [
          { role: 'system', content: [
            '日本語のビジュアルノベル NOCTALITH の進行役です。',
            'シュカの設定を優先します。' + cast.shuka.profile,
            '主人公の発言・行動・内心を新しく決めないでください。ユーザーの地の文は既に確定した描写です。',
            '短い台詞や地の文を、時系列に沿って JSON の blocks として返してください。',
            '台詞はシュカのみで kind=speech、地の文は kind=narration です。各ブロックには kind と text を入れてください。',
            '出力例: {"blocks":[{"kind":"speech","text":"おはよう、若様。"}]}',
          ].join('\n') },
          { role: 'user', content: JSON.stringify({
            title: session.title, protagonist: session.protagonist,
            scene: session.scene,
            history: turns.slice(-4).map(({ input, blocks }) => ({
              input, blocks: blocks.map(({ kind, text }) => ({ kind, text })),
            })),
            input,
          }) },
        ],
      }),
    });
  } catch {
    throw new Error('Ollama に接続できないか、応答がタイムアウトしました。');
  }
  if (!response.ok) throw new Error('Ollama が応答を返せませんでした。接続とモデル名を確認してください。');
  let reply;
  try {
    const data = await response.json();
    reply = JSON.parse(data.message.content);
  } catch {
    throw new Error('Ollama の返信が JSON 形式ではありません。');
  }
  return { model: config.model, blocks: validateBlocks(reply) };
}
