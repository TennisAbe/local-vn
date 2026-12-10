import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cast, dialogueCheck } from '../characters.js';
import { chatProviders, requestChat } from '../chat.js';
import { dialogueExamplesFor, selectDialogueExamples } from '../dialogue-examples.js';
import { locationFor, locations, prepareScene, resumeScene } from '../scenes.js';
import { speakersOnStage } from '../public/stage-portraits.js';
import { generateReply, opening, parseInput, validateBlocks } from '../story.js';

test('自由入力を順番に分類し、閉じていない記号を保持する', () => {
  assert.deepEqual(parseInput(String.raw`「*印*」と \*星\* の話。*机を指す*`), [
    { kind: 'speech', speaker: 'protagonist', text: '「*印*」と *星* の話。' },
    { kind: 'narration', text: '机を指す' },
  ]);
  assert.deepEqual(parseInput('おはよう。*窓へ歩く**振り返る*待って*'), [
    { kind: 'speech', speaker: 'protagonist', text: 'おはよう。' },
    { kind: 'narration', text: '窓へ歩く' },
    { kind: 'narration', text: '振り返る' },
    { kind: 'speech', speaker: 'protagonist', text: '待って*' },
  ]);
  assert.deepEqual(parseInput('**待って*'), [
    { kind: 'speech', speaker: 'protagonist', text: '**待って*' },
  ]);
  assert.deepEqual(parseInput('おはよう。**ホムラが窓を開ける** *風が入る*寒くない？'), [
    { kind: 'speech', speaker: 'protagonist', text: 'おはよう。' },
    { kind: 'narration', text: 'ホムラが窓を開ける' },
    { kind: 'narration', text: '風が入る' },
    { kind: 'speech', speaker: 'protagonist', text: '寒くない？' },
  ]);
  assert.deepEqual(parseInput('空の**はそのまま'), [
    { kind: 'speech', speaker: 'protagonist', text: '空の**はそのまま' },
  ]);
  assert.deepEqual(parseInput(' * * '), []);
});

test('429と5xxのみ再試行し、無効なキーや長い待機指示は即座に返す', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const options = { provider: chatProviders.deepinfra, apiKey: 'test-only', model: 'deepseek-ai/DeepSeek-V4.1-Flash', messages: [] };
  const responses = [new Response(null, { status: 429 }), new Response(null, { status: 503 }), Response.json({ success: true })];
  assert.deepEqual(await requestChat(options), { success: true });
  responses.push(new Response(null, { status: 401 }), new Response(null, { status: 429, headers: { 'Retry-After': '120' } }));
  await assert.rejects(requestChat(options), /API キーが無効/);
  await assert.rejects(requestChat(options), /利用制限/);
  assert.equal(fetch.mock.callCount(), 5);
});

test('モデルから主人公の台詞・不明な話者・空の返信を受け入れない', () => {
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'protagonist', text: 'こんにちは' }] }));
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'unknown', text: 'こんにちは' }] }));
  assert.throws(() => validateBlocks({ blocks: [] }));
  assert.deepEqual(validateBlocks({ blocks: [{ kind: 'narration', speaker: 'shuka', text: ' 風が止む。 ' }] }),
    [{ kind: 'narration', text: '風が止む。' }]);
});

function completion(answer, { finishReason = 'stop', usage, reasoning } = {}) {
  return Response.json({
    choices: [{
      finish_reason: finishReason,
      message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer), reasoning_content: reasoning },
    }],
    usage,
  });
}

test('DeepInfra へ JSON モードを送信し、話者を補って使用量と共に返す', async t => {
  const blocks = [
    { kind: 'speech', text: 'こんにちは、若様。' },
    { kind: 'narration', text: 'シュカが微笑む。' },
    { kind: 'speech', speaker: 'シュカ', text: '何か用かな？' },
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.deepinfra.com/v1/openai/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'deepseek-ai/DeepSeek-V4.1-Flash');
    assert.deepEqual(payload.response_format, { type: 'json_object' });
    assert.equal(payload.reasoning_effort, 'none');
    assert.ok(payload.max_tokens >= 1000);
    assert.match(payload.messages[0].content, /約700〜1100字、6〜10ブロック/);
    return completion({ blocks }, { usage: { prompt_tokens: 550, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 120 } } });
  });
  const reply = await generateReply(storySession, [], parseInput('こんにちは'), deepInfraConfig);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply, {
    model: 'deepseek-ai/DeepSeek-V4.1-Flash', thinking: false,
    characterVoice: { id: 'shuka', name: 'シュカ', pronoun: 'わらわ', address: '若様' },
    usage: { input: 550, output: 80, cached: 120 },
    blocks: [{ ...blocks[0], speaker: 'shuka' }, blocks[1], { ...blocks[2], speaker: 'shuka' }],
  });
});

