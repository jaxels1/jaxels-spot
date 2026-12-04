import { clamp } from './eye-dsl.mjs';

const TAU=2*Math.PI;
const polar=(x,y,r,a)=>[x+r*Math.cos(a),y+r*Math.sin(a)];

export function paintEffects(ctx,effects,elapsed,dpr=1,reduced=false) {
  for(const fx of effects){
    const local=(elapsed-fx.startMs)/fx.durationMs;
    if(local<0||local>=1)continue;
    const envelope=Math.min(1,local*7,(1-local)*4);
    const {centerX:x,centerY:y,radius:r,count}=fx;
    const phase=reduced?0:(elapsed-fx.startMs)/1000*fx.speed;
    const angle=fx.angle*Math.PI/180;
    ctx.save();ctx.globalAlpha=fx.opacity*envelope;ctx.lineCap='round';ctx.lineJoin='round';ctx.lineWidth=fx.strokeWidth;
    ctx.strokeStyle=ctx.fillStyle=ctx.shadowColor=fx.color;ctx.shadowBlur=fx.glow*dpr;ctx.beginPath();
    if(fx.type==='ribbon'){
      const [a,b,c,d]=fx.points; const t=reduced?1:Math.min(1,local*2.8);
      const blend=(p,q)=>p.map((v,i)=>v+(q[i]-v)*t);
      const ab=blend(a,b),bc=blend(b,c),cd=blend(c,d),abc=blend(ab,bc),bcd=blend(bc,cd),tip=blend(abc,bcd);
      ctx.moveTo(...a);ctx.bezierCurveTo(...ab,...abc,...tip);ctx.stroke();
    } else if(['arc','ring','pulse_wave'].includes(fx.type)) {
      const size=fx.type==='pulse_wave'?r*(.38+.62*(reduced?.7:local)):r;
      const span=fx.type==='arc'?fx.sweep*Math.PI/180:TAU;
      ctx.arc(x,y,size,angle+phase*.25,angle+phase*.25+span,span<0);
      if(Math.abs(span)===TAU)ctx.closePath();ctx.stroke();
    } else if(fx.type==='streaks') {
      for(let i=0;i<count;i++){
        const shifted=((i*.617+phase*.56)%1+1)%1, s=fx.direction==='up'?-1:1;
        const cx=x+Math.sin(i*13.7)*r*.91,cy=y+s*(shifted*2-1)*r;
        ctx.moveTo(cx,cy);ctx.lineTo(cx-s*fx.length*.22,cy+s*fx.length*(.4+.6*(i%4)/3));
      }ctx.stroke();
    } else {
      for(let i=0;i<count;i++){
        const a=angle+i*TAU/count+phase, b=fx.type==='sparkles'?r*(.63+.37*Math.sin(i*17.13)**2):r;
        const [cx,cy]=polar(x,y,b,a), size=fx.strokeWidth/2*(fx.type==='sparkles'?.52+.48*Math.sin(i+phase*5)**2:1);
        ctx.moveTo(cx+size,cy);ctx.arc(cx,cy,clamp(size,.45,5),0,TAU);
      }ctx.fill();
    }
    ctx.restore();
  }
}
