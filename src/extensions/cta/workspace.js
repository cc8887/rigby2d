// SPDX-License-Identifier: MIT OR Apache-2.0
import './workspace.css';
import { h } from '../../editor/widgets.js';
import { Pose } from '../../core/pose.js';
import { createRuntime } from './runtime.js';
import * as adapter from './rigby-adapter.js';
import { createReferenceRig, bakeReferenceMotion } from './reference-rig.js';
import { drawMocapWorkspace } from './mocap-workspace.js';
import { drawVideoWorkspace } from './video-workspace.js';
import { drawCalibrationWorkspace } from './calibration-workspace.js';

const open = new WeakMap();
const row = (label, input) => h('label', {}, h('span', {}, label), input);
const number = (value, min, max, step = 1) => h('input', { type: 'number', value, min, max, step });
const select = (entries, value) => h('select', {}, entries.map(([id, label]) => h('option', { value: id, selected: String(id) === String(value) }, label)));
const card = (title, description, ...children) => h('section', { class: 'cta-card' }, h('h3', {}, title), h('p', {}, description), children);
const value = (input) => {
  const n = Number(input.value);
  if (!Number.isFinite(n) || n < Number(input.min || -Infinity) || n > Number(input.max || Infinity)) throw new RangeError('请填写范围内的有限数值');
  return n;
};
const times = (duration, fps = 30) => Array.from({ length: Math.ceil(duration * fps) + 1 }, (_, i) => Math.min(i / fps, duration));

