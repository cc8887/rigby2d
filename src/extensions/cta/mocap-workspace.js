// SPDX-License-Identifier: MIT OR Apache-2.0
import { h } from '../../editor/widgets.js';
import { readMocap, MOCAP_ROLES, suggestMocapMapping, suggestMocapMirror, mocapScale, mocapTargetGround, bakeMocap } from './mocap.js';

/** The file/preview lifetime belongs to one tab instance, not to the document. */
export function drawMocapWorkspace({app,content,report,mutate}) {
  const doc=app.doc, mapping=suggestMocapMapping(doc);
  let motion=null,preview=null,previewSnapshot=null,loading=0,playing=false,raf=0,start=0;
  const field=(label,input)=>h('label',{},h('span',{},label),input);
  const numeric=(label,value,min,max,step)=>h('input',{type:'number','aria-label':label,value,min,max,step});
  const file=h('input',{type:'file',accept:'.json,application/json','aria-label':'清理后的 3D 动作 JSON'});
  const summary=h('p',{},'选择本地清理结果；导入过程不上传文件。');
  const yaw=numeric('投影水平角',0,-360,360,1),scale=numeric('角色单位每米',100,.001,100000,.1);
  const sourceGround=numeric('源地面高度',0,-10000,10000,.001),targetGround=numeric('角色地面高度',mocapTargetGround(doc,mapping),-100000,100000,.1);
  const mirror=h('input',{type:'checkbox','aria-label':'水平镜像'}),contacts=h('input',{type:'checkbox',checked:true,'aria-label':'保持支撑脚接触'});
  const name=h('input',{type:'text',value:'Mocap cleaned','aria-label':'新动画名称',maxLength:120});
  const canvas=h('canvas',{width:900,height:460,'aria-label':'动捕角色映射预览'});
  const frame=h('input',{type:'range',min:0,max:0,value:0,step:1,'aria-label':'动捕预览帧'});
  const stamp=h('span',{},'尚未预览'),details=h('p',{});
  const options=()=>({name:name.value,mapping:{...mapping},yawDegrees:Number(yaw.value),scale:Number(scale.value),
    targetGround:Number(targetGround.value),mirror:mirror.checked,keepContacts:contacts.checked});
  const mapped={};
  const invalidate=()=>{preview=null;playing=false;cancelAnimationFrame(raf);bake.disabled=true;play.disabled=true;details.textContent='预览已失效，请重新预览。';paint();stamp.textContent='尚未预览';};
  const mappingRows=MOCAP_ROLES.map(([role,label])=>{
    const select=h('select',{'aria-label':`映射 ${label}`},h('option',{value:''},'不驱动'),
      doc.bones.map((b,i)=>h('option',{value:String(i),selected:mapping[role]===i},b.name)));
    select.value=mapping[role]===null?'':String(mapping[role]);
    select.onchange=()=>{mapping[role]=select.value===''?null:Number(select.value);invalidate();};mapped[role]=select;
    return field(label,select);
  });
  const checkDocument=()=>{if(app.doc!==doc)throw new Error('当前角色已切换，请重新打开动捕导入');};
  function paint() {
    const ctx=canvas.getContext('2d');ctx.fillStyle='#101920';ctx.fillRect(0,0,canvas.width,canvas.height);
    if(!preview)return;
    const f=Math.max(0,Math.min(preview.poses.length-1,Number(frame.value))),pose=preview.poses[f];
    const bound=preview.bounds,fit=Math.min(820/Math.max(1,bound[2]-bound[0]),380/Math.max(1,bound[3]-bound[1]));
    const at=p=>[450+(p[0]-(bound[0]+bound[2])/2)*fit,420-(p[1]-bound[1])*fit];
    const line=(a,b,color,width=2)=>{ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(...at(a));ctx.lineTo(...at(b));ctx.stroke();};
    line([bound[0],preview.ground],[bound[2],preview.ground],'#66839a',1);
    // Source overlay and target use a common, fixed fit for the complete take.
    const p=preview.projected[f],x0=preview.startX;
    for(const [, ,a,b] of MOCAP_ROLES.slice(1)) line([x0+p[a][0]*preview.scale,preview.ground+p[a][1]*preview.scale],
      [x0+p[b][0]*preview.scale,preview.ground+p[b][1]*preview.scale],'#526e85',1.5);
    doc.bones.forEach((bone,i)=>{
      const m=pose.world[i],a=m.apply([0,0]),b=m.apply([bone.length,0]);line(a,b,'#81d8b3',3);
      const xy=at(a);ctx.fillStyle='#e7f5fb';ctx.beginPath();ctx.arc(...xy,3,0,Math.PI*2);ctx.fill();
    });
    ctx.font='14px system-ui';ctx.fillStyle='#b8cbd9';ctx.fillText('灰蓝：清理后的投影　绿色：当前角色骨架　固定共同视图',18,25);
    stamp.textContent=`f${f} / ${preview.poses.length-1} · ${motion.times[f].toFixed(3)} s · 接触 L ${motion.active[f][0]?'●':'○'} / R ${motion.active[f][1]?'●':'○'}`;
  }
  const previewButton=h('button',{class:'cta-primary',disabled:true,onclick:async()=>{
    try {
      checkDocument();playing=false;cancelAnimationFrame(raf);previewButton.disabled=true;
      report('正在投影、映射与计算目标角色接触…');await new Promise(resolve=>setTimeout(resolve,0));
      if(!canvas.isConnected)return;
      const floor=Number(sourceGround.value);if(!Number.isFinite(floor))throw new Error('源地面高度必须有限');
      const input={...motion,groundY:floor};
      const result=bakeMocap(doc,input,options());checkDocument();preview=result;previewSnapshot=doc.toSnapshot();
      const points=result.poses.flatMap(p=>p.world.flatMap((m,i)=>[m.apply([0,0]),m.apply([doc.bones[i].length,0])]));
      // Stream bounds rather than spreading all take values into Math.min/max.
      const bounds=[Infinity,Infinity,-Infinity,-Infinity];
      const include=([x,y])=>{bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);};
      points.forEach(include);preview.startX=result.poses[0].world[mapping.pelvis].apply([0,0])[0];
      result.projected.forEach(f=>f.forEach(p=>include([preview.startX+p[0]*result.scale,result.ground+p[1]*result.scale])));
      bounds[1]=Math.min(bounds[1],result.ground);preview.bounds=bounds;
      frame.max=String(result.poses.length-1);frame.value='0';paint();bake.disabled=false;play.disabled=false;
      const r=result.report;
      details.textContent=`${r.frames} 帧 · 接触样本 ${r.contactSamples} · 摆动脚防穿地 ${r.swingClearanceSamples} · 不可达 ${r.unreachableSamples}（接触 ${r.unreachableContacts}） · 接触残差 ${r.maxContactError.toFixed(3)} · 摆动残差 ${r.maxSwingError.toFixed(3)} · 足部代理穿地 ${r.maxFootPenetration.toFixed(3)} 角色单位。${r.warnings.join(' ')}`;
      report('预览已生成，尚未修改角色。确认映射与动作后烘焙到主时间轴。');
    }catch(error){invalidate();report(error.message,true);}finally{previewButton.disabled=!motion;}
  }},'预览映射动作');
  const bake=h('button',{class:'cta-primary',disabled:true,onclick:()=>{
    try {
      checkDocument();if(!preview||doc.toSnapshot()!==previewSnapshot)throw new Error('角色或设置已变化，请重新预览');
      const animation=preview.animation;
      mutate(()=>{doc.animations.push(animation);return animation;});invalidate();
    }catch(error){report(error.message,true);}
  }},'烘焙为新动画');
  const play=h('button',{disabled:true,onclick:()=>{
    playing=!playing;cancelAnimationFrame(raf);if(!playing)return;
    if(Number(frame.value)===motion.times.length-1)frame.value='0';
    start=performance.now()-motion.times[Number(frame.value)]*1000;
    function tick(now){if(!playing||!canvas.isConnected){playing=false;return;}
      const t=(now-start)/1000,duration=motion.times.at(-1);
      if(t>=duration){frame.value=String(motion.times.length-1);playing=false;paint();return;}
      let i=Number(frame.value);while(i+1<motion.times.length&&motion.times[i+1]<=t)i++;
      frame.value=String(i);paint();raf=requestAnimationFrame(tick);
    }raf=requestAnimationFrame(tick);
  }},'播放 / 暂停预览');
  frame.oninput=()=>{playing=false;cancelAnimationFrame(raf);paint();};
  for(const input of [yaw,scale,sourceGround,targetGround,mirror,contacts,name]) input.addEventListener('input',invalidate);
  const auto=h('button',{onclick:()=>{try{checkDocument();if(!motion)throw new Error('请先选择动作');scale.value=String(mocapScale(doc,motion,mapping));targetGround.value=String(mocapTargetGround(doc,mapping));invalidate();}catch(e){report(e.message,true);}}},'按目标腿长匹配比例');
  file.onchange=async()=>{
    const generation=++loading,selected=file.files[0];invalidate();motion=null;previewButton.disabled=true;
    try{
      if(!selected)return;if(selected.size>64*1024*1024)throw new Error('动作 JSON 不得超过 64 MB');
      const input=readMocap(await selected.text());if(generation!==loading||!file.isConnected)return;
      checkDocument();motion=input;sourceGround.value=String(input.groundY);yaw.value=String(input.yawDegrees);
      mirror.checked=suggestMocapMirror(doc,input,mapping,input.yawDegrees);
      scale.value=String(mocapScale(doc,input,mapping));previewButton.disabled=false;
      summary.textContent=`${selected.name} · ${input.world.length} 帧 · ${input.times.at(-1).toFixed(2)} 秒 · 世界坐标 / 米 / Y 向上。${input.legacy?'已识别 RGB 清理结果。':''}`;
      report('动作已读取，请检查髋骨、左右腿及其他部位映射。');
    }catch(error){if(generation===loading){summary.textContent='动作未载入';report(error.message,true);}}
  };
  content.append(h('p',{class:'cta-note'},'先在本地完成 GVHMR / RGB MoCap 清理，再选择 after_data.json 或 rigby-mocap3d/1。固定正交投影保留世界高度；不会使用原视频相机重新拟合。原二维路径保持不变。'),
    h('div',{class:'cta-mocap-layout'},
      h('section',{class:'cta-card'},h('h3',{},'导入与投影'),file,summary,field('新动画名称',name),field('投影水平角（度）',yaw),field('水平镜像',mirror),
        field('源地面 Y（米）',sourceGround),field('角色单位 / 米',scale),field('角色地面 Y',targetGround),auto,field('保持支撑脚接触',contacts),
        h('p',{},'接触保持使用目标脚骨的脚踝 / 脚尖代理，不代表真实鞋底或网格碰撞。不可达目标保留骨长并报告残差。')),
      h('section',{class:'cta-card'},h('h3',{},'角色骨骼映射'),h('p',{},'髋骨承接根位移；独立场景 root 保持不动。左右按解剖侧映射。可将不需要驱动的部位留空。'),mappingRows)),
    h('section',{class:'cta-card cta-mocap-preview'},h('h3',{},'预览与烘焙'),previewButton,' ',play,' ',bake,canvas,
      h('div',{class:'cta-mocap-timeline'},frame,stamp),details));
  paint();
}
