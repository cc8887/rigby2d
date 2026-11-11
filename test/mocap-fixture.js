// SPDX-License-Identifier: MIT OR Apache-2.0
import { Skeleton,makeBone } from '../src/core/model.js';
import { transform,toAffine } from '../src/core/math.js';

export function mocapFixture(frames=30) {
  const joints=[[0,1,0],[-.15,.98,0],[.15,.98,0],[0,1.1,0],[-.18,.55,0],[.18,.55,0],
    [0,1.2,0],[-.2,.1,0],[.2,.1,0],[0,1.4,0],[-.25,0,0],[.25,0,0],
    [0,1.5,0],[-.12,1.4,0],[.12,1.4,0],[0,1.7,0],[-.25,1.4,0],[.25,1.4,0],
    [-.4,1.1,0],[.4,1.1,0],[-.45,.85,0],[.45,.85,0]];
  const data={schema:'rigby-mocap3d/1',units:'m',upAxis:'y',space:'world',groundY:0,fps:30,
    parents:[-1,0,0,0,1,2,3,4,5,6,7,8,9,9,9,12,13,14,16,17,18,19],
    world:Array.from({length:frames},()=>structuredClone(joints)),active:Array.from({length:frames},()=>[true,true])};
  const sk=new Skeleton(),worlds=[toAffine(transform())];
  const bones=[['hip',0,0,0],['spine',1,0,6],['chest',2,6,9],['neck',3,9,12],['head',4,12,15],
    ['armUpL',3,16,18],['foreL',6,18,20],['armUpR',3,17,19],['foreR',8,19,21],
    ['thighL',1,1,4],['shankL',10,4,7],['footL',11,7,10],['thighR',1,2,5],['shankR',13,5,8],['footR',14,8,11]];
  for(const [name,parent,a,b] of bones) {
    const A=joints[a],B=joints[b],angle=a===b?0:Math.atan2(B[1]-A[1],B[0]-A[0])*180/Math.PI;
    const w=toAffine(transform(A[0]*100,A[1]*100,angle)),local=worlds[parent].inverse().mul(w).decompose();
    sk.bones.push(makeBone(name,parent,local,Math.hypot(B[0]-A[0],B[1]-A[1])*100));worlds.push(w);
  }
  return {sk,data};
}
