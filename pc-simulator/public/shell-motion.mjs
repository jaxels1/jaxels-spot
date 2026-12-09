import { clamp, builtins, expressionName } from './eye-dsl.mjs';
import { normalizeAnimation, animationAt, creativeExample } from './animation-dsl.mjs';
import { paintEffects } from './animation-effects.mjs';
import { ExpressionLifecycle } from './expression-lifecycle.mjs';
import { tuneExpression, sequenceAnimation, normalizeGesture, gestureNames, morphNames } from './agent-eyes.mjs';
const QR_MATRIX = ["1111111001000100101111111", "1000001011011111001000001", "1011101001110011101011101", "1011101011010110001011101", "1011101000101000101011101", "1000001010100101001000001", "1111111010101010101111111", "0000000000001010100000000", "1111101111101110010101010", "1100100011000000000100010", "1011011011011001000111011", "1111010001110011101000001", "0000001011011111111010111", "1110110110101100100101010", "1010111110101011110101011", "1011110100101000110101001", "1010101010000100111110100", "0000000011011111100011100", "1111111011101100101011111", "1000001000101000100011000", "1011101010010101111111100", "1011101011111111011010111", "1011101011001001010100101", "1000001010101000101111001", "1111111011000100010111111"];
const $ = (id) => document.getElementById(id);
const canvas = $('dial');
// With alpha: the eyes can be drawn see-through over the music player (seeThrough); otherwise each frame starts black.
const ctx = canvas.getContext('2d');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const embedded = window.parent !== window;
const C = 240, SAFE = 210, TAU = Math.PI * 2, N = 43;
let pixelScale=0;
function fitCanvas() {
  const scale=window.devicePixelRatio||1;
  if (scale===pixelScale) return;
  pixelScale=scale;
  canvas.width=Math.round(2*C*scale);canvas.height=canvas.width;
  ctx.setTransform(canvas.width/(2*C),0,0,canvas.height/(2*C),0,0);
}
fitCanvas();window.addEventListener('resize', fitCanvas);
const PI = Math.PI;
const mix = (a, b, t) => a + (b-a) * t;
const smoothstep = (t) => { t = clamp(t, 0, 1); return t*t*(3-2*t); };
const radians = (n) => n * PI / 180;
const circlePoint = (center, r, a) => [center[0] + r*Math.cos(a), center[1] + r*Math.sin(a)];
const ICE = [83, 220, 255], COOL = [78, 163, 246], MINT = [96, 235, 191], AMBER = [255, 183, 100];
const INK = [33, 74, 88], LOW = [64, 105, 153];
const rgb = (color, alpha = 1) => `rgba(${color.map((v) => Math.round(clamp(v, 0, 255))).join(',')},${alpha})`;
const hex = (s) => [1, 3, 5].map((offset) => parseInt(s.slice(offset, offset+2), 16));

function ribbon(spine, width, color = ICE, halo = .86) {
  const center = Array.from({ length: N }, (_, i) => spine(i/(N-1)));
  const left = [], right = [];
  center.forEach(([x, y], i) => {
    const a = center[Math.max(0, i-1)], b = center[Math.min(N-1, i+1)];
    const dx = b[0]-a[0], dy = b[1]-a[1], length = Math.hypot(dx, dy) || 1;
    const w = width(i/(N-1));
    left.push([x - dy/length*w, y + dx/length*w]);
    right.push([x + dy/length*w, y - dx/length*w]);
  });
  return { shape: [...left, ...right.reverse()].flat(), center, color, halo };
}

function eye(x, y, w = 79, h = 110, color = ICE, tilt = 0, halo = .8, exponent = 4.65) {
  const sy = (t) => Math.sin((t-.5)*PI);
  return ribbon((t) => [x - Math.sin(tilt)*sy(t)*h/2, y + Math.cos(tilt)*sy(t)*h/2],
    (t) => w/2 * Math.max(0, 1 - Math.abs(sy(t))**exponent)**(1/exponent), color, halo);
}

function capWidth(width, t, taper = .055) {
  return width * Math.sqrt(clamp(Math.min(t, 1-t)/taper, 0, 1));
}

const blendPoint=(a,b,t)=>a.map((x,i)=>mix(x,b[i],t));

function lineControls(start, middle, end) {
  return [start,blendPoint(start,middle,1/3),blendPoint(start,middle,2/3),middle,
    blendPoint(middle,end,1/3),blendPoint(middle,end,2/3),end];
}

function arcControls(center,radius,start,end) {
  const mid=(start+end)/2;
  const handles=(from,to)=>{
    const a=circlePoint(center,radius,from),b=circlePoint(center,radius,to);
    const k=4/3*Math.tan((to-from)/4)*radius;
    return [a,[a[0]-Math.sin(from)*k,a[1]+Math.cos(from)*k],
      [b[0]+Math.sin(to)*k,b[1]-Math.cos(to)*k],b];
  };
  return [...handles(start,mid),...handles(mid,end).slice(1)];
}

function wireForm(controls,width,color,halo=.75) {
  const sampleAt=(t)=>{
    const section=t<.5?0:3;
    return bezier(controls[section],controls[section+1],controls[section+2],controls[section+3],t*2-section/3);
  };
  const form=ribbon(sampleAt,(t)=>capWidth(width/2,t,.027),color,halo);
  return {...form,controls:controls.flat(),wireWidth:width};
}

function band(center,radius,start,end,halfWidth,color,halo=.72) {
  return wireForm(arcControls(center,radius,start,end),clamp(halfWidth*1.45,6,10),color,halo);
}

// The quick menu's shield: two arcs around its lower rim. Each runs from its upper end down to the bottom, the same
// way an eye's outline runs (top first, then its outer side), so an eye blends into its arc without turning inside out.
const MENU_TEAL=[74,156,169];
const menuArcs=()=>[band([C,205],132,3.01,1.92,4.2,MENU_TEAL,.48),band([C,205],132,.13,1.22,4.2,MENU_TEAL,.48)];

function ringHalf(radius,side,width,color,halo) {
  return wireForm(arcControls([C,C],radius,-PI/2,-PI/2+side*PI),width,color,halo);
}

function bezier(a,b,c,d,t) {
  const s = 1-t;
  return [0,1].map((i) => s**3*a[i] + 3*s*s*t*b[i] + 3*s*t*t*c[i] + t**3*d[i]);
}

function sample(points, count) {
  const distances = [0];
  for (let i=1; i<points.length; i++) distances.push(distances.at(-1) + Math.hypot(points[i][0]-points[i-1][0], points[i][1]-points[i-1][1]));
  let segment = 1;
  return Array.from({ length:count }, (_,i) => {
    const at = distances.at(-1) * i / count;
    while (segment < distances.length-1 && distances[segment] <= at) segment++;
    const t = (at-distances[segment-1]) / (distances[segment]-distances[segment-1] || 1);
    return [0,1].map((axis) => mix(points[segment-1][axis],points[segment][axis],t));
  });
}

function closed(points, color, halo) {
  if (points.length < 3) return eye(C, C, 5, 5, color, 0, halo);
  const start = points.reduce((best, p, i) => p[1] < points[best][1] ? i : best, 0);
  const area = points.reduce((sum, p, i) => { const q=points[(i+1)%points.length]; return sum + p[0]*q[1] - p[1]*q[0]; },0);
  let loop = [...points.slice(start), ...points.slice(0,start)];
  if (area > 0) loop = [loop[0], ...loop.slice(1).reverse()];
  return { shape: sample([...loop, loop[0]],2*N).flat(), color, halo };
}

function pathPolygon(commands) {
  let result = [], begin, previous;
  for (const [op,...args] of commands) {
    if (op === 'M') { if (result.length) break; begin = args; previous = args; result.push(args); }
    if (op === 'L') { previous = args; result.push(args); }
    if (op === 'C' || op === 'Q') {
      const a = previous, end = args.slice(-2), b0 = args.slice(0,2);
      const b = op === 'C' ? b0 : a.map((v,i)=>mix(v,b0[i],2/3));
      const c = op === 'C' ? args.slice(2,4) : end.map((v,i)=>mix(v,b0[i],2/3));
      for (let i=1; i<=12; i++) result.push(bezier(a,b,c,end,i/12));
      previous = end;
    }
    if (op === 'Z') { result.push(begin); break; }
  }
  return result.map(([x,y]) => [x/2,y/2]);
}

// Polynomial smooth maximum: equals max(a,b) once they differ by k or more, and rounds the crease below that.
function smoothMax(a,b,k) {
  if (k<=1e-6) return Math.max(a,b);
  const h=Math.max(k-Math.abs(a-b),0)/k;
  return Math.max(a,b)+h*h*k/4;
}

const GRID=97;
const discs=new Map();
function discProfile(rho,step) {
  const key=`${rho.toFixed(3)}:${step.toFixed(4)}`;
  if (!discs.has(key)) {
    if (discs.size>256) discs.clear();
    const reach=Math.floor(rho/step);
    discs.set(key,Array.from({length:2*reach+1},(_,d)=>Math.sqrt(Math.max(0,rho*rho-((d-reach)*step)**2))));
  }
  return discs.get(key);
}
// Opening (erode, then dilate) of a shape stored as one [top, bottom] interval per column.
// Exact for column-convex shapes. Columns outside the grid count as empty.
function openColumns(T,B,step,rho) {
  if (rho<step) return [T,B];
  const disc=discProfile(rho,step), reach=(disc.length-1)/2, n=T.length;
  const eT=new Float64Array(n).fill(Infinity), eB=new Float64Array(n).fill(-Infinity);
  for (let c=reach;c<n-reach;c++) {
    let lo=-Infinity, hi=Infinity;
    for (let d=-reach;d<=reach;d++) {
      const k=disc[d+reach];
      lo=Math.max(lo,T[c+d]+k);hi=Math.min(hi,B[c+d]-k);
    }
    if (lo<=hi) {eT[c]=lo;eB[c]=hi;}
  }
  const oT=new Float64Array(n).fill(Infinity), oB=new Float64Array(n).fill(-Infinity);
  for (let c=0;c<n;c++) {
    if (eT[c]===Infinity) continue;
    for (let d=-reach;d<=reach;d++) {
      const j=c+d;
      if (j<0||j>=n) continue;
      const k=disc[d+reach];
      if (eT[c]-k<oT[j]) oT[j]=eT[c]-k;
      if (eB[c]+k>oB[j]) oB[j]=eB[c]+k;
    }
  }
  return [oT,oB];
}

// Clip the solid body against continuous eyelid curves before it is lit.
// Each eye keeps the same contour order, so rapid emotion changes can preserve spring velocity.
function rigContour(values) {
  const [x,y,w,h,radius,scaleX,scaleY,rotation,topDepth,topAngle,topCurve,bottomDepth,bottomAngle,bottomCurve]=values;
  const sx=Math.max(.04,scaleX), sy=Math.max(.018,scaleY);
  const hw=w/2, hh=h/2, r=clamp(radius,1,Math.min(hw,hh));
  const slit=smoothstep((.29-sy)/.17);
  const rx=mix(r,clamp(h*sy*.55/sx,1,r),slit), ry=mix(r,hh,slit);
  const topSlope=Math.tan(radians(topAngle)), bottomSlope=Math.tan(radians(bottomAngle));
  const c=Math.cos(rotation),s=Math.sin(rotation);
  const at=(px,py)=>[x+px*sx*c-py*sy*s,y+px*sx*s+py*sy*c];
  // Lids are soft curves, not knife cuts: a lowered lid domes slightly, like a real eyelid over a round eye.
  // Steep lids (angry, sad) keep a straighter line so the slant still reads.
  const topDome=.045*smoothstep(topDepth/.12)*(1-.7*smoothstep(Math.abs(topAngle)/26));
  const bottomDome=.035*smoothstep(bottomDepth/.12)*(1-.7*smoothstep(Math.abs(bottomAngle)/26))*(1-smoothstep(bottomCurve/.05));
  // A curved lid leaves narrow legs at the sides (the happy arch), so its corners take a tighter cap.
  const topCap=1-.68*smoothstep(topCurve/.12), bottomCap=1-.68*smoothstep(bottomCurve/.12);
  // Work on a fine, even grid of columns, then resample to the N spring points.
  const lidTop=new Float64Array(GRID), lidBottom=new Float64Array(GRID), step=w/(GRID-1);
  let topReach=0, bottomReach=0;
  for (let j=0;j<GRID;j++) {
    const px=-hw+j*step, nx=px/hw, arch=1-nx*nx;
    lidTop[j]=-hh+h*(topDepth+topCurve*arch-topDome*arch)+topSlope*px;
    lidBottom[j]=hh-h*(bottomDepth+bottomCurve*arch-bottomDome*arch)+bottomSlope*px;
    topReach=Math.max(topReach,lidTop[j]+hh);bottomReach=Math.max(bottomReach,hh-lidBottom[j]);
  }
  // Fillet each lid into the body. The blend fades in with lid depth, so an open eye keeps its exact edge.
  const fillet=Math.min(16,h*.14), kTop=fillet*smoothstep(topReach/8), kBottom=fillet*smoothstep(bottomReach/8);
  const upper=lidTop.map((a)=>smoothMax(-hh,a,kTop)), lower=lidBottom.map((b)=>-smoothMax(-hh,-b,kBottom));
  // Round each corner at a side wall with the body's own radius, capped by the wall height.
  // A curved lid's thin tips take a tighter cap so the arch keeps its legs.
  const wallCap=(wall)=>clamp(Math.max(0,lower[wall]-upper[wall])/((topCap+bottomCap)*ry),0,1);
  const caps=[wallCap(0),wallCap(GRID-1)];
  const T=new Float64Array(GRID), B=new Float64Array(GRID);
  for (let j=0;j<GRID;j++) {
    const px=-hw+j*step, tight=caps[j<(GRID-1)/2?0:1];
    const bend=(cap)=>{
      const cx=rx*cap*tight, cy=ry*cap*tight;
      const u=cx>1e-6?clamp((Math.abs(px)-(hw-cx))/cx,0,1):0;
      return cy*(1-Math.sqrt(1-u*u));
    };
    T[j]=upper[j]+bend(topCap);B[j]=lower[j]-bend(bottomCap);
  }
  // Morphological opening with a small disc: whatever a disc of radius rho cannot reach is trimmed,
  // so any corner sharper than rho (a lid tip, a chopped leg) becomes a true round cap.
  // Corners already rounder than rho, like the body's own, pass through unchanged.
  const [openT,openB]=openColumns(T,B,step,clamp(r*.42,2.5,8)*(1-slit));
  // A column the disc could not reach collapses to a zero-width line on its midline, which paints nothing.
  for (let j=0;j<GRID;j++) if (!(openT[j]<=openB[j])) openT[j]=openB[j]=clamp((T[j]+B[j])/2,-hh,hh);
  const top=[], bottom=[];
  for (let i=0;i<N;i++) {
    const px=Math.sin(PI*(i/(N-1)-.5))*hw, f=clamp((px+hw)/step,0,GRID-1), j=Math.min(GRID-2,Math.floor(f)), t=f-j;
    top.push(at(px,mix(openT[j],openT[j+1],t)));bottom.push(at(px,mix(openB[j],openB[j+1],t)));
  }
  const outline=[...top.reverse(),...bottom], start=(N-1)/2;
  return [...outline.slice(start),...outline.slice(0,start)].flat();
}

