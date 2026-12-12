export const homuraEffectAssets = ['homura-figures', 'homura-weapons'];
const images = new Map();
const stamps = {
  fist:[0,0], jaws:[0,1], wings:[0,2], wolf:[0,3], dragon:[0,4], shield:[0,5],
  slash:[1,0], spear:[1,1], wheel:[1,2], chains:[1,3], blade:[1,4], rainbow:[1,5],
};
const palettes = {
  flame:['255,80,29','255,170,53','255,235,167'],
  gold:['255,125,31','255,202,68','255,246,180'],
  dark:['230,25,72','217,62,205','255,192,228'],
  rainbow:['218,72,143','255,160,78','180,220,255'],
};
const rgba = (color,alpha) => `rgba(${color},${Math.min(1,Math.max(0,alpha))})`;
const clamp = value => Math.max(0,Math.min(1,value));
const smooth = value => {
  const u=clamp(value);
  return u*u*(3-2*u);
};
const pulse = (t,at,width) => 1-clamp(Math.abs(t-at)/width);
const decay = (t,at,width) => t<at ? 0 : 1-clamp((t-at)/width);
const rand = n => Math.sin(n*127.1+311.7)*43758.5453123 % 1 + 1;
const between = (a,b,p) => ({x:a.x+(b.x-a.x)*p,y:a.y+(b.y-a.y)*p});

export function preloadHomuraEffects() {
  for (const name of homuraEffectAssets) {
    if (images.has(name)) continue;
    const image=new Image();
    image.src='/rpg/assets/'+name+'.webp';
    images.set(name,image);
  }
}

function glow(ctx,x,y,r,color,alpha) {
  if (r<=0 || alpha<=0) return;
  const light=ctx.createRadialGradient(x,y,0,x,y,r);
  light.addColorStop(0,rgba(color,alpha));
  light.addColorStop(.42,rgba(color,alpha*.36));
  light.addColorStop(1,rgba(color,0));
  ctx.fillStyle=light;
  ctx.fillRect(x-r,y-r,2*r,2*r);
}

function stamp(ctx,id,x,y,width,height,alpha=1,rotation=0,half=null) {
  const [sheet,index]=stamps[id];
  const image=images.get(homuraEffectAssets[sheet]);
  if (!image?.complete || !image.naturalWidth || alpha<=0) return;
  const cell=image.naturalWidth/3;
  const sx=(index%3)*cell;
  const sy=Math.floor(index/3)*cell;
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(rotation);
  ctx.globalAlpha*=clamp(alpha);
  if (half) {
    const right=half==='right';
    ctx.drawImage(image,sx+(right?cell/2:0),sy,cell/2,cell,right?0:-width/2,-height/2,width/2,height);
  } else {
    ctx.drawImage(image,sx,sy,cell,cell,-width/2,-height/2,width,height);
  }
  ctx.restore();
}

function floorRing(ctx,x,y,r,progress,color,alpha=1) {
  if (r<=1 || alpha<=0) return;
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(1,.32);
  const tick=progress*.9;
  ctx.strokeStyle=rgba(color,alpha*.75);
  ctx.lineWidth=2;
  ctx.beginPath();
  ctx.arc(0,0,r,0,Math.PI*2);
  ctx.stroke();
  ctx.lineWidth=1;
  ctx.strokeStyle=rgba(color,alpha*.38);
  ctx.beginPath();
  ctx.arc(0,0,r*.80,0,Math.PI*2);
  ctx.stroke();
  for (let i=0;i<12;i++) {
    const theta=tick+i*Math.PI/6;
    const x=Math.cos(theta),y=Math.sin(theta);
    ctx.beginPath();
    ctx.moveTo(x*r*.82,y*r*.82);
    ctx.lineTo(x*r*.97,y*r*.97);
    ctx.stroke();
  }
  ctx.restore();
}

function flames(ctx,x,y,height,width,time,colors,alpha=1) {
  if (height<=0 || alpha<=0) return;
  glow(ctx,x,y-height*.3,width*.9,colors[0],alpha*.48);
  for (let i=0;i<3;i++) {
    const w=width*(1-i*.2);
    const h=height*(1-i*.19);
    const curl=Math.sin(time*6+i*2);
    const gradient=ctx.createLinearGradient(x,y,x,y-h);
    gradient.addColorStop(0,rgba(colors[0],alpha*.16));
    gradient.addColorStop(.28,rgba(colors[i],alpha*(.68-i*.10)));
    gradient.addColorStop(.85,rgba(colors[0],alpha*.39));
    gradient.addColorStop(1,rgba(colors[1],0));
    ctx.fillStyle=gradient;
    ctx.beginPath();
    ctx.moveTo(x-w*.48,y);
    ctx.bezierCurveTo(x+w*.18,y-h*.23,x-w*.62,y-h*.58,x+w*curl*.26,y-h);
    ctx.bezierCurveTo(x+w*.18,y-h*.61,x+w*.75,y-h*.43,x+w*.5,y);
    ctx.closePath();
    ctx.fill();
  }
}

