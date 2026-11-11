/* S18 Commit 3：vmvideo session 生命周期 mock 测试
 * 覆盖 .agent/codex_vmocap_review.md 7e 验收清单：
 *  1. 加载 A→B 时 A 恰好 revoke 一次；B 加载失败也被 revoke；
 *  2. 连续取消/重置幂等；dispose 后 openFile 报错；
 *  3. 旧代迟到结果不覆盖新代状态；
 *  4. 未选文件时无 URL 创建；启动前 loader 调用次数为 0；
 *  5. GPU 失败 close 后仅重试 CPU 一次，界面显示实际 delegate；
 *  6. timestampMs 非递增时严格递增保护生效；
 *  7. metadata 校验失败路径（非有限正时长 / 零宽高 / 超时长）给具体状态；
 *  8. 正常路径：串行 30Hz 采样 → bakeClip 产出 {fps,duration,frameCount,rows,segments,meta}。
 * 环境约定：Node 无 dynamic import callback —— 全程注入 loader / IO mock，
 * vmvideo.js 顶层零浏览器 API 访问，harness 安全。
 */
"use strict";
const assert = require("assert");
const path = require("path");
global.window = global;
require(path.join(__dirname, "../../public/cta-lab/js/core.js"));
require(path.join(__dirname, "../../public/cta-lab/js/mesh.js"));
require(path.join(__dirname, "../../public/cta-lab/js/skin.js"));
require(path.join(__dirname, "../../public/cta-lab/js/videomocap.js"));
require(path.join(__dirname, "../../public/cta-lab/js/mocap3d.js"));
require(path.join(__dirname, "../../public/cta-lab/js/vmvideo.js"));
const VV = window.CTA.vmvideo;
const VM = window.CTA.videomocap;

let passes = 0, fails = 0;
const queue = [];
function test(name, run) { queue.push([name, run]); }
async function runAll() {
  for (const [name, run] of queue) {
    try { await run(); passes++; console.log("PASS  " + name); }
    catch (e) { fails++; console.log("FAIL  " + name + " :: " + e.message); }
  }
  console.log("\nTOTAL " + (passes + fails) + " | PASS " + passes + " | FAIL " + fails);
  process.exitCode = fails ? 1 : 0;
}
const tick = () => new Promise(r => setImmediate(r));

/* ---------------- mock IO 工厂 ---------------- */
function makeMockIO(videos) {
  const io = {
    created: 0, revoked: [], urls: new Map(),
    createUrl(file) {
      const u = "blob:mock-" + (++io.created);
      io.urls.set(u, file);
      if (file && file.__failCreate) { io.urls.delete(u); throw new Error("boom createObjectURL"); }
      return u;
    },
    revokeUrl(u) { io.revoked.push(u); io.urls.delete(u); },
    makeVideo() { return makeMockVideo(io); },
    poll(fn) { setImmediate(fn); },
    yieldToUI() { return Promise.resolve(); }
  };
  function makeMockVideo() {
    const v = {
      muted: false, playsInline: false, preload: "",
      src: "", currentTime: 0, duration: 2.03,
      videoWidth: 320, videoHeight: 240, readyState: 0,
      _listeners: {},
      addEventListener(n, fn) { (v._listeners[n] = v._listeners[n] || []).push(fn); },
      removeEventListener(n, fn) {
        const a = v._listeners[n] || [];
        const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
      },
      load() {
        setImmediate(() => {
          if (v.__errOnLoad) { v.readyState = 0; (v._listeners.error || []).forEach(fn => fn()); return; }
          v.readyState = 2;
          if (v.currentTime === 0) v.__seekedTo0 = true;
          (v._listeners.loadedmetadata || []).forEach(fn => fn());
        });
      },
      pause() {},
      removeAttribute() {},
      _fireSeeked() { v.readyState = 2; (v._listeners.seeked || []).forEach(fn => fn()); }
    };
    return v;
  }
  return io;
}

/* mock seek 行为：currentTime setter 后异步触发 seeked */
function armSeek(video, frames) {
  const lm = Object.getOwnPropertyDescriptor(HTMLVideoLike.prototype, "currentTime");
  Object.defineProperty(video, "currentTime", {
    get() { return video.__ct == null ? 0 : video.__ct; },
    set(v) {
      video.__ct = v;
      /* 若该时间无画面（损坏段）→ error；否则 seeked */
      const bad = frames && frames.some(f => f.badAt === v);
      setImmediate(() => {
        if (bad) (video._listeners.error || []).forEach(fn => fn());
        else video._fireSeeked();
      });
    },
    configurable: true
  });
}
function HTMLVideoLike() {}
Object.defineProperty(HTMLVideoLike.prototype, "currentTime", {
  get() { return 0; }, set() {}, configurable: true
});

