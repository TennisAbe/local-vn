import { affiliatedEntrance, affiliatedRoles, cast, characterProfile, characterPrompt, DEFAULT_COMPANION, dialogueCheck, entranceName, PROTAGONIST } from './characters.js';
import { chatProviders, parseChatAnswer, readChatUsage, requestChat } from './chat.js';
import { selectDialogueExamples } from './dialogue-examples.js';
import { expressions, expressionId } from './expressions.js';
import { selectIntimateDialogue } from './intimate-dialogue.js';
import { ReplyFormatError, replyBlockLimit, resolveSpeaker, validateBlocks } from './reply-blocks.js';
import { quietScene, sceneVisitors, sceneWithParticipants } from './scenes.js';
import { recallStory, recentTurnCount } from './story-memory.js';
import { commonStoryStyle, isIntimateScene, storyStyle } from './story-style.js';
import { selectWorldLore } from './world-lore.js';

export { validateBlocks } from './reply-blocks.js';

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
    if (kind === 'speech' && !/[。.!?！？\n]/u.test(text.trim().replace(/[。.!！]+$/u, ''))
      && entranceName(text.replace(/[。.!！\s]+$/u, ''))) kind = 'narration';
    if (text.trim()) segments.push({ kind, text: text.replace(/\\\*/gu, '*'), ...(kind === 'speech' && { speaker: 'protagonist' }) });
  };
  // A double delimiter opens only if a closing double delimiter follows the action.
  for (const match of raw.matchAll(/「[^」]*」|『[^』]*』|(?<!\\)\*\*((?:\\\*|[^*])+)(?<!\\)\*\*|(?<!\\)\*\*|(?<!\\)\*((?:\\\*|[^*])+)(?<!\\)\*/gu)) {
    const action = match[1] ?? match[2];
    if (action === undefined) continue;
    append('speech', raw.slice(position, match.index));
    append('narration', action);
    position = match.index + match[0].length;
  }
  append('speech', raw.slice(position));
  return segments;
}

function normalizeText(text) {
  return text.normalize('NFKC').replace(/[\s\p{P}]+/gu, '');
}

function blockKey({ kind, text }) {
  return kind + ':' + normalizeText(text);
}

function playerBlocks(input, polished, check) {
  let index = 0;
  return input.map(({ kind, text, speaker }) => {
    if (kind === 'narration') return { kind, text: text.trim(), playerAction: true };
    const line = Array.isArray(polished) ? polished[index++] : undefined;
    const valid = typeof line === 'string' && line.trim() && line.length <= text.length * 2 + 12
      && !/[\r\n]/u.test(line) && !check?.(line);
    return { kind, speaker, text: valid ? line.trim() : text.trim(), playerInput: true };
  });
}

const affiliatedSpeaker = '@affiliated';
const newcomerSpeaker = '@newcomer';

function affiliatedProposal(reply, roster, participants) {
  const entrance = reply?.entrance;
  if (entrance && (Object.hasOwn(entrance, 'owner') || Object.hasOwn(entrance, 'role'))) {
    const ownerId = resolveSpeaker(entrance.owner, participants, roster);
    if (!ownerId || !affiliatedRoles.includes(entrance.role)) {
      throw new ReplyFormatError('所属人物の entrance には同席者の owner ID と、許可された role が必要です。');
    }
    const text = typeof entrance.text === 'string' ? entrance.text.trim() : '';
    if (!text || text.length > 360) throw new ReplyFormatError('所属人物の entrance に短い登場の地の文を入れてください。');
    return { affiliation: { ownerId, ownerName: roster[ownerId].name, role: entrance.role }, text };
  }
  if (entrance || !Array.isArray(reply?.blocks)) return;
  for (const block of reply.blocks) {
    if (!['narration', 'narrative', '地の文', '描写'].includes(block?.kind ?? block?.type)) continue;
    const text = block.text ?? block.content;
    if (typeof text !== 'string' || text.length > 1200) continue;
    const affiliation = affiliatedEntrance(text, roster, participants);
    if (affiliation) return { affiliation, text };
  }
}