test('場面や話者順が変わっても共通の先頭を使い、記憶メモはシナリオごとに送る', async t => {
  const prompts = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { messages } = JSON.parse(body);
    assert.deepEqual(messages.map(message => message.role), prompts.length ? ['system', 'user', 'assistant', 'user'] : ['system', 'user']);
    prompts.push(messages[0].content);
    const text = prompts.length === 1 ? '若様、その本は窓の横に置いておこう。' : '若様、お茶を頼んでくださるか。';
    return completion({ blocks: [{ kind: 'speech', speaker: 'shuka', text }] });
  });
  const firstScene = { ...opening, participants: ['shuka', 'C000129'] };
  const secondScene = { ...opening, place: '食堂', companion: 'C000129', participants: ['C000129', 'shuka'] };
  const config = { ...deepInfraConfig, cast: groupCast };
  const first = await generateReply({ ...storySession, scene: firstScene, memoryNote: '本を書架へ戻す約束。' },
    [], parseInput('おはよう'), config);
  await generateReply({ ...storySession, scene: secondScene, memoryNote: '食堂でお茶を頼む。' },
    [{ scene: firstScene, input: parseInput('おはよう'), blocks: first.blocks }],
    parseInput('*椅子に座る*'), config);

  assert.equal(fetch.mock.callCount(), 2);
  const firstPrefix = prompts[0].split('\n舞台設定: ')[0];
  const secondPrefix = prompts[1].split('\n舞台設定: ')[0];
  assert.equal(firstPrefix, secondPrefix);
  assert.match(firstPrefix, /「ホムラ」の話者 ID は C000129。[\s\S]*「シュカ」の話者 ID は shuka。/u);
  assert.doesNotMatch(firstPrefix, /口調と反応の参考例|書架へ戻す約束|食堂でお茶/u);
  assert.match(prompts[0], /書架へ戻す約束/u);
  assert.match(prompts[1], /食堂でお茶を頼む/u);
  assert.doesNotMatch(prompts[1], /書架へ戻す約束/u);
});

const repeatedNarration = { kind: 'narration', text: '薄曇りの空の下、書庫の静寂が更に深くなった。' };
const repeatedSpeech = { kind: 'speech', speaker: 'shuka', text: '若様、わらわもお腹が空いて参った。' };
const repeatedTurns = ['そんなことよりご飯食べよう', 'パスタにしよう'].map(raw => ({
  input: parseInput(raw), blocks: [repeatedNarration, repeatedSpeech],
}));
const coffeeInput = parseInput('やっぱりコーヒーにしよう');
const storySession = { title: '夜明けの書庫', scene: opening };
const deepInfraConfig = { model: 'deepseek-ai/DeepSeek-V4.1-Flash', apiKey: 'test-key' };

test('現在の相手と話題の台詞例を選び、変更前の呼び方は候補から外す', () => {
  const homura = { name: 'ホムラ', profile: { pronoun: 'アタシ', address: 'ミカド' } };
  const examples = selectDialogueExamples('C000129', homura, homura, 'ミカド', parseInput('二日酔いか？'));
  assert.deepEqual(examples.map(({ scene }) => scene), ['二日酔い']);
  assert.equal(examples[0].text, dialogueExamplesFor('C000129').find(([scene]) => scene === '二日酔い')[2]);
  const renamed = { ...homura, profile: { ...homura.profile, address: '隊長' } };
  const fallback = selectDialogueExamples('C000129', renamed, homura, 'ミカド', parseInput('二日酔いか？'));
  assert.equal(fallback.length, 3);
  assert.ok(fallback.every(({ text }) => !text.includes('ミカド')));
  assert.deepEqual(dialogueExamplesFor('unknown'), []);
});

test('台詞集の例をそのまま出力した行を除き、同じ返信の新しい台詞を残す', async t => {
  const homura = { name: 'ホムラ', profile: { pronoun: 'アタシ', address: 'ミカド' } };
  const roster = { ...cast, C000129: homura };
  const hangover = dialogueExamplesFor('C000129').find(([scene]) => scene === '二日酔い')[2];
  const yamiLine = dialogueExamplesFor('C000136')[0][2];
  const mikadoLine = dialogueExamplesFor('protagonist')[0][2];
  const freshLine = '光、少し遮ってくれ。水飲んだらちゃんと話すから。';
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const prompt = JSON.parse(options.body).messages[0].content;
    assert.match(prompt, /参考例/);
    assert.match(prompt, /ツッコミ.*言い直し/);
    assert.ok(prompt.includes(hangover));
    assert.ok(!prompt.includes(yamiLine));
    assert.ok(!prompt.includes(mikadoLine));
    return completion({ blocks: [{ kind: 'speech', text: hangover }, { kind: 'speech', text: freshLine }] });
  });
  const reply = await generateReply({ ...storySession, scene: { ...opening, companion: 'C000129' } },
    [], parseInput('二日酔いか？'), { ...deepInfraConfig, cast: roster });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, [{ kind: 'speech', speaker: 'C000129', text: freshLine }]);
});

test('Thinking を送信し、思考と最終回答を分けて処理する', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'deepseek-ai/DeepSeek-V4-Pro');
    assert.equal(payload.reasoning_effort, 'high');
    assert.equal(payload.thinking, undefined);
    assert.equal(payload.temperature, undefined);
    assert.equal(payload.max_tokens, 4608);
    return completion({ blocks: [{ kind: 'speech', text: '窓の外を見ておったのじゃ、若様。' }] }, { reasoning: '内部出力のダミー' });
  });
  const reply = await generateReply(storySession, [], parseInput('どうした？'), {
    ...deepInfraConfig, model: 'deepseek-ai/DeepSeek-V4-Pro', thinking: true,
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(reply.thinking, true);
  assert.equal(reply.blocks[0].text, '窓の外を見ておったのじゃ、若様。');
  assert.doesNotMatch(JSON.stringify(reply), /内部出力のダミー/);
});