// Repeatable 0–1 noise, so blink spacing varies without changing between identical renders.
const hash01=(n)=>{const v=Math.sin(n*127.1+311.7)*43758.5453;return v-Math.floor(v);};
// Seconds since the latest blink began, or -1. Intervals vary ±28% and one in five blinks doubles.
function blinkAge(seconds,first,period) {
  let at=first,last=-1;
  for (let k=0;at<=seconds&&k<64;k++) {
    last=at;
    if (hash01(k+40)<.2&&seconds>=at+.285) last=at+.285;
    at+=period*(.72+.56*hash01(k));
  }
  return last<0?-1:seconds-last;
}

const lidDrop=(height)=>20*(1-height);
const THINK_WAIT=.9;

function sculptedEye(spec,index,seconds,extra={}) {
  const {x=0,y=0,sx=1,sy=1,tilt=0,mood='',blink=true,energy=0,saccade=false}=extra;
  const moving=!reduceMotion.matches;
  let dx=0,dy=0,stretch=0,light=1,turn=0,squash=1,lid=0;
  if (moving) {
    if (mood==='excited') {
      const jump=Math.max(0,Math.sin(PI*clamp((seconds%1.55)/.49,0,1)))**2;
      dy=-9*jump;stretch=.06*jump;
    } else if (mood==='shocked'||mood==='angry') {
      dx=Math.sin(seconds*(mood==='shocked'?31:40))*Math.exp(-seconds*7)*(mood==='shocked'?4:2.2);
    } else if (mood==='sleeping'||mood==='love') {
      const breath=.5+.5*Math.cos(seconds*TAU/(mood==='sleeping'?4:2.8));
      light=mood==='sleeping'?.8+.20*breath:.92+.08*breath;
      if (mood==='love') stretch=.029*(breath-.5);
    } else if (['skeptical','confused','annoyed'].includes(mood)) {
      // One purposeful look with a hold and recovery.
      const glance=smoothstep((seconds-.48)/.17)*(1-smoothstep((seconds-1.28)/.29));
      dx=(mood==='confused'?15:mood==='skeptical'?-11:-8)*glance;
    } else if (mood==='happy') {
      // One small hop on arrival, then stillness.
      const hop=Math.max(0,Math.sin(PI*clamp((seconds-.12)/.36,0,1)))**2;
      dy=-5*hop;stretch=.035*hop;
    } else if (mood==='sad') {
      // Sink a little after arriving and breathe very slowly.
      dy=3.5*smoothstep((seconds-.3)/1.4);light=.94+.06*(.5+.5*Math.cos(seconds*TAU/5.2));
    } else if (mood==='curious') {
      turn=.035*Math.sin(seconds*TAU/3.4)*smoothstep((seconds-.4)/.8);
    } else if (mood==='sleepy') {
      // The lids drift down until the next blink resets them.
      lid=.09*smoothstep(((seconds-.6)%4.2)/3.2);
    } else if (mood==='thinking') {
      dx=5*Math.sin(seconds*TAU/4.6)*smoothstep((seconds-.5)/1);
    }
    if (saccade&&seconds>1.6) {
      // A held expression stays alive with small saccades: a quick hop to a nearby point every ~2 s.
      const k=Math.floor((seconds-1.6)/1.9), into=(seconds-1.6)%1.9, hop=smoothstep(into/.07);
      const toX=(hash01(k+7)-.5)*7, toY=(hash01(k+71)-.5)*3.5;
      const fromX=k?(hash01(k+6)-.5)*7:0, fromY=k?(hash01(k+70)-.5)*3.5:0;
      dx+=mix(fromX,toX,hop);dy+=mix(fromY,toY,hop);
    }
    // Agent-chosen motion on the sculpted rig. Gentler than the decorative shapes, and phase 0 is always the open pose.
    const phase=seconds*spec.speed, amount=spec.intensity, wave=Math.sin(phase*5)*amount;
    if (spec.animation==='pulse') squash=1+wave*.05;
    if (spec.animation==='bounce') dy-=Math.abs(wave)*12;
    if (spec.animation==='jitter') dx+=Math.sin(phase*45)*amount*3;
    if (spec.animation==='sway') turn+=wave*.12;
    if (spec.animation==='spin') turn+=phase*2;
    if (spec.animation==='scan') dx+=wave*22;
  }
  const winkClose=moving&&spec.animation==='wink'?.88*Math.max(0,Math.sin(seconds*spec.speed*2-PI/2))**24:0;
  const rate=spec.blinkRate, first=mood==='sleepy'||mood==='annoyed'?1.95:2.22;
  const since=moving&&blink&&rate>0?blinkAge(seconds,first,2.7/Math.max(.2,rate)):-1;
  const shutter=since>=0?blinkCurve(since*1000*(rate<.9?.72:1)):{width:1,height:1};
  if (mood==='sleepy'&&since>=0&&since<.4) lid*=since/.4;
  const rig=[(index?298:182)+spec.offsetX+spec.gazeX+x+dx,238+spec.offsetY+spec.gazeY+y+dy+lidDrop(shutter.height)*spec.height/110,spec.width,spec.height,spec.cornerRadius,
    spec.scaleX*sx*shutter.width*squash,spec.scaleY*sy*shutter.height*squash*(1-winkClose)*(1+stretch+.105*energy),radians(spec.rotationDeg)+tilt+turn,
    Math.min(1,spec.topLidDepth+lid),spec.topLidAngleDeg,spec.topLidCurve,spec.bottomLidDepth,spec.bottomLidAngleDeg,spec.bottomLidCurve];
  // A blink must reach the closed shutter, so the material uses the stiff blink spring while it plays.
  return {shape:rigContour(rig),rig,color:eyeHex(spec.color).map((n)=>n*light),glowColor:eyeHex(spec.glowColor),
    halo:spec.glowRadius/16*(.9+.1*light+.10*energy),blinking:shutter.height<.999||winkClose>.02};
}

function faceRig(name,seconds,extra={}) {
  const {leftEye,rightEye}=builtins[name];
  return [leftEye,rightEye].map((settings,index)=>sculptedEye(settings,index,seconds,{mood:name,...extra}));
}

function customEye(spec, side, seconds) {
  const phase = seconds * spec.speed;
  let width = spec.width, height = spec.height, x = (side ? 298 : 182) + spec.offsetX + spec.gazeX, y = 238 + spec.offsetY + spec.gazeY;
  let turn = radians(spec.rotationDeg);
  const wiggle = Math.sin(phase*5)*spec.intensity;
  if (spec.animation === 'pulse') { width *= 1+wiggle*.12; height *= 1+wiggle*.12; }
  if (spec.animation === 'bounce') y -= Math.abs(wiggle)*20;
  if (spec.animation === 'jitter') x += Math.sin(phase*45)*spec.intensity*8;
  if (spec.animation === 'sway') turn += wiggle*.4;
  if (spec.animation === 'spin') turn += phase*2;
  if (spec.animation === 'scan') x += wiggle*38;
  if (spec.animation === 'wink') height *= 1 - .88*Math.max(0, Math.cos(phase*2))**24;
  const color = eyeHex(spec.color), halo = spec.glowRadius/16;
  const transform = ([sx, sy]) => {
    const upper = -.5 + spec.topLidCut*.85 + Math.tan(radians(spec.topLidAngleDeg))*sx;
    const lower = .5 - spec.bottomLidCut*.85 + Math.tan(radians(spec.bottomLidAngleDeg))*sx;
    const dx = sx*width, dy = clamp(sy, Math.min(upper,lower-.025),lower)*height;
    return [x+dx*Math.cos(turn)-dy*Math.sin(turn),y+dx*Math.sin(turn)+dy*Math.cos(turn)];
  };
  const hull = (exponent) => Array.from({ length: 90 }, (_,i) => {
    const a = i*TAU/90 - PI/2, dx=Math.cos(a), dy=Math.sin(a);
    return [Math.sign(dx)*Math.abs(dx)**exponent/2, Math.sign(dy)*Math.abs(dy)**exponent/2];
  });
  let shape;
  if (spec.shape === 'arc') shape = ribbon((t)=>transform([mix(-.49,.49,t), .27-.63*Math.sin(PI*t)]), (t)=>capWidth(height*.12,t,.17), color, halo);
  else if (spec.shape === 'spiral') shape = ribbon((t)=>transform([.46*t*Math.cos(t*TAU*1.8),.46*t*Math.sin(t*TAU*1.8)]),
    (t)=>capWidth(Math.min(width,height)*.042,t,.07),color,halo);
  else {
    let vertices;
    if (spec.shape === 'star') vertices = Array.from({length:10},(_,i)=>circlePoint([0,0],i%2===0?.51:.235,i*PI/5-PI/2));
    if (spec.shape === 'heart') vertices = Array.from({length:86},(_,i)=>{
      const a=i*TAU/86; return [.029*16*Math.sin(a)**3,-.029*(13*Math.cos(a)-5*Math.cos(2*a)-2*Math.cos(3*a)-Math.cos(4*a))];
    });
    if (spec.shape === 'crescent') {
      vertices = pathPolygon([['M',.84,-.88],['C',-1.23,-1.29,-1.31,1.19,.75,.87],['C',-.45,.49,-.45,-.44,.84,-.88],['Z']]);
    }
    if (spec.shape === 'cross_x') vertices = [[-.5,-.41],[-.41,-.5],[0,-.1],[.41,-.5],[.5,-.41],[.1,0],[.5,.41],[.41,.5],[0,.1],[-.41,.5],[-.5,.41],[-.1,0]];
    if (spec.shape === 'bezier_path') vertices = pathPolygon(spec.path);
    if (spec.shape === 'rounded_rect') vertices = hull(clamp(spec.cornerRadius/Math.max(width,height)*1.8,.12,.88));
    if (spec.shape === 'superellipse') vertices = hull(.43);
    if (spec.shape === 'circle') vertices = hull(1);
    if (spec.shape === 'line') vertices = hull(.44).map(([vx,vy])=>[vx,vy*.58]);
    if (spec.shape === 'dot') vertices = hull(1).map(([vx,vy])=>[vx*.48,vy*.48]);
    shape = closed((vertices || hull(.43)).map(transform),color,halo);
  }
  shape.cutout = spec.fillMode === 'outline' ? .80 : Math.max(spec.pupilScale*.73,spec.innerCutout);
  shape.scan = spec.fillMode === 'scanline_oled' ? 1 : 0;
  return shape;
}

class SpringVector {
  constructor(values) {
    this.value = Float64Array.from(values); this.velocity = new Float64Array(values.length);
  }
  step(target, dt, stiffness, damping) {
    const slices = Math.max(1, Math.ceil(dt*240)), step = dt/slices;
    for (let i=0; i<this.value.length; i++) {
      const k=typeof stiffness==='number'?stiffness:stiffness[i], c=typeof damping==='number'?damping:damping[i];
      let x=this.value[i], v=this.velocity[i];
      for (let n=0; n<slices; n++) { v += ((target[i]-x)*k - c*v)*step; x+=v*step; }
      this.value[i]=x; this.velocity[i]=v;
    }
  }
  snap(values) { this.value.set(values); this.velocity.fill(0); }
  settled(target, eps = .28) {
    return this.value.every((x,i)=>Math.abs(target[i]-x) < eps && Math.abs(this.velocity[i]) < 8);
  }
}

function colorStats(shape) { return [...shape.color,shape.halo,shape.cutout||0,shape.scan||0,...(shape.glowColor||shape.color)]; }

function shapeControls(form) {
  if (form.controls) return form.controls;
  if (form.center) return lineControls(form.center[0],form.center[(N-1)/2],form.center[N-1]).flat();
  const x=[],y=[];
  for(let i=0;i<form.shape.length;i+=2){x.push(form.shape[i]);y.push(form.shape[i+1]);}
  const center=(Math.min(...x)+Math.max(...x))/2, top=Math.min(...y),bottom=Math.max(...y);
  return lineControls([center,top],[center,(top+bottom)/2],[center,bottom]).flat();
}

// The eyes' colour theme (public/look.mjs, sent as 'theme'): the blues of jaxels' own eyes take the theme's hue, moved as
// far as each blue sits from jaxels' cyan; feelings' colours (red, pink, amber) keep theirs.
let eyeTheme=null;
function eyeHex(value) {
  const rgb=hex(value);
  if (!eyeTheme) return rgb;
  const [h,s,l]=hsl(rgb);
  if (h<168||h>228||s<.18) return rgb;
  return fromHsl([(eyeTheme.hue+(h-195)+720)%360,Math.min(1,s*eyeTheme.sat),Math.min(.93,Math.max(.07,l+eyeTheme.light))]);
}
// Blending two hues in RGB passes through grey (cyan to coral reads as slate).
// While a colour change is under way, keep at least the saturation of the colour it is heading to.
function hsl([r,g,b]) {
  r/=255;g/=255;b/=255;
  const hi=Math.max(r,g,b), lo=Math.min(r,g,b), l=(hi+lo)/2, d=hi-lo;
  if (d<1e-6) return [0,0,l];
  const sat=d/(1-Math.abs(2*l-1));
  const hue=hi===r?((g-b)/d+6)%6:hi===g?(b-r)/d+2:(r-g)/d+4;
  return [hue*60,sat,l];
}
function fromHsl([hue,sat,l]) {
  const c=(1-Math.abs(2*l-1))*sat, x=c*(1-Math.abs((hue/60)%2-1)), m=l-c/2;
  const [r,g,b]=hue<60?[c,x,0]:hue<120?[x,c,0]:hue<180?[0,c,x]:hue<240?[0,x,c]:hue<300?[x,0,c]:[c,0,x];
  return [(r+m)*255,(g+m)*255,(b+m)*255];
}
function vivid(color,target) {
  if (!target) return color;
  const now=hsl(color.map((n)=>clamp(n,0,255))), goal=hsl(target);
  if (now[1]>=goal[1]-.02) return color;
  // Between distant hues (orange sun to cyan eyes) a mix passes through a hue that belongs to neither, such as green.
  // Light fading between them reads as a soft pale midpoint, so saturation comes back only as the hue nears its goal.
  const apart=Math.abs(((now[0]-goal[0])%360+540)%360-180), restore=clamp(1-(apart-35)/50,0,1);
  if (restore<=0) return color;
  return fromHsl([now[0],mix(now[1],goal[1],restore),now[2]]);
}

