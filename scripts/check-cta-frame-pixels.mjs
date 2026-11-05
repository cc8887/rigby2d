#!/usr/bin/env node
// SPDX-License-Identifier: MIT OR Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import { withBrowser, ROOT } from './cta-browser-runtime.mjs';
import { loadClassicReferenceRuntime } from './check-cta-frames.mjs';
import { compareReferenceFrames, createDefaultFrameCases } from '../src/extensions/cta/frame-comparison.js';

const args = process.argv.slice(2), options = { outputDir: path.join(ROOT, 'test/cta-browser/reports/frame-pixels') }, selected = [];
let duration = 2, fps = 30, selfTest = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i], next = args[i + 1];
  if (arg === '--self-test') { selfTest = true; continue; }
  if (!['--url', '--out', '--case', '--duration', '--fps'].includes(arg) || !next || next.startsWith('--')) throw new Error('Usage: node scripts/check-cta-frame-pixels.mjs [--url VITE_URL] [--out DIRECTORY] [--case ID] [--duration 2] [--fps 30] [--self-test]');
  i++;
  if (arg === '--url') options.baseURL = next;
  if (arg === '--out') options.outputDir = path.resolve(next);
  if (arg === '--case') selected.push(next);
  if (arg === '--duration') duration = Number(next);
  if (arg === '--fps') fps = Number(next);
}
const cases = createDefaultFrameCases({ duration, fps }).filter(entry => !selected.length || selected.includes(entry.id));
if (!cases.length || selected.some(id => !cases.some(entry => entry.id === id))) throw new Error('No cases selected or unknown case ID');

