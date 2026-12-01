// SPDX-License-Identifier: MIT OR Apache-2.0
// Offline cleaned world-space motion -> ordinary Rigby animation. No inference runtime.
import { Animation, makeKey } from '../../core/animation.js';
import { Pose } from '../../core/pose.js';
import { wrapDegrees } from '../../core/math.js';
import { uniqueName } from '../../core/model.js';

export const SMPL22 = [-1,0,0,0,1,2,3,4,5,6,7,8,9,9,9,12,13,14,16,17,18,19];
export const MOCAP_ROLES = Object.freeze([
  ['pelvis','Pelvis',0,3,['hip','pelvis','hips']],
  ['spine','Spine',0,6,['spine','spine1']],
  ['chest','Chest',6,9,['chest','spine2','torso']],
  ['neck','Neck',9,12,['neck']],
  ['head','Head',12,15,['head']],
  ['armUpL','Left upper arm',16,18,['armUpL','upperarm_l','leftupperarm','arm_l']],
  ['foreL','Left forearm',18,20,['foreL','forearm_l','leftforearm','lowerarm_l']],
  ['armUpR','Right upper arm',17,19,['armUpR','upperarm_r','rightupperarm','arm_r']],
  ['foreR','Right forearm',19,21,['foreR','forearm_r','rightforearm','lowerarm_r']],
  ['thighL','Left thigh',1,4,['thighL','thigh_l','upperleg_l','leftupleg']],
  ['shankL','Left shin',4,7,['shankL','shin_l','calf_l','lowerleg_l','leftleg']],
  ['footL','Left foot',7,10,['footL','foot_l','leftfoot']],
  ['thighR','Right thigh',2,5,['thighR','thigh_r','upperleg_r','rightupleg']],
  ['shankR','Right shin',5,8,['shankR','shin_r','calf_r','lowerleg_r','rightleg']],
  ['footR','Right foot',8,11,['footR','foot_r','rightfoot']],
]);
const finite = (x, label) => { if (!Number.isFinite(x)) throw new TypeError(`${label} must be finite`); return x; };
const median = a => { const v=[...a].sort((x,y)=>x-y); return v[Math.floor(v.length/2)]; };
const point = p => Array.isArray(p) && p.length===3 && p.every(Number.isFinite);
const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g,'');
const copy = x => JSON.parse(JSON.stringify(x));
function sourcePose(sk) {
  const pose=new Pose(sk);
  for(const state of pose.ik) state.mix=0;
  pose.updateWorld(sk);return pose;
}

/** Formal schema: rigby-mocap3d/1, world metres, Y-up, SMPL22 joint order.
 * Also accepts the pinned GVHMR/RGB comparison after_data.json directly.
 * Raw hip-relative MediaPipe exports are deliberately not interpreted as world motion.
 */