class Material {
  constructor(template) {
    this.geometry=new SpringVector(template.shape);
    this.rig=template.rig?new SpringVector(template.rig):null;
    this.style=new SpringVector(colorStats(template));
    this.path=new SpringVector(shapeControls(template));
    this.neck=new SpringVector([template.wireWidth?1:0]);
    this.inkWidth=0;
  }
  step(template, dt, config) {
    if (reduceMotion.matches) { this.snap(template); return; }
    const [stiffness,damping,rigStiffness=stiffness,rigDamping=damping]=config;
    if (template.rig && this.rig) {
      this.rig.step(template.rig,dt,rigStiffness,rigDamping);
      // Squash and stretch: travel stretches the body along its path and thins it across, keeping its area.
      // It is drawn only. The spring state stays exact, so poses, tests and the boot handoff are unchanged.
      const v=this.rig.velocity, shown=Array.from(this.rig.value);
      const along=clamp(Math.abs(v[0])*.0003,0,.1), rise=clamp(Math.abs(v[1])*.0003,0,.1);
      shown[5]*=1+along-rise*.55;shown[6]*=1+rise-along*.55;
      const contour=rigContour(shown);
      if (dt>0) this.geometry.velocity.set(contour.map((point,i)=>(point-this.geometry.value[i])/dt));
      this.geometry.value.set(contour);
    } else {
      this.rig=null;
      this.geometry.step(template.shape,dt,stiffness,damping);
      if (template.rig && this.geometry.settled(template.shape,.27)) this.rig=new SpringVector(template.rig);
    }
    this.path.step(shapeControls(template),dt,stiffness,damping);
    this.style.step(colorStats(template),dt,285,30);
    this.tone=template.color;
    this.neck.step([template.wireWidth?1:0],dt,template.wireWidth?1080:590,template.wireWidth?61:43);
    if (template.wireWidth) this.inkWidth=template.wireWidth;
  }
  snap(template) { this.rig=template.rig?new SpringVector(template.rig):null;this.geometry.snap(template.shape);this.path.snap(shapeControls(template));this.style.snap(colorStats(template));this.neck.snap([template.wireWidth?1:0]);this.inkWidth=template.wireWidth||0; }
  settled(template) { return this.geometry.settled(template.shape) && this.path.settled(shapeControls(template)) && this.style.settled(colorStats(template),.22); }
  spine() {
    const values=this.geometry.value;
    return Array.from({length:N},(_,i)=>{
      const left=2*i,right=2*(2*N-1-i);
      return [(values[left]+values[right])/2,(values[left+1]+values[right+1])/2];
    });
  }
  pulledContour() {
    const v=this.geometry.value;
    const pull=clamp(this.neck.value[0],0,1);
    if (!this.inkWidth || pull<.003) return v;
    const outline=v.slice();
    // The ends neck down as the centerline reaches out. Thicker material follows behind them.
    for(let i=0;i<N;i++) {
      const a=2*i,b=2*(2*N-1-i),x=v[a],y=v[a+1],dx=v[b]-x,dy=v[b+1]-y;
      const span=Math.hypot(dx,dy);
      if(span<=this.inkWidth) continue;
      const towardTip=Math.abs(2*i/(N-1)-1);
      const pinch=pull*(.60+.37*towardTip**.75)*(1-this.inkWidth/span)/2;
      outline[a]=x+dx*pinch;outline[a+1]=y+dy*pinch;
      outline[b]=v[b]-dx*pinch;outline[b+1]=v[b+1]-dy*pinch;
    }
    return outline;
  }
  narrowEnough(v) {
    let width=0;
    for(let i=3;i<N-3;i+=4){
      const a=i*2,b=(2*N-1-i)*2;
      width=Math.max(width,Math.hypot(v[a]-v[b],v[a+1]-v[b+1]));
    }
    return width<=this.inkWidth+3.2;
  }
  paint() {
    const v=this.pulledContour(), color=vivid(Array.from(this.style.value.slice(0,3)),this.tone), halo=clamp(this.style.value[3],0,2);
    if(this.inkWidth && !this.rig && this.narrowEnough(v)) {
      const p=this.path.value;
      ctx.save();ctx.beginPath();ctx.moveTo(p[0],p[1]);
      ctx.bezierCurveTo(...p.slice(2,8));ctx.bezierCurveTo(...p.slice(8,14));
      ctx.lineCap='round';ctx.lineJoin='round';ctx.lineWidth=this.inkWidth;
      ctx.strokeStyle=rgb(color);glowStroke(5.5*halo,color,.66);ctx.restore();return;
    }
    let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
    const path=new Path2D();
    path.moveTo((v[0]+v.at(-2))/2,(v[1]+v.at(-1))/2);
    for (let i=0;i<v.length;i+=2) {
      const x=v[i], y=v[i+1], next=(i+2)%v.length;
      minX=Math.min(x,minX); maxX=Math.max(x,maxX); minY=Math.min(y,minY); maxY=Math.max(y,maxY);
      path.quadraticCurveTo(x,y,(x+v[next])/2,(y+v[next+1])/2);
    }
    path.closePath();
    const tint = color.map((n,i)=>mix(n,[206,247,255][i],.33));
    const grad=ctx.createLinearGradient(0,minY,0,Math.max(minY+1,maxY));
    grad.addColorStop(0,rgb(tint)); grad.addColorStop(1,rgb(color));
    // The glow tucks in as the quick menu is pulled down (gone by 18%): the eyes are becoming the shield's thin arcs,
    // and a blurred fill under a moving shield cost the Spot a sixth of its frames during the swipe.
    const tucked=1-smoothstep(clamp(ui.value[0],0,1)/.18);
    ctx.save(); ctx.shadowColor=rgb(Array.from(this.style.value.slice(6,9)),.68); ctx.shadowBlur=13*halo*pixelScale*tucked;
    ctx.fillStyle=grad; ctx.fill(path);
    // A soft light from above gives the flat glass a rounded, pillowy volume.
    const spanX=maxX-minX, spanY=maxY-minY;
    if (spanY>12) {
      // Filling the same path again (rather than clipping) keeps the light inside without a clip mask.
      ctx.save();ctx.shadowBlur=0;
      const cx=(minX+maxX)/2, cy=minY+spanY*.16, reach=Math.max(spanX,spanY)*.62;
      const light=ctx.createRadialGradient(cx,cy,0,cx,cy,reach);
      light.addColorStop(0,'rgba(255,255,255,.20)');light.addColorStop(.55,'rgba(255,255,255,.05)');light.addColorStop(1,'rgba(255,255,255,0)');
      ctx.fillStyle=light;ctx.fill(path);ctx.restore();
    }
    const hole=clamp(this.style.value[4],0,.88), scan=this.style.value[5];
    if (hole>.035 || scan>.02) {
      ctx.shadowBlur=0; ctx.clip(path);
      if (hole>.035) {
        ctx.beginPath(); ctx.ellipse((minX+maxX)/2,(minY+maxY)/2,(maxX-minX)*hole/2,(maxY-minY)*hole/2,0,0,TAU);
        ctx.fillStyle='#000'; ctx.fill();
      }
      if (scan>.02) {
        ctx.fillStyle=rgb([0,0,0],clamp(scan*.17,0,.2));
        for (let y=minY;y<maxY;y+=6) ctx.fillRect(minX,y,maxX-minX,1.3);
      }
    }
    ctx.restore();
  }
}

const idleCanonical = faceRig('neutral',0,{blink:false});
const materials = idleCanonical.map((shape)=>new Material(shape));
const ui = new SpringVector([0,0,0,0]); // menu, readout, accent, dial level
const gaze = new SpringVector([0,0]);
const voiceEnergy = new SpringVector([0]);
const globeGrid = new SpringVector([0]);
let globeTime=0;
const state = { mode:'idle', since:performance.now(), timer:null, expires:0, volume:.62, brightness:.76, muted:false, level:.62, volumeMode:'volume' };
const RINGS = {
  timer:{radius:182,width:8,color:INK,halo:.68},
  browsing:{radius:77,width:6,color:[116,231,255],halo:.94},
  sun:{radius:90,width:8,color:[255,186,83],halo:.90},
  lamp:{radius:106,width:9,color:[255,197,135],halo:.98},
};
const fixationSteps = [
  { x:0,y:0,hold:1470 },{ x:-19,y:-12,hold:780 },{ x:-13,y:11,hold:675 },
  { x:0,y:0,hold:1230 },{ x:24,y:-9,hold:955 },{ x:14,y:10,hold:640 },{ x:0,y:0,hold:1550 },
];
const labels = { idle:'Idle', speaking:'Speaking', thinking:'Thinking', browsing:'Browsing the web', timer:'Timer running', alarm:'Timer complete', dial:'Volume', pet:'Touch reaction', listening:'Listening',
  menu:'Quick Menu', night:'Night standby', rain:'Rain', 'rain-return':'Clearing', sun:'Clear skies', lamp:'Desk light', wifi:'Wi-Fi', mute:'Microphone', qr:'Settings QR',
  boot:'Booting', loading:'Waiting for Android', 'boot-return':'Matching live eyes', expression:'Custom expression' };
const controls=[...document.querySelectorAll('[data-action]')];
const emotionNames=Object.keys(builtins);
const emotionLabel=(name)=>name==='thinking'?'Thinking Look':name?name[0].toUpperCase()+name.slice(1):'';
const emotionButtons=emotionNames.map((name)=>{
  const button=document.createElement('button');
  button.type='button';button.textContent=emotionLabel(name);button.dataset.emotion=name;
  button.setAttribute('aria-pressed','false');$('emotion-grid').append(button);
  return button;
});
let galleryName=embedded?'':'neutral', galleryIndex=-1, nextEmotion=0;
const cycleButton=$('cycle-emotions');
function stopGallery(clear=false) {
  galleryIndex=-1; cycleButton.setAttribute('aria-pressed','false');cycleButton.textContent='Cycle All 16 Emotions';
  if (clear) galleryName='';
}
function showEmotion(name, now=performance.now()) {
  galleryName=name;previewLease.clear();state.expressionName=name;
  if (name==='neutral'&&state.mode==='rain') enter('rain-return',875,now);
  else if (['neutral','listening','speaking'].includes(name)) enter(name==='neutral'?'idle':name,0,now);
  else {state.expression=normalizeAnimation(builtins[name]);enter('expression',0,now);}
}
emotionButtons.forEach((button)=>button.onclick=()=>{stopGallery();showEmotion(button.dataset.emotion);});
cycleButton.onclick=()=>{
  if (galleryIndex>=0) {stopGallery();return;}
  galleryIndex=0;nextEmotion=performance.now()+1560;
  cycleButton.setAttribute('aria-pressed','true');cycleButton.textContent='Stop Cycle';
  showEmotion(emotionNames[0]);
};
const menuButtons=[...document.querySelectorAll('[data-quick]')];
// The sleeping clock: 12-hour with AM/PM, as in 5:32 PM.
const timeClock = new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',hour12:true});
let touch=null, actualLabel='', lastFrame=0, dialEnd=0, display=null, pendingBootFrame=null, timerFraction=null;
let ringLocked='', rainFX=null;
let idlePlan={index:0,nextFixation:state.since+fixationSteps[0].hold,nextBlink:state.since+2220,blinkAt:-Infinity,count:0};

// Conversation presence in the simulator.
// attention: where the eyes attend around a reply. 'typing' watches you type, 'question' waits for your answer with a
// held tilt, 'yield' keeps eye contact as a turn ends. afterglow: the feeling a reply leaves behind, fading out of idle.
let attention=null, afterglow=null;
// The Spot's browser panel: a live QR code for its own settings page, with the address and pairing code under it.
let qrLive=null;
// A short line under the eyes (such as "Voice out of quota") that fades out on its own and never moves the eyes.
let shellNotice=null;
const listenTrack={talk:0,quiet:0,lastNod:0,nods:0};
// [strength, seconds to fade] for feelings that linger after a reply. Thinking and sleep moods do not.
const AFTERGLOW={happy:[.5,15],excited:[.42,11],love:[.5,16],sad:[.55,22],curious:[.4,10],skeptical:[.36,10],confused:[.36,8],
  annoyed:[.36,12],angry:[.36,13],shocked:[.26,6]};
function idleFixation(from,now) {
  // Procedural gaze: mostly eye contact, glances of varied direction and length, sometimes a second look nearby.
  if (attention&&now<attention.until) return {x:0,y:0,hold:attention.until-now+300+Math.random()*900};
  const away=Math.hypot(from.x,from.y)>3, mood=afterglow?.name;
  if (away&&Math.random()<.3) return {x:clamp(from.x+(Math.random()-.5)*16,-26,26),y:clamp(from.y+(Math.random()-.5)*9,-13,12),hold:380+Math.random()*420};
  if (away||Math.random()<.3) return {x:0,y:0,hold:1300+Math.random()*1900};
  const angle=Math.random()*TAU, reach=12+Math.random()*14;
  // A low mood looks down more often; a bright one glances away more briefly.
  const down=mood==='sad'?6:0, brief=['happy','excited','love'].includes(mood)?.8:1;
  return {x:Math.cos(angle)*reach,y:clamp(Math.sin(angle)*reach*.55+down,-13,13),hold:(520+Math.random()*700)*brief};
}
function idleTarget(now) {
  if (!embedded) return fixationSteps[idlePlan.index];
  if (attention&&now<attention.until) {
    if (attention.kind==='typing') {
      // Toward the text box, reading along the line in small hops; straight down when the page gives no direction.
      if (!attention.dir) return {x:-9+Math.floor((attention.chars%24)/6)*6,y:10};
      const hop=-5+Math.min(3,Math.floor(attention.progress*4))/3*10;
      return {x:clamp(attention.dir[0]*18+hop,-26,26),y:clamp(attention.dir[1]*14+3,-13,13)};
    }
    if (attention.kind==='pointer') return {x:attention.x,y:attention.y};
    return {x:0,y:0};
  }
  return idlePlan.current||{x:0,y:0};
}
// How far the waiting tilt after a question is held, 0..1.
function questionHold(now) {
  if (attention?.kind!=='question') return 0;
  return smoothstep((now-attention.start)/420)*(1-smoothstep((now-attention.until+700)/700));
}
function holdQuestion(forms,now) {
  const a=questionHold(now);
  if (a<.002) return forms;
  const side=attention.side;
  return forms.map((form,i)=>{
    if (!form.rig) return form;
    // A listener's tilt: the pair rotates, one eye rides higher, and the lids lift a little in expectation.
    const rig=form.rig.slice();
    rig[7]+=.075*side*a;rig[1]+=(i?-5:5)*side*a-2*a;rig[5]*=1+.02*a;rig[6]*=1+.035*a;rig[8]*=1-.3*a;
    return {...form,rig,shape:rigContour(rig)};
  });
}
function blendForm(a,b,amount) {
  const rig=a.rig.map((value,j)=>mix(value,b.rig[j],amount));
  return {...a,rig,shape:rigContour(rig),color:a.color.map((c,j)=>mix(c,b.color[j],amount)),
    glowColor:a.glowColor.map((c,j)=>mix(c,b.glowColor[j],amount)),halo:mix(a.halo,b.halo,amount)};
}
// The simulator's idle face breathes slowly and keeps a fading trace of the last feeling.
function presence(forms,now,age,extra) {
  if (afterglow) {
    const amount=afterglow.strength*(1-smoothstep((now-afterglow.start)/1000/afterglow.fade));
    if (amount<.01) afterglow=null;
    else forms=forms.map((form,i)=>blendForm(form,sculptedEye(afterglow.pose[i],i,0,{...extra,blink:false}),amount));
  }
  const breath=Math.sin(age*TAU/4.8)*smoothstep((age-1.2)/2);
  if (Math.abs(breath)<.001) return forms;
  return forms.map((form)=>{
    const rig=form.rig.slice();rig[6]*=1+.012*breath;rig[5]*=1-.004*breath;
    return {...form,rig,shape:rigContour(rig)};
  });
}
// Left alone, the eyes find small things to do now and then: a look around, a curious tilt, a slow content blink.
// After a long quiet the fidgets get sleepier, leading into night standby.
function fidget(now) {
  if (attention&&now<attention.until) return;
  const quiet=(now-state.since)/1000, side=Math.random()<.5?-1:1;
  const options=quiet>100?['slow','slow','down']:['around','curious','slow','around'];
  const pick=options[Math.floor(Math.random()*options.length)];
  const play=(gesture)=>{ try { startGesture({source:'auto',...gesture}); } catch {} };
  if (pick==='around') idlePlan.script=[{x:22*side,y:-3,hold:620},{x:-21*side,y:-5,hold:700},{x:0,y:0,hold:1600}];
  if (pick==='curious') { idlePlan.script=[{x:14*side,y:6,hold:1300},{x:0,y:0,hold:1500}]; play({gesture:'tilt',x:side,strength:.55,duration_ms:1500}); }
  if (pick==='slow') play({gesture:'squint',strength:quiet>100?1:.75,duration_ms:quiet>100?1700:1100});
  if (pick==='down') { idlePlan.script=[{x:6*side,y:12,hold:2200},{x:0,y:0,hold:1500}]; play({gesture:'squint',strength:.8,duration_ms:2000}); }
  idlePlan.nextFixation=now;
}
// Active listening: after a stretch of speech, a pause sometimes gets a small nod, the way people show they follow.
function listenBeat(now,energy,dt) {
  if (energy>.16) { listenTrack.talk+=dt;listenTrack.quiet=0;return; }
  listenTrack.quiet+=dt;
  if (listenTrack.talk>.8&&listenTrack.quiet>.3&&now-listenTrack.lastNod>2400) {
    // The first pause always gets one; later ones most of the time.
    if (!listenTrack.nods||Math.random()<.7) try { startGesture({gesture:'dip',source:'auto',strength:.55,duration_ms:560}); listenTrack.nods++; } catch {}
    listenTrack.lastNod=now;listenTrack.talk=0;
  }
  if (listenTrack.quiet>1.4) listenTrack.talk=0;
}

