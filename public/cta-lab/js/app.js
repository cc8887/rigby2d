/* =========================================================================
 * app.js — 应用装配：阶段导航 / 参数面板 / 主循环 / 交互
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math;
  const R = NS.render;

  /* ---------------- 默认参数（安装字面值 + 演示重建值混合，逐参数见 stages.js ini 栏） ---------------- */
  const DEF = {
    spacing: 14, maskExpand: 14, curveTol: 0.7, densifyHand: 1, densifyFace: 1,
    radius: 12, bindPower: 2, motion: "idle",
    ffdAmp: 0.8, ffdRate: 2.2, smile: 0, blink: 0,
    angleDeg: 0, parallax: 0.7, springK: 14, springC: 5,
    viseme: "(None)", visJaw: 1, visLips: 1, visTongue: 1, handStr: 1,
    ikChain: "both", ikRule: 0, ikAutoFlip: 0, ikSquash: 0, ikLockParent: 0, ikPuppet: 1,
    optOn: 1, optCh: "rotate", optMotion: "walk",
    turnDeg: 0, spriteExt: 1,
    fbSrc: "100001", fbDst: "200001", fbHeight: 200,
    multiYaw: 0, multiPitch: 0, multiPart: "body", multiAuto: 1,
    faceMode: "KeyEdit", faceGroup: "mouth", faceProfile: "(group)",
    faceXP: 1, faceXN: 0, faceYP: 0, faceYN: 0,
    faceControl: "Brow-Deform.01", faceValue: 0,
    springMode: "1", springCurve: "0", springPreset: "Default", springTarget: 30,
    waveEase: "TT_LINEAR", waveVariant: "custom", waveFirst: "TT_LINEAR", waveSecond: "TT_LINEAR", waveThird: "TT_LINEAR", waveForth: "TT_LINEAR", pathReverse: 0,
    layerPair: "269090816_268632064", layerView: "base", layerParentYaw: 0, layerChildYaw: 0, layerPitch: 0, layerRoll: 0, layerHeadYaw: 0, layerHeadPitch: 0,
    vmocapMirror: 0,
    vmocapSwap: 0,
    vmocapCutoff: 1,
    vmocapBeta: 0.007,
    vmocapLM: 1,
    speed: 1
  };
  const P = Object.assign({}, DEF);

  /* ---------------- 状态 ---------------- */
  const pipe = new NS.skin.Pipeline();
  let meshDirty = true;        /* 网格参数变化 → 重建 */
  let bindingDirty = true;     /* 半径/幂次变化 → 重绑 */
  let stageId = "s4";
  let playing = true;
  let t = 0, lastNow = performance.now();
  const stageList = NS.stages.stageList();
  const CONFIGS = {};          /* stageId -> cfg */
  function cfg() { return CONFIGS[stageId]; }

  /* ---------------- DOM ---------------- */
  const cv = document.getElementById("cv");
  const ctx = cv.getContext("2d");
  const navEl = document.getElementById("stages");
  const paramsEl = document.getElementById("params");
  const evidenceEl = document.getElementById("evidence");
  const algoEl = document.getElementById("algoInfo");
  const stageTitleEl = document.getElementById("stageTitle");
  const stageHintEl = document.getElementById("stageHint");
  const legendEl = document.getElementById("legend");
  const meshStatsEl = document.getElementById("meshStats");
  const fpsEl = document.getElementById("fps");

  /* ---------------- 构建导航 ---------------- */
  stageList.forEach(function (s) {
    const b = document.createElement("button");
    b.className = "stage-btn"; b.dataset.id = s.id;
    b.innerHTML = '<span class="no">' + s.id.toUpperCase() + '</span><span>' + s.name + '<div class="subnav">' + s.sub + '</div></span>';
    b.onclick = function () { setStage(s.id); };
    navEl.appendChild(b);
  });

  /* ---------------- 参数面板 ---------------- */
  const inputIx = {};          /* key -> {input, valEl, wrap} */
  function buildParams(keys) {
    paramsEl.innerHTML = "";
    for (const key of keys) {
      const d = NS.stages.PARAMS[key];
      const row = document.createElement("div");
      row.className = "prow";
      if (d.select) {
        row.innerHTML = '<label>' + d.label + '</label><select data-k="' + key + '">' +
          d.select.map(function (v) { return '<option value="' + v + '"' + (P[key] === v ? " selected" : "") + '>' + v + '</option>'; }).join("") +
          '</select><div class="ini">' + d.ini + '</div>';
        const sel = row.querySelector("select");
        sel.onchange = function () { P[key] = sel.value; };      } else {
        row.innerHTML = '<label>' + d.label + ' <span class="val"></span></label>' +
          '<input type="range" min="' + d.min + '" max="' + d.max + '" step="' + d.step + '" value="' + P[key] + '" data-k="' + key + '">' +
          '<div class="ini">' + d.ini + (d.note ? " · " + d.note : "") + '</div>';
        const inp = row.querySelector("input");
        const val = row.querySelector(".val");
        val.textContent = fmtVal(key, P[key]);
        inp.oninput = function () {
          P[key] = parseFloat(inp.value);
          val.textContent = fmtVal(key, P[key]);
          if (key === "spacing" || key === "maskExpand" || key === "curveTol" || key === "densifyHand" || key === "densifyFace") meshDirty = true;
          if (key === "radius" || key === "bindPower") bindingDirty = true;
        };
      }
      paramsEl.appendChild(row);
    }
  }
  function fmtVal(k, v) {
    if (k === "densifyHand" || k === "densifyFace") return v ? "ON" : "OFF";
    return String(v);
  }

  /* ---------------- 信息面板 ---------------- */
  function setStage(id) {
    stageId = id;
    const c = NS.stages.stageConfig(stageId, P);
    CONFIGS[stageId] = c;
    document.querySelectorAll(".stage-btn").forEach(function (b) {
      b.classList.toggle("active", b.dataset.id === id);
    });
    stageTitleEl.textContent = c.title;
    stageHintEl.textContent = c.hint;
    algoEl.innerHTML = c.algo.map(function (s) { return "<div>" + s + "</div>"; }).join("");
    evidenceEl.innerHTML = c.evidence.map(function (s) { return '<div class="chip">' + s + "</div>"; }).join("");
    buildParams(c.params);
    updateLegend();
    /* S18 视频导入 UI：仅 s18 显示（classList.toggle 假 DOM 安全） */
    if (btnImport) btnImport.classList.toggle("hidden", stageId !== "s18");
    if (btnExport3d) btnExport3d.classList.toggle("hidden", stageId !== "s18");
    if (stageId !== "s18" && vmStatusEl) vmStatus(null);
    meshDirty = true; /* 触发重建保证 morphs/lattice 同步 */
  }
  function updateLegend() {
    const items = [];
    if (stageId === "s1") items.push(["#ff7830", "蒙版内(膨胀)"], ["#00e5ff", "sprite轮廓"]);
    if (stageId === "s2") items.push(["#22303f", "三角形填充"], ["#00e5ff", "网格线"], ["#4ade80", "手部加密区"], ["#ffe066", "面部加密区"]);
    if (stageId === "s3") items.push(["hsl(30,62%,55%)", "骨骼(部位色)"], ["#ff9f43", "影响半径圈"]);
    if (stageId === "s4") items.push(["hsl(30,62%,55%)", "主骨骼连线"], ["#ff5c5c", "Pin固定点"]);
    if (stageId === "s5") items.push(["#b085ff", "FFD晶格"], ["hsl(30,62%,55%)", "骨骼"]);
    if (stageId === "s6") items.push(["#4ade80", "smile域"], ["#ffe066", "blink域"]);
    if (stageId === "s7") items.push(["#ff9f43", "头部区"], ["#4ade80", "五官盒"], ["#ffe066", "sx曲线"], ["#b085ff", "弹簧耳"]);
    if (stageId === "s8") items.push(["#4ade80", "Jaw 下颌域"], ["#ffe066", "Lips 唇形域"], ["#00e5ff", "Tongue 舌域"], ["#ff9f43", "当前视位"]);
    if (stageId === "s9") items.push(["#ff9f43", "左臂链/IK-L 目标"], ["#4ade80", "右臂链/IK-R 目标"], ["rgba(100,140,180,1)", "木偶人躯干"], ["#ffe066", "squash 拉伸"], ["#ff5c5c", "reach clamp"]);
    if (stageId === "s10") items.push(["#ff5c5c", "optOn=0 全帧（未精简）"], ["#00c07f", "optOn=1 精简后关键帧"], ["rgb(255,0,0)", "MarkLine 帧标线"], ["rgba(180,180,180,0.5)", "Disable 轨道"]);
    if (stageId === "s11") items.push(["#ff9f43", "兔耳链（级联）"], ["#c792ea", "尾巴链（9 节）"], ["#9fd6ff", "五官层位移读数"], ["#66788c", "V 全 1.0 / H 余弦"]);
    if (stageId === "s12") items.push(["#22303f", "src 模板网格（主骨色）"], ["#00c07f", "dst 重定向网格"], ["#ffe066", "TranslateScale"], ["#ff9f43", "HeightForScale 缩放"]);
    if (stageId === "s13") items.push(["#00e5ff", "原始视角"], ["#ff9f43", "26→10→6 分类"], ["#ffe066", "15° 保持"], ["#b085ff", "FFD 过渡晶格"]);
    if (stageId === "s14") items.push(["#4ade80", "36 Morph 通道"], ["#ff9f43", "12 Bone 通道"], ["#b085ff", "FacialDeform 端点投影"]);
    if (stageId === "s15") items.push(["#4ade80", "0 指数衰减"], ["#b085ff", "1 半衰期振荡"], ["#ff9f43", "2 阻尼比振荡"], ["#66788c", "碰撞半径提示"]);
    if (stageId === "s16") items.push(["#66788c", "鼠标采样"], ["#4ade80", "0.03 简化路径"], ["#00e5ff", "路径角色"], ["#b085ff", "四象限波形"]);
    if (stageId === "s17") items.push(["#4ade80", "F/B 层序与 P/C 补片"], ["#00e5ff", "眼部遮罩裁剪"], ["#ff9f43", "头转 ±45°"], ["#b085ff", "MaskedSprites"]);
    legendEl.innerHTML = items.map(function (it) { return '<span class="lg"><i style="background:' + it[0] + '"></i>' + it[1] + "</span>"; }).join("");
  }

  /* ---------------- 重建 ---------------- */
  function rebuildIfNeeded() {
    if (meshDirty) {
      const partMesh = stageId === "s9" || stageId === "s18";
      pipe.setMesh(NS.mesh.triangulate({
        spacing: P.spacing, maskExpand: partMesh ? 0 : P.maskExpand, curveTol: P.curveTol,
        densifyHand: !!P.densifyHand, densifyFace: !!P.densifyFace, seed: 20261103,
        splitParts: partMesh
      }));
      meshDirty = false; bindingDirty = true;
      meshStatsEl.textContent = "verts=" + pipe.mesh.stats.verts + " tris=" + pipe.mesh.stats.tris + " (" + pipe.mesh.stats.ms + "ms)";
    }
    if (bindingDirty) {
      pipe.setBinding(P.radius, 200, P.bindPower);
      bindingDirty = false;
    }
  }

  /* ---------------- Pin 交互 ---------------- */
  cv.addEventListener("click", function (ev) {
    if (stageId !== "s4") return;
    const rect = cv.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (cv.width / rect.width);
    const y = (ev.clientY - rect.top) * (cv.height / rect.height);
    if (pipe.togglePin(x, y, 14)) return;
  });

  /* ---------------- IK 目标拖拽（S9） ---------------- */
  function evPos(ev) {
    const rect = cv.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) * (cv.width / rect.width), y: (ev.clientY - rect.top) * (cv.height / rect.height) };
  }
  cv.addEventListener("mousedown", function (ev) {
    if (stageId === "s16") {
      const S = NS.stages.WAVE_STATE; S.drag = true; S.driver = NS.wave.createDriver();
      NS.wave.pathDrive(evPos(ev), { state: S.driver, reverse: !!P.pathReverse }); return;
    }
    if (stageId !== "s9") return;
    const p = evPos(ev);
    const S = NS.stages.IK_STATE;
    if (Math.hypot(p.x - S.targetL.x, p.y - S.targetL.y) < 18) S.drag = "L";
    else if (Math.hypot(p.x - S.targetR.x, p.y - S.targetR.y) < 18) S.drag = "R";
  });
  cv.addEventListener("mousemove", function (ev) {
    if (stageId === "s16" && NS.stages.WAVE_STATE.drag) {
      NS.wave.pathDrive(evPos(ev), { state: NS.stages.WAVE_STATE.driver, reverse: !!P.pathReverse }); return;
    }
    const S = NS.stages.IK_STATE;
    if (stageId !== "s9" || !S.drag) return;
    const p = evPos(ev);
    if (S.drag === "L") { S.targetL.x = M.clamp(p.x, 60, 900); S.targetL.y = M.clamp(p.y, 60, 580); }
    else { S.targetR.x = M.clamp(p.x, 60, 900); S.targetR.y = M.clamp(p.y, 60, 580); }
  });
  window.addEventListener("mouseup", function () { NS.stages.IK_STATE.drag = null; NS.stages.WAVE_STATE.drag = false; });

  /* ---------------- 主循环 ---------------- */
  function frame(now) {
    const dtReal = Math.min((now - lastNow) / 1000, 0.05);
    lastNow = now;
    if (playing) t += dtReal * P.speed;
    rebuildIfNeeded();
    const c = cfg();
    if (c) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      c.build(ctx, t, pipe);
      fpsEl.textContent = "dt=" + Math.round(dtReal * 1000) + "ms";
    }
    requestAnimationFrame(frame);
  }

  /* ---------------- 视频导入（S18：仅在 s18 阶段显示） ---------------- */
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.id = "vmFileInput";
  fileInput.className = "hidden";
  fileInput.accept = "video/*,.mp4,.webm,.mov";
  const transportEl = document.getElementById("transport");
  if (transportEl) transportEl.appendChild(fileInput);
  const btnImport = document.createElement("button");
  btnImport.id = "btnImportVideo";
  btnImport.className = "tbtn hidden";
  btnImport.textContent = "⬆ 导入视频";
  transportEl.appendChild(btnImport);
  const btnExport3d = document.createElement("button");
  btnExport3d.id = "btnExport3d";
  btnExport3d.className = "tbtn hidden";
  btnExport3d.textContent = "⬇ 3D 清理数据";
  btnExport3d.disabled = true;
  transportEl.appendChild(btnExport3d);
  const vmStatusEl = document.createElement("span");
  vmStatusEl.id = "vmStatus";
  vmStatusEl.className = "vmstatus hidden";
  transportEl.appendChild(vmStatusEl);
  let vmSession = null;              /* 惰性创建：非 s18 路径零开销 */
  // The same-origin editor reads completed observations only on a user action.
  NS.readVideoCapture = function () {
    const state = vmSession && vmSession.getState();
    if (!state || state.phase !== "done" || !state.capture) return null;
    const { frames, times, meta } = state.capture;
    return { observations: { frames, times, meta }, cleaned: vmSession.export3D(),
      options: { mirrorX: !!P.vmocapMirror, swapLR: !!P.vmocapSwap, minCutoff: P.vmocapCutoff, beta: P.vmocapBeta } };
  };
  function readyVideoText(s) {
    let label = "视频动作就绪 " + (s.frameCount || 0) + "f" + (s.delegate ? " · " + s.delegate : "");
    if (s.motion3d && s.motion3d.summary) label += " · 3D 姿态已清理（髋部相对坐标）";
    else if (s.motion3d && s.motion3d.status === "error") label += " · 3D 清理失败";
    return label;
  }
  btnExport3d.onclick = function () {
    const data = vmSession && vmSession.export3D();
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type:"application/json" }));
    const a = document.createElement("a");a.href=url;
    a.download=(data.source || "mocap").replace(/\.[^.]+$/, "")+".cleaned3d.json";
    try { a.click(); } finally { setTimeout(function () { URL.revokeObjectURL(url); }, 1000); }
  };
  function vmStatus(text) {
    if (!vmStatusEl) return;
    if (text) { vmStatusEl.textContent = text; vmStatusEl.classList.toggle("hidden", false); }
    else vmStatusEl.classList.toggle("hidden", true);
  }
  btnImport.onclick = function () {
    if (typeof fileInput.click === "function") fileInput.click();
  };
  fileInput.onchange = function () {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = "";            /* 允许连续导入同名文件 */
    if (!f) return;
    if (!NS.vmvideo || typeof NS.vmvideo.createSession !== "function") {
      vmStatus("vmvideo.js 未加载"); return;
    }
    if (!vmSession || vmSession.isDisposed()) {
      vmSession = NS.vmvideo.createSession({
        onUpdate: function (s) {
          btnExport3d.disabled = !(s.motion3d && s.motion3d.frames);
          const map = {
            loading: "载入中…", decoding: "逐帧检测 " + Math.round((s.progress || 0) * 100) + "% (" + (s.delegate || "初始化…") + ")",
            baking: "烘焙与清理动作…", done: readyVideoText(s),
            error: "失败: " + (s.error || ""), cancelled: "已取消"
          };
          vmStatus(map[s.phase] || "");
        }
      });
      pipe.vmSession = vmSession;    /* renderStage18 经 pipe 读取会话 clip */
    }
    vmStatus("载入中…");
    vmSession.openFile(f, {
      mirrorX: !!P.vmocapMirror, swapLR: !!P.vmocapSwap,
      minCutoff: P.vmocapCutoff == null ? 1 : P.vmocapCutoff,
      beta: P.vmocapBeta == null ? 0.007 : P.vmocapBeta
    }).then(function (clip) {
      const state = vmSession.getState();
      if (clip && state.phase === "done" && state.clip === clip) vmStatus(readyVideoText(state));
    }).catch(function () { /* onUpdate 已显示错误 */ });
  };

  /* ---------------- 播放控制 ---------------- */
  const btnPlay = document.getElementById("btnPlay");
  btnPlay.onclick = function () {
    playing = !playing;
    btnPlay.textContent = playing ? "⏸ 暂停" : "▶ 播放";
  };
  document.getElementById("btnReset").onclick = function () {
    t = 0; meshDirty = true; pipe.pins.clear(); pipe.springs.reset();
    pipe.multiDemo = pipe.springDemo = pipe.waveDemo = null;
    NS.stages.WAVE_STATE.driver = null; NS.stages.WAVE_STATE.drag = false;
    /* S18：释放进行中的视频采集（已完成 clip 保留供回放） */
    if (vmSession && typeof vmSession.cancel === "function") {
      try { vmSession.cancel(); } catch (_) {}
    }
  };

  /* ---------------- 启动 ----------------
   * URL 参数（E2E/浏览器自动化）：?stage=<id>&video=<同源视频路径>
   * OS 文件选择对话框无法被浏览器自动化操作：fetch 同源视频构造 File，
   * 经 DataTransfer 赋给 fileInput 后派发 change，复用 onchange 同一入口；
   * 不带参数时行为与原版完全一致。 */
  let initialStage = "s4";
  let autoVideo = null;
  if (typeof window !== "undefined" && window.location && typeof window.location.search === "string") {
    try {
      const q = new URLSearchParams(window.location.search);
      const s = q.get("stage");
      if (s && stageList.some(function (x) { return x.id === s; })) initialStage = s;
      autoVideo = q.get("video");
    } catch (_) { autoVideo = null; }
  }
  setStage(initialStage);
  requestAnimationFrame(frame);
  if (autoVideo) {
    Promise.resolve().then(function () {
      return fetch(autoVideo).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status + " fetching " + autoVideo);
        return r.blob();
      });
    }).then(function (blob) {
      const name = decodeURIComponent(autoVideo.split("/").pop() || "video.mp4");
      const f = new File([blob], name, { type: blob.type || "video/mp4" });
      const dt = new DataTransfer();
      dt.items.add(f);
      fileInput.files = dt.files;                    /* 赋值 FileList（Chromium 支持） */
      fileInput.dispatchEvent(new Event("change"));  /* 与手动选择走同一处理链 */
    }).catch(function (e) {
      if (typeof console !== "undefined" && console.error) console.error("[vm-e2e] auto import failed:", e);
      vmStatus("自动导入失败: " + (e && e.message ? e.message : String(e)));
    });
  }
})(window.CTA);
