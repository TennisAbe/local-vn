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
