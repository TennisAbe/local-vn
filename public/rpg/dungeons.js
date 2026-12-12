import { monsterFamilies } from './bestiary.js';

export const columns = 37;
export const rows = 25;

const stairs = (at, floor, arrival) => ({ at, floor, arrival });
const line = (...points) => points;

export const stages = {
  wood: {
    name: '星影の森', level: 1, theme: 'forest', description: '古樹と苔に覆われた森。小柄な魔獣が棲む。',
    floors: [
      {
        name: '木漏れ日の小径', landmark: '森の奥へ続く石段を探す。',
        camp: [4,12], hunt: [10,12], level: 1, density: 8, packs: [1,3],
        chest: { at: [12,6], item: 'herb', coins: 12 },
        exits: [stairs([32,12],2,[4,7])],
        road: [line([2,12],[32,12]),line([8,12],[8,6],[12,6]),line([22,12],[22,19],[30,19])],
        water: [[16,1,17,23]], rooms: [[4,12],[12,6],[23,19],[32,12]],
        monsters: ['scarab','fox','bloom','grove01','grove02','beast01','beast02'],
      },
      {
        name: '根渡りの水路', landmark: '水路を渡り、古樹へ登る。',
        camp: [5,7], hunt: [11,7], level: 2, density: 9, packs: [2,4],
        chest: { at: [19,5], item: 'ether', coins: 18 },
        exits: [stairs([3,7],1,[31,12]),stairs([33,18],3,[6,18])],
        road: [line([3,7],[16,7],[16,18],[33,18]),line([16,7],[19,7],[19,5]),line([23,18],[23,12],[32,12])],
        water: [[11,1,12,23],[24,15,26,23]], rooms: [[5,7],[19,5],[23,12],[33,18]],
        monsters: ['bloom','fox','grove04','grove05','beast03','element04','tide01'],
      },
      {
        name: '古樹の祭壇', landmark: '祭壇の門番を倒し、新しい遠征先を解放する。',
        camp: [6,18], hunt: [10,18], level: 3, density: 8, packs: [2,4],
        chest: { at: [13,11], item: 'herb', coins: 20 },
        exits: [stairs([4,18],2,[32,18])],
        road: [line([4,18],[18,18],[18,5],[32,5]),line([18,11],[13,11]),line([18,16],[30,16],[30,8],[29,8])],
        water: [[9,13,25,14]], rooms: [[6,18],[13,11],[25,5],[32,5],[29,8]],
        boss: { id: 'moss', at: [25,5], name: '森の門番', icon: 'golem',
          foes: ['golem','grove04','element04'], level: 3, xp: 70, coins: 40, recruit: 'golem', boss: true },
        monsters: ['grove04','grove05','grove06','beast03','element04'],
      },
    ],
  },
  ruin: {
    name: '灰燼の回廊', level: 6, theme: 'ruin', description: '崩れた城の地下を、亡霊と石の衛兵が守る。',
    floors: [
      {
        name: '崩れた外郭', landmark: '瓦礫の奥にある地下への階段を探す。',
        camp: [5,12], hunt: [11,12], level: 4, density: 9, packs: [2,4],
        chest: { at: [27,6], item: 'ether', coins: 25 },
        exits: [stairs([32,18],2,[5,17])],
        road: [line([3,12],[20,12],[20,18],[32,18]),line([20,12],[20,6],[27,6]),line([11,12],[11,18],[16,18])],
        water: [[13,2,15,19]], rooms: [[5,12],[20,12],[27,6],[32,18]],
        monsters: ['moth','golem','specter01','specter02','specter03','sigil02'],
      },
      {
        name: '封印の渡り廊', landmark: '封印の池を回り、最深層へ下りる。',
        camp: [5,17], hunt: [10,17], level: 5, density: 10, packs: [3,4],
        chest: { at: [29,19], item: 'ether', coins: 32 },
        exits: [stairs([3,17],1,[31,18]),stairs([32,6],3,[5,12])],
        road: [line([3,17],[18,17],[18,6],[32,6]),line([18,17],[29,17],[29,19]),line([18,10],[9,10],[9,6])],
        water: [[10,11,25,14]], rooms: [[5,17],[9,6],[18,10],[29,19],[32,6]],
        monsters: ['specter04','specter05','specter07','sigil04','sigil05'],
      },
      {
        name: '星蝕の間', landmark: '最深部の星蝕の番人を倒す。',
        camp: [5,12], hunt: [10,12], level: 6, density: 9, packs: [3,4],
        chest: { at: [23,18], item: 'herb', coins: 42 },
        exits: [stairs([3,12],2,[31,6])],
        road: [line([3,12],[31,12]),line([16,12],[16,6],[27,6],[27,12]),line([23,12],[23,18])],
        water: [[18,1,20,23]], rooms: [[5,12],[16,6],[23,18],[31,12]],
        boss: { id: 'eclipse', at: [31,12], name: '星蝕の番人', icon: 'warden',
          foes: ['warden','specter08','specter09','specter10'], level: 7, xp: 145, coins: 125, boss: true },
        monsters: ['specter06','specter08','specter09','sigil07','sigil08'],
      },
    ],
  },
};

