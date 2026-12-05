import { cast, characterProfile, characterPrompt, companionFor, DEFAULT_COMPANION, dialogueCheck } from './characters.js';
import { parseDeepInfraAnswer, readDeepInfraUsage, requestDeepInfra } from './deepinfra.js';
import { selectDialogueExamples } from './dialogue-examples.js';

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

export function validateBlocks(reply, speaker = DEFAULT_COMPANION, character = cast[speaker], maxBlocks = 8) {
  if (!Array.isArray(reply?.blocks) || reply.blocks.length < 1 || reply.blocks.length > maxBlocks) {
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

function normalizeText(text) {
  return text.normalize('NFKC').replace(/[\s\p{P}]+/gu, '');
}

function blockKey({ kind, text }) {
  return kind + ':' + normalizeText(text);
}

export async function generateReply(session, turns, input, config) {
  const roster = config.cast ?? cast;
  const speaker = companionFor(session.scene, roster);
  const character = roster[speaker];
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
  const example = { ...(hasNarration ? { event: '出来事の描写' } : {}), blocks: [{ kind: 'speech', text: '台詞' }] };
  const dialogueExamples = selectDialogueExamples(speaker, character, config.sourceCast?.[speaker], protagonist, input);
  const referenceLines = new Set(dialogueExamples.map(({ text }) => normalizeText(text)));
  const instructions = [
    '日本語のビジュアルノベル NOCTALITH の進行役です。',
    '舞台設定: ' + JSON.stringify({ title: session.title, protagonist, scene: session.scene }),
    'user はプレイヤーの入力です。kind=speech は主人公の台詞、kind=narration は場面を進める地の文です。主人公の名前は舞台設定の protagonist です。',
    '会話相手は「' + character.name + '」です。\n' + characterPrompt(character),
    'プロフィールの一人称・呼び方・口調は台詞の固定設定です。過去の返信と食い違う場合はプロフィールを優先してください。本人の台詞で自分を第三者のように評さず、一人称は必要なときだけ設定どおりに使ってください。一人称が未設定なら、自然に省略できる限り省略してください。',
    ...(dialogueExamples.length ? [
      '次は会話相手の口調と反応の参考例です。現在のキャラ設定を優先し、例の台詞や出来事を流用せず、今回の相手の言葉や行動に即して新しい台詞を書いてください。',
      JSON.stringify(dialogueExamples),
    ] : []),
    ...(protagonistContext ? ['主人公のプロフィール（背景の資料）:\n' + protagonistContext] : []),
    '台詞での誘いや提案には、会話相手自身の気持ちで答えてください。誘いだけで出来事が起きたとは扱いません。',
    '地の文に完了した出来事が書かれていれば、過去の返答と違っていても、今回起きた事実として受け取ってください。今回の出来事の瞬間を省略せず、一度だけ新しい言葉で具体的に描写し、その直後の反応から続けてください。たとえば口づけなら、触れる瞬間の間合いや会話相手の息・表情の変化を描き、もう一度するように頼む場面へ戻さないでください。「〜しようとする」など、試みと書かれた行動は結果が未確定です。',
    '最後の user メッセージに対する次の返信だけを返してください。質問には具体的に答え、提案や話題の変更にはその内容に触れてください。',
    '過去の会話や最後の user の言葉を転載しないでください。新しく描ける動作・表情・内心は会話相手のものです。主人公が何を言い、どう動き、どう感じたかはユーザーの入力を越えて決めないでください。',
    '台詞には、声に出して自然な口語を使ってください。直前の言葉への一言が先です。キャラや場面に合うところで、即答、聞き返し、ツッコミ、言い直しを使い、本音が漏れるタイミングでも人物らしさを出してください。驚きや勢いは「！」、聞き返しや戸惑いは「？」など、声が変わるところに使い、静かに返す人物の間や短さも大切にしてください。',
    '誰が誰に何を頼み、何を望むかが伝わるようにしてください。プロフィールにある関係の向きや、願っている人物と相手を入れ替えないでください。一回の返信は日本語で全体約250〜450字、3〜6ブロックを目安にします。自然なやり取りを文量より優先してください。台詞は短い発話を軸に、地の文はその場の表情や仕草で会話の間を作ってください。',
    '性格や関係は今の話題への反応を選ぶために使い、長期の目標や背景の説明を脈絡なく持ち出さないでください。明示されていない義務を返答の理由として作らないでください。JSON の blocks に会話相手だけの台詞（kind=speech）と三人称の地の文（kind=narration）を流れに沿って入れます。各ブロックには kind と text を入れます。',
    ...(hasNarration ? ['JSON の event には、今回の地の文に書かれた出来事そのものを、会話相手の様子が分かる三人称で具体的に描写してください。blocks にはその続きだけを書き、そこで同じ瞬間を繰り返さないでください。'] : []),
    '最終回答は JSON オブジェクト1個だけです。サンプルをそのまま書かず、今回の内容を記入してください。形式例：' + JSON.stringify(example),
  ];
  const latest = { role: 'user', content: JSON.stringify(input) };
  const thinking = config.thinking === true;
  const signal = AbortSignal.timeout(thinking ? 300000 : 180000);
  let maxTokens = thinking ? 3072 : 1150;
  let usage;
  let failure;

  for (let attempt = 0; attempt < 2; attempt++) {
    const data = await requestDeepInfra({
      apiKey: config.apiKey,
      model: config.model,
      thinking,
      messages: [{ role: 'system', content: instructions.join('\n') }, ...history.slice(-4), latest],
      maxTokens,
      signal,
    });
    const attemptUsage = readDeepInfraUsage(data?.usage);
    if (attemptUsage) {
      usage = {
        input: (usage?.input ?? 0) + attemptUsage.input,
        output: (usage?.output ?? 0) + attemptUsage.output,
        cached: (usage?.cached ?? 0) + attemptUsage.cached,
      };
    }
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'content_filter') throw new Error('DeepInfra が生成内容を制限しました。');
    let reply, requested;
    try {
      reply = parseDeepInfraAnswer(choice);
      requested = validateBlocks(reply, speaker, character, hasNarration ? 7 : 8);
    } catch (error) {
      failure = error.message;
      if (choice?.finish_reason === 'length') maxTokens = thinking ? 4608 : 1800;
      instructions.push('前回の最終回答を読み取れませんでした。前の文章を続けず、必要な項目を含んだ短めの完全な JSON を最初から書いてください。');
      continue;
    }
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
    const blocks = requested.filter(block => {
      const text = normalizeText(block.text);
      return blockKey(block) !== eventKey && !seen.has(blockKey(block)) && !protagonistText.has(text)
        && (block.kind !== 'speech' || !referenceLines.has(text));
    });
    const conflict = blocks.filter(block => block.kind === 'speech').map(block => checkDialogue(block.text)).find(Boolean);
    if (conflict) {
      failure = `${character.name}の台詞がキャラ設定と一致しなかったため、保存しませんでした。${conflict}`;
      instructions.push('前回の台詞を、今の話題に沿って書き直してください。' + conflict);
      continue;
    }
    const removedAllSpeech = requested.some(block => block.kind === 'speech') && !blocks.some(block => block.kind === 'speech');
    if (blocks.length && !removedAllSpeech) {
      return { model: config.model, thinking, characterVoice, ...(usage && { usage }), blocks: event ? [event, ...blocks] : blocks };
    }
    failure = '過去の返信、主人公の言葉、または台詞例の繰り返しが続いたため、保存しませんでした。';
    instructions.push('前回の生成は転載が含まれ、新しい返答になっていませんでした。最後の user の入力に直接答える新しい台詞を返してください。');
  }
  throw new Error(failure);
}
