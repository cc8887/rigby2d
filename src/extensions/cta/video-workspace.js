// SPDX-License-Identifier: MIT OR Apache-2.0
import { row, card, actionButton, captureLayout } from './workspace-ui.js';
import { t } from '../../editor/i18n.js';
import { h } from '../../editor/widgets.js';
import { Pose } from '../../core/pose.js';
import { observationClip, videoMapping } from './operations.js';
import { prepareVideoMotion, readVideoObservations } from './video-motion.js';


export function drawVideoWorkspace({ app, content, report, mutate, runtime, initialVideo }) {
  const doc = app.doc, suggested = videoMapping(doc, runtime);
  let clip = null, observations = null, preview = null, snapshot = null, request = 0, cleaned = null;
  let labFilter = {};
  const file = h('input', { type: 'file', accept: 'video/*,.mp4,.mov,.webm,.json', 'aria-label': t('Video or pose file') });
  const mirror = h('input', { type: 'checkbox' }), swap = h('input', { type: 'checkbox' });
  const scale = h('input', { type: 'number', value: 1, min: 0, step: .01 });
  const name = h('input', { type: 'text', value: 'Video motion', maxLength: 120 });
  const roles = runtime.videomocap.NORM_BONES;
  const controls = roles.map(role => {
    const chosen = suggested[role];
    return h('select', { 'aria-label': t('Video mapping for {role}', { role }) }, h('option', { value: '' }, t('Unmapped')),
      doc.bones.map((bone, i) => h('option', { value: String(i), selected: i === chosen }, bone.name)));
  });
  const canvas = h('canvas', { width: 720, height: 360, 'aria-label': t('Video skeleton preview') });
  const seek = h('input', { type: 'range', value: 0, min: 0, max: 0, step: 1, 'aria-label': t('Video preview frame') });
  const summary = h('p', {}, t('Choose a video or a 33-point pose JSON file.'));
  const time = h('output', {});
  const invalidate = () => { preview = null; bake.disabled = true; seek.disabled = true; time.textContent = ''; paint(); };
  const check = () => { if (app.doc !== doc) throw new Error(t('The character changed. Open video capture again.')); };
  const options = () => ({ ...labFilter, mirrorX: mirror.checked, swapLR: swap.checked });
  const session = runtime.vmvideo.createSession({ onUpdate(state) {
    if (!canvas.isConnected) return;
    if (state.phase === 'loading') summary.textContent = t('Loading pose model…');
    if (state.phase === 'decoding') summary.textContent = t('Capturing with {device}: {progress}%', { device: state.delegate, progress: Math.round(state.progress * 100) });
    if (state.phase === 'baking') summary.textContent = t('Generating 2D motion…');
  } });

  function paint() {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!preview) return;
    const pose = new Pose(doc), seconds = Number(seek.value) / clip.fps;
    pose.apply(doc, preview, seconds, 1); pose.updateWorld(doc);
    const points = doc.bones.map((bone, i) => [pose.world[i].apply([0, 0]), pose.world[i].apply([bone.length, 0])]);
    const fit = p => [360 + (p[0] - bounds.x) * bounds.scale, 180 - (p[1] - bounds.y) * bounds.scale];
    const colors = getComputedStyle(canvas);
    for (const [joint, tip] of points) {
      ctx.strokeStyle = colors.getPropertyValue('--ui-accent'); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(...fit(joint)); ctx.lineTo(...fit(tip)); ctx.stroke();
      ctx.fillStyle = colors.getPropertyValue('--fg'); ctx.beginPath(); ctx.arc(...fit(joint), 3, 0, Math.PI * 2); ctx.fill();
    }
    time.textContent = t('Frame {frame} · {seconds} s', { frame: seek.value, seconds: seconds.toFixed(3) });
  }

  let bounds;
  const prepare = actionButton(t('Preview video motion'), () => {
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
      report(t('Mapping preview ready.'));
    } catch (error) { invalidate(); report(error.message, true); }}, { disabled: true });
  const bake = actionButton(t('Bake video motion'), () => {
    if (!preview || app.doc !== doc || snapshot !== doc.toSnapshot()) return report(t('The character or mapping changed. Preview again.'), true);
    const animation = preview;
    mutate(() => { doc.animations.push(animation); return animation; });
    invalidate();}, { disabled: true, primary: true });
  const cancel = actionButton(t('Cancel capture'), () => {
    request++; session.cancel(); cancel.disabled = true; summary.textContent = t('Capture cancelled.');}, { disabled: true });
  const export3d = actionButton(t('Download cleaned 3D poses'), () => {
    if (!cleaned) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(cleaned)], { type: 'application/json' }));
    const link = h('a', { href: url, download: 'video.cleaned3d.json' });
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);}, { disabled: true });
  function loadClip() {
    const { meta } = observations;
    clip = observationClip(runtime, observations, options());
    summary.textContent = t('{source} · {count} frame(s) · {seconds} s', { source: meta.source, count: clip.rows.length, seconds: clip.duration.toFixed(2) }) + (meta.poseOnly ? t(' · hip-relative rotations') : '');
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
        if (selected.size > 32 * 1024 * 1024) throw new Error(t('Pose JSON must be 32 MB or smaller.'));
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
      if (!observations) throw new Error(t('No usable motion was captured.'));
      loadClip();
      report(t('Motion loaded. Check the bone mapping.'));
    } catch (error) {
      if (generation === request && file.isConnected) { summary.textContent = t('Motion could not be loaded.'); report(error.message, true); }
    } finally { if (generation === request) cancel.disabled = true; }
  };
  for (const control of controls.concat(scale, name)) control.addEventListener('input', invalidate);
  for (const control of [mirror, swap]) control.onchange = () => {
    invalidate(); prepare.disabled = true;
    if (observations) try { loadClip(); } catch (error) { report(error.message, true); }
  };
  seek.oninput = paint; seek.disabled = true;
  content.append(captureLayout(
    card(t('2D video capture'), file, summary,
      row(t('Mirror X'), mirror), row(t('Swap left and right'), swap), row(t('Root motion scale'), scale), row(t('Animation name'), name),
      h('div', { class: 'buttons' }, cancel, export3d), h('p', {}, t('Video is processed locally. The pose model downloads on first use.'))),
    card(t('Motion preview'), canvas, h('div', { class: 'cta-mocap-timeline' }, seek, time),
      h('div', { class: 'buttons' }, prepare, bake)),
    card(t('Bone mapping'), roles.map((role, i) => row(role, controls[i]))),
  ));
  if (initialVideo) {
    observations = initialVideo.observations;
    cleaned = initialVideo.cleaned;
    const { mirrorX, swapLR, minCutoff, beta } = initialVideo.options;
    mirror.checked = mirrorX; swap.checked = swapLR; labFilter = { minCutoff, beta };
    try { loadClip(); report(t('Lab motion received. Check the bone mapping.')); }
    catch (error) { report(error.message, true); }
  }
  return () => { request++; session.dispose(); };
}