function blinkCurve(elapsed) {
  if (elapsed<0 || elapsed>=240) return {height:1,width:1};
  if (elapsed<48) return {height:mix(1,.075,smoothstep(elapsed/48)),width:1+.03*smoothstep(elapsed/48)};
  if (elapsed<83) return {height:.075,width:1.03};
  if (elapsed<171) {
    const p=(elapsed-83)/88, rebound=1-(1-p)**3;
    return {height:mix(.075,1.043,rebound),width:mix(1.03,.988,rebound)};
  }
  const settle=smoothstep((elapsed-171)/69);
  return {height:mix(1.043,1,settle),width:mix(.988,1,settle)};
}

function tickIdle(now) {
  // When you stop typing, the eyes come up to you for a moment.
  if (attention?.kind==='typing'&&now>=attention.until&&now-attention.until<400) {
    attention={kind:'yield',start:now,until:now+1300};idlePlan.current={x:0,y:0};idlePlan.nextFixation=now+1300+Math.random()*700;
  }
  if (embedded&&now>=idlePlan.nextFidget) { idlePlan.nextFidget=now+18000+Math.random()*22000; fidget(now); }
  if (now >= idlePlan.nextFixation) {
    if (embedded) {
      const from=idlePlan.current||{x:0,y:0}, next=idlePlan.script?.length?idlePlan.script.shift():idleFixation(from,now);
      // People often blink as their gaze makes a long jump.
      if (Math.hypot(next.x-from.x,next.y-from.y)>16&&Math.random()<.35&&now-idlePlan.blinkAt>900) idlePlan.nextBlink=now;
      idlePlan.current=next;idlePlan.nextFixation=now+next.hold;
    } else {
      idlePlan.index=(idlePlan.index+1)%fixationSteps.length;
      idlePlan.nextFixation=now+fixationSteps[idlePlan.index].hold;
    }
  }
  if (now>=idlePlan.nextBlink) {
    idlePlan.blinkAt=now;idlePlan.count++;
    idlePlan.nextBlink=now+(idlePlan.count%7===0?285:2300+Math.random()*2250);
  }
}

function setStatus() {
  const value=galleryName&&state.mode!=='rain-return'?emotionLabel(galleryName):state.mode==='dial' && state.volumeMode==='brightness'?'Brightness':labels[state.mode];
  if (value!==actualLabel) { $('mode').querySelector('strong').textContent=value; actualLabel=value; }
  canvas.dataset.mode=state.mode;
  canvas.dataset.emotion=galleryName||state.mode==='expression'&&state.expressionName||'';
  emotionButtons.forEach((button)=>button.setAttribute('aria-pressed',String(button.dataset.emotion===galleryName)));
  for (const node of controls) {
    const action=node.dataset.action;
    const active=state.mode==='dial'?action===state.volumeMode:['boot','loading','boot-return'].includes(state.mode)?action==='boot':
      (action==='browse-demo'&&state.browseDemo) || action===state.mode || action==='timer'&&state.mode==='alarm';
    node.setAttribute('aria-pressed',String(active));
  }
  $('boot-ready').hidden=state.mode!=='loading';
  $('cancel-timer').hidden=!state.timer;
  menuButtons.find((item)=>item.dataset.quick==='mute').setAttribute('aria-pressed',String(state.muted));
}

// Anticipation: a quick squash before a new pose lands, like a breath in before the reaction.
// It pushes the rig springs, so the overshoot and settle come from the same physics as every morph.
function anticipate(strength=1) {
  if (reduceMotion.matches) return;
  for (const material of materials) if (material.rig) {
    material.rig.velocity[6]-=2.3*strength;material.rig.velocity[5]+=1.0*strength;
  }
}

function enter(mode, duration=0, now=performance.now()) {
  const from=state.mode;
  // While talking, a new feeling arrives with only a hint of anticipation, so it reads as a thought, not a jolt.
  const talking=embedded&&(state.speechActive||shellBase==='speaking');
  if (mode==='expression'||mode==='pet'&&from!=='pet') anticipate(mode==='pet'?.7:talking?.25:1);
  state.lastPose=null;
  if (mode!=='thinking'&&mode!=='browsing') state.browseDemo=false;
  if (from==='rain' && mode!=='rain' && rainFX) rainFX.exit=now;
  if (mode==='rain') rainFX={start:now,exit:0,pull:new SpringVector([0])};
  if (mode==='browsing') {
    const path=materials[0].path.value;
    state.browseAngle=reduceMotion.matches?-PI/2:Math.atan2(path[1]-C,path[0]-C)-.20;
  }
  if (mode==='idle') {
    idlePlan={index:0,nextFixation:now+fixationSteps[0].hold,nextBlink:now+2220,blinkAt:-Infinity,count:0,
      nextFidget:now+14000+Math.random()*16000,script:[]};
    if (embedded&&from==='expression'&&state.expression) {
      // The feeling that just played lingers faintly in the idle face and fades.
      const glow=AFTERGLOW[state.expressionName], frame=animationAt(state.expression,now-state.since).pose;
      if (glow&&frame?.leftEye?.rig==='sculpted'&&frame.rightEye?.rig==='sculpted')
        afterglow={name:state.expressionName,pose:[frame.leftEye,frame.rightEye],strength:glow[0],fade:glow[1],start:now};
    }
    // After being petted, a contented happy trace lingers for a while.
    if (embedded&&from==='pet') afterglow={name:'happy',pose:[builtins.happy.leftEye,builtins.happy.rightEye],strength:.45,fade:10,start:now};
  }
  if (mode==='thinking'||mode==='listening') attention=null;
  // Waking from standby: a slow double blink as the eyes open, then they look at you.
  if (mode==='idle'&&from==='night'&&embedded) setTimeout(()=>{ try { if (state.mode==='idle') startGesture({gesture:'double_blink',source:'auto'}); } catch {} },380);
  if (mode==='listening') Object.assign(listenTrack,{talk:0,quiet:0,nods:0});
  // Starting to listen: a quick eyebrow flash, the universal "I'm listening".
  if (mode==='listening'&&from!=='listening'&&embedded) try { startGesture({gesture:'raise',source:'auto',strength:.8}); } catch {}
  ringLocked='';
  state.mode=mode; state.since=now; state.expires=duration ? now+duration : 0;
  if (mode!=='idle') pendingBootFrame=null;
  if (mode!=='idle' || !canvas.dataset.bootMatch) $('handoff-note').hidden=true;
  setStatus();
}

function schedule(seconds) {
  const n=clamp(Math.round(Number(seconds)||8),1,180), now=performance.now();
  state.timer={ start:now, end:now+n*1000, duration:n*1000 };
  $('seconds').value=n;
  enter('timer',0,now);
}
function cancelTimer() { state.timer=null; if (state.mode==='timer'||state.mode==='alarm') enter('idle'); else setStatus(); }
function rubber(over) { return Math.sign(over)*(1 - 1/(1 + Math.abs(over)*2.8))*.16; }
function levelAction(mode,value) {
  const raw=Number.isFinite(value)?(value > 1 ? value/100:value):state[mode]+.09;
  const bounded=clamp(raw,0,1);
  const sameDial=state.mode==='dial'&&state.volumeMode===mode;
  state[mode]=bounded; state.level=bounded+rubber(raw-bounded); state.volumeMode=mode;
  if(sameDial){state.expires=performance.now()+2250;return;}
  enter('dial',2250);
}
function action(type, data={}) {
  stopGallery(true);
  if (type==='idle') { if(state.mode==='rain')enter('rain-return',875);else enter('idle'); }
  if (type==='speaking') { state.expressionName=''; enter('speaking',data.duration_ms || 4400); }
  if (type==='listening') enter('listening',data.duration_ms || 3800);
  if (type==='thinking') { state.browseDemo=false; enter('thinking',data.duration_ms || 5200); }
  if (type==='browse-demo') { state.browseDemo=true; enter('thinking',760); }
  if (type==='pet') { state.petX=Number(data.x)||C; state.petY=Number(data.y)||C; enter('pet',data.duration_ms || 950); }
  if (type==='timer') schedule(data.seconds ?? $('seconds').value);
  if (type==='volume'||type==='brightness') levelAction(type,Number.isFinite(data.value)?data.value:undefined);
  if (type==='menu') enter(state.mode==='menu'?'idle':'menu');
  if (type==='night') enter(state.mode==='night'?'idle':'night');
  if (['rain','sun','lamp','wifi','mute','qr'].includes(type)) {
    if (type==='mute') state.muted=!state.muted;
    enter(type,data.duration_ms || ({qr:0,rain:4250,sun:2500,lamp:2650}[type]??1900));
  }
  if (type==='boot') {
    delete canvas.dataset.bootMatch;
    enter('boot');
  }
  if (type==='ready' && state.mode==='loading') enter('boot-return');
}

