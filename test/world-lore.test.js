import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadCast } from '../characters.js';
import { loadWorldLore, selectWorldLore } from '../world-lore.js';

test('世界観は入った場所と入力に一致する項目を必要なターンにだけ参照する', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'noctalith-canon-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'settei.txt');
  await writeFile(path, '###オルタパレス###\r\n三つの世界の狭間。\r\n\r\n### 魔力 ###\r\nマナは休息で回復。');
  const lore = await loadWorldLore(path);
  const library = { place: '古書庫' };
  assert.deepEqual(selectWorldLore(lore, library, [{ text: 'おはよう' }]).map(section => section.title), ['オルタパレス']);
  assert.deepEqual(selectWorldLore(lore, library, [{ text: 'おはよう' }], library), []);
  assert.deepEqual(selectWorldLore(lore, library, [{ text: 'マナはどう回復する？' }], library).map(section => section.title), ['魔力']);
});

test('既存の取り込みデータに資料の呼び方と肩書のトリガーを補う', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'noctalith-canon-cast-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'characters.json'), JSON.stringify([
    { ref: 'C000156', name: 'ワイズ', profile: {} },
    { ref: 'C000150', name: 'ソルベ', profile: { address: 'マスター' } },
  ]));
  const roster = await loadCast(directory);
  assert.equal(roster.C000156.profile.address, 'ミカド様');
  assert.equal(roster.C000156.profile.arrivalTriggers, 'ワイズ、古書庫、司書長');
  assert.equal(roster.C000150.profile.address, 'マスター');
  assert.equal(roster.C000150.profile.arrivalTriggers, 'ソルベ、氷軍団、副官、八星剣');
});