function resolveAffiliatedLines(reply, id, affiliation, participants, roster) {
  const aliases = [affiliatedSpeaker, `${affiliation.ownerName}の${affiliation.role}`.normalize('NFKC')];
  if (!participants.some(actor => actor !== id
    && (roster[actor].affiliation?.role === affiliation.role || roster[actor].name === affiliation.role))) aliases.push(affiliation.role);
  return resolveNewSpeaker(reply, id, aliases);
}

function resolveNewSpeaker(reply, id, aliases) {
  const blocks = Array.isArray(reply.blocks) ? reply.blocks.map(block => {
    const speaker = block?.speaker ?? block?.name;
    return typeof speaker === 'string' && aliases.includes(speaker.normalize('NFKC').trim()) ? { ...block, speaker: id } : block;
  }) : reply.blocks;
  return { ...reply, blocks };
}

export async function generateReply(session, turns, input, config) {
  const provider = config.provider ?? chatProviders.deepinfra;
  const roster = config.cast ?? cast;
  const scene = sceneWithParticipants(session.scene, roster);
  const { companion: speaker, participants } = scene;
  const addressed = config.addressed ?? [];
  const protagonist = session.protagonist ?? cast.protagonist.name;
  const speakAsMikado = config.speakAsMikado === true;
  const suggestedArrival = config.suggestedArrival;
  const visitors = suggestedArrival ? [suggestedArrival.id] : sceneVisitors(scene, turns, input, roster, config.departed);
  const intimateExamples = selectIntimateDialogue(config.intimateDialogue, input, turns, scene, session.awaitingReply);
  const intimate = intimateExamples.length > 0 || isIntimateScene(input, turns, scene, session.awaitingReply);
  const intimateReferenceTexts = new Set(intimateExamples.map(({ text }) => normalizeText(text)));
  const checks = new Map([...participants, ...visitors].map(id => [id, dialogueCheck(roster[id], protagonist)]));
  const recent = turns.slice(-recentTurnCount);
  const protagonistText = new Set([...recent.flatMap(turn => turn.input), ...input].map(block => normalizeText(block.text)));
  const seen = new Set((session.intro ?? []).map(blockKey));
  const history = recent.flatMap((turn, offset) => {
    const actors = turn.scene?.participants ?? [turn.scene?.companion ?? DEFAULT_COMPANION];
    if (!actors.some(id => participants.includes(id))) return [];
    const blocks = turn.blocks.filter(block => {
      const key = blockKey(block);
      if (block.playerAction || block.playerInput) return false;
      if (block.kind === 'speech' && block.speaker && !participants.includes(block.speaker)
        && !(speakAsMikado && block.speaker === PROTAGONIST)) return false;
      if (block.kind === 'narration' && turn.scene?.place && turn.scene.place !== scene.place) return false;
      const check = checks.get(block.speaker ?? turn.scene?.companion ?? speaker);
      if (seen.has(key) || protagonistText.has(normalizeText(block.text)) || (block.kind === 'speech' && check?.(block.text))) return false;
      seen.add(key);
      return true;
    }).map(({ kind, text, speaker: actor }) => ({ kind, text, ...(kind === 'speech' && actor && { speaker: actor }) }));
    if (!blocks.length) return [];
    return [{
      index: turns.length - recent.length + offset,
      messages: [
        { role: 'user', content: JSON.stringify(turn.input) },
        { role: 'assistant', content: JSON.stringify({ blocks }) },
      ],
    }];
  });
  let historyBudget = 8000;
  const messagesFromHistory = [];
  const omittedRecent = new Set();
  for (const { index, messages } of history.reverse()) {
    const length = messages[0].content.length + messages[1].content.length;
    if (length > historyBudget) {
      omittedRecent.add(index);
      continue;
    }
    messagesFromHistory.unshift(...messages);
    historyBudget -= length;
  }
  const recalled = recallStory({ ...session, scene }, turns, input, roster, checks, omittedRecent);
  const protagonistCharacter = Object.values(roster).find(person => person.name === protagonist);
  const protagonistContext = protagonistCharacter ? characterPrompt(protagonistCharacter).slice(0, 340) : '';
  const mikadoCheck = speakAsMikado && protagonistCharacter ? dialogueCheck(protagonistCharacter, protagonist) : null;
  const mikadoExamples = mikadoCheck ? selectDialogueExamples(PROTAGONIST, protagonistCharacter,
    config.sourceCast?.[PROTAGONIST], protagonist, input).slice(0, 2) : [];
  const actions = input.filter(part => part.kind === 'narration')
    .map(({ text }) => ({ kind: 'narration', text: text.trim(), playerAction: true }));
  const exampleSpeaker = speaker ?? visitors[0];
  const example = {
    ...(speakAsMikado && input.some(block => block.kind === 'speech') && { playerLines: ['整えたミカドの台詞'] }),
    blocks: [exampleSpeaker ? { kind: 'speech', speaker: exampleSpeaker, text: '台詞', expression: 'smile' } : { kind: 'narration', text: '地の文' }],
  };
  if (speakAsMikado && exampleSpeaker) example.blocks.push(
    { kind: 'speech', speaker: PROTAGONIST, text: '直前の台詞へのミカドの受け答え', expression: 'neutral' },
    { kind: 'speech', speaker: exampleSpeaker, text: 'ミカドの台詞を受けた次の返答' },
    { kind: 'speech', speaker: PROTAGONIST, text: '会話の続きに必要なミカドの台詞' },
  );
  const portraitExpressions = Object.fromEntries([...new Set([...participants, ...visitors, PROTAGONIST])]
    .map(id => [id, config.portraitExpressions?.(id) ?? []]).filter(([, variants]) => variants.length > 0));
  const actorList = participants.map(id => `${id}（${roster[id].name}）`).join('、') || 'なし';
  const canAddAffiliated = Boolean(config.registerAffiliated && participants.length && !quietScene(input));
  const canAddNewcomer = Boolean(config.registerNewcomer && !quietScene(input));
  const entranceRule = visitors.length ? `登録済みの候補は ${visitors.join('、')} のいずれかの ID で entrance を付けてください。` : '';
  const lore = selectWorldLore(config.worldLore ?? [], scene, input, turns.at(-1)?.scene);
  const references = new Map();
  const profiles = [...participants].sort().map(id => {
    const character = roster[id];
    const examples = selectDialogueExamples(id, character, config.sourceCast?.[id], protagonist, input, { intimate })
      .slice(0, id === speaker ? 3 : 1);
    references.set(id, new Set(examples.map(({ text }) => normalizeText(text))));
    return {
      profile: `「${character.name}」の話者 ID は ${id}。\n` + characterPrompt(character),
      ...(examples.length && {
        reference: `「${character.name}」の口調と反応の参考例（台詞と出来事を流用しない） ` + JSON.stringify(examples),
      }),
    };
  });
  // Keep shared instructions and profiles first so requests with the same cast share a cacheable prefix.
  const instructions = [
    '日本語のビジュアルノベル NOCTALITH の進行役です。',
    'user はプレイヤーの入力です。kind=speech は主人公の台詞、kind=narration は場面を進める地の文です。主人公の名前は舞台設定の protagonist です。',
    'プロフィールの一人称・呼び方・口調は台詞の固定設定です。過去の返信と食い違う場合はプロフィールを優先してください。本人の台詞で自分を第三者のように評さず、一人称は必要なときだけ設定どおりに使ってください。一人称が未設定なら、自然に省略できる限り省略してください。',
    '台詞ごとに、実際に話している人物の ID を speaker に入れてください。登場した人物が用件を告げ、その場にいた人物が答えるときは、それぞれ別の話者 ID の台詞に分けます。',
    '「〇〇様」のような呼びかけは、呼びかけている側の台詞です。話者として追加していない未登録の配下・店員・通行人などの発言は、地の文で間接的に伝えてください。たとえば「配下が膝をつき、境界の異変を報告した。」と書き、報告を受けた人物の返事をその人物の台詞にします。',
    '入力の地の文は、プレイヤーが場面に置いた人物の行動や出来事です。完了した出来事は、過去の返答と違っていても、今回起きた事実として受け取ってください。「〜しようとする」など、試みと書かれた行動は結果が未確定です。',
    '最後の user メッセージに対する次の返信だけを返してください。質問には具体的に答え、提案や話題の変更にはその内容に触れてください。',
    '過去の会話を転載しないでください。入力にない主人公の行動や内心を地の文で決めないでください。舞台設定の場所を守り、髪色や髪の長さなど外見をプロフィールから確認できない場合は付け足さないでください。',
    '台詞には、声に出して自然な口語を使ってください。直前の言葉への一言が先です。キャラや場面に合うところで、即答、聞き返し、ツッコミ、言い直しを使い、本音が漏れるタイミングでも人物らしさを出してください。驚きや勢いは「！」、聞き返しや戸惑いは「？」など、声が変わるところに使い、静かに返す人物の間や短さも大切にしてください。',
    '誰が誰に何を頼み、何を望むかが伝わるようにしてください。プロフィールにある関係の向きや、願っている人物と相手を入れ替えないでください。一回の返信は日本語で全体約700〜1100字、6〜10ブロックを目安にします。相手の言葉を受けて質問や提案を返し、応答によって表情や態度が変わる過程まで描いてください。同じ内容を言い直して長さを稼がず、短いやり取りで自然に区切れる場合は短く終えてください。',
    '性格や関係は今の話題への反応を選ぶために使い、長期の目標や背景の説明を脈絡なく持ち出さないでください。JSON の blocks に台詞（kind=speech）と三人称の地の文（kind=narration）を入れます。各ブロックには kind と text、台詞には話者の ID を speaker に必ず指定してください。',
    '台詞には、話者のその瞬間の気持ちが変わるところで expression を付けてください。' + JSON.stringify(expressions)
      + '。地の文で特定の人物の表情が変わる場合は、その人物の ID を speaker に指定し expression を付けます。表情が変わらなければ省略できます。',
    '最終回答は JSON オブジェクト1個だけです。サンプルをそのまま書かず、今回の内容を記入してください。',
    ...commonStoryStyle,
    ...(protagonistContext ? ['主人公のプロフィール:\n' + protagonistContext] : []),
    ...profiles.map(({ profile }) => profile),
    '舞台設定: ' + JSON.stringify({ title: session.title, protagonist, scene }),
    ...(lore.length ? ['次は現在地や入力に関係する公式の世界設定です。事実関係に使い、会話で全文を読み上げないでください。' + JSON.stringify(lore)] : []),
    ...(!turns.length && session.intro?.[0]?.place ? ['プロローグ（すでに起きた出来事。前日の描写を繰り返さない）:\n'
      + session.intro.map(block => block.name ? `${block.name}「${block.text}」` : block.text).join('\n')] : []),
    ...(session.memoryNote ? ['この物語についてプレイヤーが記録した設定・出来事（物語の資料）: ' + JSON.stringify(session.memoryNote)] : []),
    ...(recalled.length ? [
      '同じ物語の確定済み履歴からの抜粋です。以前の場所で起きたこと、約束、持ち物などを必要に応じて参照します。発言された提案・予想・噂は発言として扱い、起きた出来事と混同しないでください。矛盾した場合は新しい出来事と今回の入力を優先してください。過去に同席していたことだけで、その人物が今もいるとは判断しません。以前の台詞や出来事は再演しないでください。',
      JSON.stringify(recalled),
    ] : []),
    ...((session.awaitingReply || (turns.at(-1)?.scene?.place && turns.at(-1).scene.place !== scene.place))
      ? [`場面は「${scene.place}」へ移動済みです。過去の会話は経緯として参照し、前の場所やその場にいない人物に戻さないでください。`] : []),
    '現在発言できる話者の ID: ' + actorList,
    ...(speaker ? ['主な会話相手は「' + roster[speaker].name + '」です。その場にいる他の人物も、自然なら会話に加わってください。毎回全員に発言させる必要はありません。']
      : ['いま場面に会話相手はいません。']),
    ...profiles.map(({ reference }) => reference).filter(Boolean),
    ...(addressed.length ? [`今回${addressed.map(id => `「${roster[id].name}」`).join('、')}が直接呼ばれました、または登場・発言する人物として指定されました。指定された全員の台詞をそれぞれの話者 ID で必ず含めてください。登場した人物には来た目的や直前の出来事に沿う台詞を返させます。`] : []),
    ...(suggestedArrival ? [`「${roster[suggestedArrival.id].name}」は任意の登場候補です。手がかりは「${suggestedArrival.reason}」です。手がかりが今いる人物の行動を説明しているだけなら、そのまま今の人物のやり取りを描いてください。`] : []),
    ...(visitors.length ? ['場所・役割・直前の話題に合い、進行中のやり取りを無理に遮らず自然に合流できるときだけ、次の候補から一人を加えても構いません。まず現在の入力にその場の人物が反応できる間を取り、合流するなら本人がこの場所に来た理由や、入室や声かけのきっかけを具体的に描いてください。候補が入る場合は JSON に entrance を追加し、speaker に候補の話者 ID、text に本人の名前を含む短い登場描写を書きます。entrance は初台詞の直前に表示されるので、blocks に同じ登場描写を入れず、本人の台詞を含めてください。登場しない場合は entrance を省略してください。候補: ' + JSON.stringify(visitors.map(id => ({ id, name: roster[id].name, profile: characterPrompt(roster[id]).slice(0, 540) })))]
      : canAddAffiliated || canAddNewcomer ? [] : ['今回は現在発言できる人物だけに台詞ブロックを作ってください。']),
    ...(canAddNewcomer ? [`入力や場面の意味から、未登録の人物が今そこで出会ったり、目の前で行動したりすると分かる場合は、名前・肩書・定型句がなくても、entrance で一人を追加できます。過去の話、引用、仮定、ただの背景の群衆は追加しません。形式は {"name":"人物名または短い役割名","text":"現在の登場描写","fromInput":false} です。最後の入力が明らかに今起きた出来事の描写一文なら、kind=speech でも地の文として fromInput を true にし、元の描写を使うので text は省略します。実際の発言を地の文に変更しないでください。登録済みの同席者は既存の ID を使います。新しい人物の台詞がある場合だけ speaker を ${newcomerSpeaker} にし、自然に黙っている人物には台詞を作らなくても構いません。`] : []),
    ...(canAddAffiliated ? [`会話の流れから同席者に仕える人物が報告や用件のため実際に現れる場合、登録済みの候補に代えて一人だけ所属人物を追加できます。JSON の entrance は {"owner":"仕えている相手の話者ID","role":"配下","text":"登場の地の文"} の形式にします。role は ${affiliatedRoles.join('、')} のいずれかです。本人の台詞の speaker は ${affiliatedSpeaker} にし、主人の返事は主人の ID で作ってください。すでに発言できる人物なら既存の ID を使います。話題に上がっただけなら追加しません。`] : []),
    ...(mikadoExamples.length ? ['ミカドの口調例（文面を転載せず、今回の文脈に合わせる）: ' + JSON.stringify(mikadoExamples)] : []),
    ...storyStyle(roster, [...participants, ...visitors], protagonist, intimate),
    ...(intimateExamples.length ? [
      '次は現在の場面に合う汎用の台詞資料です。驚きから本音に移る間、息を整えながら言葉を続ける調子、本人から次の一手を返す強さを参考にしてください。台詞は同程度の具体性と感情の強さで、各話者の一人称・呼び方・語尾に合わせて新しく書きます。出来事、人物の指示、文面を資料から持ち込まず、今回の場面の進み具合を守ってください。参考台詞: ' + JSON.stringify(intimateExamples),
    ] : []),
    ...(speakAsMikado ? [
      'playerLines は、最後の user の speech だけを原順序でミカドらしく整えた文字列の配列です。speech ごとに1件。元の意味・相手・質問・提案を守り、足さなくてよい台詞は元のままにしてください。地の文は含めません。',
      'blocks は会話相手の返答から書き、相手が話したあとにミカドの短い自然な受け答えを speaker=protagonist で入れてください。会話が続くときは相手とミカドのやり取りを必要なだけ続け、相手が質問や誘いに答える場合は、その前に質問や誘いの台詞を表示してください。発言の回数は会話の流れに合わせます。ミカドに新しい約束や重要な決断はさせません。会話相手がいなければミカドの自動返答も不要です。playerLines は再掲しません。',
    ] : ['最後の user の言葉を転載しないでください。主人公の台詞は含めません。']),
    ...(actions.length ? ['入力された地の文はアプリが先に表示します。blocks には書かれた行動が起きた瞬間の表情や息づかいなど、会話相手の新しい反応とその直後の続きを書いてください。入力文を繰り返したり、成立済みの出来事をもう一度起こそうとしたりしないでください。'] : []),
    ...(Object.keys(portraitExpressions).length ? ['画像が登録されている表情（話者 ID ごと）。同じ意味なら登録済みの表情を優先し、平常に戻った場面では neutral にします。'
      + JSON.stringify(portraitExpressions)] : []),
    '形式例：' + JSON.stringify(example),
  ];
  const latest = { role: 'user', content: JSON.stringify(input) };
  const thinking = config.thinking === true;
  const signal = AbortSignal.timeout(thinking ? 300000 : 180000);
  let maxTokens = thinking ? 4608 : 2400;
  let usage;
  let failure;
  const recordUsage = data => {
    const tokens = readChatUsage(data?.usage);
    if (tokens) usage = {
      input: (usage?.input ?? 0) + tokens.input,
      output: (usage?.output ?? 0) + tokens.output,
      cached: (usage?.cached ?? 0) + tokens.cached,
    };
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const data = await requestChat({
      provider,
      apiKey: config.apiKey,
      model: config.model,
      thinking,
      messages: [{ role: 'system', content: instructions.join('\n') }, ...messagesFromHistory, latest],
      maxTokens,
      signal,
    });
    recordUsage(data);
    const choice = data?.choices?.[0];
    if (choice?.finish_reason === 'content_filter') throw new Error(`${provider.name} が生成内容を制限しました。`);
    let reply, requested, arrival, affiliatedId, newcomerId, fromInput;
    try {
      reply = parseChatAnswer(choice, provider);
      const proposal = canAddAffiliated && affiliatedProposal(reply, roster, participants);
      if (proposal) {
        affiliatedId = await config.registerAffiliated(proposal.affiliation, proposal.text);
        if (!affiliatedId || !Object.hasOwn(roster, affiliatedId)) {
          throw new ReplyFormatError('この所属人物を登場させられません。別の人物に台詞を移さず、地の文で描いてください。');
        }
        checks.set(affiliatedId, dialogueCheck(roster[affiliatedId], protagonist));
        reply = resolveAffiliatedLines(reply, affiliatedId, proposal.affiliation, participants, roster);
        if (!participants.includes(affiliatedId)) arrival = { kind: 'narration', arrival: affiliatedId, text: proposal.text };
      } else if (canAddNewcomer && reply?.entrance?.name != null && reply.entrance.speaker == null) {
        const name = typeof reply.entrance.name === 'string' ? reply.entrance.name.normalize('NFKC').trim() : '';
        fromInput = reply.entrance.fromInput === true;
        if (!/[\p{L}\p{N}]/u.test(name) || name.length > 40 || /[\p{C}。、!?！？「」『』]/u.test(name)) {
          throw new ReplyFormatError('新しい人物の name に、本人の名前か短い役割名を指定してください。');
        }
        if (fromInput && (input.length !== 1 || /^[「『"“]/u.test(input[0].text.trimStart()))) {
          throw new ReplyFormatError('fromInput は、単独の地の文が出会いを描いている場合にだけ指定してください。');
        }
        const text = fromInput ? input[0].text.trim() : typeof reply.entrance.text === 'string' ? reply.entrance.text.trim() : '';
        if (!text || (!fromInput && text.length > 360)) throw new ReplyFormatError('新しい人物の登場描写を書いてください。');
        newcomerId = await config.registerNewcomer(name, text, participants);
        if (!newcomerId || !Object.hasOwn(roster, newcomerId)) {
          throw new ReplyFormatError('この人物を新規登録できません。すでに同席する人物の台詞には既存の ID を使ってください。');
        }
        checks.set(newcomerId, dialogueCheck(roster[newcomerId], protagonist));
        reply = resolveNewSpeaker(reply, newcomerId, [newcomerSpeaker, name]);
        arrival = { kind: 'narration', arrival: newcomerId, text };
      } else if (reply?.entrance != null) {
        const id = resolveSpeaker(reply.entrance.speaker, visitors, roster);
        const text = typeof reply.entrance.text === 'string' ? reply.entrance.text.trim() : '';
        if (!id || reply.entrance.speaker == null || !text.includes(roster[id].name) || text.length > 360) {
          if (!attempt) throw new ReplyFormatError('entrance は候補の speaker と、人物名を含む text を指定してください。');
        } else {
          arrival = { kind: 'narration', arrival: id, text };
        }
      }
      requested = validateBlocks(reply, arrival ? [...participants, arrival.arrival] : participants, roster,
        replyBlockLimit - Number(Boolean(arrival && !fromInput)), { partial: attempt > 0, visitors: arrival ? [] : visitors, scene, allowProtagonist: speakAsMikado });
    } catch (error) {
      if (error instanceof ReplyFormatError) {
        failure = '話者や発言形式を確認できる返信を作れませんでした。入力は残っています。';
        instructions.push(`${error.message} 現在の話者は ${actorList} です。${entranceRule} 新しい人物を追加するときは、上記の登場形式に従ってください。今回の会話だけを書き直してください。${JSON.stringify(example)}`);
      } else {
        failure = error.message;
        instructions.push('前回の最終回答を読み取れませんでした。前の文章を続けず、必要な項目を含んだ短めの完全な JSON を最初から書いてください。');
      }
      if (choice?.finish_reason === 'length') maxTokens = thinking ? 6144 : 3600;
      continue;
    }
    if (arrival && !fromInput && (seen.has(blockKey(arrival)) || protagonistText.has(normalizeText(arrival.text)))) {
      failure = '新しい登場描写を生成できませんでした。';
      instructions.push(failure + ' 既出の文を使わないか、entrance を省略してください。');
      continue;
    }
    const player = fromInput ? [{ ...arrival, playerAction: true }]
      : speakAsMikado ? playerBlocks(input, reply.playerLines, mikadoCheck) : actions;
    const playerText = new Set(player.map(block => normalizeText(block.text)));
    let npcSpoke = false;
    let mikadoSpoke = false;
    const blocks = requested.filter(block => {
      const text = normalizeText(block.text);
      if ((arrival && blockKey(block) === blockKey(arrival)) || seen.has(blockKey(block))
        || protagonistText.has(text) || playerText.has(text) || references.get(block.speaker)?.has(text)
        || (block.kind === 'speech' && intimateReferenceTexts.has(text))) return false;
      if (block.kind === 'speech') {
        if (block.speaker === PROTAGONIST) {
          if (!npcSpoke || mikadoCheck?.(block.text)) return false;
          mikadoSpoke = true;
        } else {
          npcSpoke = true;
        }
      }
      return true;
    });
    const speeches = blocks.filter(block => block.kind === 'speech' && block.speaker !== PROTAGONIST);
    if (!arrival && !blocks.some(block => block.arrival) && speeches.some(block => !participants.includes(block.speaker))) {
      failure = '新しい登場描写を確認できませんでした。';
      instructions.push(failure + ' 話者を増やす場合は、先に新しい人物が到着する場面を書いてください。');
      continue;
    }
    const conflict = speeches.map(({ speaker, text }) => ({ speaker, reason: checks.get(speaker)?.(text) })).find(({ reason }) => reason);
    if (conflict) {
      failure = `${roster[conflict.speaker].name}の台詞がキャラ設定と一致しなかったため、保存しませんでした。${conflict.reason}`;
      instructions.push('前回の台詞を、今の話題に沿って書き直してください。' + failure);
      continue;
    }
    if (affiliatedId && !speeches.some(block => block.speaker === affiliatedId)) {
      failure = '登場した所属人物本人の台詞を確認できませんでした。';
      instructions.push(`${failure} ${roster[affiliatedId].name}が話す内容を別人に割り当てず、speaker を ${affiliatedSpeaker} にしてください。`);
      continue;
    }
    const missing = addressed.filter(id => !speeches.some(block => block.speaker === id));
    if (missing.length) {
      failure = '呼びかけたキャラクターの返答を生成できませんでした。';
      instructions.push(failure + ` 話者 ID ${missing.join('、')} の本人の台詞を含めて答えてください。`);
      continue;
    }
    const removedAllSpeech = requested.some(block => block.kind === 'speech') && !speeches.length;
    if (blocks.length && !removedAllSpeech) {
      if (speakAsMikado && speeches.length && !mikadoSpoke) {
        const lastSpeech = speeches.at(-1);
        try {
          const completion = await requestChat({
            provider, apiKey: config.apiKey, model: config.model, thinking, maxTokens: thinking ? 2304 : 300,
            signal: AbortSignal.any([signal, AbortSignal.timeout(thinking ? 30000 : 12000)]),
            messages: [
              { role: 'system', content: `日本語のビジュアルノベルの主人公「${protagonist}」として、直前の相手の台詞に短く返します。
${protagonistContext}
説明や地の文は不要です。聞き返し、相づち、ツッコミなどの短い台詞を書きます。入力を繰り返さず、新しい約束や決断はしません。
JSON 形式は {"text":"主人公の台詞","expression":"neutral"} です。expression は ${Object.keys(expressions).join('、')} のいずれかです。` },
              { role: 'user', content: JSON.stringify({ input, place: scene.place,
                replies: speeches.map(({ speaker: id, text }) => ({ name: roster[id].name, text })) }) },
            ],
          });
          recordUsage(completion);
          const answer = parseChatAnswer(completion?.choices?.[0], provider);
          const line = typeof answer?.text === 'string' ? answer.text.trim() : '';
          const key = normalizeText(line);
          const expression = expressionId(answer?.expression);
          if (key && line.length <= 180 && !/[\r\n]/u.test(line) && !mikadoCheck?.(line)
            && !playerText.has(key) && !protagonistText.has(key) && !seen.has('speech:' + key)
            && !speeches.some(block => normalizeText(block.text) === key)) {
            blocks.splice(blocks.indexOf(lastSpeech) + 1, 0, {
              kind: 'speech', speaker: PROTAGONIST, text: line, ...(expression && { expression }),
            });
          }
        } catch (error) {
          console.warn('ミカドの自動返答を補完できませんでした。', error.name);
        }
      }
      const voices = [...new Set(speeches.map(block => block.speaker))].map(id => {
        const { name } = roster[id];
        const { pronoun, address } = characterProfile(roster[id]);
        return { id, name, pronoun, address };
      });
      const firstVisitorSpeech = arrival ? blocks.findIndex(block => block.kind === 'speech' && block.speaker === arrival.arrival) : -1;
      if (!fromInput && firstVisitorSpeech >= 0) blocks.splice(firstVisitorSpeech, 0, arrival);
      else if (newcomerId && !fromInput) blocks.unshift(arrival);
      if (fromInput) input[0] = { kind: 'narration', text: input[0].text };
      return { model: config.model, thinking, ...(voices.length === 1 && { characterVoice: voices[0] }),
        ...(voices.length > 1 && { characterVoices: voices }), ...(usage && { usage }),
        blocks: [...player, ...blocks] };
    }
    failure = '過去の返信、主人公の言葉、または台詞例の繰り返しが続いたため、保存しませんでした。';
    instructions.push('前回の生成は転載が含まれ、新しい返答になっていませんでした。最後の user の入力に直接答える新しい台詞を返してください。');
  }
  throw new Error(failure);
}
