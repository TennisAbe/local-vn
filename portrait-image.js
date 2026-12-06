import sharp from 'sharp';
import { ImageError } from './image-errors.js';

const canvas = { width: 640, height: 1138, top: 56 };
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

export async function normalizePortrait(bytes) {
  let decoded;
  try {
    decoded = await sharp(bytes, { limitInputPixels: 4194304 })
      .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch {
    throw new ImageError('PORTRAIT_DECODE', '立ち絵の画像を展開できませんでした。画像の種類や解像度を確認してください。');
  }
  const { data, info } = decoded;
  const { width, height } = info;
  let left = width, top = height, right = -1, bottom = -1;
  let keyed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const other = Math.max(data[i], data[i + 2]);
      if (data[i + 3] >= 16 && data[i + 1] >= 110 && data[i + 1] - other > 42) {
        data[i + 3] = 0;
        keyed++;
      }
      if (data[i + 3] < 16) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const statistics = { width, height, greenRemovedPercent: Math.round(keyed / (width * height) * 1000) / 10 };
  if (bottom < 0) {
    throw new ImageError('PORTRAIT_EMPTY', '背景を除去した後、人物の画素が残りませんでした。', statistics);
  }
  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  const margin = Math.max(2, Math.floor(height * .008));
  const margins = { top, bottom: height - bottom - 1, left, right: width - right - 1 };
  const shortEdges = Object.keys(margins).filter(edge => margins[edge] < margin);
  const opaqueCorners = [0, width - 1, (height - 1) * width, width * height - 1]
    .filter(index => data[index * 4 + 3] >= 16).length;
  const checks = [];
  if (opaqueCorners >= 3) checks.push(['PORTRAIT_BACKGROUND', '背景を分離できませんでした。画像の四隅に不透明な画素が残っています。']);
  if (cropHeight < height * .62) checks.push(['PORTRAIT_TOO_SHORT', '透過後の人物が小さすぎます。']);
  if (cropWidth > cropHeight * .94) checks.push(['PORTRAIT_TOO_WIDE', '透過後の範囲が横に広すぎます。']);
  if (shortEdges.length) checks.push(['PORTRAIT_EDGE', '頭・衣装・靴の周りに必要な余白が足りません。']);
  if (checks.length) {
    throw new ImageError(checks[0][0], checks.map(([, message]) => message).join(' '), {
      ...statistics, cropWidth, cropHeight, opaqueCorners, margins, requiredMargin: margin,
      shortEdges, failedChecks: checks.map(([code]) => code),
    });
  }

  try {
    const { data: png, info: size } = await sharp(data, { raw: { width, height, channels: 4 } })
      .extract({ left, top, width: cropWidth, height: cropHeight })
      .resize({ width: canvas.width - 24, height: canvas.height - canvas.top, fit: 'inside' })
      .png().toBuffer({ resolveWithObject: true });
    const offset = Math.floor((canvas.width - size.width) / 2);
    return await sharp(png).extend({
      top: canvas.height - size.height, bottom: 0, left: offset, right: canvas.width - size.width - offset,
      background: transparent,
    }).png().toBuffer();
  } catch {
    throw new ImageError('PORTRAIT_ENCODE', '透過した立ち絵のサイズ調整かPNGへの変換に失敗しました。', statistics);
  }
}