function pose(now) {
  const age=Math.max(0,(now-state.since)/1000), still=reduceMotion.matches;
  const t=still?0:age, s=state.mode;
  const bob = still ? 0 : (Math.sin(t*1.85)*2.0)*smoothstep((t-.24)/.9);
  const gazeX = gaze.value[0], gazeY = gaze.value[1];
  if (s==='idle') {
    const blink=blinkCurve(still?-1:now-idlePlan.blinkAt);
    // The lid comes down from above, so a closing eye sinks toward its lower half; the rebound lifts it a touch.
    const extra={x:gazeX,y:gazeY+lidDrop(blink.height),sx:blink.width,sy:blink.height,blink:false};
    const forms=faceRig('neutral',0,extra);
    return embedded&&!still?presence(forms,now,age,extra):forms;
  }
  if (s==='speaking') {
    // The voice shows as a soft, even swell of both eyes and their glow that follows the words (live audio levels,
    // so a silent gap reads as 0), never an opposite-phase wobble. Text-only replies swell gently about once a second.
    // Eyes blink naturally while talking, as people do (more often than at rest).
    const live=embedded&&state.speechActive;
    const swell=still?0:live?clamp(state.amplitude||0,0,1):.55*(.5+.5*Math.sin(t*6.2));
    const {leftEye,rightEye}=builtins.speaking;
    return [leftEye,rightEye].map((spec,index)=>{
      const form=sculptedEye(spec,index,t,{y:bob-(live?1.2*swell:0),sx:1+.01*swell,sy:1+.024*swell});
      form.halo+=swell*.16;
      return form;
    });
  }
  if (s==='listening') {
    const level=clamp(voiceEnergy.value[0],0,1);
    return faceRig('listening',t,{y:-8*level,energy:level});
  }
  if (s==='pet') {
    const aim=clamp((state.petX-C)*.20,-27,27), up=clamp((state.petY-C)*.10,-17,16);
    return faceRig('happy',t,{x:aim,y:up+bob});
  }
  if (s==='timer') {
    if (age<.10 && !still) return [eye(182,223,76,113,ICE,-.10),eye(298,223,76,113,ICE,.10)];
  }
  if (s==='alarm') {
    const pogo=still?0:Math.abs(Math.sin(t*11.2)), shake=still?0:Math.sin(t*52)*4;
    return [eye(180+shake,233-26*pogo,91+pogo*6,119-16*pogo,AMBER,-.16+shake*.011,1.26),
      eye(300-shake,233-23*pogo,91+pogo*6,119-16*pogo,AMBER,.16+shake*.011,1.26)];
  }
  if (s==='dial') {
    const color=state.volumeMode==='brightness'?AMBER:ICE;
    const end=mix(-1.14,1.29,ui.value[3]);
    dialEnd=end;
    const ribbon=band([C,C],183,-1.32,end,5.6,color,1.05);
    return [eye(199,237,70,100,color,-.12,.72),ribbon];
  }
  if (s==='thinking') {
    // In the simulator a reply usually starts within a second, so the eyes think first (looking up and aside)
    // and the orbit unwinds only when the wait is longer. The standalone preview keeps the immediate orbit.
    const wait=embedded&&!state.browseDemo?THINK_WAIT:0;
    if (age<wait && !still) {
      // A message just arrived: the eyes perk up for a moment, then drift up and aside to think.
      const perk=Math.sin(PI*clamp(t/.34,0,1))**2;
      return faceRig('thinking',t,{x:-4*smoothstep(t/.5),y:-3*smoothstep(t/.5)-5*perk,sy:1+.06*perk,sx:1+.03*perk});
    }
    if (age<wait+.14 && !still) return [eye(188,222,62,126,ICE,-.19),eye(292,229,64,115,COOL,.13)];
    const a=-2.48+Math.max(0,t-wait-.14)*1.7;
    return [band([C,C],178,a,a+1.46,5.8,ICE,.92),band([C,C],178,a+PI,a+PI+1.36,4.8,COOL,.88)];
  }
  if (s==='night') return faceRig('sleeping',t,{y:51});
  if (s==='menu') return menuArcs();
  if (s==='rain') {
    if(age<.14&&!still)return [eye(181,207,79,114,ICE,-.05),eye(297,207,79,114,ICE,.05)];
    return rainEyes(t);
  }
  if (s==='rain-return') {
    const blink=blinkCurve(still?-1:age*1000-475);
    return faceRig('neutral',0,{y:lidDrop(blink.height),sx:blink.width,sy:blink.height,blink:false});
  }
  if (Object.hasOwn(RINGS,s)) {
    const ring=RINGS[s];
    if (s==='browsing') return [0,1].map((side)=>{
      const start=state.browseAngle+side*PI;
      return wireForm(arcControls([C,C],ring.radius,start,start+PI),ring.width,ring.color,ring.halo);
    });
    return [-1,1].map((side)=>ringHalf(ring.radius,side,ring.width,ring.color,ring.halo));
  }
  if (s==='wifi') return [band([C,295],109,-2.43,-.71,6.6,MINT,.98),band([C,295],73,-2.38,-.76,5.8,MINT,.82)];
  if (s==='mute') return [eye(180,234,68,82,state.muted?[235,104,113]:MINT,-.18,.86),eye(300,234,70,83,state.muted?[235,104,113]:MINT,.18,.86)];
  if (s==='qr') return [band([C,C],119,-2.89,-1.92,5.2,ICE,.64),band([C,C],119,-1.22,-.25,5.2,ICE,.64)];
  if (s==='boot') {
    const cap = (p) => p<.46 ? [mix(193,265,p/.46),174] : [265,mix(174,241,(p-.46)/.54)];
    const hook=(p)=>bezier([265,234],[267,302],[230,309],[189,268],p);
    const growCap = still?1:smoothstep(age/.48), growHook=still?1:smoothstep((age-.34)/.49);
    return [ribbon((p)=>cap(p*Math.max(.005,growCap)),(p)=>13*Math.sqrt(clamp(p/.075,0,1)),ICE,.93),
      ribbon((p)=>hook(p*Math.max(.005,growHook)),(p)=>13*Math.sqrt(clamp((1-p)/.075,0,1)),ICE,.93)];
  }
  if (s==='loading') return [0,4].map((i)=>{
    const at=circlePoint([C,C],53,i*TAU/8-PI/2), phase=still?0:age*8/.9;
    const ink=bootLight(i,phase);
    return eye(...at,14,15,ICE.map((n)=>n*ink),0,.8,5.3);
  });
  if (s==='boot-return') return idleCanonical;
  if (s==='expression') {
    const elapsed=Math.min(age*1000,state.expression.durationMs-1);
    const frame=animationAt(state.expression,age*1000), selected=frame.pose;
    // Each new keyframe gets a smaller anticipation of its own.
    if (state.lastPose&&selected!==state.lastPose) anticipate(.55);
    state.lastPose=selected;
    const speaking=embedded&&(state.speechActive||shellBase==='speaking');
    // A keyframe mood borrows that built-in's motion from the start of its own keyframe.
    const mood=frame.mood??state.expressionName, moodTime=frame.mood?frame.frameAge/1000:t;
    // While it talks the feeling stays and the face stays calm: a slow, small bob and natural blinks.
    // The speech performer adds the meaningful motion (glances, nods, eyebrow flashes) on top as layers.
    const talkBob=speaking&&!still?Math.sin(t*1.6)*1.1:0;
    return [selected.leftEye,selected.rightEye].map((settings,i)=>{
      const form=settings.rig==='sculpted'
        ?sculptedEye(settings,i,still?0:moodTime,{mood,y:talkBob,saccade:!speaking&&!['sleeping','sleepy'].includes(mood)})
        :customEye(settings,i,still?0:elapsed/1000);
      // Mid-sentence feeling changes glide instead of bouncing: cap the stiffness and keep the spring near critical damping.
      const stiffness=speaking?Math.min(settings.springStiffness,240):settings.springStiffness;
      form.spring=[stiffness,speaking?Math.max(settings.springDamping,1.9*Math.sqrt(stiffness)):settings.springDamping];
      form.glowColor=hex(settings.glowColor);
      return form;
    });
  }
  return idleCanonical;
}

// Agent gestures play over the face that is already showing and never replace it.
// They skip system visuals (Thinking, Volume, rings, boot), which keep their own motion.
const GESTURE_MODES=new Set(['idle','speaking','listening','expression','pet']);
// Gestures are layers: a nod, a glance and a blink can overlap, and their motion adds up smoothly.
// A new gesture of the same kind restarts that layer, except that an automatic reaction never cuts off one the model asked for.
let gestures=[];
const BLINK_KINDS=new Set(['blink','double_blink','wink_left','wink_right']);
const sameKind=(a,b)=>a===b||(BLINK_KINDS.has(a)&&BLINK_KINDS.has(b))||(a==='nod'&&b==='dip')||(a==='dip'&&b==='nod');
function startGesture(input,now=performance.now()) {
  const next=normalizeGesture(input);
  // Reduced motion shows no gestures at all, including any still playing.
  if (reduceMotion.matches) { gestures=[]; return next; }
  const same=gestures.findIndex((layer)=>sameKind(layer.gesture,next.gesture));
  if (same>=0) {
    if (next.source==='auto'&&gestures[same].source==='agent') return next;
    gestures.splice(same,1);
  }
  gestures.push({...next,start:now,clock:0,last:now});
  // People often blink as their gaze jumps somewhere new; it makes a glance read as a thought.
  if (next.gesture==='look'&&Math.hypot(next.x,next.y)>.3&&Math.random()<.32&&!gestures.some((layer)=>BLINK_KINDS.has(layer.gesture)))
    gestures.push({...normalizeGesture({gesture:'blink',source:'auto'}),start:now,clock:-40,last:now});
  if (gestures.length>6) gestures.shift();
  return next;
}
function clearGestures() { gestures=[]; }
function winkCurve(elapsed,hold) {
  const close=smoothstep(elapsed/70), open=smoothstep((elapsed-hold)/160);
  return mix(1,.075,close*(1-open));
}
// A natural nod: the eyes drop and the lids lower a little, then return with a small recoil. count is how many.
function nodCurve(p,count) {
  const phase=(p*count)%1, down=phase<.55?Math.sin(PI*phase/.55)**2:0, recoil=phase>=.55?Math.sin(PI*(phase-.55)/.45)**2:0;
  return (down-.22*recoil)*(1-.3*p);
}
function gestureAt(now) {
  if (!gestures.length) return null;
  const g={dx:0,dy:0,tilt:0,ey:[0,0],angle:[0,0],curve:[0,0],w:[1,1],h:[1,1],top:[0,0],bottom:[0,0],lift:[0,0],wink:[0,0],fast:false};
  for (const layer of gestures) {
    // Gesture time advances at most 34 ms per frame, so a stalled frame delays a blink instead of skipping it.
    layer.clock+=clamp(now-layer.last,0,34);layer.last=now;
    if (layer.clock<layer.durationMs) layerMotion(layer,g);
  }
  gestures=gestures.filter((layer)=>layer.clock<layer.durationMs);
  return g;
}
function layerMotion(gesture,total) {
  const elapsed=gesture.clock, p=elapsed/gesture.durationMs;
  const k=gesture.strength, hold=smoothstep(p/.18)*(1-smoothstep((p-.78)/.22));
  const g={dx:0,dy:0,tilt:0,ey:[0,0],angle:[0,0],curve:[0,0],w:[1,1],h:[1,1],top:[0,0],bottom:[0,0],lift:[0,0],wink:[0,0],fast:false};
  const side=gesture.x<0?-1:1;
  switch (gesture.gesture) {
    case 'blink': case 'double_blink': {
      const a=blinkCurve(elapsed), b=gesture.gesture==='double_blink'?blinkCurve(elapsed-285):{width:1,height:1};
      const h=Math.min(a.height,b.height), w=Math.max(a.width,b.width);
      g.h=[h,h];g.w=[w,w];g.fast=true;break;
    }
    case 'wink_left': case 'wink_right': {
      // The winking eye folds into a smiling arc, and the open eye squints a little with the cheek.
      const side=gesture.gesture==='wink_left'?0:1, shut=winkCurve(elapsed,gesture.durationMs-170);
      g.wink[side]=(1-shut)/(1-.075);g.top[1-side]=.10*k*hold;g.bottom[1-side]=.08*k*hold;g.fast=true;break;
    }
    case 'look': {
      // Eyes jump to a look quickly, like a saccade, and drift back more slowly.
      const glance=smoothstep(elapsed/95)*(1-smoothstep((p-.68)/.32));
      g.dx=gesture.x*30*k*glance;g.dy=-gesture.y*24*k*glance;break;
    }
    case 'nod': case 'dip': {
      const down=nodCurve(p,gesture.gesture==='nod'?2:1)*k;
      g.dy=11*down;g.top=[.07*Math.max(0,down),.07*Math.max(0,down)];g.h=[1-.03*down,1-.03*down];break;
    }
    case 'raise': {
      // An eyebrow flash on a stressed word: the lids lift and the eyes rise for a moment.
      const flash=smoothstep(elapsed/80)*(1-smoothstep((p-.4)/.6))*k;
      g.dy=-4*flash;g.lift=[.6*flash,.6*flash];g.h=[1+.05*flash,1+.05*flash];break;
    }
    case 'shake': g.dx=14*k*Math.sin(p*TAU*2.5)*(1-p);break;
    case 'squint': g.top=[.24*k*hold,.24*k*hold];g.bottom=[.14*k*hold,.14*k*hold];break;
    case 'widen': { const s=1+.12*k*hold; g.w=[s,s];g.h=[s,s];g.lift=[hold,hold];break; }
    case 'roll_eyes': {
      const angle=PI-PI*smoothstep(p/.8);
      g.dx=Math.cos(angle)*26*k*hold;g.dy=(-Math.sin(angle)*22-6)*k*hold;g.top=[.12*k*hold,.12*k*hold];break;
    }
    case 'hop': { const jump=Math.max(0,Math.sin(PI*clamp(p/.6,0,1)))**2; g.dy=-12*k*jump;g.h=[1+.06*jump,1+.06*jump];break; }
    case 'tilt': {
      // A curious head tilt: the pair rotates and one eye rides higher than the other.
      const a=k*hold;g.tilt=.10*side*a;g.ey=[6*side*a,-6*side*a];g.w=[1+.03*a,1+.03*a];g.h=[1+.04*a,1+.04*a];break;
    }
    case 'laugh': {
      const a=k*hold, bounce=Math.abs(Math.sin(p*TAU*2.2))*(1-p);
      g.dy=-6*k*bounce;g.top=[.10*a,.10*a];g.bottom=[.22*a,.22*a];g.curve=[.12*a,.12*a];break;
    }
    case 'droop': {
      const a=k*hold;g.dy=6*a;g.top=[.14*a,.14*a];g.angle=[-14*a,14*a];g.w=[1-.04*a,1-.04*a];break;
    }
    case 'beat': { const jump=Math.sin(PI*p)**2; g.dy=-4*k*jump;g.h=[1+.05*k*jump,1+.05*k*jump];g.w=[1-.02*k*jump,1-.02*k*jump];break; }
    case 'ponder': {
      // Squished thin while the eyes dart side to side, hunting for the answer.
      const a=k*hold, squish=1-.42*a;
      const darts=[[0,-1],[.3,1],[.55,-1],[.78,.4]];
      let x=0;for (const [at,to] of darts) x=mix(x,to*side,smoothstep((p-at)/.09));
      g.dx=24*k*x*hold;g.dy=-4*a;g.h=[squish,squish];g.w=[1+.05*a,1+.05*a];break;
    }
    case 'eager': {
      // Two quick enthusiastic nods with happy cheeks pushing up.
      const a=k*hold, nod=Math.max(0,Math.sin(clamp(p/.8,0,1)*TAU*2));
      g.dy=11*k*nod*(1-.35*p);g.bottom=[.30*a,.30*a];g.curve=[.15*a,.15*a];g.h=[1-.06*k*nod,1-.06*k*nod];g.w=[1+.04*a,1+.04*a];break;
    }
  }
  total.dx+=g.dx;total.dy+=g.dy;total.tilt+=g.tilt;total.fast||=g.fast;
  for (const i of [0,1]) {
    total.ey[i]+=g.ey[i];total.angle[i]+=g.angle[i];total.curve[i]+=g.curve[i];total.w[i]*=g.w[i];total.h[i]*=g.h[i];
    total.top[i]+=g.top[i];total.bottom[i]+=g.bottom[i];total.lift[i]=Math.max(total.lift[i],g.lift[i]);total.wink[i]=Math.max(total.wink[i],g.wink[i]);
  }
}
function applyGesture(forms,now) {
  const g=gestureAt(now);
  if (!g) return forms;
  return forms.map((form,i)=>{
    if (form.rig) {
      const rig=form.rig.slice();
      // Perspective: looking to a side, the near eye grows and the far one shrinks, as if the head turned.
      const turn=clamp(g.dx,-40,40)/40, near=i?turn:-turn;
      g.w[i]*=1+.075*near;g.h[i]*=1+.06*near;
      // Layers add up, so keep the sum inside a believable range.
      rig[0]+=clamp(g.dx,-40,40)*(1-.12*Math.abs(turn));rig[1]+=clamp(g.dy+g.ey[i],-34,30);rig[5]*=clamp(g.w[i],.7,1.3);rig[6]*=clamp(g.h[i],.05,1.3);rig[7]+=clamp(g.tilt,-.2,.2);
      // lift raises the top lid (widen, eyebrow flash); the others only add closure.
      rig[8]*=1-.6*clamp(g.lift[i],0,1);
      // Added closure shares what is left of the opening, so a gesture over an already narrowed pose
      // (happy cheeks, sad lids) deepens it without shutting the eye or carving it into a sliver.
      const shut=rig[8]+rig[11], room=Math.max(0,Math.max(shut,.62)-shut);
      const addTop=Math.max(0,g.top[i])*clamp(1-rig[8]/.45,0,1), addBottom=g.bottom[i], want=addTop+addBottom, fit=want>room?room/want:1;
      rig[8]=Math.min(1,rig[8]+addTop*fit);rig[11]=Math.min(1,rig[11]+addBottom*fit);
      rig[9]=clamp(rig[9]+g.angle[i]*clamp(1-Math.abs(rig[9])/22,0,1),-26,26);
      rig[13]=clamp(rig[13]+g.curve[i]*clamp(1-rig[11]/.5,0,1),-.25,.25);
      const fold=g.wink[i];
      if (fold>0) {
        // Both lids bend the same way, leaving an even arch about 15 units thick with round ends.
        rig[8]=mix(rig[8],.47,fold);rig[10]=mix(rig[10],-.21,fold);rig[9]=mix(rig[9],0,fold);
        rig[11]=mix(rig[11],.39,fold);rig[13]=mix(rig[13],.21,fold);rig[12]=mix(rig[12],0,fold);
        rig[1]-=7*fold;
      }
      return {...form,rig,shape:rigContour(rig),blinking:form.blinking||g.fast};
    }
    if (!form.shape||form.wireWidth) return form;
    let minY=Infinity,maxY=-Infinity,minX=Infinity,maxX=-Infinity;
    for (let j=0;j<form.shape.length;j+=2){minX=Math.min(minX,form.shape[j]);maxX=Math.max(maxX,form.shape[j]);minY=Math.min(minY,form.shape[j+1]);maxY=Math.max(maxY,form.shape[j+1]);}
    const cx=(minX+maxX)/2, cy=(minY+maxY)/2;
    const shape=form.shape.map((v,j)=>j%2?cy+(v-cy)*g.h[i]+g.dy+g.ey[i]:cx+(v-cx)*g.w[i]+g.dx);
    return {...form,shape,blinking:form.blinking||g.fast};
  });
}

