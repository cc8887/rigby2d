// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readMocap,bakeMocap,suggestMocapMapping,suggestMocapMirror,projectMocap,mocapScale} from '../src/extensions/cta/mocap.js';
import {Pose} from '../src/core/pose.js';
import {Skeleton} from '../src/core/model.js';
import {readSkeletonJson,writeSkeletonJson} from '../src/core/interop.js';
import {mocapFixture} from './mocap-fixture.js';
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const xy=(p,i)=>p.world[i].apply([0,0]);

test('cleaned world motion becomes native editable keys without mutating inputs',()=>{
  const {sk,data}=mocapFixture(),snap=sk.toSnapshot(),json=JSON.stringify(data),motion=readMocap(data);
  const result=bakeMocap(sk,motion);
  assert.equal(sk.toSnapshot(),snap);assert.equal(JSON.stringify(data),json);assert.equal(result.animation.duration,29/30);
  assert.equal(result.animation.bones.length,15);assert.equal(result.report.frames,30);near(result.scale,100);
  assert.equal(result.report.unreachableSamples,0);assert(result.report.maxContactError<1e-5);assert(result.report.maxBoneLengthChange<1e-6);
  assert(!result.animation.boneTimeline(0),'scene root is not the pelvis');
});
test('fixed support footprints survive moving source roots and different target leg lengths',()=>{
  const {sk,data}=mocapFixture(60);
  for(let i=0;i<60;i++)for(const p of data.world[i])p[0]+=i*.0005;
  sk.bones[11].setup.x*=.97;sk.bones[14].setup.x*=.97;
  const r=bakeMocap(sk,readMocap(data),{scale:98});
  assert.equal(r.report.unreachableSamples,0);assert(r.report.maxContactError<1e-5);assert(r.report.maxContactSlip<1e-5);
  for(const name of ['footL','footR']) {
    const i=sk.boneIndex(name),contacts=r.poses.map(p=>{
      const a=xy(p,i),b=p.world[i].apply([sk.bones[i].length,0]);return a[1]<b[1]?a:b;
    });
    for(const p of contacts){near(p[0],contacts[0][0]);near(p[1],r.ground);}
  }
});
test('airborne intervals retain root rise and release both footprint locks',()=>{
  const {sk,data}=mocapFixture(50);
  for(let f=15;f<35;f++) {data.active[f]=[false,false];for(const p of data.world[f])p[1]+=.3;}
  const r=bakeMocap(sk,readMocap(data));
  const pelvis=sk.boneIndex('hip');near(xy(r.poses[25],pelvis)[1],130+r.report.rootHeightOffset);
  near(xy(r.poses[25],pelvis)[1]-xy(r.poses[0],pelvis)[1],30,.05);
  assert.equal(r.report.contactSamples,60);assert(xy(r.poses[25],sk.boneIndex('footL'))[1]>30);
});
test('contact-free motion preserves horizontal root travel instead of recentering every frame',()=>{
  const {sk,data}=mocapFixture(10);data.active.forEach(a=>a.fill(false));
  data.world.forEach((f,i)=>f.forEach(p=>p[0]+=i*.01));
  const r=bakeMocap(sk,readMocap(data));near(xy(r.poses[9],sk.boneIndex('hip'))[0]-xy(r.poses[0],sk.boneIndex('hip'))[0],9);
});
test('unreachable foot goals report residual and keep bone lengths',()=>{
  const {sk,data}=mocapFixture();data.world.forEach(f=>{f[7][0]=-3;f[10][0]=-3.05;});
  const r=bakeMocap(sk,readMocap(data),{scale:100});
  assert(r.report.unreachableSamples>0);assert(r.report.maxContactError>50);assert(r.report.maxBoneLengthChange<1e-5);
});
test('animation save/reopen and ordinary Pose playback reproduce preview poses',()=>{
  const {sk,data}=mocapFixture(12);data.world.forEach((f,i)=>{f[18][0]-=i*.005;});
  const r=bakeMocap(sk,readMocap(data),{add:true});
  assert.equal(sk.validate(),null);
  const reopened=Skeleton.fromJson(sk.toJson());
  for(let f=0;f<12;f++) {
    const p=new Pose(reopened);p.apply(reopened,reopened.animations[0],f/30,1);p.updateWorld(reopened);
    for(let i=0;i<sk.bones.length;i++)for(const c of [0,1])near(xy(p,i)[c],xy(r.poses[f],i)[c]);
  }
  const out=writeSkeletonJson(sk,'3.8'),round=readSkeletonJson(out.json??out);
  assert.equal(round.skeleton.validate(),null);assert.equal(round.skeleton.animations.length,1);
  assert.equal(round.skeleton.animations[0].extra.mocap.schema,'rigby-mocap3d/1');
});
test('duplicate names create a new animation; failure is atomic even with add:true',()=>{
  const {sk,data}=mocapFixture(),m=readMocap(data);bakeMocap(sk,m,{add:true});
  const r=bakeMocap(sk,m,{add:true});assert.notEqual(r.animation.name,sk.animations[0].name);
  const snap=sk.toSnapshot(),mapping=suggestMocapMapping(sk);mapping.footL=mapping.shankL;
  assert.throws(()=>bakeMocap(sk,m,{mapping,add:true}),/多个/);assert.equal(sk.toSnapshot(),snap);
});
test('source clock and ground are explicit; yaw and mirror use a fixed shared origin',()=>{
  const {data}=mocapFixture(2);data.times=[3,3.1];data.world[1][0]=[1,2,2];
  const m=readMocap(data);near(m.times[1],.1);const p=projectMocap(m,{yawDegrees:90});near(p[1][0][0],2);near(p[1][0][1],2);
  near(projectMocap(m,{yawDegrees:90,mirror:true})[1][0][0],-2);
});
test('actual comparison export format is accepted without classifying raw SDK data as world',()=>{
  const {data}=mocapFixture();const {schema,units,upAxis,space,...raw}=data;
  raw.model='after';raw.sole=raw.world.map(f=>[f[10],f[10],f[11],f[11]]);
  assert.equal(readMocap(raw).legacy,true);
  assert.throws(()=>readMocap({schemaVersion:1,cleaned:{meta:{space:'hip-relative'}}}),/髋部相对/);
  assert.throws(()=>readMocap({...data,space:'hip-relative'}),/世界坐标/);
});
test('invalid geometry, clocks, labels, skeletons, mapping and numerical options are rejected',()=>{
  const {sk,data}=mocapFixture();
  for(const input of [{...data,units:'px'},{...data,parents:[]},{...data,times:Array(30).fill(0)},
    {...data,active:[[true,0]]},{...data,world:[Array(22).fill([NaN,0,0])]},
    {...data,sole:[]},{...data,groundY:Infinity}])assert.throws(()=>readMocap(input));
  const m=readMocap(data);for(const scale of [0,-1,NaN,Infinity])assert.throws(()=>bakeMocap(sk,m,{scale}));
  assert.throws(()=>bakeMocap(sk,m,{yawDegrees:NaN}));
  assert.throws(()=>bakeMocap(sk,m,{mapping:{pelvis:0}}),/至少/);
  assert.throws(()=>bakeMocap(sk,m,{mapping:{...suggestMocapMapping(sk),pelvis:null}}),/髋骨/);
});
test('mapped IK chains are disabled in this animation only and replay equals the preview',()=>{
  const {sk,data}=mocapFixture(2);
  sk.ik.push({name:'leg',order:0,bones:[10,11],target:0,mix:1,softness:0,bendPositive:true,compress:false,stretch:false,uniform:false});
  const r=bakeMocap(sk,readMocap(data));assert.equal(sk.ik[0].mix,1);assert.equal(r.animation.ik[0].keys[0].value.mix,0);
  const p=new Pose(sk);p.apply(sk,r.animation,0,1);p.updateWorld(sk);
  for(let i=0;i<sk.bones.length;i++)for(const c of [0,1])near(xy(p,i)[c],xy(r.poses[0],i)[c]);
});
test('unsupported leg chains require explicit pose-only import, never claim contact success',()=>{
  const {sk,data}=mocapFixture();sk.bones[11].setup.y=2;
  assert.throws(()=>bakeMocap(sk,readMocap(data)),/本地/);
  assert.equal(bakeMocap(sk,readMocap(data),{keepContacts:false}).report.contactSamples,0);
});
test('ambiguous aliases do not silently map a scene root to the pelvis',()=>{
  const {sk,data}=mocapFixture();sk.bones[1].name='unknown';
  assert.equal(suggestMocapMapping(sk).pelvis,null);near(mocapScale(sk,readMocap(data)),100);
});

