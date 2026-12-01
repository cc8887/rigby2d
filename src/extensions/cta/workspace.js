// SPDX-License-Identifier: MIT OR Apache-2.0
import './workspace.css';
import { dialog as createDialog, button as uiButton, hint } from '../../editor/ui.js';
import { t } from '../../editor/i18n.js';
import { row, card, actionButton } from './workspace-ui.js';
import { h } from '../../editor/widgets.js';
import { animatePath, deformMesh, referenceTexture, springMotion } from './operations.js';
import { createRuntime } from './runtime.js';
import * as adapter from './rigby-adapter.js';
import { createReferenceRig, bakeReferenceMotion } from './reference-rig.js';
import { drawMocapWorkspace } from './mocap-workspace.js';
import { drawVideoWorkspace } from './video-workspace.js';
import { drawCalibrationWorkspace } from './calibration-workspace.js';

const open = new WeakMap();
const number = (value, min, max, step = 1) => h('input', { type: 'number', value, min, max, step });
const select = (entries, value) => h('select', {}, entries.map(([id, label]) => h('option', { value: id, selected: String(id) === String(value) }, label)));
const value = (input) => {
  const n = input.valueAsNumber;
  if (!Number.isFinite(n) || n < Number(input.min || -Infinity) || n > Number(input.max || Infinity)) throw new RangeError(t('Enter a number within the allowed range.'));
  return n;
};