test('最終回答の JSON コードブロックを読み取る', async t => {
  const blocks = [{ kind: 'speech', text: '窓の外を見ておったのじゃ、若様。' }];
  const content = '```json\n' + JSON.stringify({ blocks }) + '\n```';
  t.mock.method(globalThis, 'fetch', async () => completion(content));
  const reply = await generateReply(storySession, [], parseInput('どうした？'), deepInfraConfig);
  assert.deepEqual(reply.blocks, [{ ...blocks[0], speaker: 'shuka' }]);
});

test('長い返答を10ブロックまで途中で落とさずに返す', async t => {
  const blocks = Array.from({ length: 10 }, (_, index) => ({
    kind: 'speech', speaker: 'shuka', text: `若様、書庫の${index + 1}番目の棚じゃ。${'棚の奥には古い手紙と破れた地図がある。'.repeat(4)}`,
  }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => completion({ blocks }));
  const reply = await generateReply(storySession, [], parseInput('手がかりを教えて'), deepInfraConfig);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, blocks);
  assert.ok(reply.blocks.map(block => block.text).join('').length >= 700);
});

test('最終回答が途切れても完全なブロックを読み取り、校正と使用量を合算する', async t => {
  const input = parseInput('*窓の外で鐘が鳴った*');
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.reasoning_effort, 'none');
    assert.deepEqual(payload.response_format, { type: 'json_object' });
    assert.equal(payload.max_tokens, 2400);
    assert.match(payload.messages[0].content, /入力された地の文はアプリが先に表示します/);
    return completion('{"blocks":[{"kind":"speech","text":"朝の鐘じゃ、若様。"},{"kind":"speech","text":"未完', {
      finishReason: 'length', usage: { prompt_tokens: 500, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 10 } },
    });
  });
  const reply = await generateReply(storySession, [], input, { ...deepInfraConfig, proofreadingUsage: { input: 40, output: 20, cached: 2 } });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.usage, { input: 540, output: 120, cached: 12 });
  assert.deepEqual(reply.blocks[0], { kind: 'narration', text: '窓の外で鐘が鳴った', playerAction: true });
  assert.deepEqual(reply.blocks[1], { kind: 'speech', speaker: 'shuka', text: '朝の鐘じゃ、若様。' });
  assert.equal(reply.blocks.length, 2);
});

test('最終回答が空のときは入力を保存し、思考文は返答にしない', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => completion('', {
    reasoning: '{"blocks":[{"kind":"speech","text":"処理対象外"}]}',
  }));
  const result = await generateReply(storySession, [], parseInput('どうした？'), deepInfraConfig);
  assert.equal(result.replyStatus, 'empty');
  assert.deepEqual(result.blocks, [{ kind: 'speech', speaker: 'protagonist', text: 'どうした？', playerInput: true }]);
  assert.equal(fetch.mock.callCount(), 1);
});

test('API 残高不足は再試行せず案内する', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'insufficient balance' }, { status: 402 }));
  await assert.rejects(generateReply(storySession, [], parseInput('どうした？'), deepInfraConfig), /残高が不足/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('DeepInfra が生成内容を制限した場合は再試行しない', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => completion('', { finishReason: 'content_filter' }));
  await assert.rejects(generateReply(storySession, [], parseInput('どうした？'), deepInfraConfig), /生成内容を制限/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('一人称と呼称の明らかな不一致を検出し、引用や設定どおりの自称は通す', () => {
  const character = { name: 'アオ', profile: { pronoun: 'アタシ', address: 'ミカド' } };
  const check = dialogueCheck(character, 'ミカド');
  assert.match(check('「このままじゃ、俺が負けるだろ？」'), /一人称「俺」/);
  assert.match(check('二日酔いのアオって、なんだかなぁ。'), /第三者のように/);
  assert.equal(check('ミカド、アタシはここにいる。'), '');
  assert.equal(check('アキが「俺がやる」と言ってたよ。'), '');
  assert.equal(check('アオって呼んでくれていい。'), '');
  assert.equal(dialogueCheck({ name: 'アオ', profile: { pronoun: 'アオ' } }, 'ミカド')('アオは元気だよ。'), '');
  assert.equal(dialogueCheck({ name: 'アオ', profile: { pronoun: '妾（わらわ）' } }, 'ミカド')('妾には、わらわの考えがある。'), '');
  assert.match(dialogueCheck(cast.shuka, 'ミカド')('ミカド、少しよいか。'), /若様/);
});

test('設定に合わない過去台詞を例にせず、今回の不一致も該当行だけ除く', async t => {
  const id = 'C900001';
  const config = { ...deepInfraConfig, cast: { ...cast, [id]: { name: 'アオ', profile: { pronoun: 'アタシ', address: 'ミカド' } } } };
  const scene = { ...opening, companion: id };
  const past = [{ scene, input: parseInput('平気か？'), blocks: [{ kind: 'speech', speaker: id, text: '俺は平気だ。' }] }];
  const corrected = { kind: 'speech', text: 'ミカド、アタシは水が欲しい。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const prompt = messages[0].content;
    assert.match(prompt, /一人称：アタシ/);
    assert.doesNotMatch(messages.map(message => message.content).join('\n'), /俺は平気だ/);
    const blocks = [{ kind: 'speech', text: '俺に水をくれ。' }, corrected];
    return completion({ blocks });
  });
  const result = await generateReply({ ...storySession, scene }, past, parseInput('水を飲むか？'), config);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.blocks, [{ ...corrected, speaker: id }]);
  assert.deepEqual(result.characterVoice, { id, name: 'アオ', pronoun: 'アタシ', address: 'ミカド' });
});

