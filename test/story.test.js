import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cast, companionAfterEntrance, dialogueCheck } from '../characters.js';
import { generateReply, opening, parseInput, validateBlocks } from '../story.js';

test('自由入力を順番に分類し、閉じていない記号を保持する', () => {
  assert.deepEqual(parseInput('おはよう。*窓へ歩く**振り返る*待って*'), [
    { kind: 'speech', speaker: 'protagonist', text: 'おはよう。' },
    { kind: 'narration', text: '窓へ歩く' },
    { kind: 'narration', text: '振り返る' },
    { kind: 'speech', speaker: 'protagonist', text: '待って*' },
  ]);
  assert.deepEqual(parseInput('**待って*'), [
    { kind: 'speech', speaker: 'protagonist', text: '**待って*' },
  ]);
  assert.deepEqual(parseInput(' * * '), []);
});

test('モデルから主人公の台詞・不明な話者・空の返信を受け入れない', () => {
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'protagonist', text: 'こんにちは' }] }));
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'unknown', text: 'こんにちは' }] }));
  assert.throws(() => validateBlocks({ blocks: [] }));
  assert.deepEqual(validateBlocks({ blocks: [{ kind: 'narration', speaker: 'shuka', text: ' 風が止む。 ' }] }),
    [{ kind: 'narration', text: '風が止む。' }]);
});

test('Ollama が話者を省略してもシュカの台詞として受け取る', async t => {
  const blocks = [
    { kind: 'speech', text: 'こんにちは、若様。' },
    { kind: 'narration', text: 'シュカが微笑む。' },
    { kind: 'speech', speaker: 'シュカ', text: '何か用かな？' },
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/api/chat');
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.format.properties.blocks.items.required, ['kind', 'text']);
    assert.equal(payload.format.properties.blocks.items.properties.speaker, undefined);
    assert.equal(payload.think, false);
    assert.ok(payload.options.num_predict >= 1000);
    assert.match(payload.messages[0].content, /約250〜450字/);
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply({ title: '夜明けの書庫', scene: opening }, [], parseInput('こんにちは'), 0,
    { model: 'qwen3:8b', ollamaUrl: 'http://127.0.0.1:11434' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply, { model: 'qwen3:8b', thinking: false, characterVoice: { id: 'shuka', name: 'シュカ', pronoun: 'わらわ', address: '若様' }, blocks: [
    { ...blocks[0], speaker: 'shuka' }, blocks[1], { ...blocks[2], speaker: 'shuka' },
  ] });
});

const repeatedNarration = { kind: 'narration', text: '薄曇りの空の下、書庫の静寂が更に深くなった。' };
const repeatedSpeech = { kind: 'speech', speaker: 'shuka', text: '若様、わらわもお腹が空いて参った。' };
const repeatedTurns = ['そんなことよりご飯食べよう', 'パスタにしよう'].map(raw => ({
  input: parseInput(raw), blocks: [repeatedNarration, repeatedSpeech],
}));
const coffeeInput = parseInput('やっぱりコーヒーにしよう');
const storySession = { title: '夜明けの書庫', scene: opening };
const ollamaConfig = { model: 'qwen3:8b', ollamaUrl: 'http://127.0.0.1:11434' };

test('Shisa の別名で思考モードを送信し、返答と設定を保存用に返す', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'qwen3-shisa-v2.1:8b');
    assert.equal(payload.think, true);
    assert.equal(payload.options.num_predict, 2048);
    return Response.json({ message: {
      thinking: '内部出力のダミー',
      content: JSON.stringify({ blocks: [{ kind: 'speech', text: '窓の外を見ておったのじゃ、若様。' }] }),
    } });
  });
  const reply = await generateReply(storySession, [], parseInput('どうした？'), 0, {
    ...ollamaConfig, model: 'qwen3-shisa-v2.1:8b', thinking: true,
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(reply.thinking, true);
  assert.equal(reply.blocks[0].text, '窓の外を見ておったのじゃ、若様。');
  assert.doesNotMatch(JSON.stringify(reply), /内部出力のダミー/);
});

test('最終回答の JSON コードブロックを読み、前置きされた思考を台詞にしない', async t => {
  const blocks = [{ kind: 'speech', text: '窓の外を見ておったのじゃ、若様。' }];
  const content = '<think>本文には含めない思考</think>\n```json\n' + JSON.stringify({ blocks }) + '\n```';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { content } }));
  const reply = await generateReply(storySession, [], parseInput('どうした？'), 0, { ...ollamaConfig, thinking: true });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, [{ ...blocks[0], speaker: 'shuka' }]);
});

