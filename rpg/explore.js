// 探索（エリア内を進路に沿って進む）の状態機械。純粋ロジックで、乱数は注入する。
// ステップ6でシンボルエンカウントに全面移行した：歩ごとの抽選は廃止し、
// 探索開始時に敵シンボルを進路上へ配置（位置・敵数は areas.js の仮置き設定と
// 注入RNGで決まる）し、パーティがシンボルの位置へ到達（接触）したら戦闘になる。
// 戦闘そのものは battle.js が担当し、ここは配置と歩行だけを持つ。
import { areaDefinition } from './areas.js';

// 1回の「進む」で進む距離（仮置き）。シンボルに接触する場合はその位置で止まる。
export const STRIDE = 4;

const rollInt = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));

// シンボル配置（仮置きルール）：全長を開始側・終端側の余白で割り、
// シンボル数で等分したスロット内に1体ずつ置く。到達順が入れ替わらないよう
// スロット方式にし、位置はスロット内で注入RNGにより散らす。
// 先頭シンボルは位置2以降（開始直後には置かない）、終端には置かない。
function placeSymbols(area, rng) {
  const first = 2;
  const slot = (area.length - first - 1) / area.symbolCount;
  const symbols = [];
  for (let i = 0; i < area.symbolCount; i += 1) {
    const position = Math.min(area.length - 1,
      first + Math.floor(slot * i + rng() * Math.max(1, slot - 1)));
    symbols.push({
      id: `symbol-${i + 1}`,
      position,
      count: rollInt(rng, area.minCount, area.maxCount),
      defeated: false,
    });
  }
  return symbols;
}

export function createRun({ areaId, partyIds, rng = Math.random }) {
  const area = areaDefinition(areaId);
  if (!area) throw new Error(`未定義のエリアです: ${areaId}`);
  if (!Array.isArray(partyIds) || !partyIds.length || partyIds.length > 4) {
    throw new Error('探索パーティは1〜4人で指定してください。');
  }
  return {
    areaId, partyIds: [...partyIds],
    position: 0, length: area.length,
    symbols: placeSymbols(area, rng),
    activeSymbolId: null, status: 'exploring',
  };
}

// 1回進める。進路上のシンボルに接触したら run.status が 'encounter' になり、
// 戻り値は { type: 'encounter', symbolId, count }（呼び出し側が戦闘を生成する）。
// シンボルに当たらず終端へ着いたら { type: 'complete' }、それ以外は { type: 'step' }。
export function advanceRun(run) {
  if (run.status !== 'exploring') throw new Error('この探索は進行中ではありません。');
  const target = Math.min(run.position + STRIDE, run.length);
  const symbol = run.symbols
    .filter(s => !s.defeated && s.position > run.position && s.position <= target)
    .sort((a, b) => a.position - b.position)[0];
  if (symbol) {
    run.position = symbol.position;
    run.activeSymbolId = symbol.id;
    run.status = 'encounter';
    return { type: 'encounter', symbolId: symbol.id, count: symbol.count };
  }
  run.position = target;
  if (run.position >= run.length) {
    run.status = 'completed';
    return { type: 'complete' };
  }
  return { type: 'step' };
}

// 戦闘の決着を受けた探索側の状態遷移。勝利は接触中シンボルを消滅させ、
// 同じ位置から探索を再開できる状態（'exploring'）へ戻す。
// 敗北・撤退は呼び出し側が run を破棄する。
export function settleRun(run, status) {
  if (status === 'victory') {
    const symbol = run.symbols.find(s => s.id === run.activeSymbolId);
    if (symbol) symbol.defeated = true;
    run.activeSymbolId = null;
    run.status = 'exploring';
  }
  return run;
}