function trail(ctx,start,end,width,color,alpha,curve=0) {
  if (alpha<=0) return;
  const middle=between(start,end,.5);
  const bright=ctx.createLinearGradient(start.x,start.y,end.x,end.y);
  bright.addColorStop(0,rgba(color,alpha*.03));
  bright.addColorStop(.48,rgba(color,alpha*.6));
  bright.addColorStop(1,rgba(color,alpha));
  ctx.save();
  ctx.lineCap='round';
  ctx.strokeStyle=bright;
  ctx.lineWidth=width;
  ctx.beginPath();
  ctx.moveTo(start.x,start.y);
  ctx.quadraticCurveTo(middle.x,middle.y+curve,end.x,end.y);
  ctx.stroke();
  ctx.restore();
}

function embers(ctx,x,y,r,t,colors,count=25,alpha=1,seed=0) {
  for (let i=0;i<count;i++) {
    const lifetime=.4+(rand(i+seed)%1)*.7;
    const age=((t+i*.077)%lifetime+lifetime)%lifetime/lifetime;
    const phase=rand(i*13+seed)*Math.PI*2;
    const x1=x+Math.cos(phase)*r*(.06+age*.82);
    const y1=y+Math.sin(phase)*r*.38-age*r*.53;
    const a=alpha*(1-age)*Math.min(age*9,1);
    ctx.strokeStyle=rgba(colors[i%3],a*.83);
    ctx.lineWidth=1+(i%3)*.5;
    ctx.beginPath();
    ctx.moveTo(x1,y1);
    ctx.lineTo(x1-Math.cos(phase)*(3+2*age),y1+3+4*age);
    ctx.stroke();
  }
}

function burst(ctx,p,size,t,colors,alpha) {
  if (t<0 || t>.52 || alpha<=0) return;
  const strength=(1-t/.52)**2*alpha;
  glow(ctx,p.x,p.y,size*(.35+t),colors[1],strength*.83);
  glow(ctx,p.x,p.y,size*.25,colors[2],strength);
  floorRing(ctx,p.x,p.y+size*.17,size*(.25+t),t,colors[2],strength);
  for (let i=0;i<10;i++) {
    const theta=i*Math.PI/5+.22;
    const r=size*(.13+t*.92);
    const inner={x:p.x+Math.cos(theta)*r*.65,y:p.y+Math.sin(theta)*r*.54};
    const outer={x:p.x+Math.cos(theta)*r*1.24,y:p.y+Math.sin(theta)*r*.91};
    trail(ctx,inner,outer,1.9,colors[2],strength);
  }
}

