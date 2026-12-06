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
    assert.equal(data.enable_hr, false);
    assert.equal(data.hr_scale, undefined);
    assert.ok(!data.override_settings);
    return Response.json({ images: [png] });
  });
  const image = await generator.generate({ prompt: 'Osaka, Japan', negativePrompt: 'medieval town' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(image.mime, 'image/png');
  assert.throws(() => createImageGenerator({ IMAGE_PROVIDER: 'webui', SD_WEBUI_URL: 'https://example.com' }), /PC内/u);
});

test('WebUIに毎回同じLoRAタグを送り、Hires. fixの二段目を指定する', async t => {
  const generator = createImageGenerator({
    IMAGE_PROVIDER: 'webui', SD_WEBUI_LORA: '<lora:画風:0.8>',
    SD_WEBUI_HIRES_FIX: 'true', SD_WEBUI_HR_SCALE: '1.75', SD_WEBUI_HR_UPSCALER: 'Lanczos',
    SD_WEBUI_HR_SECOND_PASS_STEPS: '16', SD_WEBUI_HR_DENOISING_STRENGTH: '0.4',
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    images: [png], info: JSON.stringify({ seed: 123456 }),
  }));
  const portrait = await generator.generate({ prompt: 'standing character', negativePrompt: 'cropped feet' });
  await generator.generate({ prompt: 'empty hallway' });
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(portrait.generation.seed, 123456);
  assert.equal(portrait.generation.prompt, JSON.parse(fetch.mock.calls[0].arguments[1].body).prompt);
  assert.equal(portrait.generation.negativePrompt, 'cropped feet');
  assert.equal(portrait.generation.settings.hr_scale, 1.75);
  for (const [index, call] of fetch.mock.calls.entries()) {
    const [url, { body }] = call.arguments;
    assert.equal(url, 'http://127.0.0.1:7860/sdapi/v1/txt2img');
    const { prompt, negative_prompt, enable_hr, hr_scale, hr_upscaler, hr_second_pass_steps, denoising_strength } = JSON.parse(body);
    assert.equal(prompt, (index === 0 ? 'standing character' : 'empty hallway') + ', <lora:画風:0.8>');
    assert.equal(negative_prompt, index === 0 ? 'cropped feet' : undefined);
    assert.equal(enable_hr, true);
    assert.equal(hr_scale, 1.75);
    assert.equal(hr_upscaler, 'Lanczos');
    assert.equal(hr_second_pass_steps, 16);
    assert.equal(denoising_strength, 0.4);
  }
  assert.throws(() => createImageGenerator({ SD_WEBUI_LORA: '画風.safetensors' }), /SD_WEBUI_LORA/u);
  assert.throws(() => createImageGenerator({
    SD_WEBUI_HIRES_FIX: 'true', SD_WEBUI_WIDTH: '2048', SD_WEBUI_HEIGHT: '2048', SD_WEBUI_HR_SCALE: '3',
  }), /Hires. fix/u);
});

test('WAI Illustriousの設定を立ち絵だけに適用し、チェックポイントとVAEを照合する', async t => {
  const generator = createImageGenerator({ SD_WEBUI_PORTRAIT_PRESET: 'wai-illustrious', SD_WEBUI_LORA: '<lora:background:0.6>' });
  const requests = [];
  const checkpoint = 'anime/waiNSFWIllustrious_v140.safetensors [bdb59bac77]';
  const vae = 'illustriousXLV20_v10.safetensors';
  let vaeInstalled = true;
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    switch (new URL(url).pathname) {
      case '/sdapi/v1/sd-models': return Response.json([{ title: checkpoint, model_name: 'anime/waiNSFWIllustrious_v140' }]);
      case '/sdapi/v1/sd-vae': return Response.json(vaeInstalled ? [{ model_name: vae }] : []);
      case '/sdapi/v1/txt2img':
        requests.push(JSON.parse(body));
        return Response.json({ images: [png] });
      default: assert.fail(url);
    }
  });

  const result = await generator.generate({ kind: 'portrait', prompt: 'standing maid', negativePrompt: 'bad anatomy' });
  const { width, height, steps, sampler_name, scheduler, cfg_scale, enable_hr, hr_scale, hr_upscaler,
    hr_second_pass_steps, denoising_strength, hr_cfg, ...settings } = result.generation.settings;
  assert.deepEqual([width, height, steps, sampler_name, scheduler, cfg_scale], [736, 920, 20, 'DPM++ 2M SDE', 'Karras', 7]);
  assert.deepEqual([enable_hr, hr_scale, hr_upscaler, hr_second_pass_steps, denoising_strength, hr_cfg], [true, 2, 'Latent', 0, 0.7, 7]);
  assert.deepEqual(settings, {
    override_settings: { sd_model_checkpoint: checkpoint, sd_vae: vae, CLIP_stop_at_last_layers: 1, sd_vae_overrides_per_model_preferences: true },
    override_settings_restore_afterwards: true,
  });
  assert.deepEqual(requests[0], {
    prompt: 'standing maid, <lora:One_Punch_Man_ILX1_64_V2_SD8:1>', negative_prompt: 'bad anatomy',
    ...result.generation.settings, seed: -1, batch_size: 1, n_iter: 1, send_images: true, save_images: false,
  });
  await generator.generate({ prompt: 'empty hallway' });
  assert.equal(requests[1].prompt, 'empty hallway, <lora:background:0.6>');
  assert.equal(requests[1].width, 768);
  assert.equal(requests[1].override_settings, undefined);
  vaeInstalled = false;
  await assert.rejects(generator.generate({ kind: 'portrait', prompt: 'standing maid' }), { code: 'WEBUI_PORTRAIT_VAE' });
  assert.equal(requests.length, 2);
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