export function readMocap(input) {
  const data=typeof input==='string'?JSON.parse(input):input;
  if (!data || typeof data!=='object') throw new TypeError('需要清理后的 3D 动作 JSON');
  const legacy=data.model==='after' && Array.isArray(data.world) && Array.isArray(data.sole);
  if (!legacy && data.schema!=='rigby-mocap3d/1') throw new TypeError('需要 rigby-mocap3d/1 或 RGB 清理结果 after_data.json；髋部相对坐标不能作为世界动作导入');
  if (!legacy && (data.units!=='m'||data.upAxis!=='y'||data.space!=='world')) throw new TypeError('动捕需要世界坐标、米制、Y 向上');
  const world=data.world, n=world?.length;
  if (!Array.isArray(world)||!n||n>20000) throw new RangeError('动作需要 1–20000 帧');
  if (!Array.isArray(data.parents)||data.parents.length!==22||data.parents.some((p,i)=>p!==SMPL22[i])) throw new TypeError('需要 SMPL22 关节顺序与父层级');
  if (world.some(f=>!Array.isArray(f)||f.length!==22||!f.every(point))) throw new TypeError('3D 关节点必须是有限的 [x,y,z]，每帧 22 点');
  const fps=finite(data.fps??30,'fps');
  if (fps<=0||fps>240) throw new RangeError('fps must be 0..240');
  const times=data.times??Array.from({length:n},(_,i)=>i/fps);
  if (!Array.isArray(times)||times.length!==n||times.some((t,i)=>!Number.isFinite(t)||t<0||(i>0&&t<=times[i-1]))) throw new TypeError('时间戳需逐帧严格递增，单位秒');
  const active=data.active??Array.from({length:n},()=>[false,false]);
  if (!Array.isArray(active)||active.length!==n||active.some(a=>!Array.isArray(a)||a.length!==2||a.some(x=>typeof x!=='boolean'))) throw new TypeError('active 需为逐帧 [左接触,右接触] 布尔值');
  if (data.sole!==undefined && (!Array.isArray(data.sole)||data.sole.length!==n||data.sole.some(f=>!Array.isArray(f)||f.length!==4||!f.every(point)))) throw new TypeError('sole 需为逐帧 4 个有限足底点');
  const ys=data.sole?.flatMap((f,i)=>f.filter((_,j)=>active[i][j<2?0:1]).map(p=>p[1]))??[];
  ys.sort((a,b)=>a-b);
  const floor=data.groundY??(ys.length?ys[Math.floor((ys.length-1)*.05)]:Math.min(...world[0].slice(7,12).map(p=>p[1])));
  finite(floor,'groundY');
  let yaw=0;
  if (data.first_root_rotation!==undefined) {
    const r=data.first_root_rotation;
    if (!Array.isArray(r)||r.length!==3||r.some(row=>!point(row))) throw new TypeError('first_root_rotation must be a finite 3x3 matrix');
    yaw=-Math.atan2(r[0][2],r[2][2])*180/Math.PI;
  }
  return {schema:'rigby-mocap3d/1',source:String(data.source??(legacy?'GVHMR + RGB MoCap':data.name??'cleaned motion')).slice(0,200),
    world:copy(world),times:times.map(t=>t-times[0]),active:copy(active),fps,groundY:floor,yawDegrees:yaw,
    warnings: data.active===undefined?['没有接触标签：仅导入姿态与根轨迹，不宣称保足锁。']:[],
    ...(data.sole?{sole:copy(data.sole)}:{}),legacy,units:'m',space:'world',upAxis:'y'};
}

export function mocapCandidates(sk, role) {
  const aliases = MOCAP_ROLES.find(([name]) => name === role)?.[4] ?? [role];
  const names = aliases.map(norm);
  return sk.bones.flatMap((bone,i) => names.includes(norm(bone.name)) ? [i] : []);
}

export function suggestMocapMapping(sk) {
  const used=new Set(), mapping={};
  for (const [role] of MOCAP_ROLES) {
    const candidates=mocapCandidates(sk, role).filter(i=>!used.has(i));
    mapping[role]=candidates.length===1?candidates[0]:null;
    if (mapping[role]!==null) used.add(mapping[role]);
  }
  return mapping;
}

function mappingOf(sk,input) {
  const mapping={}, used=new Set();
  for (const [role] of MOCAP_ROLES) {
    let i=input?.[role];
    if (i===null||i===undefined||i==='') { mapping[role]=null; continue; }
    if (typeof i==='string') i=sk.bones.findIndex(b=>b.name===i);
    if (!Number.isInteger(i)||i<0||i>=sk.bones.length) throw new RangeError(`Unknown mapped bone: ${role}`);
    if (used.has(i)) throw new Error('同一骨骼不能映射到多个身体部位');
    used.add(i);mapping[role]=i;
  }
  if (mapping.pelvis===null) throw new Error('请显式映射髋骨；场景 root 与髋骨需区分');
  if (used.size<2) throw new Error('髋骨之外至少映射一个身体部位');
  return mapping;
}

export function projectMocap(motion,{yawDegrees=motion.yawDegrees,mirror=false}={}) {
  const a=finite(yawDegrees,'yaw')*Math.PI/180,c=Math.cos(a),s=Math.sin(a),origin=motion.world[0][0];
  return motion.world.map(f=>f.map(p=>[(mirror?-1:1)*(c*(p[0]-origin[0])+s*(p[2]-origin[2])),p[1]-motion.groundY]));
}

/** Match labelled left/right attachments in the initial projection. The user
 * may override this reflection; names alone cannot define a front-view sign. */
export function suggestMocapMirror(sk,motion,mapping=suggestMocapMapping(sk),yawDegrees=motion.yawDegrees) {
  const p=projectMocap(motion,{yawDegrees})[0],pose=sourcePose(sk);
  for(const [left,right,a,b] of [['armUpL','armUpR',16,17],['thighL','thighR',1,2]]) {
    if(mapping[left]==null||mapping[right]==null)continue;
    const source=p[a][0]-p[b][0],target=xy(pose,mapping[left])[0]-xy(pose,mapping[right])[0];
    if(Math.abs(source)>1e-4&&Math.abs(target)>1e-4)return source*target<0;
  }
  return false;
}

