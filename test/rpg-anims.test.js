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

// ヤミは6技すべてにモーションがあり、全技を接続した。タイミングは各技の
// 完成版モーションWebP（yami-ougi-motion.webp / yami-skill-*-motion.webp）の
// ANMF duration 実測で、総時間は制作メモ（yami-ougi-notes.md /
// yami-skill-*-notes.md）のポーズ表と一致する。インパクト同期点は、技の
// エフェクトが対象へ届くポーズ（冥衣黒幕は 10-impact、他は各技の着弾・
// 覆い・一閃・解放にあたるポーズ）の開始時刻。
test('技モーション：ヤミの6技すべてがマニフェストに解決でき、完成版WebPと同じ総時間', async () => {
  const { skillsFor } = await import('../rpg/skills.js');
  const expected = new Map([
    ['黒衣影縫', { url: '/rpg/anims/yami-kage-nui.json', frames: 14, totalMs: 2980, impactSrc: '09-apex.webp', impactAt: 1520 }],
    ['闇布幻衣', { url: '/rpg/anims/yami-genei.json', frames: 17, totalMs: 3520, impactSrc: '11-cover.webp', impactAt: 2150 }],
    ['夜帳黒装', { url: '/rpg/anims/yami-yocho.json', frames: 17, totalMs: 3810, impactSrc: '11-engulf.webp', impactAt: 2070 }],
    ['影衣断裁', { url: '/rpg/anims/yami-dansai.json', frames: 17, totalMs: 3140, impactSrc: '09-slash1.webp', impactAt: 1670 }],
    ['漆黒装束', { url: '/rpg/anims/yami-shikkoku.json', frames: 16, totalMs: 3350, impactSrc: '10-wave.webp', impactAt: 1940 }],
    ['冥衣黒幕', { url: '/rpg/anims/yami-meii.json', frames: 23, totalMs: 4790, impactSrc: '10-impact.webp', impactAt: 2840 }],
  ]);
  const yamiSkills = skillsFor('ヤミ');
  assert.equal(yamiSkills.length, 6);
  for (const skill of yamiSkills) {
    const exp = expected.get(skill.name);
    assert.ok(exp, `${skill.name} の期待値が無い`);
    assert.equal(skill.anim, exp.url, `${skill.name} の anim`);
    const manifest = JSON.parse(
      await readFile(new URL(exp.url.replace('/rpg/anims/', ''), animsDir), 'utf8'));
    assert.equal(manifest.frames.length, exp.frames, `${skill.name} のフレーム数`);
    assert.equal(manifest.totalMs, exp.totalMs, `${skill.name} の総時間`);
    assert.equal(manifest.frames.reduce((sum, f) => sum + f.duration, 0), manifest.totalMs);
    assert.equal(manifest.frames[manifest.impactIndex].src, exp.impactSrc,
      `${skill.name} のインパクトフレーム`);
    const impactAt = manifest.frames
      .slice(0, manifest.impactIndex)
      .reduce((sum, f) => sum + f.duration, 0);
    assert.equal(impactAt, exp.impactAt, `${skill.name} のインパクト開始時刻`);
    for (const frame of manifest.frames) {
      assert.ok(Number.isInteger(frame.duration) && frame.duration > 0);
      const info = await stat(new URL(
        manifest.base.replace('/rpg/anims/', '') + frame.src, animsDir));
      assert.ok(info.size > 0, `${skill.name}: ${frame.src} が空です`);
    }
  }
});