test('思考で上限に達したら、思考をオンのまま再試行して最終回答を受け取る', async t => {
  const input = parseInput('*窓の外で鐘が鳴った*');
  const event = '窓の外から、低い鐘の音が書庫へ届いた。';
  let calls = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.think, true);
    if (++calls === 1) {
      assert.deepEqual(payload.format.required, ['event', 'blocks']);
      return Response.json({ done_reason: 'length', message: { thinking: '途中までの思考', content: '' } });
    }
    assert.equal(payload.format, undefined);
    assert.equal(payload.options.num_predict, 3072);
    assert.equal(payload.options.num_ctx, 6144);
    assert.match(payload.messages[0].content, /"event":"出来事の描写"/);
    return Response.json({ message: { content: JSON.stringify({
      event, blocks: [{ kind: 'speech', text: '朝の鐘じゃ、若様。' }],
    }) } });
  });
  const reply = await generateReply(storySession, [], input, 0, { ...ollamaConfig, thinking: true });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(reply.thinking, true);
  assert.deepEqual(reply.blocks[0], { kind: 'narration', text: event });
});

test('思考だけで最終回答が届かない場合は、上限を増やした再試行後に具体的なエラーを返す', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    done_reason: 'stop', message: { thinking: '{"blocks":[{"kind":"speech","text":"処理対象外"}]}', content: '' },
  }));
  await assert.rejects(generateReply(storySession, [], parseInput('どうした？'), 0, { ...ollamaConfig, thinking: true }), /最終回答が届きませんでした/);
  assert.equal(fetch.mock.callCount(), 2);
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

test('設定に合わない過去台詞を例にせず、新しい台詞は作り直してから返す', async t => {
  const id = 'C900001';
  const config = { ...ollamaConfig, cast: { ...cast, [id]: { name: 'アオ', profile: { pronoun: 'アタシ', address: 'ミカド' } } } };
  const scene = { ...opening, companion: id };
  const past = [{ scene, input: parseInput('平気か？'), blocks: [{ kind: 'speech', speaker: id, text: '俺は平気だ。' }] }];
  const corrected = { kind: 'speech', text: 'ミカド、アタシは水が欲しい。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    const prompt = messages[0].content;
    assert.match(prompt, /一人称：アタシ/);
    assert.doesNotMatch(messages.map(message => message.content).join('\n'), /俺は平気だ/);
    const blocks = prompt.includes('一人称「俺」を設定の「アタシ」') ? [corrected] : [{ kind: 'speech', text: '俺に水をくれ。' }];
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const result = await generateReply({ ...storySession, scene }, past, parseInput('水を飲むか？'), 0, config);
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(result.blocks, [{ ...corrected, speaker: id }]);
  assert.deepEqual(result.characterVoice, { id, name: 'アオ', pronoun: 'アタシ', address: 'ミカド' });
});

test('話者の指定を省略した返信も、設定に反する一人称なら受け付けない', async t => {
  const id = 'C900001';
  const config = { ...ollamaConfig, cast: { ...cast, [id]: { name: 'アオ', profile: { pronoun: 'アタシ' } } } };
  const scene = { ...opening, companion: id };
  const text = '俺が行く先で、俺の妻を待っててくれよ。';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    message: { content: JSON.stringify({ blocks: [{ kind: 'speech', text }] }) },
  }));
  await assert.rejects(generateReply({ ...storySession, scene }, [], parseInput('これからどうする？'), 0, config), /一人称「俺」を設定の「アタシ」/);
  assert.equal(fetch.mock.callCount(), 2);
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: '他のキャラ', text }] }, id, config.cast[id]));
});

test('地の文に登場した登録キャラを、その場面の会話相手にする', () => {
  const roster = { ...cast, C900001: { name: 'アオ' }, C900002: { name: 'アキ' } };
  const scene = { ...opening, place: '展望室' };
  const after = raw => companionAfterEntrance(scene, parseInput(raw), roster);
  assert.equal(after('*するとそこにアオが現れた*'), 'C900001');
  assert.equal(after('*アオが展望室に入ってきた* おはよう'), 'C900001');
  assert.equal(after('*アキが来た。アオは扉を開けて入ってくる。*'), 'C900001');
  assert.equal(after('*アオが現れた* やあ *アキもやってきた*'), 'C900002');
  assert.equal(after('*アオが現れなかった。*'), 'shuka');
  assert.equal(after('*アオが来たら話を聞こう。*'), 'shuka');
  assert.equal(after('*日記に「アオが来た」と書く。*'), 'shuka');
  assert.equal(after('アオが来た？'), 'shuka');
  assert.equal(after('アオはどうしている？'), 'shuka');
});

