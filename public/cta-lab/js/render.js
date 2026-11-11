/* =========================================================================
 * render.js — Canvas 渲染层：网格 / 骨骼 / 权重 / FFD 晶格 / Pin / 曲线
 * ========================================================================= */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math;
  const SK = NS.skin;

  const W = 960, H = 640;

  function drawBackground(ctx) {
    ctx.fillStyle = "#070a0e";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(35,48,66,0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 40; x < W; x += 40) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, H); }
    for (let y = 40; y < H; y += 40) { ctx.moveTo(0, y + 0.5); ctx.lineTo(W, y + 0.5); }
    ctx.stroke();
    ctx.strokeStyle = "rgba(102,120,140,0.5)";
    ctx.beginPath();
    ctx.moveTo(0, SK.CHAR.groundY + 12.5); ctx.lineTo(W, SK.CHAR.groundY + 12.5);
    ctx.stroke();
  }

  /* ---------- 掩膜叠加（缓存到离屏 canvas） ---------- */
  function maskCanvas(mr) {
    if (mr._maskCv) return mr._maskCv;
    const cv = document.createElement("canvas");
    cv.width = mr.bb.w; cv.height = mr.bb.h;
    const c = cv.getContext("2d");
    const img = c.createImageData(mr.bb.w, mr.bb.h);
    for (let i = 0; i < mr.mask.length; i++) {
      if (mr.mask[i]) { img.data[i * 4] = 255; img.data[i * 4 + 1] = 120; img.data[i * 4 + 2] = 40; img.data[i * 4 + 3] = 64; }
    }
    c.putImageData(img, 0, 0);
    mr._maskCv = cv;
    return cv;
  }
  function drawMask(ctx, mr, expand) {
    ctx.drawImage(maskCanvas(mr), mr.bb.x, mr.bb.y);
    ctx.strokeStyle = "rgba(255,159,67,0.85)";
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.strokeRect(mr.bb.x - expand + 0.5, mr.bb.y - expand + 0.5, 0, 0); /* no-op keep style */
    ctx.setLineDash([]);
  }

  function drawShapesOutline(ctx, shapes) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(0,229,255,0.8)";
    for (const s of shapes) {
      const sh = s.shape;
      ctx.beginPath();
      if (sh.type === "circle") ctx.arc(sh.c.x, sh.c.y, sh.r, 0, M.TAU);
      else if (sh.type === "capsule") {
        const a = sh.a, b = sh.b;
        const d = M.vnorm({ x: b.x - a.x, y: b.y - a.y });
        const nx = -d.y * sh.r, ny = d.x * sh.r;
        ctx.moveTo(a.x + nx, a.y + ny);
        ctx.lineTo(b.x + nx, b.y + ny);
        ctx.arc(b.x, b.y, sh.r, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
        ctx.lineTo(a.x - nx, a.y - ny);
        ctx.arc(a.x, a.y, sh.r, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false);
        ctx.closePath();
      } else {
        ctx.moveTo(sh.pts[0].x, sh.pts[0].y);
        for (let i = 1; i < sh.pts.length; i++) ctx.lineTo(sh.pts[i].x, sh.pts[i].y);
        ctx.closePath();
      }
      ctx.stroke();
    }
  }

  /* ---------- 数据驱动曲线范围 ---------- */
  function curveRange(samples) {
    let min = Infinity, max = -Infinity;
    for (const value of samples) {
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value); max = Math.max(max, value);
    }
    return min === Infinity ? { min: 0, max: 0 } : { min: min, max: max };
  }
  function curveY(value, range, baseline, height) {
    const span = range.max - range.min;
    /* Keep extrema inside the plot, and constant channels on its centreline. */
    return baseline - height * (span > 0 ? 0.05 + 0.9 * (value - range.min) / span : 0.5);
  }

  /* ---------- 三角网格 ---------- */
  function drawMesh(ctx, mr, verts, o) {
    o = o || {};
    const tris = mr.tris, vB = mr.verts;
    if (o.fill) {
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        const a = verts[t[0]], b = verts[t[1]], c = verts[t[2]];
        const col = o.domColor && o.domColor[i] >= 0 ? SK.boneColor(o.domColor[i], 58, 40) : "#22303f";
        ctx.fillStyle = col;
        ctx.globalAlpha = o.fillAlpha == null ? 0.5 : o.fillAlpha;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y);
        ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (o.wire) {
      ctx.strokeStyle = o.wireColor || "rgba(0,229,255,0.30)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let i = 0; i < tris.length; i++) {
        const t = tris[i];
        const a = verts[t[0]], b = verts[t[1]], c = verts[t[2]];
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.closePath();
      }
      ctx.stroke();
    }
    if (o.verts) {
      for (let i = 0; i < vB.length; i++) {
        ctx.fillStyle = o.vertColor && o.vertColor[i] ? o.vertColor[i] : "rgba(255,224,102,0.8)";
        const p = verts[i];
        ctx.fillRect(p.x - 1.2, p.y - 1.2, 2.4, 2.4);
      }
    }
  }

  function drawPoints(ctx, pts, color, size) {
    ctx.fillStyle = color;
    for (let i = 0; i < pts.length; i++) ctx.fillRect(pts[i].x - size / 2, pts[i].y - size / 2, size, size);
  }

  /* ---------- 骨骼 ---------- */
  function drawBones(ctx, fk, o) {
    o = o || {};
    const B = SK.BONES;
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      const j = fk.joints[b.n], t = fk.tips[b.n];
      const col = b.spring ? "#b085ff" : SK.boneColor(i);
      ctx.strokeStyle = col;
      ctx.lineWidth = b.spring ? 3.4 : 3.8;
      ctx.beginPath(); ctx.moveTo(j.x, j.y); ctx.lineTo(t.x, t.y); ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(j.x, j.y, 3.1, 0, M.TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(t.x, t.y, 2.3, 0, M.TAU); ctx.fill();
      if (o.labels) {
        ctx.fillStyle = "rgba(201,214,227,0.75)";
        ctx.font = "9px Consolas";
        ctx.fillText(b.n, t.x + 4, t.y - 2);
      }
    }
  }

  function drawRadius(ctx, binding) {
    const B = SK.BONES;
    ctx.strokeStyle = "rgba(255,159,67,0.22)";
    ctx.setLineDash([4, 3]);
    for (let i = 0; i < B.length; i++) {
      const b = B[i], r = binding.R[i];
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(b.j[0], b.j[1], r, 0, M.TAU); ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  /* ---------- 顶点双绑连线 ---------- */
  function drawBindLinks(ctx, mr, binding, verts, fk, limit) {
    const B = SK.BONES;
    ctx.lineWidth = 0.8;
    let shown = 0;
    for (let vi = 0; vi < verts.length && shown < (limit || 160); vi += 3) {
      const i0 = binding.infl[vi * 2], i1 = binding.infl[vi * 2 + 1];
      const p = verts[vi];
      if (i0 >= 0) {
        ctx.strokeStyle = SK.boneColor(i0, 70, 62);
        const j = fk.joints[B[i0].n];
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(j.x, j.y); ctx.stroke();
        shown++;
        if (i1 >= 0 && binding.wts[vi * 2 + 1] > 0.05) {
          ctx.strokeStyle = SK.boneColor(i1, 70, 45);
          const j2 = fk.joints[B[i1].n];
          ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(j2.x, j2.y); ctx.stroke();
        }
      }
    }
  }

  /* ---------- FFD 晶格 ---------- */
  function drawLattice(ctx, L, disp) {
    const b = L.box;
    ctx.strokeStyle = "rgba(176,133,255,0.75)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 3]);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.setLineDash([]);
    const P = function (i) { return { x: L.pts[i].x + disp[i].x, y: L.pts[i].y + disp[i].y }; };
    for (let r = 0; r <= L.rows; r++) {
      ctx.beginPath();
      for (let c = 0; c <= L.cols; c++) { const p = P(r * (L.cols + 1) + c); if (c === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); }
      ctx.stroke();
    }
    for (let c = 0; c <= L.cols; c++) {
      ctx.beginPath();
      for (let r = 0; r <= L.rows; r++) { const p = P(r * (L.cols + 1) + c); if (r === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); }
      ctx.stroke();
    }
    for (let i = 0; i < L.pts.length; i++) {
      const p = P(i);
      ctx.fillStyle = "#b085ff";
      ctx.beginPath(); ctx.arc(p.x, p.y, 3.4, 0, M.TAU); ctx.fill();
      ctx.strokeStyle = "#0b0f14"; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  /* ---------- Pin ---------- */
  function drawPins(ctx, pins, verts) {
    ctx.strokeStyle = "#ff5c5c";
    ctx.lineWidth = 1.6;
    for (const idx of pins) {
      const p = verts[idx];
      ctx.beginPath();
      ctx.moveTo(p.x - 5, p.y - 5); ctx.lineTo(p.x + 5, p.y + 5);
      ctx.moveTo(p.x + 5, p.y - 5); ctx.lineTo(p.x - 5, p.y + 5);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, M.TAU); ctx.stroke();
    }
  }

  /* ---------- 角度联动插图 ---------- */
  function drawSxCurve(ctx, x0, y0, cur) {
    const w = 210, h = 92;
    ctx.fillStyle = "rgba(13,19,25,0.85)";
    ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = "#1e2733"; ctx.strokeRect(x0 + 0.5, y0 + 0.5, w, h);
    ctx.strokeStyle = "rgba(102,120,140,0.4)";
    ctx.beginPath(); ctx.moveTo(x0 + 8, y0 + h / 2); ctx.lineTo(x0 + w - 8, y0 + h / 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x0 + w / 2, y0 + 6); ctx.lineTo(x0 + w / 2, y0 + h - 6); ctx.stroke();
    ctx.strokeStyle = "#ffe066"; ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let px = 0; px <= w - 16; px++) {
      const deg = -180 + (px / (w - 16)) * 360;
      const sx = SK.tableSx(deg);
      const X = x0 + 8 + px, Y = y0 + h / 2 - sx * (h / 2 - 10);
      if (px === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    for (let k = -4; k <= 4; k++) {
      const deg = k * 45;
      const X = x0 + 8 + ((deg + 180) / 360) * (w - 16);
      const Y = y0 + h / 2 - SK.tableSx(deg) * (h / 2 - 10);
      ctx.fillStyle = "#66788c"; ctx.fillRect(X - 1.5, Y - 1.5, 3, 3);
    }
    if (cur != null) {
      const X = x0 + 8 + (((cur + 180) % 360 + 360) % 360 / 360) * (w - 16);
      const Y = y0 + h / 2 - SK.tableSx(cur) * (h / 2 - 10);
      ctx.fillStyle = "#ff9f43";
      ctx.beginPath(); ctx.arc(X, Y, 3.6, 0, M.TAU); ctx.fill();
    }
    ctx.fillStyle = "#66788c"; ctx.font = "9.5px Consolas";
    ctx.fillText("sx(θ)  ActorSpriteTranslateAngleLinked.ini", x0 + 10, y0 + h - 6);
    ctx.fillText("-180°", x0 + 6, y0 + h / 2 + 14);
    ctx.fillText("+180°", x0 + w - 32, y0 + h / 2 + 14);
  }

  function drawAngleBox(ctx, st) {
    const HB = SK.HEAD_BOX;
    ctx.strokeStyle = "rgba(255,159,67,0.6)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeRect(HB.x0, HB.y0, HB.x1 - HB.x0, HB.y1 - HB.y0);
    ctx.setLineDash([]);
    const FB = SK.FEAT_BOX;
    ctx.strokeStyle = "rgba(74,222,128,0.55)";
    ctx.strokeRect(FB.x0, FB.y0, FB.x1 - FB.x0, FB.y1 - FB.y0);
    if (st) {
      ctx.fillStyle = "rgba(255,159,67,0.9)"; ctx.font = "10px Consolas";
      ctx.fillText("sx=" + st.sx.toFixed(2) + "  shift=" + st.shift.toFixed(1), HB.x0, HB.y0 - 5);
    }
  }

  /* ---------- Morph 高亮 ---------- */
  function drawMorphMask(ctx, verts, masks, colors) {
    for (let i = 0; i < verts.length; i++) {
      if (masks.smileMask[i]) { ctx.fillStyle = colors[0]; ctx.fillRect(verts[i].x - 1.4, verts[i].y - 1.4, 2.8, 2.8); }
      if (masks.blinkMask[i]) { ctx.fillStyle = colors[1]; ctx.fillRect(verts[i].x - 1.4, verts[i].y - 1.4, 2.8, 2.8); }
    }
  }

  /* ---------- 弹簧能量条 ---------- */
  function drawSpringMeter(ctx, e) {
    const x0 = 14, y0 = 596, w = 170;
    ctx.fillStyle = "rgba(13,19,25,0.85)"; ctx.fillRect(x0 - 6, y0 - 16, w + 12, 34);
    ctx.fillStyle = "#66788c"; ctx.font = "9.5px Consolas";
    ctx.fillText("SPRING ENERGY (ear×4)", x0, y0 - 5);
    ctx.strokeStyle = "#1e2733"; ctx.strokeRect(x0 + 0.5, y0 + 0.5, w, 10);
    ctx.fillStyle = "#b085ff";
    ctx.fillRect(x0 + 1, y0 + 1, M.clamp(e / 4, 0, 1) * (w - 2), 8);
  }

  /* ---------- FFD 控制点精灵（FFDCircle.lua 1:1） ----------
   * 证据：nWidth=9 nHeight=9 · PICKED_TYPE_NORMAL=0(HOVER=1/CLICK=2 纵向偏移 9px)
   *      SetRect(nPosX-5, nPosY-5, 9, 9) 命中框比绘制区域外扩 1px
   */
  function drawFFDCircles(ctx, pts) {
    const S = 9;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const st = p.state || 0;   /* 0 NORMAL / 1 HOVER / 2 CLICK */
      ctx.fillStyle = st === 2 ? "#ff9f43" : st === 1 ? "#ffe066" : "#b085ff";
      ctx.fillRect(p.x - S / 2, p.y - S / 2, S, S);
      ctx.strokeStyle = "rgba(7,10,14,0.9)"; ctx.lineWidth = 1;
      ctx.strokeRect(p.x - S / 2 + 0.5, p.y - S / 2 + 0.5, S - 1, S - 1);
      ctx.strokeStyle = "rgba(176,133,255,0.35)";
      ctx.strokeRect(p.x - 5.5, p.y - 5.5, 11, 11);   /* SetRect 命中框外扩 */
    }
  }

  /* ---------- 骨骼名提示框（BoneTip.lua 1:1） ----------
   * 证据：region 300x30 · SetFont("Arial",12) · SetTextColor(R=0,G=0,B=0)
   *      宽度公式 w = nNameSize*8 + 30 · 显示位置 SetRect(x+10, y-20, w, 25)
   */
  function drawBoneTip(ctx, x, y, boneName) {
    if (!boneName) return;
    const nNameSize = boneName.length;
    const w = nNameSize * 8 + 30;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fillRect(x + 10, y - 20, w, 25);
    ctx.strokeStyle = "rgba(102,120,140,0.6)"; ctx.lineWidth = 1;
    ctx.strokeRect(x + 10.5, y - 20.5, w - 1, 25);
    ctx.fillStyle = "#000000";
    ctx.font = "12px Arial";
    ctx.fillText(boneName, x + 10 + 15, y - 20 + 17);
  }

  /* ---------- 相机工具条（3DMotionConvertor.lua 1:1） ----------
   * 证据：nBgWidth=35 nBgHeight=200 · nBtnSize=25 · nGap=35（末按钮 46）
   *      五按钮 Home/Zoom/Pan/Rotate/CameraTracking + Link 145x30
   *      CLuaTip SetColor(R=1,G=1,B=1) SetTextAlign(AT_MiddleCenter) SetTextColor(R=0,G=0,B=0)
   *      Tip 宽度 = #strTip*8 + 30
   */
  function drawCamToolbar(ctx, x0, y0) {
    const BW = 35, BH = 200, BS = 25;
    ctx.fillStyle = "rgba(20,27,36,0.92)";
    ctx.fillRect(x0, y0, BW, BH);
    ctx.strokeStyle = "rgba(102,120,140,0.7)"; ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, BW - 1, BH - 1);
    const btns = [
      { y: 4,  tip: "Reset Camera", sym: "⌂",   act: "ClickResetCam" },
      { y: 39, tip: "Zoom",        sym: "⌕",   act: "ClickCamZoom", check: true },
      { y: 74, tip: "Pan",         sym: "✥",   act: "ClickCamPan", check: true },
      { y: 109,tip: "Rotate",      sym: "⟳",   act: "ClickCamRot", check: true },
      { y: 144,tip: "Camera Tracking", sym: "◎", act: "ClickCamTrack", check: true }
    ];
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      const bx = x0 + (BW - BS) / 2, by = y0 + b.y;
      const on = b.act === "ClickCamTrack";   /* demo：Tracking 呈 checkable 选中态 */
      ctx.fillStyle = on ? "#ff9f43" : "rgba(35,48,66,0.9)";
      ctx.fillRect(bx, by, BS, BS);
      ctx.strokeStyle = "rgba(102,120,140,0.8)";
      ctx.strokeRect(bx + 0.5, by + 0.5, BS - 1, BS - 1);
      ctx.fillStyle = on ? "#0b0f14" : "#c9d6e3";
      ctx.font = "13px Consolas";
      ctx.textAlign = "center";
      ctx.fillText(b.sym, bx + BS / 2, by + BS / 2 + 5);
      ctx.textAlign = "left";
      /* CLuaTip：白底黑字、文字居中、宽=#tip*8+30 */
      const tw = b.tip.length * 8 + 30;
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.fillRect(x0 + BW + 4, by, tw, 22);
      ctx.strokeStyle = "rgba(102,120,140,0.5)";
      ctx.strokeRect(x0 + BW + 4.5, by + 0.5, tw - 1, 21);
      ctx.fillStyle = "#000000";
      ctx.font = "10px Arial";
      ctx.textAlign = "center";
      ctx.fillText(b.tip, x0 + BW + 4 + tw / 2, by + 14);
      ctx.textAlign = "left";
    }
    /* Link 按钮 145x30 ClickLinkToStage */
    const ly = y0 + BH + 8;
    ctx.fillStyle = "rgba(35,48,66,0.9)";
    ctx.fillRect(x0, ly, 145, 30);
    ctx.strokeStyle = "rgba(255,159,67,0.6)";
    ctx.strokeRect(x0 + 0.5, ly + 0.5, 144, 29);
    ctx.fillStyle = "#ff9f43"; ctx.font = "11px Consolas"; ctx.textAlign = "center";
    ctx.fillText("Link (ClickLinkToStage)", x0 + 72.5, ly + 19);
    ctx.textAlign = "left";
  }

  /* ---------- IK 木偶人（3DMotionConvActorColors.ini 1:1） ----------
   * 证据：分肢 DiffuseColor — LeftArm 250,120,10 · RightArm 50,150,0
   *      LeftHand 150,70,0 · RightHand 50,100,0 · LeftLeg 250,120,10 · RightLeg 50,150,0
   *      LeftFoot 150,70,0 · RightFoot 50,100,0 · Head/Body 100,140,180 · Opacity 0.7
   */
  const PUPPET_COLORS = {
    Head: "rgba(100,140,180,0.85)", Body: "rgba(100,140,180,0.85)",
    LeftArm: "rgba(250,120,10,0.85)", RightArm: "rgba(50,150,0,0.85)",
    LeftHand: "rgba(150,70,0,0.95)", RightHand: "rgba(50,100,0,0.95)",
    LeftLeg: "rgba(250,120,10,0.85)", RightLeg: "rgba(50,150,0,0.85)",
    LeftFoot: "rgba(150,70,0,0.95)", RightFoot: "rgba(50,100,0,0.95)"
  };
  function drawIKPuppet(ctx, fk) {
    const seg = function (a, b, col, w) {
      ctx.strokeStyle = col; ctx.lineWidth = w || 10; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    };
    /* 腿 */
    seg(fk.joints.thighL, fk.tips.thighL, PUPPET_COLORS.LeftLeg, 13);
    seg(fk.joints.shankL, fk.tips.shankL, PUPPET_COLORS.LeftLeg, 12);
    seg(fk.joints.footL, fk.tips.footL, PUPPET_COLORS.LeftFoot, 10);
    seg(fk.joints.thighR, fk.tips.thighR, PUPPET_COLORS.RightLeg, 13);
    seg(fk.joints.shankR, fk.tips.shankR, PUPPET_COLORS.RightLeg, 12);
    seg(fk.joints.footR, fk.tips.footR, PUPPET_COLORS.RightFoot, 10);
    /* 躯干 */
    seg(fk.joints.hip, fk.tips.chest, PUPPET_COLORS.Body, 20);
    /* 臂（肩关节取 chest 上方 armUp 关节） */
    seg(fk.joints.armUpL, fk.tips.armUpL, PUPPET_COLORS.LeftArm, 11);
    seg(fk.joints.foreL, fk.tips.foreL, PUPPET_COLORS.LeftArm, 10);
    seg(fk.joints.handL, fk.tips.handL, PUPPET_COLORS.LeftHand, 9);
    seg(fk.joints.armUpR, fk.tips.armUpR, PUPPET_COLORS.RightArm, 11);
    seg(fk.joints.foreR, fk.tips.foreR, PUPPET_COLORS.RightArm, 10);
    seg(fk.joints.handR, fk.tips.handR, PUPPET_COLORS.RightHand, 9);
    /* 头 */
    const hc = { x: (fk.joints.head.x + fk.tips.head.x) / 2, y: (fk.joints.head.y + fk.tips.head.y) / 2 };
    ctx.fillStyle = PUPPET_COLORS.Head;
    ctx.beginPath(); ctx.arc(hc.x, hc.y, 26, 0, M.TAU); ctx.fill();
  }

  /* ---------- IK 目标 gizmo 与链可视化 ---------- */
  function drawIKTarget(ctx, T, color, label) {
    if (!T) return;
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(T.x, T.y, 11, 0, M.TAU); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(T.x - 16, T.y); ctx.lineTo(T.x - 6, T.y);
    ctx.moveTo(T.x + 6, T.y); ctx.lineTo(T.x + 16, T.y);
    ctx.moveTo(T.x, T.y - 15); ctx.lineTo(T.x, T.y - 6);
    ctx.moveTo(T.x, T.y + 6); ctx.lineTo(T.x, T.y + 15);
    ctx.stroke();
    if (label) {
      ctx.fillStyle = color; ctx.font = "10px Consolas";
      ctx.fillText(label, T.x + 14, T.y - 12);
    }
  }
  function drawIKChains(ctx, ik) {
    if (!ik || !ik.chains) return;
    for (let i = 0; i < ik.chains.length; i++) {
      const c = ik.chains[i];
      const col = c.chain.side === "L" ? "#ff9f43" : "#4ade80";
      ctx.strokeStyle = col; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(c.S.x, c.S.y); ctx.lineTo(c.E.x, c.E.y); ctx.lineTo(c.H.x, c.H.y); ctx.stroke();
      if (c.clamped) {
        ctx.fillStyle = "#ff5c5c"; ctx.font = "9px Consolas";
        ctx.fillText("reach clamp", c.target.x + 14, c.target.y + 16);
      }
      if (c.stretched) {
        ctx.fillStyle = "#ffe066"; ctx.font = "9px Consolas";
        ctx.fillText("squash forearm", c.target.x + 14, c.target.y + 16);
      }
    }
  }

  /* ---------- Timeline 轨道渲染器（Timeline.ini 1:1） ----------
   * 证据：Config/Timeline.ini
   *   [TickTrack] MarkLine=RGB(255,0,0) · TxtColor=RGB(33,33,33) · TxtMinSize=12 · TxtFace=MS Sans Serif
   *   [KeyTrack1] TrackBgType=1 · Disable=RGBA(180,180,180,127) · DisableSel=RGBA(180,180,180,178)
   *   四类轨道：KeyTrack1-8（Caption 分组）· TransKeyTrack1 · LinkKeyTrack1 · SwitchTrack1（TrackKey=SwitchBtn1）
   */
  const TL_STYLE = {
    MarkLine: "rgb(255,0,0)",
    TxtColor: "rgb(33,33,33)",
    TxtMinSize: 12,
    TxtFace: "MS Sans Serif, Verdana, sans-serif",
    Disable: "rgba(180,180,180,0.4980392156862745)",      /* 127/255 精确值 */
    DisableSel: "rgba(180,180,180,0.6980392156862745)",   /* 178/255 精确值 */
    TrackBg: "#f2f4f7",
    TrackBgGroup: "#e8ecf1",
    KeyBefore: "#ff5c5c",   /* 精简前键点 */
    KeyAfter: "#00c07f",    /* 精简后键点 */
    KeyLine: "#9aa7b4",
    FrameSpan: 90
  };
  function drawTimeline(ctx, tracks, frame, cmp, geo) {
    /* geo: { x, y, w, h, rowH }，tracks: [{ name, type, keys, caption?, disabled? }] */
    const g = geo || { x: 40, y: 380, w: 820, h: 180, rowH: 22 };
    const span = TL_STYLE.FrameSpan;
    const fx = function (f) { return g.x + (f / span) * g.w; };
    /* 区域背景 */
    ctx.fillStyle = TL_STYLE.TrackBg;
    ctx.fillRect(g.x, g.y, g.w, g.h);
    /* 帧刻度：每 10 帧主刻度（红标线 + 深灰文字） */
    ctx.strokeStyle = TL_STYLE.MarkLine; ctx.fillStyle = TL_STYLE.TxtColor;
    ctx.font = Math.max(TL_STYLE.TxtMinSize, 11) + "px " + TL_STYLE.TxtFace;
    ctx.textAlign = "center";
    for (let f = 0; f <= span; f += 10) {
      const x = fx(f);
      ctx.beginPath(); ctx.moveTo(x, g.y); ctx.lineTo(x, g.y + g.h); ctx.stroke();
      if (f % 30 === 0) ctx.fillText(String(f), x, g.y - 5);
    }
    /* 当前帧指针（红） */
    if (frame != null) {
      const x = fx(M.clamp(frame, 0, span));
      ctx.strokeStyle = TL_STYLE.MarkLine; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x, g.y - 4); ctx.lineTo(x, g.y + g.h); ctx.stroke();
    }
    /* 轨道行 */
    let y = g.y + 6;
    ctx.textAlign = "left";
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i];
      const bandY = y + (g.rowH - 8) / 2;
      /* Caption 分组轨道首行加粗底色（TrackBgType=1 证据） */
      ctx.fillStyle = tr.caption ? TL_STYLE.TrackBgGroup : TL_STYLE.TrackBg;
      ctx.fillRect(g.x + 2, y, g.w - 4, g.rowH - 4);
      if (tr.disabled) {
        ctx.fillStyle = TL_STYLE.Disable;
        ctx.fillRect(g.x + 2, y, g.w - 4, g.rowH - 4);
      }
      /* 轨道名 */
      ctx.fillStyle = TL_STYLE.TxtColor;
      ctx.font = "10px " + TL_STYLE.TxtFace;
      ctx.fillText(tr.name, g.x + 8, y + 13);
      /* 类型徽标 */
      ctx.fillStyle = tr.type === "Key" ? "#5b7fd6" : tr.type === "Trans" ? "#9a6fd6" : tr.type === "Link" ? "#d69a3c" : "#3ca88c";
      ctx.fillText(tr.type, g.x + 118, y + 13);
      /* 键线与键点 */
      if (tr.keys && tr.keys.length) {
        ctx.strokeStyle = TL_STYLE.KeyLine; ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(fx(tr.keys[0]), bandY + 4); ctx.lineTo(fx(tr.keys[tr.keys.length - 1]), bandY + 4);
        ctx.stroke();
        for (let k = 0; k < tr.keys.length; k++) {
          /* 精简前键点（红，底层） */
          ctx.fillStyle = TL_STYLE.KeyBefore;
          ctx.fillRect(fx(tr.keys[k]) - 2.5, bandY + 1, 5, 6);
        }
      }
      /* 精简后键点（绿，上层叠加对比）：每轨独立（D04），回退全局 cmp 保持兼容 */
      const cmpTrack = tr.cmp || cmp;
      if (cmpTrack && cmpTrack.keys && cmpTrack.keys.length) {
        for (let k = 0; k < cmpTrack.keys.length; k++) {
          ctx.fillStyle = TL_STYLE.KeyAfter;
          ctx.beginPath(); ctx.arc(fx(cmpTrack.keys[k]), bandY + 4, 3.2, 0, M.TAU); ctx.fill();
        }
      }
      y += g.rowH;
    }
    ctx.textAlign = "left";
  }

  function drawTag(ctx, text, x, y, color) {
    ctx.font = "10.5px Consolas";
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = "rgba(13,19,25,0.85)";
    ctx.fillRect(x, y, w, 17);
    ctx.fillStyle = color || "#c9d6e3";
    ctx.fillText(text, x + 5, y + 12);
  }

  /* Independent painter sprites used by S17; masks clip to the actual face.
   * Shapes are demo geometry, while order/mask membership comes from the API.
   */
  function drawLayerSprites(ctx, state) {
    const face = state.sprites.find(s => s.name === "Face");
    function trace(s) {
      ctx.beginPath();
      if (s.type === "ellipse") { ctx.ellipse(s.c.x, s.c.y, s.rx, s.ry, 0, 0, M.TAU); return; }
      const a = s.a, b = s.b, dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      if (!len) { ctx.arc(a.x, a.y, s.r, 0, M.TAU); return; }
      const nx = -dy / len * s.r, ny = dx / len * s.r;
      ctx.moveTo(a.x + nx, a.y + ny); ctx.lineTo(b.x + nx, b.y + ny);
      ctx.arc(b.x, b.y, s.r, Math.atan2(ny, nx), Math.atan2(-ny, -nx), true);
      ctx.lineTo(a.x - nx, a.y - ny);
      ctx.arc(a.x, a.y, s.r, Math.atan2(-ny, -nx), Math.atan2(ny, nx), true); ctx.closePath();
    }
    for (const sprite of state.sprites) {
      if (!sprite.shape) continue;
      ctx.save();
      if (sprite.mask === "Face" && face && face.shape) { trace(face.shape); ctx.clip(); }
      trace(sprite.shape); ctx.fillStyle = sprite.color || "#22303f"; ctx.fill();
      ctx.strokeStyle = "rgba(7,10,14,0.8)"; ctx.lineWidth = 1; ctx.stroke();
      for (const patch of state.patches || []) if (String(sprite.id) === patch.part && patch.source && patch.source.shape) {
        trace(patch.source.shape); ctx.fillStyle = patch.code === "P" ? "#b085ff" : "#4ade80"; ctx.fill();
      }
      ctx.restore();
    }
  }

  NS.render = {
    W: W, H: H,
    drawBackground: drawBackground, drawMask: drawMask, drawShapesOutline: drawShapesOutline,
    drawMesh: drawMesh, curveRange: curveRange, curveY: curveY,
    drawPoints: drawPoints, drawBones: drawBones, drawRadius: drawRadius,
    drawBindLinks: drawBindLinks, drawLattice: drawLattice, drawPins: drawPins,
    drawSxCurve: drawSxCurve, drawAngleBox: drawAngleBox, drawMorphMask: drawMorphMask,
    drawSpringMeter: drawSpringMeter, drawTag: drawTag,
    drawFFDCircles: drawFFDCircles, drawBoneTip: drawBoneTip, drawCamToolbar: drawCamToolbar,
    drawIKPuppet: drawIKPuppet, drawIKTarget: drawIKTarget, drawIKChains: drawIKChains,
    TL_STYLE: TL_STYLE, drawTimeline: drawTimeline, drawLayerSprites: drawLayerSprites
  };
})(window.CTA);