const designs = {
  slash(ctx,{source,target,size,t,hit,colors}) {
    const edge=pulse(t,hit,.95);
    const p=between(source,target,smooth((t-hit+.65)/.67));
    trail(ctx,{x:source.x,y:source.y+size*.26},p,size*.17,colors[0],edge*.72,-size*.36);
    stamp(ctx,'slash',p.x,p.y,size*2.08,size*1.70,edge);
    embers(ctx,p.x,p.y,size*.8,t,colors,29,edge);
  },
  calamity(ctx,{targets,target,size,t,hit,colors,width,height}) {
    const heat=.38+.37*pulse(t,hit,2.1);
    const horizon=target.y-size*.78;
    glow(ctx,width*.5,height*.52,width*.64,colors[0],heat*.53);
    for (let i=0;i<8;i++) {
      const x=(i+.5)*width/8;
      const plume=size*(.7+.4*Math.sin(t*4.5+i));
      flames(ctx,x,height,plume,size*.66,t+i,colors,heat*.42);
      embers(ctx,x,height*.86,size*.62,t,colors,12,heat,i*18);
    }
    for (const [i,p] of targets.entries()) {
      floorRing(ctx,p.x,p.feet,size*.76,t+i,colors[1],heat);
      const plume=(.62+.26*Math.sin(t*5+i))*size;
      flames(ctx,p.x-size*.32,p.feet,plume*1.5,size*.50,t+i,colors,heat);
      flames(ctx,p.x+size*.36,p.feet,plume*1.7,size*.44,t+i*.8,colors,heat*.95);
      embers(ctx,p.x,p.y,size*.97,t,colors,26,heat,i+5);
    }
    const storm=pulse(t,hit,1.65);
    for (let i=0;i<11;i++) {
      const drop=(t*1.15+i*.143)%1;
      const x=target.x+(i-5)*size*.24;
      trail(ctx,{x:x+size*.4,y:horizon-size*.6},{x:x-size*.23*drop,y:horizon+size*1.48*drop},
        2.5,colors[2],storm*(.2+.6*drop));
    }
  },
  fist(ctx,{source,target,size,t,hit,colors}) {
    const p=between(source,target,smooth((t-hit+.83)/.83));
    glow(ctx,p.x,p.y,size*.88,colors[0],.58*pulse(t,hit,1.03));
    stamp(ctx,'fist',p.x,p.y-size*.04,size*2.28,size*1.76,pulse(t,hit-.15,1.15));
    embers(ctx,p.x,p.y,size*.86,t,colors,34,pulse(t,hit,.95));
  },
  blade(ctx,{source,target,size,t,hit,colors}) {
    const charge=smooth((t-hit+2.3)/1.5)*pulse(t,hit,2.6);
    const pierce=smooth((t-hit+.41)/.42);
    const p=between(source,target,pierce);
    glow(ctx,p.x,p.y,size*.73,colors[0],charge*.68);
    trail(ctx,source,p,size*.2,colors[1],charge*.9);
    stamp(ctx,'blade',p.x,p.y,size*2.15,size*.82,charge);
    if (t>=hit && t-hit<.8) for (let i=0;i<6;i++) {
      const y=target.y+(i-2.5)*size*.13;
      trail(ctx,{x:target.x-size*.12,y:y+size*.22},{x:target.x+size*.25,y:y-size*.13},
        2,colors[2],decay(t,hit,.8));
    }
  },
  jaws(ctx,{target,size,t,impacts,colors}) {
    const [first,second]=impacts;
    const open=.21+.13*Math.sin(t*2.9);
    const a=pulse(t,first,.87), b=pulse(t,second,.88);
    glow(ctx,target.x,target.y,size*(.66+open),colors[0],.30+Math.max(a,b)*.40);
    stamp(ctx,'jaws',target.x-size*open*(1-a),target.y,size*1.92,size*1.45,.23+.77*a,-.11*(1-a),'left');
    stamp(ctx,'jaws',target.x+size*open*(1-b),target.y,size*1.92,size*1.45,.23+.77*b,.11*(1-b),'right');
    embers(ctx,target.x,target.y,size,t,colors,32,.48);
  },
  spear(ctx,{source,target,size,t,hit,colors}) {
    const launch=smooth((t-hit+.58)/.58);
    const end={x:target.x+size*.19,y:target.y-size*.03};
    const tip=between(source,end,launch);
    const tail=between(source,tip,.12);
    glow(ctx,tip.x,tip.y,size*.54,colors[1],.64*pulse(t,hit,.76));
    trail(ctx,tail,tip,size*.10,colors[1],pulse(t,hit,.83));
    stamp(ctx,'spear',tip.x-size*.34,tip.y,size*1.70,size*.60,pulse(t,hit,.89),
      Math.atan2(end.y-source.y,end.x-source.x));
    embers(ctx,tip.x,tip.y,size*.71,t,colors,20,pulse(t,hit,.84));
  },
  dive(ctx,{source,target,size,t,hit,colors,origin}) {
    const flight=smooth((t-.55)/Math.max(.01,hit-.55));
    const apex={x:between(source,target,.48).x,y:Math.max(size*.23,source.y-size*.93)};
    const altitude=flight<.5 ? between(source,apex,flight*2) : between(apex,target,flight*2-1);
    const p=t<=hit ? altitude : origin;
    stamp(ctx,'wings',p.x,p.y-size*.10,size*2.02,size*1.50,pulse(t,hit-.35,1.35),
      (flight-.5)*.42);
    trail(ctx,apex,p,size*.14,colors[1],pulse(t,hit,.73),-size*.10);
    stamp(ctx,'slash',target.x,target.y,size*1.68,size*1.48,pulse(t,hit,.58),-.70);
    embers(ctx,p.x,p.y,size*.74,t,colors,25,pulse(t,hit,1.04));
  },
  field(ctx,{targets,target,size,t,effect,colors}) {
    const rise=smooth((t-effect)/.5);
    floorRing(ctx,target.x,target.feet,size*(targets.length>1?1.64:1.00),t,colors[0],rise*.92);
    for (const [i,p] of targets.entries()) {
      floorRing(ctx,p.x,p.feet,size*.60,t+i,colors[1],rise*.70);
      flames(ctx,p.x-size*.23,p.feet,size*(.45+.08*Math.sin(t*7+i)),size*.47,t+i,colors,rise*.68);
      embers(ctx,p.x,p.feet,size*.70,t,colors,21,rise*.74,i+8);
    }
  },
  wolf(ctx,{source,target,size,t,hit,colors}) {
    const dash=smooth((t-hit+1.1)/1.16);
    const end={x:target.x+size*.45,y:target.feet-size*.47};
    const p=between(source,end,dash);
    const wake=pulse(t,hit,.13)+decay(t,hit,1.66)*.55;
    trail(ctx,{x:source.x,y:source.y+size*.52},p,size*.19,colors[0],pulse(t,hit,1.32),size*.40);
    stamp(ctx,'wolf',p.x,p.y,size*2.60,size*1.62,pulse(t,hit-.39,1.46));
    flames(ctx,p.x-size*.44,p.y+size*.30,size*.55,size*.5,t,colors,wake*.58);
    embers(ctx,p.x,p.y,size*.99,t,colors,35,pulse(t,hit,1.12));
  },
  everlasting(ctx,{source,target,size,t,hit,colors}) {
    const rise=pulse(t,hit,.95)*.50+decay(t,hit,2.18)*.55;
    const orbit=smooth((t-hit+.95)/.95);
    const p=between(source,target,orbit);
    glow(ctx,p.x,p.y,size*.66,colors[2],pulse(t,hit,1.17)*.64);
    floorRing(ctx,target.x,target.feet,size*.67,t,colors[1],rise);
    flames(ctx,target.x,target.feet,size*(.76+.15*Math.sin(t*4)),size*.78,t,colors,rise);
    for (let i=0;i<4;i++) {
      const theta=1.3*t+i*Math.PI/2;
      const x=target.x+Math.cos(theta)*size*.42;
      const y=target.y+Math.sin(theta)*size*.19;
      glow(ctx,x,y,size*.22,colors[2],rise*.65);
    }
  },
  shield(ctx,{source,size,t,effect,colors}) {
    const p=smooth((t-effect)/.36);
    const anchor={x:source.x+size*.24,y:source.y};
    glow(ctx,anchor.x,anchor.y,size*.96,colors[1],p*.43);
    stamp(ctx,'wings',source.x-size*.09,anchor.y,size*1.76,size*1.34,p*.72);
    stamp(ctx,'shield',anchor.x,anchor.y,size*1.41,size*1.47,p*(.82+.16*Math.sin(t*5)));
    floorRing(ctx,source.x,source.feet,size*.67,t,colors[1],p);
    for (let i=0;i<4;i++) {
      const y=source.y+(i-1.5)*size*.24;
      const strength=pulse(t,effect+.27+i*.35,.38)*p;
      trail(ctx,{x:anchor.x+size*.96,y:y-size*.22},{x:anchor.x+size*.33,y},2.6,colors[2],strength*.91);
      glow(ctx,anchor.x+size*.35,y,size*.28,colors[1],strength*.70);
    }
  },
  chains(ctx,{source,target,size,t,effect,colors}) {
    const p=smooth((t-effect)/.42);
    glow(ctx,target.x,target.y,size*.70,colors[0],p*.58);
    trail(ctx,source,target,size*.10,colors[1],pulse(t,effect,.72),-size*.36);
    stamp(ctx,'chains',target.x,target.y+size*.09,size*1.60,size*.60,p,.19);
    stamp(ctx,'chains',target.x,target.y-size*.20,size*1.43,size*.56,p*.76,-.24);
    embers(ctx,target.x,target.y,size*.73,t,colors,23,p);
  },
  bridge(ctx,{source,targets,size,t,effect,colors}) {
    const rise=smooth((t-effect)/.48);
    const lines=['128,137,255','251,152,52','246,79,81','242,202,132'];
    for (const [i,p] of targets.entries()) {
      for (const [j,color] of lines.entries()) {
        const start={x:source.x-size*.62,y:source.feet+size*.035*j};
        const end={x:p.x+size*.58,y:p.feet+size*.035*j};
        trail(ctx,start,end,3+2*j,color,rise*(.47-.05*j),-size*(.12+.04*i));
      }
      floorRing(ctx,p.x,p.feet,size*.51,t,colors[1],rise*.58);
      glow(ctx,p.x,p.feet,size*.38,colors[0],rise*.48);
    }
    stamp(ctx,'rainbow',source.x+size*.23,source.feet-size*.16,size*2.88,size*.81,rise*.78);
  },
  sun(ctx,{source,target,size,t,hit,colors}) {
    const dash=smooth((t-hit+1.32)/1.32);
    const p=between({x:source.x,y:source.feet-size*.42},{x:target.x+size*.32,y:target.feet-size*.48},dash);
    const heat=pulse(t,hit-.26,1.70);
    glow(ctx,p.x,p.y,size*1.08,colors[1],heat*.73);
    stamp(ctx,'wheel',p.x,p.y,size*1.82,size*1.82,heat,t*4.8);
    floorRing(ctx,p.x,p.y+size*.42,size*.67,t,colors[1],heat);
    embers(ctx,p.x,p.y,size*.88,t,colors,28,heat);
  },
  dragon(ctx,{source,target,targets,size,t,hit,colors}) {
    const dash=smooth((t-hit+1.39)/1.51);
    const lift=Math.sin(dash*Math.PI)*size*.74;
    const p=between(source,{x:target.x+size*.22,y:target.y-size*.12},dash);
    p.y-=lift;
    const shade=pulse(t,hit-.36,2.18);
    glow(ctx,p.x,p.y,size*1.51,colors[0],shade*.52);
    trail(ctx,source,p,size*.33,colors[1],shade*.57,-size*.54);
    stamp(ctx,'dragon',p.x,p.y,size*3.25,size*2.25,shade,-.13+dash*.19);
    for (const [i,a] of targets.entries()) {
      const linger=decay(t,hit,2.32);
      floorRing(ctx,a.x,a.feet,size*.67,t,colors[1],linger*.83);
      flames(ctx,a.x+size*.19,a.feet,size*.79,size*.65,t+i,colors,linger*.71);
    }
    embers(ctx,p.x,p.y,size*1.08,t,colors,40,shade*.76);
  },
};