test('本人への敬称付きの呼びかけを検出し、引用や聞き手への呼びかけは通す', () => {
  const check = dialogueCheck({ name: 'アスティリア' }, 'ミカド');
  for (const line of ['アスティリア様。ご報告です。', '「……アスティリア様、ご報告です」', 'お待ちしました。アスティリア殿、ご報告です。']) {
    assert.match(check(line), /話者本人への呼びかけ/);
  }
  assert.equal(check('私の配下が「アスティリア様」と呼んだわ。'), '');
  assert.equal(check('「アスティリア様」と呼ぶのはおやめなさい。'), '');
  assert.equal(check('ミカド様、私が調べてくるわ。'), '');
});

test('未登録の配下の報告を主人の台詞にした行を除き、地の文と主人の返事を残す', async t => {
  const id = 'C000199';
  const roster = { ...cast, [id]: { name: 'アスティリア', profile: { pronoun: '私', address: 'ミカド' } } };
  const scene = { ...opening, companion: id, participants: [id] };
  const input = parseInput('アスティリアの配下が陰より現れる');
  const misattributed = { kind: 'speech', speaker: id, text: 'アスティリア様。昨晩のうちに、境界の綻びが二箇所。' };
  const blocks = [
    { kind: 'narration', text: '配下は膝をつき、昨晩のうちに境界が二箇所で綻んだと報告した。' },
    { kind: 'speech', speaker: id, text: '……そう。ご苦労。下がりなさい。' },
  ];
  const past = [{ scene, input: [], blocks: [misattributed] }];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /未登録の配下.*地の文で間接的に/);
    assert.doesNotMatch(messages.slice(1).map(message => message.content).join('\n'), /アスティリア様。昨晩/);
    return completion({ blocks: [blocks[0], misattributed, blocks[1]] });
  });
  const config = { ...deepInfraConfig, cast: roster };
  const generated = await generateReply({ ...storySession, scene }, past, input, config);
  assert.deepEqual(generated.blocks.slice(1), blocks);
  assert.equal(fetch.mock.callCount(), 1);
});

test('生成結果に現れた配下は、所属を確定してそのターンから別の話者IDで話す', async t => {
  const ownerId = 'C000199';
  const roster = { ...cast, [ownerId]: { name: 'アスティリア', profile: { pronoun: '私' } } };
  const scene = { ...opening, companion: ownerId, participants: [ownerId] };
  const id = 'n' + '1'.repeat(24);
  const appearance = 'そこに、アスティリアの配下が陰より現れた。';
  const report = 'アスティリア様。第八区画で異変がありました。';
  const answer = { kind: 'speech', speaker: ownerId, text: '聞いているわ。続けなさい。' };
  let response;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /speaker は @affiliated/);
    return completion(response);
  });
  const registration = t.mock.fn(async affiliation => {
    assert.deepEqual(affiliation, { ownerId, ownerName: 'アスティリア', role: '配下' });
    roster[id] = { name: 'アスティリアの配下', affiliation };
    return id;
  });
  for (const entrance of [{ owner: ownerId, role: '配下', text: appearance }, undefined]) {
    response = { entrance, blocks: [
      ...(!entrance ? [{ kind: 'narration', text: appearance }] : []),
      { kind: 'speech', speaker: entrance ? '@affiliated' : '配下', text: report }, answer,
    ] };
    const reply = await generateReply({ ...storySession, scene }, [], parseInput('外が騒がしいな。'),
      { ...deepInfraConfig, cast: roster, registerAffiliated: registration });
    assert.deepEqual(reply.blocks, [{ kind: 'narration', arrival: id, text: appearance },
      { kind: 'speech', speaker: id, text: report }, answer]);
    assert.deepEqual(reply.characterVoices.map(actor => actor.id), [id, ownerId]);
  }
  assert.equal(registration.mock.callCount(), 2);
});

