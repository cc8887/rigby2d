// SPDX-License-Identifier: MIT OR Apache-2.0
import { row, card, actionButton, captureLayout } from './workspace-ui.js';
import { t } from '../../editor/i18n.js';
import { h } from '../../editor/widgets.js';
import { readMocap, MOCAP_ROLES, suggestMocapMapping, suggestMocapMirror, mocapScale, mocapTargetGround, bakeMocap } from './mocap.js';

/** The file/preview lifetime belongs to one tab instance, not to the document. */
export function drawMocapWorkspace({app,content,report,mutate}) {
  const doc=app.doc, mapping=suggestMocapMapping(doc);
  let motion=null,preview=null,previewSnapshot=null,loading=0,playing=false,raf=0,start=0;

  const numeric=(label,value,min,max,step)=>h('input',{type:'number','aria-label':label,value,min,max,step});
  const file=h('input',{type:'file',accept:'.json,application/json','aria-label':t('Cleaned 3D motion JSON')});
  const summary=h('p',{},t('Choose a local file with cleaned world-space motion.'));
  const yaw=numeric(t('Projection yaw'),0,-360,360,1),scale=numeric(t('Character units per metre'),100,.001,100000,.1);
  const sourceGround=numeric(t('Source ground height'),0,-10000,10000,.001),targetGround=numeric(t('Character ground height'),mocapTargetGround(doc,mapping),-100000,100000,.1);
  const mirror=h('input',{type:'checkbox','aria-label':t('Mirror horizontally')}),contacts=h('input',{type:'checkbox',checked:true,'aria-label':t('Keep foot contact')});
  const name=h('input',{type:'text',value:'Mocap cleaned','aria-label':t('New animation name'),maxLength:120});
  const canvas=h('canvas',{width:900,height:460,'aria-label':t('Mapped skeleton preview')});
  const frame=h('input',{type:'range',min:0,max:0,value:0,step:1,'aria-label':t('Motion preview frame')});
  const stamp=h('span',{},t('No preview yet')),details=h('p',{});
  const options=()=>({name:name.value,mapping:{...mapping},yawDegrees:Number(yaw.value),scale:Number(scale.value),
    targetGround:Number(targetGround.value),mirror:mirror.checked,keepContacts:contacts.checked});
  const mapped={};
  const invalidate=()=>{preview=null;playing=false;cancelAnimationFrame(raf);bake.disabled=true;play.disabled=true;details.textContent=t('Settings changed. Preview again.');paint();stamp.textContent=t('No preview yet');};
  const mappingRows=MOCAP_ROLES.map(([role, name])=>{
    const label = t(name);
    const select=h('select',{'aria-label':t('Map {role}', { role: label })},h('option',{value:''},t('Unmapped')),
      doc.bones.map((b,i)=>h('option',{value:String(i),selected:mapping[role]===i},b.name)));
    select.value=mapping[role]===null?'':String(mapping[role]);
    select.onchange=()=>{mapping[role]=select.value===''?null:Number(select.value);invalidate();};mapped[role]=select;
    return row(label,select);
  });
  const checkDocument=()=>{if(app.doc!==doc)throw new Error(t('The character changed. Open the import again.'));};
  function paint() {
    const colors = getComputedStyle(document.documentElement);
    const ctx=canvas.getContext('2d');ctx.fillStyle=colors.getPropertyValue('--surface-0');ctx.fillRect(0,0,canvas.width,canvas.height);
    if(!preview)return;
    const f=Math.max(0,Math.min(preview.poses.length-1,Number(frame.value))),pose=preview.poses[f];
    const bound=preview.bounds,fit=Math.min(820/Math.max(1,bound[2]-bound[0]),380/Math.max(1,bound[3]-bound[1]));
    const at=p=>[450+(p[0]-(bound[0]+bound[2])/2)*fit,420-(p[1]-bound[1])*fit];
    const line=(a,b,color,width=2)=>{ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(...at(a));ctx.lineTo(...at(b));ctx.stroke();};
    line([bound[0],preview.ground],[bound[2],preview.ground],colors.getPropertyValue('--line'),1);
    // Source overlay and target use a common, fixed fit for the complete take.
    const p=preview.projected[f],x0=preview.startX;
    for(const [, ,a,b] of MOCAP_ROLES.slice(1)) line([x0+p[a][0]*preview.scale,preview.ground+p[a][1]*preview.scale],
      [x0+p[b][0]*preview.scale,preview.ground+p[b][1]*preview.scale],colors.getPropertyValue('--fg-muted'),1.5);
    doc.bones.forEach((bone,i)=>{
      const m=pose.world[i],a=m.apply([0,0]),b=m.apply([bone.length,0]);line(a,b,colors.getPropertyValue('--ui-accent'),3);
      const xy=at(a);ctx.fillStyle=colors.getPropertyValue('--fg');ctx.beginPath();ctx.arc(...xy,3,0,Math.PI*2);ctx.fill();
    });
    ctx.font='14px system-ui';ctx.fillStyle=colors.getPropertyValue('--fg-muted');ctx.fillText(t('Source projection and target skeleton'),18,25);
    stamp.textContent=t('Frame {frame} · {seconds} s', { frame: f + ' / ' + (preview.poses.length - 1), seconds: motion.times[f].toFixed(3) }) + ' · ' +
      t('Contact (left / right): {left} / {right}', { left: Number(motion.active[f][0]), right: Number(motion.active[f][1]) });
  }
  const previewButton=actionButton(t('Preview mapped motion'), async()=>{
    try {
      checkDocument();playing=false;cancelAnimationFrame(raf);previewButton.disabled=true;
      report(t('Mapping motion and solving foot contacts…'));await new Promise(resolve=>setTimeout(resolve,0));
      if(!canvas.isConnected)return;
      const floor=Number(sourceGround.value);if(!Number.isFinite(floor))throw new Error(t('Enter a finite ground height.'));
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
      details.textContent=t('{frames} frames · contacts {contacts} · swing clearance {swing} · unreachable {unreachable} ({support} in contact) · contact error {contactError} · swing error {swingError} · penetration {penetration}', {
        frames: r.frames, contacts: r.contactSamples, swing: r.swingClearanceSamples, unreachable: r.unreachableSamples,
        support: r.unreachableContacts, contactError: r.maxContactError.toFixed(3), swingError: r.maxSwingError.toFixed(3),
        penetration: r.maxFootPenetration.toFixed(3),
      }) + ' ' + r.warnings.join(' ');
      report(t('Preview ready. Bake to add the animation.'));
    }catch(error){invalidate();report(error.message,true);}finally{previewButton.disabled=!motion;}}, { disabled: true });
  const bake=actionButton(t('Bake new animation'), ()=>{
    try {
      checkDocument();if(!preview||doc.toSnapshot()!==previewSnapshot)throw new Error(t('The character or settings changed. Preview again.'));
      const animation=preview.animation;
      mutate(()=>{doc.animations.push(animation);return animation;});invalidate();
    }catch(error){report(error.message,true);}}, { disabled: true, primary: true });
  const play=actionButton(t('Play or pause preview'), ()=>{
    playing=!playing;cancelAnimationFrame(raf);if(!playing)return;
    if(Number(frame.value)===motion.times.length-1)frame.value='0';
    start=performance.now()-motion.times[Number(frame.value)]*1000;
    function tick(now){if(!playing||!canvas.isConnected){playing=false;return;}
      const t=(now-start)/1000,duration=motion.times.at(-1);
      if(t>=duration){frame.value=String(motion.times.length-1);playing=false;paint();return;}
      let i=Number(frame.value);while(i+1<motion.times.length&&motion.times[i+1]<=t)i++;
      frame.value=String(i);paint();raf=requestAnimationFrame(tick);
    }raf=requestAnimationFrame(tick);}, { disabled: true });
  frame.oninput=()=>{playing=false;cancelAnimationFrame(raf);paint();};
  for(const input of [yaw,scale,sourceGround,targetGround,mirror,contacts,name]) input.addEventListener('input',invalidate);
  const auto=actionButton(t('Match target leg length'), ()=>{try{checkDocument();if(!motion)throw new Error(t('Choose a motion file first.'));scale.value=String(mocapScale(doc,motion,mapping));targetGround.value=String(mocapTargetGround(doc,mapping));invalidate();}catch(e){report(e.message,true);}});
  file.onchange=async()=>{
    const generation=++loading,selected=file.files[0];invalidate();motion=null;previewButton.disabled=true;
    try{
      if(!selected)return;if(selected.size>64*1024*1024)throw new Error(t('Motion JSON must be 64 MB or smaller.'));
      const input=readMocap(await selected.text());if(generation!==loading||!file.isConnected)return;
      checkDocument();motion=input;sourceGround.value=String(input.groundY);yaw.value=String(input.yawDegrees);
      mirror.checked=suggestMocapMirror(doc,input,mapping,input.yawDegrees);
      scale.value=String(mocapScale(doc,input,mapping));previewButton.disabled=false;
      summary.textContent=t('{source} · {count} frame(s) · {seconds} s', { source: selected.name, count: input.world.length, seconds: input.times.at(-1).toFixed(2) }) + (input.legacy ? ' ' + t('RGB motion detected.') : '');
      report(t('Motion loaded. Check the hip and leg mappings.'));
    }catch(error){if(generation===loading){summary.textContent=t('Motion not loaded');report(error.message,true);}}
  };
  content.append(h('p',{class:'ui-hint'},t('Import cleaned world-space poses from after_data.json or rigby-mocap3d/1.')),
    captureLayout(
      card(t('Import and projection'),file,summary,row(t('New animation name'),name),row(t('Projection yaw (degrees)'),yaw),row(t('Mirror horizontally'),mirror),
        row(t('Source ground Y (metres)'),sourceGround),row(t('Units per metre'),scale),row(t('Character ground Y'),targetGround),auto,row(t('Keep foot contact'),contacts),
        h('p',{},t('Contacts use ankle and toe positions. Unreachable targets retain bone lengths.'))),
      card(t('Preview and bake'), canvas, h('div', { class: 'cta-mocap-timeline' }, frame, stamp),
        h('div', { class: 'buttons' }, previewButton, play, bake), details),
      card(t('Bone mapping'), h('p', {}, t('Map the hip for root motion. Leave unused bones unmapped.')), mappingRows),
    ));
  paint();
  return () => { loading++; playing = false; cancelAnimationFrame(raf); };
}
