"use strict";
function pose(offset={x:0,y:0,z:0}) {
  const f=Array.from({length:33},()=>({x:0,y:1.5,z:0,visibility:.99}));
  const put=(i,x,y,z)=>{f[i]={x,y,z,visibility:.99};};
  put(0,0,1.62,0);put(11,-.2,1.4,0);put(12,.2,1.4,0);
  put(13,-.32,1.15,.02);put(14,.32,1.15,.02);put(15,-.36,.95,0);put(16,.36,.95,0);
  for(const [s,ids]of [[-1,[23,25,27,29,31]],[1,[24,26,28,30,32]]]){
    const [h,k,a,heel,toe]=ids;put(h,s*.1,.9,0);put(k,s*.1,.48,.12);put(a,s*.1,.08,0);put(heel,s*.1,0,-.08);put(toe,s*.1,0,.16);
  }
  return f.map(p=>({...p,x:p.x+offset.x,y:p.y+offset.y,z:p.z+offset.z}));
}
function clip(count=90,fn=()=>({x:0,y:0,z:0}),fps=30) {
  return {frames:Array.from({length:count},(_,i)=>pose(fn(i,i/fps))),times:Array.from({length:count},(_,i)=>i/fps),meta:{space:'world',units:'m',upAxis:'y',source:'analytic 3D fixture'}};
}
const labels=(count,L='flat',R='flat')=>Array.from({length:count},()=>({L,R}));
module.exports={pose,clip,labels};
