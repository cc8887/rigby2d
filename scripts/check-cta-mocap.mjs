#!/usr/bin/env node
// SPDX-License-Identifier: MIT OR Apache-2.0
// Actual file input -> mapping/preview -> timeline -> undo -> .rigby save/reopen.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {withBrowser,ROOT,dismissEditorStartup} from './cta-browser-runtime.mjs';
import {mocapFixture} from '../test/mocap-fixture.js';
const args=process.argv.slice(2),options={outputDir:path.join(ROOT,'test/cta-browser/reports/mocap')};
let motionFile;
for(let i=0;i<args.length;i++) {
  const flag=args[i],arg=args[++i];
  if(!arg||!['--out','--motion','--url'].includes(flag))throw new Error('Usage: check-cta-mocap.mjs [--motion file.json] [--out directory] [--url URL]');
  if(flag==='--motion')motionFile=path.resolve(arg);else options[flag==='--out'?'outputDir':'baseURL']=flag==='--out'?path.resolve(arg):arg;
}
await withBrowser({ ...options, locale: 'zh-CN' },async({page,baseURL,outputDir})=>{
  const report={schema:'rigby-mocap-browser/1',status:'running',source:motionFile??'analytic fixture',errors:[],checks:[]};
  const write=()=>fs.writeFile(path.join(outputDir,'mocap-report.json'),JSON.stringify(report,null,2));
  page.on('pageerror',e=>report.errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.addInitScript(()=>Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:undefined}));
  const dialog=()=>page.getByRole('dialog',{name:'CTA 工具箱',exact:true});
  const open=async()=>{await page.locator('.menu-title[data-title="Scripts"]').click();await page.getByText('CTA 工具箱…',{exact:true}).click();await dialog().waitFor();};
  const close=()=>dialog().getByRole('button',{name:'关闭',exact:true}).click();
  const snapshot=()=>page.evaluate(()=>window.rigby.app.doc.toSnapshot());
  try {
    await page.goto(baseURL);await page.waitForFunction(()=>!!window.rigby?.app);
    await dismissEditorStartup(page);await open();
    await dialog().getByRole('tab',{name:'CTA 参考角色',exact:true}).click();
    await dialog().getByLabel('网格间距',{exact:true}).fill('30');
    await dialog().getByRole('button',{name:'创建 CTA 参考角色',exact:true}).click();
    await page.waitForFunction(()=>!!window.rigby.app.doc.extra.cta?.reference);
    await dialog().getByRole('tab',{name:'3D 动捕导入',exact:true}).click();
    const input=dialog().getByLabel('清理后的 3D 动作 JSON',{exact:true});
    await input.setInputFiles({name:'wrong.json',mimeType:'application/json',buffer:Buffer.from('{"schemaVersion":1,"cleaned":{"meta":{"space":"hip-relative"}}}')});
    await page.waitForFunction(()=>document.querySelector('.cta-status').dataset.error==='true');
    assert.equal(await dialog().getByRole('button',{name:'烘焙为新动画',exact:true}).isDisabled(),true);
    report.checks.push('hip-relative input rejected');
    if(motionFile)await input.setInputFiles(motionFile);
    else {const {data}=mocapFixture(60);data.world.forEach((f,i)=>{f[18][0]+=.05*Math.sin(i*.15);});
      await input.setInputFiles({name:'cleaned-motion.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});}
    const preview=dialog().getByRole('button',{name:'预览映射动作',exact:true});await preview.waitFor();
    await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='预览映射动作')?.disabled);
    const before=await snapshot();await preview.click();
    const bake=dialog().getByRole('button',{name:'烘焙为新动画',exact:true});await bake.waitFor({state:'visible'});
    await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='烘焙为新动画')?.disabled);
    assert.equal(await snapshot(),before);report.checks.push('preview does not mutate project');
    const canvas=dialog().getByLabel('动捕角色映射预览',{exact:true});
    const hash=()=>canvas.evaluate(c=>c.toDataURL());const first=await hash();
    await dialog().getByLabel('动捕预览帧',{exact:true}).fill('28');assert.notEqual(await hash(),first);
    await dialog().getByRole('button',{name:'播放 / 暂停预览',exact:true}).click();
    await page.waitForFunction(()=>+document.querySelector('input[aria-label="动捕预览帧"]').value>30);
    await dialog().getByRole('button',{name:'播放 / 暂停预览',exact:true}).click();
    const originalYaw=await dialog().getByLabel('投影水平角',{exact:true}).inputValue();
    await dialog().getByLabel('投影水平角',{exact:true}).fill('15');assert.equal(await bake.isDisabled(),true);
    await dialog().getByLabel('投影水平角',{exact:true}).fill(originalYaw);await preview.click();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='烘焙为新动画')?.disabled);
    await canvas.screenshot({path:path.join(outputDir,'mocap-preview.png')});
    report.reviewFrames=[];
    const maxFrame=Number(await dialog().getByLabel('动捕预览帧',{exact:true}).getAttribute('max'));
    for(const f of [217,660,1370,1384,1594].filter(f=>f<=maxFrame)){
      await dialog().getByLabel('动捕预览帧',{exact:true}).fill(String(f));
      await canvas.screenshot({path:path.join(outputDir,`mocap-frame-${f}.png`)});report.reviewFrames.push(f);
    }
    report.checks.push('seek, playback and stale-preview invalidation');
    await bake.click();await page.waitForFunction(()=>window.rigby.app.currentAnimation()?.extra.mocap);
    const baked=await snapshot();
    report.motion=await page.evaluate(()=>{const a=window.rigby.app.currentAnimation();return {name:a.name,duration:a.duration,bones:a.bones.length,keys:a.bones.reduce((s,b)=>s+b.rotate.length+b.translate.length,0),...a.extra.mocap.report};});
    assert.equal(report.motion.unreachableContacts,0);assert(report.motion.maxContactError<1e-5);
    assert(report.motion.maxFootPenetration<1e-5);
    if(motionFile){
      const raw=JSON.parse(await fs.readFile(motionFile,'utf8'));
      if(raw.sole){const refs=[[217,0],[1370,0],[1384,1],[1594,0]].filter(([f,s])=>raw.sole[f]&&raw.active?.[f]?.[s]===false)
        .map(([frame,side])=>({frame,side,sourceHeight:Math.min(raw.sole[frame][side*2][1],raw.sole[frame][side*2+1][1])}));
        report.liftChecks=await page.evaluate(async refs=>{
          const {Pose}=await import('/src/core/pose.js'),doc=window.rigby.app.doc,a=window.rigby.app.currentAnimation(),m=a.extra.mocap;
          return refs.map(ref=>{const p=new Pose(doc);p.apply(doc,a,ref.frame/30,1);p.updateWorld(doc);
            const i=doc.boneIndex(m.mapping[ref.side===0?'footL':'footR']),heel=p.world[i].apply([0,0]),toe=p.world[i].apply([doc.bones[i].length,0]);
            const actual=Math.min(heel[1],toe[1])-m.targetGroundY,expected=Math.max(0,ref.sourceHeight-m.sourceGroundY)*m.unitsPerMeter;
            return {...ref,actual,expected,error:Math.abs(actual-expected)};
          });
        },refs);
        for(const check of report.liftChecks)assert(check.error<1e-5,JSON.stringify(check));
      }
    }
    report.checks.push('native timeline contact residual and bone lengths');
    await close();await page.locator('body').click({position:{x:800,y:95}});
    await page.keyboard.press('Control+z');await page.waitForFunction(s=>window.rigby.app.doc.toSnapshot()===s,before);
    await page.keyboard.press('Control+y');await page.waitForFunction(s=>window.rigby.app.doc.toSnapshot()===s,baked);
    report.checks.push('exact undo/redo');
    const translated=text=>page.evaluate(async text=>(await import('/src/editor/i18n.js')).t(text),text);
    const downloadEvent=page.waitForEvent('download');await page.locator('.menu-title[data-title="File"]').click();await page.getByText(await translated('Save'),{exact:true}).click();
    const download=await downloadEvent,saved=path.join(outputDir,'mocap-saved.rigby');await download.saveAs(saved);
    await page.waitForFunction(()=>!window.rigby.app.dirty());const savedSnapshot=await snapshot();
    const chooserEvent=page.waitForEvent('filechooser');await page.locator('.menu-title[data-title="File"]').click();await page.getByText(await translated('Open…'),{exact:true}).click();
    await(await chooserEvent).setFiles(saved);await page.waitForFunction(s=>window.rigby.app.doc.toSnapshot()===s,savedSnapshot);
    report.checks.push('real .rigby download and file-chooser reopen');
    await page.screenshot({path:path.join(outputDir,'mocap-timeline.png'),fullPage:true});
    assert.deepEqual(report.errors,[]);report.status='passed';await write();console.log(JSON.stringify(report,null,2));
  }catch(error){report.status='failed';report.failure=error.stack;await page.screenshot({path:path.join(outputDir,'failure.png'),fullPage:true}).catch(()=>{});await write();throw error;}
});
