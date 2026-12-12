import { paintHomura, preloadHomuraEffects } from './homura-effects.js';

export { preloadHomuraEffects };
export const homuraFrameRate = 24;

// Timing in milliseconds from the Homura rows of the workbook's motion column.
const rows = [
  ['01','slash',       4000,1000,3350,[2000],     0,'lunge','flame','homura-flare'],
  ['02','calamity',    8000,1350,7350,[4170],     0,'cast', 'flame','homura-flare'],
  ['03','fist',        4000,1000,3350,[2000],     0,'cast', 'flame','homura-flare'],
  ['04','blade',       8000,1350,7350,[4170],     0,'lunge','dark', 'homura-flare'],
  ['05','jaws',        6000,1350,5350,[1350,5000],0,'cast', 'flame','homura-flare'],
  ['06','spear',       4000,1000,3350,[2000],     0,'cast', 'gold', 'homura-flare'],
  ['07','dive',        4000, 550,3350,[1770],     0,'dive', 'gold', 'homura-flare'],
  ['08','field',       6000,1350,5350,[],      1700,'cast', 'flame','homura-flare'],
  ['09','wolf',        6000,1350,5350,[3170],     0,'cast', 'flame','homura-flare'],
  ['10','everlasting', 6000,1350,5350,[3170],     0,'cast', 'gold', 'homura-flare'],
  ['11','shield',      4000,1000,3350,[],      1350,'brace','gold', 'homura-ward'],
  ['12','chains',      4000,1000,3350,[],      1350,'cast', 'flame','homura-chain'],
  ['13','bridge',      4000,1000,3350,[],      1350,'cast', 'rainbow','homura-ward'],
  ['14','sun',         6000,1350,5350,[3170],     0,'cast', 'gold', 'homura-flare'],
  ['15','dragon',      8000,1350,7350,[4170],     0,'cast', 'dark', 'homura-dragon'],
];

export const homuraScenes = Object.fromEntries(rows.map(([id,design,duration,release,fade,hits,effect,pose,palette,sound])=>
  ['C000129-'+id,{design,duration,release,fade,hits,effect,pose,palette,sound}]));

const clamp = value => Math.max(0,Math.min(1,value));
const easing = value => (1-Math.cos(Math.PI*clamp(value)))/2;
const defaultPoint = {x:.28,y:.54,feet:.68};

function fieldPoint(arena,key) {
  const art=arena.querySelector(`[data-fighter="${key}"] .fighter-art`);
  if (!art) return defaultPoint;
  const bounds=arena.getBoundingClientRect();
  const cell=art.getBoundingClientRect();
  return {
    x:(cell.left+cell.width/2-bounds.left)/bounds.width,
    y:(cell.top+cell.height*.58-bounds.top)/bounds.height,
    feet:(cell.bottom-4-bounds.top)/bounds.height,
  };
}

function translatedPose(scene,ms,source,target,size,reduced) {
  if (reduced || ms>=scene.fade) return {x:0,y:0,tilt:0};
  if (ms<scene.release) {
    const bend=easing(ms/scene.release);
    return {x:-2*bend,y:2*bend,tilt:scene.pose==='brace'?-4*bend:-1.6*bend};
  }
  const strike=scene.hits[0] ?? scene.effect;
  const reach=easing((ms-scene.release)/Math.max(1,strike-scene.release));
  const recover=1-easing((ms-strike)/Math.max(1,Math.min(750,scene.fade-strike)));
  const forward=reach*recover;
  if (scene.pose==='dive') {
    return {x:(target.x-source.x)*.76*forward,
      y:(target.y-source.y)*.58*forward-Math.sin(reach*Math.PI)*size*.9,
      tilt:ms<strike ? 13*(reach-.25) : -2*recover};
  }
  if (scene.pose==='lunge') {
    return {x:Math.min(size*1.78,(target.x-source.x)*.55)*forward,y:(target.y-source.y)*.56*forward,tilt:8*forward};
  }
  return {x:5*forward,y:scene.pose==='brace'?4*forward:0,tilt:scene.pose==='brace'?-6*forward:4*forward};
}

function setCel(art,scene,elapsed,pose) {
  if (!art) return;
  const release=scene.release;
  const hit=scene.hits[0] ?? scene.effect;
  let cel=0;
  let motion='idle';
  if (elapsed>=release && elapsed<scene.fade) {
    motion='attack';
    cel=elapsed<hit ? Math.min(2,Math.floor((elapsed-release)/Math.max(1,hit-release)*3)) :
      Math.min(5,3+Math.floor((elapsed-hit)/138));
  } else if (elapsed>=release*.42 && elapsed<release) {
    cel=1;
  }
  art.dataset.motion=motion;
  art.style.backgroundPosition=(cel%3)*50+'% '+Math.floor(cel/3)*100+'%';
  art.style.transform=`translate(${pose.x}px,${pose.y}px) rotate(${pose.tilt}deg)`;
}

