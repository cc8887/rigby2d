/* =========================================================================
 * vmvideo.js — S18 视频动捕：MediaPipe PoseLandmarker lazy runtime + 文件视频 session
 * =========================================================================
 * 契约依据 .agent/codex_vmocap_review.md：
 *  - 5d：固定版本 @mediapipe/tasks-vision@0.10.32 三 URL 与 options；
 *  - 2.2：文件 metadata 校验 / 串行 30Hz 定频 seek 采样 / detectForVideo
 *        严格递增 timestampMs（VIDEO session 不接受回退，换视频重置）；
 *  - 7d：UMD/ESM 共存 —— 普通 script 中在 async loader 内动态 import，
 *        缓存进行中 Promise（防连点多任务），失败清理允许显式重试；
 *  - 7e：Object URL 五步 teardown —— 作废旧代异步工作 / video 释放 /
 *        revokeObjectURL + task.close / 新 URL 保存成功后再装配 video /
 *        正常结束、取消、重置、dispose 按策略释放；已完成 clip 为独立数据。
 * 诚实性声明：浏览器端 MediaPipe 演示集成，非 CTA5 原生算法复刻；
 * 原版 CTA5 无内置视频解析器，MotionLIVE2D 为外部设备接入层。
 * 顶层代码不触碰任何浏览器 API（Node 测试 harness 安全）；
 * 动态 import 仅出现在 loadRuntime 函数体内（解析安全，不调用即不执行）。
 * JSON 离线回放与合成 demo 不触发任何 SDK 加载（S1-S17 不依赖 CDN）。
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";

  /* ---------------- 固定资源（报告 5d：实际集成前核对下载与 SHA-256） ---------------- */
  const MP_VERSION = "0.10.32";
  const MP_SOURCE = {
    VERSION: MP_VERSION,
    ESM: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + MP_VERSION + "/vision_bundle.mjs",
    WASM: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + MP_VERSION + "/wasm",
    MODEL: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"
  };
  const SAMPLE_FPS = 30;          /* F06：离线转换 30Hz 定频 */
  const CALIB_FRAMES = 15;        /* 报告 2.3：约 0.5s 稳定窗口 @30Hz */
  const MAX_DURATION_SEC = 120;   /* 超时长文件在 metadata 阶段给出具体状态（演示上限） */
  const CONF = { detect: 0.5, presence: 0.5, tracking: 0.5 };   /* 三置信度从 0.5 起 */

  function msg(e) { return e && e.message ? String(e.message) : String(e); }

  /* ---------------- lazy runtime loader（报告 7d） ----------------
   * 动态 import 仅在此函数体内；缓存进行中 Promise；失败清理后可显式重试；
   * options.loader 可注入（Node 测试环境无 import callback，注入 mock 即可）。 */
  let runtimeCache = null;        /* { promise } 进行中或已完成 */
  let loaderCalls = 0;
  function defaultImport() { return import(MP_SOURCE.ESM); }
  function loadRuntime(options) {
    options = options || {};
    if (!runtimeCache) {
      loaderCalls++;
      const fetchMod = typeof options.loader === "function" ? options.loader : defaultImport;
      const p = Promise.resolve().then(fetchMod).then(function (mod) {
        if (!mod || !mod.FilesetResolver || typeof mod.PoseLandmarker !== "function") {
          throw new Error("unexpected MediaPipe bundle shape (need FilesetResolver + PoseLandmarker)");
        }
        return mod;
      });
      runtimeCache = { promise: p };
      p.catch(function () { if (runtimeCache && runtimeCache.promise === p) runtimeCache = null; });
    }
    return runtimeCache.promise;
  }

  /* ---------------- 默认 IO（生产路径；全部 typeof 守卫） ---------------- */
  const defaultIO = {
    createUrl: function (file) {
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
        throw new Error("URL.createObjectURL unavailable in this environment");
      }
      return URL.createObjectURL(file);
    },
    revokeUrl: function (u) {
      if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
      URL.revokeObjectURL(u);
    },
    makeVideo: function () {
      if (typeof document === "undefined" || typeof document.createElement !== "function") {
        throw new Error("document.createElement unavailable in this environment");
      }
      return document.createElement("video");
    },
    poll: function (fn) { setTimeout(fn, 25); },
    yieldToUI: function () { return new Promise(function (r) { setTimeout(r, 0); }); }
  };

  /* ---------------- session（报告 2.2 / 7e） ---------------- */
  let sessionSeq = 0;
  function createSession(hooks) {
    hooks = hooks || {};
    const notify = function (s) {
      if (typeof hooks.onUpdate === "function") { try { hooks.onUpdate(s); } catch (_) {} }
    };

    let disposed = false;
    let gen = 0;                  /* 每次 openFile/释放 ++ → 旧代异步工作整体失效 */
    let phase = "idle";           /* idle|loading|decoding|baking|done|error|cancelled|disposed */
    let delegate = null;          /* 实际生效 delegate："GPU"|"CPU"（界面显示实际值） */
    let progress = 0;             /* 0..1 */
    let frameCount = 0;
    let error = null;
    let clip = null;              /* VM.bakeClip 产物（完成后保留：独立数据） */
    let clipId = 0;               /* 每次 openFile 成功 ++（渲染层指纹用） */
    let capture = null;           /* { frames, times, meta } 原始采集（参数变化时重烘焙） */
    let motion3d = null;          /* 独立 3D 清理产物；绝不回写现有 2D clip */
    let objectUrl = null;         /* 唯一 objectURL 字段（7e：单字段管理） */
    let video = null;
    let task = null;
    let lastTsMs = -Infinity;     /* detectForVideo 严格递增；换视频重置 */
    let io = defaultIO;

    function getState() {
      return {
        phase: phase, delegate: delegate, progress: progress, frameCount: frameCount,
        error: error, clip: clip, clipId: clipId, capture: capture, motion3d: motion3d,
        sourceName: capture ? capture.meta.source : null,
        duration: capture && capture.times.length ? (capture.times.length - 1) / SAMPLE_FPS : (capture ? 0 : null)
      };
    }

    /* ---- 五步 teardown 的资源释放部分（幂等；不动 phase/error/clip/capture） ---- */
    function releaseCapture() {
      gen++;                                        /* 1) 作废旧代异步工作 */
      if (video) {                                  /* 2) video 解除资源 */
        try { if (typeof video.pause === "function") video.pause(); } catch (_) {}
        try { if (typeof video.removeAttribute === "function") video.removeAttribute("src"); } catch (_) {}
        try { video.src = ""; } catch (_) {}
        try { if (typeof video.load === "function") video.load(); } catch (_) {}
      }
      video = null;
      if (objectUrl) {                              /* 3) revoke URL（恰一次） */
        try { io.revokeUrl(objectUrl); } catch (_) {}
        objectUrl = null;
      }
      if (task) {                                   /* 3b) 旧任务结束即释放 */
        try { if (typeof task.close === "function") task.close(); } catch (_) {}
        task = null;
      }
      lastTsMs = -Infinity;                         /* 新 session 从头传 ts */
    }

    function fail(myGen, text) {
      if (gen !== myGen) return;                    /* 迟到失败静默丢弃（不覆盖新代） */
      error = text; phase = "error"; progress = 0;
      releaseCapture();
      notify(getState());
    }

    /* ---- metadata 等待（事件驱动 + 轮询兜底 + 旧代检查） ---- */
    function waitMetadata(v, url, myGen) {
      return new Promise(function (resolve, reject) {
        let settled = false;
        const finish = function (err) { if (settled) return; settled = true; cleanup(); if (err) reject(err); else resolve(); };
        const onMeta = function () { finish(null); };
        const onErr = function () { finish(new Error("decode/media error (empty file, unsupported codec, or no video track)")); };
        const cleanup = function () {
          try { v.removeEventListener("loadedmetadata", onMeta); } catch (_) {}
          try { v.removeEventListener("error", onErr); } catch (_) {}
        };
        try {
          v.addEventListener("loadedmetadata", onMeta);
          v.addEventListener("error", onErr);
        } catch (e) { finish(e); return; }
        try { v.src = url; } catch (e) { finish(e); return; }
        try { if (typeof v.load === "function") v.load(); } catch (_) {}
        (function poll() {
          if (settled) return;
          if (gen !== myGen) { finish(new Error("superseded")); return; }
          if (v.readyState >= 1 && typeof v.duration === "number" && isFinite(v.duration)) { finish(null); return; }
          io.poll(poll);
        })();
      });
    }

    /* ---- seek 到目标时间并等待可用画面（readyState >= HAVE_CURRENT_DATA） ---- */
    function seekTo(v, target, cancelled) {
      return new Promise(function (resolve, reject) {
        let settled = false;
        const finish = function (err) { if (settled) return; settled = true; cleanup(); if (err) reject(err); else resolve(); };
        const onSeeked = function () { if (settled) return; waitReady(); };
        const onErr = function () { finish(new Error("media error during seek")); };
        const cleanup = function () {
          try { v.removeEventListener("seeked", onSeeked); } catch (_) {}
          try { v.removeEventListener("error", onErr); } catch (_) {}
        };
        const waitReady = function () {
          (function poll() {
            if (settled) return;
            if (cancelled()) { finish(new Error("superseded")); return; }
            /* readyState can still describe the previous decoded frame while
             * an asynchronous seek is in flight. Never infer from that frame. */
            if (!v.seeking && Math.abs(v.currentTime - target) < 1e-4 && v.readyState >= 2) { finish(null); return; }
            io.poll(poll);
          })();
        };
        /* currentTime≈target 且已有画面：直接通过（i=0 初始 0 不能死等 seeked） */
        if (!v.seeking && Math.abs(v.currentTime - target) < 1e-4 && v.readyState >= 2) { finish(null); return; }
        try {
          v.addEventListener("seeked", onSeeked);
          v.addEventListener("error", onErr);
        } catch (e) { finish(e); return; }
        try { v.currentTime = target; } catch (e) { finish(e); return; }
        waitReady();
      });
    }

    /* ---- openFile：文件 → 串行 30Hz 采样 → bakeClip ---- */
    async function openFile(file, params) {
      params = params || {};
      if (disposed) throw new Error("session disposed");
      io = {
        createUrl: typeof params.createUrl === "function" ? params.createUrl : defaultIO.createUrl,
        revokeUrl: typeof params.revokeUrl === "function" ? params.revokeUrl : defaultIO.revokeUrl,
        makeVideo: typeof params.makeVideo === "function" ? params.makeVideo : defaultIO.makeVideo,
        poll: typeof params.poll === "function" ? params.poll : defaultIO.poll,
        yieldToUI: typeof params.yieldToUI === "function" ? params.yieldToUI : defaultIO.yieldToUI
      };

      /* 五步 teardown 旧资源；旧代异步工作随之作废（gen++） */
      releaseCapture();
      const myGen = gen;
      clip = null; capture = null; motion3d = null;  /* 新文件开始，旧结果不再展示 */
      phase = "loading"; error = null; progress = 0; frameCount = 0; delegate = null;
      notify(getState());

      if (!file) { fail(myGen, "no file selected"); throw new Error("no file selected"); }

      /* 新文件 createObjectURL 保存成功后再装配 video（7e 第 4 步） */
      let url;
      try { url = io.createUrl(file); }
      catch (e) { fail(myGen, "createObjectURL failed: " + msg(e)); throw e; }
      objectUrl = url;

      let v;
      try { v = io.makeVideo(); }
      catch (e) { fail(myGen, "video element unavailable: " + msg(e)); throw e; }
      video = v;
      try { v.muted = true; v.playsInline = true; v.preload = "auto"; } catch (_) {}

      /* accept 只是文件选择提示：可解码性在 metadata/解码阶段验证（报告 2.2） */
      try { await waitMetadata(v, url, myGen); }
      catch (e) {
        if (gen !== myGen) return;                  /* 被新代抢占：静默退出 */
        fail(myGen, "video metadata failed: " + msg(e)); throw e;
      }
      if (gen !== myGen) return;
      const dur = v.duration;
      if (typeof dur !== "number" || !isFinite(dur) || dur <= 0) {
        const e2 = new Error("invalid duration (" + dur + "): empty or streaming-only file");
        fail(myGen, "invalid duration (" + dur + "): empty or streaming-only file"); throw e2;
      }
      if (!v.videoWidth || !v.videoHeight) {
        const e3 = new Error("no video track (videoWidth/videoHeight = " + v.videoWidth + "/" + v.videoHeight + ")");
        fail(myGen, "no video track (videoWidth/videoHeight = " + v.videoWidth + "/" + v.videoHeight + ")"); throw e3;
      }
      if (dur > MAX_DURATION_SEC) {
        const e4 = new Error("video too long: " + dur.toFixed(1) + "s (limit " + MAX_DURATION_SEC + "s)");
        fail(myGen, "video too long: " + dur.toFixed(1) + "s (limit " + MAX_DURATION_SEC + "s)"); throw e4;
      }

      /* lazy runtime：用户启动真实检测才加载（JSON/demo 路径不触发） */
      phase = "decoding"; notify(getState());
      let runtime;
      try { runtime = await loadRuntime({ loader: params.loader }); }
      catch (e) { fail(myGen, "MediaPipe runtime load failed: " + msg(e)); throw e; }
      if (gen !== myGen) return;

      let fileset;
      try { fileset = await runtime.FilesetResolver.forVisionTasks(MP_SOURCE.WASM); }
      catch (e) { fail(myGen, "WASM fileset load failed: " + msg(e)); throw e; }
      if (gen !== myGen) return;

      /* GPU 优先；创建失败 close 旧实例后仅重试 CPU 一次，回报实际 delegate */
      const makeTask = function (delegateName) {
        return runtime.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MP_SOURCE.MODEL, delegate: delegateName },
          runningMode: "VIDEO",
          numPoses: 1,
          outputSegmentationMasks: false,
          minPoseDetectionConfidence: CONF.detect,
          minPosePresenceConfidence: CONF.presence,
          minTrackingConfidence: CONF.tracking
        });
      };
      let t = null;
      let cpuRetried = false;     /* CPU 重试仅一次（创建期或运行期共用名额） */
      try { t = await makeTask("GPU"); delegate = "GPU"; }
      catch (eGpu) {
        if (t) { try { t.close(); } catch (_) {} t = null; }
        try { cpuRetried = true; t = await makeTask("CPU"); delegate = "CPU"; }
        catch (eCpu) {
          const e5 = new Error("PoseLandmarker init failed — GPU: " + msg(eGpu) + " / CPU retry: " + msg(eCpu));
          fail(myGen, "PoseLandmarker init failed — GPU: " + msg(eGpu) + " / CPU retry: " + msg(eCpu)); throw e5;
        }
      }
      if (gen !== myGen) { try { t.close(); } catch (_) {} return; }
      task = t;
      notify(getState());

      /* 串行 30Hz 定频采样：递增目标时间 seek → 等可用画面 → detect → 让出事件循环 */
      const total = Math.max(1, Math.floor(dur * SAMPLE_FPS));
      const times = [], frames = [], worldFrames = [];
      const LM_COUNT = (NS.videomocap && NS.videomocap.LM_COUNT) || 33;
      const cancelled = function () { return gen !== myGen; };
      for (let i = 0; ; i++) {
        const target = i / SAMPLE_FPS;
        if (target >= dur) break;                   /* 结尾仅取 < duration 的有效画面 */
        if (cancelled()) return;                    /* releaseCapture 已 close task */
        progress = i / total; frameCount = i;
        notify(getState());
        try { await seekTo(v, target, cancelled); }
        catch (e) {
          if (cancelled()) return;
          fail(myGen, "seek failed at " + target.toFixed(2) + "s: " + msg(e)); throw e;
        }
        if (cancelled()) return;
        /* timestampMs 毫秒且严格递增（VIDEO session 不接受回退） */
        let tsMs = Math.round(target * 1000);
        if (tsMs <= lastTsMs) tsMs = lastTsMs + 1;
        lastTsMs = tsMs;
        let result = null;
        try { result = task.detectForVideo(v, tsMs); }
        catch (eDet) {
          /* 运行期 detect 失败：close 该实例；GPU → 仅重试 CPU 一次续采 */
          const dead = task;
          try { if (dead && typeof dead.close === "function") dead.close(); } catch (_) {}
          task = null;
          if (delegate === "GPU" && !cpuRetried) {
            cpuRetried = true;
            try { task = await makeTask("CPU"); delegate = "CPU"; notify(getState()); }
            catch (eCpu) {
              const e7 = new Error("detect failed (GPU) then CPU retry init failed: " + msg(eCpu));
              fail(myGen, "detect failed (GPU) then CPU retry init failed: " + msg(eCpu)); throw e7;
            }
            try { result = task.detectForVideo(v, tsMs); }
            catch (eDet2) {
              const e8 = new Error("detectForVideo failed at " + target.toFixed(2) + "s (after CPU retry): " + msg(eDet2));
              fail(myGen, "detectForVideo failed at " + target.toFixed(2) + "s (after CPU retry): " + msg(eDet2)); throw e8;
            }
          } else {
            const e9 = new Error("detectForVideo failed at " + target.toFixed(2) + "s: " + msg(eDet));
            fail(myGen, "detectForVideo failed at " + target.toFixed(2) + "s: " + msg(eDet)); throw e9;
          }
        }
        /* landmarks 按人体分组：先查 length 再取 [0]；0 = 无人体（gap）而非异常 */
        const lms = result && result.landmarks;
        if (lms && lms.length > 0 && lms[0] && lms[0].length) {
          const row = new Array(lms[0].length).fill(null);
          for (let k = 0; k < lms[0].length; k++) {
            const p = lms[0][k];
            if (!p || typeof p.x !== "number" || typeof p.y !== "number") continue;
            const q = { x: p.x, y: p.y, z: typeof p.z === "number" ? p.z : 0 };
            if (typeof p.visibility === "number") q.visibility = p.visibility;
            if (typeof p.presence === "number") q.presence = p.presence;
            row[k] = q;
          }
          frames.push(row);
        } else {
          frames.push(new Array(LM_COUNT).fill(null));   /* 无人体 → 空帧 */
        }
        // Keep SDK world output from the same tracked pose and decoded frame.
        // Its metre coordinates are hip-relative, not a recovered global root.
        const world = lms && lms[0] && result.worldLandmarks && result.worldLandmarks[0];
        worldFrames.push(Array.from({ length: LM_COUNT }, function (_, k) {
          const p = world && world[k];
          if (!p || ![p.x,p.y,p.z].every(Number.isFinite)) return null;
          const q = { x:p.x, y:p.y, z:p.z };
          if (typeof p.visibility === "number") q.visibility=p.visibility;
          if (typeof p.presence === "number") q.presence=p.presence;
          return q;
        }));
        times.push(target);
        await io.yieldToUI();                       /* 每帧让出事件循环 */
      }

      /* 采集完成 → bakeClip（F01/F03/F05 修正已在 videomocap.js 落地） */
      phase = "baking"; progress = 1; frameCount = frames.length; notify(getState());
      const VM = NS.videomocap;
      if (!VM || typeof VM.bakeClip !== "function") {
        const e6 = new Error("videomocap module missing (js/videomocap.js must load before vmvideo.js)");
        fail(myGen, "videomocap module missing (js/videomocap.js must load before vmvideo.js)"); throw e6;
      }
      const meta = {
        width: v.videoWidth, height: v.videoHeight,
        landmarkConvention: "mediapipe",
        source: (file && file.name) ? file.name : "video file"
      };
      let made;
      try {
        made = VM.bakeClip(frames, times, meta, {
          fps: SAMPLE_FPS, calibFrames: CALIB_FRAMES,
          mirrorX: !!(params.mirrorX), swapLR: !!(params.swapLR),
          minCutoff: params.minCutoff == null ? 1 : params.minCutoff,
          beta: params.beta == null ? 0.007 : params.beta
        });
      } catch (e) { fail(myGen, "bakeClip failed: " + msg(e)); throw e; }
      if (cancelled()) return;                      /* 烘焙期间被抢占：不写状态 */
      clip = made; clipId++;
      capture = { frames: frames, times: times, meta: meta, worldFrames: worldFrames };
      if (worldFrames.some(function (f) { return f.some(Boolean); }) && NS.mocap3d) {
        try {
          const input3d = NS.mocap3d.fromMediaPipe(worldFrames, times, { source:meta.source });
          motion3d = NS.mocap3d.cleanClip(input3d);
        } catch (e) {
          // A failed 3D post-process is visible in state/export, while the
          // independently completed 2D capture remains usable.
          motion3d = { status:"error", error:msg(e) };
        }
      } else motion3d = { status:"unavailable", reason:NS.mocap3d ? "SDK returned no 3D world landmarks" : "mocap3d.js not loaded" };
      /* 正常结束：采集资源按策略释放（7e 第 5 步；clip/capture 为独立数据保留） */
      releaseCapture();
      phase = "done"; error = null; notify(getState());
      return made;
    }

    /* ---- cancel：取消进行中采集（幂等；保留已完成 clip） ---- */
    function cancel() {
      if (disposed) return;
      releaseCapture();
      if (phase === "idle" || phase === "loading" || phase === "decoding" || phase === "baking") {
        phase = "cancelled"; error = null;
      }
      notify(getState());
    }

    /* ---- dispose：终态释放（幂等；之后 openFile 报错） ---- */
    function dispose() {
      if (disposed) return;
      releaseCapture();
      disposed = true; phase = "disposed"; clip = null; capture = null; motion3d = null; error = null;
      notify(getState());
    }

    return {
      openFile: openFile, cancel: cancel, dispose: dispose, getState: getState,
      export3D: function () {
        if (!capture || !motion3d || !motion3d.frames) return null;
        return { schemaVersion:1, source:capture.meta.source,
          raw:{frames:capture.worldFrames,times:capture.times,meta:{space:"hip-relative",units:"m",coordinateSystem:"mediapipe-sdk",rootTrajectory:"unavailable"}},
          cleaned:motion3d };
      },
      isDisposed: function () { return disposed; }
    };
  }

  NS.vmvideo = {
    MP_SOURCE: MP_SOURCE, SAMPLE_FPS: SAMPLE_FPS, CALIB_FRAMES: CALIB_FRAMES,
    MAX_DURATION_SEC: MAX_DURATION_SEC,
    loadRuntime: loadRuntime, createSession: createSession,
    loaderCallCount: function () { return loaderCalls; },
    _resetRuntimeCache: function () { runtimeCache = null; }   /* 仅供测试隔离 */
  };
})(window.CTA);