test('文脈から見つけた未登録の人物は、定型句や所属がなくても登場できる', async t => {
  const roster = { ...cast };
  const scene = { ...opening, companion: null, participants: [] };
  const inputs = [
    { raw: '小さな子供が泣いていた', name: '泣いている子供', continuation: { kind: 'narration', text: '子供は濡れた袖で目をこすった。' } },
    { raw: 'バスの隣の席で、眼鏡の女性が落とし物を拾ってくれた', name: '眼鏡の女性', continuation: { kind: 'speech', speaker: '@newcomer', text: 'これ、落とされましたよ。' } },
  ];
  const registerNewcomer = async (name, description) => {
    const index = inputs.findIndex(item => item.name === name);
    assert.equal(description, inputs[index].raw);
    const id = 'guest' + index;
    roster[id] = { name };
    return id;
  };
  let index = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /名前・肩書・定型句がなくても/);
    const { name, continuation } = inputs[index];
    return completion({ entrance: { name, fromInput: true }, blocks: [continuation] });
  });
  for (; index < inputs.length; index++) {
    const input = parseInput(inputs[index].raw);
    const generated = await generateReply({ ...storySession, scene }, [], input,
      { ...deepInfraConfig, cast: roster, registerNewcomer });
    assert.deepEqual(input, [{ kind: 'narration', text: inputs[index].raw }]);
    assert.deepEqual(generated.blocks[0], { ...input[0], arrival: 'guest' + index, playerAction: true });
    if (index) assert.equal(generated.blocks[1].speaker, 'guest1');
    else assert.equal(generated.blocks[1].kind, 'narration');
  }
});

test('話者の指定を省略した返信も、設定に反する一人称なら受け付けない', async t => {
  const id = 'C900001';
  const config = { ...deepInfraConfig, cast: { ...cast, [id]: { name: 'アオ', profile: { pronoun: 'アタシ' } } } };
  const scene = { ...opening, companion: id };
  const text = '俺が行く先で、俺の妻を待っててくれよ。';
  const fetch = t.mock.method(globalThis, 'fetch', async () => completion({ blocks: [{ kind: 'speech', text }] }));
  const result = await generateReply({ ...storySession, scene }, [], parseInput('これからどうする？'), config);
  assert.equal(result.replyStatus, 'empty');
  assert.equal(result.blocks.some(block => block.text === text), false);
  assert.equal(fetch.mock.callCount(), 1);
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: '他のキャラ', text }] }, [id], config.cast));
});

test('地の文の登場で同席者を増やし、明示的な発言指示は会話の中心にする', () => {
  const roster = { ...cast, C900001: { name: 'アオ' }, C900002: { name: 'アキ' } };
  const scene = { ...opening, place: '展望室' };
  const after = raw => prepareScene(scene, parseInput(raw), roster, 'ミカド').scene;
  assert.deepEqual(after('*するとそこにアオが現れた*').participants, ['shuka', 'C900001']);
  assert.deepEqual(after('*アオが展望室に入ってきた* おはよう').participants, ['shuka', 'C900001']);
  assert.deepEqual(after('*アキが来た。アオは扉を開けて入ってくる。*').participants, ['shuka', 'C900002', 'C900001']);
  const joined = after('*アオが現れた* やあ *アキもやってきた*');
  assert.deepEqual(joined.participants, ['shuka', 'C900001', 'C900002']);
  assert.equal(joined.companion, 'shuka');
  assert.equal(after('*アオが口を開いた*').companion, 'C900001');
  for (const raw of ['*アオが現れなかった。*', '*アオが来たら話を聞こう。*', '*日記に「アオが来た」と書く。*', 'アオが来た？', 'アオはどうしている？']) {
    assert.deepEqual(after(raw).participants, ['shuka'], raw);
  }
});

test('登録キャラへの明示的な呼びかけで会話相手を切り替える', () => {
  const roster = { ...cast, C000129: { name: 'ホムラ' }, C000136: { name: 'ヤミ' } };
  const after = raw => prepareScene(opening, parseInput(raw), roster, 'ミカド').scene.companion;
  for (const input of ['ホムラおはよう', 'ホムラ、おはよう！', 'ﾎﾑﾗおはよう', 'おはよう、ホムラ', '「ホムラ、聞いて」', 'ねえ、ホムラさん！']) {
    assert.equal(after(input), 'C000129', input);
  }
  assert.equal(after('*ヤミが現れた* ホムラおはよう'), 'C000129');
  assert.equal(after('ホムラおはよう。ヤミはどこだ？'), 'C000129');
  assert.equal(after('ホムラおはよう。ヤミ、こっちも来て！'), 'C000136');
  for (const input of ['ホムラはどうしている？', 'ホムラさんに聞こう', 'ホムラの部屋に行こう', '日記に「でも。ホムラ、おはよう」と書いた', 'ミカド、おはよう']) {
    assert.equal(after(input), 'shuka', input);
  }
});

const groupCast = {
  ...cast,
  C000129: { name: 'ホムラ', profile: { pronoun: 'アタシ', address: 'ミカド' } },
  C000147: { name: 'パラム', profile: { pronoun: '私', address: 'ミカドさん' } },
  C000156: { name: 'ワイズ', profile: { pronoun: '私', address: 'ミカド様' } },
};