/* mock runtime：landmarks 生成器 + delegate 行为（PoseLandmarker 为 class，匹配真实 SDK 形状） */
function makeMockRuntime(opts) {
  opts = opts || {};
  const created = [];
  const rt = {
    __tasks: created,
    __attempts: [],
    FilesetResolver: {
      forVisionTasks() {
        if (opts.failWasm) return Promise.reject(new Error("wasm net down"));
        return Promise.resolve({});
      }
    },
    PoseLandmarker: class {
      static createFromOptions(fileset, options) {
        rt.__attempts.push(options.baseOptions.delegate);
        if (opts.failInit) return Promise.reject(new Error("init boom"));
        if (opts.gpuFail && options.baseOptions.delegate === "GPU") {
          return Promise.reject(new Error("gpu init boom"));
        }
        const t = {
          __delegate: options.baseOptions.delegate,
          __opts: options,
          closed: false,
          calls: [],
          close() { t.closed = true; },
          detectForVideo(video, tsMs) {
            t.calls.push({ tsMs, t: video.currentTime });
            if (opts.gpuDetectFail && t.__delegate === "GPU") {
              throw new Error("gpu detect boom");
            }
            if (opts.failDetectAt != null && t.calls.length > opts.failDetectAt) {
              throw new Error("detect boom at " + tsMs);
            }
            const ct = video.currentTime;
            const lms = opts.emptyAt && opts.emptyAt.indexOf(ct) >= 0 ? [] : [mkLandmarks(ct)];
            return { landmarks: lms, worldLandmarks: opts.worldFrames ? [opts.worldFrames(Math.round(ct*30))] : undefined };
          }
        };
        created.push(t);
        return Promise.resolve(t);
      }
    }
  };
  function mkLandmarks(ct) {
    const pts = [];
    for (let k = 0; k < 33; k++) {
      pts.push({
        x: 0.5 + Math.sin(ct * 3 + k) * 0.2,
        y: 0.5 + Math.cos(ct * 2 + k) * 0.2,
        z: 0, visibility: k >= 28 ? 0.2 : 0.9, presence: 0.9
      });
    }
    return pts;
  }
  return rt;
}

