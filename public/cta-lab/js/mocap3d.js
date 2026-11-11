/* Post-capture 3D joint cleanup, independent of the existing XY -> 2D bake.
 * Canonical input: metres, Y up, 33 MediaPipe/anatomical joint indices.
 * space:'world' requires a stationary world frame and an explicit groundY.
 * space:'hip-relative' never runs floor/foot-lock/root-trajectory correction.
 * No monocular global trajectory is invented from normalized landmark.z.
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const LEGS = { L: [23,25,27,29,31], R: [24,26,28,30,32] };
  const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
  const sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
  const mul=(a,s)=>({x:a.x*s,y:a.y*s,z:a.z*s});
  const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
  const cross=(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
  const length=a=>Math.hypot(a.x,a.y,a.z), distance=(a,b)=>length(sub(a,b));
  const unit=(a,fallback)=>length(a)>1e-10?mul(a,1/length(a)):{...(fallback||{x:0,y:0,z:1})};
  const mix=(a,b,u)=>add(mul(a,1-u),mul(b,u));
  const median=a=>{const b=a.slice().sort((x,y)=>x-y),n=b.length;return n?(n%2?b[n>>1]:(b[n/2-1]+b[n/2])/2):null;};
  const finite=p=>p&&[p.x,p.y,p.z].every(Number.isFinite);
  const confidence=p=>{
    if(!p)return 0;
    for(const key of ["visibility","presence"])if(p[key]!=null&&(!Number.isFinite(p[key])||p[key]<0||p[key]>1))return 0;
    return Math.min(p.visibility==null?1:p.visibility,p.presence==null?1:p.presence);
  };
  const clone=p=>p?{...p}:null;
  const zero=()=>({x:0,y:0,z:0});
  function rotateVector(v,from,to) {
    const a=unit(from),b=unit(to),c=Math.max(-1,Math.min(1,dot(a,b))),axis=cross(a,b),s=length(axis);
    if(s<1e-9){if(c>0)return {...v};const n=unit(cross(a,Math.abs(a.x)<.8?{x:1,y:0,z:0}:{x:0,y:0,z:1}));return sub(mul(n,2*dot(n,v)),v);}
    const n=mul(axis,1/s);return add(add(mul(v,c),mul(cross(n,v),s)),mul(n,dot(n,v)*(1-c)));
  }
  const smoothstep=u=>{u=Math.max(0,Math.min(1,u));return u*u*(3-2*u);};
  function number(value,fallback,name,min,inclusive) {
    const v=value==null?fallback:value;
    if(!Number.isFinite(v)||(inclusive?v<min:v<=min))throw new RangeError(name+" out of range");
    return v;
  }
  function validate(input) {
    if(!input||!Array.isArray(input.frames)||!input.frames.length||!Array.isArray(input.times)||input.times.length!==input.frames.length)throw new TypeError("3D frames/times required");
    input.times.forEach((t,i)=>{if(!Number.isFinite(t)||(i&&t<=input.times[i-1]))throw new RangeError("3D times must strictly increase");});
    if(!input.meta||!["world","hip-relative"].includes(input.meta.space)||input.meta.units!=="m"||input.meta.upAxis!=="y")throw new TypeError("3D meta requires space, units:m and upAxis:y");
    input.frames.forEach(f=>{if(!Array.isArray(f)||f.length!==33)throw new TypeError("3D frame requires 33 slots");});
  }
  function fromMediaPipe(worldFrames,times,meta) {
    // Rotate the SDK's axes by pi about X: (x,y,z) -> (x,-y,-z).
    // The result is still hip-relative; this rotation does not recover a world.
    return {frames:worldFrames.map(f=>Array.from({length:33},(_,j)=>finite(f&&f[j])?{...f[j],y:-f[j].y,z:-f[j].z}:null)),times:times.slice(),meta:Object.assign({},meta,{space:"hip-relative",units:"m",upAxis:"y",coordinateTransform:"sdk(x,y,z)->canonical(x,-y,-z)",rootTrajectory:"unavailable"})};
  }
  function attachRootTrajectory(input,roots) {
    validate(input);
    if(input.meta.space!=="hip-relative"||!Array.isArray(roots)||roots.length!==input.frames.length)throw new TypeError("hip-relative input and one world root per frame required");
    const frames=input.frames.map((f,i)=>{
      const root=roots[i];
      if(root==null||!finite(f[23])||!finite(f[24]))return Array(33).fill(null);
      if(!finite(root))throw new TypeError("world roots must contain finite metre coordinates or null");
      const hip=mix(f[23],f[24],.5);
      return f.map(p=>finite(p)?{...p,...add(sub(p,hip),root)}:null);
    });
    return {frames,times:input.times.slice(),meta:Object.assign({},input.meta,{space:"world",rootTrajectory:"provided",rootRequirement:"root and pose axes must already be aligned to the same stationary world frame"})};
  }
  function solveTwoBone(hip,knee,ankle,upper,lower,previousBend) {
    const v=sub(ankle,hip),u=unit(v,{x:0,y:-1,z:0});
    const requested=length(v),d=Math.max(Math.abs(upper-lower)+1e-7,Math.min(upper+lower-1e-7,requested));
    let bend=sub(sub(knee,hip),mul(u,dot(sub(knee,hip),u)));
    if(previousBend&&length(bend)<.025*(upper+lower)){
      const previous=sub(previousBend,mul(u,dot(previousBend,u)));
      if(length(previous)>1e-6)bend=previous;
    }
    if(length(bend)<1e-6){const fallback=Math.abs(u.z)<.9?{x:0,y:0,z:1}:{x:1,y:0,z:0};bend=sub(fallback,mul(u,dot(fallback,u)));}
    bend=unit(bend);
    const along=(upper*upper-lower*lower+d*d)/(2*d),height=Math.sqrt(Math.max(0,upper*upper-along*along));
    return {knee:add(hip,add(mul(u,along),mul(bend,height))),ankle:add(hip,mul(u,d)),bend,unreachable:Math.abs(requested-d)>1e-5};
  }
  function cleanClip(input,options) {
    validate(input);options=options||{};
    const threshold=number(options.confidence,.5,"confidence",0,true);
    if(threshold>1)throw new RangeError("confidence out of range");
    const gap=number(options.maxGapSec,.2,"maxGapSec",0,true);
    const spike=number(options.spikeDistance,.12,"spikeDistance",0,false);
    const smooth=number(options.smoothRadiusSec,.067,"smoothRadiusSec",0,true);
    const blend=number(options.transitionSec,.08,"transitionSec",0,true);
    const sole=number(options.soleOffset,0,"soleOffset",0,true);
    const enterH=number(options.contactHeight,.05,"contactHeight",0,true);
    const exitH=number(options.releaseHeight,.09,"releaseHeight",enterH,true);
    const enterV=number(options.contactSpeed,.25,"contactSpeed",0,false);
    const exitV=number(options.releaseSpeed,.5,"releaseSpeed",enterV,true);
    const minContact=number(options.minContactSec,.1,"minContactSec",0,true);
    const maxRoot=number(options.maxRootCorrection,.4,"maxRootCorrection",0,false);
    const world=input.meta.space==="world";
    if(world&&!Number.isFinite(options.groundY))throw new TypeError("world-space cleanup requires explicit groundY");
    if(!world&&(options.groundY!=null||options.contacts))throw new TypeError("floor constraints require world-space data with a global root trajectory");
    const floor=world?options.groundY:null,N=input.frames.length,times=input.times;
    const dt=median(times.slice(1).map((t,i)=>t-times[i]))||1/30;
    const breakBefore=times.map((t,i)=>i>0&&t-times[i-1]>Math.max(3*dt,gap));
    const raw=input.frames.map(f=>f.map(p=>finite(p)&&confidence(p)>=threshold?clone(p):null));
    let frames=raw.map(f=>f.map(clone));
    const flags=frames.map(()=>({interpolated:[],outliers:[],unreachable:[]}));
    let interpolated=0,outliers=0;
    // Fill bounded short gaps only. Leading/trailing and long gaps stay null.
    for(let j=0;j<33;j++)for(let a=0;a<N;){
      if(frames[a][j]){a++;continue;}let b=a;while(b+1<N&&!frames[b+1][j])b++;
      if(a>0&&b+1<N&&times[b]-times[a]+dt<=gap+1e-9){
        const p=frames[a-1][j],q=frames[b+1][j];
        for(let k=a;k<=b;k++){frames[k][j]={...p,...mix(p,q,(times[k]-times[a-1])/(times[b+1]-times[a-1]))};flags[k].interpolated.push(j);interpolated++;}
      }a=b+1;
    }
    // A single-frame position impulse needs two agreeing temporal neighbours.
    const filled=frames.map(f=>f.map(clone));
    for(let i=1;i+1<N;i++)for(let j=0;j<33;j++){
      const a=filled[i-1][j],p=filled[i][j],b=filled[i+1][j];
        if(!a||!p||!b||breakBefore[i]||breakBefore[i+1]||times[i+1]-times[i-1]>2*dt+gap)continue;
      const pred=mix(a,b,(times[i]-times[i-1])/(times[i+1]-times[i-1]));
      if(distance(p,pred)>spike&&distance(a,b)<spike){frames[i][j]={...p,...pred};flags[i].outliers.push(j);outliers++;}
    }
    // Symmetric smoothing in hip-relative pose space preserves the root path.
    // Work within a joint's contiguous valid run; never filter across missing data.
    if(smooth>0){
      const source=frames.map(f=>f.map(clone));
      const hips=source.map(f=>f[23]&&f[24]?mix(f[23],f[24],.5):null);
      frames=source.map((f,i)=>f.map((p,j)=>{
        if(!p||!hips[i]||j===23||j===24)return clone(p);
        let sum=zero(),weight=0;
        for(let k=i;k>=0&&times[i]-times[k]<=smooth;k--){if(!source[k][j]||!hips[k])break;const w=1-(times[i]-times[k])/(smooth+dt);sum=add(sum,mul(sub(source[k][j],hips[k]),w));weight+=w;}
        for(let k=i+1;k<N&&times[k]-times[i]<=smooth;k++){if(!source[k][j]||!hips[k])break;const w=1-(times[k]-times[i])/(smooth+dt);sum=add(sum,mul(sub(source[k][j],hips[k]),w));weight+=w;}
        return {...p,...add(hips[i],mul(sum,1/weight))};
      }));
    }
    const lengths={};
    for(const side of ["L","R"]){const [h,k,a]=LEGS[side],upper=[],lower=[];
      for(const f of frames){if(f[h]&&f[k])upper.push(distance(f[h],f[k]));if(f[k]&&f[a])lower.push(distance(f[k],f[a]));}
      const supplied=options.legLengths&&options.legLengths[side];
      const u=supplied?supplied[0]:median(upper),l=supplied?supplied[1]:median(lower);
      if(u!=null&&l!=null){if(!Number.isFinite(u)||!Number.isFinite(l)||u<=1e-6||l<=1e-6)throw new RangeError("invalid leg lengths");lengths[side]=[u,l];}
    }
    const tracks={L:{heel:Array(N).fill(false),toe:Array(N).fill(false)},R:{heel:Array(N).fill(false),toe:Array(N).fill(false)}};
    if(options.contacts&&(!Array.isArray(options.contacts)||options.contacts.length!==N))throw new TypeError("contacts must have one row per frame");
    if(world)for(const side of ["L","R"])for(const [name,j]of [["heel",LEGS[side][3]],["toe",LEGS[side][4]]]){
      if(options.contacts){for(let i=0;i<N;i++){const c=options.contacts[i]&&options.contacts[i][side];if(c!=null&&!["none","flat","heel","toe"].includes(c))throw new TypeError("invalid contact label");tracks[side][name][i]=!!frames[i][j]&&(c==="flat"||c===name);}continue;}
      const speed=i=>{
        const a=Math.max(0,i-1),b=Math.min(N-1,i+1),p=frames[a][j],q=frames[b][j];
        return p&&q&&a!==b?distance(p,q)/(times[b]-times[a]):Infinity;
      };
      let start=-1,active=false;
      for(let i=0;i<=N;i++){
        if(i<N&&breakBefore[i]){active=false;start=-1;}
        const p=i<N?frames[i][j]:null,h=p?p.y-sole-floor:Infinity,v=i<N?speed(i):Infinity;
        const enter=p&&h<=enterH&&h>=-.25&&v<=enterV;
        const stay=p&&h<=exitH&&h>=-.25&&v<=exitV;
        if(!active){if(enter){if(start<0)start=i;if(times[i]-times[start]+dt>=minContact){active=true;for(let k=start;k<=i;k++)tracks[side][name][k]=true;}}else start=-1;}
        else if(stay)tracks[side][name][i]=true;
        else{active=false;start=-1;}
      }
    }
    const segments=[];
    const anchors={L:{heel:Array(N).fill(null),toe:Array(N).fill(null)},R:{heel:Array(N).fill(null),toe:Array(N).fill(null)}};
    const weights={L:{heel:Array(N).fill(0),toe:Array(N).fill(0)},R:{heel:Array(N).fill(0),toe:Array(N).fill(0)}};
    if(world)for(const side of ["L","R"])for(const name of ["heel","toe"]){
      const track=tracks[side][name],j=LEGS[side][name==="heel"?3:4];
      for(let a=0;a<N;){if(!track[a]){a++;continue;}let b=a;while(b+1<N&&track[b+1]&&!breakBefore[b+1])b++;
        const points=frames.slice(a,b+1).map(f=>f[j]);
        const anchor={x:median(points.map(p=>p.x)),y:floor+sole,z:median(points.map(p=>p.z))};
        segments.push({side,part:name,a,b,start:times[a],end:times[b],anchor:{...anchor}});
        for(let i=a;i<=b;i++){
          anchors[side][name][i]=anchor;
          // Dataset boundaries are not artificial contact transitions.
          weights[side][name][i]=blend===0?1:Math.min(a===0?1:smoothstep((times[i]-times[a]+dt)/blend),b===N-1?1:smoothstep((times[b]-times[i]+dt)/blend));
        }a=b+1;
      }
    }
    const feet=frames.map(()=>({}));
    const resolvedAnchors={L:{heel:anchors.L.heel.slice(),toe:anchors.L.toe.slice()},R:{heel:anchors.R.heel.slice(),toe:anchors.R.toe.slice()}};
    // Build compatible rigid flat-foot targets over each shared support run.
    if(world)for(const side of ["L","R"]){
      const [h,k,a,heel,toe]=LEGS[side];
      for(let i=0;i<N;i++)if(frames[i][a]&&(frames[i][heel]||frames[i][toe])){
        const f=frames[i],wh=weights[side].heel[i],wt=weights[side].toe[i],ah=anchors[side].heel[i],at=anchors[side].toe[i];
        let target={ankle:clone(f[a]),heel:clone(f[heel]),toe:clone(f[toe])};
        if(ah&&at){
          let start=i,end=i;while(start>0&&anchors[side].heel[start-1]===ah&&anchors[side].toe[start-1]===at)start--;while(end+1<N&&anchors[side].heel[end+1]===ah&&anchors[side].toe[end+1]===at)end++;
          const ref=frames[Math.floor((start+end)/2)],forward=unit({x:at.x-ah.x,y:0,z:at.z-ah.z});
          const refMid=mix(ref[heel],ref[toe],.5),off=sub(ref[a],refMid),mid=mix(ah,at,.5);
          // A common template makes the two independently estimated anchors compatible.
          const footLength=distance(ref[heel],ref[toe]);
          const desiredHeel=add(mid,mul(forward,-footLength/2)),desiredToe=add(mid,mul(forward,footLength/2));
          const desiredAnkle=add(mid,rotateVector(off,sub(ref[toe],ref[heel]),forward));
          const w=Math.min(wh,wt);target={ankle:mix(f[a],desiredAnkle,w),heel:mix(f[heel],desiredHeel,w),toe:mix(f[toe],desiredToe,w)};
          // Metrics use the same compatible footprint geometry as the solver.
          resolvedAnchors[side].heel[i]={...desiredHeel};resolvedAnchors[side].toe[i]={...desiredToe};
        }else if(ah||at){
          const name=ah?"heel":"toe",other=ah?"toe":"heel",w=ah?wh:wt,delta=mul(sub(ah||at,target[name]),w);
          for(const key of ["ankle","heel","toe"])if(target[key])target[key]=add(target[key],delta);
          // Rotate about the planted pivot if the other end penetrates; lifting
          // the whole foot would incorrectly release the planted toe/heel.
          if(target[other]&&target[other].y<floor+sole){const pivot=target[name],v=sub(target[other],pivot),flat={x:v.x,y:0,z:v.z};
            for(const key of ["ankle","heel","toe"])if(target[key])target[key]=add(pivot,rotateVector(sub(target[key],pivot),v,unit(flat)));
          }
        }
        // Prevent penetration on swing feet too, without treating them as planted.
        const lift=Math.max(0,floor+sole-Math.min(...[target.heel,target.toe].filter(Boolean).map(p=>p.y)));
        if(lift)for(const key of ["ankle","heel","toe"])if(target[key])target[key].y+=lift;
        feet[i][side]={...target,weight:Math.max(wh,wt),constrained:!!(ah||at)||lift>0};
      }
    }
    const rootCorrections=frames.map(()=>zero());
    if(world){
      for(let i=0;i<N;i++){let delta=zero(),sum=0;
        for(const side of ["L","R"]){const foot=feet[i][side],a=LEGS[side][2];if(foot&&foot.weight){delta=add(delta,mul(sub(foot.ankle,frames[i][a]),foot.weight));sum+=foot.weight;}}
        rootCorrections[i]=sum?mul(delta,1/sum):zero();
      }
      // Carry a smooth coordinate correction through flight. Resetting it to
      // zero at takeoff would introduce a new discontinuity into the root path.
      const free=i=>frames[i][23]&&frames[i][24]&&!["L","R"].some(s=>feet[i][s]&&feet[i][s].constrained);
      for(let a=0;a<N;){if(!free(a)){a++;continue;}let b=a;while(b+1<N&&free(b+1)&&!breakBefore[b+1])b++;
        const p=a>0&&!breakBefore[a]?rootCorrections[a-1]:null,q=b+1<N&&!breakBefore[b+1]?rootCorrections[b+1]:null;
        if(p||q)for(let i=a;i<=b;i++)rootCorrections[i]=p&&q?mix(p,q,(times[i]-times[a-1])/(times[b+1]-times[a-1])):{...(p||q)};
        a=b+1;
      }
      if(blend>0){const source=rootCorrections.map(p=>({...p}));
        for(let i=0;i<N;i++){let sum=source[i],weight=1;
          for(const sign of [-1,1])for(let k=i+sign;k>=0&&k<N&&Math.abs(times[k]-times[i])<=blend;k+=sign){if(breakBefore[sign<0?k+1:k]||!frames[k][23]||!frames[k][24])break;const w=1-Math.abs(times[k]-times[i])/(blend+dt);sum=add(sum,mul(source[k],w));weight+=w;}
          rootCorrections[i]=mul(sum,1/weight);
        }
      }
    }
    const output=frames.map(f=>f.map(clone)),previousBend={};
    for(let i=0;i<N;i++){
      if(breakBefore[i]){previousBend.L=null;previousBend.R=null;}
      const f=frames[i],out=output[i];let delta=rootCorrections[i];
      if(world){
        // Project the pelvis into both leg reachability regions; lengths never stretch.
        for(let n=0;n<12;n++)for(const side of ["L","R"]){const ids=LEGS[side],foot=feet[i][side],lens=lengths[side];if(!foot||!f[ids[0]]||!lens)continue;
          if(!foot.constrained)continue;
          const hip=add(f[ids[0]],delta),v=sub(foot.ankle,hip),d=length(v),reach=lens[0]+lens[1]-1e-6;
          if(d>reach)delta=add(delta,mul(unit(v),d-reach));
        }
        if(length(delta)>maxRoot)delta=mul(delta,maxRoot/length(delta));
        rootCorrections[i]=delta;
        for(let j=0;j<33;j++)if(out[j])out[j]={...out[j],...add(out[j],delta)};
      }
      for(const side of ["L","R"]){
        const [h,k,a,heel,toe]=LEGS[side],lens=lengths[side];
        if(!out[h]||!out[k]||!out[a]||!lens){previousBend[side]=null;continue;}
        const foot=world?feet[i][side]:null,target=foot?foot.ankle:out[a];
        const sol=solveTwoBone(out[h],out[k],target,lens[0],lens[1],previousBend[side]);previousBend[side]=sol.bend;
        out[k]={...out[k],...sol.knee};out[a]={...out[a],...sol.ankle};
        const residual=sub(sol.ankle,target);
        if(foot){if(foot.heel)out[heel]={...out[heel],...add(foot.heel,residual)};if(foot.toe)out[toe]={...out[toe],...add(foot.toe,residual)};}
        else{for(const j of [heel,toe])if(out[j])out[j]={...out[j],...add(out[j],residual)};}
        if(sol.unreachable)flags[i].unreachable.push(side);
      }
    }
    function measure(data){
      let penetration=0,float=0,slide=0,boneError=0,contactSamples=0;
      for(let i=0;i<N;i++)for(const side of ["L","R"]){const ids=LEGS[side],f=data[i],lens=lengths[side];
        if(lens&&f[ids[0]]&&f[ids[1]]&&f[ids[2]])boneError=Math.max(boneError,Math.abs(distance(f[ids[0]],f[ids[1]])-lens[0]),Math.abs(distance(f[ids[1]],f[ids[2]])-lens[1]));
        if(world)for(const [name,j]of [["heel",ids[3]],["toe",ids[4]]])if(f[j]){
          penetration=Math.max(penetration,floor+sole-f[j].y);
          const anchor=resolvedAnchors[side][name][i];if(anchor&&weights[side][name][i]>=.999){contactSamples++;float=Math.max(float,f[j].y-sole-floor);slide=Math.max(slide,Math.hypot(f[j].x-anchor.x,f[j].z-anchor.z));}
        }
      }
      return {maxLegLengthError:boneError,maxPenetration:world?Math.max(0,penetration):null,maxContactFloating:world?Math.max(0,float):null,maxFootAnchorErrorXZ:world?slide:null,contactSamples};
    }
    return {schemaVersion:1,frames:output,times:times.slice(),meta:Object.assign({},input.meta,{cleanup:"mocap3d-v1",groundY:floor,soleOffset:sole,groundConstraints:world?"enabled":"unavailable: hip-relative input has no global root trajectory"}),legLengths:lengths,contacts:tracks,contactWeights:weights,contactSegments:segments,footprints:resolvedAnchors,rootCorrections,flags,summary:{frames:N,interpolatedPoints:interpolated,outlierPoints:outliers,unreachableFrames:flags.filter(f=>f.unreachable.length).length,mode:world?"world-contact":"pose-only",before:measure(raw),after:measure(output)}};
  }
  NS.mocap3d={fromMediaPipe,attachRootTrajectory,cleanClip,solveTwoBone,LEGS};
})(window.CTA);