test('long timestamp gaps restart footprints rather than pinning across missing motion',()=>{
  const {sk,data}=mocapFixture(20);data.times=Array.from({length:20},(_,i)=>i/30+(i>=10?3:0));
  for(let i=10;i<20;i++)for(const p of data.world[i])p[0]+=.3;
  const r=bakeMocap(sk,readMocap(data));
  assert.equal(r.animation.extra.mocap.footprints.length,4);assert.equal(r.report.unreachableSamples,0);
  assert(r.report.maxContactSlip<1e-5);
});
test('a rotated scene parent stays unchanged and pelvis tracks are in its local frame',()=>{
  const {sk,data}=mocapFixture(5);sk.bones[0].setup.rotation=30;sk.bones[0].setup.x=50;
  const root=JSON.stringify(sk.bones[0]);data.active.forEach(a=>a.fill(false));
  data.world.forEach((f,i)=>f.forEach(p=>p[0]+=i*.01));
  const r=bakeMocap(sk,readMocap(data),{scale:100,keepContacts:false,add:true});
  assert.equal(JSON.stringify(sk.bones[0]),root);assert(!r.animation.boneTimeline(0));
  const i=sk.boneIndex('hip'),p=new Pose(sk);p.apply(sk,r.animation,4/30,1);p.updateWorld(sk);
  near(xy(p,i)[0]-xy(r.poses[0],i)[0],4);
  near(xy(p,i)[1],xy(r.poses[4],i)[1]);
});
test('rotation keys cross the circular boundary along the short arc',()=>{
  const {sk,data}=mocapFixture(2);data.active.forEach(a=>a.fill(false));
  [179,-179].forEach((angle,f)=>{const a=angle*Math.PI/180,e=data.world[f][18];data.world[f][20]=[e[0]+.3*Math.cos(a),e[1]+.3*Math.sin(a),0];});
  const r=bakeMocap(sk,readMocap(data),{keepContacts:false});
  const keys=r.animation.boneTimeline(sk.boneIndex('foreL')).rotate;near(Math.abs(keys[1].value-keys[0].value),2);
});
test('missing contacts are disclosed, unrelated hierarchies are rejected before mutation',()=>{
  const {sk,data}=mocapFixture();delete data.active;
  const r=bakeMocap(sk,readMocap(data));assert.equal(r.report.contactSamples,0);assert(r.report.warnings.some(w=>w.includes('没有接触')));
  const snapshot=sk.toSnapshot();sk.bones[6].parent=0;
  assert.throws(()=>bakeMocap(sk,readMocap(data),{add:true}),/子层级/);assert.equal(sk.animations.length,0);
  sk.bones[6].parent=3;assert.equal(sk.toSnapshot(),snapshot);
});