/** Lazy, removable authoring UI. No per-frame changes to Rigby's evaluator or document format. */
export function openCTAWorkspace(app, { tool = 'toolbox', title = t('CTA tools'), target: selection = {} } = {}) {
  if (open.has(app)) return;
  const toolbox = tool === 'toolbox';
  const runtime = createRuntime();
  let activePage = 'native';
  let disposePage;
  const content = h('div', { class: 'cta-content' });
  const status = h('div', { class: 'cta-status ui-hint', role: 'status', 'aria-live': 'polite' });
  const dialog = createDialog({ title, className: 'cta-dialog', onClose() { disposePage?.(); open.delete(app); } });
  open.set(app, dialog);
  dialog.el.addEventListener('keydown', e => e.stopPropagation());
  const report = (text, error = false) => { status.textContent = text; status.dataset.error = String(error); };
  const mutate = (action) => {
    if (app.doc.scene) return report(t('Open a character project first.'), true);
    app.commitHistory(false);
    const before = app.doc.toSnapshot();
    try {
      app.playing = false;
      app.discardPending('CTA tool');
      const result = action();
      const animation = result?.animation ?? (result?.bones && result?.deform ? result : null);
      if (animation && result?.removed === undefined) {
        const index = app.doc.animations.indexOf(animation);
        if (index < 0) throw new Error(t('The character changed. Select the target again.'));
        app.anim = index; app.mode = 'animate'; app.time = 0;
      }
      app.changed();
      app.commitHistory(false);
      report(result?.removed !== undefined ? t('Removed {count} key(s).', { count: result.removed }) : animation ? t('Created {name}.', { name: animation.name }) : t('Applied to the character.'));
      return result;
    } catch (error) {
      if (app.doc.toSnapshot() !== before) { app.restore(before); show(activePage); }
      report(error.message, true);
    }
  };
  const button = (label, action) => {
    const document = app.doc;
    return actionButton(label, () => {
      if (activePage === 'native' && app.doc !== document) { show('native'); return report(t('The character was updated. Select the target again.')); }
      mutate(action);
    }, { primary: !toolbox });
  };
  const tabs = h('nav', { class: 'cta-tabs', role: 'tablist', 'aria-label': t('Tool categories') });
  const pages = { native: t('Character tools'), reference: t('CTA reference character'), calibration: t('Views, face and layers'), video: t('Video motion capture'), mocap: t('Import 3D motion capture'), lab: t('18-stage lab') };
  const show = (id, initialVideo) => {
    disposePage?.(); disposePage = null;
    activePage = id;
    report('');
    content.classList.toggle('cta-lab', id === 'lab');
    for (const b of tabs.children) {
      const active = b.dataset.page === id;
      b.setAttribute('aria-selected', String(active));
      b.tabIndex = active ? 0 : -1;
    }
    content.replaceChildren();
    if (id === 'lab') {
      // Static assets keep all original interactions and do not share window.CTA with the editor.
      const frame = h('iframe', { src: `${import.meta.env.BASE_URL}cta-lab/index.html`, title: t('Interactive CTA lab') });
      const transfer = actionButton(t('Map captured video to character'), () => {
        const video = frame.contentWindow?.CTA?.readVideoCapture?.();
        if (!video) return report(t('Capture a video in stage 18 first.'), true);
        show('video', structuredClone(video));
      });
      content.append(h('div', { class: 'cta-lab-actions' }, transfer), frame);
      report(t('Open Video motion capture to bake the captured motion.'));
    } else if (id === 'mocap') disposePage = drawMocapWorkspace({app,content,report,mutate});
    else if (id === 'video') disposePage = drawVideoWorkspace({app,content,report,mutate,runtime,initialVideo});
    else if (id === 'calibration') drawCalibrationWorkspace({app,content,report,mutate,runtime,tool,selection});
    else if (id === 'reference') drawReference();
    else drawNative();
  };
  if (toolbox) {
    for (const [id, label] of Object.entries(pages)) {
      const tab = uiButton(label, { kind: 'ghost', onclick: () => show(id) });
      tab.setAttribute('role', 'tab');
      tab.dataset.page = id;
      tabs.append(tab);
    }
    tabs.addEventListener('keydown', event => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const items = [...tabs.children], i = items.indexOf(event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : (i + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
      items[next].click();
      items[next].focus();
    });
    dialog.body.append(tabs);
  }
  dialog.body.append(content, status);
  const initialPage = tool === 'layers' ? 'calibration' : Object.hasOwn(pages, tool) ? tool : 'native';
  dialog.el.classList.toggle('cta-compact', initialPage === 'native' && !toolbox);
  show(initialPage);

  function drawNative() {
    const doc = app.doc;
    const skins = doc.activeSkins();
    const meshes = doc.slots.flatMap((slot, index) => {
      const names = new Set([...slot.attachments, ...skins.flatMap(skin => doc.skinAttachments(index, skin))].map(a => a.name));
      return [...names].flatMap(name => {
        const asset = doc.attachment(index, name);
        if (asset?.type !== 'mesh') return [];
        const skin = skins.find(id => doc.skinAttachments(index, id).includes(asset)) ?? null;
        return [{ slot: slot.name, attachment: name, skin }];
      });
    });
    const activeSlot = selection.slot ?? app.sel?.slot;
    const selected = meshes.findIndex(m => doc.slotIndex(m.slot) === activeSlot && (!selection.attachment || m.attachment === selection.attachment));
    const meshSelect = () => select(meshes.map((m, i) => [i, m.slot + ' / ' + m.attachment]), Math.max(0, selected));
    const target = (input) => {
      const m = meshes[Number(input.value)];
      if (!m) throw new Error(t('Select a mesh or create a reference character.'));
      return { slot: doc.slotIndex(m.slot), attachment: m.attachment, skin: m.skin };
    };
    const boneSelect = () => select(doc.bones.map((b, i) => [i, b.name]), selection.bone ?? app.selectedBones()[0] ?? 0);
    const meshBind = meshSelect();
    const bones = select(doc.bones.map((b, i) => [i, b.name]), -1);
    bones.setAttribute('aria-label', t('Binding bones (Ctrl or Shift to select several)'));
    bones.multiple = true; bones.size = 5; bones.className = 'cta-full-select';
    const chosen = new Set(app.selectedBones());
    for (const option of bones.options) option.selected = chosen.size ? chosen.has(Number(option.value)) : Number(option.value) > 0;
    const bindingCard = card(t('Two-bone binding'), hint(t('Replace weights with at most two influences per vertex.')),
      row(t('Mesh'), meshBind), h('p', {}, t('Binding bones (Ctrl or Shift to select several)')), bones,
      button(t('Generate weights'), () => adapter.bindMeshToBones(doc, { ...target(meshBind), bones: [...bones.selectedOptions].map((o) => Number(o.value)), maxInfluences: 2 })));

    const meshFFD = meshSelect(); const amp = number(12, 0, 200, .5); const dur = number(2, .1, 20, .1);
    const shape = select([['breath', t('Breathing lattice')], ['width', t('Horizontal morph')], ['height', t('Vertical morph')]], 'breath');
    const pins = h('input', { type: 'text', placeholder: t('e.g. 0, 12, 18'), 'aria-label': t('Pinned vertex indices') });
    if (selection.attachment && app.meshEdit?.slot === selection.slot && app.meshEdit.name === selection.attachment)
      pins.value = [...(app.meshEdit.selection ?? [])].join(', ');
    meshFFD.addEventListener('change', () => { pins.value = ''; });
    const deformCard = card('FFD / Morph / Pin', hint(t('Pins hold vertices at their setup positions in world space.')),
      row(t('Mesh'), meshFFD), row(t('Shape'), shape), row(t('Amplitude (units)'), amp), row(t('Duration (seconds)'), dur), row(t('Pins'), pins),
      button(t('Bake deformation'), () => {
        const amplitude = value(amp), duration = value(dur);
        const pinned = pins.value.trim() ? pins.value.split(',').map((s) => Number(s.trim())) : [];
        return deformMesh(doc, { ...target(meshFFD), animation: `CTA ${shape.value}`, duration, amplitude,
          preset: shape.value === 'breath' ? 'breathing' : shape.value, pins: pinned });
      }));

    const pathBone = boneSelect(); const ease = select(runtime.wave.eases().map(e => {
      const words = e.name.slice(3).toLowerCase().replaceAll('_', ' ');
      return [e.name, t(words[0].toUpperCase() + words.slice(1))];
    }), 'TT_LINEAR');
    const pathDuration = number(2, .1, 20, .1); const points = [[-100, 0], [0, 65], [100, 0]];
    const pathCanvas = h('canvas', { width: 400, height: 150, 'aria-label': t('Draw the bone path') });
    const paintPath = () => {
      const colors = getComputedStyle(document.documentElement);
      const ctx = pathCanvas.getContext('2d'); ctx.clearRect(0, 0, 400, 150); ctx.strokeStyle = colors.getPropertyValue('--line'); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, 75); ctx.lineTo(400, 75); ctx.moveTo(200, 0); ctx.lineTo(200, 150); ctx.stroke();
      ctx.strokeStyle = colors.getPropertyValue('--ui-accent'); ctx.lineWidth = 2; ctx.beginPath();
      points.forEach(([x, y], i) => i ? ctx.lineTo(x + 200, 75 - y) : ctx.moveTo(x + 200, 75 - y)); ctx.stroke();
    };
    let drawing = false;
    const record = (e) => { const r = pathCanvas.getBoundingClientRect(); points.push([(e.clientX - r.left) * 400 / r.width - 200, 75 - (e.clientY - r.top) * 150 / r.height]); paintPath(); };
    pathCanvas.addEventListener('pointerdown', (e) => { points.length = 0; drawing = true; pathCanvas.setPointerCapture(e.pointerId); record(e); });
    pathCanvas.addEventListener('pointermove', (e) => { if (drawing) record(e); });
    pathCanvas.addEventListener('pointerup', () => { drawing = false; });
    pathCanvas.addEventListener('pointercancel', () => { drawing = false; });
    paintPath();
    const pathCard = card(t('Motion path and easing'), hint(t('Draw a path relative to the setup position of the bone.')),
      row(t('Bone'), pathBone), row(t('Easing'), ease), row(t('Duration (seconds)'), pathDuration), pathCanvas,
      button(t('Bake path'), () => {
        return animatePath(doc, { animation: 'CTA path', bone: Number(pathBone.value), points, space: 'offset',
          duration: value(pathDuration), fps: 30, easing: ease.value });
      }));

    const springBones = doc.bones.flatMap((b, i) => b.length > 0 ? [[i, b.name]] : []);
    const springBone = select(springBones, selection.bone ?? app.selectedBones()[0] ?? springBones[0]?.[0]);
    const springMode = select([[0, t('Exponential decay')], [1, t('Half-life oscillation')], [2, t('Damping ratio oscillation')]], 1);
    const springPreset = select(Object.keys(runtime.spring.presets).map((p) => [p, p]), 'Default');
    const springAngle = number(30, -180, 180); const springDuration = number(3, .1, 20, .1);
    const offsetX = number(20, -500, 500), offsetY = number(0, -500, 500), scale = number(1, 0, 4, .05);
    const endBone = select([['', t('Single bone')], ...springBones], '');
    const distribution = (key) => select(runtime.spring.curves.map((label, i) => [i, label]), Number(runtime.spring.settings.ChainSetting[key]));
    const poseCurve = distribution('Root_PoseStiffness_CurveType');
    const lengthCurve = distribution('Root_LengthStiffness_CurveType');
    const blendCurve = distribution('Root_AnimationBlend_CurveType');
    springPreset.addEventListener('change', () => { scale.value = springPreset.value === 'Stretch' ? 1.5 : springPreset.value === 'Squash' ? .5 : 1; });
    const springCard = card(t('Spring motion'), hint(t('Set the response of a bone or a chain of bones.')),
      row(t('Bone'), springBone), row(t('Mode'), springMode), row(t('Preset'), springPreset), row(t('Target rotation (degrees)'), springAngle), row(t('Target offset X'), offsetX), row(t('Target offset Y'), offsetY), row(t('Length scale'), scale), row(t('Duration (seconds)'), springDuration),
      row(t('Last bone in chain'), endBone), row(t('Pose stiffness distribution'), poseCurve), row(t('Length stiffness distribution'), lengthCurve), row(t('Animation blend distribution'), blendCurve),
      button(t('Bake spring'), () => {
        if (!springBones.length) throw new Error(t('Select a bone with positive length.'));
        const start = Number(springBone.value), bones = [];
        for (let i = endBone.value === '' ? start : Number(endBone.value); i !== null; i = doc.bones[i].parent) {
          bones.unshift(i);
          if (i === start) break;
        }
        if (bones[0] !== start || bones.some(i => doc.bones[i].length <= 0)) throw new Error(t('Choose a descendant. Every bone in the chain must have positive length.'));
        return springMotion(doc, { animation: 'CTA spring', bones, duration: value(springDuration), fps: 30, mode: Number(springMode.value), preset: springPreset.value, target: value(springAngle),
          parameters: { targetOffset: { x: value(offsetX), y: value(offsetY) }, targetScale: value(scale), poseCurve: Number(poseCurve.value), lengthCurve: Number(lengthCurve.value), blendCurve: Number(blendCurve.value) } });
      }));

    const tolerance = number(.1, 0, 20, .01);
    const optimizeCard = card(t('Keyframe reduction'), hint(t('Remove redundant linear keys within the allowed error.')), row(t('Error tolerance'), tolerance),
      button(t('Reduce current animation'), () => {
        const animation = app.currentAnimation();
        if (!animation) throw new Error(t('Select an animation in the timeline.'));
        return adapter.reduceAnimationCurves(doc, { animation, tolerance: value(tolerance) });
      }));
    const cards = { bind: bindingCard, deform: deformCard, path: pathCard, spring: springCard, optimize: optimizeCard };
    if (toolbox) {
      content.append(h('div', { class: 'cta-grid' }, Object.values(cards)));
    } else {
      const panel = cards[tool];
      const primary = panel.querySelector('.ui-btn-primary');
      dialog.setFooter([uiButton(t('Close'), { onclick: dialog.close }), primary]);
      content.append(panel.querySelector('.ui-section-body'));
    }

  }

  function drawReference() {
    const spacing = number(18, 8, 30); const duration = number(2, .1, 20, .1);
    const motion = select(['idle', 'walk', 'run', 'jump', 'wave', 'raise'].map((m) => [m, m]), 'walk');
    const toggles = { useFFD: t('Breathing lattice'), useMorph: 'Smile / Blink', useViseme: t('Viseme'), useAngle: t('Head angle'), useSpriteAngle: t('Sprite angle table'), useSpring: t('Spring inertia'), useIK: t('Hand IK') };
    const inputs = Object.fromEntries(Object.entries(toggles).map(([k]) => [k, h('input', { type: 'checkbox' })]));
    const create = actionButton(t('Create reference character'), async () => {
      try {
        const reference = createReferenceRig({ spacing: value(spacing) });
        const canvas = document.createElement('canvas'); canvas.width = reference.width; canvas.height = reference.height;
        const texture = referenceTexture(reference);
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(texture.data), texture.width, texture.height), 0, 0);
        const previous = app.doc;
        const workspace = app.workspace;
        await app.newDocument(workspace);
        if (app.doc === previous) return;
        app.images.insert(reference.imageName, canvas);
        reference.doc.workspace = workspace;
        app.loadDocument(reference.doc, null);
        app.saved = new (reference.doc.constructor)().toSnapshot();
        report(t('Reference character created. Choose a motion to bake.'));
      } catch (error) { report(error.message, true); }
    });
    const bake = button(t('Bake reference motion'), () => {
      if (!app.doc.extra.cta?.reference) throw new Error(t('Create a reference character first.'));
      return bakeReferenceMotion(app.doc, { name: `CTA ${motion.value}`, duration: value(duration), fps: 30, motion: motion.value,
        ...Object.fromEntries(Object.entries(inputs).map(([k, input]) => [k, input.checked])),
        ffdAmp: .8, ffdRate: 2.2, smile: .65, blink: .35, viseme: 'Ah', headTurn: 30, parallax: .7, springK: 14, springC: 5,
        targetL: { x: 300, y: 320 }, targetR: { x: 560, y: 320 } });
    });
    content.append(h('div', { class: 'cta-grid' },
      card(t('Reference rig'), hint(t('Create a textured, weighted mesh in a new character project.')), row(t('Mesh spacing'), spacing), create),
      card(t('Reference motion'), hint(t('Choose a motion and the effects to bake onto the reference rig.')), row(t('Motion'), motion), row(t('Duration (seconds)'), duration),
        h('div', { class: 'cta-ref-options' }, Object.entries(toggles).map(([key, label]) => row(label, inputs[key]))), bake)));
  }
}
