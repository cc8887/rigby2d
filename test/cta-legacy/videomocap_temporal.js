/* Independent world-space motion controls: parent compensation, circular
 * impulses, occlusion recovery and media-time rate bounds. No video/CDN needed. */
"use strict";
const fs=require("fs"),path=require("path"),assert=require("assert");
global.window={CTA:{}};
for(const f of ["core","mesh","skin","videomocap"])eval(fs.readFileSync(path.join(__dirname,"../../public/cta-lab/js",f+".js"),"utf8"));
const {skin:SK,videomocap:VM}=window.CTA;
const META={width:1000,height:1000,landmarkConvention:"mediapipe"};
let pass=0,fail=0;
function test(name,run){try{run();pass++;console.log("PASS "+name)}catch(e){fail++;console.error("FAIL "+name+" :: "+e.stack)}}
function frame(upper,fore,visibility=1){
 const f=new Array(33).fill(null),point=(i,x,y,v=1)=>f[i]={x:x/1000,y:y/1000,visibility:v};
 point(23,420,330);point(24,440,330);point(11,402,220);point(12,458,220);
 point(13,370,258);point(15,352,312);point(25,412,402);point(27,406,484);
 point(26,448,402);point(28,454,484);
 const ex=458+50*Math.cos(upper),ey=220+50*Math.sin(upper);
 point(14,ex,ey,visibility);point(16,ex+57*Math.cos(fore),ey+57*Math.sin(fore),visibility);
 return f;
}
const angle=(clip,i,bone)=>{const fk=SK.computeWorld(clip.rows[i].d);return Math.atan2(fk.tips[bone].y-fk.joints[bone].y,fk.tips[bone].x-fk.joints[bone].x)};
const distance=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
function bake(frames,fps=30,options={}){return VM.bakeClip(frames,frames.map((_,i)=>i/fps),META,{fps,...options});}
test("parent rotation cannot add phase lag to a constant world forearm",()=>{
 const frames=Array.from({length:150},(_,i)=>frame(.8+Math.sin(i/30*12)*.7,1.1));
 const clip=bake(frames);
 for(let i=0;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),1.1)<1e-10,"frame "+i);
});
test("two isolated half-turn observations do not spin a stationary forearm",()=>{
 const expected=Math.PI-.04,frames=Array.from({length:90},(_,i)=>frame(.8,i===40||i===41?expected-Math.PI:expected));
 const clip=bake(frames);
 for(let i=0;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),expected)<1e-10,"frame "+i);
});
test("a genuine crossing of -pi/+pi takes the short arc",()=>{
 const frames=Array.from({length:100},(_,i)=>frame(.8,Math.PI-.2+i*.004));
 const clip=bake(frames);
 for(let i=1;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),angle(clip,i-1,"foreR"))<.02);
 for(let i=0;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),Math.PI)<.25);
});
test("a missing bone holds its world direction while the parent keeps moving",()=>{
 const frames=Array.from({length:90},(_,i)=>frame(.8+i*.01,.4,i>=30&&i<=40?.1:1));
 const clip=bake(frames);
 for(let i=30;i<=40;i++)assert.ok(distance(angle(clip,i,"foreR"),angle(clip,29,"foreR"))<1e-10);
});
test("a collapsed projection cannot invent a sustained forearm rotation",()=>{
 const frames=Array.from({length:90},(_,i)=>{
  const f=frame(.8,.4);
  if(i>=30&&i<=40){const e=f[14];f[16]={x:e.x,y:e.y+.0005,visibility:1};}
  return f;
 });
 const clip=bake(frames);
 for(let i=0;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),.4)<1e-10,"frame "+i);
});
test("reacquiring an occluded limb blends without a half-turn snap",()=>{
 const frames=Array.from({length:90},(_,i)=>frame(.8,i<41?-.1:Math.PI-.1,i>=30&&i<=40?.1:1));
 const clip=bake(frames);
 for(let i=1;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),angle(clip,i-1,"foreR"))<=Math.PI/5+1e-10);
 assert.ok(distance(angle(clip,60,"foreR"),Math.PI-.1)<1e-8);
});
test("angular speed limits use media seconds at both 30 and 60 Hz",()=>{
 for(const fps of [30,60]){
  const frames=Array.from({length:fps*2},(_,i)=>frame(.8,i<fps?.1:2.8));
  const clip=bake(frames,fps,{maxAngularSpeedDeg:360});
  for(let i=1;i<frames.length;i++)assert.ok(distance(angle(clip,i,"foreR"),angle(clip,i-1,"foreR"))<=2*Math.PI/fps+1e-10);
 }
});
test("smoothing retains bone lengths and input landmarks",()=>{
 const frames=Array.from({length:80},(_,i)=>frame(.8+Math.sin(i*.3),1+Math.cos(i*.4))),before=JSON.stringify(frames),clip=bake(frames);
 assert.equal(JSON.stringify(frames),before);
 for(const row of clip.rows){const fk=SK.computeWorld(row.d);for(const b of SK.BONES){const len=Math.hypot(fk.tips[b.n].x-fk.joints[b.n].x,fk.tips[b.n].y-fk.joints[b.n].y);assert.ok(Math.abs(len-SK.boneLen(b))<1e-10);}}
 assert.equal(clip.meta.scale,1);assert.deepEqual(clip.meta.H0,{x:430,y:330});
});
test("angular speed option rejects zero and nonfinite values",()=>{
 for(const v of [0,-1,Infinity,NaN])assert.throws(()=>bake([frame(.8,1),frame(.8,1)],30,{maxAngularSpeedDeg:v}),/maxAngularSpeedDeg/);
});
console.log("videomocap_temporal: "+pass+" pass / "+fail+" fail");process.exitCode=fail?1:0;
