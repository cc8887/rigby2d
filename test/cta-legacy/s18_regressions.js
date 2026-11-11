/* Regression oracles for the three S18 acceptance defects. No network/browser
 * is mocked as E2E here: real-video CDP acceptance lives in s18_e2e.js. */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
global.window = { CTA: {} };
for (const file of ["core", "mesh", "skin", "videomocap", "render", "stages"]) {
  eval(fs.readFileSync(path.join(__dirname, "../../public/cta-lab/js", file + ".js"), "utf8"));
}
const { skin: SK, mesh: ME, videomocap: VM, render: R, stages } = window.CTA;
const fixture = require("./fixtures/s18_e2e_regression.json");
const meta = { width: fixture.width, height: fixture.height, landmarkConvention: "mediapipe" };
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log("PASS " + name); }
  catch (error) { fail++; console.error("FAIL " + name + " :: " + error.stack); }
}
function bake(frame, options = {}, metadata = meta) {
  return VM.bakeClip(Array.from({length: 15}, () => frame), Array.from({length: 15}, (_, i) => i / 30), metadata, options);
}
const frame = fixture.frames[0].landmarks;
const clip = bake(frame), pose = clip.rows[0], fk = SK.computeWorld(pose.d, 0, 0);
const mesh = ME.triangulate({ splitParts: true }), binding = SK.buildBinding(mesh, 12, 200, 2);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
test("frontal MediaPipe input aligns anatomical sides once with the screen rig", () => {
  assert.equal(clip.meta.autoSwapLR, true);
  assert.equal(clip.meta.swapLR, false);
  assert.equal(clip.meta.effectiveSwapLR, true);
  assert.ok(Math.abs(pose.d.hip) < 0.1, "upright hips must not rotate by pi");
  for (const side of ["L", "R"]) {
    const wrist = fk.joints["hand" + side];
    assert.ok(wrist.x > fk.joints.armUpL.x && wrist.x < fk.joints.armUpR.x, "wrist stays in front of the torso");
    assert.ok(wrist.y > fk.joints.armUpL.y && wrist.y < fk.joints.hip.y, "wrist is in the abdominal region");
  }
});
test("both elbows project outwards and forearms project inwards", () => {
  assert.ok(fk.joints.foreL.x < fk.joints.armUpL.x);
  assert.ok(fk.joints.foreR.x > fk.joints.armUpR.x);
  assert.ok(fk.joints.handL.x > fk.joints.foreL.x);
  assert.ok(fk.joints.handR.x < fk.joints.foreR.x);
});
test("world limb directions match the normalized XY observations without depth reconstruction", () => {
  /* Compare to the original anatomical indices, independently of sideMap. */
  const pix = VM.toPixelFrame(frame, fixture.width, fixture.height, false);
  for (const [bone, start, end] of [["armUpL",12,14],["foreL",14,16],["armUpR",11,13],["foreR",13,15],
    ["thighL",24,26],["shankL",26,28],["thighR",23,25],["shankR",25,27]]) {
    const source = {x:pix[end].x-pix[start].x, y:pix[end].y-pix[start].y};
    const rig = {x:fk.tips[bone].x-fk.joints[bone].x, y:fk.tips[bone].y-fk.joints[bone].y};
    const cross = source.x * rig.y - source.y * rig.x;
    assert.ok(Math.abs(cross / (Math.hypot(source.x,source.y) * Math.hypot(rig.x,rig.y))) < 1e-12, bone);
    assert.ok(source.x * rig.x + source.y * rig.y > 0, bone + " points in the same direction");
  }
});
test("normalization preserves H0 and the uniform torso calibration scale", () => {
  const legacy = bake(frame, {}, {width:fixture.width, height:fixture.height});
  assert.deepEqual(clip.meta.H0, legacy.meta.H0);
  assert.equal(clip.meta.scale, legacy.meta.scale);
  const shifted = frame.map(p => p && {...p, x:p.x+0.01, y:p.y+0.02});
  const frames = [...Array(15).fill(frame), shifted];
  const moved = VM.bakeClip(frames, frames.map((_,i)=>i/30), meta);
  const previous = moved.rows[14], last = moved.rows[15];
  assert.ok(last.rx > previous.rx && last.ry > previous.ry, "root displacement retains its XY sign");
});
test("mirroring changes XY once and produces reflected screen-side chains", () => {
  const mirrored = bake(frame, {mirrorX:true});
  const mfk = SK.computeWorld(mirrored.rows[0].d, 0, 0);
  assert.equal(mirrored.meta.autoSwapLR, false);
  for (const side of ["L", "R"]) {
    const opposite = side === "L" ? "R" : "L";
    for (const name of ["armUp", "fore", "hand", "thigh", "shank"]) {
      assert.ok(Math.abs(mfk.joints[name+side].x + fk.joints[name+opposite].x - 860) < 1e-9, name);
      assert.ok(Math.abs(mfk.joints[name+side].y - fk.joints[name+opposite].y) < 1e-9, name);
    }
  }
});
test("the explicit swap override remains independent of automatic correspondence", () => {
  const swapped = bake(frame, {swapLR:true});
  assert.equal(swapped.meta.autoSwapLR, true);
  assert.equal(swapped.meta.effectiveSwapLR, false);
  const legacy = bake(frame, {}, {width:fixture.width,height:fixture.height});
  assert.deepEqual(swapped.rows.map(({d,...state})=>state), legacy.rows.map(({d,...state})=>state));
  for (let i = 0; i < swapped.rows.length; i++) {
    for (const n of VM.NORM_BONES) assert.ok(Math.abs(swapped.rows[i].d[n] - legacy.rows[i].d[n]) < 1e-12, n);
    for (const n of VM.SPRING_BONES) assert.equal(swapped.rows[i].d[n], legacy.rows[i].d[n]);
    assert.equal(swapped.rows[i].rx, legacy.rows[i].rx);
    assert.equal(swapped.rows[i].ry, legacy.rows[i].ry);
  }
});
test("rig-space synthetic input retains the original mirror/swap contract", () => {
  const synthetic = VM.synthFrame({d:{armUpR:-1.2,foreR:-0.6}}, {W:1280,H:720,S:1,cx:0,cy:0});
  const legacy = bake(synthetic, {mirrorX:true,swapLR:true}, {width:1280,height:720});
  assert.equal(legacy.meta.autoSwapLR, false);
  assert.ok(Math.abs(legacy.rows[0].d.armUpL-1.2)<1e-9);
  assert.ok(Math.abs(legacy.rows[0].d.foreL-0.6)<1e-9);
});
test("calibration handedness is invariant to camera roll and not reswapped mid-clip", () => {
  const transform = p => p && {...p, x:1-p.y*fixture.height/fixture.width, y:p.x*fixture.width/fixture.height};
  const rolled = bake(frame.map(transform));
  assert.equal(rolled.meta.autoSwapLR, true);
  const back = VM.applySideMap(frame, true);
  const frames = [...Array(15).fill(frame), ...Array(15).fill(back)];
  const turning = VM.bakeClip(frames, frames.map((_,i)=>i/30), meta);
  assert.equal(turning.meta.autoSwapLR, true);
  assert.equal(turning.meta.effectiveSwapLR, true);
  assert.ok(Math.abs(turning.rows[29].d.hip) > 1, "do not silently swap again when the subject turns");
});
test("side calibration ignores missing/low-confidence points and takes a robust median", () => {
  const flipped = VM.applySideMap(frame, true);
  const low = frame.map(p=>p&&({...p,visibility:0.1}));
  const frames = [low, ...Array(12).fill(frame), flipped, flipped];
  const calibrated = VM.bakeClip(frames, frames.map((_,i)=>i/30), meta);
  assert.equal(calibrated.meta.autoSwapLR, true);
});
test("z changes cannot change the 2D bake or mutate the input", () => {
  const original = JSON.stringify(frame);
  const depth = frame.map(p=>p&&({...p,z:-10000*(p.z||1)}));
  assert.deepEqual(bake(depth).rows, clip.rows);
  assert.equal(JSON.stringify(frame), original);
});
test("part meshes contain no triangles joining different sprite parts", () => {
  assert.equal(mesh.vertexParts.length, mesh.verts.length);
  const seen = new Set();
  for (const t of mesh.tris) {
    const owner = mesh.vertexParts[t[0]]; seen.add(owner);
    for (const i of t) assert.equal(mesh.vertexParts[i], owner);
  }
  for (const part of mesh.shapes) assert.ok(seen.has(part.name), part.name + " must retain visible triangles");
});
test("part weights never bind nearby hands to thighs, or legs to the torso/other leg", () => {
  const exceptions = {torso:["hip","spine","chest"], earL:["earL1","earL2"],earR:["earR1","earR2"],
    eyeL:["head"],eyeR:["head"],browL:["head"],browR:["head"],mouth:["head"],nose:["head"]};
  for (let i=0;i<mesh.verts.length;i++) {
    const name = mesh.vertexParts[i], allowed = exceptions[name] || [name];
    let sum = 0;
    for (let k=0;k<2;k++) {
      const index = binding.infl[i*2+k], w = binding.wts[i*2+k]; sum+=w;
      if (index>=0 && w>0) assert.ok(allowed.includes(SK.BONES[index].n), name+" -> "+SK.BONES[index].n);
    }
    assert.ok(Math.abs(sum-1)<1e-6, name);
  }
});
test("single-bone sprite vertices exactly follow their affine bone transform", () => {
  const out = mesh.verts.map(p=>({...p})); SK.lbs(mesh,binding,fk,out);
  for (let i=0;i<mesh.verts.length;i++) {
    const name = mesh.vertexParts[i]; if (!SK.BONE_IX[name] || name === "hip") continue;
    const expected = window.CTA.math.affineApply(fk.world[name], mesh.verts[i]);
    assert.ok(dist(out[i],expected)<1e-9, name);
  }
});
test("both recorded acceptance poses retain bone lengths and have zero severely stretched mesh edges", () => {
  for (const recorded of fixture.frames) {
    const r=bake(recorded.landmarks).rows[0], world=SK.computeWorld(r.d,0,0);
    const out=mesh.verts.map(p=>({...p}));SK.lbs(mesh,binding,world,out);
    for(const bone of SK.BONES) assert.ok(Math.abs(dist(world.joints[bone.n],world.tips[bone.n])-SK.boneLen(bone))<1e-9,bone.n);
    for(const t of mesh.tris) for(let k=0;k<3;k++) {
      const a=t[k],b=t[(k+1)%3],length=dist(out[a],out[b]);
      assert.ok(length<=60 || length/dist(mesh.verts[a],mesh.verts[b])<=3, "stretched triangle at frame "+recorded.index);
    }
  }
});
test("part topology is deterministic and the original mesh remains opt-in compatible", () => {
  const rebuilt=ME.triangulate({splitParts:true});
  assert.deepEqual(rebuilt.verts,mesh.verts);assert.deepEqual(rebuilt.tris,mesh.tris);
  assert.equal(ME.triangulate().vertexParts,undefined);
});
test("curve extrema and negative-only channels fit strictly inside the graph", () => {
  for(const values of [[-10.75,0,11.5],[-200,-100,-0.1],[30,50,100],[1e-8,2e-8]]) {
    const range=R.curveRange(values),ys=values.map(v=>R.curveY(v,range,584,70));
    assert.equal(range.min,Math.min(...values));assert.equal(range.max,Math.max(...values));
    for(const y of ys) assert.ok(y>514 && y<584);
    assert.ok(Math.abs(Math.max(...ys)-Math.min(...ys)-63)<1e-9);
  }
});
test("constant and empty curves use a finite centreline and truthful ranges", () => {
  for(const values of [[0,0,0],[-4,-4],[28,28],[]]) {
    const range=R.curveRange(values);
    assert.equal(range.min,values[0]||0);assert.equal(range.max,values[0]||0);
    assert.equal(R.curveY(values[0]||0,range,584,70),549);
  }
});
test("S18 actually draws independent adaptive foreR/rx paths and range labels", () => {
  const pipe = new SK.Pipeline();pipe.setMesh(mesh);pipe.setBinding(12,200,2);
  const rows=[-12,5,3,8,-7,11].map((v,i)=>({t:i/30,d:{foreR:v},rx:-200+i*70,ry:0,valid:true}));
  const custom={...clip,rows,frameCount:rows.length,duration:(rows.length-1)/30,segments:[{a:0,b:rows.length-1}]};
  pipe.vmocapDemo={fingerprint:"0/0/1/0.007",clip:custom,reduced:VM.reduceClip(custom,["rotate","rootX"]),frames:Array(rows.length).fill(frame)};
  SK.registerMotion("s18:demo",{sample:t=>VM.sampleClip(custom,t),duration:custom.duration});
  const paths=[],labels=[];let active;
  const ctx=new Proxy({}, {get(o,key) {
    if(key in o)return o[key];
    if(key==="measureText")return text=>({width:String(text).length*6});
    if(key==="beginPath")return ()=>{active={color:o.strokeStyle,points:[]};};
    if(key==="moveTo"||key==="lineTo")return (x,y)=>active?.points.push([x,y]);
    if(key==="stroke")return ()=>{if(active)paths.push(active);};
    if(key==="fillText")return text=>labels.push(String(text));
    return ()=>{};
  }});
  stages.stageConfig("s18",{vmocapLM:0}).build(ctx,0,pipe);
  for(const color of ["#00e5ff","#ff9f43"]) {
    const graph=paths.find(p=>p.color===color && p.points.length===rows.length);
    assert.ok(graph,"missing graph "+color);
    for(const [,y] of graph.points)assert.ok(y>514&&y<584);
    const ys=graph.points.map(p=>p[1]);assert.ok(Math.max(...ys)-Math.min(...ys)>60);
  }
  assert.ok(labels.some(t=>t.includes("foreR [-12.0, +11.0] rad · 自适应")));
  assert.ok(labels.some(t=>t.includes("rx [-200.0, +150.0] px · 自适应")));
  SK.unregisterMotion("s18:demo");
});
test("actual app wiring isolates S9/S18 sprites and formats all delegate states", () => {
  require("./static_app_harness")(({sandbox,elements,buttons,frame:tick})=>{
    let capturedMesh;
    const triangulate=sandbox.CTA.mesh.triangulate;
    sandbox.CTA.mesh.triangulate=function(options){capturedMesh=triangulate(options);return capturedMesh;};
    buttons.find(b=>b.dataset.id==="s18").onclick();tick();assert.ok(capturedMesh.vertexParts);
    const handRadius = Math.max(...capturedMesh.verts.filter((v,i)=>capturedMesh.vertexParts[i]==="handL").map(v=>Math.hypot(v.x-346,v.y-332)));
    assert.ok(handRadius<=14, "the 13px hand sprite must not be filled as its expanded mask");
    buttons.find(b=>b.dataset.id==="s9").onclick();tick();assert.ok(capturedMesh.vertexParts);
    buttons.find(b=>b.dataset.id==="s4").onclick();tick();assert.equal(capturedMesh.vertexParts,undefined);
    const children=elements.get("transport").children;
    const input=children.find(e=>e.id==="vmFileInput"),status=children.find(e=>e.id==="vmStatus");
    const samples=[];
    sandbox.CTA.vmvideo.createSession=hooks=>({isDisposed:()=>false,cancel(){},getState:()=>({delegate:"GPU"}),
      openFile(){
        for(const delegate of [null,undefined,"GPU","CPU"]){hooks.onUpdate({phase:"decoding",progress:0.5,delegate});samples.push(status.textContent);}
        hooks.onUpdate({phase:"done",frameCount:1699,delegate:"GPU"});samples.push(status.textContent);
        return Promise.resolve({frameCount:1699});
      }});
    input.files=[{name:"test.mp4"}];input.onchange();
    assert.deepEqual(samples,["逐帧检测 50% (初始化…)","逐帧检测 50% (初始化…)","逐帧检测 50% (GPU)","逐帧检测 50% (CPU)","视频动作就绪 1699f · GPU"]);
  });
});
console.log("\ns18_regressions: " + pass + " pass / " + fail + " fail");
process.exitCode = fail ? 1 : 0;
