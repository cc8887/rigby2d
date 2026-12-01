// SPDX-License-Identifier: MIT OR Apache-2.0
import { row as label, card, actionButton } from './workspace-ui.js';
import { t } from '../../editor/i18n.js';
import { h } from '../../editor/widgets.js';
import { VISEMES } from '../../core/lipsync.js';
import { bakeFacialProfile, loadProfile, saveProfile } from './profiles.js';
import { animateView } from './operations.js';
import { addLayerMask } from './rigby-adapter.js';
import { applyLayerCalibration, bakeViewTransition, createLayerPatch } from './calibration-tools.js';

const select = (entries) => h('select', {}, entries.map(([value, name]) => h('option', { value }, name)));
const editor = (name, data) => h('textarea', { rows: 6, spellcheck: false, 'aria-label': name }, JSON.stringify(data, null, 2));
const write = (input, data) => { input.value = JSON.stringify(data, null, 2); };
const read = (input) => {
  try { return JSON.parse(input.value); }
  catch { throw new Error(t('{field} must contain valid JSON.', { field: input.getAttribute('aria-label') })); }
};

export function drawCalibrationWorkspace({ app, content, report, mutate, runtime, tool, selection }) {
  const doc = app.doc, slots = doc.slots.map(slot => [slot.name, slot.name]);
  const profileName = h('input', { type: 'text', value: t('Character profile'), maxLength: 120 });
  const settings = editor(t('Character profile JSON'), { version: 1, level: 26, views: {}, bones: {}, morphs: {} });
  const saved = select([['', t('Choose a saved profile')]]);
  function refresh() {
    const names = Object.keys(doc.extra.cta?.profiles ?? {});
    saved.replaceChildren(h('option', { value: '' }, t('Choose a saved profile')), ...names.map(name => h('option', { value: name }, name)));
    if (names.includes(profileName.value.trim())) saved.value = profileName.value.trim();
  }
  function check() { if (doc !== app.doc) throw new Error(t('The character changed. Open calibration again.')); }
  const action = (caption, callback) => actionButton(caption, () => {
    try { check(); callback(); } catch (error) { report(error.message, true); }
  });
  const apply = (caption, callback) => action(caption, () => mutate(callback));
  const edit = (callback) => {
    // Temporary edits become project data only through the validated save action.
    const proposed = read(settings);
    if (!proposed || Array.isArray(proposed) || typeof proposed !== 'object') throw new Error(t('The profile must be a JSON object.'));
    callback(proposed);
    write(settings, proposed);
    report(t('Mapping updated. Save the profile to keep it.'));
  };
  const load = action(t('Load profile'), () => {
    write(settings, loadProfile(doc, saved.value)); profileName.value = saved.value;
    report(t('Loaded {name}.', { name: saved.value }));
  });
  const save = action(t('Save profile'), () => {
    const profile = read(settings);
    const result = mutate(() => saveProfile(doc, profileName.value.trim(), profile));
    if (result) refresh();
  });
  refresh();

  const level = select([['26', t('26 views')], ['10', t('10 views')], ['6', t('6 views')]]);
  const angle = select([]), viewSlot = select(slots), viewAttachment = select([]);
  function refreshAngles() {
    const index = [26, 10, 6].indexOf(Number(level.value));
    angle.replaceChildren(...runtime.multiangle.classes[index].map(view => h('option', { value: view.name }, view.name)));
  }
  function refreshAttachments() {
    const slot = doc.slotIndex(viewSlot.value);
    const names = new Set(slot === null ? [] : [...doc.skinAttachments(slot, doc.skin), ...doc.slots[slot].attachments].map(asset => asset.name));
    viewAttachment.replaceChildren(h('option', { value: 'hide' }, t('Hide slot')), ...Array.from(names, name => h('option', { value: `asset:${name}` }, name)));
  }
  level.onchange = refreshAngles; viewSlot.onchange = refreshAttachments;
  if (selection.slot !== undefined) viewSlot.value = doc.slots[selection.slot].name;
  refreshAngles(); refreshAttachments();
  const viewFrames = editor(t('View keyframes JSON'), [{ time: 0, yaw: 0, pitch: 0 }, { time: 1, yaw: 45, pitch: 0 }]);
  const numeric = (value = 0, min, max) => h('input', { type: 'number', value, min, max, step: 'any' });
  function keyFields(frames, axes) {
    const time = numeric(0, 0);
    const controls = axes.map(([key, caption, min, max]) => ({ key, caption, input: numeric(0, min, max) }));
    return [
      label(t('Time (seconds)'), time), ...controls.map(({ caption, input }) => label(caption, input)),
      action(t('Set keyframe'), () => {
        if (![time, ...controls.map(c => c.input)].every(input => input.checkValidity() && Number.isFinite(input.valueAsNumber)))
          throw new Error(t('Enter a number within the allowed range.'));
        const keys = read(frames);
        const frame = { ...keys.find(k => k.time === time.valueAsNumber), time: time.valueAsNumber };
        for (const { key, input } of controls) frame[key] = input.valueAsNumber;
        write(frames, [...keys.filter(k => k.time !== frame.time), frame].sort((a, b) => a.time - b.time));
        report(t('Keyframe set at {time} s.', { time: frame.time }));
      }),
    ];
  }
  const addView = action(t('Add view mapping'), () => edit(data => {
    if (!viewSlot.value || !angle.value) throw new Error(t('Select a view and a slot.'));
    if (data.level !== Number(level.value) && Object.keys(data.views ?? {}).length) throw new Error(t('Clear existing views before changing the view count.'));
    data.level = Number(level.value);
    data.views ??= {};
    const mapping = { ...(data.views[angle.value] ?? {}), [viewSlot.value]: viewAttachment.value === 'hide' ? null : viewAttachment.value.slice(6) };
    data.views[angle.value] = mapping;
  }));

  const faceChannel = select(Array.from({ length: 12 }, (_, i) => { const name = `bone_${String(i + 1).padStart(2, '0')}`; return [name, name]; }));
  const faceBone = select(doc.bones.map(bone => [bone.name, bone.name]));
  if (selection.bone !== undefined) faceBone.value = doc.bones[selection.bone].name;
  const degrees = h('input', { type: 'number', value: 20, step: .1 });
  const faceFrames = editor(t('Face keyframes JSON'), [{ time: 0, x: 0, y: 0 }, { time: .5, x: 1, y: 0 }, { time: 1, x: 0, y: 0 }]);
  const addFace = action(t('Map facial bone'), () => edit(data => {
    if (!faceBone.value || !Number.isFinite(degrees.valueAsNumber)) throw new Error(t('Select a bone and enter a finite rotation.'));
    data.bones = { ...data.bones, [faceChannel.value]: { bone: faceBone.value, rotate: degrees.valueAsNumber } };
  }));

  const mouthShape = select(VISEMES.map(name => [name, name]));
  const strength = h('input', { type: 'number', value: 100, min: -100, max: 100 });
  const controlName = h('input', { type: 'text', maxLength: 120 });
  const mapChannel = (group, key) => edit(data => {
    const channel = faceChannel.value;
    if (!data.bones?.[channel]) throw new Error(t('Map the facial bone first.'));
    const amount = strength.valueAsNumber;
    if (!key || !strength.checkValidity() || !Number.isFinite(amount)) throw new Error(t('Enter a name and a valid strength.'));
    data[group] ??= {};
    const entry = { ...(Object.hasOwn(data[group], key) ? data[group][key] : {}), [channel]: amount };
    Object.defineProperty(data[group], key, { value: entry, writable: true, enumerable: true, configurable: true });
  });
  const transition = editor(t('View transition JSON'), { slot: slots[0]?.[0] ?? '', attachment: doc.slots[0]?.attachment ?? '',
    from: { angle: 'C0', points: [] }, to: { angle: 'C45', points: [] },
    lattice: { cols: 1, rows: 1, box: { x0: -50, y0: 0, x1: 50, y1: 100 } }, frames: 5, fps: 30, startTime: 0 });
  const combineTransition = h('input', { type: 'checkbox' });
  const useCurrent = h('input', { type: 'checkbox' });
  const layers = editor(t('Layer rules JSON'), { parts: {}, angles: {}, frames: [{ time: 0, yaw: 0, pitch: 0 }, { time: 1, yaw: 30, pitch: 0 }] });
  const layerSlot = select(slots);
  const layerPart = select(Object.values(runtime.skin.SPRITE_ANGLE_TABLE).map(part => [part.name, part.name]));
  const addLayer = action(t('Map body part'), () => {
    if (!layerSlot.value || !layerPart.value) throw new Error(t('Choose a slot and a body part.'));
    const data = read(layers);
    data.parts = { ...data.parts, [layerSlot.value]: layerPart.value };
    write(layers, data);
    report(t('Mapped {slot} to {part}.', { slot: layerSlot.value, part: layerPart.value }));
  });
  const patch = editor(t('Patch assets JSON'), { pair: runtime.layerorder.partPairs[0], attachments: {} });
  const partNames = new Map(Object.values(runtime.skin.SPRITE_ANGLE_TABLE).map(part => [String(runtime.layerorder.partId(part.name)), part.name]));
  const pair = select(runtime.layerorder.partPairs.map(id => [id, id.split('_').map(part => partNames.get(part) ?? part).join(' / ')]));
  const patchSlot = select(slots), patchAsset = select([]);
  function refreshPatch() {
    const index = doc.slotIndex(patchSlot.value);
    const assets = index === null ? [] : [...doc.slots[index].attachments, ...doc.skinAttachments(index, doc.skin)];
    const names = new Set(assets.map(a => a.name).filter(name => ['mesh', 'region'].includes(doc.attachment(index, name, doc.skin)?.type)));
    patchAsset.replaceChildren(...Array.from(names, name => h('option', { value: name }, name)));
  }
  if (selection.slot !== undefined) patchSlot.value = doc.slots[selection.slot].name;
  patchSlot.onchange = refreshPatch;
  refreshPatch();
  const mapPatch = action(t('Map patch artwork'), () => {
    if (!patchAsset.value) throw new Error(t('Select patch artwork first.'));
    const data = read(patch);
    write(patch, { ...data, pair: pair.value, attachments: { ...data.attachments, [patchSlot.value]: patchAsset.value } });
    report(t('Mapped {slot} to {part}.', { slot: patchSlot.value, part: patchAsset.value }));
  });
  const maskSlot = select(slots), maskEnd = select([['', t('Through last slot')], ...slots]);
  const mask = editor(t('Mask vertices JSON'), [[-20, 0], [20, 0], [20, 40], [-20, 40]]);
  if (selection.slot !== undefined) layerSlot.value = maskSlot.value = doc.slots[selection.slot].name;
  const maskName = h('input', { type: 'text', value: 'CTA mask', maxLength: 120 });

  const profileCards = [
    card(t('Saved character profile'), label(t('Profile name'), profileName), label(t('Saved profiles'), saved), load,
      h('p', {}, t('Map controls below or edit per-vertex offsets in morphs.')), settings, save),
    card(t('Views and attachments'), label(t('View count'), level), label(t('View direction'), angle), label(t('Slot'), viewSlot), label(t('Attachment'), viewAttachment), addView,
      h('p', {}, t('Map each view in the sequence to an attachment.')),
      keyFields(viewFrames, [['yaw', t('Yaw (degrees)'), -180, 180], ['pitch', t('Pitch (degrees)'), -90, 90]]), viewFrames, label(t('Include mesh transition'), combineTransition),
      apply(t('Bake view changes'), () => animateView(doc, { profile: read(settings), frames: read(viewFrames),
        transition: combineTransition.checked ? read(transition) : undefined }))),
    card(t('Facial channels'), label(t('Channel'), faceChannel), label(t('Target bone'), faceBone), label(t('Rotation at full strength (degrees)'), degrees), addFace,
      keyFields(faceFrames, [['x', 'X', -1, 1], ['y', 'Y', -1, 1]]), faceFrames,
      action(t('Bake face motion'), () => {
        const result = mutate(() => bakeFacialProfile(doc, { profile: read(settings), frames: read(faceFrames) }));
        if (result?.report.unmapped.length) report(t('Created {name}. Unmapped channels: {channels}.', { name: result.animation.name, channels: result.report.unmapped.join(', ') }));
      })),
    card(t('Lip-sync mapping'), label(t('Viseme'), mouthShape), label(t('Channel strength (%)'), strength),
      action(t('Map mouth shape'), () => mapChannel('visemes', mouthShape.value)),
      label(t('Face control'), controlName), action(t('Map loudness control'), () => mapChannel('controls', controlName.value.trim()))),
    card(t('Mesh transition'), h('p', {}, t('Enter matching control points for both views of the same mesh.')), transition,
      label(t('Use current view animation'), useCurrent),
      apply(t('Bake mesh transition'), () => {
        const data = read(transition);
        if (useCurrent.checked) {
          const animation = app.currentAnimation();
          if (animation?.extra.cta?.type !== 'view-profile') throw new Error(t('Select a baked view animation first.'));
          const slot = doc.slotIndex(data.slot), attachment = doc.attachment(slot, data.attachment, doc.skin);
          const source = attachment && doc.meshSource(slot, attachment);
          if (animation.deform.some(track => track.slot === slot && track.attachment === source?.name)) throw new Error(t('This mesh has a deform track. Choose a new animation.'));
          data.animation = animation;
        }
        return bakeViewTransition(doc, runtime, data);
      })),
  ];
  const layerCards = [
    card(t('Layer order and patches'), label(t('Slot'), layerSlot), label(t('Body part'), layerPart), addLayer, layers,
      apply(t('Apply setup order'), () => applyLayerCalibration(doc, runtime, read(layers), false)),
      apply(t('Bake layer order'), () => applyLayerCalibration(doc, runtime, read(layers), true)),
      label(t('Body part pair'), pair), label(t('Artwork slot'), patchSlot), label(t('Patch artwork'), patchAsset), mapPatch, patch,
      apply(t('Create patch'), () => createLayerPatch(doc, runtime, read(layers), read(patch)))),
    card(t('Polygon mask'), label(t('Mask slot'), maskSlot), label(t('End slot'), maskEnd), label(t('Mask name'), maskName),
      h('p', {}, t('Enter the polygon vertices in world coordinates.')), mask,
      apply(t('Create mask'), () => addLayerMask(doc, { slot: maskSlot.value, end: maskEnd.value || null, name: maskName.value, vertices: read(mask) }))),
  ];
  if (tool !== 'toolbox') {
    for (const panel of [...profileCards, ...layerCards]) {
      for (const input of panel.querySelectorAll('textarea')) {
        const details = h('details', {}, h('summary', {}, input.getAttribute('aria-label')));
        input.replaceWith(details);
        details.append(input);
      }
    }
  }
  const visible = tool === 'layers' ? layerCards : tool === 'calibration' ? profileCards : [...profileCards, ...layerCards];
  content.append(h('div', { class: 'cta-grid' }, visible));
}