test('連名で挨拶した人物はそろって参加し、本人への質問と地の文で指定した話者は本人が答える', async t => {
  const greeting = parseInput('おはようシュカ、それにワイズも');
  const { scene, addressed } = prepareScene(opening, greeting, groupCast, 'ミカド');
  assert.deepEqual(scene.participants, ['shuka', 'C000156']);
  assert.deepEqual(addressed, ['shuka', 'C000156']);

  const question = parseInput('ワイズは何を読んでいるんだ？');
  const questionWithoutWise = prepareScene(opening, question, groupCast, 'ミカド');
  assert.deepEqual(questionWithoutWise.addressed, []);
  assert.equal(questionWithoutWise.scene.companion, 'shuka');
  assert.deepEqual(prepareScene(scene, question, groupCast, 'ミカド').addressed, ['C000156']);
  assert.deepEqual(prepareScene(scene, parseInput('ワイズはどこに行った？'), groupCast, 'ミカド').addressed, []);
  assert.deepEqual(prepareScene(opening, parseInput('*ワイズは照れながら言った*'), groupCast, 'ミカド').addressed, ['C000156']);

  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const prompt = messages[0].content;
    assert.match(prompt, /「シュカ」、「ワイズ」が直接呼ばれました/);
    const shuka = { kind: 'speech', speaker: 'shuka', text: '若様、いらしたか。' };
    const wise = { kind: 'speech', speaker: 'C000156', text: 'おはようございます、ミカド様。' };
    return completion({ blocks: [shuka, wise] });
  });
  const result = await generateReply({ ...storySession, scene }, [], greeting, { ...deepInfraConfig, cast: groupCast, addressed });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.characterVoices.map(({ id }) => id), ['shuka', 'C000156']);
});

test('古いセーブから同席者を引き継ぎ、退室と場所の移動を反映する', () => {
  const previous = { ...opening, companion: 'C000129' };
  const scene = resumeScene({ scene: previous, intro: [{ kind: 'speech', speaker: 'shuka' }], turns: [{ scene: previous }] }, groupCast);
  assert.deepEqual(scene.participants, ['shuka', 'C000129']);
  const move = parseInput('*シュカが立ち去った。ミカドとホムラは食堂へ移動した*');
  const next = prepareScene(scene, move, groupCast, 'ミカド').scene;
  assert.equal(next.place, '食堂');
  assert.deepEqual(next.participants, ['C000129']);
  assert.equal(prepareScene(scene, parseInput('*ホムラが食堂へ移動した*'), groupCast, 'ミカド').scene.place, '古書庫');
  assert.equal(prepareScene(scene, parseInput('食堂に行く？'), groupCast, 'ミカド').scene.place, '古書庫');
  assert.equal(prepareScene(scene, parseInput('自室に戻った'), groupCast, 'ミカド').scene.place, 'ミカドの自室');
  assert.equal(locationFor('ヤミの部屋').name, 'ヤミの自室');
  assert.equal(locations.length, 23);
});

test('呼びかけた相手と同席者が個別の話者として返答し、部屋の候補を途中で登場させる', async t => {
  const input = parseInput('*食堂に移動した* ホムラ、おはよう');
  const { scene, addressed, departed } = prepareScene(opening, input, groupCast, 'ミカド');
  assert.deepEqual(scene.participants, ['shuka', 'C000129']);
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /「シュカ」の話者 ID は shuka。/);
    assert.match(messages[0].content, /「ホムラ」が直接呼ばれました/);
    assert.match(messages[0].content, /"id":"C000147","name":"パラム"/);
    return completion({
      entrance: { speaker: 'C000147', text: 'パラムが盆を手に食堂へ入ってきた。' },
      blocks: [
        { kind: 'speech', speaker: 'C000129', text: 'アタシもまだ朝飯食ってないぞ！' },
        { kind: 'speech', speaker: 'シュカ', text: '若様、席を空けておいたぞ。' },
        { kind: 'speech', speaker: 'C000147', text: 'ミカドさん、何か温かいものはいかが？' },
      ],
    });
  });
  const result = await generateReply({ ...storySession, scene }, [], input, { ...deepInfraConfig, cast: groupCast, addressed, departed });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.blocks.map(block => block.speaker ?? block.arrival),
    [undefined, 'C000129', 'shuka', 'C000147', 'C000147']);
  assert.deepEqual(result.characterVoices.map(actor => actor.id), ['C000129', 'shuka', 'C000147']);
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', text: 'おはよう' }] }, scene.participants, groupCast));
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'C000147', text: 'おはよう' }] }, scene.participants, groupCast));
});

test('スイが現れてもホムラをその場と会話の続きに残す', async t => {
  const roster = { ...groupCast, C000130: { name: 'スイ' } };
  const sceneBefore = { ...opening, participants: ['C000129'], companion: 'C000129' };
  const input = parseInput('スイが現れる');
  const { scene } = prepareScene(sceneBefore, input, roster, 'ミカド');
  assert.deepEqual(scene.participants, ['C000129', 'C000130']);
  assert.equal(scene.companion, 'C000129');
  const history = [{ scene: sceneBefore, input: parseInput('どこへ行く？'),
    blocks: [{ kind: 'speech', speaker: 'C000129', text: '食堂に用があるんだ。' }] }];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { messages } = JSON.parse(body);
    assert.match(messages[0].content, /「ホムラ」は先ほどから同席し、「スイ」が今回加わりました/u);
    assert.match(messages.find(message => message.role === 'assistant').content, /食堂に用がある/u);
    return completion({ blocks: [
      { kind: 'speech', speaker: 'C000130', text: 'お二人とも、食堂に向かわれるのですか？' },
      { kind: 'speech', speaker: 'C000129', text: 'ああ、ちょうどその話をしてた。スイも行くか？' },
    ] });
  });
  const reply = await generateReply({ ...storySession, scene }, history, input,
    { ...deepInfraConfig, cast: roster, sceneBefore, speakAsMikado: true });
  assert.deepEqual(reply.characterVoices.map(actor => actor.id), ['C000130', 'C000129']);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(prepareScene(scene, parseInput('スイ、用件は？'), roster, 'ミカド').scene.companion, 'C000130');
});

