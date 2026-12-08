import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createRpgProgress } from '../rpg/progress.js';

test('RPG進行は専用テーブルに保存され、物語セッションとは混ざらない', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL)');

  const progress = createRpgProgress(db);
  assert.deepEqual(progress.get('hero'), { level: 1, xp: 0 });
  const awarded = progress.award({ hero: 50, mage: 10 });
  assert.deepEqual(awarded.hero, { progress: { level: 2, xp: 0 }, levelUps: [2] });
  assert.deepEqual(awarded.mage, { progress: { level: 1, xp: 10 }, levelUps: [] });

  progress.save('hero', { level: 3, xp: 25 });
  const reopened = createRpgProgress(db);
  assert.deepEqual(reopened.get('hero'), { level: 3, xp: 25 });
  assert.deepEqual(reopened.all(), { hero: { level: 3, xp: 25 }, mage: { level: 1, xp: 10 } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('現在HPは戦闘をまたいで保持され、経験値付与でも消えず、休むと全快に戻る', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const progress = createRpgProgress(db);

  progress.setHp('hero', 37);
  assert.equal(progress.get('hero').hp, 37);
  progress.award({ hero: 10 });
  assert.equal(progress.get('hero').hp, 37, '経験値付与で現在HPが消えないこと');
  progress.setHp('hero', null);
  assert.equal('hp' in progress.get('hero'), false, 'null で全快（hp を持たない）');

  progress.setHp('hero', 5);
  progress.setHp('mage', 9);
  progress.heal(['hero']);
  assert.equal('hp' in progress.get('hero'), false);
  assert.equal(progress.get('mage').hp, 9, '対象外は回復しない');
  progress.heal();
  assert.equal('hp' in progress.get('mage'), false, '引数なしで全員回復');
});

test('現在MPはHPと同様に保持され、経験値付与でも消えず、休むと全快に戻る', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const progress = createRpgProgress(db);

  progress.setMp('hero', 3);
  assert.equal(progress.get('hero').mp, 3);
  progress.award({ hero: 10 });
  assert.equal(progress.get('hero').mp, 3, '経験値付与で現在MPが消えないこと');
  progress.setHp('hero', 50);
  progress.heal(['hero']);
  assert.equal('mp' in progress.get('hero'), false, '休むとMPも全快（mp を持たない）');
  assert.equal('hp' in progress.get('hero'), false);
  progress.setMp('hero', null);
  assert.equal('mp' in progress.get('hero'), false, 'null で全快');
});

test('編成（パーティ選択）は rpg_state に保存され、再読込でも残る', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const progress = createRpgProgress(db);
  assert.deepEqual(progress.party(), []);
  progress.setParty(['hero', 'mage']);
  const reopened = createRpgProgress(db);
  assert.deepEqual(reopened.party(), ['hero', 'mage']);
  reopened.setParty([]);
  assert.deepEqual(reopened.party(), []);
});
