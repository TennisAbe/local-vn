import { parseChatAnswer, readChatUsage, requestChat } from './chat.js';

const layout = text => (text.match(/[*\\「」『』"“”\r\n]|\p{N}+/gu) ?? []).join('\0');

function isSmallCorrection(source, corrected) {
  const limit = Math.min(24, Math.max(2, Math.ceil(source.length / 8)));
  if (Math.abs(corrected.length - source.length) > limit || layout(source) !== layout(corrected)) return false;

  let row = Uint16Array.from({ length: corrected.length + 1 }, (_, index) => index);
  let next = new Uint16Array(row.length);
  for (let i = 0; i < source.length; i++) {
    next[0] = i + 1;
    for (let j = 0; j < corrected.length; j++) {
      next[j + 1] = Math.min(row[j + 1] + 1, next[j] + 1, row[j] + Number(source[i] !== corrected[j]));
    }
    [row, next] = [next, row];
  }
  return row[corrected.length] <= limit;
}

export async function proofreadInput(raw, names, chat) {
  let usage;
  try {
    const data = await requestChat({
      ...chat, thinking: false, maxRetries: 0, signal: AbortSignal.timeout(12000),
      maxTokens: Math.min(2400, Math.max(160, raw.length * 2 + 80)),
      messages: [
        { role: 'system', content: '日本語の物語に送るプレイヤーの入力を校正します。明白な誤字・脱字・変換ミスだけを最小限直してください。ここでは返答や物語を書きません。登場人物の名前は、候補から明らかに一つに直せるときだけ直します。意図・話し相手・否定・疑問・数字・台詞の口調・確定した行動は維持し、判断が難しければ原文のまま返してください。星印、引用符、改行は維持します。JSON は {"text":"校正後の全文"} の形だけです。' },
        { role: 'user', content: JSON.stringify({ text: raw, names }) },
      ],
    });
    usage = readChatUsage(data?.usage);
    const choice = data?.choices?.[0];
    if (choice?.finish_reason !== 'content_filter') {
      const corrected = parseChatAnswer(choice, chat.provider)?.text;
      if (typeof corrected === 'string' && corrected.trim() && corrected.length <= 1000
        && corrected !== raw && isSmallCorrection(raw, corrected)) return { text: corrected, usage };
    }
  } catch {
    // Proofreading is optional when the provider does not return a usable correction.
  }
  return { text: raw, usage };
}
