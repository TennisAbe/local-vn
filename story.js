export const cast = {
  protagonist: { name: 'ミカド' },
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

function blockKey({ kind, text }) {
  return kind + ':' + normalizeText(text);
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
  const protagonistText = new Set([...recent.flatMap(turn => turn.input), ...input].map(block => normalizeText(block.text)));
  const seen = new Set((session.intro ?? []).map(blockKey));
  const history = recent.flatMap(turn => {
    const blocks = turn.blocks.filter(block => {
      const key = blockKey(block);
      if (seen.has(key) || protagonistText.has(normalizeText(block.text))) return false;
      seen.add(key);
      return true;
    }).map(({ kind, text }) => ({ kind, text }));
    if (!blocks.length) return [];
    return [
      { role: 'user', content: JSON.stringify(turn.input) },
      { role: 'assistant', content: JSON.stringify({ blocks }) },
    ];
  });
  const protagonist = session.protagonist ?? cast.protagonist.name;
  const instructions = [
    '日本語のビジュアルノベル NOCTALITH の進行役です。',
    '舞台設定: ' + JSON.stringify({ title: session.title, protagonist, scene: session.scene }),
    'user はプレイヤーの入力です。kind=speech は主人公の台詞、kind=narration は場面を進める地の文です。主人公の名前は舞台設定の protagonist です。「若様」はシュカが主人公に使う呼び名です。' + cast.shuka.profile,
    '台詞での誘いや提案には、シュカ自身の気持ちで答えてください。誘いだけで出来事が起きたとは扱いません。',
    '地の文に完了した出来事が書かれていれば、過去の返答と違っていても、今回起きた事実として受け取ってください。出来事をもう一度演じたり、起きなかったことにしたりせず、その直後の反応から続けてください。「〜しようとする」など、試みと書かれた行動は結果が未確定です。',
    '最後の user メッセージに対する次の返信だけを返してください。質問には具体的に答え、提案や話題の変更にはその内容に触れてください。',
    '過去の会話や最後の user の言葉を転載しないでください。主人公の発言・行動・内心を追加しないでください。',
    'シュカの台詞は「来たか、若様。」のように簡潔な口調を基準にし、明示されていない役目や義務を新しく作って返答の理由にしないでください。',
    'JSON の blocks に新しいシュカの台詞（kind=speech）と、必要な場合だけ短い三人称の地の文（kind=narration）を入れてください。各ブロックには kind と text を入れます。',
  ];
  const latest = { role: 'user', content: JSON.stringify(input) };
  const signal = AbortSignal.timeout(90000);

  for (let attempt = 0; attempt < 2; attempt++) {
    const requested = await requestBlocks(config, [{ role: 'system', content: instructions.join('\n') }, ...history, latest], signal);
    const blocks = requested.filter(block => !seen.has(blockKey(block)) && !protagonistText.has(normalizeText(block.text)));
    const removedAllSpeech = requested.some(block => block.kind === 'speech') && !blocks.some(block => block.kind === 'speech');
    if (blocks.length && !removedAllSpeech) return { model: config.model, blocks };
    instructions.push('前回の生成は転載が含まれ、新しい返答になっていませんでした。最後の user の入力に直接答える新しいシュカの台詞を返してください。');
  }
  throw new Error('過去の返信や主人公の言葉の繰り返しが続いたため、保存しませんでした。');
}