/* ---------------- 测试 ---------------- */
const run = async () => {

  test("loader 调用次数启动前为 0（无 SDK 泄漏到离线路径）", () => {
    assert.equal(VV.loaderCallCount(), 0);
  });

  test("MP_SOURCE 固定版本三 URL 与报告 5d 一致", () => {
    assert.equal(VV.MP_SOURCE.VERSION, "0.10.32");
    assert.match(VV.MP_SOURCE.ESM, /^https:\/\/cdn\.jsdelivr\.net\/npm\/@mediapipe\/tasks-vision@0\.10\.32\/vision_bundle\.mjs$/);
    assert.match(VV.MP_SOURCE.WASM, /^https:\/\/cdn\.jsdelivr\.net\/npm\/@mediapipe\/tasks-vision@0\.10\.32\/wasm$/);
    assert.match(VV.MP_SOURCE.MODEL, /^https:\/\/storage\.googleapis\.com\/mediapipe-models\/pose_landmarker\/pose_landmarker_lite\/float16\/1\/pose_landmarker_lite\.task$/);
  });

  test("未选文件 → 无 URL 创建、error 状态具体", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const s = VV.createSession();
    await s.openFile(null, { loader: () => Promise.resolve(makeMockRuntime()), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.equal(io.created, 0);
    assert.equal(s.getState().phase, "error");
    assert.match(s.getState().error, /no file selected/);
  });

  test("加载 A→B：A 恰好 revoke 一次；旧 task 关闭", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    const p1 = s.openFile({ name: "a.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    p1.catch(() => {});                       /* 抢占路径必然 reject：立即挂接 */
    await tick(); await tick();
    const p2 = s.openFile({ name: "b.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    const clip = await p2;
    assert.equal(io.revoked.filter(u => u === "blob:mock-1").length, 1);
    assert.ok(rt.__tasks[0].closed, "旧 task 应关闭");
    assert.equal(clip.meta.source, "b.mp4");
    assert.equal(s.getState().clip.meta.source, "b.mp4");
    /* B 完成后 A 的 URL 不再被引用（revoked 恰一次） */
    assert.equal(io.revoked.length, 2);   /* A 完成释放 + B 完成释放 */
  });

  test("B 加载失败也被 revoke（失败路径走同一 dispose）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime({ failInit: true });
    const s = VV.createSession();
    await s.openFile({ name: "bad.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    const st = s.getState();
    assert.equal(st.phase, "error");
    assert.match(st.error, /init boom/);
    assert.equal(io.revoked.length, 1);
    assert.equal(io.urls.size, 0);
  });

  test("GPU 创建失败 → 仅重试 CPU 一次，状态回报实际 delegate", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime({ gpuFail: true });
    const s = VV.createSession();
    await s.openFile({ name: "g.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    assert.equal(s.getState().delegate, "CPU");
    assert.deepEqual(rt.__attempts, ["GPU", "CPU"], "恰好尝试 GPU 一次 + CPU 一次");
    assert.equal(rt.__tasks.length, 1, "reject 时无 GPU 实例，仅 CPU 实例被创建");
    assert.equal(rt.__tasks[0].__delegate, "CPU");
    assert.ok(rt.__tasks[0].closed, "采集正常结束后 CPU 实例随释放关闭");
  });

  test("GPU 实例创建成功但 detect 失败 → close 该实例后重试 CPU", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime({ gpuDetectFail: true });
    const s = VV.createSession();
    await s.openFile({ name: "gd.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    assert.equal(s.getState().delegate, "CPU");
    const gpu = rt.__tasks.find(t => t.__delegate === "GPU");
    assert.ok(gpu && gpu.closed, "detect 失败的 GPU 实例必须 close");
    const cpus = rt.__tasks.filter(t => t.__delegate === "CPU");
    assert.equal(cpus.length, 1, "仅重试一次 CPU");
  });

  test("metadata 校验：非有限正时长拒绝", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    const origMake = io.makeVideo;
    io.makeVideo = () => { const v = origMake(); v.duration = NaN; return v; };
    await s.openFile({ name: "x.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.match(s.getState().error, /invalid duration/);
    io.makeVideo = origMake;
  });

  test("metadata 校验：零宽高拒绝（无视频轨）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    const origMake = io.makeVideo;
    io.makeVideo = () => { const v = origMake(); v.videoWidth = 0; return v; };
    await s.openFile({ name: "y.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.match(s.getState().error, /no video track/);
    io.makeVideo = origMake;
  });

  test("metadata 校验：超时长拒绝（演示上限 120s）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    const origMake = io.makeVideo;
    io.makeVideo = () => { const v = origMake(); v.duration = 300; return v; };
    await s.openFile({ name: "z.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.match(s.getState().error, /too long/);
    io.makeVideo = origMake;
  });

  test("timestampMs 严格递增保护（同刻度输入仍 +1 兜底）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    await s.openFile({ name: "ts.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    const calls = rt.__tasks[0].calls;
    assert.ok(calls.length >= 2);
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].tsMs > calls[i - 1].tsMs, "tsMs 必须严格递增: " + JSON.stringify(calls.map(c => c.tsMs)));
  });

  test("正常路径：串行 30Hz 采样 → bakeClip 契约（fps/duration/frameCount/rows/segments/meta.units）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    const clip = await s.openFile({ name: "ok.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    /* duration 2.03 → floor(2.03*30)=60 帧（target < 2.03） */
    assert.equal(clip.frameCount, 61);
    assert.equal(clip.fps, 30);
    assert.ok(Math.abs(clip.duration - 60 / 30) < 1e-9);
    assert.equal(clip.rows.length, 61);
    assert.ok(Array.isArray(clip.segments) && clip.segments.length >= 1);
    assert.equal(clip.meta.units.rotate, "rad");
    assert.equal(clip.meta.units.translate, "rig px");
    assert.equal(clip.meta.source, "ok.mp4");
    assert.equal(clip.meta.width, 320); assert.equal(clip.meta.height, 240);
    const st = s.getState();
    assert.equal(st.phase, "done");
    assert.equal(st.frameCount, 61);
    assert.ok(st.capture.frames.length === 61 && st.capture.frames[0].length === 33);
    /* 完成后 URL 已释放、task 已 close（正常结束策略） */
    assert.equal(io.revoked.length, 1);
    assert.ok(rt.__tasks.every(t => t.closed));
    /* clip 独立保留，cancel 不清除 */
    s.cancel();
    assert.ok(s.getState().clip);
  });

  test("无人体帧 → 空帧进 bakeClip（length===0 是 gap 非异常）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime({ emptyAt: [1 / 30, 2 / 30] });
    const s = VV.createSession();
    const clip = await s.openFile({ name: "gap.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    assert.equal(clip.frameCount, 61);
    assert.ok(clip.rows[1].valid === false, "空帧行应为 gap");
  });

  test("取消幂等：进行中 cancel → cancelled，再 cancel 无副作用；dispose 幂等", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    let p;
    s.openFile({ name: "c.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    await tick(); await tick(); await tick();
    s.cancel(); s.cancel();
    await tick(); await tick();
    const ph = s.getState().phase;
    assert.ok(ph === "cancelled" || ph === "done", "cancel 后状态（竞争下允许 done）: " + ph);
    s.cancel();
    s.dispose(); s.dispose();
    assert.equal(s.getState().phase, "disposed");
    assert.equal(io.urls.size, 0);
    await assert.rejects(s.openFile({ name: "d.mp4" }, {}), /disposed/);
  });

  test("旧代迟到结果不覆盖新代状态", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    const p1 = s.openFile({ name: "old.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    p1.catch(() => {});
    await tick(); await tick();
    const p2 = s.openFile({ name: "new.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    await p2;
    const st = s.getState();
    assert.equal(st.clip.meta.source, "new.mp4");
    assert.ok(!st.error, "旧代失败不得写入新代 error: " + st.error);
  });

  test("WASM 文件加载失败给出原因，不无限重试", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime({ failWasm: true });
    const s = VV.createSession();
    await s.openFile({ name: "w.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.match(s.getState().error, /WASM fileset load failed: wasm net down/);
  });

  test("runtime 加载失败：清理进行中缓存，允许显式重试", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    let n = 0;
    const loader = () => { n++; return n === 1 ? Promise.reject(new Error("cdn down")) : Promise.resolve(makeMockRuntime()); };
    const s = VV.createSession();
    await s.openFile({ name: "r.mp4" }, { loader, createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.match(s.getState().error, /runtime load failed: cdn down/);
    const c2 = VV.loaderCallCount();
    await s.openFile({ name: "r2.mp4" }, { loader, createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    assert.ok(VV.loaderCallCount() === c2 + 1, "失败后重试应再调一次 loader");
    assert.equal(s.getState().clip.meta.source, "r2.mp4");
  });

  test("包形状异常拒绝（bundle shape guard）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const s = VV.createSession();
    await s.openFile({ name: "shape.mp4" }, { loader: () => Promise.resolve({ nope: true }), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI }).catch(() => {});
    assert.match(s.getState().error, /unexpected MediaPipe bundle shape/);
  });

  test("runtime loader 缓存进行中 Promise（同刻两次调用仅一次网络加载）", async () => {
    VV._resetRuntimeCache();
    const before = VV.loaderCallCount();
    const rt = makeMockRuntime();
    const p = VV.loadRuntime({ loader: () => Promise.resolve(rt) });
    const p2 = VV.loadRuntime({ loader: () => Promise.resolve(rt) });
    assert.strictEqual(p, p2, "进行中 Promise 应复用");
    await p; await p2;
    assert.equal(VV.loaderCallCount(), before + 1);
    VV._resetRuntimeCache();
  });

  test("loader 不注入时用默认动态 import 路径（仅声明不触发）", () => {
    /* 不实际调用 openFile —— 仅验证默认 IO typeof 守卫不抛 */
    const s = VV.createSession();
    assert.equal(typeof s.openFile, "function");
    assert.equal(typeof s.cancel, "function");
    assert.equal(typeof s.dispose, "function");
  });

  test("每帧观测缓存：capture.frames 为归一化 landmarks（可直接重烘焙）", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO();
    const rt = makeMockRuntime();
    const s = VV.createSession();
    await s.openFile({ name: "re.mp4" }, { loader: () => Promise.resolve(rt), createUrl: io.createUrl, revokeUrl: io.revokeUrl, makeVideo: io.makeVideo, poll: io.poll, yieldToUI: io.yieldToUI });
    const cap = s.getState().capture;
    assert.equal(cap.meta.landmarkConvention, "mediapipe", "raw detector side convention survives capture caching");
    assert.equal(s.getState().clip.meta.landmarkConvention, "mediapipe", "initial session bake uses the same side convention");
    const clip2 = VM.bakeClip(cap.frames, cap.times, cap.meta, { fps: 30, calibFrames: 15 });
    assert.equal(clip2.meta.effectiveSwapLR, s.getState().clip.meta.effectiveSwapLR, "rebake preserves the calibrated side correspondence");
    assert.equal(clip2.frameCount, cap.frames.length);
    assert.ok(clip2.rows.every(r => Number.isFinite(r.d.foreR)));
  });

  test("seek waits for the requested decoded frame even while readyState stays at 2", async () => {
    VV._resetRuntimeCache();
    const io = makeMockIO(), originalMake = io.makeVideo;
    io.makeVideo = () => {
      const v = originalMake(); let requested = 0;
      v.duration = 0.12; v.seeking = false; v.decodedTime = 0;
      Object.defineProperty(v, "currentTime", { get: () => requested, set: target => {
        requested = target; v.seeking = true;
        setImmediate(() => { v.decodedTime = target; v.seeking = false; v._fireSeeked(); });
      }});
      return v;
    };
    const rt = makeMockRuntime(), create = rt.PoseLandmarker.createFromOptions;
    rt.PoseLandmarker.createFromOptions = async (...args) => {
      const task = await create(...args), detect = task.detectForVideo;
      task.detectForVideo = (video, ts) => {
        assert.equal(video.seeking, false, "must not detect a frame during seek");
        assert.equal(video.decodedTime, video.currentTime, "decoded source timestamp must match the requested frame");
        return detect(video, ts);
      };
      return task;
    };
    const s = VV.createSession();
    await s.openFile({ name: "async-seek.mp4" }, { loader: () => Promise.resolve(rt), ...io });
    assert.equal(s.getState().phase, "done");
    assert.equal(s.getState().frameCount, 4);
    assert.equal(rt.__attempts.length, 1, "a stale frame must not trigger delegate fallback");
  });

  test("SDK 3D capture stays separate and does not alter the 2D bake", async () => {
    VV._resetRuntimeCache();const io=makeMockIO();
    const pose=require('./helpers/mocap3d_fixture').pose;
    const rt=makeMockRuntime({worldFrames:i=>pose({x:i*.0001,y:0,z:0}).map(p=>({...p,y:-p.y,z:-p.z}))});
    const s=VV.createSession();await s.openFile({name:'world.mp4'},{loader:()=>Promise.resolve(rt),...io});
    const state=s.getState(),cap=state.capture;
    assert.equal(cap.worldFrames.length,cap.frames.length);
    assert.equal(state.motion3d.summary.mode,'pose-only');assert.equal(state.motion3d.summary.after.maxPenetration,null);
    const expected=VM.bakeClip(cap.frames,cap.times,cap.meta,{fps:30,calibFrames:15,minCutoff:1,beta:.007});
    assert.deepEqual(state.clip,expected,'3D cleanup must leave all existing 2D channels and metadata unchanged');
    const exported=s.export3D();assert.equal(exported.raw.meta.rootTrajectory,'unavailable');assert.equal(exported.cleaned.frames.length,cap.frames.length);
    assert(cap.worldFrames[0][27].y<0);assert(state.motion3d.frames[0][27].y>0,'canonical axis conversion');
    s.dispose();assert.equal(s.export3D(),null);assert.equal(s.getState().motion3d,null);
  });

  test("a detector without worldLandmarks does not manufacture 3D data", async () => {
    VV._resetRuntimeCache();const io=makeMockIO(),rt=makeMockRuntime(),s=VV.createSession();
    await s.openFile({name:'2d-only.mp4'},{loader:()=>Promise.resolve(rt),...io});
    assert.equal(s.getState().phase,'done');assert.equal(s.getState().motion3d.status,'unavailable');assert.equal(s.export3D(),null);
    assert(s.getState().capture.worldFrames.every(f=>f.every(p=>p===null)));
  });

  test("a failed 3D post-process is reported without discarding the completed 2D clip", async () => {
    VV._resetRuntimeCache();const io=makeMockIO(),pose=require('./helpers/mocap3d_fixture').pose;
    const rt=makeMockRuntime({worldFrames:()=>pose()}),s=VV.createSession(),old=window.CTA.mocap3d.cleanClip;
    try{window.CTA.mocap3d.cleanClip=()=>{throw Error('cleanup test failure')};
      await s.openFile({name:'cleanup-error.mp4'},{loader:()=>Promise.resolve(rt),...io});
      assert.equal(s.getState().phase,'done');assert(s.getState().clip);assert.equal(s.getState().motion3d.status,'error');assert.match(s.getState().motion3d.error,/test failure/);assert.equal(s.export3D(),null);
    }finally{window.CTA.mocap3d.cleanClip=old;}
  });

  await runAll();
};

run().catch(e => { console.error("HARNESS ERROR", e); process.exitCode = 1; });
