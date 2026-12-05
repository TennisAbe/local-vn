import sharp from 'sharp';

const canvas = { width: 640, height: 1138, top: 56 };
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

export async function normalizePortrait(bytes) {
  const { data, info } = await sharp(bytes, { limitInputPixels: 4194304 })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const other = Math.max(data[i], data[i + 2]);
      if (data[i + 1] >= 110 && data[i + 1] - other > 42) data[i + 3] = 0;
      if (data[i + 3] < 16) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;
  const margin = Math.max(2, Math.floor(height * .008));
  if (cropHeight < height * .62 || cropWidth > cropHeight * .94
    || top < margin || bottom >= height - margin || left < margin || right >= width - margin) {
    throw new Error('背景を分離できる全身の立ち絵に整えられませんでした。');
  }

  const { data: png, info: size } = await sharp(data, { raw: { width, height, channels: 4 } })
    .extract({ left, top, width: cropWidth, height: cropHeight })
    .resize({ width: canvas.width - 24, height: canvas.height - canvas.top, fit: 'inside' })
    .png().toBuffer({ resolveWithObject: true });
  const offset = Math.floor((canvas.width - size.width) / 2);
  return sharp(png).extend({
    top: canvas.height - size.height, bottom: 0, left: offset, right: canvas.width - size.width - offset,
    background: transparent,
  }).png().toBuffer();
}
