// SPDX-License-Identifier: MIT OR Apache-2.0
import { h } from '../../editor/widgets.js';
import { bakeFacialProfile, bakeViewProfile, loadProfile, saveProfile } from './profiles.js';
import { addLayerMask } from './rigby-adapter.js';
import { applyLayerCalibration, bakeViewTransition, createLayerPatch } from './calibration-tools.js';

const label = (name, field) => h('label', {}, h('span', {}, name), field);
const select = (entries) => h('select', {}, entries.map(([value, name]) => h('option', { value }, name)));
const editor = (name, data) => h('textarea', { rows: 6, spellcheck: false, 'aria-label': name }, JSON.stringify(data, null, 2));
const write = (input, data) => { input.value = JSON.stringify(data, null, 2); };
const read = (input) => {
  try { return JSON.parse(input.value); }
  catch { throw new Error(`${input.getAttribute('aria-label')}不是有效的 JSON。`); }
};
const card = (title, ...children) => h('section', { class: 'cta-card' }, h('h3', {}, title), children);

export function drawCalibrationWorkspace({ app, content, report, mutate, runtime }) {
  const doc = app.doc, slots = doc.slots.map(slot => [slot.name, slot.name]);
  const profileName = h('input', { type: 'text', value: '角色标定', maxLength: 120 });
  const settings = editor('角色配置 JSON', { version: 1, level: 26, views: {}, bones: {}, morphs: {} });
  const saved = select([['', '选择项目中的配置']]);
  function refresh() {
    const names = Object.keys(doc.extra.cta?.profiles ?? {});
    saved.replaceChildren(h('option', { value: '' }, '选择项目中的配置'), ...names.map(name => h('option', { value: name }, name)));
    if (names.includes(profileName.value.trim())) saved.value = profileName.value.trim();
  }
  function check() { if (doc !== app.doc) throw new Error('角色已切换，请重新打开标定。'); }
  const action = (caption, callback) => h('button', { onclick: () => {
    try { check(); callback(); } catch (error) { report(error.message, true); }
  } }, caption);
  const apply = (caption, callback) => action(caption, () => mutate(callback));
  const edit = (callback) => {
    // Temporary edits become project data only through the validated save action.
    const proposed = read(settings);
    if (!proposed || Array.isArray(proposed) || typeof proposed !== 'object') throw new Error('角色配置必须是 JSON 对象。');
    callback(proposed);
    write(settings, proposed);
  };
  const load = action('载入配置', () => {
    write(settings, loadProfile(doc, saved.value)); profileName.value = saved.value;
    report(`已载入 ${saved.value}。`);
  });
  const save = action('保存角色配置', () => {
    const profile = read(settings);
    const result = mutate(() => saveProfile(doc, profileName.value.trim(), profile));
    if (result) refresh();
  });
  refresh();

  const level = select([['26', '26 视角'], ['10', '10 视角'], ['6', '6 视角']]);
  const angle = select([]), viewSlot = select(slots), viewAttachment = select([]);
  function refreshAngles() {
    const index = [26, 10, 6].indexOf(Number(level.value));
    angle.replaceChildren(...runtime.multiangle.classes[index].map(view => h('option', { value: view.name }, view.name)));
  }
  function refreshAttachments() {
    const slot = doc.slotIndex(viewSlot.value);
    const names = new Set(slot === null ? [] : [...doc.skinAttachments(slot, doc.skin), ...doc.slots[slot].attachments].map(asset => asset.name));
    viewAttachment.replaceChildren(h('option', { value: 'hide' }, '隐藏图层'), ...Array.from(names, name => h('option', { value: `asset:${name}` }, name)));
  }
  level.onchange = refreshAngles; viewSlot.onchange = refreshAttachments;
  refreshAngles(); refreshAttachments();
  const viewFrames = editor('视角关键帧 JSON', [{ time: 0, yaw: 0, pitch: 0 }, { time: 1, yaw: 45, pitch: 0 }]);
  const addView = action('添加视角映射', () => edit(data => {
    if (!viewSlot.value || !angle.value) throw new Error('请选择视角与目标图层。');
    if (data.level !== Number(level.value) && Object.keys(data.views ?? {}).length) throw new Error('配置已有其他级别的视角映射，请先清空 views。');
    data.level = Number(level.value);
    data.views ??= {};
    const mapping = { ...(data.views[angle.value] ?? {}), [viewSlot.value]: viewAttachment.value === 'hide' ? null : viewAttachment.value.slice(6) };
    data.views[angle.value] = mapping;
  }));

  const faceChannel = select(Array.from({ length: 12 }, (_, i) => { const name = `bone_${String(i + 1).padStart(2, '0')}`; return [name, name]; }));
  const faceBone = select(doc.bones.map(bone => [bone.name, bone.name]));
  const degrees = h('input', { type: 'number', value: 20, step: .1 });
  const faceFrames = editor('面部关键帧 JSON', [{ time: 0, x: 0, y: 0 }, { time: .5, x: 1, y: 0 }, { time: 1, x: 0, y: 0 }]);
  const addFace = action('添加面部骨骼映射', () => edit(data => {
    if (!faceBone.value || !Number.isFinite(degrees.valueAsNumber)) throw new Error('请选择骨骼并填写有限旋转值。');
    data.bones = { ...data.bones, [faceChannel.value]: { bone: faceBone.value, rotate: degrees.valueAsNumber } };
  }));

  const transition = editor('跨视角 FFD JSON', { slot: slots[0]?.[0] ?? '', attachment: doc.slots[0]?.attachment ?? '',
    from: { angle: 'C0', points: [] }, to: { angle: 'C45', points: [] },
    lattice: { cols: 1, rows: 1, box: { x0: -50, y0: 0, x1: 50, y1: 100 } }, frames: 5, fps: 30, startTime: 0 });
  const useCurrent = h('input', { type: 'checkbox' });
  const layers = editor('图层规则 JSON', { parts: {}, angles: {}, frames: [{ time: 0, yaw: 0, pitch: 0 }, { time: 1, yaw: 30, pitch: 0 }] });
  const layerSlot = select(slots);
  const layerPart = select(Object.values(runtime.skin.SPRITE_ANGLE_TABLE).map(part => [part.name, part.name]));
  const addLayer = action('添加部位映射', () => {
    if (!layerSlot.value || !layerPart.value) throw new Error('请选择图层和标准部位。');
    const data = read(layers);
    data.parts = { ...data.parts, [layerSlot.value]: layerPart.value };
    write(layers, data);
  });
  const patch = editor('补片资源 JSON', { pair: runtime.layerorder.partPairs[0], attachments: {} });
  const maskSlot = select(slots), maskEnd = select([['', '到最后一个图层'], ...slots]);
  const mask = editor('遮罩顶点 JSON', [[-20, 0], [20, 0], [20, 40], [-20, 40]]);
  const maskName = h('input', { type: 'text', value: 'CTA mask', maxLength: 120 });

  content.append(h('div', { class: 'cta-grid' },
    card('项目角色配置', label('配置名称', profileName), label('已保存配置', saved), load,
      h('p', {}, '可用下方工具添加映射。网格 Morph 的逐顶点位移可直接填入 morphs。'), settings, save),
    card('视角与附件', label('视角级别', level), label('视角', angle), label('图层', viewSlot), label('附件', viewAttachment), addView,
      h('p', {}, '按秒填写 yaw / pitch。每个经过的视角需要配置附件。'), viewFrames,
      apply('烘焙视角附件', () => bakeViewProfile(doc, { profile: read(settings), frames: read(viewFrames) }))),
    card('面部通道', label('通道', faceChannel), label('目标骨骼', faceBone), label('通道满值旋转（度）', degrees), addFace,
      h('p', {}, '按秒填写 x / y，范围 −1 到 1。也可在配置中填写位移、缩放与 Morph。'), faceFrames,
      action('烘焙面部动作', () => {
        const result = mutate(() => bakeFacialProfile(doc, { profile: read(settings), frames: read(faceFrames) }));
        if (result?.report.unmapped.length) report(`已生成 ${result.animation.name}。未映射通道：${result.report.unmapped.join('、')}。`);
      })),
    card('跨视角 FFD', h('p', {}, '为同一目标网格提供两个视角的对应晶格位移，按行排列各控制点的 x / y。'), transition,
      label('写入当前视角动画', useCurrent),
      apply('烘焙跨视角 FFD', () => {
        const data = read(transition);
        if (useCurrent.checked) {
          const animation = app.currentAnimation();
          if (animation?.extra.cta?.type !== 'view-profile') throw new Error('请先选中已烘焙的视角动画。');
          const slot = doc.slotIndex(data.slot), attachment = doc.attachment(slot, data.attachment, doc.skin);
          const source = attachment && doc.meshSource(slot, attachment);
          if (animation.deform.some(track => track.slot === slot && track.attachment === source?.name)) throw new Error('当前动画已有该网格的变形，请使用新动画或先移除旧轨道。');
          data.animation = animation;
        }
        return bakeViewTransition(doc, runtime, data);
      })),
    card('图层顺序与补片', label('图层', layerSlot), label('标准部位', layerPart), addLayer, layers,
      apply('应用静止层序', () => applyLayerCalibration(doc, runtime, read(layers), false)),
      apply('烘焙图层顺序', () => applyLayerCalibration(doc, runtime, read(layers), true)),
      h('p', {}, '按部位对的规则选择补片来源。attachments 填写图层名与预先绘制的补片附件名。'), patch,
      apply('创建原生补片', () => createLayerPatch(doc, runtime, read(layers), read(patch)))),
    card('多边形遮罩', label('遮罩图层', maskSlot), label('结束图层', maskEnd), label('遮罩名称', maskName),
      h('p', {}, '在专用图层填写多边形的世界坐标，遮罩覆盖它之后的图层。'), mask,
      apply('创建原生遮罩', () => addLayerMask(doc, { slot: maskSlot.value, end: maskEnd.value || null, name: maskName.value, vertices: read(mask) })))));
}
