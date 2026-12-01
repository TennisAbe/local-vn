import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseInput, validateBlocks } from '../story.js';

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