test('initial view reflection aligns labelled attachments and remains explicitly overridable',()=>{
  const {sk,data}=mocapFixture(2);data.first_root_rotation=[[-1,0,0],[0,1,0],[0,0,-1]];
  const motion=readMocap(data);assert.equal(suggestMocapMirror(sk,motion),true);
  assert.equal(bakeMocap(sk,motion).animation.extra.mocap.mirror,true);
  assert.equal(bakeMocap(sk,motion,{mirror:false}).animation.extra.mocap.mirror,false);
});

test('a penetrating swing foot is lifted without creating a footprint or changing its X',()=>{
  const {sk,data}=mocapFixture(12);data.active.forEach(a=>a[0]=false);
  data.world.forEach(f=>{f[7][1]-=.06;f[10][1]-=.06;});
  const motion=readMocap(data),r=bakeMocap(sk,motion);
  assert(r.report.swingClearanceSamples>0);assert(r.report.maxFootPenetration<1e-5);
  assert(r.animation.extra.mocap.footprints.every(p=>p.side==='R'));
  assert(r.report.maxBoneLengthChange<1e-5);assert.equal(r.report.contactSamples,12);
});

test('heel/toe material handoff does not teleport the ankle by a foot length',()=>{
  const {sk,data}=mocapFixture(2);data.world[0][10][1]=.11;data.world[1][10][1]=.09;
  const r=bakeMocap(sk,readMocap(data)),i=sk.boneIndex('footL');
  near(xy(r.poses[0],i)[0],xy(r.poses[1],i)[0]);assert(r.report.maxContactError<1e-5);
  assert(r.animation.extra.mocap.footprints.some(p=>p.side==='L'&&p.handoff));
});

test('a foreshortened 3D knee lift keeps its projected foot height on the target rig',()=>{
  const {sk,data}=mocapFixture(1);data.active[0]=[false,true];
  data.world[0][4]=[-.18,.95,.4];data.world[0][7]=[-.2,.55,.4];data.world[0][10]=[-.25,.45,.4];
  const r=bakeMocap(sk,readMocap(data),{scale:100}),i=sk.boneIndex('footL'),pose=r.poses[0];
  const a=xy(pose,i),b=pose.world[i].apply([sk.bones[i].length,0]);
  near(Math.min(a[1],b[1]),45);near(a[0],-20);assert.equal(r.report.contactSamples,1);
  assert.equal(r.report.swingSamples,1);
});