function bootLight(index,phase) {
  const distance=Math.abs((index-phase%8+12)%8-4);
  return .30+.70*Math.max(0,1-distance/2.15);
}

function strokeCircle(x,y,r,from,to,color,width,glow) {
  if (to-from<.001 || width<=.05) return;
  ctx.save(); ctx.beginPath(); ctx.arc(x,y,r,from,to); ctx.lineCap='round'; ctx.lineWidth=width;
  if (to-from>=TAU-.00001) ctx.closePath();
  ctx.strokeStyle=rgb(color); glowStroke(glow,color,.68); ctx.restore();
}

// A glow around a line. A canvas shadow on a stroke is slow on the Spot's software canvas (two blurred arcs cost the
// open quick menu a quarter of its frames), so the glow is two wider, fainter strokes under the line: it reads the same.
function glowStroke(blur,color,alpha) {
  if (blur>.05) {
    const width=ctx.lineWidth, style=ctx.strokeStyle;
    ctx.lineWidth=width+blur*1.6; ctx.strokeStyle=rgb(color,alpha*.16); ctx.stroke();
    ctx.lineWidth=width+blur*.75; ctx.strokeStyle=rgb(color,alpha*.3); ctx.stroke();
    ctx.lineWidth=width; ctx.strokeStyle=style;
  }
  ctx.stroke();
}

function timerInk(fraction,amount) {
  if (fraction<=.001 || amount<.025) return;
  const halves=[materials[1].spine(),materials[0].spine().reverse()];
  ctx.save(); ctx.strokeStyle=rgb(ICE);
  ctx.lineWidth=6.6*amount;ctx.lineCap='round';ctx.lineJoin='round';
  halves.forEach((spine,side)=>{
    const first=clamp((1-fraction)*2-side,0,1)*(N-1);
    if (first>=N-1) return;
    const start=Math.floor(first);
    ctx.beginPath();ctx.moveTo(...blendPoint(spine[start],spine[start+1],first-start));
    for(let i=start+1;i<N;i++)ctx.lineTo(...spine[i]);
    glowStroke(6*amount,ICE,.62);
  });
  ctx.restore();
}

function circlePaint(mode,seconds) {
  const ring=RINGS[mode];
  if(mode==='timer') {
    strokeCircle(C,C,ring.radius,0,TAU,ring.color,ring.width,3);
    const start=-PI/2+TAU*(1-clamp(timerFraction??1,0,1));
    strokeCircle(C,C,ring.radius,start,3*PI/2,ICE,ring.width,7);
    return;
  }
  const pulse=mode==='lamp'?.56+.44*lampLevel(seconds):1;
  strokeCircle(C,C,ring.radius,0,TAU,ring.color.map((n)=>n*pulse),ring.width,mode==='lamp'?9*pulse:7);
  if (mode==='lamp') strokeCircle(C,C,ring.radius-2.55,0,TAU,[255,223,173].map((n)=>n*pulse),1.1,3*pulse);
}

function paintGlobeGrid() {
  const spread=clamp(globeGrid.value[0],0,1);
  if (spread<.025) return;
  const r=(RINGS.browsing.radius-3)*spread;
  const spin=reduceMotion.matches?0:globeTime*.8;
  ctx.save();
  ctx.lineCap='round';ctx.lineWidth=2.6*spread;
  ctx.shadowColor='#53dcff';ctx.shadowBlur=3*pixelScale;
  ctx.strokeStyle=rgb([100,205,241],.88);
  ctx.beginPath();
  for (const phase of [0,TAU/3,2*TAU/3]) {
    const projection=Math.cos(spin+phase);
    ctx.moveTo(C,C-r);
    ctx.bezierCurveTo(C+projection*r*1.08,C-r*.72,C+projection*r*1.08,C+r*.72,C,C+r);
  }
  for (const row of [-.49,0,.49]) {
    const dx=r*Math.sqrt(1-row**2),y=C+row*r,bow=row*r*.18;
    ctx.moveTo(C-dx,y);
    ctx.quadraticCurveTo(C,y+bow,C+dx,y);
  }
  ctx.stroke();ctx.restore();
}

function lampLevel(seconds) {return reduceMotion.matches?.68:.68+.082*Math.sin(seconds*2.7);}

const rainDown=[-.21,Math.sqrt(1-.21**2)], rainAcross=[rainDown[1],-rainDown[0]];
const rainTracks=[
  [-155,230,24,2.7,.92],[-122,287,34,3.3,.36],[-93,410,52,4.2,.29],[-69,280,35,2.8,1.09],
  [-35,333,43,3.2,.48],[-7,231,28,2.4,1.21],[26,452,58,4.8,.34],[58,292,34,3.1,.86],
  [86,405,48,4.1,.42],[124,318,34,2.9,1.13],[155,267,26,2.6,.55],
];
function rainAt(offset,along) {
  return [C+rainAcross[0]*offset+rainDown[0]*along,C+rainAcross[1]*offset+rainDown[1]*along];
}
function rainEyes(seconds) {
  return [-58,58].map((offset,i)=>{
    const half=Math.sqrt(201**2-offset**2),age=Math.max(0,seconds-.14);
    const realHead= -84 + age*(i?296:265), head=Math.min(half,realHead),tail=Math.min(half-.03,Math.max(-half,realHead-(i?67:78)));
    const gain=1-smoothstep((realHead-half-24)/57);
    const a=rainAt(offset,tail),b=rainAt(offset,head);
    return wireForm(lineControls(a,blendPoint(a,b,.5),b),i?7:8,(i?COOL:ICE).map((n)=>n*gain),.70);
  });
}
function rainMotion(now,dt) {
  if (!rainFX || reduceMotion.matches) return;
  const sinceExit=rainFX.exit?Math.max(0,(now-rainFX.exit)/1000):0;
  if (rainFX.exit) rainFX.pull.step([1],dt,255,30);
  if (rainFX.exit && sinceExit>.68) { rainFX=null;return; }
  const t = rainFX.exit ? (rainFX.exit-rainFX.start)/1000+sinceExit*.45 : (now-rainFX.start)/1000;
  const retract=clamp(rainFX.pull.value[0],0,1);
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  for(let i=0;i<rainTracks.length;i++){
    const [offset,speed,length,weight,delay]=rainTracks[i];
    const life=t-delay;
    if(life<0)continue;
    const half=Math.sqrt(202**2-offset**2), flight=2*half/speed, pass=flight+length/speed+.28+(i%3)*.088, elapsed=life%pass;
    const head=-half+elapsed*speed, tail=Math.max(-half,head-length), tip=Math.min(half,head);
    if (tip-tail>.1) {
      const a=rainAt(offset,tail), b=rainAt(offset,tip), aim=[offset<0?181:299,239];
      const start=blendPoint(a,aim,retract), end=blendPoint(b,aim,retract);
      const control=blendPoint(start,end,.52); control[0]+=(offset<0?21:-21)*Math.sin(PI*retract);
      ctx.lineWidth=weight*(1-retract)*smoothstep(elapsed/.10);
      ctx.shadowBlur=(2+weight)*pixelScale;ctx.shadowColor='#77caff9a';
      const base=ctx.createLinearGradient(...start,...end);
      base.addColorStop(0,rgb([53,119,183],.50));base.addColorStop(1,rgb([112,217,255],weight>4?.89:.78));
      ctx.strokeStyle=base;ctx.beginPath();ctx.moveTo(...start);ctx.quadraticCurveTo(...control,...end);ctx.stroke();
    }
    const splash=elapsed-flight;
    if (splash<0||splash>.35||retract>.52) continue;
    const hit=rainAt(offset,half), toward=Math.atan2(C-hit[1],C-hit[0]);
    for(let ring=0;ring<2;ring++) {
      const age=splash-ring*.09;
      if(age<0||age>.26)continue;
      const p=age/.26,spread=5+17*smoothstep(p);
      ctx.lineWidth=Math.max(.18,1.45*(1-p)*(1-retract));ctx.strokeStyle=rgb([111,207,252],.73*(1-p));ctx.shadowBlur=3*pixelScale;
      ctx.beginPath();ctx.arc(hit[0],hit[1],spread,toward-1.02,toward+1.02);ctx.stroke();
    }
  }
  ctx.restore();
}

function central(text, subtitle, amount, options={}) {
  if (!text || amount<.045) return;
  const scale=clamp(amount,.02,1.1), y=options.y||C;
  ctx.save(); ctx.translate(C,y + (1-scale)*23); ctx.scale(scale,scale);
  ctx.textAlign='center'; ctx.textBaseline='middle';
  ctx.fillStyle=options.color||'#e8f9fc'; ctx.font=`${options.weight||600} ${options.size||55}px Bahnschrift, "Segoe UI", sans-serif`;
  ctx.fillText(text,0,0,340);
  if (subtitle) { ctx.font='500 15px "Segoe UI", sans-serif'; ctx.fillStyle=options.quiet||'#8db5c0'; ctx.fillText(subtitle,0,options.labelY||42,330); }
  ctx.restore();
}

function menuGlass(amount) {
  if (amount<.007) return;
  const a=clamp(amount,0,1.14), top=35, bottom=top+319*a;
  const spread=(178*a), neck=(38+19*a)*Math.min(1,a*1.7);
  const path=new Path2D();
  path.moveTo(C-neck,top);
  path.bezierCurveTo(C-neck*1.1,top+38*a,C-spread,top+37*a,C-spread,top+125*a);
  path.bezierCurveTo(C-spread,top+226*a,C-116*a,bottom,C,bottom);
  path.bezierCurveTo(C+116*a,bottom,C+spread,top+226*a,C+spread,top+125*a);
  path.bezierCurveTo(C+spread,top+37*a,C+neck*1.1,top+38*a,C+neck,top);
  path.quadraticCurveTo(C,top-4,C-neck,top); path.closePath();
  const fill=ctx.createLinearGradient(0,26,0,360);
  fill.addColorStop(0,'#24404a'); fill.addColorStop(.44,'#132329'); fill.addColorStop(1,'#0b151a');
  // The rim glow is two soft strokes, not a canvas shadow: a blurred shadow this large halved the Spot's frame rate
  // while a finger pulled the shield down.
  ctx.save(); ctx.lineJoin='round';
  ctx.lineWidth=14*a; ctx.strokeStyle=`rgba(71,129,139,${(.07*Math.min(1,a*2)).toFixed(3)})`; ctx.stroke(path);
  ctx.lineWidth=6*a; ctx.strokeStyle=`rgba(71,129,139,${(.13*Math.min(1,a*2)).toFixed(3)})`; ctx.stroke(path);
  ctx.fillStyle=fill; ctx.fill(path);
  ctx.lineWidth=1.3; ctx.strokeStyle='#39636c'; ctx.stroke(path);
  const title=smoothstep((a-.21)/.63);
  if (title>.015) {
    ctx.translate(C,embedded?52+12*a:65+29*a); ctx.scale(title,title); ctx.textAlign='center'; ctx.font='570 19px "Segoe UI", sans-serif'; ctx.fillStyle='#d7f3f6'; ctx.fillText(menuTitle,0,0);
  }
  ctx.restore();
}

let reportedMenu = 0;
function syncMenu(progress) {
  if (embedded) {
    const amount=Math.round(clamp(progress,0,1)*100)/100;
    if (amount!==reportedMenu) {
      reportedMenu=amount;
      window.parent.postMessage({jaxelsShell:'menu-progress',amount},location.origin);
    }
    return;
  }
  const panel=$('quick'), reveal=progress>.065;
  if (panel.hidden===reveal) panel.hidden=!reveal;
  panel.inert=state.mode!=='menu';
  if (!reveal) return;
  menuButtons.forEach((button,i)=>{
    const appear=clamp((progress-.12-i*.033)/(.88-i*.033),.015,1.11);
    const x=C+(Number(button.dataset.x)-C)*appear, y=65+(Number(button.dataset.y)-65)*appear;
    button.style.left=`${x/4.8}%`; button.style.top=`${y/4.8}%`;
    button.style.transform=`translate(-50%,-50%) scale(${appear})`;
    button.style.visibility=appear<.05?'hidden':'visible';
  });
}

function roundSquare(x,y,size,color,radius=2) {
  if (size<.13) return;
  ctx.save(); ctx.beginPath(); ctx.roundRect(x-size/2,y-size/2,size,size,Math.min(radius,size/4));
  ctx.shadowBlur=9; ctx.shadowColor=rgb(color,.55); ctx.fillStyle=rgb(color); ctx.fill(); ctx.restore();
}

function readout(mode,now) {
  if (mode==='timer' && state.timer) {
    const left=Math.max(0,state.timer.end-now), total=Math.ceil(left/1000), text=`${Math.floor(total/60)}:${String(total%60).padStart(2,'0')}`;
    return { text, subtitle:'Timer', options:{size:67} };
  }
  if (mode==='dial') return {text:`${Math.round(state[state.volumeMode]*100)}%`,subtitle:state.volumeMode==='brightness'?'Brightness':'Volume',options:{ y:357,size:30,labelY:26 }};
  if (mode==='night') return {text:timeClock.format(new Date()),options:{ y:220,size:58,color:'#97b5d8' }};
  if (mode==='sun') return {text:'Clear',subtitle:'Weather preview',options:{ y:230,size:32,labelY:28 }};
  if (mode==='lamp') return {text:`${Math.round(lampLevel(Math.max(0,(now-state.since)/1000))*100)}%`,subtitle:'Desk lamp',options:{y:240,size:49,labelY:35,color:'#ffe7ca'}};
  if (mode==='wifi') return {text:'Connected',subtitle:'Wi-Fi',options:{ y:333,size:25,labelY:27 }};
  if (mode==='mute') return {text:state.muted?'Mic muted':'Mic on',options:{ y:329,size:27 }};
  if (mode==='qr') return qrLive?{text:qrLive.text,subtitle:qrLive.subtitle,options:{ y:331,size:25,labelY:27 }, qr:true}
    :{text:'Settings',subtitle:'echospot.local:8080',options:{ y:346,size:25,labelY:27 }, qr:true};
  return null;
}

