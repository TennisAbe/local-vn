import { cast, characterProfile, characterPrompt, companionFor, DEFAULT_COMPANION, dialogueCheck } from './characters.js';
import { supportsThinking } from './models.js';

export const opening = {
  place: '古書庫',
  time: '夜明け',
  weather: '薄曇り',
  mood: '静寂',
  companion: DEFAULT_COMPANION,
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

const narratedReplyFormat = {
  ...replyFormat,
  required: ['event', 'blocks'],
  properties: {
    event: { type: 'string', minLength: 1, maxLength: 1200 },
    blocks: { ...replyFormat.properties.blocks, maxItems: 7 },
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

export function validateBlocks(reply, speaker = DEFAULT_COMPANION, character = cast[speaker]) {
  if (!Array.isArray(reply?.blocks) || reply.blocks.length < 1 || reply.blocks.length > 8) {
    throw new Error('返信に有効な発言ブロックがありません。');
  }
  return reply.blocks.map(block => {
    if (typeof block?.text !== 'string' || !block.text.trim() || block.text.length > 1200) {
      throw new Error('返信の本文が不正です。');
    }
    if (block.kind === 'narration') return { kind: 'narration', text: block.text.trim() };
    if (block.kind === 'speech' && (block.speaker == null || [speaker, character?.name].includes(block.speaker))) {
      return { kind: 'speech', speaker, text: block.text.trim() };
    }
    throw new Error('返信に未対応の話者または発言形式があります。');
  });
}

class OllamaAnswerError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

function parseOllamaAnswer(data) {
  const content = typeof data?.message?.content === 'string' ? data.message.content : '';
  const finalAnswer = content.trim().replace(/^<think>[\s\S]*?<\/think>\s*/i, '').trim();
  const fenced = finalAnswer.match(/^```(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n```$/i);
  if (finalAnswer) {
    try {
      return JSON.parse(fenced?.[1] ?? finalAnswer);
    } catch {
      // Inspect the stop reason below to distinguish truncation from invalid JSON.
    }
  }
  if (data?.done_reason === 'length') {
    throw new OllamaAnswerError('length', '生成上限に達し、Ollama の最終回答が途中で止まりました。');
  }
  if (!finalAnswer) {
    throw new OllamaAnswerError('empty', 'Ollama から最終回答が届きませんでした。');
  }
  throw new OllamaAnswerError('json', 'Ollama の最終回答を JSON として読み取れませんでした。');
}

async function requestBlocks(config, messages, { format, signal, thinking, moreRoom }) {
  let response;
  try {
    response = await fetch(new URL('/api/chat', config.ollamaUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: config.model, stream: false, format,
        ...(thinking !== undefined ? { think: thinking } : {}),
        options: {
          num_ctx: moreRoom ? 6144 : 4096,
          num_predict: moreRoom ? 3072 : thinking ? 2048 : 1150,
          temperature: 0.8,
        },
        messages,
      }),
    });
  } catch {
    throw new Error('Ollama に接続できないか、応答がタイムアウトしました。');
  }
  if (!response.ok) {
    const error = thinking && response.status === 400 ? await response.json().catch(() => null) : null;
    if (/does not support thinking|thinking is not supported/i.test(error?.error ?? '')) {
      throw new Error('この Ollama モデルでは思考モードが使えません。モデル選択でオフにしてください。');
    }
    throw new Error('Ollama が応答を返せませんでした。接続とモデル名を確認してください。');
  }
  let data;
  try {
    data = await response.json();
  } catch {
    if (signal.aborted) throw new Error('Ollama の返信がタイムアウトしました。軽いモデルを選ぶと改善することがあります。');
    throw new Error('Ollama の API 応答を読み取れませんでした。');
  }
  return parseOllamaAnswer(data);
}

function normalizeText(text) {
  return text.normalize('NFKC').replace(/[\s\p{P}]+/gu, '');
}

function blockKey({ kind, text }) {
  return kind + ':' + normalizeText(text);
}

export async function generateReply(session, turns, input, attempt, config) {
  const roster = config.cast ?? cast;
  const speaker = companionFor(session.scene, roster);
  const character = roster[speaker];
  if (!config.model) {
    if (speaker !== DEFAULT_COMPANION) return { model: 'デモ応答', blocks: [
      { kind: 'narration', text: character.name + 'がこちらに目を向ける。' },
      { kind: 'speech', speaker, text: '話を聞こう。何があった？' },
    ] };
    const replies = [
      'わらわが戻ったのは夜明け前じゃ。若様、この書を見ていただけるか？',
      '若様、話はゆっくり聞こう。わらわが持ち帰った書にも、妙な書き込みがあってな。',
      'わらわも気になっておった。若様、まずこの頁を開いてみよう。',
    ];
    return { model: 'デモ応答', blocks: [
      { kind: 'narration', text: 'シュカは古びた本に栞を挟み、静かに閉じる。' },
      { kind: 'speech', speaker, text: replies[(turns.length + attempt) % replies.length] },
    ] };
  }

  const protagonist = session.protagonist ?? cast.protagonist.name;
  const { pronoun, address } = characterProfile(character);
  const characterVoice = { id: speaker, name: character.name, pronoun, address };
  const checkDialogue = dialogueCheck(character, protagonist);
  const recent = turns.slice(-3).filter(turn => companionFor(turn.scene, roster) === speaker);
  const protagonistText = new Set([...recent.flatMap(turn => turn.input), ...input].map(block => normalizeText(block.text)));
  const seen = new Set((session.intro ?? []).map(blockKey));
  const history = recent.flatMap(turn => {
    const blocks = turn.blocks.filter(block => {
      const key = blockKey(block);
      if (seen.has(key) || protagonistText.has(normalizeText(block.text)) || (block.kind === 'speech' && checkDialogue(block.text))) return false;
      seen.add(key);
      return true;
    }).map(({ kind, text }) => ({ kind, text }));
    if (!blocks.length) return [];
    return [
      { role: 'user', content: JSON.stringify(turn.input) },
      { role: 'assistant', content: JSON.stringify({ blocks }) },
    ];
  });
  const protagonistCharacter = Object.values(roster).find(person => person.name === protagonist);
  const protagonistContext = protagonistCharacter ? characterPrompt(protagonistCharacter).slice(0, 340) : '';
  const hasNarration = input.some(part => part.kind === 'narration');
  const instructions = [
    '日本語のビジュアルノベル NOCTALITH の進行役です。',
    '舞台設定: ' + JSON.stringify({ title: session.title, protagonist, scene: session.scene }),
    'user はプレイヤーの入力です。kind=speech は主人公の台詞、kind=narration は場面を進める地の文です。主人公の名前は舞台設定の protagonist です。',
    '会話相手は「' + character.name + '」です。\n' + characterPrompt(character),
    'プロフィールの一人称・呼び方・口調は台詞の固定設定です。過去の返信と食い違う場合はプロフィールを優先してください。本人の台詞で自分を第三者のように評さず、一人称は必要なときだけ設定どおりに使ってください。一人称が未設定なら、自然に省略できる限り省略してください。',
    ...(protagonistContext ? ['主人公のプロフィール（背景の資料）:\n' + protagonistContext] : []),
    '台詞での誘いや提案には、会話相手自身の気持ちで答えてください。誘いだけで出来事が起きたとは扱いません。',
    '地の文に完了した出来事が書かれていれば、過去の返答と違っていても、今回起きた事実として受け取ってください。今回の出来事の瞬間を省略せず、一度だけ新しい言葉で具体的に描写し、その直後の反応から続けてください。たとえば口づけなら、触れる瞬間の間合いや会話相手の息・表情の変化を描き、もう一度するように頼む場面へ戻さないでください。「〜しようとする」など、試みと書かれた行動は結果が未確定です。',
    '最後の user メッセージに対する次の返信だけを返してください。質問には具体的に答え、提案や話題の変更にはその内容に触れてください。',
    '過去の会話や最後の user の言葉を転載しないでください。新しく描ける動作・表情・内心は会話相手のものです。主人公が何を言い、どう動き、どう感じたかはユーザーの入力を越えて決めないでください。',
    '台詞は声に出して自然な日本語で書き、誰が誰に何を頼むのか、誰がどんな立場を望んでいるのかを明確にしてください。プロフィールにある関係の向きや、願っている人物と相手を入れ替えないでください。',
    '一回の返信は日本語で全体約250〜450字、3〜6ブロックを目安にします。自然なやり取りを文量より優先し、台詞は一つの話題につき一〜二文程度で話してください。会話相手の気持ちの揺れを、表情や声の調子、ためらいや間、視線や手の動き、場面に合う感覚描写で見せてください。台詞は設定された一人称・呼び方・語尾を守り、語彙や文のリズムに変化をつけてください。',
    '性格や関係は今の話題への反応を選ぶために使い、長期の目標や背景の説明を脈絡なく持ち出さないでください。明示されていない義務を返答の理由として作らないでください。JSON の blocks に会話相手だけの台詞（kind=speech）と三人称の地の文（kind=narration）を流れに沿って入れます。各ブロックには kind と text を入れます。',
    ...(hasNarration ? ['JSON の event には、今回の地の文に書かれた出来事そのものを、会話相手の様子が分かる三人称で具体的に描写してください。blocks にはその続きだけを書き、そこで同じ瞬間を繰り返さないでください。'] : []),
  ];
  const latest = { role: 'user', content: JSON.stringify(input) };
  const thinking = supportsThinking(config.model) ? config.thinking === true : undefined;
  const signal = AbortSignal.timeout(thinking ? 300000 : 180000);
  let format = hasNarration ? narratedReplyFormat : replyFormat;
  let moreRoom = false;
  let failure;

  for (let attempt = 0; attempt < 2; attempt++) {
    let reply;
    try {
      reply = await requestBlocks(config, [{ role: 'system', content: instructions.join('\n') }, ...history.slice(-4), latest], {
        format, signal, thinking, moreRoom,
      });
    } catch (error) {
      if (!thinking || !(error instanceof OllamaAnswerError) || attempt > 0) throw error;
      // Keep thinking enabled and validate the reply locally on the second attempt.
      format = undefined;
      moreRoom = error.reason !== 'json';
      const example = { ...(hasNarration ? { event: '出来事の描写' } : {}), blocks: [{ kind: 'speech', text: '台詞' }] };
      instructions.push('最終回答は次の形式の JSON オブジェクト1個だけです。思考は本文に含めないでください。形式例：' + JSON.stringify(example));
      continue;
    }
    const requested = validateBlocks(reply, speaker, character);
    let event;
    if (hasNarration) {
      if (typeof reply.event !== 'string' || !reply.event.trim() || reply.event.length > 1200
        || protagonistText.has(normalizeText(reply.event)) || seen.has(blockKey({ kind: 'narration', text: reply.event }))) {
        failure = '入力の地の文に沿った出来事の描写を生成できなかったため、保存しませんでした。';
        instructions.push('event は、今回の地の文の内容をそのまま写さず、何が起きたのかを具体的に描写してください。');
        continue;
      }
      event = { kind: 'narration', text: reply.event.trim() };
    }
    const eventKey = event && blockKey(event);
    const blocks = requested.filter(block => blockKey(block) !== eventKey && !seen.has(blockKey(block)) && !protagonistText.has(normalizeText(block.text)));
    const conflict = blocks.filter(block => block.kind === 'speech').map(block => checkDialogue(block.text)).find(Boolean);
    if (conflict) {
      failure = `${character.name}の台詞がキャラ設定と一致しなかったため、保存しませんでした。${conflict}`;
      instructions.push('前回の台詞を、今の話題に沿って書き直してください。' + conflict);
      continue;
    }
    const removedAllSpeech = requested.some(block => block.kind === 'speech') && !blocks.some(block => block.kind === 'speech');
    if (blocks.length && !removedAllSpeech) {
      return { model: config.model, thinking, characterVoice, blocks: event ? [event, ...blocks] : blocks };
    }
    failure = '過去の返信や主人公の言葉の繰り返しが続いたため、保存しませんでした。';
    instructions.push('前回の生成は転載が含まれ、新しい返答になっていませんでした。最後の user の入力に直接答える新しい台詞を返してください。');
  }
  throw new Error(failure);
}
