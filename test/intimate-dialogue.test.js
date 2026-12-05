import assert from 'node:assert/strict';
import test from 'node:test';
import { parseIntimateDialogue, selectIntimateDialogue } from '../intimate-dialogue.js';
import { generateReply, opening, parseInput } from '../story.js';

const collection = parseIntimateDialogue([
  '\uFEFF資料の説明',
  '■カテゴリB：接触への反応',
  '接触のサンプル。',
  'カテゴリD「行為の最中」',
  '最中のサンプル。',
  'カテゴリF「相手に働きかける」',
  '働きかけるサンプル。',
  '# 見出しの説明',
  '# G：親しさ', '親しさのサンプル。',
  'カテゴリI「接触への反応（別の調子）」',
  '接触の別例。',
  'カテゴリJ「行為の最中（別の調子）」',
  '最中の別例。',
].join('\r\n'));

const scene = { ...opening, participants: ['shuka'] };
const turn = raw => ({ scene, input: parseInput(raw) });

test('資料は3種類の見出しを読み込み、場面が進んだ後も要点に合う台詞を選ぶ', () => {
  assert.deepEqual([...collection.keys()], ['B', 'D', 'F', 'G', 'I', 'J']);
  assert.deepEqual(collection.get('F').lines, ['働きかけるサンプル。']);
  const history = [turn('*キスをした*'), turn('*自分で入れてくる*')];
  const select = (raw, prior = history, moved = false) => selectIntimateDialogue(collection, parseInput(raw), prior, scene, moved);
  assert.deepEqual(select('もうちょっとだけ……').map(row => row.text),
    ['最中のサンプル。', '最中の別例。', '働きかけるサンプル。']);
  assert.deepEqual(select('*猫を撫でる*'), []);
  assert.deepEqual(select('もっと', [...history, turn('猫の話をしよう')]), []);
  assert.deepEqual(select('もっと', history, true), []);
});

test('資料の台詞を生成プロンプトに渡し、文面をコピーした返信は除く', async t => {
  let prompt;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    prompt = JSON.parse(request.body).messages[0].content;
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      blocks: [
        { kind: 'speech', speaker: 'shuka', text: '最中のサンプル！' },
        { kind: 'speech', speaker: 'shuka', text: '若様、今はわらわの話を聞いてくだされ。' },
      ],
    }) } }] });
  });
  const reply = await generateReply({ scene }, [], parseInput('*性行為を始めた*'), {
    apiKey: 'test-only', model: 'deepseek-ai/DeepSeek-V4.1-Flash', intimateDialogue: collection,
  });
  assert.match(prompt, /参考台詞: .*最中のサンプル。/u);
  assert.doesNotMatch(prompt, /接触のサンプル。/u);
  assert.equal(reply.blocks.length, 2);
  assert.equal(reply.blocks[1].text, '若様、今はわらわの話を聞いてくだされ。');
});