/** Lazy, removable authoring UI. No per-frame changes to Rigby's evaluator or document format. */
export function openCTAWorkspace(app) {
  if (open.has(app)) return open.get(app).focus();
  const runtime = createRuntime();
  let activePage = 'native';
  let disposePage;
  const content = h('div', { class: 'cta-content' });
  const status = h('div', { class: 'cta-status', role: 'status', 'aria-live': 'polite' }, '所有烘焙结果使用 Rigby 原生关键帧，可保存、撤销和导出。');
  const dialog = h('dialog', { class: 'cta-dialog', 'aria-label': 'CTA 工具箱' });
  open.set(app, dialog);
  const close = () => dialog.close();
  dialog.addEventListener('close', () => { disposePage?.(); open.delete(app); dialog.remove(); });
  // Keep editor shortcuts from changing the project while the modal owns focus.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  const report = (text, error = false) => { status.textContent = text; status.dataset.error = String(error); };
  const mutate = (action) => {
    if (app.doc.scene) return report('请先打开要处理的单个角色项目。', true);
    app.commitHistory(false);
    const before = app.doc.toSnapshot();
    try {
      app.playing = false;
      app.discardPending('CTA tool');
      const result = action();
      const animation = result?.animation ?? (result?.bones && result?.deform ? result : null);
      if (animation) {
        const index = app.doc.animations.indexOf(animation);
        if (index < 0) throw new Error('当前角色已切换，请重新选择操作目标。');
        app.anim = index; app.mode = 'animate'; app.time = 0;
      }
      app.changed();
      app.commitHistory(false);
      report(animation ? `已生成 ${animation.name}。在主时间轴预览；Ctrl+Z 撤销。` : '已应用到当前角色。Ctrl+Z 撤销。');
      return result;
    } catch (error) {
      if (app.doc.toSnapshot() !== before) { app.restore(before); show(activePage); }
      report(error.message, true);
    }
  };
  const button = (label, action) => {
    const document = app.doc;
    return h('button', { class: 'cta-primary', onclick: () => {
      if (activePage === 'native' && app.doc !== document) { show('native'); return report('角色已更新，请重新选择操作目标。'); }
      mutate(action);
    } }, label);
  };
  const tabs = h('nav', { class: 'cta-tabs', role: 'tablist', 'aria-label': 'CTA 工具类别' });
  const pages = { native: '当前角色工具', reference: 'CTA 参考角色', calibration: '视角 / 面部 / 图层', video: '视频动捕', mocap: '3D 动捕导入', lab: '18 阶段实验室' };
  const show = (id, initialVideo) => {
    disposePage?.(); disposePage = null;
    activePage = id;
    content.classList.toggle('cta-lab', id === 'lab');
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.page === id));
    content.replaceChildren();
    if (id === 'lab') {
      // Static assets keep all original interactions and do not share window.CTA with the editor.
      const frame = h('iframe', { src: `${import.meta.env.BASE_URL}cta-lab/index.html`, title: 'CTA 全部 18 阶段交互实验室' });
      const transfer = h('button', { onclick: () => {
        const video = frame.contentWindow?.CTA?.readVideoCapture?.();
        if (!video) return report('请先在实验室 S18 完成视频识别。', true);
        show('video', structuredClone(video));
      } }, '将实验室视频动作映射到角色');
      content.append(h('div', { class: 'cta-lab-actions' }, transfer), frame);
      report('在“视频动捕”中可将二维视频动作烘焙到当前角色。');
    } else if (id === 'mocap') drawMocapWorkspace({app,content,report,mutate});
    else if (id === 'video') disposePage = drawVideoWorkspace({app,content,report,mutate,runtime,initialVideo});
    else if (id === 'calibration') drawCalibrationWorkspace({app,content,report,mutate,runtime});
    else if (id === 'reference') drawReference();
    else drawNative();
  };
  for (const [id, label] of Object.entries(pages)) tabs.append(h('button', { role: 'tab', 'data-page': id, onclick: () => show(id) }, label));
  dialog.append(h('div', { class: 'cta-shell' },
    h('header', { class: 'cta-head' }, h('h2', {}, 'CTA 工具箱'), h('small', {}, '网格 · 变形 · 动作 · 实验室'), h('button', { onclick: close, 'aria-label': '关闭 CTA 工具箱' }, '关闭')),
    tabs, content, status));
  document.body.append(dialog);
  dialog.showModal();
  show('native');

  function drawNative() {
    const doc = app.doc;
    const meshes = doc.slots.flatMap((s, slot) => s.attachments.filter((a) => a.type === 'mesh').map((a) => ({ slot, attachment: a.name, name: `${s.name} / ${a.name}` })));
    const meshSelect = () => select(meshes.map((m, i) => [i, m.name]), meshes.findIndex((m) => m.slot === app.sel?.slot));
    const target = (input) => {
      const m = meshes[Number(input.value)];
      if (!m) throw new Error('请先导入图像并将附件转换成网格，或创建 CTA 参考角色。');
      return { slot: m.slot, attachment: m.attachment };
    };
    const boneSelect = () => select(doc.bones.map((b, i) => [i, b.name]), app.selectedBones()[0] ?? 0);
    const meshBind = meshSelect();
    const bones = select(doc.bones.map((b, i) => [i, b.name]), -1);
    bones.multiple = true; bones.size = 5; bones.className = 'cta-full-select';
    const chosen = new Set(app.selectedBones());
    for (const option of bones.options) option.selected = chosen.size ? chosen.has(Number(option.value)) : Number(option.value) > 0;
    const bindingCard = card('自动双骨绑定', '按骨骼影响距离为当前网格生成最多两个权重。保留网格的静止姿态；重新绑定会替换该网格原有权重。',
      row('网格', meshBind), h('p', {}, '参与绑定的骨骼（Ctrl / Shift 多选）'), bones,
      button('生成双骨权重', () => adapter.bindMeshToBones(doc, { ...target(meshBind), bones: [...bones.selectedOptions].map((o) => Number(o.value)), maxInfluences: 2 })));

    const meshFFD = meshSelect(); const amp = number(12, 0, 200, .5); const dur = number(2, .1, 20, .1);
    const shape = select([['breath', 'FFD 呼吸'], ['width', 'Morph 横向伸缩'], ['height', 'Morph 纵向伸缩']], 'breath');
    const pins = h('input', { type: 'text', placeholder: '例如 0, 12, 18', 'aria-label': '固定顶点编号' });
    const deformCard = card('FFD / Morph / Pin', '在网格范围内生成自由变形或形状插值，写入原生 deform 轨道。固定点使用静止姿态的世界位置。',
      row('网格', meshFFD), row('形状', shape), row('振幅（单位）', amp), row('时长（秒）', dur), row('固定点编号', pins),
      button('烘焙网格变形', () => {
        const amplitude = value(amp), duration = value(dur);
        const pinned = pins.value.trim() ? pins.value.split(',').map((s) => Number(s.trim())) : [];
        return adapter.bakeMeshDeform(doc, { ...target(meshFFD), animation: `CTA ${shape.value}`, times: times(duration), pins: pinned,
          sample(t, { restVertices }) {
            const xs = restVertices.filter((_, i) => i % 2 === 0), ys = restVertices.filter((_, i) => i % 2);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
            const pulse = Math.sin(Math.PI * 2 * t / duration);
            return restVertices.map((p, i) => {
              const x = xs[Math.floor(i / 2)], y = ys[Math.floor(i / 2)];
              if (shape.value === 'width') return i % 2 ? p : p + amplitude * pulse * (x - cx) / Math.max(1, (x1 - x0) / 2);
              if (shape.value === 'height') return i % 2 ? p + amplitude * pulse * (y - cy) / Math.max(1, (y1 - y0) / 2) : p;
              const u = (x - x0) / Math.max(1, x1 - x0), v = (y - y0) / Math.max(1, y1 - y0);
              return p + amplitude * pulse * Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * (i % 2 ? .25 : (x < cx ? -1 : 1));
            });
          },
        });
      }));

    const pathBone = boneSelect(); const ease = select(runtime.wave.eases().map((e) => [e.name, e.name]), 'TT_LINEAR');
    const pathDuration = number(2, .1, 20, .1); const points = [[-100, 0], [0, 65], [100, 0]];
    const pathCanvas = h('canvas', { width: 400, height: 150, 'aria-label': '拖动绘制骨骼路径' });
    const paintPath = () => {
      const ctx = pathCanvas.getContext('2d'); ctx.clearRect(0, 0, 400, 150); ctx.strokeStyle = '#35505f'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, 75); ctx.lineTo(400, 75); ctx.moveTo(200, 0); ctx.lineTo(200, 150); ctx.stroke();
      ctx.strokeStyle = '#81d8b3'; ctx.lineWidth = 2; ctx.beginPath();
      points.forEach(([x, y], i) => i ? ctx.lineTo(x + 200, 75 - y) : ctx.moveTo(x + 200, 75 - y)); ctx.stroke();
    };
    let drawing = false;
    const record = (e) => { const r = pathCanvas.getBoundingClientRect(); points.push([(e.clientX - r.left) * 400 / r.width - 200, 75 - (e.clientY - r.top) * 150 / r.height]); paintPath(); };
    pathCanvas.addEventListener('pointerdown', (e) => { points.length = 0; drawing = true; pathCanvas.setPointerCapture(e.pointerId); record(e); });
    pathCanvas.addEventListener('pointermove', (e) => { if (drawing) record(e); });
    pathCanvas.addEventListener('pointerup', () => { drawing = false; });
    pathCanvas.addEventListener('pointercancel', () => { drawing = false; });
    paintPath();
    const pathCard = card('物件路径 / 36 种缓动', '在下方拖动绘制路径。路径以骨骼的静止位置为中心，写成可编辑的位移轨道。',
      row('骨骼', pathBone), row('缓动', ease), row('时长（秒）', pathDuration), pathCanvas,
      button('烘焙路径动画', () => {
        const bone = Number(pathBone.value), rest = new Pose(doc), origin = rest.world[bone].apply([0, 0]);
        return adapter.bakeBonePath(doc, { animation: 'CTA path', bone, path: points.map(([x, y]) => [x + origin[0], y + origin[1]]), duration: value(pathDuration), fps: 30, easing: ease.value });
      }));

    const springBones = doc.bones.flatMap((b, i) => b.length > 0 ? [[i, b.name]] : []);
    const springBone = select(springBones, app.selectedBones()[0] ?? springBones[0]?.[0]);
    const springMode = select([[0, '指数衰减'], [1, '半衰期振荡'], [2, '阻尼比振荡']], 1);
    const springPreset = select(Object.keys(runtime.spring.presets).map((p) => [p, p]), 'Default');
    const springAngle = number(30, -180, 180); const springDuration = number(3, .1, 20, .1);
    const offsetX = number(20, -500, 500), offsetY = number(0, -500, 500), scale = number(1, 0, 4, .05);
    const endBone = select([['', '单骨'], ...springBones], '');
    const distribution = (key) => select(runtime.spring.curves.map((label, i) => [i, label]), Number(runtime.spring.settings.ChainSetting[key]));
    const poseCurve = distribution('Root_PoseStiffness_CurveType');
    const lengthCurve = distribution('Root_LengthStiffness_CurveType');
    const blendCurve = distribution('Root_AnimationBlend_CurveType');
    springPreset.addEventListener('change', () => { scale.value = springPreset.value === 'Stretch' ? 1.5 : springPreset.value === 'Squash' ? .5 : 1; });
    const springCard = card('三种弹簧模式', '按当前骨骼长度模拟旋转响应，烘焙成原生旋转轨道。上游 Physics 约束仍可用于实时惯性。',
      row('骨骼', springBone), row('模式', springMode), row('预设', springPreset), row('目标旋转（度）', springAngle), row('位移目标 X', offsetX), row('位移目标 Y', offsetY), row('长度比例', scale), row('时长（秒）', springDuration),
      row('链末骨骼', endBone), row('姿态刚度分布', poseCurve), row('长度刚度分布', lengthCurve), row('动画混合分布', blendCurve),
      button('烘焙弹簧动画', () => {
        if (!springBones.length) throw new Error('请先选择一根长度大于零的骨骼。');
        const start = Number(springBone.value), bones = [];
        for (let i = endBone.value === '' ? start : Number(endBone.value); i !== null; i = doc.bones[i].parent) {
          bones.unshift(i);
          if (i === start) break;
        }
        if (bones[0] !== start || bones.some(i => doc.bones[i].length <= 0)) throw new Error('请选择当前骨骼的后代作为链末，链中骨骼长度必须大于零。');
        return adapter.bakeSpringRotation(doc, { animation: 'CTA spring', bones, duration: value(springDuration), fps: 30, mode: Number(springMode.value), preset: springPreset.value, target: value(springAngle),
          parameters: { targetOffset: { x: value(offsetX), y: value(offsetY) }, targetScale: value(scale), poseCurve: Number(poseCurve.value), lengthCurve: Number(lengthCurve.value), blendCurve: Number(blendCurve.value) } });
      }));

    const tolerance = number(.1, 0, 20, .01);
    const optimizeCard = card('关键帧精简', '对当前动画的数值曲线按误差上限精简；保留端点和非线性 / 离散关键帧。', row('允许误差', tolerance),
      button('精简当前动画', () => {
        const animation = app.currentAnimation();
        if (!animation) throw new Error('请在主时间轴选择一个动画。');
        return adapter.reduceAnimationCurves(doc, { animation, tolerance: value(tolerance) });
      }));
    content.append(h('p', { class: 'cta-note' }, '双骨绑定、网格变形、弹簧和路径可直接用于当前角色。IK、重定向、贴图切换和遮罩也可使用 Rigby 自带工具。多视角和面部通道需要角色映射；完整查表行为可在实验室查看。'),
      h('div', { class: 'cta-grid' }, bindingCard, deformCard, pathCard, springCard, optimizeCard));
  }

  function drawReference() {
    const spacing = number(18, 8, 30); const duration = number(2, .1, 20, .1);
    const motion = select(['idle', 'walk', 'run', 'jump', 'wave', 'raise'].map((m) => [m, m]), 'walk');
    const toggles = { useFFD: 'FFD 呼吸', useMorph: 'Smile / Blink', useViseme: '视位口型', useAngle: '头部角度', useSpriteAngle: '精灵角度表', useSpring: '弹簧惯性', useIK: '手部 IK' };
    const inputs = Object.fromEntries(Object.entries(toggles).map(([k]) => [k, h('input', { type: 'checkbox' })]));
    const create = h('button', { class: 'cta-primary', onclick: async () => {
      try {
        const reference = createReferenceRig({ spacing: value(spacing) });
        const canvas = document.createElement('canvas'); canvas.width = reference.width; canvas.height = reference.height;
        const ctx = canvas.getContext('2d');
        reference.mesh.tris.forEach((tri, i) => {
          ctx.fillStyle = runtime.skin.boneColor(reference.binding.triDom[i], 58, 48);
          ctx.beginPath(); tri.forEach((v, j) => { const p = reference.mesh.verts[v]; if (j) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.fill();
        });
        const previous = app.doc;
        await app.newDocument(app.workspace);
        if (app.doc === previous) return;
        app.images.insert(reference.imageName, canvas);
        app.loadDocument(reference.doc, null);
        app.saved = new (reference.doc.constructor)().toSnapshot();
        report('CTA 参考角色已创建。选择效果后烘焙，关闭工具箱即可在主视口预览和保存。');
      } catch (error) { report(error.message, true); }
    } }, '创建 CTA 参考角色');
    const bake = button('烘焙参考动作', () => {
      if (!app.doc.extra.cta) throw new Error('请先创建 CTA 参考角色。');
      return bakeReferenceMotion(app.doc, { name: `CTA ${motion.value}`, duration: value(duration), fps: 30, motion: motion.value,
        ...Object.fromEntries(Object.entries(inputs).map(([k, input]) => [k, input.checked])),
        ffdAmp: .8, ffdRate: 2.2, smile: .65, blink: .35, viseme: 'Ah', headTurn: 30, parallax: .7, springK: 14, springC: 5,
        targetL: { x: 300, y: 320 }, targetR: { x: 560, y: 320 } });
    });
    content.append(h('div', { class: 'cta-grid' },
      card('将参考角色带入主编辑器', '创建真正的 Rigby 骨骼和加权网格，使用原始演示的骨骼模板、网格与双骨权重。当前项目有未保存修改时，会沿用编辑器的保存保护。参考网格请保存为 .rigby 或导出 JSON。', row('网格间距', spacing), create),
      card('将管线烘焙为原生动画', '同时保存骨骼运动和变形补偿，覆盖 LBS、FFD、Morph、Pin、视位、角度联动和 IK。演示中的固定角色映射仅应用于此参考角色。', row('动作', motion), row('时长（秒）', duration),
        h('div', { class: 'cta-ref-options' }, Object.entries(toggles).map(([key, label]) => row(label, inputs[key]))), bake),
      card('完整功能入口', '18 阶段实验室保留参数面板、视频动捕、IK 拖拽、固定点和证据表。S13–S17 的查表与标定算法也可作为独立模块调用；应用于其他角色时需提供视角贴图、面部目标和图层对应关系。',
        h('button', { onclick: () => show('lab') }, '打开 18 阶段实验室'))));
  }
}