test('自動登場の候補を出さず、その場の話者だけで返答できる', async t => {
  const scene = { ...opening, companion: 'C000129', participants: ['C000129'] };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /「パラム」は任意の登場候補/);
    assert.match(messages[0].content, /主な会話相手は「ホムラ」/);
    return completion({ blocks: [{ kind: 'speech', speaker: 'C000129', text: 'ちょっと、こっち向けよ。' }] });
  });
  const result = await generateReply({ ...storySession, scene }, [], parseInput('*ホムラが体を寄せ誘惑してくる*'),
    { ...deepInfraConfig, cast: groupCast, suggestedArrival: { id: 'C000147', reason: '入力に「誘惑」が含まれている。' } });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.blocks.map(block => block.speaker ?? block.arrival), [undefined, 'C000129']);
});

test('地の文の登場や表情指定では立ち絵を変えず、初台詞で最後の話者と入れ替える', () => {
  const blocks = [
    { kind: 'speech', speaker: 'protagonist' },
    { kind: 'speech', speaker: 'C000129' },
    { kind: 'narration', expressionActor: 'C000129' },
    { kind: 'narration', arrival: 'C000199', expressionActor: 'C000199' },
    { kind: 'speech', speaker: 'C000199' },
    { kind: 'speech', speaker: 'C000129' },
  ];
  assert.deepEqual(speakersOnStage(blocks.slice(0, 1), () => true), ['protagonist']);
  assert.deepEqual(speakersOnStage(blocks.slice(0, 4), () => true), ['protagonist', 'C000129']);
  assert.deepEqual(speakersOnStage(blocks.slice(0, 5), () => true), ['protagonist', 'C000199']);
  assert.deepEqual(speakersOnStage(blocks, () => true), ['protagonist', 'C000129']);
});

test('移動後に表記を正規化し、地の文に現れた候補をその時点から話者として扱う', async t => {
  const scene = { ...opening, place: '食堂', companion: 'C000129', participants: ['shuka', 'C000129'] };
  const prior = [{ scene: { ...opening, participants: ['shuka', 'C000129'] }, input: parseInput('出ようか？'), blocks: [
    { kind: 'narration', text: '古い本棚の前で二人は立ち止まる。' },
    { kind: 'speech', speaker: 'shuka', text: '若様、支度は整ったぞ。' },
  ] }];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /場面は「食堂」へ移動済み/);
    assert.doesNotMatch(messages[2].content, /古い本棚/);
    assert.match(messages[2].content, /支度は整った/);
    return completion({ blocks: [
      { type: 'dialogue', name: ' ｃ０００１２９ ', content: 'アタシ、今日は窓際がいいな。' },
      { kind: '地の文', text: 'パラムが熱い鍋を抱えて食堂へ入ってきた。' },
      { kind: '台詞', text: 'パラム：ミカドさん、今日は温かいスープよ。' },
      { text: 'シュカ「若様、取り分けておくぞ。」' },
    ] });
  });
  const result = await generateReply({ ...storySession, scene, awaitingReply: true }, prior, parseInput('何にしよう？'),
    { ...deepInfraConfig, cast: groupCast });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.blocks.map(block => block.speaker ?? block.arrival), ['C000129', 'C000147', 'C000147', 'shuka']);
  assert.equal(result.blocks[2].text, 'ミカドさん、今日は温かいスープよ。');
  assert.equal(result.blocks[3].text, '若様、取り分けておくぞ。');
});

test('曖昧な話者や無断の登場を含む返信から、確認できた台詞だけを使う', async t => {
  const scene = { ...opening, place: '食堂', companion: 'C000129', participants: ['shuka', 'C000129'] };
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    return completion({ blocks: [
      { kind: 'speech', text: '誰の台詞か分かりません。' },
      { kind: 'speech', speaker: 'C000147', text: '登場を飛ばした台詞です。' },
      { kind: 'speech', speaker: 'C000129', text: 'ミカド、この席が空いてるぞ。' },
    ] });
  });
  const result = await generateReply({ ...storySession, scene }, [], parseInput('ホムラ、どこに座る？'),
    { ...deepInfraConfig, cast: groupCast, addressed: ['C000129'] });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.blocks, [{ kind: 'speech', speaker: 'C000129', text: 'ミカド、この席が空いてるぞ。' }]);
});

