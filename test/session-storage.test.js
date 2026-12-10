import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createSessionStorage } from '../session-storage.js';
import { createWorldAssets } from '../world-assets.js';

test('旧形式の履歴を一度だけ移行し、新しいターンとキャラ登録を一緒に保存する', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL)');
  const first = { raw: '旧形式の入力', blocks: [{ kind: 'narration', text: '旧形式の返信' }] };
  const old = { id: 'sample', title: '移行対象', turns: [first], cursor: 0 };
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(old.id, 4, JSON.stringify(old));

  const storage = createSessionStorage(db);
  assert.deepEqual(storage.turns(old.id), [first]);
  assert.deepEqual(storage.list(), [{ id: old.id, title: old.title, cursor: 0 }]);
  const world = createWorldAssets(db, {});
  const { character, draft } = await world.prepareCharacter('エリス', {});
  assert.equal(world.get(character.id), undefined);
  const second = { raw: '新しい入力', blocks: [{ kind: 'speech', speaker: character.id, text: 'よろしく。' }] };
  const next = { ...old, turns: [first, second] };
  assert.throws(() => storage.save(next, 4, { turn: second, beforeCommit() {
    world.commitCharacter(draft);
    throw new Error('中断');
  } }), /中断/);
  assert.deepEqual(storage.turns(old.id), [first]);
  assert.equal(world.get(character.id), undefined);

  assert.ok(storage.save(next, 4, { turn: second, beforeCommit: () => world.commitCharacter(draft) }));
  assert.equal(world.get(character.id).name, 'エリス');
  storage.saveCandidate(old.id, 5, { token: 'candidate', turn: second });
  assert.ok(storage.save(next, 5, { retainCandidate: true }));
  const reopened = createSessionStorage(db);
  assert.deepEqual(reopened.turns(old.id), [first, second]);
  assert.equal(reopened.candidate(old.id, 6).token, 'candidate');
  assert.ok(world.deleteCharacter(character.id));
  assert.equal(world.get(character.id), undefined);
  assert.deepEqual(reopened.turns(old.id), [first, second]);
});

test('所属人物は主人と役割の組み合わせで再利用し、所属も保存する', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const world = createWorldAssets(db, {});
  const affiliation = { ownerId: 'C000199', ownerName: 'アスティリア', role: '配下' };
  const first = await world.prepareCharacter('アスティリアの配下', { affiliation });
  const second = await world.prepareCharacter('アスティリアの側近', { affiliation: { ...affiliation, role: '側近' } });
  const third = await world.prepareCharacter('ヤミの配下', { affiliation: { ...affiliation, ownerId: 'C000136', ownerName: 'ヤミ' } });
  assert.equal(new Set([first.character.id, second.character.id, third.character.id]).size, 3);
  world.commitCharacter(first.draft);
  const reopened = createWorldAssets(db, {});
  const next = await reopened.prepareCharacter('アスティリアの配下', { affiliation });
  assert.equal(next.character.id, first.character.id);
  assert.deepEqual(next.character.affiliation, affiliation);
  assert.equal(next.draft, undefined);
});

test('やり直しは選択したターンの直前までを複製し、元の履歴は保持する', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL)');
  const storage = createSessionStorage(db);
  const source = { id: 'source', title: '元の物語', turns: [] };
  storage.insert(source);
  const first = { raw: '前の入力' };
  const last = { raw: 'やり直す入力' };
  assert.ok(storage.save({ ...source, turns: [first] }, 0, { turn: first }));
  assert.ok(storage.save({ ...source, turns: [first, last] }, 1, { turn: last }));

  const fork = { id: 'fork', title: 'やり直し', turns: [], draftInput: last.raw, awaitingReply: true, memoryNote: '覚えてほしいこと' };
  assert.equal(storage.restart(fork, source.id, 1, 1), false);
  assert.equal(storage.get(fork.id), undefined);
  assert.equal(storage.restart(fork, source.id, 2, 1), true);
  assert.deepEqual(storage.turns(fork.id), [first]);
  assert.deepEqual(storage.turns(source.id), [first, last]);
  assert.equal(JSON.parse(storage.get(fork.id).state).memoryNote, fork.memoryNote);
  assert.equal(JSON.parse(storage.get(fork.id).state).draftInput, last.raw);
});