// Species are chosen by habitat, then introduced gradually over the three floors.
// A bare family name includes all ten of its members.
const expeditions = [
  ['flood','翠潮の水洞',6,'water','地下水脈に沿って、水棲の群れが集まる。',
    'tide:1,2,3,4,5,6 glaze:1,3','滴る入口|青珠の水路|水源の広間','水源の主',['tide06','tide02','tide04']],
  ['foundry','歯車の廃工房',7,'metal','持ち主を失った精密機械が、今も工房を巡回している。',
    'relic','梱包庫|検量通路|王璽の組立場','王璽の工房長',['relic10','relic07','relic08']],
  ['mist','薄霧の渡し場',9,'mist','霧の橋を渡ると、舟を待つ亡霊と夢の獣が現れる。',
    'dream:1,2,3,5,6,7 specter:5,7,8','霧待ちの桟橋|渡しの分岐|霧舟の船着場','霧舟の番人',['specter07','dream06','dream07']],
  ['kiln','熔火の断崖',10,'fire','火口へ続く道に、炎を吐く竜と炉の異形が巣くう。',
    'drake:2,4,8 hollow:1,4,8 grove:9 element:1','焼けた登り口|熔岩橋|火口の縁','熔火の竜頭',['drake08','hollow08','grove09']],
  ['frost','霜冠の氷窟',12,'ice','凍りついた裂け目の奥は、氷の竜と雪の精霊の縄張り。',
    'glaze:2,3,5,6,8,9 drake:6 element:2,6 tide:7','凍った入口|氷柱の回廊|霜冠のねぐら','霜冠の主',['glaze08','tide07','element06']],
  ['archive','月蝕の禁書院',13,'ruin','封印書庫を術師たちが見張り、禁書に亡霊が宿る。',
    'mage specter:4','写本の保管室|封印書架|禁書の円卓','禁書院の首座',['mage10','mage08','specter04']],
  ['canyon','刻碑の砂谷',15,'sand','砂岩の紋様から起き上がる守護獣が、碑の道を塞ぐ。',
    'sigil grove:3 element:8','砂丘の門|岩紋の峡路|鎮地の祭壇','刻碑の鎮地獣',['sigil10','sigil07','sigil09']],
  ['citadel','銀盾の古城',16,'ruin','城塞の門から謁見の間まで、武装した騎士が守る。',
    'knight','城塞の外門|盾列の回廊|星紋の玉座','銀盾の城主',['knight10','knight08','knight09']],
  ['wind','雲冠の浮島',18,'sky','切り立った島々を雲海が隔て、飛ぶ獣が風に乗る。',
    'beast:4,7,8 drake:5,7 glaze:4,6 element:9','雲の入り江|浮橋の分岐|風上の巣','雲冠の巣主',['drake07','beast07','glaze04']],
  ['clock','黄銅の時計塔',19,'metal','歯車を渡った先で、機甲の群れが塔の時を刻む。',
    'iron relic:3,6,9','時計塔の土台|主歯車の通廊|時律の機関室','時律の番機',['iron10','iron08','relic09']],
  ['hunt','獣王の密林',21,'forest','古い樹根が絡む狩場。魔獣は枝陰から獲物を追う。',
    'beast grove:4,5,6,7,10','樹根の狩道|緋皮の沢|獣王の縄張り','密林の獣王',['beast10','beast08','grove10']],
  ['prism','彩環の試練宮',22,'light','属性をまとう戦士たちが、宮殿に連なる試練を守る。',
    'vanguard','炉輪の門|五彩の試練路|七環の広間','七環の試練長',['vanguard10','vanguard07','vanguard08','vanguard09']],
  ['hollow','宵鐘の冥廟',24,'mist','日没を告げる鐘の下に、闇の異形が集まる。',
    'hollow specter:7,8','鐘楼の参道|煤けた納骨路|宵鐘の祭室','宵鐘の鐘鬼',['hollow06','hollow02','hollow07']],
  ['abyss','藍淵の海底殿',25,'water','潮が引くと姿を見せる海底の宮殿。深海の獣が番をする。',
    'tide glaze:1,3,5,7','干潮の外門|深波の水廊|渦眼の玉座','藍淵の海王',['tide10','tide08','tide09','glaze07']],
  ['draconic','竜脈の高原',27,'sky','火口と氷河が隣り合う高原に、異なる属性の竜が集まる。',
    'drake glaze','岩棚の竜道|蒼晶の尾根|竜脈の天座','竜脈の冠主',['drake10','glaze10','drake09','glaze09']],
  ['aurora','万象の境界庭',28,'light','水・炎・光が交わる庭。精霊が境界の均衡を護る。',
    'element grove:8','精霊の縁側|万色の中庭|薄明の境','万象の境精',['element10','element07','element09']],
  ['mirror','残夢の鏡殿',30,'dream','鏡をくぐるたびに夢が深まり、幻獣が形を持ちはじめる。',
    'dream','夢入りの間|鏡綱の渡り|極夜の鏡座','残夢の星喰い',['dream10','dream07','dream08','dream09']],
  ['eclipse','白蝕の果て',32,'eclipse','星明かりが届かない最奥。古い亡霊と深淵の異形が蠢く。',
    'hollow:3,5,6,7,8,9,10 specter:8,9,10','冥境の門|空裂の峡路|白蝕の祭壇','白蝕の深淵王',['hollow10','hollow09','specter10','hollow08']],
];