export function mocapScale(sk,motion,mapping=suggestMocapMapping(sk)) {
  const pose=sourcePose(sk), ratios=[];
  for (const [a,b,j,k] of [['thighL','shankL',1,4],['shankL','footL',4,7],['thighR','shankR',2,5],['shankR','footR',5,8]]) {
    if (mapping[a]==null||mapping[b]==null) continue;
    const x=pose.world[mapping[a]].apply([0,0]),y=pose.world[mapping[b]].apply([0,0]);
    const lengths=motion.world.slice(0,60).map(f=>Math.hypot(...f[j].map((v,i)=>v-f[k][i])));
    const length=median(lengths), target=Math.hypot(x[0]-y[0],x[1]-y[1]);
    if (length>1e-5&&target>1e-5) ratios.push(target/length);
  }
  return ratios.length?median(ratios):100;
}

export function mocapTargetGround(sk,mapping=suggestMocapMapping(sk)) {
  const p=sourcePose(sk),ys=[];
  for (const role of ['footL','footR']) if (mapping[role]!=null) {
    const i=mapping[role];ys.push(p.world[i].apply([0,0])[1],p.world[i].apply([sk.bones[i].length,0])[1]);
  }
  return ys.length?Math.min(...ys):0;
}

function sourceStandingHeight(motion) {
  const f=motion.world[0],heights=[];
  for(const [side,h,k,a,t] of [[0,1,4,7,10],[1,2,5,8,11]]) {
    const length=(j,l)=>Math.hypot(...f[j].map((v,i)=>v-f[l][i]));
    const sole=motion.sole?Math.min(motion.sole[0][side*2][1],motion.sole[0][side*2+1][1]):Math.min(f[a][1],f[t][1]);
    heights.push(length(h,k)+length(k,a)+f[0][1]-f[h][1]+f[a][1]-sole);
  }
  const height=(heights[0]+heights[1])/2;
  if(!Number.isFinite(height)||height<1e-5)throw new Error('源角色腿长或站立高度无效');
  return height;
}

function direction(sk,pose,i,angle) {
  const b=sk.bones[i],parent=b.parent===null?null:pose.world[b.parent];
  if (parent&&Math.abs(parent.determinant())<1e-10) throw new Error('映射骨骼父变换不可逆');
  const v=[Math.cos(angle),Math.sin(angle)],local=parent?parent.inverse().applyVector(v):v;
  pose.local[i].rotation=Math.atan2(local[1],local[0])*180/Math.PI-(pose.local[i].shear_x??0)-(pose.local[i].scale_x<0?180:0);
  pose.updateWorld(sk);
}
function worldPosition(sk,pose,i,position) {
  const b=sk.bones[i],p=b.parent===null?null:pose.world[b.parent];
  if (p&&Math.abs(p.determinant())<1e-10) throw new Error('髋骨父变换不可逆');
  const v=p?p.inverse().apply(position):position;
  pose.local[i].x=v[0];pose.local[i].y=v[1];pose.updateWorld(sk);
}
const xy=(pose,i)=>pose.world[i].apply([0,0]);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

function legChain(sk,mapping,side) {
  const ids=['thigh','shank','foot'].map(s=>mapping[s+side]);
  if (ids.some(i=>i==null)) return null;
  const [a,b,c]=ids;
  if (sk.bones[b].parent!==a||sk.bones[c].parent!==b) throw new Error(`${side} 腿必须映射为直接相连的大腿 → 小腿 → 脚`);
  for (const i of [b,c]) if (Math.abs(sk.bones[i].setup.y)>1e-4||sk.bones[i].setup.x<=0) throw new Error(`${side} 腿 IK 需要关节沿父骨骼本地 +X；请调整映射或关闭接触保持`);
  return ids;
}
function checkLegTransforms(pose,chain) {
  for(const i of chain) {
    const m=pose.world[i],lx=Math.hypot(m.a,m.b),ly=Math.hypot(m.c,m.d);
    if(Math.abs(lx-ly)>1e-5||Math.abs(m.a*m.c+m.b*m.d)>1e-5||m.determinant()<=0) throw new Error('接触 IK 不支持镜像、切变或非均匀缩放的腿链；请关闭接触保持');
  }
}

/** Create/preview without mutating sk. add:true appends only after all validation/frames succeed.
 * Orthographic projection keeps the horizontal ground horizontal. No per-frame recentering.
 * Target contacts use fixed footprint anchors and two-bone IK, never stretch target bones.
 */