function playOverlay(arena,canvas,scene,event,impacts,statusCue,started) {
  const ctx=canvas.getContext('2d');
  if (!ctx) return ()=>{};
  const source=fieldPoint(arena,event.person.key);
  const targets=event.recipients.map(person=>fieldPoint(arena,person.key));
  const art=arena.querySelector(`[data-fighter="${event.person.key}"] .sprite`);
  const keep=art ? {animation:art.style.animation,backgroundPosition:art.style.backgroundPosition,
    transform:art.style.transform,motion:art.dataset.motion} : null;
  if (art) art.style.animation='none';
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let frame=-1;
  let request;
  let drawnWidth=0;
  let drawnHeight=0;
  canvas.hidden=false;
  function render(time) {
    const tick=Math.min(scene.duration,Math.max(0,time-started));
    const index=Math.floor(tick*homuraFrameRate/1000);
    if (index!==frame) {
      frame=index;
      const elapsed=index*1000/homuraFrameRate;
      const width=arena.clientWidth, height=arena.clientHeight;
      if (width && height) {
        const dpr=Math.min(2,devicePixelRatio || 1);
        if (drawnWidth!==width || drawnHeight!==height) {
          canvas.width=Math.round(width*dpr);
          canvas.height=Math.round(height*dpr);
          ctx.setTransform(dpr,0,0,dpr,0,0);
          drawnWidth=width;
          drawnHeight=height;
        }
        const size=Math.max(40,Math.min(width*.166,height*.42,175));
        const scale=p=>({x:p.x*width,y:p.y*height,feet:p.feet*height});
        const from=scale(source);
        const to=targets.map(scale);
        const focus={x:to.reduce((n,p)=>n+p.x,0)/to.length,y:to.reduce((n,p)=>n+p.y,0)/to.length};
        const movement=translatedPose(scene,elapsed,from,focus,size,reduced);
        const origin={...from,x:from.x+movement.x,y:from.y+movement.y};
        setCel(art,scene,elapsed,movement);
        paintHomura(ctx,scene,{width,height,source:from,targets:to,origin,size},elapsed,
          impacts.map(impact=>({ms:impact.ms,points:impact.points.map(scale)})),
          {ms:statusCue.ms,points:statusCue.points.map(status=>({...status,point:scale(status.point)}))});
      }
    }
    if (tick<scene.duration) request=requestAnimationFrame(render);
  }
  render(started);
  return () => {
    cancelAnimationFrame(request);
    canvas.hidden=true;
    ctx.clearRect(0,0,drawnWidth,drawnHeight);
    if (art) {
      art.style.animation=keep.animation;
      art.style.backgroundPosition=keep.backgroundPosition;
      art.style.transform=keep.transform;
      if (keep.motion) art.dataset.motion=keep.motion;
      else delete art.dataset.motion;
    }
  };
}

export async function playHomuraSkill(arena,event,{audio,showHits,showStatuses,notice}) {
  const scene=homuraScenes[event.move?.id];
  if (!scene || event.person.type!=='homura') return;
  const canvas=arena.querySelector('.skill-layer');
  const title=arena.querySelector('.skill-title');
  const impacts=scene.hits.map((ms,index)=>{
    const group=event.hits.filter(hit=>(hit.index ?? 0)===index);
    return {ms,group,points:group.filter(hit=>!hit.miss && !hit.heal && hit.amount>0)
      .map(hit=>fieldPoint(arena,hit.victim.key))};
  });
  const statusCue={
    ms:scene.effect || scene.hits.at(-1)+180,
    points:event.statusEffects.map(({victim,entry})=>({entry,point:fieldPoint(arena,victim.key)})),
  };
  const started=performance.now();
  const timers=[];
  const at=(ms,fn)=>timers.push(setTimeout(fn,Math.max(0,started+ms-performance.now())));
  title.textContent=event.move.name;
  title.hidden=false;
  arena.dataset.playingSkill=event.move.id;
  audio.effectsOnly(true);
  let clean;
  try {
    clean=playOverlay(arena,canvas,scene,event,impacts,statusCue,started);
    void audio.play('homura-charge');
    at(scene.release,()=>void audio.play(scene.sound));
    for (const impact of impacts) at(impact.ms,()=>{
      if (!impact.group.length) return;
      if (impact.points.length) void audio.play('homura-impact');
      else if (impact.group.some(hit=>hit.heal)) void audio.play('heal');
      showHits(impact.group);
    });
    if (event.statusEffects.length || event.messages.length) at(statusCue.ms,()=>{
      if (event.statusEffects.length) showStatuses(event.statusEffects);
      if (event.messages.length) notice(event.messages.join(' ・ '));
    });
    await new Promise(resolve=>at(scene.duration,resolve));
  } finally {
    timers.forEach(clearTimeout);
    clean?.();
    title.hidden=true;
    delete arena.dataset.playingSkill;
    audio.effectsOnly(false);
  }
}
