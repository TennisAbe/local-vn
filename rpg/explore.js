// 探索（エリア内を歩数で進む）の状態機械。純粋ロジックで、乱数は注入する。
// 進捗が最終歩に達するか、歩ごとの抽選（areas.js の ENCOUNTER_CHANCE・仮置き）に
// 当たるとエンカウントする。戦闘そのものは battle.js が担当し、ここは歩行だけを持つ。
import { areaDefinition, ENCOUNTER_CHANCE } from './areas.js';

export function createRun({ areaId, partyIds }) {
  const area = areaDefinition(areaId);
  if (!area) throw new Error(`未定義のエリアです: ${areaId}`);
  if (!Array.isArray(partyIds) || !partyIds.length || partyIds.length > 4) {
    throw new Error('探索パーティは1〜4人で指定してください。');
  }
  return { areaId, partyIds: [...partyIds], step: 0, totalSteps: area.steps, status: 'exploring' };
}

// 1歩進める。エンカウントしたら run.status が 'encounter' になり、
// 呼び出し側が戦闘を生成する。戻り値は { type: 'step' | 'encounter' }。
export function advanceRun(run, rng) {
  if (run.status !== 'exploring') throw new Error('この探索は進行中ではありません。');
  run.step += 1;
  if (run.step >= run.totalSteps || rng() < ENCOUNTER_CHANCE) {
    run.status = 'encounter';
    return { type: 'encounter' };
  }
  return { type: 'step' };
}

// 戦闘の決着を受けた探索側の状態遷移。勝利は 'cleared'（続けて探索するか
// 拠点へ戻るかはプレイヤーが選ぶ）、敗北・撤退は呼び出し側が run を破棄する。
export function settleRun(run, status) {
  if (status === 'victory') run.status = 'cleared';
  return run;
}
