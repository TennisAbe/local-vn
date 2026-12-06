export const portraitSourcePixelLimit = 4096 * 4096;

export class ImageError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

export function readImageBytes(bytes) {
  if (!bytes.length || bytes.length > 9_000_000) {
    throw new ImageError('IMAGE_SIZE', '受信した画像データの容量が範囲外です。', { bytes: bytes.length });
  }
  const mime = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png'
    : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw new ImageError('IMAGE_FORMAT', 'PNG・JPEG・WebPの画像データを読み取れませんでした。');
  return { bytes, mime };
}

export function decodeImage(encoded) {
  if (typeof encoded !== 'string') throw new ImageError('IMAGE_MISSING', '画像生成の応答に画像が入っていません。');
  const content = encoded.replace(/^data:image\/(?:png|jpeg|webp);base64,/u, '');
  if (content.length > 12_000_000) {
    throw new ImageError('IMAGE_SIZE', '受信した画像データが大きすぎます。', { encodedLength: content.length });
  }
  return readImageBytes(Buffer.from(content, 'base64'));
}

export async function fetchImageResponse(url, options) {
  try {
    return await fetch(url, { ...options, redirect: 'error' });
  } catch {
    throw options.signal.aborted
      ? new ImageError('IMAGE_TIMEOUT', '画像の生成が制限時間内に完了しませんでした。')
      : new ImageError('IMAGE_CONNECTION', '画像生成APIに接続できませんでした。');
  }
}

export async function readImageJson(response, signal) {
  try {
    return await response.json();
  } catch {
    throw signal.aborted
      ? new ImageError('IMAGE_TIMEOUT', '画像の応答が制限時間内に完了しませんでした。')
      : new ImageError('IMAGE_RESPONSE', '画像生成APIのJSON応答を読み取れませんでした。');
  }
}
