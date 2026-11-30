// SPDX-License-Identifier: MIT OR Apache-2.0
import { h } from '../../editor/widgets.js';
import { Pose } from '../../core/pose.js';
import { suggestMocapMapping } from './mocap.js';
import { prepareVideoMotion, readVideoObservations } from './video-motion.js';

const label = (name, field) => h('label', {}, h('span', {}, name), field);

export function drawVideoWorkspace({ app, content, report, mutate, runtime, initialVideo }) {
  const doc = app.doc, suggested = suggestMocapMapping(doc), used = new Set();
  let clip = null, observations = null, preview = null, snapshot = null, request = 0, cleaned = null;
  let labFilter = {};
  const file = h('input', { type: 'file', accept: 'video/*,.mp4,.mov,.webm,.json', 'aria-label': '视频或姿态观测文件' });
  const mirror = h('input', { type: 'checkbox' }), swap = h('input', { type: 'checkbox' });
  const scale = h('input', { type: 'number', value: 1, min: 0, step: .01 });
  const name = h('input', { type: 'text', value: 'Video motion', maxLength: 120 });
  const roles = runtime.videomocap.NORM_BONES;
  const controls = roles.map(role => {
    let chosen = doc.boneIndex(role) ?? suggested[role === 'hip' ? 'pelvis' : role];
    if (chosen == null || used.has(chosen)) chosen = null;
    if (chosen !== null) used.add(chosen);
    return h('select', { 'aria-label': `视频映射 ${role}` }, h('option', { value: '' }, '不驱动'),
      doc.bones.map((bone, i) => h('option', { value: String(i), selected: i === chosen }, bone.name)));
  });
  const canvas = h('canvas', { width: 720, height: 360, 'aria-label': '视频动作骨架预览' });
  const seek = h('input', { type: 'range', value: 0, min: 0, max: 0, step: 1, 'aria-label': '视频动作预览帧' });
  const summary = h('p', {}, '选择本地视频，或导入已采集的 33 点姿态观测 JSON。');
  const time = h('output', {});
  const invalidate = () => { preview = null; bake.disabled = true; seek.disabled = true; time.textContent = ''; paint(); };
  const check = () => { if (app.doc !== doc) throw new Error('角色已切换，请重新打开视频动捕。'); };
  const options = () => ({ ...labFilter, mirrorX: mirror.checked, swapLR: swap.checked });
  const session = runtime.vmvideo.createSession({ onUpdate(state) {
    if (!canvas.isConnected) return;
    if (state.phase === 'loading') summary.textContent = '正在加载姿态模型…';
    if (state.phase === 'decoding') summary.textContent = `识别中 · ${state.delegate} · ${Math.round(state.progress * 100)}%`;
    if (state.phase === 'baking') summary.textContent = '正在生成二维动作…';
  } });

  function paint() {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!preview) return;
    const pose = new Pose(doc), seconds = Number(seek.value) / clip.fps;
    pose.apply(doc, preview, seconds, 1); pose.updateWorld(doc);
    const points = doc.bones.map((bone, i) => [pose.world[i].apply([0, 0]), pose.world[i].apply([bone.length, 0])]);
    const fit = p => [360 + (p[0] - bounds.x) * bounds.scale, 180 - (p[1] - bounds.y) * bounds.scale];
    for (const [joint, tip] of points) {
      ctx.strokeStyle = '#81d8b3'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(...fit(joint)); ctx.lineTo(...fit(tip)); ctx.stroke();
      ctx.fillStyle = '#cbe7e0'; ctx.beginPath(); ctx.arc(...fit(joint), 3, 0, Math.PI * 2); ctx.fill();
    }
    time.textContent = `第 ${seek.value} 帧 · ${seconds.toFixed(3)} 秒`;
  }

  let bounds;
  const prepare = h('button', { class: 'cta-primary', disabled: true, onclick: () => {
    try {
      check();
      const mapping = Object.fromEntries(roles.map((role, i) => [role, controls[i].value === '' ? null : Number(controls[i].value)]));
      preview = prepareVideoMotion(doc, runtime, clip, { mapping, scale: scale.valueAsNumber, name: name.value });
      snapshot = doc.toSnapshot();
      const pose = new Pose(doc), box = [Infinity, Infinity, -Infinity, -Infinity];
      const add = ([x, y]) => { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); };
      const root = pose.world[mapping.hip ?? 0];
      if (mapping.hip == null) add([root.tx, root.ty]);
      else for (const row of clip.rows) add([root.tx + row.rx * scale.valueAsNumber, root.ty - row.ry * scale.valueAsNumber]);
      const radius = Math.max(1, ...doc.bones.flatMap((bone, i) => [Math.hypot(pose.world[i].tx - pose.world[mapping.hip ?? 0].tx, pose.world[i].ty - pose.world[mapping.hip ?? 0].ty), bone.length]));
      bounds = { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, scale: Math.min(680 / (box[2] - box[0] + 3 * radius), 320 / (box[3] - box[1] + 3 * radius)) };
      seek.max = String(clip.rows.length - 1); seek.value = '0'; seek.disabled = false; bake.disabled = false; paint();
      report('映射预览已就绪。');
    } catch (error) { invalidate(); report(error.message, true); }
  } }, '预览视频动作');
  const bake = h('button', { class: 'cta-primary', disabled: true, onclick: () => {
    if (!preview || app.doc !== doc || snapshot !== doc.toSnapshot()) return report('角色或映射已变化，请重新预览。', true);
    const animation = preview;
    mutate(() => { doc.animations.push(animation); return animation; });
    invalidate();
  } }, '烘焙视频动作');
  const cancel = h('button', { disabled: true, onclick: () => {
    request++; session.cancel(); cancel.disabled = true; summary.textContent = '已取消识别。';
  } }, '取消识别');
  const export3d = h('button', { disabled: true, onclick: () => {
    if (!cleaned) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(cleaned)], { type: 'application/json' }));
    const link = h('a', { href: url, download: 'video.cleaned3d.json' });
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  } }, '下载清理后的 3D 姿态');
  function loadClip() {
    const { frames, times, meta } = observations;
    clip = runtime.videomocap.bakeClip(frames, times, meta, options());
    if (!clip.rows.some(row => row.valid)) throw new Error('文件中没有可用的人体姿态。');
    if (meta.poseOnly) for (const row of clip.rows) { row.rx = 0; row.ry = 0; }
    summary.textContent = `${meta.source} · ${clip.rows.length} 帧 · ${clip.duration.toFixed(2)} 秒${meta.poseOnly ? ' · 髋部相对姿态，仅投影旋转' : ''}`;
    prepare.disabled = false;
    export3d.disabled = !cleaned;
  }
  file.onchange = async () => {
    const selected = file.files[0], generation = ++request;
    session.cancel(); observations = null; clip = null; cleaned = null; labFilter = {};
    invalidate(); prepare.disabled = true; export3d.disabled = true; cancel.disabled = false;
    try {
      if (!selected) return;
      if (/\.json$/i.test(selected.name)) {
        if (selected.size > 32 * 1024 * 1024) throw new Error('观测 JSON 不得超过 32 MB。');
        const data = JSON.parse(await selected.text());
        if (generation !== request || !file.isConnected) return;
        observations = readVideoObservations(data, selected.name);
      } else {
        await session.openFile(selected, options());
        if (generation !== request || !file.isConnected) return;
        observations = session.getState().capture;
        cleaned = session.export3D();
      }
      check();
      if (!observations) throw new Error('没有采集到可用的动作。');
      loadClip();
      report('动作已读取，请检查骨骼映射。');
    } catch (error) {
      if (generation === request && file.isConnected) { summary.textContent = '动作未载入。'; report(error.message, true); }
    } finally { if (generation === request) cancel.disabled = true; }
  };
  for (const control of controls.concat(scale, name)) control.addEventListener('input', invalidate);
  for (const control of [mirror, swap]) control.onchange = () => {
    invalidate(); prepare.disabled = true;
    if (observations) try { loadClip(); } catch (error) { report(error.message, true); }
  };
  seek.oninput = paint; seek.disabled = true;
  content.append(h('div', { class: 'cta-mocap-layout' },
    h('section', { class: 'cta-card' }, h('h3', {}, '二维视频动捕'), file, cancel, summary, export3d,
      label('镜像 X', mirror), label('交换左右', swap), label('根位移比例', scale), label('动画名称', name),
      h('p', {}, '视频在本机识别，首次使用需下载姿态模型。也可导入清理后的 33 点髋部相对姿态并投影到二维。')),
    h('section', { class: 'cta-card' }, h('h3', {}, '角色骨骼映射'), roles.map((role, i) => label(role, controls[i])))),
  h('section', { class: 'cta-card cta-mocap-preview' }, h('h3', {}, '预览和时间轴'), prepare, bake, canvas,
    h('div', { class: 'cta-mocap-timeline' }, seek, time)));
  if (initialVideo) {
    observations = initialVideo.observations;
    cleaned = initialVideo.cleaned;
    const { mirrorX, swapLR, minCutoff, beta } = initialVideo.options;
    mirror.checked = mirrorX; swap.checked = swapLR; labFilter = { minCutoff, beta };
    try { loadClip(); report('已接收实验室视频动作，请检查角色映射。'); }
    catch (error) { report(error.message, true); }
  }
  return () => { request++; session.dispose(); };
}
