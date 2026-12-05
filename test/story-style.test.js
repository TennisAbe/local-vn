import assert from 'node:assert/strict';
import test from 'node:test';
import { cast } from '../characters.js';
import { generateReply, opening, parseInput } from '../story.js';

const roster = {
  ...cast,
  C000149: {
    name: 'クイナ',
    profile: { pronoun: '私', address: 'ミカド様', voice: '気怠い「〜っす」口調。',
      relationship: 'ミカドに忠誠を誓い、甘やかされたい。' },
  },
  generated: { name: '庭師', generated: true },
};
const scene = { ...opening, companion: 'C000149', participants: ['C000149', 'generated'] };

test('通常の会話では登録済みキャラの好意と話の進展を促し、相手の台詞を約7割にする', async t => {
  let prompt;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    prompt = JSON.parse(request.body).messages[0].content;
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      blocks: [{ kind: 'speech', speaker: 'C000149', text: '行くっす、ミカド様！　テラスの席、空けてきますね。' }],
    }) } }] });
  });
  await generateReply({ scene, protagonist: 'ミカド' }, [], parseInput('クイナ、お茶にしよう'), {
    cast: roster, model: 'deepseek-ai/DeepSeek-V4.1-Flash', apiKey: 'test-only',
  });
  assert.match(prompt, /今回の登録済みキャラクター（クイナ、シュカ）/u);
  assert.match(prompt, /ミカドとの関係：ミカドに忠誠を誓い、甘やかされたい/u);
  assert.match(prompt, /成立できる提案なら、会話相手が乗って具体的に一つ行動します/u);
  assert.match(prompt, /相手役の台詞と地の文の文字量をおおむね7対3/u);
  assert.doesNotMatch(prompt, /反応は一段ずつ変化させます/u);
});

test('親密な場面では既出の反応を繰り返さず、短い続きでもその人物の台詞例を送る', async t => {
  const prompts = [];
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, request) => {
    prompts.push(JSON.parse(request.body).messages[0].content);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      blocks: [{ kind: 'speech', speaker: 'C000149', text: '……ミカド様。今だけは、こっちを見ていてほしいっす。' }],
    }) } }] });
  });
  const previous = { scene, input: parseInput('*クイナにキスをした*'), blocks: [
    { kind: 'speech', speaker: 'C000149', text: 'びっくりしたっす、ミカド様。' },
  ] };
  const followUp = { scene, input: parseInput('もっと'), blocks: [
    { kind: 'speech', speaker: 'C000149', text: 'ミカド様、今の言葉、もう一度聞かせてほしいっす。' },
  ] };
  const changedTopic = { scene, input: parseInput('お茶にしよう'), blocks: [
    { kind: 'speech', speaker: 'C000149', text: 'ミカド様、温かいほうでいいっすか？' },
  ] };
  const config = { cast: roster, model: 'deepseek-ai/DeepSeek-V4.1-Flash', apiKey: 'test-only' };
  const current = { scene, protagonist: 'ミカド' };
  await generateReply(current, [], previous.input, config);
  await generateReply(current, [previous], parseInput('もっと'), config);
  await generateReply(current, [previous, followUp], parseInput('そのまま'), config);
  await generateReply(current, [previous, changedTopic], parseInput('もっと'), config);
  await generateReply({ ...current, awaitingReply: true }, [previous, followUp], parseInput('もっと'), config);
  await generateReply({ ...current, scene: { ...scene, place: '食堂' } }, [previous, followUp], parseInput('もっと'), config);
  await generateReply(current, [previous], parseInput('*焦らすように触る*'), config);
  for (const prompt of prompts) {
    assert.match(prompt, /親密な場面では、婉曲表現で行為や触れた箇所を曖昧にしない/u);
    assert.match(prompt, /誰がどこにどう触れ、その瞬間に相手の身体にどんな反応が起きたかを具体的に/u);
  }
  for (const prompt of prompts.slice(0, 3)) {
    assert.match(prompt, /反応は一段ずつ変化させます/u);
    assert.match(prompt, /一人称：私/u);
    assert.match(prompt, /不意打ちからねだる/u);
  }
  for (const prompt of prompts.slice(3)) {
    assert.doesNotMatch(prompt, /反応は一段ずつ変化させます/u);
    assert.doesNotMatch(prompt, /不意打ちからねだる/u);
  }
  assert.equal(fetch.mock.callCount(), 7);
});
