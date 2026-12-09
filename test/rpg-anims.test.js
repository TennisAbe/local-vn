// フレームアニメのマニフェスト検証（ステップ3）。
// タイミングは完成版モーションWebP（homura-flamesword-frames-motion.webp /
// homura-ougi-motion-v5.webp）の ANMF チャンクから抽出した duration が正。
// ポーズ同定はマスク照合＋目視確認済みの並びをここで固定する。
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';

const animsDir = new URL('../public/rpg/anims/', import.meta.url);

async function loadManifest(name) {
  return JSON.parse(await readFile(new URL(`${name}.json`, animsDir), 'utf8'));
}

const poseOf = frame => frame.src.replace(/\.webp$/u, '');

test('通常攻撃マニフェスト：完成版WebPと同じ10フレーム・1790ms', async () => {
  const manifest = await loadManifest('homura-attack');
  assert.equal(manifest.frames.length, 10);
  assert.equal(manifest.totalMs, 1790);
  assert.equal(manifest.frames.reduce((sum, f) => sum + f.duration, 0), manifest.totalMs);
  assert.deepEqual(manifest.frames.map(poseOf), [
    'ready', 'ready', 'raise', 'raise', 'midswing',
    'side-impact', 'side-impact', 'ready', 'ready', 'ready',
  ]);
  assert.equal(poseOf(manifest.frames[manifest.impactIndex]), 'side-impact');
});

test('奥義マニフェスト：完成版WebPと同じ36フレーム・5010ms・ポーズ順', async () => {
  const manifest = await loadManifest('homura-skill');
  assert.equal(manifest.frames.length, 36);
  assert.equal(manifest.totalMs, 5010);
  assert.equal(manifest.frames.reduce((sum, f) => sum + f.duration, 0), manifest.totalMs);
  // 連続する同一ポーズを畳んだ並びが、完成版v5のポーズ順と一致すること。
  const unique = [];
  for (const frame of manifest.frames) {
    const pose = poseOf(frame);
    if (unique.at(-1) !== pose) unique.push(pose);
  }
  assert.deepEqual(unique, [
    'ready', 'hand', 'stance', 'half', 'charge-start', 'flames', 'charge',
    'vortex', 'charge-deep', 'concentrate', 'crouch', 'takeoff', 'leap',
    'rise', 'grow', 'apex', 'giant-raise', 'tilt20', 'swing-start', 'tilt70',
    'giant-swing', 'maxarc', 'pre-impact', 'contact', 'giant-impact',
    'clearing', 'fade', 'shrink2', 'side-impact', 'recover', 'ready',
  ]);
  assert.equal(poseOf(manifest.frames[manifest.impactIndex]), 'giant-impact');
  // インパクト開始時刻（ダメージ同期点）は 3400ms。
  const impactAt = manifest.frames
    .slice(0, manifest.impactIndex)
    .reduce((sum, f) => sum + f.duration, 0);
  assert.equal(impactAt, 3400);
});

test('マニフェストが参照するフレーム画像がすべて実在する', async () => {
  for (const name of ['homura-attack', 'homura-skill']) {
    const manifest = await loadManifest(name);
    assert.equal(manifest.base, '/rpg/anims/homura/');
    for (const frame of manifest.frames) {
      assert.ok(Number.isInteger(frame.duration) && frame.duration > 0);
      const info = await stat(new URL(`homura/${frame.src}`, animsDir));
      assert.ok(info.size > 0, `${name}: ${frame.src} が空です`);
    }
  }
});

// ステップ7：技ごとのモーションは技データ（rpg/skills.js の anim）から
// マニフェストを引く。タイミングは各キャラの完成版モーションWebP
// （*-ougi-motion.webp）の ANMF duration が正で、総時間は制作メモと一致する。
test('技モーション：技データからマニフェストを解決でき、完成版WebPと同じ総時間', async () => {
  const { publicSkills } = await import('../rpg/skills.js');
  const expected = new Map([
    ['/rpg/anims/sui-taurus.json', { frames: 24, totalMs: 4690 }],
    ['/rpg/anims/fuu-kazaguruma.json', { frames: 25, totalMs: 4570 }],
    ['/rpg/anims/chika-kyogan.json', { frames: 25, totalMs: 4790 }],
    ['/rpg/anims/yuki-hyoka.json', { frames: 25, totalMs: 4790 }],
    ['/rpg/anims/hikari-longominiad.json', { frames: 25, totalMs: 4790 }],
  ]);
  const animUrls = new Set();
  for (const list of Object.values(publicSkills())) {
    for (const skill of list) if (skill.anim) animUrls.add(skill.anim);
  }
  for (const url of expected.keys()) {
    assert.ok(animUrls.has(url), `${url} が技データに紐づいていない`);
  }
  for (const [url, exp] of expected) {
    const manifest = JSON.parse(
      await readFile(new URL(url.replace('/rpg/anims/', ''), animsDir), 'utf8'));
    assert.equal(manifest.frames.length, exp.frames, `${url} のフレーム数`);
    assert.equal(manifest.totalMs, exp.totalMs, `${url} の総時間`);
    assert.equal(manifest.frames.reduce((sum, f) => sum + f.duration, 0), manifest.totalMs);
    assert.ok(manifest.frames[manifest.impactIndex].src.includes('impact'),
      `${url} のインパクトフレーム`);
    for (const frame of manifest.frames) {
      assert.ok(Number.isInteger(frame.duration) && frame.duration > 0);
      const info = await stat(new URL(
        manifest.base.replace('/rpg/anims/', '') + frame.src, animsDir));
      assert.ok(info.size > 0, `${url}: ${frame.src} が空です`);
    }
  }
});