test('提案が変わったときは履歴と出力の重複を除く', async t => {
  const newSpeech = { kind: 'speech', text: 'コーヒーか。若様、わらわが淹れよう。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.deepEqual(messages.map(message => message.role), ['system', 'user', 'assistant', 'user']);
    assert.deepEqual(JSON.parse(messages.at(-1).content), coffeeInput);
    assert.equal(JSON.parse(messages[2].content).blocks.length, 2);
    return completion({ blocks: [repeatedSpeech, repeatedNarration, newSpeech] });
  });
  const reply = await generateReply(storySession, repeatedTurns, coffeeInput, deepInfraConfig);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, [{ ...newSpeech, speaker: 'shuka' }]);
});

test('履歴の繰り返ししか返ってこなければ入力を残して再生成できる', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => completion({ blocks: [{ ...repeatedSpeech, text: '若様、わらわもお腹が空いて参った！' }] }));
  const result = await generateReply(storySession, repeatedTurns, coffeeInput, deepInfraConfig);
  assert.equal(result.replyStatus, 'empty');
  assert.deepEqual(result.blocks, [{ ...coffeeInput[0], playerInput: true }]);
  assert.equal(fetch.mock.callCount(), 1);
});

test('過去の返答とミカドの入力を連結した返信から新しいシュカの台詞だけを残す', async t => {
  const greeting = { kind: 'speech', text: 'おはよう、若様。' };
  const echo = { kind: 'speech', text: '漫画とか？' };
  const latestInput = parseInput('どうした具合でも悪いのか？');
  const history = [
    { input: parseInput('おはよう'), blocks: [greeting, repeatedNarration] },
    { input: parseInput(echo.text), blocks: [greeting, repeatedNarration, echo] },
  ];
  const newSpeech = { kind: 'speech', text: '元気じゃよ、若様。返事が遅くなってすまぬ。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /"protagonist":"ミカド"/);
    assert.match(messages[0].content, /会話相手は「シュカ」/);
    assert.match(messages[0].content, /主人公の呼び方：若様/);
    assert.equal(messages.at(-1).role, 'user');
    assert.deepEqual(JSON.parse(messages.at(-1).content), latestInput);
    assert.deepEqual(JSON.parse(messages.find(message => message.role === 'assistant').content).blocks, [greeting, repeatedNarration]);
    const blocks = [greeting, repeatedNarration, echo, { kind: 'speech', text: '「どうした、具合でも悪いのか？」' }];
    blocks.push(newSpeech);
    return completion({ blocks });
  });
  const reply = await generateReply(storySession, history, latestInput, deepInfraConfig);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, [{ ...newSpeech, speaker: 'shuka' }]);
});

test('場面で選択したキャラの口調を指定し、そのキャラの台詞として保存する', async t => {
  const character = { name: 'テスト話者', profile: { pronoun: 'ぼく' } };
  const session = { ...storySession, scene: { ...opening, companion: 'C900001' } };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /会話相手は「テスト話者」/);
    assert.match(messages[0].content, /一人称：ぼく/);
    assert.deepEqual(messages.map(message => message.role), ['system', 'user']);
    const blocks = [{ kind: 'speech', text: '待ってたぞ、ミカド。' }];
    return completion({ blocks });
  });
  const reply = await generateReply(session, repeatedTurns, parseInput('おはよう'), {
    ...deepInfraConfig, cast: { C900001: character },
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, [{ kind: 'speech', speaker: 'C900001', text: '待ってたぞ、ミカド。' }]);
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'shuka', text: 'おはよう。' }] }, ['C900001'], { C900001: character }));
});

test('誘いは主人公の台詞、成立した出来事は地の文として次の反応を求める', async t => {
  const invitation = parseInput('今夜俺の部屋に来ないか');
  const refusal = { kind: 'speech', speaker: 'shuka', text: '今夜は遠慮しておくよ、若様。' };
  const action = 'だがシュカはキスをした';
  const input = parseInput(`**${action}**`);
  const reaction = { kind: 'narration', text: 'シュカは一歩下がり、目を伏せた。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages, response_format } = JSON.parse(options.body);
    assert.deepEqual(response_format, { type: 'json_object' });
    const rules = messages[0].content;
    assert.match(rules, /誘いだけで出来事が起きたとは扱いません/);
    assert.match(rules, /過去の返答と違っていても、今回起きた事実として/);
    const current = JSON.parse(messages.at(-1).content);
    if (current[0].kind === 'speech') {
      assert.deepEqual(current, invitation);
      assert.doesNotMatch(rules, /入力された地の文はアプリが先に表示します/);
      return completion({ blocks: [refusal] });
    }
    assert.deepEqual(current, input);
    assert.deepEqual(JSON.parse(messages[2].content).blocks, [refusal]);
    assert.match(rules, /その直後の続きを書いてください/);
    assert.doesNotMatch(rules, /"event"/);
    return completion({ event: action, blocks: [{ kind: 'narration', text: action + '。' }, reaction] });
  });
  const config = deepInfraConfig;
  const invitationReply = await generateReply(storySession, [], invitation, config);
  assert.deepEqual(invitationReply.blocks, [refusal]);
  const reactionReply = await generateReply(storySession, [{ input: invitation, blocks: [refusal] }], input, config);
  assert.deepEqual(reactionReply.blocks, [{ kind: 'narration', text: action, playerAction: true }, reaction]);
  assert.equal(fetch.mock.callCount(), 2);
});
