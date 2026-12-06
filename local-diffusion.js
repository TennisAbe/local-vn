import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { requestImage } from './deepinfra.js';
import { decodeImage, fetchImageResponse, ImageError, portraitSourcePixelLimit, readImageBytes, readImageJson } from './image-errors.js';

function localAddress(value, setting) {
  let address;
  try { address = new URL(value); } catch { /* Report the setting below. */ }
  if (!address || !['http:', 'https:'].includes(address.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
    || address.username || address.password || address.pathname !== '/' || address.search || address.hash) {
    throw new Error(`${setting} には http://127.0.0.1:7860 のようなPC内のURLを設定してください。`);
  }
  return address.origin;
}

function integerSetting(env, key, fallback, min, max, step = 1) {
  const value = Number(env[key]?.trim() || fallback);
  if (!Number.isInteger(value) || value < min || value > max || value % step) {
    throw new Error(`${key} は ${min}〜${max} の ${step} 刻みで設定してください。`);
  }
  return value;
}

function decimalSetting(env, key, fallback, min, max) {
  const value = Number(env[key]?.trim() || fallback);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${key} は ${min}〜${max} の数値で設定してください。`);
  }
  return value;
}

function hiresOptions(env, width, height) {
  const enabled = env.SD_WEBUI_HIRES_FIX?.trim().toLowerCase() || 'false';
  if (enabled === 'false') return { enable_hr: false };
  if (enabled !== 'true') throw new Error('SD_WEBUI_HIRES_FIX は true または false を設定してください。');
  const scale = decimalSetting(env, 'SD_WEBUI_HR_SCALE', 1.5, 1, 4);
  if (Math.floor(width * scale) * Math.floor(height * scale) > portraitSourcePixelLimit) {
    throw new Error('Hires. fix の出力が4096×4096画素相当を超えます。SD_WEBUI_HR_SCALE または生成サイズを下げてください。');
  }
  return {
    enable_hr: true, hr_scale: scale,
    hr_upscaler: env.SD_WEBUI_HR_UPSCALER?.trim() || 'Lanczos',
    hr_second_pass_steps: integerSetting(env, 'SD_WEBUI_HR_SECOND_PASS_STEPS', 14, 0, 150),
    denoising_strength: decimalSetting(env, 'SD_WEBUI_HR_DENOISING_STRENGTH', 0.35, 0, 1),
  };
}

function responseSeed(info) {
  try {
    const { seed } = typeof info === 'string' ? JSON.parse(info) ?? {} : info ?? {};
    if (Number.isSafeInteger(seed) && seed >= 0) return seed;
  } catch {
    // Some WebUI builds return the image without structured generation info.
  }
}

function loraSetting(env, key, fallback) {
  const lora = env[key]?.trim() ?? fallback;
  if (lora && !/^(?:<lora:[^<>\r\n]+>[ \t]*)+$/u.test(lora)) {
    throw new Error(`${key} には WebUI が挿入する <lora:名前:強度> のタグを指定してください。`);
  }
  return lora;
}

function webuiPortraitPreset(env) {
  const preset = env.SD_WEBUI_PORTRAIT_PRESET?.trim();
  if (!preset) return;
  if (preset !== 'wai-illustrious') {
    throw new Error('SD_WEBUI_PORTRAIT_PRESET は wai-illustrious を指定してください。');
  }
  return {
    checkpoint: env.SD_WEBUI_PORTRAIT_CHECKPOINT?.trim() || 'waiNSFWIllustrious_v140.safetensors',
    vae: env.SD_WEBUI_PORTRAIT_VAE?.trim() || 'illustriousXLV20_v10.safetensors',
    lora: loraSetting(env, 'SD_WEBUI_PORTRAIT_LORA', '<lora:One_Punch_Man_ILX1_64_V2_SD8:1>'),
    settings: {
      width: 736, height: 920, steps: 20, sampler_name: 'DPM++ 2M SDE', scheduler: 'Karras', cfg_scale: 7,
      enable_hr: true, hr_scale: 2, hr_upscaler: 'Latent', hr_second_pass_steps: 0, denoising_strength: 0.7, hr_cfg: 7,
    },
  };
}

function installedWebuiModel(items, configured, key) {
  const normalize = value => value.toLowerCase();
  const filename = value => normalize(value).replace(/\s+\[[a-f\d]+\]$/u, '').split(/[\\/]/u).at(-1);
  const matches = Array.isArray(items) ? items.filter(item =>
    [item?.[key], item?.title, item?.model_name, item?.hash, item?.filename].some(
      value => typeof value === 'string' && filename(value) === filename(configured),
    )) : [];
  return matches.find(item => typeof item[key] === 'string' && normalize(item[key]) === normalize(configured))?.[key]
    ?? (matches.length === 1 ? matches[0][key] : undefined);
}

async function portraitOverrides(base, preset, signal, headers) {
  const requests = { signal, headers };
  const [models, vaes] = await Promise.all([
    localResponse(base, '/sdapi/v1/sd-models', requests, 'sd-models').then(result => readImageJson(result, signal)),
    localResponse(base, '/sdapi/v1/sd-vae', requests, 'sd-vae').then(result => readImageJson(result, signal)),
  ]);
  const checkpoint = installedWebuiModel(models, preset.checkpoint, 'title');
  const vae = installedWebuiModel(vaes, preset.vae, 'model_name');
  if (!checkpoint) throw new ImageError('WEBUI_PORTRAIT_CHECKPOINT', `WebUIでチェックポイント「${preset.checkpoint}」を特定できません。ファイル名を確認してください。`);
  if (!vae) throw new ImageError('WEBUI_PORTRAIT_VAE', `WebUIでVAE「${preset.vae}」を特定できません。ファイル名を確認してください。`);
  return {
    override_settings: {
      sd_model_checkpoint: checkpoint, sd_vae: vae, CLIP_stop_at_last_layers: 1, sd_vae_overrides_per_model_preferences: true,
    },
    override_settings_restore_afterwards: true,
  };
}

export function createImageGenerator(env, root) {
  const provider = env.IMAGE_PROVIDER?.trim().toLowerCase() || 'webui';
  if (provider === 'deepinfra') {
    const apiKey = env.DEEPINFRA_API_KEY?.trim();
    return {
      provider, label: 'DeepInfra', generate: apiKey ? ({ prompt }) => requestImage({ apiKey, prompt }) : undefined,
      setup: '.env.local に DEEPINFRA_API_KEY を設定し、NOCTALITH を再起動してください。',
    };
  }
  if (provider === 'webui') {
    const base = localAddress(env.SD_WEBUI_URL?.trim() || 'http://127.0.0.1:7860', 'SD_WEBUI_URL');
    const width = integerSetting(env, 'SD_WEBUI_WIDTH', 768, 256, 2048, 8);
    const height = integerSetting(env, 'SD_WEBUI_HEIGHT', 1024, 256, 2048, 8);
    const steps = integerSetting(env, 'SD_WEBUI_STEPS', 28, 1, 100);
    const auth = env.SD_WEBUI_AUTH?.trim();
    const headers = { 'Content-Type': 'application/json', ...(auth && { Authorization: 'Basic ' + Buffer.from(auth).toString('base64') }) };
    const defaultLora = loraSetting(env, 'SD_WEBUI_LORA');
    const defaults = { width, height, steps, ...hiresOptions(env, width, height) };
    const portraitPreset = webuiPortraitPreset(env);
    return { provider, label: 'Stable Diffusion WebUI', generate: async ({ prompt, negativePrompt, kind }) => {
      const signal = AbortSignal.timeout(300000);
      const preset = kind === 'portrait' ? portraitPreset : undefined;
      const lora = preset?.lora ?? defaultLora;
      const sentPrompt = lora ? [prompt, lora].filter(Boolean).join(', ') : prompt;
      const settings = preset ? { ...preset.settings, ...await portraitOverrides(base, preset, signal, headers) } : defaults;
      const response = await localResponse(base, '/sdapi/v1/txt2img', {
        signal, method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: sentPrompt, negative_prompt: negativePrompt, ...settings, seed: -1,
          batch_size: 1, n_iter: 1, send_images: true, save_images: false,
        }),
      }, 'txt2img');
      const result = await readImageJson(response, signal);
      const seed = responseSeed(result?.info);
      return {
        ...decodeImage(result?.images?.[0]),
        generation: { prompt: sentPrompt, negativePrompt, settings, ...(seed !== undefined && { seed }) },
      };
    } };
  }
  if (provider === 'comfyui') {
    const base = localAddress(env.COMFYUI_URL?.trim() || 'http://127.0.0.1:8188', 'COMFYUI_URL');
    const workflow = resolve(root, env.COMFYUI_WORKFLOW?.trim() || 'data/comfyui-api.json');
    return { provider, label: 'ComfyUI', generate: options => requestComfyImage(base, workflow, options) };
  }
  throw new Error('IMAGE_PROVIDER は deepinfra、webui、comfyui のいずれかを設定してください。');
}

async function localResponse(base, path, options, operation) {
  const response = await fetchImageResponse(base + path, options);
  if (!response.ok) {
    const missingApi = response.status === 404 && operation === 'txt2img'
      ? ' WebUIの起動オプションに --api を指定してください。' : '';
    throw new ImageError('IMAGE_LOCAL_HTTP', `ローカル画像生成APIでエラーが発生しました（HTTP ${response.status}）。${missingApi}`,
      { operation, status: response.status });
  }
  return response;
}

async function loadWorkflow(path, { prompt, negativePrompt }) {
  let source;
  try { source = await readFile(path, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') {
      throw new ImageError('COMFY_WORKFLOW_MISSING', 'ComfyUIのAPI形式ワークフローが見つかりません。');
    }
    throw new ImageError('COMFY_WORKFLOW_READ', 'ComfyUIのAPI形式ワークフローを読み込めませんでした。');
  }
  let workflow;
  try { workflow = JSON.parse(source.replace(/^\uFEFF/u, '')); }
  catch {
    throw new ImageError('COMFY_WORKFLOW_JSON', 'ComfyUIのワークフローが有効なJSONになっていません。');
  }
  let hasPrompt = false;
  for (const node of Object.values(workflow ?? {})) {
    for (const [key, value] of Object.entries(node?.inputs ?? {})) {
      if (typeof value === 'string') {
        hasPrompt ||= value.includes('__NOCTALITH_PROMPT__');
        node.inputs[key] = value.replace(/__NOCTALITH_(PROMPT|NEGATIVE)__/gu,
          (_, placeholder) => placeholder === 'PROMPT' ? prompt : negativePrompt);
      } else if ((key === 'seed' || key === 'noise_seed') && Number.isInteger(value)) {
        node.inputs[key] = randomInt(0x100000000);
      }
    }
  }
  if (!hasPrompt) {
    throw new ImageError('COMFY_WORKFLOW_PROMPT', 'ComfyUIのワークフローで正のプロンプトに __NOCTALITH_PROMPT__ を指定してください。');
  }
  return workflow;
}

async function requestComfyImage(base, path, options) {
  const workflow = await loadWorkflow(path, options);
  const signal = AbortSignal.timeout(300000);
  const request = await localResponse(base, '/prompt', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow }),
  }, 'prompt');
  const { prompt_id: id } = await readImageJson(request, signal) ?? {};
  if (typeof id !== 'string' || !/^[\da-z-]{1,64}$/iu.test(id)) {
    throw new ImageError('COMFY_QUEUE', 'ComfyUIが画像生成の受付IDを返しませんでした。');
  }
  while (!signal.aborted) {
    const response = await localResponse(base, '/history/' + id, { signal }, 'history');
    const result = (await readImageJson(response, signal))?.[id];
    if (result?.status?.status_str === 'error') throw new ImageError('COMFY_EXECUTION', 'ComfyUIでワークフローの実行が失敗しました。ComfyUIのログを確認してください。', { promptId: id });
    const image = Object.values(result?.outputs ?? {}).flatMap(output => output.images ?? [])[0];
    if (typeof image?.filename === 'string') {
      const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? '', type: image.type ?? 'output' });
      const downloaded = await localResponse(base, '/view?' + query, { signal }, 'view');
      try { return readImageBytes(Buffer.from(await downloaded.arrayBuffer())); }
      catch (error) {
        if (error instanceof ImageError) throw error;
        throw new ImageError('COMFY_DOWNLOAD', 'ComfyUIから生成画像を読み込めませんでした。', { promptId: id });
      }
    }
    if (result?.status?.completed) throw new ImageError('COMFY_OUTPUT', 'ComfyUIは完了しましたが画像がありません。Save Imageノードを確認してください。', { promptId: id });
    await wait(800, undefined, { signal }).catch(() => {});
  }
  throw new ImageError('IMAGE_TIMEOUT', 'ComfyUIの画像生成が制限時間内に完了しませんでした。', { promptId: id });
}
