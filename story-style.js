import { PROTAGONIST } from './characters.js';

const intimateCue = /キス|口づけ|口付け|唇(?:を重ね|が触れ|を塞)|抱き(?:寄せ|しめ|つ)|耳元|愛撫|胸に触|肌が触|シャツを(?:捲|まく)|脱がせ|押し倒|セックス/u;
const continuation = /^(?:もっと|もう一度|もう少し|そのまま|続けて|ゆっくり|動こうか|焦らす|いいよ)[\s…。！？!?]*$/u;

export function hasIntimateCue(text) {
  return intimateCue.test(text.normalize('NFKC'));
}

const inputText = blocks => blocks.map(block => block.text.trim()).join(' ');

export function isIntimateScene(input, turns, scene, moved) {
  const text = inputText(input);
  if (hasIntimateCue(text)) return true;
  if (moved || !continuation.test(text)) return false;
  for (let index = turns.length - 1; index >= 0; index--) {
    const previous = turns[index];
    if (!previous.scene || previous.scene.place !== scene.place) return false;
    const previousActors = previous.scene.participants ?? [previous.scene.companion];
    if (!previousActors.some(id => scene.participants.includes(id))) return false;
    const previousText = inputText(previous.input);
    if (hasIntimateCue(previousText) || previous.blocks.some(block => hasIntimateCue(block.text))) return true;
    if (!continuation.test(previousText)) return false;
  }
  return false;
}

export const commonStoryStyle = [
  'プレイヤーが示した興味や提案を拾い、物語を望んだ方向へ一歩進めます。成立できる提案なら、会話相手が乗って具体的に一つ行動します。すぐには難しい場合でも、本人らしい条件や別案を出して進めます。毎回同じ仕事を理由に断ったり、以前の話題に引き戻したりしないでください。誘いだけで出来事が起きたとは扱いません。',
  '会話のある場面では、生成する相手役の台詞と地の文の文字量をおおむね7対3にしてください。目安は台詞が全体の約70%、地の文が約30%です。ミカドの入力・自動返答は相手役の台詞量に含めません。短い台詞を数回に分け、地の文は台詞の間で表情や距離、相手が選んだ行動を伝えます。台詞で伝わった感情を地の文で説明し直さないでください。',
  '親密な場面では、婉曲表現で行為や触れた箇所を曖昧にしないでください。誰がどこにどう触れ、その瞬間に相手の身体にどんな反応が起きたかを具体的に書いてください。「距離が縮まった」「身体が反応した」という要約だけで済ませず、触れ方と反応をつなげます。息が途切れる、握った指に力が入る、肩が震えるなど、その場で起きた変化を描写してください。',
];

export function storyStyle(roster, candidates, protagonist, intimate) {
  const familiar = protagonist === roster[PROTAGONIST]?.name
    ? [...new Set(candidates)].filter(id => !roster[id].generated).map(id => roster[id].name) : [];
  return [
    ...(familiar.length ? [
      `今回の登録済みキャラクター（${familiar.join('、')}）は、ミカドに向ける好意を普段よりはっきり表に出します。キャラ設定の「ミカドとの関係」を読み、恋心、敬愛、信頼、甘え、独占欲など、その人に書かれた感情を強めます。ぶっきらぼうな人物なら軽口のあとに手を貸す、照れ屋なら言いよどんでも自分から近づく、寡黙な人物なら短い言葉と選んだ行動で示すなど、本人らしい形で好意を伝えてください。他の人物に対する態度をミカドにもそのまま使わないでください。`,
    ] : []),
    ...(intimate ? [
      '今回が親密なやり取りの場面なら、直前に起きたことにすぐ反応し、そこで何が感じられたかを具体的に描きます。起きた行為の瞬間とその反応を飛ばして翌朝や別の話題へ移さないでください。親密な話題を質問された場合は質問に答え、書かれていない接触を決めないでください。',
      '反応は一段ずつ変化させます。たとえば一瞬言葉を失う、照れを軽口で隠す、相手の言葉で表情がほどける、気持ちを言い直す、自分から次の一手を返す。今回の接触や言葉に合う変化を、短い台詞、間合い、息づかい、表情、手や視線の動きから選んで交ぜます。同じ吐息や叫び、決まり文句を並べるだけにせず、直近のターンとも反応や言い回しを変えてください。親密になっても一人称、呼び方、口癖はその人物のものを保ちます。',
    ] : []),
  ];
}
