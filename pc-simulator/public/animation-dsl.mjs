import { normalizeExpression, clamp, builtins } from './eye-dsl.mjs';

export const MAX_ANIMATION_MS = 10000;
export const effectKinds = ['ribbon', 'arc', 'ring', 'pulse_wave', 'orbit', 'sparkles', 'streaks'];
const numeric = (v, fallback, min, max) => clamp(typeof v === 'number' && Number.isFinite(v) ? v : fallback,min,max);
const object = (v) => Boolean(v && typeof v==='object' && !Array.isArray(v));
const coord = (v) => numeric(v,240,30,450);
const samplePoint = (p) => {
  if (!Array.isArray(p) || p.length!==2 || p.some((n)=>typeof n!=='number'||!Number.isFinite(n))) throw new Error('Ribbon points are [x, y] pairs.');
  return [coord(p[0]),coord(p[1])];
};

export function normalizeAnimation(spec) {
  if(!object(spec))throw new Error('An animation needs a JSON object.');
  if(spec.effects!==undefined&&(!Array.isArray(spec.effects)||spec.effects.length>8))throw new Error('An animation can have up to eight effects.');
  const effects=(spec.effects||[]).map((effect)=>{
    if(!object(effect)||!effectKinds.includes(effect.type))throw new Error('Unknown animation effect.');
    const startMs=Math.round(numeric(effect.startMs,0,0,MAX_ANIMATION_MS-80));
    const durationMs=Math.round(numeric(effect.durationMs,900,80,MAX_ANIMATION_MS-startMs));
    const tint=effect.color??'#8feaff';
    if(typeof tint!=='string'||!/^#[0-9a-f]{6}$/i.test(tint))throw new Error('An effect color must use #RRGGBB.');
    const result={type:effect.type,startMs,durationMs,color:tint,strokeWidth:numeric(effect.strokeWidth,6,1,10),
      glow:numeric(effect.glow,4,0,12),radius:numeric(effect.radius,170,12,201),opacity:numeric(effect.opacity,.86,.05,1),
      centerX:coord(effect.centerX),centerY:coord(effect.centerY),count:Math.round(numeric(effect.count,8,1,24)),
      angle:numeric(effect.angle,-90,-360,360),sweep:numeric(effect.sweep,155,-360,360),speed:numeric(effect.speed,1,-5,5),
      length:numeric(effect.length,32,5,83),direction:effect.direction==='up'?'up':'down'};
    if(effect.type==='ribbon') {
      if(!Array.isArray(effect.points)||effect.points.length!==4)throw new Error('A Bézier ribbon needs four control points.');
      result.points=effect.points.map(samplePoint);
    }
    return result;
  });
  const hasEyes=['keyframes','leftEye','rightEye'].some((key)=>Object.hasOwn(spec,key));
  if(!hasEyes&&!effects.length)throw new Error('Add eye geometry, keyframes, or a vector effect.');
  const pose=hasEyes?normalizeExpression(spec):builtins.neutral;
  let budget=MAX_ANIMATION_MS;
  const keyframes=pose.keyframes?pose.keyframes.flatMap((frame)=>{
    if(budget<80)return [];
    const durationMs=Math.min(budget,frame.durationMs);budget-=durationMs;
    return [{...frame,durationMs}];
  }):null;
  const eyeTime=keyframes?keyframes.reduce((sum,frame)=>sum+frame.durationMs,0):0;
  const effectTime=Math.max(0,...effects.map((e)=>e.startMs+e.durationMs));
  const durationMs=Math.round(numeric(spec.durationMs,Math.max(eyeTime,effectTime,3800),80,MAX_ANIMATION_MS));
  return { ...(keyframes?{keyframes}:{leftEye:pose.leftEye,rightEye:pose.rightEye}), loop:spec.loop===true, effects, durationMs };
}

export function animationAt(spec,elapsed) {
  const time=Math.max(0,elapsed);
  const active=time<spec.durationMs;
  const eyeTime=spec.keyframes?.reduce((sum,k)=>sum+k.durationMs,0)||spec.durationMs;
  const sampleTime=Math.min(time,spec.durationMs-1);
  let at=spec.loop?sampleTime%eyeTime:Math.min(sampleTime,eyeTime-1), pose=spec, mood;
  if(spec.keyframes)for(const frame of spec.keyframes){pose=frame.expression;mood=frame.mood;if(at<frame.durationMs)break;at-=frame.durationMs;}
  // frameAge restarts with each keyframe, so a borrowed mood replays its entry motion.
  return {pose,mood,frameAge:spec.keyframes?at:time,effectTime:active&&spec.loop?time%Math.max(eyeTime,...spec.effects.map((e)=>e.startMs+e.durationMs)):time,effects:active?spec.effects:[]};
}

export const creativeExample=normalizeAnimation({durationMs:4200,keyframes:[
  {durationMs:650,expression:{leftEye:{shape:'superellipse',height:70,topLidCut:.26,gazeX:-25,color:'#83e9ff'},rightEye:{shape:'superellipse',height:109,gazeX:-25,color:'#83e9ff'}}},
  {durationMs:650,expression:{leftEye:{shape:'circle',height:93,gazeY:-28,color:'#96f6ff'},rightEye:{shape:'circle',height:93,gazeY:-28,color:'#96f6ff'}}},
  {durationMs:1450,expression:{leftEye:{shape:'crescent',height:92,rotationDeg:-17,color:'#c9aeff'},rightEye:{shape:'star',height:86,color:'#7bfff0',animation:'pulse'}}},
  {durationMs:850,expression:{leftEye:{shape:'arc',height:46,color:'#96fff1'},rightEye:{shape:'arc',height:46,color:'#96fff1'}}},
],effects:[{type:'ribbon',startMs:720,durationMs:1400,color:'#ac9bff',strokeWidth:5,points:[[97,279],[54,123],[236,34],[389,136]]},
  {type:'orbit',startMs:1000,durationMs:2350,count:10,radius:174,color:'#7eeeff',strokeWidth:3,speed:1.34},
  {type:'pulse_wave',startMs:2550,durationMs:1150,color:'#70f2ce',strokeWidth:4,radius:168}]});