function decorate(now,dt) {
  const s=state.mode, age=(now-state.since)/1000, a=ui.value[1], accent=clamp(ui.value[2],0,1.13);
  const still=reduceMotion.matches;
  paintGlobeGrid();
  if (timerFraction!==null && ringLocked!=='timer' && ['timer','alarm','idle'].includes(s)) timerInk(timerFraction,accent);
  if (s!=='timer' && accent<=.025) timerFraction=null;
  if (s==='thinking' && accent>.03 && !still) {
    for (let i=0;i<6;i++) {
      const phase=age*1.52-2.48 + i*PI/3;
      const [x,y]=circlePoint([C,C],178+5*Math.sin(age*4+i),phase);
      roundSquare(x,y,(3.6+1.1*Math.sin(i*2+age*7))*accent,[91,177,227],2);
    }
  }
  rainMotion(now,dt);
  if (s==='expression') {
    const frame=animationAt(state.expression,age*1000);
    paintEffects(ctx,frame.effects,frame.effectTime,pixelScale,still);
  }
  if (s==='sun'&&accent>.015) {
    ctx.save();ctx.lineWidth=2.5*accent;ctx.lineCap='round';ctx.lineJoin='round';
    ctx.strokeStyle=rgb([255,190,102]);ctx.shadowBlur=4.9*pixelScale;ctx.shadowColor='#f6a25b';
    for(let i=0;i<16;i++) {
      const angle=i*TAU/16+PI/16+(still?0:age*.15);
      ctx.beginPath();ctx.moveTo(...circlePoint([C,C],103,angle));ctx.lineTo(...circlePoint([C,C],103+16*accent,angle));ctx.stroke();
    }
    ctx.restore();
  }
  if (s==='wifi') roundSquare(C,281,10*accent,MINT,4);
  if (display?.qr && a>.045) {
    const matrix=qrLive?.matrix||QR_MATRIX, size=matrix.length, unit=qrLive?Math.min(5.4,178/(size+8)):5.4;
    ctx.save();ctx.translate(C,qrLive?212:232);ctx.scale(a,a);
    ctx.fillStyle='#edf9fb';ctx.beginPath();ctx.roundRect(-(size+8)*unit/2,-(size+8)*unit/2,(size+8)*unit,(size+8)*unit,8);ctx.fill();
    ctx.fillStyle='#0d2027'; matrix.forEach((row,y)=>[...row].forEach((dot,x)=>{if(dot==='1') ctx.fillRect((x-size/2)*unit,(y-size/2)*unit,unit+.12,unit+.12);}));
    ctx.restore();
  }
  if (display) central(display.text,display.subtitle,a,display.options);
  else if (shellNotice) {
    if (now>shellNotice.until) shellNotice=null;
    else {
      const shown=reduceMotion.matches?1:Math.min(smoothstep((now-shellNotice.start)/260),smoothstep((shellNotice.until-now)/420));
      central(shellNotice.text,shellNotice.subtitle,shown,{y:C+156,size:22,weight:500,labelY:24});
    }
  }
  if (s==='boot') roundSquare(284,159,18*smoothstep((age-.72)/.23),[130,235,255],1.4);
  if (s==='loading'||s==='boot-return') {
    const phase=still?0:age*8/.9, size=12*accent;
    for(let i=1;i<8;i++) if(i!==4){
      const angle=i*TAU/8-PI/2, center=[C,C];
      const [x,y]=circlePoint(center,53*accent,angle);
      const intensity=bootLight(i,phase);
      roundSquare(x,y,size,ICE.map((n)=>n*intensity),1.6);
    }
  }
}

// While the music player fully covers the eyes (app.mjs, 'covered'), the frame loop stops: the Spot's CPU goes to the
// player instead. 'covered' false starts it again, and so does pulling the quick menu (which needs the eyes to draw it).
// With music loaded the eyes are drawn see-through ('see-through'), so they can pop up over the dimmed player.
let shellCovered=false, shellLooping=true, seeThrough=false;
function resumeFrames() { shellCovered=false; if (!shellLooping) { shellLooping=true; lastFrame=0; requestAnimationFrame(update); } }
function update(now) {
  if (shellCovered) { shellLooping=false; return; }
  window.jaxelsFrames=(window.jaxelsFrames||0)+1; // for checks: frames drawn
  fitCanvas();
  const dt=Math.min(.035,(now-(lastFrame||now))/1000); lastFrame=now;
  if (state.timer && now>=state.timer.end) {
    state.timer=null;
    if (!embedded) { stopGallery(true); previewLease.clear(); enter('alarm',3400,now); }
  }
  if (state.expires && now>=state.expires) {
    const next={thinking:state.browseDemo?['browsing',3200]:['speaking',1800],browsing:['speaking',1550],rain:['rain-return',875]}[state.mode]||['idle',0];
    enter(next[0],next[1],now);
  }
  if (state.mode==='boot' && now-state.since>1430) enter('loading',0,now);
  if (embedded && state.mode==='loading' && now-state.since>2550) enter('boot-return',0,now);
  if (galleryIndex>=0 && now>=nextEmotion) {
    if (++galleryIndex>=emotionNames.length) stopGallery();
    else {showEmotion(emotionNames[galleryIndex],now);nextEmotion=now+1560;}
  }
  const mode=state.mode, age=now-state.since;
  if (mode==='listening') {
    const energy=embedded ? (now-(state.micAt||0)<190?state.micLevel:0) : (age<1500?.42*Math.sin(age*PI/1500)**2:0);
    if (reduceMotion.matches) voiceEnergy.snap([0]);
    else { voiceEnergy.step([energy],dt,630,38); if (embedded) listenBeat(now,energy,dt); }
  } else voiceEnergy.snap([0]);
  if (mode==='idle'&&!reduceMotion.matches) tickIdle(now);
  if(mode==='timer'&&state.timer)timerFraction=clamp((state.timer.end-now)/state.timer.duration,0,1);
  const dragging=touch?.kind==='menu' ? touch.amount : shellDrag;
  if (dragging!==null && !reduceMotion.matches) ringLocked='';
  const menuTarget=dragging ?? (mode==='menu'?1:0);
  const nextDisplay=mode==='timer'&&age<180&&!reduceMotion.matches?null:readout(mode,now);
  if (reduceMotion.matches || ui.value[1]<.055 || display?.mode===mode) {
    display=nextDisplay?{...nextDisplay,mode}:null;
  }
  const showReadout=Boolean(nextDisplay&&display?.mode===mode);
  const thinkingWait=mode==='thinking'&&embedded&&!state.browseDemo?THINK_WAIT*1000:0;
  const showAccent=['timer','dial','thinking','sun'].includes(mode)?age>({timer:185,sun:415}[mode]??250)+thinkingWait||reduceMotion.matches:['wifi','loading'].includes(mode);
  const targets=[menuTarget,showReadout?1:0,showAccent?1:0,mode==='dial'?state.level:0];
  if (reduceMotion.matches) { ui.snap(targets);gaze.snap([0,0]); }
  else {
    const releaseVelocity=ui.velocity[0];
    ui.step(targets,dt,315,27);
    if (dragging!==null) { ui.value[0]=dragging; ui.velocity[0]=releaseVelocity; }
    const fixation=idleTarget(now);
    const look=mode==='idle'?(touch?.kind==='pet'?[touch.x,touch.y]:[fixation.x,fixation.y]):[0,0];
    gaze.step(look,dt,720,47);
    if (gaze.settled(look,.028)) gaze.snap(look);
  }
  let forms=ringLocked?null:pose(now);
  const thinkingFace=mode==='thinking'&&embedded&&!state.browseDemo&&age<THINK_WAIT*1000;
  if (forms&&embedded&&!reduceMotion.matches&&GESTURE_MODES.has(mode)&&attention?.kind==='question') forms=holdQuestion(forms,now);
  if (forms&&dragging===null&&(GESTURE_MODES.has(mode)||thinkingFace)) forms=applyGesture(forms,now);
  else if (gestures.length&&!GESTURE_MODES.has(mode)) clearGestures();
  if (dragging!==null&&!reduceMotion.matches) {
    const menu=menuArcs(), rest=mode==='menu'?idleCanonical:forms, factor=clamp(dragging,0,1);
    // The finger sets how far along the eyes are. Outline, centre line and colour blend point by point, which keeps a
    // held swipe a clean in-between shape (the arcs run top to bottom like the eyes do, so nothing folds over).
    forms=rest.map((form,i)=>{
      const from=shapeControls(form), to=menu[i].controls;
      return {shape:form.shape.map((coordinate,j)=>mix(coordinate,menu[i].shape[j],factor)),
        controls:from.map((coordinate,j)=>mix(coordinate,to[j],factor)),
        color:form.color.map((channel,j)=>mix(channel,menu[i].color[j],factor)),halo:mix(form.halo,menu[i].halo,factor)};
    });
  }
  const reblink=mode==='rain-return'&&age>=475&&age<745;
  const blinking=mode==='idle'&&now-idlePlan.blinkAt<270;
  const spring=blinking||reblink?[4700,126]:mode==='alarm'?[520,19]:mode==='idle'?[815,51]:mode==='timer'?[335,29]:mode==='pet'?[350,23]:mode==='browsing'?[475,36]:[325,27];
  // Expression springs (about 350) cannot close a 240 ms blink, so any blinking form borrows the idle blink spring.
  // The right eye trails the left by a few frames in reactions, so the pair reads as two soft bodies.
  const trailing=mode==='expression'||mode==='pet';
  if (forms) materials.forEach((material,index)=>{
    const form=forms[index];
    let config=form.spring||spring;
    if (index&&trailing) config=[config[0]*.86,config[1]*.93];
    if (form.blinking) {
      // Only the lids, the height and (more gently) the vertical drop take the fast blink spring.
      // Position, width and tilt keep their own spring, so a glance, nod or mood change in progress never snaps.
      const k=Array(14).fill(config[0]), c=Array(14).fill(config[1]);
      for (const i of [6,8,9,10,11,12,13]) { k[i]=4700;c[i]=126; }
      k[1]=1700;c[1]=82;
      config=form.rig?[4700,126,k,c]:[4700,126];
    }
    material.step(form,dt,config);
  });
  if (!ringLocked&&dragging===null&&Object.hasOwn(RINGS,mode)&&forms.every((f)=>f.wireWidth)&&materials.every((part,i)=>part.settled(forms[i]))) {
    ringLocked=mode;
    materials.forEach((part,i)=>part.snap(forms[i]));
  }
  canvas.dataset.ring=ringLocked;
  // Exposed for checks: what the eyes attend to and which feeling still lingers.
  const attending=attention&&now<attention.until?attention.kind:'', glowing=afterglow?.name||'';
  if (canvas.dataset.attention!==attending) canvas.dataset.attention=attending;
  if (canvas.dataset.afterglow!==glowing) canvas.dataset.afterglow=glowing;

  // Grow the grid as the moving rim encloses it, including after an interrupted transition.
  let globeTarget=0;
  if (mode==='browsing' && dragging===null) {
    const [left,right]=materials.map((item)=>item.path.value);
    const seam=Math.max(Math.hypot(left[0]-right[12],left[1]-right[13]),Math.hypot(left[12]-right[0],left[13]-right[1]));
    globeTarget=reduceMotion.matches?1:smoothstep((46-seam)/42);
  }
  if (reduceMotion.matches) globeGrid.snap([globeTarget]);
  else globeGrid.step([globeTarget],dt,580,43);
  if (globeGrid.value[0]>.025 && !reduceMotion.matches) globeTime+=dt;

  let bootCommit=false;
  if (mode==='boot-return' && (reduceMotion.matches || age>230 && materials.every((part,i)=>part.settled(idleCanonical[i])) && Math.abs(ui.value[2])<.012)) {
    materials.forEach((part,i)=>part.snap(idleCanonical[i]));ui.snap([0,0,0,0]);gaze.snap([0,0]);bootCommit=true;
  }
  if (seeThrough) ctx.clearRect(0,0,480,480); else { ctx.fillStyle='#000';ctx.fillRect(0,0,480,480); }
  ctx.save();
  ctx.beginPath();ctx.arc(C,C,SAFE,0,TAU);ctx.clip();
  menuGlass(ui.value[0]);
  if(mode==='dial')strokeCircle(C,C,183,dialEnd,1.32,[31,52,60],4.5*ui.value[2],0);
  if (ringLocked) circlePaint(ringLocked,age/1000); else materials.forEach((material)=>material.paint());
  if (!bootCommit) decorate(now,dt);
  ctx.restore();syncMenu(ui.value[0]);
  if (bootCommit) {
    pendingBootFrame=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    enter('idle',0,now);
  } else if (pendingBootFrame && mode==='idle') {
    const live=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const identical=pendingBootFrame.length===live.length&&pendingBootFrame.every((value,i)=>value===live[i]);
    pendingBootFrame=null;
    canvas.dataset.bootMatch=String(identical);
    $('handoff-note').hidden=false;
    $('handoff-note').textContent=identical?'Boot handoff matched the first live frame.':'Boot handoff did not match the first live frame.';
    if (embedded && shellBase!=='idle') applyBase();
  }
  requestAnimationFrame(update);
}