test('提案が変わったときは履歴の重複を減らし、同じ台詞なら作り直す', async t => {
  const newSpeech = { kind: 'speech', text: 'コーヒーか。若様、わらわが淹れよう。' };
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.deepEqual(messages.map(message => message.role), ['system', 'user', 'assistant', 'user']);
    assert.deepEqual(JSON.parse(messages.at(-1).content), coffeeInput);
    assert.equal(JSON.parse(messages[2].content).blocks.length, 2);
    const retry = messages[0].content.includes('前回の生成は転載が含まれ');
    const blocks = retry ? [repeatedNarration, newSpeech] : [repeatedSpeech];
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply(storySession, repeatedTurns, coffeeInput, 0, ollamaConfig);
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(reply.blocks, [{ ...newSpeech, speaker: 'shuka' }]);
});

test('再試行でも同じ台詞なら新しいターン用の返信を返さない', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    message: { content: JSON.stringify({ blocks: [{ ...repeatedSpeech, text: '若様、わらわもお腹が空いて参った！' }] }) },
  }));
  await assert.rejects(generateReply(storySession, repeatedTurns, coffeeInput, 0, ollamaConfig), /繰り返しが続いた/);
  assert.equal(fetch.mock.callCount(), 2);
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
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    assert.match(messages[0].content, /"protagonist":"ミカド"/);
    assert.match(messages[0].content, /会話相手は「シュカ」/);
    assert.match(messages[0].content, /主人公の呼び方：若様/);
    assert.equal(messages.at(-1).role, 'user');
    assert.deepEqual(JSON.parse(messages.at(-1).content), latestInput);
    assert.deepEqual(JSON.parse(messages.find(message => message.role === 'assistant').content).blocks, [greeting, repeatedNarration]);
    const blocks = [greeting, repeatedNarration, echo, { kind: 'speech', text: '「どうした、具合でも悪いのか？」' }];
    if (++calls === 1) blocks.push({ kind: 'narration', text: 'シュカは首をかしげる。' });
    else blocks.push(newSpeech);
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply(storySession, history, latestInput, 0, ollamaConfig);
  assert.equal(calls, 2);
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
    return Response.json({ message: { content: JSON.stringify({ blocks }) } });
  });
  const reply = await generateReply(session, repeatedTurns, parseInput('おはよう'), 0, {
    ...ollamaConfig, cast: { C900001: character },
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(reply.blocks, [{ kind: 'speech', speaker: 'C900001', text: '待ってたぞ、ミカド。' }]);
  assert.throws(() => validateBlocks({ blocks: [{ kind: 'speech', speaker: 'shuka', text: 'おはよう。' }] }, 'C900001', character));
});

test('誘いは主人公の台詞、成立した出来事は地の文として次の反応を求める', async t => {
  const invitation = parseInput('今夜俺の部屋に来ないか');
  const refusal = { kind: 'speech', speaker: 'shuka', text: '今夜は遠慮しておくよ、若様。' };
  const event = parseInput('*だがシュカはキスをした*');
  const moment = 'シュカのまつげがふるえ、唇が短く触れた。';
  const reaction = { kind: 'narration', text: 'シュカは一歩下がり、目を伏せた。' };
  let eventAttempts = 0;
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages, format, think } = JSON.parse(options.body);
    assert.equal(think, undefined);
    const rules = messages[0].content;
    assert.match(rules, /誘いだけで出来事が起きたとは扱いません/);
    assert.match(rules, /過去の返答と違っていても、今回起きた事実として/);
    assert.match(rules, /その直後の反応から/);
    const current = JSON.parse(messages.at(-1).content);
    if (current[0].kind === 'speech') {
      assert.deepEqual(current, invitation);
      assert.deepEqual(format.required, ['blocks']);
      return Response.json({ message: { content: JSON.stringify({ blocks: [refusal] }) } });
    }
    assert.deepEqual(current, [{ kind: 'narration', text: 'だがシュカはキスをした' }]);
    assert.deepEqual(JSON.parse(messages[2].content).blocks, [{ kind: 'speech', text: refusal.text }]);
    assert.deepEqual(format.required, ['event', 'blocks']);
    const response = ++eventAttempts === 1 ? { blocks: [reaction] } : { event: moment, blocks: [reaction] };
    return Response.json({ message: { content: JSON.stringify(response) } });
  });
  const config = { ...ollamaConfig, model: 'gemma3:4b' };
  const invitationReply = await generateReply(storySession, [], invitation, 0, config);
  assert.deepEqual(invitationReply.blocks, [refusal]);
  const reactionReply = await generateReply(storySession, [{ input: invitation, blocks: [refusal] }], event, 0, config);
  assert.deepEqual(reactionReply.blocks, [{ kind: 'narration', text: moment }, reaction]);
  assert.equal(fetch.mock.callCount(), 3);
});