export function bakeMocap(sk,motion,options={}) {
  const error=sk.validate();if(error) throw new Error(error);
  if(sk.scene) throw new Error('请打开单个角色项目');
  if(sk.bones.length*motion.world.length>1000000) throw new RangeError('角色与动作过大，请先分段导入');
  if(['constraints','transform','path','physics'].some(k=>sk.extra?.[k]?.length)) throw new Error('请先烘焙或移除实时变换 / 路径 / 物理约束，再导入动捕');
  const mapping=mappingOf(sk,options.mapping??suggestMocapMapping(sk));
  for(const [role,i] of Object.entries(mapping)) if(i!==null&&role!=='pelvis') {
    let ancestor=i;while(ancestor!==null&&ancestor!==mapping.pelvis)ancestor=sk.bones[ancestor].parent;
    if(ancestor===null)throw new Error(`${role} 必须位于映射髋骨的子层级，才能继承根轨迹`);
  }
  for(const i of Object.values(mapping).filter(i=>i!==null)) {
    for(let j=i;j!==null;j=sk.bones[j].parent) if(sk.bones[j].inherit!=='normal') throw new Error('动捕映射需要普通父子变换继承');
  }
  const scale=finite(options.scale??mocapScale(sk,motion,mapping),'scale');
  if(scale<=0||scale>100000) throw new RangeError('单位比例需要大于 0 且不超过 100000');
  const ground=finite(options.targetGround??mocapTargetGround(sk,mapping),'targetGround');
  const mirror=options.mirror??suggestMocapMirror(sk,motion,mapping,options.yawDegrees??motion.yawDegrees);
  const projected=projectMocap(motion,{...options,mirror}), setup=sourcePose(sk),pelvis=mapping.pelvis;
  const start=xy(setup,pelvis), keep=options.keepContacts!==false;
  // Retarget stature once, independently of pose/flight height. This constant
  // offset accounts for different pelvis and ankle proportions; source world
  // vertical travel is retained instead of re-zeroing each frame.
  const rootHeightOffset=start[1]-mocapTargetGround(sk,mapping)-sourceStandingHeight(motion)*scale;
  const legs=keep?['L','R'].map(s=>legChain(sk,mapping,s)):[null,null];
  const warnings=[...motion.warnings];
  if(keep&&legs.some(x=>!x)) warnings.push('部分腿链未完整映射，该侧不执行接触保持。');
  const ordered=MOCAP_ROLES.filter(([r])=>mapping[r]!=null&&r!=='pelvis').sort((a,b)=>mapping[a[0]]-mapping[b[0]]);
  const animation=new Animation(uniqueName(options.name?.trim()||'Mocap cleaned',n=>sk.animations.some(a=>a.name===n)),motion.times.at(-1));
  sk.ik.forEach((_,constraint)=>animation.ik.push({constraint,keys:[makeKey(0,{mix:0})]}));
  if(sk.ik.length) warnings.push(`此动画以骨骼关键帧驱动，已为其关闭 ${sk.ik.length} 个实时 IK 混合；其他动画不变。`);
  const poses=[],plans=[],drops=[],anchors=[null,null],materials=[null,null],records=[null,null],previousAngles=new Map();
  const report={frames:motion.world.length,contactSamples:0,swingSamples:0,unreachableSamples:0,unreachableContacts:0,unreachableFrames:[],maxContactError:0,maxSwingError:0,maxContactSlip:0,maxBoneLengthChange:0,rootHeightOffset,maxPelvisLower:0,swingClearanceSamples:0,maxFootPenetration:0,warnings};
  const hasSupport=motion.active.some(a=>a.some(Boolean));
  const footprints=[];
  for(let f=0;f<projected.length;f++) {
    const p=projected[f],pose=sourcePose(sk);
    // The target pelvis belongs to its original parent; scene root is not overwritten.
    worldPosition(sk,pose,pelvis,[start[0]+p[0][0]*scale,ground+p[0][1]*scale+rootHeightOffset]);
    for(const [role,,a,b] of ordered) {
      const d=[p[b][0]-p[a][0],p[b][1]-p[a][1]];
      if(Math.hypot(...d)>1e-6) direction(sk,pose,mapping[role],Math.atan2(d[1],d[0]));
      else if(f>0) { pose.local[mapping[role]].rotation=poses[f-1].local[mapping[role]].rotation;pose.updateWorld(sk); }
    }
    plans[f]=[];drops[f]=0;
    if(f>0&&motion.times[f]-motion.times[f-1]>.2) anchors.fill(null);
    for(let side=0;side<2;side++) {
      const chain=legs[side];if(!chain) continue;
      const [hip,knee,foot]=chain, H=xy(pose,hip),K=xy(pose,knee),A=xy(pose,foot);
      const length1=distance(H,K),length2=distance(K,A);
      // Uniform parent scales and ordinary axial chains are required for analytic IK.
      checkLegTransforms(pose,chain);
      if(length1<1e-6||length2<1e-6) throw new Error('接触 IK 腿长不能为零');
      const toe=pose.world[foot].apply([sk.bones[foot].length,0]);
      const material=toe[1]<A[1]?1:0;
      const offset=material?[toe[0]-A[0],toe[1]-A[1]]:[0,0];
      if(!motion.active[f][side]) {
        anchors[side]=null;
        const ankle=side===0?7:8,fore=side===0?10:11;
        const height=motion.sole?Math.min(motion.sole[f][side*2][1],motion.sole[f][side*2+1][1])-motion.groundY:Math.min(p[ankle][1],p[fore][1]);
        const clearance=hasSupport&&height<0;
        // Normalizing a foreshortened 3D leg's projected directions loses knee
        // lifts. Track its projected ankle/sole trajectory with target-length
        // IK even in swing, while leaving X free and never creating a lock.
        plans[f].push({side,chain,length1,length2,swing:true,clearance,
          goal:[start[0]+p[ankle][0]*scale,ground+(clearance?0:height)*scale-offset[1]],
          footAngle:Math.atan2(pose.world[foot].b,pose.world[foot].a),anchor:null});
        continue;
      }
      if(anchors[side]===null) {
        // Match the cleaned world ankle track, then pin one target footprint for this segment.
        const j=side===0?7:8;
        anchors[side]=start[0]+p[j][0]*scale+offset[0];
        records[side]={side:side===0?'L':'R',startFrame:f,endFrame:f,x:anchors[side],y:ground};footprints.push(records[side]);
      } else if(material!==materials[side]) {
        // Transfer support along the same rigid foot at a sole handoff. Pinning
        // a new material point to the OLD point would teleport the ankle by a
        // whole foot length when its pitch crosses horizontal.
        anchors[side]+=(material?1:-1)*(toe[0]-A[0]);
        records[side].endFrame=f-1;
        records[side]={side:side===0?'L':'R',startFrame:f,endFrame:f,x:anchors[side],y:ground,handoff:true};footprints.push(records[side]);
      }
      materials[side]=material;
      records[side].endFrame=f;
      const goal=[anchors[side]-offset[0],ground-offset[1]];
      const radius=(length1+length2)*.9995,dx=goal[0]-H[0];
      if(Math.abs(dx)<radius&&H[1]>goal[1]) {
        const required=Math.max(0,H[1]-goal[1]-Math.sqrt(radius*radius-dx*dx));
        drops[f]=Math.max(drops[f],Math.min(required,(length1+length2)*.25));
      }
      plans[f].push({side,chain,goal,length1,length2,footAngle:Math.atan2(pose.world[foot].b,pose.world[foot].a),anchor:anchors[side]});
    }
    poses.push(pose);
  }
  // Target proportions may make a source hip height unreachable. A bounded,
  // look-ahead envelope lowers the pelvis smoothly around support intervals;
  // foot goals and the fixed floor are never moved to disguise residuals.
  const envelope=drops.map((v,i)=>{
    for(let j=i-1;j>=0&&motion.times[i]-motion.times[j]<=.1;j--)v=Math.max(v,drops[j]);
    for(let j=i+1;j<drops.length&&motion.times[j]-motion.times[i]<=.1;j++)v=Math.max(v,drops[j]);
    return v;
  });
  const lowers=envelope.map((v,i)=>{
    let total=v,weight=1;
    for(let j=Math.max(0,i-6);j<=Math.min(drops.length-1,i+6);j++) {
      const dt=Math.abs(motion.times[j]-motion.times[i]);if(j===i||dt>.1)continue;
      const w=1-dt/.12;total+=envelope[j]*w;weight+=w;
    }
    return Math.max(drops[i],total/weight);
  });
  const pole=[null,null];
  for(let f=0;f<poses.length;f++) {
    const pose=poses[f],lower=lowers[f];
    if(lower>0) {const p=xy(pose,pelvis);worldPosition(sk,pose,pelvis,[p[0],p[1]-lower]);}
    report.maxPelvisLower=Math.max(report.maxPelvisLower,lower);
    for(const plan of plans[f]) {
      const {side,chain,goal,length1,length2,footAngle,anchor}=plan;
      const [hip,knee,foot]=chain,H=xy(pose,hip),K=xy(pose,knee);
      const delta=[goal[0]-H[0],goal[1]-H[1]],raw=Math.hypot(...delta);
      const reach=Math.min(length1+length2-1e-7,Math.max(Math.abs(length1-length2)+1e-7,raw));
      if(Math.abs(raw-reach)>1e-5) {
        report.unreachableSamples++;if(!plan.swing)report.unreachableContacts++;
        if(report.unreachableFrames.length<64)report.unreachableFrames.push({frame:f,side:side===0?'L':'R',phase:plan.swing?'swing':'contact',error:Math.abs(raw-reach)});
      }
      const unit=raw>1e-9?delta.map(x=>x/raw):[0,-1];
      const along=(length1*length1-length2*length2+reach*reach)/(2*reach),height=Math.sqrt(Math.max(0,length1*length1-along*along));
      const cross=(K[0]-H[0])*unit[1]-(K[1]-H[1])*unit[0];
      if(pole[side]===null||Math.abs(cross)>length1*.02)pole[side]=cross>=0?1:-1;
      const sign=pole[side];
      const kneeGoal=[H[0]+unit[0]*along+unit[1]*height*sign,H[1]+unit[1]*along-unit[0]*height*sign];
      const ankleGoal=[H[0]+unit[0]*reach,H[1]+unit[1]*reach];
      direction(sk,pose,hip,Math.atan2(kneeGoal[1]-H[1],kneeGoal[0]-H[0]));
      direction(sk,pose,knee,Math.atan2(ankleGoal[1]-kneeGoal[1],ankleGoal[0]-kneeGoal[0]));
      direction(sk,pose,foot,footAngle);
      const result=xy(pose,foot),tip=pose.world[foot].apply([sk.bones[foot].length,0]);
      const contact=tip[1]<result[1]?tip:result;
      if(plan.swing){report.swingSamples++;report.maxSwingError=Math.max(report.maxSwingError,distance(result,goal));if(plan.clearance)report.swingClearanceSamples++;}
      else {
        report.contactSamples++;
        report.maxContactError=Math.max(report.maxContactError,distance(result,goal));
        report.maxContactSlip=Math.max(report.maxContactSlip,Math.abs(contact[0]-anchor));
      }
      report.maxBoneLengthChange=Math.max(report.maxBoneLengthChange,Math.abs(distance(xy(pose,hip),xy(pose,knee))-length1),Math.abs(distance(xy(pose,knee),xy(pose,foot))-length2));
    }
    for(const role of ['footL','footR'])if(mapping[role]!==null) {
      const i=mapping[role],a=xy(pose,i),b=pose.world[i].apply([sk.bones[i].length,0]);
      report.maxFootPenetration=Math.max(report.maxFootPenetration,ground-Math.min(a[1],b[1]));
    }
    for(const i of [pelvis,...ordered.map(([r])=>mapping[r])]) {
      const local=pose.local[i],rest=sk.bones[i].setup,tl=animation.boneTimelineMut(i);
      let angle=local.rotation-rest.rotation,prev=previousAngles.get(i);
      angle=prev===undefined?wrapDegrees(angle):prev+wrapDegrees(angle-prev);previousAngles.set(i,angle);
      tl.rotate.push(makeKey(motion.times[f],angle));
      if(i===pelvis) tl.translate.push(makeKey(motion.times[f],[local.x-rest.x,local.y-rest.y]));
    }
  }
  if(report.unreachableSamples)warnings.push(`${report.unreachableSamples} 个腿部目标超出目标骨长，已保留残差与帧号；可调整角色比例或投影后重试。`);
  animation.extra.mocap={schema:'rigby-mocap3d/1',source:motion.source,projection:'orthographic-y-up',
    yawDegrees:options.yawDegrees??motion.yawDegrees,mirror:!!mirror,unitsPerMeter:scale,
    sourceGroundY:motion.groundY,targetGroundY:ground,mapping:Object.fromEntries(Object.entries(mapping).map(([r,i])=>[r,i===null?null:sk.bones[i].name])),
    keepContacts:keep,footprints,report:copy(report)};
  if(options.add) sk.animations.push(animation);
  return {animation,poses,report,projected,scale,ground,mapping};
}