function localPoint(event) {
  const rect=canvas.getBoundingClientRect();
  return {x:(event.clientX-rect.left)*480/rect.width,y:(event.clientY-rect.top)*480/rect.height};
}
canvas.addEventListener('pointerdown',(event)=>{
  if (event.button!==0) return;
  const at=localPoint(event);
  if (Math.hypot(at.x-C,at.y-C)>SAFE) return;
  canvas.setPointerCapture(event.pointerId);
  const kind=state.mode==='dial'&&at.x>304?'dial':state.mode==='menu'?'menu':'pet';
  touch={ id:event.pointerId, kind, start:at, last:at, stamp:performance.now(), speed:0, x:0,y:0,
    amount:kind==='menu'?clamp(ui.value[0],0,1):0, opened:state.mode==='menu', initialLevel:state[state.volumeMode] };
  if (kind==='dial') state.expires=0;
});
canvas.addEventListener('pointermove',(event)=>{
  if (!touch||touch.id!==event.pointerId) return;
  const now=performance.now(), at=localPoint(event), dy=at.y-touch.start.y, dx=at.x-touch.start.x;
  const dt=Math.max(.008,(now-touch.stamp)/1000);
  touch.speed=mix(touch.speed,(at.y-touch.last.y)/dt,.5);touch.last=at;touch.stamp=now;
  if (touch.kind==='dial') {
    const raw=touch.initialLevel - dy/240, range=clamp(raw,0,1);
    state[state.volumeMode]=range;state.level=range+rubber(raw-range);
  } else if (touch.kind==='menu' || dy>15 && dy>Math.abs(dx)*1.18) {
    touch.kind='menu';
    const raw=(touch.opened?1:0)+dy/180, between=clamp(raw,0,1);touch.amount=between+rubber(raw-between);
    if (!reduceMotion.matches) {
      ui.value[0]=Math.max(0,touch.amount);ui.velocity[0]=clamp(touch.speed/180,-9,9);
    }
  } else { touch.x=clamp(dx*.38,-34,34);touch.y=clamp(dy*.32,-24,24); }
});
function release(event, cancelled=false) {
  if (!touch||touch.id!==event.pointerId) return;
  const current=touch; touch=null;
  if (current.kind==='dial') { state.level=state[state.volumeMode];state.expires=performance.now()+1500;return; }
  if (current.kind==='menu') {
    const projected=current.amount+clamp(current.speed/180,-6,6)*.13;
    if (!reduceMotion.matches) ui.velocity[0]=clamp(current.speed/180,-8,8);
    enter((cancelled?current.opened:projected>.4)?'menu':'idle');
    return;
  }
  if (!cancelled) { previewLease.clear(); action('pet',localPoint(event)); }
}
canvas.addEventListener('pointerup',release);
for(const event of ['pointercancel','lostpointercapture']) canvas.addEventListener(event,(e)=>release(e,true));
canvas.addEventListener('keydown',(event)=>{
  if (event.key==='ArrowDown') { event.preventDefault();action('menu'); }
  if (event.key===' '||event.key==='Enter') { event.preventDefault();action('pet'); }
});
document.addEventListener('keydown',(event)=>{ if (event.key==='Escape') { stopGallery(true); previewLease.clear(); enter('idle'); } });
controls.forEach((button)=>button.onclick=()=>{ previewLease.clear(); action(button.dataset.action); });
menuButtons.forEach((button)=>button.onclick=()=>{ action(button.dataset.quick==='close'?'idle':button.dataset.quick);canvas.focus({preventScroll:true}); });
$('boot-ready').onclick=()=>action('ready');
$('cancel-timer').onclick=cancelTimer;

// The simulator owns the lease and real system state. The standalone preview owns its own lease.
let shellBase='idle', shellMenu=false, shellReaction=false, shellDrag=null;
// The page puts its controls inside the shield and names it: Quick Menu, or Power for the power menu.
let menuTitle='Quick Menu';
function applyBase() {
  const mode={ muted:'mute' }[shellBase] || shellBase;
  state.muted=shellBase==='muted';
  if (state.mode!==mode) enter(mode==='timer'&&!state.timer?'idle':mode==='idle'&&state.mode==='rain'?'rain-return':mode,
    mode==='idle'&&state.mode==='rain'?875:0);
}
if (embedded) {
  window.addEventListener('message',(event)=>{
    if (event.origin!==location.origin || event.source!==window.parent) return;
    const data=event.data;
    if (data?.jaxelsShell==='covered') { if (data.covered) shellCovered=true; else resumeFrames(); return; }
    if (data?.jaxelsShell==='theme') { eyeTheme=data.tint&&Number.isFinite(data.tint.hue)?data.tint:null; resumeFrames(); return; }
    if (data?.jaxelsShell==='see-through') { seeThrough=Boolean(data.on); document.documentElement.classList.toggle('see-through',seeThrough); return; }
    if (data?.jaxelsShell==='menu-drag' || data?.jaxelsShell==='menu') resumeFrames();
    if (data?.jaxelsShell==='hello') {
      window.parent.postMessage({jaxelsShell:'ready'},location.origin);
    } else if (data?.jaxelsShell==='base') {
      shellBase=data.mode;
      if (data.timer?.id!==state.timer?.id) {
        const now=performance.now(), remaining=data.timer?Math.max(0,data.timer.due-Date.now()):0;
        state.timer=remaining>0?{id:data.timer.id,end:now+remaining,duration:data.timer.remaining}:null;
      }
      if (!data.preserve) { shellReaction=false; if(!shellMenu) applyBase(); }
    } else if (data?.jaxelsShell==='speech-active') {
      state.speechActive=Boolean(data.active);
      if (!state.speechActive) state.amplitude=0;
    } else if (data?.jaxelsShell==='speech-motion') {
      if (Number.isFinite(data.level)) state.amplitude=clamp(data.level,0,1);
    } else if (data?.jaxelsShell==='speech-reset') {
      state.amplitude=0; clearGestures();
    } else if (data?.jaxelsShell==='mic-level') {
      state.micLevel=clamp(data.level,0,1); state.micAt=performance.now();
    } else if (data?.jaxelsShell==='reaction') {
      shellReaction=true;
      if (data.action) {
        const value=['volume','brightness'].includes(data.action) && Number.isFinite(data.value) ? data.value/100 : data.value;
        action(data.action,{value,x:Array.isArray(value)?value[0]:undefined,y:Array.isArray(value)?value[1]:undefined});
        if (data.action==='mute') state.muted=shellBase==='muted';
        state.expires=0;
      } else {
        // A feeling that changes mid-reply hides behind a blink, the way animators mask a change of thought.
        const changing=state.mode==='expression'&&(state.speechActive||shellBase==='speaking')&&state.expressionName!==(data.name||'');
        state.expressionName=data.name||'';
        state.expression=normalizeAnimation({...data.spec,durationMs:data.duration}); enter('expression');
        if (changing) try { startGesture({gesture:'blink',source:'auto'}); } catch {}
      }
    } else if (data?.jaxelsShell==='gesture') {
      try { startGesture(data); } catch {}
    } else if (data?.jaxelsShell==='attend') {
      const now=performance.now(), kind=String(data.kind||'');
      if (kind==='typing') {
        const typing=attention?.kind==='typing'&&now<attention.until;
        const dir=Array.isArray(data.dir)&&data.dir.every(Number.isFinite)?[clamp(data.dir[0],-1,1),clamp(data.dir[1],-1,1)]:null;
        attention={kind,start:typing?attention.start:now,until:now+1500,chars:Math.max(0,Math.round(Number(data.chars)||0)),
          dir,progress:clamp(Number(data.progress)||0,0,1)};
      } else if (kind==='question'||kind==='yield') {
        // A tilt still playing from the question mark becomes the held tilt, so the head does not tilt twice.
        const tilt=gestures.findIndex((layer)=>layer.gesture==='tilt');
        const side=tilt>=0?(gestures[tilt].x<0?-1:1):(Math.random()<.5?-1:1);
        if (kind==='question'&&tilt>=0) gestures.splice(tilt,1);
        attention={kind,start:kind==='question'&&tilt>=0?now-420:now,until:now+clamp(Number(data.ms)||1800,300,9000),side};
        idlePlan.current={x:0,y:0};
      } else if (kind==='pointer') {
        // The page reports the pointer hovering over the device (in face coordinates); the eyes follow it for a moment.
        const following=attention?.kind==='pointer'&&now<attention.until;
        if (!attention||now>=attention.until||following)
          attention={kind,start:following?attention.start:now,until:now+1100,x:clamp((Number(data.x)-C)*.16||0,-26,26),y:clamp((Number(data.y)-C)*.1||0,-13,12)};
      } else attention=null;
    } else if (data?.jaxelsShell==='menu-drag') {
      if (reduceMotion.matches) return;
      if (!shellMenu) menuTitle='Quick Menu';
      shellDrag=clamp(data.amount,0,1);
      ui.value[0]=shellDrag;
      ui.velocity[0]=clamp(data.velocity,-8,8);
    } else if (data?.jaxelsShell==='menu') {
      shellDrag=null;
      if (Number.isFinite(data.velocity)) ui.velocity[0]=clamp(data.velocity,-8,8);
      shellMenu=data.open;
      if (shellMenu) menuTitle=typeof data.title==='string'&&data.title?data.title.slice(0,24):'Quick Menu';
      if (shellMenu) enter('menu'); else if(!shellReaction||state.mode==='menu') applyBase();
    } else if (data?.jaxelsShell==='notice') {
      const text=String(data.text||'').slice(0,40);
      shellNotice=text?{text,subtitle:String(data.subtitle||'').slice(0,48),start:performance.now(),until:performance.now()+clamp(Number(data.ms)||5000,1500,12000)}:null;
    } else if (data?.jaxelsShell==='qr-code') {
      const matrix=Array.isArray(data.matrix)?data.matrix:[], size=matrix.length;
      const valid=size>=21&&size<=57&&matrix.every((row)=>typeof row==='string'&&row.length===size&&/^[01]+$/.test(row));
      qrLive=valid?{matrix,text:String(data.text||'').slice(0,40),subtitle:String(data.subtitle||'').slice(0,40)}:null;
    } else if (data?.jaxelsShell==='boot') {
      // On the Echo Spot, Android's boot animation already drew the logo and looped the loading lights,
      // so the launcher picks up at the loading lights and opens the eyes from there.
      // It continues the launcher's lights exactly: same point in the cycle, full size, eyes already in place.
      if (data.from==='loading') {
        delete canvas.dataset.bootMatch; enter('loading');
        const phase=Number(data.phase); if (phase>0&&phase<1) state.since-=phase*1000;
        ui.value[2]=1; ui.velocity[2]=0;
        const forms=pose(performance.now()); if (forms) materials.forEach((material,i)=>material.snap(forms[i]));
      } else action('boot');
    }
  });
  window.parent.postMessage({jaxelsShell:'ready'},location.origin);
}

const previewLease=new ExpressionLifecycle(()=>state.timer?enter('timer'):action('idle'));
// The preview answers the same eye tools as the simulator. Boot, menu and night stay on their own buttons.
const toolNames=new Set(morphNames);
const saved=new Map(Object.entries(builtins));
try {
  const entries=JSON.parse(localStorage.getItem('jaxels-preview-expressions')||'[]');
  for(const [raw,spec] of entries) {
    const name=expressionName(raw);
    if(!saved.has(name)) saved.set(name,normalizeAnimation(spec));
  }
} catch {}
const lookup=(name)=>{
  if (!saved.has(name)) throw new Error(`Expression ${name} does not exist.`);
  return saved.get(name);
};
function showAnimation(expression,name='') {
  stopGallery(true);
  state.expressionName=name;state.expression=normalizeAnimation(expression);enter('expression');
}

function runTool(call) {
  const args=call?.arguments;
  if (!args||typeof args!=='object'||Array.isArray(args)) throw new Error('Provide an arguments object.');
  if (call.name==='os_morph') {
    if (!toolNames.has(args.action)) throw new Error('Unknown built-in system motion.');
    previewLease.clear();
    action(args.action,{ value:typeof args.value==='number'?clamp(args.value,0,100)/100:undefined });
    if (args.action!=='idle') { state.expires=0; previewLease.show({duration:args.duration_ms}); }
    return { displayed:args.action, state:state.mode };
  }
  if (call.name==='set_timer') {
    if (!Number.isFinite(args.seconds)||args.seconds<=0) throw new Error('Choose a future time within the next year.');
    previewLease.clear();action('timer',{seconds:args.seconds});
    return { scheduled:{kind:'timer',seconds:Math.round(state.timer.duration/1000)}, state:state.mode };
  }
  if (call.name==='list_expressions') return { names:[...saved.keys()] };
  if (call.name==='set_expression') {
    const name=expressionName(args.name), spec=lookup(name);
    const tuned=tuneExpression(spec,args);
    if (name==='neutral'&&tuned===spec) { stopGallery(true); previewLease.clear(); action('idle'); return { name }; }
    showAnimation(tuned,name);
    previewLease.show({duration:args.duration_ms??state.expression.durationMs});return { name };
  }
  if (call.name==='perform_sequence') {
    const expression=sequenceAnimation(args.steps,lookup);
    showAnimation(expression);previewLease.show({duration:expression.durationMs});
    return { displayed:true, steps:expression.keyframes.length, duration_ms:expression.durationMs };
  }
  if (call.name==='eye_gesture') {
    const played=startGesture(args);
    return { gesture:played.gesture, duration_ms:played.durationMs };
  }
  if (call.name==='compose_animation'||call.name==='compose_expression') {
    const raw=args.spec;
    const expression=normalizeAnimation(Number.isFinite(args.duration_ms)&&raw&&typeof raw==='object'&&!Array.isArray(raw)
      ?{...raw,durationMs:clamp(Math.round(args.duration_ms),80,10000)}:raw);
    const name=args.save_as?expressionName(args.save_as):null;
    if(name&&Object.hasOwn(builtins,name)) throw new Error('Choose a name different from the built-in expressions.');
    if(name){
      saved.set(name,expression);
      try{localStorage.setItem('jaxels-preview-expressions',JSON.stringify([...saved].filter(([key])=>!Object.hasOwn(builtins,key))));}catch{}
    }
    showAnimation(expression);previewLease.show({duration:expression.durationMs});
    return { displayed:true,saved_as:name };
  }
  throw new Error('Try set_expression, perform_sequence, eye_gesture, compose_animation, list_expressions, set_timer, or os_morph.');
}

const examples={
  eyes:{name:'compose_animation',arguments:{spec:creativeExample}},
  sequence:{name:'perform_sequence',arguments:{steps:[{name:'confused',duration_ms:1300},{name:'curious',duration_ms:1100,gaze_x:.6},
    {name:'happy',duration_ms:1600,intensity:1.2}]}},
  gesture:{name:'eye_gesture',arguments:{gesture:'roll_eyes'}},
  morph:{name:'set_timer',arguments:{seconds:8}},
};
function showExample(name){ $('tool-json').value=JSON.stringify(examples[name],null,2);$('tool-result').textContent=''; }
$('example-eyes').onclick=()=>showExample('eyes');$('example-morph').onclick=()=>showExample('morph');
$('example-sequence').onclick=()=>showExample('sequence');$('example-gesture').onclick=()=>showExample('gesture');
$('verify-return').onclick=()=>{
  const output=$('tool-result');
  showExample('eyes');runTool(examples.eyes);output.dataset.error='false';
  output.textContent=`Playing. The eyes return to idle in ${(creativeExample.durationMs/1000).toFixed(1)} seconds.`;
};
$('tool-form').onsubmit=(event)=>{
  event.preventDefault();const output=$('tool-result');
  try{ output.textContent=JSON.stringify(runTool(JSON.parse($('tool-json').value)),null,2);output.dataset.error='false'; }
  catch(error){output.textContent=error.message;output.dataset.error='true';}
};
Object.defineProperty(window,'jaxelsMotion',{value:Object.freeze({ run:runTool, actions:Object.freeze([...toolNames]) })});
showExample('eyes');setStatus();requestAnimationFrame(update);
