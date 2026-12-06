export const expressions = {
  neutral: '通常',
  smile: '微笑み',
  happy: '喜び',
  angry: '怒り',
  sad: '悲しみ',
  surprised: '驚き',
  embarrassed: '照れ',
  worried: '心配',
  puzzled: '疑問',
};

const aliases = new Map(Object.entries({
  normal: 'neutral', default: 'neutral', 無表情: 'neutral', 平常: 'neutral', 基本: 'neutral',
  笑顔: 'smile', 微笑: 'smile', 笑い: 'happy', 楽しい: 'happy', 嬉しい: 'happy',
  怒る: 'angry', 怒り顔: 'angry', 泣き: 'sad', 泣く: 'sad', 涙: 'sad', 悲しい: 'sad',
  驚く: 'surprised', びっくり: 'surprised', blush: 'embarrassed', 赤面: 'embarrassed',
  照れる: 'embarrassed', 困惑: 'puzzled', 困る: 'worried',
}));
for (const [id, label] of Object.entries(expressions)) aliases.set(label, id);

export function expressionId(value) {
  if (typeof value !== 'string') return undefined;
  const key = value.normalize('NFKC').trim().toLowerCase();
  return Object.hasOwn(expressions, key) ? key : aliases.get(key);
}
