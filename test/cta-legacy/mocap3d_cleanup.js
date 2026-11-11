"use strict";
const assert=require('assert'),path=require('path');global.window={CTA:{}};
require('../../public/cta-lab/js/mocap3d.js');const C=window.CTA.mocap3d,{pose,clip,labels}=require('./helpers/mocap3d_fixture');
let pass=0,fail=0;const test=(name,fn)=>{try{fn();pass++;console.log('PASS '+name)}catch(e){fail++;console.error('FAIL '+name+' :: '+e.stack)}};
const close=(a,b,t=1e-8)=>assert(Math.abs(a-b)<=t,`${a} != ${b}`);
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const solve=(c,o={})=>C.cleanClip(c,{groundY:0,...o});
test('a stationary world-space stance remains unchanged',()=>{
 const c=clip(),r=solve(c);assert.equal(r.summary.mode,'world-contact');assert(r.summary.after.contactSamples>0);
 for(let i=0;i<c.frames.length;i++)for(const j of [23,24,25,26,27,28,29,30,31,32])close(dist(r.frames[i][j],c.frames[i][j]),0,2e-6);
});
test('planted feet remove world drift and penetration without stretching legs',()=>{
 const c=clip(120,(i,t)=>({x:t*.025,y:-.03+.012*Math.sin(t*2),z:t*.015})),r=solve(c,{contacts:labels(120)});
 assert(r.summary.before.maxPenetration>.025);assert(r.summary.before.maxFootAnchorErrorXZ>.04);
 assert(r.summary.after.maxPenetration<1e-8);assert(r.summary.after.maxContactFloating<1e-8);assert(r.summary.after.maxFootAnchorErrorXZ<1e-8);assert(r.summary.after.maxLegLengthError<1e-8);
 for(const j of [29,30,31,32])for(const f of r.frames)close(dist(f[j],r.frames[0][j]),0);
});
test('small stance floating is solved with pelvis and leg constraints',()=>{
 const r=solve(clip(60,()=>({x:0,y:.04,z:0})));assert(r.summary.before.maxContactFloating>.039);assert(r.summary.after.maxContactFloating<1e-8);
});
test('a single-frame 3D ankle impulse is rejected',()=>{
 const c=clip();c.frames[40][27].z+=.7;const r=solve(c);assert(r.flags[40].outliers.includes(27));assert(dist(r.frames[40][27],r.frames[39][27])<1e-5);
});
test('short visibility gaps interpolate, long and unbounded gaps stay missing',()=>{
 const c=clip();for(let i=12;i<15;i++)c.frames[i][29]=null;for(let i=30;i<45;i++)c.frames[i][31]=null;c.frames[0][27]=null;c.frames[89][28]=null;
 const r=solve(c);assert(r.frames[13][29]);assert(r.flags[13].interpolated.includes(29));assert.equal(r.frames[36][31],null);assert.equal(r.frames[0][27],null);assert.equal(r.frames[89][28],null);
});
test('NaN and low-confidence points cannot become valid observations',()=>{
 const c=clip();c.frames[10][29].x=NaN;c.frames[11][29].visibility=.1;
 const r=solve(c);assert(r.flags[10].interpolated.includes(29));assert(r.flags[11].interpolated.includes(29));assert(r.frames.every(f=>f.every(p=>!p||[p.x,p.y,p.z].every(Number.isFinite))));
});
test('jumping keeps the full world root trajectory and clears foot locks',()=>{
 const c=clip(100,(i)=>({x:0,y:i>=30&&i<=60?.35*Math.sin((i-30)/30*Math.PI):0,z:0}));const contact=labels(100);for(let i=30;i<=60;i++)contact[i]={L:'none',R:'none'};
 const r=solve(c,{contacts:contact});close(r.frames[45][23].y,c.frames[45][23].y);assert(r.frames[45][31].y>.34);assert.equal(r.contacts.L.toe[45],false);
 for(let i=31;i<60;i++)close(r.rootCorrections[i].y,0,1e-8);
});
test('automatic detection releases elevated swing feet',()=>{
 const c=clip(100,i=>({x:0,y:i>=30&&i<=60?.3:0,z:0})),r=solve(c);assert.equal(r.contacts.L.toe[45],false);assert.equal(r.contacts.R.heel[45],false);assert(r.frames[45][31].y>.29);
});
test('toe pivots retain heel lift and lock the planted toe',()=>{
 const c=clip(60,(i,t)=>({x:t*.02,y:0,z:0}));for(const f of c.frames){f[29].y=.07;f[27].y=.12;}
 const r=solve(c,{contacts:labels(60,'toe','flat')});for(const f of r.frames){close(f[31].y,0);assert(f[29].y>.069)}assert(r.summary.after.maxFootAnchorErrorXZ<1e-8);
});
test('a toe pivot resolves heel penetration by rotating, without lifting the toe',()=>{
 const c=clip(30);for(const f of c.frames)f[29].y=-.05;const r=solve(c,{contacts:labels(30,'toe','flat'),smoothRadiusSec:0});
 close(r.frames[15][31].y,0);assert(r.frames[15][29].y>=-1e-8);close(dist(r.frames[15][29],r.frames[15][31]),dist(c.frames[15][29],c.frames[15][31]));
});
test('a fast intentional slide is not automatically locked',()=>{
 const c=clip(90,(i,t)=>({x:t*.8,y:0,z:0})),r=solve(c);assert(r.contactSegments.length===0);assert(r.frames[80][31].x>2);
});
test('a sole offset is applied to contact markers, not to the ankle',()=>{
 const c=clip(60,()=>({x:0,y:.025,z:0})),r=solve(c,{soleOffset:.025});close(r.frames[30][29].y,.025);close(r.frames[30][27].y,.105,1e-5);
});
test('hip-relative SDK coordinates are axis-converted but never grounded',()=>{
 const raw=clip(60).frames.map(f=>f.map(p=>({...p,y:-p.y,z:-p.z})));const input=C.fromMediaPipe(raw,Array.from({length:60},(_,i)=>i/30),{source:'SDK'}),r=C.cleanClip(input);
 assert.equal(r.summary.mode,'pose-only');assert.equal(r.summary.after.maxPenetration,null);assert.equal(r.contactSegments.length,0);assert(r.rootCorrections.every(p=>dist(p,{x:0,y:0,z:0})===0));close(input.frames[0][27].y,.08);
 assert.throws(()=>C.cleanClip(input,{groundY:0}),/world-space/);
});
test('a missing z cannot be silently reconstructed from normalized XY',()=>{
 const r=C.fromMediaPipe([[...Array(33)].map(()=>({x:.5,y:.5}))],[0]);assert(r.frames[0].every(p=>p===null));
});
test('cleanup preserves the input and unrelated point metadata',()=>{
 const c=clip();c.frames[40][27].tag='source';const before=JSON.stringify(c);const r=solve(c);assert.equal(JSON.stringify(c),before);assert.equal(r.frames[40][27].tag,'source');assert.notStrictEqual(r.frames[0][0],c.frames[0][0]);
});
test('invalid units, time order, ground and contact labels are rejected',()=>{
 const c=clip();assert.throws(()=>C.cleanClip(c),/groundY/);assert.throws(()=>solve({...c,meta:{...c.meta,units:'px'}}),/meta/);assert.throws(()=>solve({...c,times:c.times.map(()=>0)}),/increase/);assert.throws(()=>solve(c,{contacts:labels(1)}),/per frame/);assert.throws(()=>solve(c,{contacts:labels(90,'maybe')}),/label/);assert.throws(()=>solve(c,{smoothRadiusSec:-1}),/range/);
});
test('analytic 3D two-bone IK preserves lengths for 200 reachable targets',()=>{
 let bend;for(let i=0;i<200;i++){const H={x:0,y:1,z:0},K={x:0,y:.55,z:.2},A={x:.18*Math.sin(i),y:.35+.12*Math.sin(i*.3),z:.15*Math.cos(i)};const r=C.solveTwoBone(H,K,A,.45,.43,bend);close(dist(H,r.knee),.45);close(dist(r.knee,r.ankle),.43);close(dist(r.ankle,A),0);bend=r.bend;}
});
test('unreachable targets clamp with exact lengths and are reported',()=>{
 const r=C.solveTwoBone({x:0,y:1,z:0},{x:0,y:.5,z:.1},{x:0,y:-2,z:0},.4,.4);assert(r.unreachable);close(dist({x:0,y:1,z:0},r.knee),.4);close(dist(r.knee,r.ankle),.4);
});
test('capture discontinuities split contacts and do not bridge long time gaps',()=>{
 const c=clip(60);c.times=c.times.map((t,i)=>t+(i>=30?5:0));const r=solve(c);assert(r.contactSegments.every(s=>!(s.a<30&&s.b>=30)));
});
test('30 and 60 fps use the same metre/second contact criteria',()=>{
 for(const fps of [30,60]){const c=clip(fps*2,(i,t)=>({x:t*.04,y:-.02,z:0}),fps),r=solve(c);assert(r.summary.after.contactSamples>fps);assert(r.summary.after.maxPenetration<1e-8);assert(r.summary.after.maxFootAnchorErrorXZ<1e-8);}
});
test('a long missing toe stays missing while the visible heel can still plant',()=>{
 const c=clip(90,()=>({x:0,y:-.03,z:0}));for(let i=20;i<60;i++)c.frames[i][31]=null;
 const r=solve(c,{contacts:labels(90,'heel','flat')});assert.equal(r.frames[40][31],null);close(r.frames[40][29].y,0);assert(r.summary.after.maxFootAnchorErrorXZ<1e-8);
});
test('root correction changes continuously through a flight interval',()=>{
 const c=clip(120,(i,t)=>({x:t*.025,y:i>40&&i<80?.3*Math.sin((i-40)/40*Math.PI):0,z:0})),contact=labels(120);
 for(let i=40;i<=80;i++)contact[i]={L:'none',R:'none'};
 const r=solve(c,{contacts:contact});let max=0;for(let i=1;i<120;i++)max=Math.max(max,dist(r.rootCorrections[i],r.rootCorrections[i-1]));
 assert(max<.004,'root correction must not reset abruptly at takeoff: '+max);assert(r.frames[60][31].y>.29);
});
test('impossible constraints respect root limits and expose their residual',()=>{
 const r=solve(clip(60,()=>({x:0,y:.8,z:0})),{contacts:labels(60),maxRootCorrection:.2});
 assert(r.summary.unreachableFrames>0);assert(r.summary.after.maxContactFloating>.3);assert(r.rootCorrections.every(p=>Math.hypot(p.x,p.y,p.z)<=.200000001));assert(r.summary.after.maxLegLengthError<1e-8);
});
test('exported footprint positions match the actual core planted points',()=>{
 const r=solve(clip(90,(i,t)=>({x:t*.02,y:-.04,z:t*.01})),{contacts:labels(90)});
 for(let i=0;i<90;i++)for(const [s,heel,toe]of [['L',29,31],['R',30,32]])for(const [name,j]of [['heel',heel],['toe',toe]])close(dist(r.frames[i][j],r.footprints[s][name][i]),0);
});
test('near-straight knees keep their bend side despite tiny alternating noise',()=>{
 let previous;for(let i=0;i<50;i++){const H={x:0,y:1,z:0},K={x:0,y:.6,z:i%2?-.001:.001},A={x:0,y:.21,z:0};const r=C.solveTwoBone(H,K,A,.4,.4,previous);assert(r.knee.z>0);previous=r.bend;}
});
test('invalid confidence values are missing data rather than trusted positions',()=>{
 const c=clip();c.frames[40][29].visibility=Infinity;c.frames[41][29].presence=1.5;const r=solve(c);assert(r.flags[40].interpolated.includes(29));assert(r.flags[41].interpolated.includes(29));
});
test('provided world roots are attached explicitly without reusing image XY',()=>{
 const c=clip(60);c.meta.space='hip-relative';const before=JSON.stringify(c),roots=c.times.map(t=>({x:t*.02,y:.9,z:0}));roots[20]=null;
 const world=C.attachRootTrajectory(c,roots);assert.equal(world.meta.space,'world');assert.equal(world.meta.rootTrajectory,'provided');close(world.frames[30][31].y,0);close(world.frames[30][31].x,-.08);assert(world.frames[20].every(p=>p===null));assert.equal(JSON.stringify(c),before);
 assert.throws(()=>C.attachRootTrajectory(c,roots.slice(1)),/per frame/);assert.throws(()=>C.attachRootTrajectory(c,roots.map(()=>({x:NaN,y:0,z:0}))),/finite/);
});
console.log(`TOTAL ${pass+fail} | PASS ${pass} | FAIL ${fail}`);process.exitCode=fail?1:0;