const families = new Map(monsterFamilies.map(({key,designs})=>[key,designs]));
const expeditionLevel = level => level<=7 ? level : 7+Math.round((level-7)*3.3);
const rank = id => Number(id.slice(-2));
function habitat(species) {
  return species.split(' ').flatMap(entry=>{
    const [key, indexes] = entry.split(':');
    const allowed = indexes?.split(',').map(Number);
    return families.get(key).filter(unit=>!allowed || allowed.includes(unit.rank+1)).map(unit=>unit.key);
  }).sort((a,b)=>rank(a)-rank(b));
}

function expeditionFloors(id, recommended, species, names, bossName, foes, order) {
  const inhabitants=habitat(species);
  const levels=names.split('|');
  const waypoints=levels.map((_,i)=>{
    const campY=6+(order*7+i*5)%13;
    const exitY=5+(order*5+i*9)%15;
    return { camp:[5,campY], gate:[3,campY], exit:[33,exitY], arrival:[32,exitY] };
  });
  return levels.map((name,i)=>{
    const {camp,gate,exit}=waypoints[i];
    const final=i===levels.length-1;
    const bend=13+(order+i*3)%10;
    const sideY=camp[1]>12 ? 4+order%4 : 18+order%4;
    const sideX=order%2 ? bend-5 : bend+6;
    const chest=[sideX,sideY];
    const bossAt=[31,exit[1]];
    const level=recommended+i;
    return {
      name, camp, level, hunt:[9,camp[1]], density:8+i, packs:[2,i===0?3:4],
      landmark:final ? bossName+'を倒し、'+(id==='eclipse'?'遠征を終える。':'次の遠征先を解放する。') : '探索を進め、奥へ続く階段を探す。',
      chest:{at:chest,item:i===1?'ether':'herb',coins:16+recommended*4+i*8},
      exits:[...(i===0?[]:[stairs(gate,i,waypoints[i-1].arrival)]),
        ...(final?[]:[stairs(exit,i+2,waypoints[i+1].camp)])],
      road:[line(gate,[bend,camp[1]],[bend,exit[1]],exit),
        line([bend,camp[1]],[bend,sideY],chest),
        line([bend,exit[1]],[27,exit[1]],[27,sideY],[bend,sideY])],
      water:order%2 ? [[bend-2,1,bend-1,22],[28,6,30,12]] : [[8,sideY-2,25,sideY-1],[26,4,28,18]],
      rooms:[camp,gate,exit,chest,...(final?[bossAt]:[])],
      monsters:inhabitants.slice(Math.floor(inhabitants.length*i/4),Math.ceil(inhabitants.length*(i+2)/4)),
      boss:final ? {id:'boss-'+id,at:bossAt,name:bossName,icon:foes[0],foes,level:level+1,
        xp:105+recommended*22,coins:72+recommended*12,boss:true} : undefined,
    };
  });
}

expeditions.forEach(([id,name,oldLevel,theme,description,species,names,boss,foes],i)=>{
  const level=expeditionLevel(oldLevel);
  stages[id]={name,level,theme,description,floors:expeditionFloors(id,level,species,names,boss,foes,i+2)};
});

export const stageOrder = Object.keys(stages);
export const finalBossId = id => stages[id]?.floors.at(-1).boss.id;
export const stageCleared = (state,id) => state.cleared.includes(finalBossId(id));
export function stageAvailable(state,id) {
  const index=stageOrder.indexOf(id);
  return index===0 || (index>0 && (stageCleared(state,id) || stageCleared(state,stageOrder[index-1])));
}

export function floorAt(state) {
  return stages[state.stage].floors[state.floor - 1];
}

export const floorKey = (stage, floor) => stage + ':' + floor;
