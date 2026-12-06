import sharp from 'sharp';
import { ImageError, portraitSourcePixelLimit } from './image-errors.js';

const canvas = { width: 640, height: 1138, top: 56 };
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };
const alphaThreshold = 16;

function greenPixel(data, offset) {
  return data[offset + 1] >= 110 && data[offset + 1] - Math.max(data[offset], data[offset + 2]) > 42;
}

function perimeter(width, height) {
  const pixels = [];
  for (let x = 0; x < width; x++) pixels.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) pixels.push(y * width, (y + 1) * width - 1);
  return pixels;
}

function removeSolidBackdrop(data, width, height, border) {
  const opaque = border.filter(pixel => data[pixel * 4 + 3] >= alphaThreshold);
  if (opaque.length < border.length * .95) return;
  const colour = [0, 1, 2].map(channel => {
    const values = opaque.map(pixel => data[pixel * 4 + channel]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
  const matches = pixel => {
    const offset = pixel * 4;
    return data[offset + 3] >= alphaThreshold
      && Math.abs(data[offset] - colour[0]) <= 25
      && Math.abs(data[offset + 1] - colour[1]) <= 25
      && Math.abs(data[offset + 2] - colour[2]) <= 25;
  };
  if (opaque.filter(matches).length < border.length * .94) return;

  const visited = new Uint8Array(width * height);
  const queue = new Uint32Array(width * height);
  let end = 0;
  const visit = pixel => {
    if (visited[pixel]) return;
    visited[pixel] = 1;
    if (matches(pixel)) queue[end++] = pixel;
  };
  for (const pixel of opaque) visit(pixel);
  for (let index = 0; index < end; index++) {
    const pixel = queue[index];
    const x = pixel % width;
    if (x > 0) visit(pixel - 1);
    if (x < width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel < width * (height - 1)) visit(pixel + width);
  }
  if (end < width * height * .12 || end === width * height) return;
  let green = 0;
  for (let index = 0; index < end; index++) {
    const offset = queue[index] * 4;
    if (greenPixel(data, offset)) green++;
    data[offset + 3] = 0;
  }
  return { method: 'solid-border', removed: end, green, colour };
}

function removeBackground(data, width, height) {
  const border = perimeter(width, height);
  if (border.filter(pixel => data[pixel * 4 + 3] < alphaThreshold).length > border.length * .8) {
    return { method: 'existing-alpha', removed: 0, green: 0 };
  }
  const solid = removeSolidBackdrop(data, width, height, border);
  if (solid) return solid;
  // Retain chroma keying for green backdrops with stronger lighting variation.
  let green = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] >= alphaThreshold && greenPixel(data, offset)) {
      data[offset + 3] = 0;
      green++;
    }
  }
  return { method: 'green-key', removed: green, green };
}

export async function normalizePortrait(bytes) {
  let decoded;
  try {
    decoded = await sharp(bytes, { limitInputPixels: portraitSourcePixelLimit })
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } catch {
    throw new ImageError('PORTRAIT_DECODE', '立ち絵の画像を展開できませんでした。画像の種類や解像度を確認してください。');
  }
  const { data, info } = decoded;
  const { width, height } = info;
  const { method, removed, green, colour } = removeBackground(data, width, height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < alphaThreshold) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const percent = count => Math.round(count / (width * height) * 1000) / 10;
  const statistics = { width, height, backgroundMethod: method, backgroundRemovedPercent: percent(removed),
    greenRemovedPercent: percent(green), ...(colour && { backgroundColour: colour }) };
  if (bottom < 0) {
    throw new ImageError('PORTRAIT_EMPTY', '背景を除去した後、人物の画素が残りませんでした。', statistics);
  }
  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  const margin = Math.max(2, Math.floor(height * .008));
  const margins = { top, bottom: height - bottom - 1, left, right: width - right - 1 };
  const shortEdges = Object.keys(margins).filter(edge => margins[edge] < margin);
  const opaqueCorners = [0, width - 1, (height - 1) * width, width * height - 1]
    .filter(index => data[index * 4 + 3] >= alphaThreshold).length;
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