function drawStatus(ctx,effect,entry,p,size,t,colors) {
  const age=t-effect;
  if (age<0 || age>.77) return;
  const alpha=decay(t,effect,.77);
  const burn=entry.id==='ST001';
  const color=burn ? colors[1] : '154,241,225';
  if (burn) flames(ctx,p.x,p.feet,size*.89,size*.61,t,colors,alpha*.90);
  else glow(ctx,p.x,p.y,size*.76,color,alpha*.48);
  floorRing(ctx,p.x,p.feet,size*(.45+age*.25),t,color,alpha);
  embers(ctx,p.x,p.y,size*.66,t,[color,colors[1],colors[2]],18,alpha,129);
}

export function paintHomura(ctx,scene,geometry,elapsed,impacts,applied) {
  const {width,height,source,targets,origin,size}=geometry;
  const t=elapsed/1000;
  const color=palettes[scene.palette];
  const fade=1-smooth((elapsed-scene.fade)/(scene.duration-scene.fade));
  const build=smooth(elapsed/scene.release);
  const power=scene.duration===8000?.48:scene.duration===6000?.35:.27;
  ctx.clearRect(0,0,width,height);
  ctx.fillStyle=rgba('11,4,16',power*build*fade);
  ctx.fillRect(0,0,width,height);
  ctx.save();
  ctx.globalAlpha=fade;
  if (elapsed<scene.release) {
    floorRing(ctx,source.x,source.feet,size*(.41+.27*build),t,color[1],.72*build);
    glow(ctx,source.x,source.y,size*(.40+.39*build),color[0],.42*build);
    embers(ctx,source.x,source.y,size*.76,t,color,25,.82*build,129);
  } else {
    const target={
      x:targets.reduce((sum,p)=>sum+p.x,0)/targets.length,
      y:targets.reduce((sum,p)=>sum+p.y,0)/targets.length,
      feet:targets.reduce((sum,p)=>sum+p.feet,0)/targets.length,
    };
    designs[scene.design](ctx,{...geometry,target,t,hit:scene.hits[0]/1000,colors:color,
      impacts:scene.hits.map(ms=>ms/1000),effect:scene.effect/1000});
  }
  for (const impact of impacts) for (const p of impact.points) {
    burst(ctx,p,size*(scene.duration===8000?1.30:1),t-impact.ms/1000,color,.95);
  }
  for (const status of applied.points) drawStatus(ctx,applied.ms/1000,status.entry,status.point,size,t,color);
  ctx.restore();
}
