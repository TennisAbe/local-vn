// スキルツリー（ステップ5）。すべてゲーム独自の仮置きで、設定資料の数値・
// 技名ではない。ノード名は原作の技名を作らず、効果を表すシステム表記のみ
// （攻撃力アップ等）で統一する。モックアップ内の技名・武器名は仮置き案の
// ため採用していない。ツリー構成は全キャラ共通で、解放状態とSP残高は
// キャラごとに RPG専用ストアへ保存する（progress.js）。
//
// SPルール（仮置き）：レベルアップ1回ごとに SP +3。SPはキャラごとに貯まる。
export const SP_PER_LEVEL = 3;

export const SKILL_BRANCHES = [
  { id: 'attack', name: '攻撃系' },
  { id: 'defense', name: '防御系' },
  // 「奥義」という格付けは廃止したため（ステップ7）、表示名は「技系」とする。
  // id は保存データ・CSSとの互換のため 'ougi' のまま据え置く。
  { id: 'ougi', name: '技系' },
];

// effect.kind:
// - stat: 戦闘ステータスへ加算する（key は maxHp / atk / def / spd / maxMp）
// - skillPower: 技の威力へ加算する（各技の基礎威力は rpg/skills.js。
//   全ての技へ共通に効く。技はMP消費制のため、使用回数を増やすノードは置かない）
export const SKILL_NODES = [
  // 攻撃系
  { id: 'atk-1', branch: 'attack', name: '攻撃力アップ I', cost: 1, requires: [],
    description: '攻撃力が +2 される。', effect: { kind: 'stat', stat: 'atk', value: 2 } },
  { id: 'atk-2', branch: 'attack', name: '攻撃力アップ II', cost: 2, requires: ['atk-1'],
    description: '攻撃力が +3 される。', effect: { kind: 'stat', stat: 'atk', value: 3 } },
  { id: 'skill-power-1', branch: 'attack', name: '技威力アップ I', cost: 2, requires: ['atk-2'],
    description: '全ての技の威力が +10 される。', effect: { kind: 'skillPower', value: 10 } },
  { id: 'atk-3', branch: 'attack', name: '攻撃力アップ III', cost: 3, requires: ['skill-power-1'],
    description: '攻撃力が +4 される。', effect: { kind: 'stat', stat: 'atk', value: 4 } },
  // 防御系
  { id: 'hp-1', branch: 'defense', name: 'HPアップ I', cost: 1, requires: [],
    description: '最大HPが +15 される。', effect: { kind: 'stat', stat: 'maxHp', value: 15 } },
  { id: 'hp-2', branch: 'defense', name: 'HPアップ II', cost: 2, requires: ['hp-1'],
    description: '最大HPが +20 される。', effect: { kind: 'stat', stat: 'maxHp', value: 20 } },
  { id: 'def-1', branch: 'defense', name: '防御力アップ', cost: 2, requires: ['hp-2'],
    description: '防御力が +2 され、受けるダメージが減る。', effect: { kind: 'stat', stat: 'def', value: 2 } },
  { id: 'hp-3', branch: 'defense', name: 'HPアップ III', cost: 3, requires: ['def-1'],
    description: '最大HPが +30 される。', effect: { kind: 'stat', stat: 'maxHp', value: 30 } },
  // 技系（技とMPの強化）
  { id: 'mp-1', branch: 'ougi', name: '最大MPアップ I', cost: 2, requires: [],
    description: '最大MPが +4 され、技を多く使えるようになる。', effect: { kind: 'stat', stat: 'maxMp', value: 4 } },
  { id: 'skill-power-2', branch: 'ougi', name: '技威力アップ II', cost: 3, requires: ['mp-1'],
    description: '全ての技の威力が +15 される。', effect: { kind: 'skillPower', value: 15 } },
  { id: 'mp-2', branch: 'ougi', name: '最大MPアップ II', cost: 3, requires: ['skill-power-2'],
    description: '最大MPが +6 される。', effect: { kind: 'stat', stat: 'maxMp', value: 6 } },
  // 頂点：3分岐すべてを進めた先の総合強化（effect は複数指定可）
  { id: 'mastery', branch: 'defense', name: '総合強化', cost: 4, requires: ['atk-3', 'hp-3', 'mp-2'],
    description: '最大HP +20・攻撃力 +2・防御力 +1 の総合強化。',
    effect: [
      { kind: 'stat', stat: 'maxHp', value: 20 },
      { kind: 'stat', stat: 'atk', value: 2 },
      { kind: 'stat', stat: 'def', value: 1 },
    ] },
];

const NODE_BY_ID = new Map(SKILL_NODES.map(node => [node.id, node]));

export function skillNode(id) {
  return NODE_BY_ID.get(id);
}

// ツリーの深さ（根＝0、前提なし＝1）。画面側の配置に使う。
function depthOf(node, memo = new Map()) {
  if (!memo.has(node.id)) {
    memo.set(node.id, node.requires.length
      ? 1 + Math.max(...node.requires.map(id => depthOf(NODE_BY_ID.get(id), memo))) : 1);
  }
  return memo.get(node.id);
}

// 画面へ渡すツリー定義（内部の effect は含めない）。
export function publicSkillTree() {
  return {
    spPerLevel: SP_PER_LEVEL,
    branches: SKILL_BRANCHES.map(branch => ({ ...branch })),
    nodes: SKILL_NODES.map(node => ({
      id: node.id, branch: node.branch, name: node.name, cost: node.cost,
      requires: [...node.requires], description: node.description, depth: depthOf(node),
    })),
  };
}

// 前提ノードがすべて解放済みか。
export function prerequisitesMet(unlockedIds, node) {
  const unlocked = new Set(unlockedIds);
  return node.requires.every(id => unlocked.has(id));
}

// 解放済みノードの効果を集計する。stats / battle への反映は呼び出し側が
// この集計値を使って行う（stats.js の applySkillEffects）。
export function skillEffectsFor(unlockedIds) {
  const unlocked = new Set(unlockedIds);
  return SKILL_NODES.filter(node => unlocked.has(node.id))
    .flatMap(node => (Array.isArray(node.effect) ? node.effect : [node.effect]));
}

// 解放を試みる純粋関数。state = { sp, unlocked } は変更しない。
// 失敗理由: unknown-node / already-unlocked / locked / insufficient-sp。
export function tryUnlock(state, nodeId) {
  const node = NODE_BY_ID.get(nodeId);
  if (!node) return { ok: false, reason: 'unknown-node' };
  const unlocked = [...new Set(state.unlocked ?? [])];
  if (unlocked.includes(nodeId)) return { ok: false, reason: 'already-unlocked' };
  if (!prerequisitesMet(unlocked, node)) return { ok: false, reason: 'locked' };
  const sp = state.sp ?? 0;
  if (sp < node.cost) return { ok: false, reason: 'insufficient-sp' };
  return { ok: true, node, sp: sp - node.cost, unlocked: [...unlocked, nodeId] };
}
