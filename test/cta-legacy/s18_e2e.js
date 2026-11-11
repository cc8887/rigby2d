/* Real-video S18 acceptance through an existing local Edge CDP endpoint.
 * Run the local HTTP server/Edge first, then: node test/s18_e2e.js
 * Writes new evidence only to .agent/e2e/fix; never changes the source media.
 */
"use strict";
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "../../public/cta-lab");
const OUT = path.join(ROOT, ".agent/e2e/fix");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const write = (file, data) => fs.writeFileSync(path.join(OUT, file), JSON.stringify(data, null, 2));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const target = await (await fetch("http://127.0.0.1:9223/json/new?about:blank", { method: "PUT", signal: AbortSignal.timeout(10000) })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map(), exceptions = [], logs = [], networkErrors = [];
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      const p = pending.get(msg.id); if (!p) return;
      pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params);
    else if (msg.method === "Runtime.consoleAPICalled" || msg.method === "Log.entryAdded") logs.push(msg);
    else if (msg.method === "Network.responseReceived" && msg.params.response.status >= 400) networkErrors.push(msg.params.response);
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 60000);
      pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  const start = Date.now();
  try {
    for (const method of ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"]) await send(method);
    await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__s18E2E = { statuses: [] };
      new MutationObserver(() => {
        const text = document.getElementById('vmStatus')?.textContent;
        const rows = window.__s18E2E.statuses;
        if (text && rows[rows.length - 1]?.text !== text) rows.push({at: Date.now(), text});
      }).observe(document, {subtree: true, childList: true, characterData: true});
    ` });
    await send("Page.navigate", { url: "http://127.0.0.1:10016/index.html?stage=s18&video=/test/e2e_media/mocap_sample.mp4" });
    await send("Page.bringToFront");
    for (let i = 0; i < 150; i++) {
      if (await evaluate("!!window.CTA?.stages?.stageConfig")) break;
      await delay(200);
    }
    await evaluate(`(() => {
      const probe = window.__s18E2E, stages = CTA.stages, config = stages.stageConfig;
      stages.stageConfig = function(id, params) {
        const c = config(id, params), build = c.build;
        if (id === 's18') c.build = function(ctx, t, pipe) {
          probe.pipe = pipe; probe.time = probe.fixedTime ?? t;
          return build(ctx, probe.time, pipe);
        };
        return c;
      };
      const deform = CTA.skin.Pipeline.prototype.deform;
      CTA.skin.Pipeline.prototype.deform = function(t, options) {
        const res = deform.call(this, t, options);
        probe.result = res; probe.sampleTime = t; return res;
      };
      document.querySelector('[data-id="s18"]').click();
    })()`);
    let ready = false, prev = "", lastPrint = 0;
    while (Date.now() - start < 15 * 60 * 1000) {
      const status = await evaluate("document.getElementById('vmStatus')?.textContent || ''");
      if (status !== prev && Date.now() - lastPrint >= 20000) {
        console.log(Math.round((Date.now() - start) / 1000) + "s " + status); lastPrint = Date.now();
      }
      prev = status;
      if (/失败:/.test(status)) throw new Error(status);
      if (/视频动作就绪/.test(status)) {
        // Other inspection tabs can suspend this page's animation frames.
        await send("Page.bringToFront");
        if (await evaluate("!!window.__s18E2E.pipe?.vmocapVideo?.clip")) { ready = true; break; }
      }
      await delay(2000);
    }
    assert.ok(ready, "video must become ready within 15 minutes");
    const readyMs = Date.now() - start;
    const capture = await evaluate(`(() => {
      const p = __s18E2E.pipe, s = p.vmSession.getState();
      return {state: {phase:s.phase, delegate:s.delegate, frameCount:s.frameCount},
        capture:s.capture, clip:p.vmocapVideo.clip, curveRanges:p.vmocapVideo.curveRanges,
        meshStats:p.mesh.stats, statuses:__s18E2E.statuses};
    })()`);
    write("codex_s18_fix_capture.json", capture);
    const shots = [];
    async function screenshot(name, fixedTime) {
      await send("Page.bringToFront");
      const targetTime = fixedTime == null ? await evaluate("__s18E2E.sampleTime") : Number(fixedTime);
      await evaluate(`__s18E2E.fixedTime = ${targetTime}`);
      let rendered = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await evaluate(`Math.abs(__s18E2E.sampleTime - ${targetTime}) < 1e-9`)) { rendered = true; break; }
        await delay(50);
      }
      assert.ok(rendered, "render the requested timestamp before capturing " + name);
      await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      const sample = await evaluate(`(() => {
        const p = __s18E2E.pipe, res = __s18E2E.result, clip = p.vmocapVideo.clip;
        let maxStretch = 0, longEdges = 0;
        const distance = (pts, a, b) => Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);
        for (const tri of p.mesh.tris) for (let k = 0; k < 3; k++) {
          const a = tri[k], b = tri[(k + 1) % 3], length = distance(res.verts, a, b);
          const ratio = length / distance(p.mesh.verts, a, b);
          maxStretch = Math.max(maxStretch, ratio);
          if (length > 60 && ratio > 3) longEdges++;
        }
        return {time:__s18E2E.sampleTime, frame:Math.floor(__s18E2E.sampleTime * 30),
          status:document.getElementById('vmStatus').textContent,
          joints:res.fk.joints, tips:res.fk.tips, pose:res.pose, maxStretch, longEdges};
      })()`);
      const { contentSize } = await send("Page.getLayoutMetrics");
      const png = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
        clip: {x:0, y:0, width:contentSize.width, height:contentSize.height, scale:1} });
      fs.writeFileSync(path.join(OUT, name + ".png"), Buffer.from(png.data, "base64"));
      sample.savedAt = new Date().toISOString(); sample.file = name + ".png";
      await evaluate("delete __s18E2E.fixedTime");
      execFileSync("D:/ffmpeg/bin/ffmpeg.exe", ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(sample.time),
        "-i", path.join(ROOT, "test/e2e_media/mocap_sample.mp4"), "-frames:v", "1", "-vf", "scale=405:720",
        path.join(OUT, name + "_source.png")]);
      shots.push(sample);
      console.log("screenshot", sample.file, "frame=" + sample.frame, "longEdges=" + sample.longEdges);
    }
    await screenshot("codex_s18_fix_full");
    await delay(3500);
    await screenshot("codex_s18_fix_full2");
    await screenshot("codex_s18_fix_f483", 483 / 30);
    await screenshot("codex_s18_fix_f593", 593 / 30);
    const summary = { at: new Date().toISOString(), readyMs, targetId: target.id, state:capture.state,
      meta:capture.clip.meta, curveRanges:capture.curveRanges, statuses:capture.statuses, shots, exceptions, logs, networkErrors };
    write("codex_s18_fix_e2e.json", summary);
    assert.ok(Math.abs(capture.state.frameCount - 1699) <= 2);
    assert.equal(exceptions.length, 0, "uncaught JavaScript exceptions");
    assert.ok(capture.statuses.some(s => /初始化/.test(s.text)), "observe pre-delegate initialization text");
    assert.ok(!capture.statuses.some(s => /null/.test(s.text)), "null must not appear in status");
    assert.ok(new Date(shots[1].savedAt) - new Date(shots[0].savedAt) >= 3000);
    assert.notEqual(shots[0].frame, shots[1].frame);
    for (const shot of shots) assert.equal(shot.longEdges, 0, shot.file + " stretched edges");
    console.log("S18 real-video E2E PASS; ready in " + (readyMs / 1000).toFixed(3) + "s");
  } finally {
    write("codex_s18_fix_runtime.json", { exceptions, logs, networkErrors });
    ws.close();
    const closed = await (await fetch("http://127.0.0.1:9223/json/close/" + target.id, {signal:AbortSignal.timeout(10000)})).text();
    write("codex_s18_fix_cleanup.json", { targetId: target.id, result: closed });
  }
}
main().catch(error => {
  write("codex_s18_fix_failure.json", {at:new Date().toISOString(), message:error.message,
    code:error.code, cause:error.cause && {message:error.cause.message, code:error.cause.code}});
  console.error(error); process.exitCode = 1;
});
