export const columns = 37;
export const rows = 25;

const stairs = (at, floor, arrival) => ({ at, floor, arrival });
const line = (...points) => points;

export const stages = {
  wood: {
    name: '星影の森',
    floors: [
      {
        name: '木漏れ日の小径', landmark: '森の奥へ続く石段を探す。',
        camp: [4,12], hunt: [10,12], level: 1, ranks: [0,1], density: 8, packs: [1,3],
        chest: { at: [12,6], item: 'herb', coins: 12 },
        exits: [stairs([32,12],2,[4,7])],
        road: [line([2,12],[32,12]),line([8,12],[8,6],[12,6]),line([22,12],[22,19],[30,19])],
        water: [[16,1,17,23]], rooms: [[4,12],[12,6],[23,19],[32,12]],
        natives: ['scarab','fox','bloom'],
      },
      {
        name: '根渡りの水路', landmark: '水路を渡り、古樹へ登る。',
        camp: [5,7], hunt: [11,7], level: 2, ranks: [1,3], density: 9, packs: [2,4],
        chest: { at: [19,5], item: 'ether', coins: 18 },
        exits: [stairs([3,7],1,[31,12]),stairs([33,18],3,[6,18])],
        road: [line([3,7],[16,7],[16,18],[33,18]),line([16,7],[19,7],[19,5]),line([23,18],[23,12],[32,12])],
        water: [[11,1,12,23],[24,15,26,23]], rooms: [[5,7],[19,5],[23,12],[33,18]],
        natives: ['bloom','fox'],
      },
      {
        name: '古樹の祭壇', landmark: '祭壇の門番を倒し、遺跡へ向かう。',
        camp: [6,18], hunt: [10,18], level: 3, ranks: [3,4], density: 8, packs: [2,4],
        chest: { at: [13,11], item: 'herb', coins: 20 },
        exits: [stairs([4,18],2,[32,18]), { at: [32,5], stage: 'ruin', floor: 1, arrival: [5,12], needs: 'moss' }],
        road: [line([4,18],[18,18],[18,5],[32,5]),line([18,11],[13,11]),line([18,16],[30,16],[30,8],[29,8])],
        water: [[9,13,25,14]], rooms: [[6,18],[13,11],[25,5],[32,5],[29,8]],
        boss: { id: 'moss', at: [25,5], name: '森の門番', icon: 'golem',
          foes: ['golem','grove04','element04'], level: 3, xp: 70, coins: 40, recruit: 'golem', boss: true },
      },
    ],
  },
  ruin: {
    name: '灰燼の回廊',
    floors: [
      {
        name: '崩れた外郭', landmark: '瓦礫の奥にある地下への階段を探す。',
        camp: [5,12], hunt: [11,12], level: 4, ranks: [4,6], density: 9, packs: [2,4],
        chest: { at: [27,6], item: 'ether', coins: 25 },
        exits: [{ at: [3,12], stage: 'wood', floor: 3, arrival: [31,5] }, stairs([32,18],2,[5,17])],
        road: [line([3,12],[20,12],[20,18],[32,18]),line([20,12],[20,6],[27,6]),line([11,12],[11,18],[16,18])],
        water: [[13,2,15,19]], rooms: [[5,12],[20,12],[27,6],[32,18]],
        natives: ['moth','golem'],
      },
      {
        name: '封印の渡り廊', landmark: '封印の池を回り、最深層へ下りる。',
        camp: [5,17], hunt: [10,17], level: 5, ranks: [6,8], density: 10, packs: [3,4],
        chest: { at: [29,19], item: 'ether', coins: 32 },
        exits: [stairs([3,17],1,[31,18]),stairs([32,6],3,[5,12])],
        road: [line([3,17],[18,17],[18,6],[32,6]),line([18,17],[29,17],[29,19]),line([18,10],[9,10],[9,6])],
        water: [[10,11,25,14]], rooms: [[5,17],[9,6],[18,10],[29,19],[32,6]],
      },
      {
        name: '星蝕の間', landmark: '最深部の星蝕の番人を倒す。',
        camp: [5,12], hunt: [10,12], level: 6, ranks: [8,9], density: 9, packs: [3,4],
        chest: { at: [23,18], item: 'herb', coins: 42 },
        exits: [stairs([3,12],2,[31,6])],
        road: [line([3,12],[31,12]),line([16,12],[16,6],[27,6],[27,12]),line([23,12],[23,18])],
        water: [[18,1,20,23]], rooms: [[5,12],[16,6],[23,18],[31,12]],
        boss: { id: 'eclipse', at: [31,12], name: '星蝕の番人', icon: 'warden',
          foes: ['warden','dream09','knight09','specter09'], level: 7, xp: 145, coins: 125, boss: true },
      },
    ],
  },
};

export function floorAt(state) {
  return stages[state.stage].floors[state.floor - 1];
}

export const floorKey = (stage, floor) => stage + ':' + floor;
