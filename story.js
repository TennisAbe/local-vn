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

async function requestBlocks(config, messages, signal) {
  let response;
  try {
    response = await fetch(new URL('/api/chat', config.ollamaUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: config.model, stream: false, think: false, format: replyFormat,
        options: { num_ctx: 4096, num_predict: 450, temperature: 0.7 },
        messages,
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
  return validateBlocks(reply);
}

function normalizeText(text) {
  return text.normalize('NFKC').replace(/[\s\p{P}]+/gu, '');
}

function replyText(blocks) {
  const speech = blocks.filter(block => block.kind === 'speech');
  return normalizeText((speech.length ? speech : blocks).map(block => block.text).join(''));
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

  const recent = turns.slice(-3);
  const previous = recent.at(-1);
  const inputText = parts => parts.map(part => [part.kind, normalizeText(part.text)]);
  const inputChanged = previous && JSON.stringify(inputText(input)) !== JSON.stringify(inputText(previous.input));
  const repeated = blocks => inputChanged && replyText(blocks) === replyText(previous.blocks);
  const seen = new Set();
  const history = recent.toReversed().map(turn => ({
    input: turn.input,
    blocks: turn.blocks.flatMap(({ kind, text }) => {
      const key = kind + ':' + normalizeText(text);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ kind, text }];
    }),
  })).reverse();
  const instructions = [
    '日本語のビジュアルノベル NOCTALITH の進行役です。',
    'シュカの設定を優先します。' + cast.shuka.profile,
    '今回の入力（latestInput）に直接応じてください。質問には具体的に答え、提案や話題の変更にはその内容に触れて反応してください。',
    '過去のやり取り（history）は状況の把握に使い、前と同じ台詞や情景描写の繰り返しは避けてください。必要なときだけ短い地の文を加えてください。',
    '主人公の発言・行動・内心を新しく決めないでください。ユーザーの地の文は既に確定した描写です。',
    'JSON の blocks に短い台詞や地の文を時系列で入れてください。各ブロックは kind と text を持ちます。シュカの台詞は speech、地の文は narration です。',
  ];
  const latest = { role: 'user', content: JSON.stringify({
    title: session.title, protagonist: session.protagonist, scene: session.scene, history, latestInput: input,
  }) };
  const signal = AbortSignal.timeout(90000);
  let blocks = await requestBlocks(config, [{ role: 'system', content: instructions.join('\n') }, latest], signal);
  if (repeated(blocks)) {
    instructions.push('直前と同じ返信が生成されました。今回の入力に含まれる具体的な話題に合わせて、新しい返信を返してください。');
    blocks = await requestBlocks(config, [{ role: 'system', content: instructions.join('\n') }, latest], signal);
    if (repeated(blocks)) throw new Error('直前と同じ返信が続いたため、保存しませんでした。入力はそのまま再送信できます。');
  }
  if (inputChanged && blocks.some(block => block.kind === 'speech')) {
    blocks = blocks.filter(block => block.kind !== 'narration' || !seen.has('narration:' + normalizeText(block.text)));
  }
  return { model: config.model, blocks };
}
