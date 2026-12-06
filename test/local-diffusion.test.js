import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createImageGenerator } from '../local-diffusion.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR+sAAAAASUVORK5CYII=';

test('会話用のDeepInfraキーがあっても、画像生成先の初期値はローカルWebUI', async t => {
  const generator = createImageGenerator({ DEEPINFRA_API_KEY: 'test-only' });
  assert.equal(generator.label, 'Stable Diffusion WebUI');
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('WebUI is offline'); });
  await assert.rejects(generator.generate({ prompt: 'portrait' }));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], 'http://127.0.0.1:7860/sdapi/v1/txt2img');
  assert.equal(createImageGenerator({ IMAGE_PROVIDER: 'deepinfra' }).provider, 'deepinfra');
});

test('WebUIは指定したPC内のAPIに画像生成を送り、画像を読み取る', async t => {
  const generator = createImageGenerator({
    IMAGE_PROVIDER: 'webui', SD_WEBUI_URL: 'http://127.0.0.1:7880', SD_WEBUI_WIDTH: '512',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, 'http://127.0.0.1:7880/sdapi/v1/txt2img');
    const data = JSON.parse(body);
    assert.equal(data.prompt, 'Osaka, Japan');
    assert.equal(data.negative_prompt, 'medieval town');
    assert.equal(data.width, 512);
    assert.equal(data.height, 1024);
    assert.ok(!data.override_settings);
    return Response.json({ images: [png] });
  });
  const image = await generator.generate({ prompt: 'Osaka, Japan', negativePrompt: 'medieval town' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(image.mime, 'image/png');
  assert.throws(() => createImageGenerator({ IMAGE_PROVIDER: 'webui', SD_WEBUI_URL: 'https://example.com' }), /PC内/u);
});

test('ComfyUIはAPI形式のワークフローにプロンプトを渡し、履歴の画像を取得する', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'noctalith-comfy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'workflow.json'), JSON.stringify({
    1: { class_type: 'CLIPTextEncode', inputs: { text: 'anime art, __NOCTALITH_PROMPT__' } },
    2: { class_type: 'CLIPTextEncode', inputs: { text: '__NOCTALITH_NEGATIVE__' } },
    3: { class_type: 'SaveImage', inputs: {} },
  }));
  const generator = createImageGenerator({ IMAGE_PROVIDER: 'comfyui', COMFYUI_WORKFLOW: 'workflow.json' }, directory);
  const fetch = t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    switch (new URL(url).pathname) {
      case '/prompt': {
        const { prompt } = JSON.parse(body);
        assert.equal(prompt[1].inputs.text, 'anime art, full-body standing character');
        assert.equal(prompt[2].inputs.text, 'cropped feet');
        return Response.json({ prompt_id: 'image-job-1' });
      }
      case '/history/image-job-1':
        return Response.json({ 'image-job-1': { outputs: { 3: { images: [{ filename: 'sample picture.png', subfolder: '', type: 'output' }] } } } });
      case '/view':
        assert.equal(new URL(url).searchParams.get('filename'), 'sample picture.png');
        return new Response(Buffer.from(png, 'base64'));
      default:
        assert.fail(url);
    }
  });
  const image = await generator.generate({ prompt: 'full-body standing character', negativePrompt: 'cropped feet' });
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(image.mime, 'image/png');
});