await withBrowser(options, async ({ page, baseURL, outputDir }) => {
  // The original renderer is loaded as classic scripts in its own page. Disable
  // its live demo loop: every rendered frame below has an explicit timestamp.
  await page.addInitScript(() => { window.requestAnimationFrame = () => 0; });
  await page.goto(new URL('cta-lab/index.html', baseURL).href);
  await page.waitForFunction(() => !!window.CTA?.render?.drawMesh);
  const report = { label: 'Classic CTA demo / native Rigby: matched geometry and real renderer diagnostics',
    reference: 'Reviewed migrated classic scripts, not proprietary CTA software',
    rendering: 'Reference: fresh flat triangle fills. Native renderer: warped rest-baked palette texture, bilinear filtering and 2x2 supersampling. Matched layer: native drawSkeletonGeometry positions/indices with the same classic flat-fill contract.',
    scope: 'The shared synthetic palette is a rendering fixture, not an independent palette/asset-authoring check. UVs and ordered topology are checked separately against independent classic rest geometry.',
    numericPassed: true, matchedGeometryPassed: true, nativeRendererPassed: true,
    selfTests: { requested: selfTest, passed: null, checks: [] }, passed: true, cases: [] };
  for (const entry of cases) {
    const numeric = await compareReferenceFrames({ cases: [entry], referenceFactory: loadClassicReferenceRuntime,
      meshOptions: { spacing: 24 }, includeGeometry: true, roundTrips: [] });
    const comparison = numeric.cases[0];
    const rendered = await page.evaluate(async ({ comparison, selfTest }) => {
      const { Skeleton } = await import('/src/core/model.js');
      const { Pose } = await import('/src/core/pose.js');
      const { imageLookup } = await import('/src/core/draw.js');
      const { SoftRenderer } = await import('/src/editor/raster.js');
      const { compareFrameImages } = await import('/src/extensions/cta/frame-image-metrics.js');
      const { MATCHED_GEOMETRY_LIMITS, collectNativeDraws, checkNativeDraws, drawMatchedGeometry, runRenderingSelfTests } = await import('/test/cta-browser/frame-rendering.mjs');
      const width = 480, height = 320, geometry = comparison.geometry, [ox, oy] = geometry.origin;
      const triangles = Array.from({ length: geometry.triangles.length / 3 }, (_, i) => geometry.triangles.slice(i * 3, i * 3 + 3));
      const mesh = { tris: triangles };
      const source = document.createElement('canvas'); source.width = geometry.width; source.height = geometry.height;
      const sourceContext = source.getContext('2d', { willReadFrequently: true });
      const points = flat => Array.from({ length: flat.length / 2 }, (_, i) => ({ x: flat[i * 2], y: flat[i * 2 + 1] }));
      CTA.render.drawMesh(sourceContext, mesh, points(geometry.restVertices), { fill: true, fillAlpha: 1, domColor: geometry.triangleBones });
      const texture = { width: source.width, height: source.height, data: sourceContext.getImageData(0, 0, source.width, source.height).data };
      const snapshot = comparison.target?.snapshot;
      if (!snapshot) throw new Error('Pixel comparison requires the actual native target snapshot');
      const doc = Skeleton.fromObject(typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot);
      const animation = doc.animation(comparison.target.animationName);
      if (!animation) throw new Error('Pixel comparison target animation missing');
      const lookup = imageLookup({ [doc.extra.cta.reference.imageName]: texture });
      const native = new SoftRenderer(width, height, { x0: -ox, y1: oy, scale: 2 }, { smooth: true });
      const referenceCanvas = document.createElement('canvas'); referenceCanvas.width = width; referenceCanvas.height = height;
      const referenceContext = referenceCanvas.getContext('2d', { willReadFrequently: true });
      const matchedCanvas = document.createElement('canvas'); matchedCanvas.width = width; matchedCanvas.height = height;
      const matchedContext = matchedCanvas.getContext('2d', { willReadFrequently: true });
      const output = document.createElement('canvas'); output.width = width; output.height = height;
      const outputContext = output.getContext('2d');
      const encode = bytes => { outputContext.putImageData(new ImageData(new Uint8ClampedArray(bytes), width, height), 0, 0); return output.toDataURL('image/png').split(',')[1]; };
      const result = []; let selfTests = null;
      for (const frame of comparison.frames) {
        referenceContext.setTransform(1, 0, 0, 1, 0, 0); referenceContext.clearRect(0, 0, width, height);
        referenceContext.scale(.5, .5);
        CTA.render.drawMesh(referenceContext, mesh, points(frame.geometry.referenceVertices), { fill: true, fillAlpha: 1, domColor: geometry.triangleBones });
        const reference = referenceContext.getImageData(0, 0, width, height);
        const pose = new Pose(doc); pose.apply(doc, animation, frame.time, 1); pose.updateWorld(doc);
        const draws = collectNativeDraws(doc, pose, lookup);
        const nativeGeometryChecks = checkNativeDraws(draws, geometry);
        matchedContext.setTransform(1, 0, 0, 1, 0, 0); matchedContext.clearRect(0, 0, width, height); matchedContext.scale(.5, .5);
        drawMatchedGeometry(matchedContext, CTA.render, draws, geometry);
        const matched = matchedContext.getImageData(0, 0, width, height);
        const { heatmap: matchedHeatmap, ...matchedMetrics } = compareFrameImages(reference, matched, MATCHED_GEOMETRY_LIMITS);
        const matchedGeometry = { ...matchedMetrics, passed: matchedMetrics.passed && nativeGeometryChecks.passed };
        native.clear(); native.drawSkeleton(doc, pose, lookup);
        const actual = { width, height, data: native.resolve() };
        const { heatmap, ...metrics } = compareFrameImages(reference, actual);
        if (selfTest && !selfTests) selfTests = runRenderingSelfTests({ reference, draws, geometry, classicRenderer: CTA.render, width, height });
        result.push({ index: frame.index, time: frame.time, ...metrics, passed: metrics.passed && matchedGeometry.passed,
          nativeGeometryChecks, matchedGeometry, nativeRenderer: metrics,
          referencePNG: encode(reference.data), matchedPNG: encode(matched.data), matchedHeatmapPNG: encode(matchedHeatmap),
          actualPNG: encode(actual.data), heatmapPNG: encode(heatmap) });
      }
      return { frames: result, selfTests };
    }, { comparison, selfTest: selfTest && report.selfTests.passed === null });
    if (rendered.selfTests) report.selfTests = { requested: true, ...rendered.selfTests };
    const caseDir = path.join(outputDir, entry.id); fs.mkdirSync(caseDir, { recursive: true });
    const frames = rendered.frames.map(frame => {
      const prefix = String(frame.index).padStart(4, '0');
      for (const [key, name] of [['referencePNG', 'reference'], ['matchedPNG', 'matched'], ['matchedHeatmapPNG', 'matched-diff'], ['actualPNG', 'rigby'], ['heatmapPNG', 'diff']]) {
        fs.writeFileSync(path.join(caseDir, `${prefix}-${name}.png`), Buffer.from(frame[key], 'base64')); delete frame[key];
      }
      return { ...frame, images: { reference: `${entry.id}/${prefix}-reference.png`, matched: `${entry.id}/${prefix}-matched.png`, matchedDiff: `${entry.id}/${prefix}-matched-diff.png`, rigby: `${entry.id}/${prefix}-rigby.png`, diff: `${entry.id}/${prefix}-diff.png` } };
    });
    const summarize = (layer) => ({ passed: frames.every(frame => frame[layer].passed), firstFailure: frames.find(frame => !frame[layer].passed)?.index ?? null,
      minimumIoU: Math.min(...frames.map(frame => frame[layer].iou)), maxAlphaMAE: Math.max(...frames.map(frame => frame[layer].alphaMAE)), maxColorMAE: Math.max(...frames.map(frame => frame[layer].colorMAE)) });
    const matchedGeometry = summarize('matchedGeometry'), nativeRenderer = summarize('nativeRenderer');
    const result = { id: entry.id, name: entry.name, fps: comparison.config.fps, passed: numeric.passed && matchedGeometry.passed && nativeRenderer.passed,
      numericPassed: numeric.passed, matchedGeometryPassed: matchedGeometry.passed, nativeRendererPassed: nativeRenderer.passed,
      matchedGeometry, nativeRenderer, frames, firstFailure: frames.find(frame => !frame.passed)?.index ?? null,
      minimumIoU: Math.min(...frames.map(frame => frame.iou)), maxAlphaMAE: Math.max(...frames.map(frame => frame.alphaMAE)), maxColorMAE: Math.max(...frames.map(frame => frame.colorMAE)) };
    report.cases.push(result); report.numericPassed &&= result.numericPassed; report.matchedGeometryPassed &&= result.matchedGeometryPassed;
    report.nativeRendererPassed &&= result.nativeRendererPassed;
    report.passed = report.numericPassed && report.matchedGeometryPassed && report.nativeRendererPassed && report.selfTests.passed !== false;
    fs.writeFileSync(path.join(outputDir, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`${result.passed ? 'PASS' : 'FAIL'} ${entry.id}: ${frames.length} frames; matched=${matchedGeometry.passed ? 'PASS' : 'FAIL'} IoU=${matchedGeometry.minimumIoU.toFixed(8)} alpha=${matchedGeometry.maxAlphaMAE.toExponential(3)} color=${matchedGeometry.maxColorMAE.toExponential(3)}; native=${nativeRenderer.passed ? 'PASS' : 'FAIL'} IoU=${nativeRenderer.minimumIoU.toFixed(6)} alpha=${nativeRenderer.maxAlphaMAE.toFixed(6)} color=${nativeRenderer.maxColorMAE.toFixed(6)}`);
  }
  fs.writeFileSync(path.join(outputDir, 'frames.csv'), ['case,frame,time,passed,matched_passed,matched_iou,matched_alpha_mae,matched_color_mae,native_passed,native_iou,native_alpha_mae,native_color_mae,uv_passed,uv_max_error,topology_passed,winding_passed', ...report.cases.flatMap(entry => entry.frames.map(frame => [entry.id, frame.index, frame.time, frame.passed,
    frame.matchedGeometry.passed, frame.matchedGeometry.iou, frame.matchedGeometry.alphaMAE, frame.matchedGeometry.colorMAE,
    frame.nativeRenderer.passed, frame.nativeRenderer.iou, frame.nativeRenderer.alphaMAE, frame.nativeRenderer.colorMAE,
    frame.nativeGeometryChecks.uvsMatch, frame.nativeGeometryChecks.uvMaxError, frame.nativeGeometryChecks.topologyMatches, frame.nativeGeometryChecks.windingMatches].join(',')))].join('\n') + '\n');
  fs.writeFileSync(path.join(outputDir, 'index.html'), pixelHtml(report));
  if (!report.passed) process.exitCode = 1;
  if (selfTest) console.log(`Renderer fault-injection self-tests: ${report.selfTests.passed ? 'PASS' : 'FAIL'} (${report.selfTests.checks.length} checks)`);
  console.log(`Pixel report: ${path.join(outputDir, 'index.html')}`);
});

function pixelHtml(report) {
  // Labels and image paths are fixed local fixtures; escape JSON before embedding in a script.
  const safe = JSON.stringify(report).replaceAll('<', '\\u003c');
  const status = (passed) => passed ? 'PASS' : 'FAIL';
  return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>CTA / Rigby frame pixels</title>
<style>body{background:#111a22;color:#dbe5ed;font:14px system-ui;max-width:1500px;margin:24px auto;padding:0 20px}nav{display:flex;gap:14px;align-items:center;flex-wrap:wrap}select,input,button{font:inherit;padding:7px}main{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}img{width:100%;background:repeating-conic-gradient(#172632 0 25%,#213440 0 50%) 0/16px 16px}input{width:min(650px,60vw)}.bad{color:#ff998c}.good{color:#82dfb6}small{color:#a7bcc9}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}td,th{text-align:left;padding:6px;border-bottom:1px solid #314653}tbody tr{cursor:pointer}</style>
<h1>原演示 / Rigby 逐帧绘制对照</h1>
<p class="${report.passed ? 'good' : 'bad'}">总结果 ${status(report.passed)} — ${report.cases.length} 场景，${report.cases.reduce((sum, entry) => sum + entry.frames.length, 0)} 帧。默认命令会在原生软件渲染未达阈值时退出 1。</p>
<p>原生数值 ${status(report.numericPassed)} · 匹配绘制契约的几何 ${status(report.matchedGeometryPassed)} · 原生软件渲染 ${status(report.nativeRendererPassed)}${report.selfTests.requested ? ` · 故障注入 ${status(report.selfTests.passed)} (${report.selfTests.checks.length})` : ''}</p>
<p>原演示每帧重新填充彩色三角形；原生软件渲染使用静止时烘焙的 palette 纹理，经 UV 变形、双线性采样和 2×2 超采样。两者的绘制语义存在差异，真实差异与原阈值完整保留。</p>
<small>匹配层只将原生 drawSkeletonGeometry 实际输出的顶点和索引用同一 classic Canvas flat-fill 规则绘制，独立检查 UV、拓扑及反射后的绕序；不替换成参考顶点。两层使用受控合成 palette（lightness 40），不是编辑器主视口截图，也不是 CTA 专有软件对照。像素误差以前景并集归一化。</small>
<nav><label>场景 <select id="cases"></select></label><label>对照层 <select id="mode"><option value="nativeRenderer">原生软件渲染（真实纹理差异）</option><option value="matchedGeometry">匹配 Canvas 几何</option></select></label><button id="play">播放 / 暂停</button><input aria-label="帧" id="time" type="range" min="0" step="1"><b id="label"></b></nav>
<p id="metrics"></p><p id="contract"></p><main><section><h3>原演示 classic Canvas</h3><img alt="参考帧" id="reference"></section><section><h3 id="actual-title">Rigby</h3><img alt="Rigby 帧" id="actual"></section><section><h3>差异图 ×8</h3><img alt="差异图" id="diff"></section></main>
<h2>所选层的逐帧指标</h2><table><thead><tr><th>Frame</th><th>Time</th><th>IoU</th><th>Alpha MAE</th><th>Color MAE</th><th>Result</th><th>Native UV / topology</th></tr></thead><tbody id="rows"></tbody></table>
<script>const report=${safe};
const c=document.querySelector('#cases'),t=document.querySelector('#time'),mode=document.querySelector('#mode');
for(const entry of report.cases)c.add(new Option(entry.name,entry.id));let timer;
const selected=()=>report.cases.find(entry=>entry.id===c.value),result=value=>value?'PASS':'FAIL';
function draw(){const entry=selected(),frame=entry.frames[Number(t.value)],metrics=frame[mode.value],matched=mode.value==='matchedGeometry';
document.querySelector('#label').textContent='frame '+frame.index+' / '+(entry.frames.length-1)+' — '+frame.time.toFixed(4)+'s';
document.querySelector('#metrics').textContent='IoU '+metrics.iou.toFixed(8)+' | alpha MAE '+metrics.alphaMAE.toExponential(4)+' | color MAE '+metrics.colorMAE.toExponential(4)+' | '+result(metrics.passed)+' | limits '+JSON.stringify(metrics.limits);
const contract=frame.nativeGeometryChecks;document.querySelector('#contract').textContent='Native UV '+result(contract.uvsMatch)+' (max '+contract.uvMaxError+') · topology '+result(contract.topologyMatches)+' · winding '+result(contract.windingMatches)+(contract.issues.length?' · '+contract.issues.join(', '):'');
document.querySelector('#actual-title').textContent=matched?'原生几何 → classic Canvas':'原生 Rigby 软件渲染';
document.querySelector('#reference').src=frame.images.reference;document.querySelector('#actual').src=frame.images[matched?'matched':'rigby'];document.querySelector('#diff').src=frame.images[matched?'matchedDiff':'diff'];}
function rows(){document.querySelector('#rows').innerHTML=selected().frames.map(frame=>{const metrics=frame[mode.value],check=frame.nativeGeometryChecks;return '<tr class="'+(metrics.passed?'good':'bad')+'" data-frame="'+frame.index+'"><td>'+frame.index+'</td><td>'+frame.time.toFixed(6)+'</td><td>'+metrics.iou.toFixed(8)+'</td><td>'+metrics.alphaMAE.toExponential(4)+'</td><td>'+metrics.colorMAE.toExponential(4)+'</td><td>'+result(metrics.passed)+'</td><td>'+result(check.uvsMatch)+' / '+result(check.topologyMatches&&check.windingMatches)+'</td></tr>'}).join('');}
function choose(){t.max=selected().frames.length-1;t.value=0;rows();draw();}
c.onchange=choose;mode.onchange=()=>{rows();draw();};t.oninput=draw;
document.querySelector('#rows').onclick=event=>{const row=event.target.closest('[data-frame]');if(row){t.value=row.dataset.frame;draw();}};
document.querySelector('#play').onclick=()=>{if(timer){clearInterval(timer);timer=null;}else timer=setInterval(()=>{t.value=(Number(t.value)+1)%(Number(t.max)+1);draw();},1000/(selected().fps||30));};choose();</script></html>`;
}
