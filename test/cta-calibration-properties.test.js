// SPDX-License-Identifier: MIT OR Apache-2.0
// Regression oracles use the literal evidence, independent polynomial/vector
// calculations and graph constraints. These validate the documented demo policy,
// not equivalence to the proprietary CTA implementation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime } from '../src/extensions/cta/runtime.js';

const CTA = createRuntime();
const MULTI = CTA.evidence.multiangle.files;
const REPLACE = MULTI['MultiAngle/ReplaceMap.ini'];
const FACIAL = CTA.evidence.facial.files;
const DEFORMS = FACIAL['FacialDeform.ini'];
const LAYERS = CTA.evidence.layers.files;
const PRESET = LAYERS['SmoothAngle/FacialSmoothAngleDataPreset.ini'];
const DIRECTIONS = ['X+', 'X-', 'Y+', 'Y-'];
const CHANNELS = [36, 12].flatMap((count, kind) => Array.from({ length: count }, (_, i) => `${kind ? 'bone' : 'morph'}_${String(i + 1).padStart(2, '0')}`));
const ANGLES = ['C0', 'C45', 'C90', 'C135', 'C180', 'C225', 'C270', 'C315', 'Bottom', 'Top'];
const TABLE_FILES = { base: 'OptimizeLayer.ini', front: 'OptimizeLayerFront.ini', back: 'OptimizeLayerBack.ini', patch: 'OptimizePatch.ini' };
const PARTS = Object.keys(REPLACE).filter((key) => /^\d+$/.test(key));
const PAIRS = Object.keys(LAYERS[TABLE_FILES.base]);
const wrap = (angle) => ((angle % 360) + 360) % 360;
const clamp = (n, lower, upper) => Math.min(upper, Math.max(lower, n));
const numbers = (text) => text.split(',').map(Number);
const close = (actual, expected, epsilon = 1e-11, message = '') => assert.ok(Math.abs(actual - expected) <= epsilon, `${message}: ${actual} != ${expected}`);
const vectorClose = (actual, expected, message = '') => {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((value, i) => close(value, expected[i], 1e-11, `${message}[${i}]`));
};

// Local deterministic PRNG: tests never depend on Math.random or the runtime RNG.
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
}

const RAW_CLASSES = [0, 1, 2].map((level) => {
  const table = REPLACE[`Class${level}`];
  return Array.from({ length: Number(table.UnitCount) }, (_, i) => ({
    id: Number(table[`UnitID${i}`]), name: table[`UnitImage${i}`].replace(/\.png$/i, ''),
    cells: table[`UnitChildID${i}`].split(';').map(numbers),
  }));
});
const CELL_MAPS = RAW_CLASSES.map((units) => {
  const map = new Map();
  for (const unit of units) for (const cell of unit.cells) {
    const key = cell.join('/');
    assert.ok(!map.has(key), `literal classification overlap at ${key}`);
    map.set(key, unit);
  }
  return map;
});

function gridCell(part, x, y) {
  const table = REPLACE[part];
  const locate = (axis, value) => {
    const coordinate = wrap(-value);
    const intervals = Array.from({ length: 16 }, (_, i) => numbers(table[`${axis}${i}`]));
    const index = intervals.findIndex(([lower, upper]) => lower <= coordinate && coordinate < upper);
    assert.ok(index >= 0, 'literal intervals cover the whole circle');
    return index;
  };
  return [locate('Vert', y), locate('Hori', x)];
}

function expectedClassification(part, x, y) {
  const cell = gridCell(part, x, y);
  return { cell, levels: CELL_MAPS.map((table) => table.get(cell.join('/'))) };
}

function assertClassification(actual, expected) {
  assert.deepEqual(actual.cell, expected.cell);
  for (const [i, key] of ['level26', 'level10', 'level6'].entries()) {
    assert.equal(actual[key].id, expected.levels[i].id);
    assert.equal(actual[key].name, expected.levels[i].name);
    assert.ok(expected.levels[i].cells.some(([v, h]) => v === actual.cell[0] && h === actual.cell[1]));
  }
  assert.equal(actual.id, expected.levels[0].id);
  assert.equal(actual.name, expected.levels[0].name);
}

test('multiangle: all 17 replacement grids × 256 cells match all three literal partitions', () => {
  assert.deepEqual(RAW_CLASSES.map((units) => units.length), [26, 10, 6]);
  assert.equal(PARTS.length, 17);
  for (const cells of CELL_MAPS) assert.equal(cells.size, 256);
  for (const unit of RAW_CLASSES[0]) {
    for (const level of [1, 2]) {
      const parent = CELL_MAPS[level].get(unit.cells[0].join('/'));
      for (const cell of unit.cells) assert.equal(CELL_MAPS[level].get(cell.join('/')).id, parent.id, `${unit.name} is contained in one level ${level} unit`);
    }
  }
  for (const part of PARTS) for (let v = 0; v < 16; v++) for (let h = 0; h < 16; h++) {
    const vertical = numbers(REPLACE[part][`Vert${v}`]);
    const horizontal = numbers(REPLACE[part][`Hori${h}`]);
    const x = -(horizontal[0] + horizontal[1]) / 2;
    const y = -(vertical[0] + vertical[1]) / 2;
    assertClassification(CTA.multiangle.classify({ x, y, part }), { cell: [v, h], levels: CELL_MAPS.map((map) => map.get(`${v}/${h}`)) });
    // Every half-open cell starts at its literal lower boundary, including 0/360.
    assertClassification(CTA.multiangle.classify({ x: -horizontal[0], y: -vertical[0], part }), { cell: [v, h], levels: CELL_MAPS.map((map) => map.get(`${v}/${h}`)) });
  }
});

test('multiangle: fixed-seed classification is periodic by 360 degrees on either axis', () => {
  const rand = random(0x13002610);
  for (let i = 0; i < 600; i++) {
    const part = PARTS[i % PARTS.length];
    const x = (rand() - 0.5) * 1440, y = (rand() - 0.5) * 1440;
    const expected = expectedClassification(part, x, y);
    for (const [dx, dy] of [[0, 0], [360, 0], [-720, 0], [0, 1080], [720, -720]]) {
      assertClassification(CTA.multiangle.classify({ yaw: x + dx, pitch: y + dy, part }), expected);
    }
  }
});

function insideExpandedCell(part, unit, x, y) {
  const setup = REPLACE.Setup;
  const margin = clamp(Number(setup.SwitchHold_Angle), Number(setup.SwitchHold_Min_Angle), Number(setup.SwitchHold_Max_Angle));
  // Independent circular interval oracle, using each period's integer translations.
  const inside = (coordinate, text) => {
    const [lower, upper] = numbers(text);
    const a = wrap(-coordinate);
    const first = Math.ceil((lower - margin - a) / 360);
    const lastExclusive = (upper + margin - a) / 360;
    return first < lastExclusive;
  };
  return unit.cells.some(([v, h]) => inside(y, REPLACE[part][`Vert${v}`]) && inside(x, REPLACE[part][`Hori${h}`]));
}

test('multiangle: hold respects old-cell margins, half-open boundaries and wrapped targets', () => {
  const rand = random(0x15152226);
  for (let i = 0; i < 900; i++) {
    const part = PARTS[i % PARTS.length], current = RAW_CLASSES[0][i % 26];
    const x = (rand() - 0.5) * 2160, y = (rand() - 0.5) * 2160;
    const next = expectedClassification(part, x, y);
    const held = next.levels[0].id !== current.id && insideExpandedCell(part, current, x, y);
    const result = CTA.multiangle.hold(current.id, { x, y, part });
    assert.equal(result.held, held);
    if (held) assertClassification(result, { cell: current.cells[0], levels: CELL_MAPS.map((map) => map.get(current.cells[0].join('/'))) });
    else assertClassification(result, next);
  }
  // C45 occupies Hori13/14 near 292.5..337.5; its 15-degree extension is
  // [277.5,352.5), which must retain opposite inclusivity at its two ends.
  for (const [coordinate, held] of [[277.5 - 1e-7, false], [277.5, true], [277.5 + 1e-7, true],
    [352.5 - 1e-7, true], [352.5, false], [352.5 + 1e-7, false]]) {
    for (const turns of [-2, 0, 3]) {
      const result = CTA.multiangle.hold('C45', { x: -coordinate + turns * 360, y: -11.25 });
      assert.equal(result.held, held, `hold at raw horizontal ${coordinate}`);
      assert.equal(result.id === RAW_CLASSES[0].find((unit) => unit.name === 'C45').id, held);
    }
  }
  // The C0 unit straddles 0/360: [322.5,360) ∪ [0,37.5) after expansion.
  for (const [coordinate, held] of [[322.5 - 1e-7, false], [322.5, true], [322.5 + 1e-7, true],
    [37.5 - 1e-7, true], [37.5, false], [37.5 + 1e-7, false]]) {
    for (const turns of [-2, 0, 3]) {
      const result = CTA.multiangle.hold('C0', { x: -coordinate + turns * 360, y: -11.25 });
      assert.equal(result.held, held, `wrapped C0 hold at raw horizontal ${coordinate}`);
      assert.equal(result.id === 0, held);
    }
  }
  const noCurrent = CTA.multiangle.hold(null, { x: 71, y: 23 });
  assertClassification(noCurrent, expectedClassification('0', 71, 23));
});

const FROM_POINTS = [{ x: -3, y: 5 }, { x: 0, y: -11 }, { x: 13, y: 7 }];
const TO_POINTS = [{ x: 17, y: -9 }, { x: -8, y: 21 }, { x: 4, y: -6 }];

test('smoothFFD: all 96 directed entries preserve endpoints and match independent quadratic interiors', () => {
  for (const [file, part] of [['SmoothFFDMap.ini', 'body'], ['SmoothFFDFootMap.ini', 'foot']]) {
    const raw = MULTI[`MultiAngle/${file}`];
    assert.equal(Number(raw.Setup.UnitCount), 48);
    for (let i = 0; i < 48; i++) {
      const literal = raw[i];
      const from = { id: Number(literal.PreAngleID), points: FROM_POINTS };
      const to = { id: Number(literal.CurAngleID), points: TO_POINTS };
      for (const t of [0, 1]) {
        const result = CTA.multiangle.smoothFFD(from, to, t, part);
        assert.equal(result.supported, true);
        assert.deepEqual(result.points, t ? TO_POINTS : FROM_POINTS);
        for (const [key, value] of Object.entries(literal)) {
          const field = { PreAngleID: 'from', CurAngleID: 'to', SmoothDirection: 'smoothDirection', AdjustDirection: 'adjustDirection', SmoothStrength: 'smoothStrength', SquashStrength: 'squashStrength' }[key];
          assert.equal(result[field], Number(value), `${file} entry ${i} ${key}`);
        }
        assert.equal(result.keyProportion, Number(raw.Setup.KeyProportion));
      }
      const vertical = Number(literal.SmoothDirection) === 1;
      const sign = [2, 3].includes(Number(literal.AdjustDirection)) ? -1 : 1;
      const strength = Number(literal.SmoothStrength), squash = Number(literal.SquashStrength);
      for (const t of [0.125, 0.33, 0.5, 0.875]) {
        const result = CTA.multiangle.smoothFFD(from, to, t, part);
        for (let p = 0; p < FROM_POINTS.length; p++) for (const axis of ['x', 'y']) {
          const a = FROM_POINTS[p][axis], delta = TO_POINTS[p][axis] - a;
          // Expand the endpoint envelope into polynomial coefficients independently.
          const coefficient = (axis === 'y') === vertical ? strength : -squash * sign;
          const expected = a + delta * ((1 + 4 * coefficient) * t - 4 * coefficient * t * t);
          close(result.points[p][axis], expected, 1e-11, `${file} ${i} ${axis} at ${t}`);
        }
      }
    }
  }
});

test('smoothFFD: unlisted directed pairs explicitly fall back to linear geometry; frame bounds clamp', () => {
  let unsupported = 0;
  for (const [file, part] of [['SmoothFFDMap.ini', 'body'], ['SmoothFFDFootMap.ini', 'foot']]) {
    const raw = MULTI[`MultiAngle/${file}`];
    const listed = new Set(Array.from({ length: Number(raw.Setup.UnitCount) }, (_, i) => `${raw[i].PreAngleID}/${raw[i].CurAngleID}`));
    for (const from of RAW_CLASSES[0]) for (const to of RAW_CLASSES[0]) {
      if (listed.has(`${from.id}/${to.id}`)) continue;
      const result = CTA.multiangle.smoothFFD({ id: from.id, points: FROM_POINTS }, { id: to.id, points: TO_POINTS }, 0.375, part);
      assert.equal(result.supported, false);
      assert.equal(result.smoothStrength, 0);
      assert.equal(result.squashStrength, 0);
      assert.equal(result.smoothDirection, null);
      assert.equal(result.adjustDirection, null);
      result.points.forEach((point, i) => {
        close(point.x, FROM_POINTS[i].x * 0.625 + TO_POINTS[i].x * 0.375);
        close(point.y, FROM_POINTS[i].y * 0.625 + TO_POINTS[i].y * 0.375);
      });
      unsupported++;
    }
  }
  assert.equal(unsupported, 2 * (26 * 26 - 48));
  const setup = MULTI['MultiAngle/SmoothFFDMap.ini'].Setup;
  const min = Number(setup.MinSpaceFrame), max = Number(setup.MaxSpaceFrame);
  for (const frames of [-100, 0, min - 0.001, min, 7.25, max, max + 0.001, 1000]) {
    assert.equal(CTA.multiangle.transitionFrames(frames), clamp(frames, min, max));
  }
  assert.deepEqual(CTA.multiangle.smoothFFD({ id: 0, points: FROM_POINTS }, { id: 536870912, points: TO_POINTS }, -1).points, FROM_POINTS);
  assert.deepEqual(CTA.multiangle.smoothFFD({ id: 0, points: FROM_POINTS }, { id: 536870912, points: TO_POINTS }, 2).points, TO_POINTS);
});

const CALIBRATIONS = Object.entries(FACIAL).filter(([file]) => /^(FaceGroup|FaceProfile)\//.test(file)).map(([file, data]) => {
  const options = file.startsWith('FaceProfile/') ? { profile: file.slice('FaceProfile/'.length, -4) }
    : { mode: file.split('/')[1], group: file.split('/')[2].slice(0, -4) };
  const directions = Object.fromEntries(DIRECTIONS.map((dir) => [dir,
    Object.fromEntries(Object.entries(data[dir] ?? data[`${dir}_`]).map(([key, value]) => [key.toLowerCase(), Number(value)]))]));
  return { file, options, directions };
});

test('facial: all 42 groups and 84 profiles reproduce every literal directional endpoint', () => {
  assert.equal(CALIBRATIONS.filter((calibration) => calibration.file.startsWith('FaceGroup/')).length, 42);
  assert.equal(CALIBRATIONS.filter((calibration) => calibration.file.startsWith('FaceProfile/')).length, 84);
  for (const calibration of CALIBRATIONS) for (const direction of DIRECTIONS) {
    const inputs = Object.fromEntries(DIRECTIONS.map((dir) => [dir, Number(dir === direction)]));
    const result = CTA.facial.channelMix(inputs, calibration.options);
    assert.deepEqual(Object.keys(result.channels), CHANNELS);
    assert.equal(result.normalization, 1);
    assert.deepEqual(result.weights, inputs);
    for (const channel of CHANNELS) {
      const expected = calibration.directions[direction][channel] ?? 0;
      assert.equal(result.channels[channel], expected, `${calibration.file} ${direction} ${channel}`);
      assert.equal((channel.startsWith('morph') ? result.morph : result.bone)[channel], expected);
    }
    assert.equal(Object.keys(result.morph).length, 36);
    assert.equal(Object.keys(result.bone).length, 12);
  }
});

function weightsFor(inputs) {
  const x = inputs.x ?? 0, y = inputs.y ?? 0;
  const signed = { 'X+': Math.max(x, 0), 'X-': Math.max(-x, 0), 'Y+': Math.max(y, 0), 'Y-': Math.max(-y, 0) };
  const values = DIRECTIONS.map((dir) => clamp(inputs[dir] ?? signed[dir], 0, 1));
  const denominator = Math.max(1, values.reduce((sum, value) => sum + value, 0));
  return { values: values.map((value) => value / denominator), denominator };
}

test('facial: fixed-seed signed axes and explicit weights obey clamped L1 mixing and linearity below saturation', () => {
  const rand = random(0xfa140126);
  for (const calibration of CALIBRATIONS) {
    const cases = [{ x: -0.7, y: 0.6 }, { x: 0.2, y: -0.4 }, { 'X+': 2, 'X-': -1, 'Y+': 0.8, 'Y-': 0.9 },
      { x: 0.8, y: -0.6, 'X+': 0.1 }];
    for (let i = 0; i < 8; i++) cases.push({ x: 5 * rand() - 2.5, y: 5 * rand() - 2.5 });
    for (const inputs of cases) {
      const expected = weightsFor(inputs), result = CTA.facial.channelMix(inputs, calibration.options);
      close(result.normalization, expected.denominator);
      DIRECTIONS.forEach((direction, i) => close(result.weights[direction], expected.values[i]));
      for (const channel of CHANNELS) {
        const value = expected.values.reduce((sum, weight, i) => sum + weight * (calibration.directions[DIRECTIONS[i]][channel] ?? 0), 0);
        close(result.channels[channel], value, 1e-11, `${calibration.file} signed mixture ${channel}`);
      }
    }
    const a = { 'X+': 0.1, 'X-': 0.2, 'Y+': 0.05, 'Y-': 0.1 };
    const b = { 'X+': 0.2, 'X-': 0.03, 'Y+': 0.1, 'Y-': 0.05 };
    const factor = 0.375;
    const mixed = Object.fromEntries(DIRECTIONS.map((dir) => [dir, a[dir] * factor + b[dir] * (1 - factor)]));
    const ma = CTA.facial.channelMix(a, calibration.options), mb = CTA.facial.channelMix(b, calibration.options);
    const actual = CTA.facial.channelMix(mixed, calibration.options);
    for (const channel of CHANNELS) close(actual.channels[channel], factor * ma.channels[channel] + (1 - factor) * mb.channels[channel]);
  }
});

test('facial: all 198 node endpoints stay literal; signed interior transforms use unit shortest-hemisphere quaternions', () => {
  assert.equal(DEFORMS.blocks, 198);
  assert.equal(Object.keys(DEFORMS.controls).length, 28);
  let endpoints = 0, changingRotations = 0;
  for (const [id, nodes] of Object.entries(DEFORMS.controls)) {
    for (const [label, value] of [['Min', -100], ['Def', 0], ['Max', 100]]) {
      const result = CTA.facial.applyDeform(id, value);
      assert.deepEqual(Object.keys(result.nodes), Object.keys(nodes));
      for (const [node, literal] of Object.entries(nodes)) {
        assert.deepEqual(result.nodes[node], { position: literal[label].position, rotation: literal[label].rotation, scale: literal[label].scale });
        // Endpoints are preserved as recorded, whose quaternions have source rounding.
        close(Math.hypot(...result.nodes[node].rotation), 1, 1e-6);
        endpoints++;
      }
    }
    assert.deepEqual(CTA.facial.applyDeform(id, -200).nodes, CTA.facial.applyDeform(id, -100).nodes);
    assert.deepEqual(CTA.facial.applyDeform(id, 200).nodes, CTA.facial.applyDeform(id, 100).nodes);
    for (const value of [-91, -50, -0.01, 0.01, 33, 88]) {
      const actual = CTA.facial.applyDeform(id, value);
      for (const [node, literal] of Object.entries(nodes)) {
        const base = literal.Def, end = value < 0 ? literal.Min : literal.Max;
        const fraction = Math.abs(value / end.value);
        vectorClose(actual.nodes[node].position, base.position.map((a, i) => (1 - fraction) * a + fraction * end.position[i]), `${id}/${node} position`);
        vectorClose(actual.nodes[node].scale, base.scale.map((a, i) => (1 - fraction) * a + fraction * end.scale[i]), `${id}/${node} scale`);
        const sign = base.rotation.reduce((sum, component, i) => sum + component * end.rotation[i], 0) < 0 ? -1 : 1;
        const blended = base.rotation.map((component, i) => component * (1 - fraction) + sign * end.rotation[i] * fraction);
        const norm = Math.sqrt(blended.reduce((sum, component) => sum + component * component, 0));
        vectorClose(actual.nodes[node].rotation, blended.map((component) => component / norm), `${id}/${node} quaternion`);
        close(Math.hypot(...actual.nodes[node].rotation), 1, 1e-12);
        if (end.rotation.some((component, i) => component !== base.rotation[i])) changingRotations++;
      }
    }
  }
  assert.equal(endpoints, 198);
  assert.ok(changingRotations > 0, 'normalization assertions include actual rotating nodes');
});

test('layers: every cell in four independent 15 × 100 literal tables drives lookup and part selection', () => {
  assert.equal(PAIRS.length, 15);
  assert.deepEqual(CTA.layerorder.angleNames, ANGLES);
  let literalCells = 0;
  for (const pair of PAIRS) {
    for (const file of Object.values(TABLE_FILES)) assert.equal(Object.keys(LAYERS[file][pair]).length, 100);
    const [parentId, childId] = pair.split('_');
    for (let p = 0; p < 10; p++) for (let c = 0; c < 10; c++) {
      const key = `${ANGLES[p]}_${ANGLES[c]}`;
      const patch = LAYERS[TABLE_FILES.patch][pair][key];
      assert.ok(['P', 'C'].includes(patch));
      for (const view of ['base', 'front', 'back']) {
        const actual = CTA.layerorder.lookup(pair, [ANGLES[p], ANGLES[c]], view);
        const layer = LAYERS[TABLE_FILES[view]][pair][key];
        assert.ok(['F', 'B'].includes(layer));
        assert.equal(actual.key, key);
        assert.equal(actual.index, p * 10 + c);
        assert.equal(actual.layer, layer);
        for (const table of ['base', 'front', 'back', 'patch']) assert.equal(actual[table], LAYERS[TABLE_FILES[table]][pair][key]);
        assert.equal(actual.frontPart, layer === 'F' ? childId : parentId);
        assert.equal(actual.backPart, layer === 'F' ? parentId : childId);
        assert.equal(actual.patchPart, patch === 'P' ? parentId : childId);
      }
      literalCells += 4;
    }
  }
  assert.equal(literalCells, 6000);
  for (let angle = 0; angle < 360; angle += 45) assert.equal(CTA.layerorder.angleClass(angle), `C${angle}`);
  assert.equal(CTA.layerorder.angleClass({ pitch: 90 }), 'Bottom');
  assert.equal(CTA.layerorder.angleClass({ pitch: -90 }), 'Top');
});

function expectedHead(input) {
  const range = PRESET.HeadTurnAngleRange;
  const yaw = clamp(input.yaw ?? 0, Number(range.LeftMost), Number(range.RightMost));
  const pitch = clamp(input.pitch ?? 0, Number(range.BottomMost), Number(range.TopMost));
  const horizontal = Math.abs(yaw) >= Math.abs(pitch);
  const direction = horizontal ? (yaw < 0 ? '(-1,0)' : yaw > 0 ? '(1,0)' : null) : pitch > 0 ? '(0,1)' : '(0,-1)';
  return { yaw, pitch, roll: input.roll ?? 0, direction };
}

test('layers: fixed-seed painter order satisfies all literal pair and facial constraints', () => {
  const rand = random(0x17150064);
  const parts = Object.values(CTA.skin.SPRITE_ANGLE_TABLE);
  const ids = [...new Set(PAIRS.flatMap((pair) => pair.split('_')))];
  const faces = PRESET.Layer['(-1,0)'].split('>');
  for (let trial = 0; trial < 80; trial++) {
    const sprites = ids.map((id) => ({ id, name: parts.find((part) => String(part.id) === id).name,
      angles: ANGLES[Math.floor(rand() * 10)], view: ['base', 'front', 'back'][Math.floor(rand() * 3)] }));
    for (const name of faces) if (!sprites.some((sprite) => sprite.name === name)) sprites.push({ name, angles: ANGLES[Math.floor(rand() * 10)] });
    for (let i = sprites.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [sprites[i], sprites[j]] = [sprites[j], sprites[i]]; }
    const before = JSON.stringify(sprites);
    const headInput = { yaw: 180 * rand() - 90, pitch: 180 * rand() - 90 };
    const head = expectedHead(headInput);
    const result = CTA.layerorder.apply(headInput, sprites);
    assert.equal(JSON.stringify(sprites), before, 'sorting must not mutate input sprite data');
    assert.equal(result.conflicts.length, 0, 'the literal tree and facial constraints are satisfiable');
    assert.deepEqual([...result.order].sort(), sprites.map((sprite) => sprite.name).sort());
    const position = new Map(result.order.map((name, i) => [name, i]));
    for (const pair of PAIRS) {
      const [parentId, childId] = pair.split('_');
      const parent = sprites.find((sprite) => String(sprite.id) === parentId), child = sprites.find((sprite) => String(sprite.id) === childId);
      const layer = LAYERS[TABLE_FILES[parent.view ?? child.view ?? 'base']][pair][`${parent.angles}_${child.angles}`];
      const back = layer === 'F' ? parent : child, front = layer === 'F' ? child : parent;
      assert.ok(position.get(back.name) < position.get(front.name), `painter order violates ${pair}`);
    }
    const faceOrder = head.direction ? PRESET.Layer[head.direction].split('>') : [];
    for (let i = 1; i < faceOrder.length; i++) assert.ok(position.get(faceOrder[i]) < position.get(faceOrder[i - 1]), 'literal front-to-back list must reverse in painter order');
  }
  const unrelated = [{ name: 'unrelated-a' }, { name: 'unrelated-b' }, { name: 'unrelated-c' }];
  assert.deepEqual(CTA.layerorder.apply(0, unrelated).order, unrelated.map((sprite) => sprite.name));
});

test('layers: a deliberately cyclic extension reports conflicts instead of silently discarding rules', () => {
  const local = createRuntime().layerorder;
  const chest = '269090816', neck = '268632064', face = '268566528';
  const closingPair = `${face}_${chest}`;
  // The literal pair graph is a tree. Add one fixture-only edge to close a known
  // three-node cycle, exercising the conflict path for future table extensions.
  local.partPairs.push(closingPair);
  for (const view of ['base', 'front', 'back']) {
    local.tables[view][`${chest}_${neck}`].C0_C0 = 'F';
    local.tables[view][`${neck}_${face}`].C0_C0 = 'F';
    local.tables[view][closingPair] = { C0_C0: 'F' };
  }
  local.tables.patch[closingPair] = { C0_C0: 'P' };
  const sprites = [{ id: chest }, { id: neck }, { id: face }, { name: 'unrelated' }];
  const result = local.apply(0, sprites);
  assert.deepEqual(new Set(result.conflicts), new Set(['Upper Torso', 'Neck', 'Face']));
  assert.equal(result.rules.length, 3, 'all cycle-causing rules remain visible');
  assert.equal(result.order.length, sprites.length);
  assert.equal(result.order[0], 'unrelated', 'satisfiable unrelated nodes still sort before the unresolved component');
  assert.equal(result.patches.length, 3);
});

test('layers: mask membership and replacement sources stay literal across head clamp and direction boundaries', () => {
  const masked = PRESET.Mask.MaskedSprites.split(',');
  const names = [...new Set([...Object.values(PRESET.Layer).flatMap((text) => text.split('>')), 'unrelated'])];
  const actorTransform = { rotate: [1, 2, 3], translate: [4, 5], scale: [6, 7], deform: [8, 9] };
  const contentTransform = { rotate: [-1, -2, -3], translate: [-4, -5], scale: [-6, -7], deform: [-8, -9] };
  const sprites = names.map((name) => ({ name, actorTransform, contentTransform }));
  const boundaries = [-46, -45, -44.999, -0.001, 0, 0.001, 44.999, 45, 46];
  for (const yaw of boundaries) for (const pitch of boundaries) {
    const expected = expectedHead({ yaw, pitch, roll: 17 });
    const result = CTA.layerorder.apply({ yaw, pitch, roll: 17 }, sprites);
    assert.deepEqual(result.headAngle, { yaw: expected.yaw, pitch: expected.pitch, roll: expected.roll });
    assert.equal(result.direction, expected.direction);
    assert.deepEqual(result.maskedSprites, masked);
    assert.equal(result.conflicts.length, 0);
    for (const sprite of result.sprites) {
      assert.equal(sprite.masked, masked.includes(sprite.name));
      assert.equal(sprite.mask, masked.includes(sprite.name) ? 'Face' : null);
      for (const [key, value] of Object.entries(PRESET.Replace)) {
        const field = key.toLowerCase(), content = value.toLowerCase() === 'true';
        assert.deepEqual(sprite.transform[field], (content ? contentTransform : actorTransform)[field]);
        assert.equal(result.replacementSource[field], content ? 'content' : 'actor');
      }
    }
  }
});

test('invalid calibration identifiers, mismatched geometry and non-finite facial/layer inputs fail explicitly', () => {
  assert.throws(() => CTA.multiangle.classify({ x: 0, part: 'missing' }), RangeError);
  assert.throws(() => CTA.multiangle.hold('missing', 0), RangeError);
  assert.throws(() => CTA.multiangle.smoothFFD('missing', 'C0', 0.5), RangeError);
  assert.throws(() => CTA.multiangle.smoothFFD({ id: 0, points: FROM_POINTS }, { id: 536870912, points: [] }, 0.5), RangeError);
  assert.throws(() => CTA.facial.channelMix({}, { group: 'missing' }), RangeError);
  assert.throws(() => CTA.facial.applyDeform('missing', 0), RangeError);
  assert.throws(() => CTA.layerorder.lookup('missing', ['C0', 'C0']), RangeError);
  assert.throws(() => CTA.layerorder.lookup(PAIRS[0], ['missing', 'C0']), RangeError);
  assert.throws(() => CTA.layerorder.lookup(PAIRS[0], ['C0', 'C0'], 'patch'), RangeError);
  for (const invalid of [NaN, Infinity, -Infinity]) {
    for (const axis of ['x', 'y', ...DIRECTIONS]) assert.throws(() => CTA.facial.channelMix({ [axis]: invalid }), TypeError);
    assert.throws(() => CTA.facial.applyDeform(Object.keys(DEFORMS.controls)[0], invalid), TypeError);
    assert.throws(() => CTA.multiangle.smoothFFD('C0', 'C45', invalid), TypeError);
    for (const axis of ['x', 'y', 'z', 'yaw', 'pitch', 'roll']) {
      assert.throws(() => CTA.layerorder.angleClass({ [axis]: invalid }), TypeError);
      assert.throws(() => CTA.layerorder.apply({ [axis]: invalid }, []), TypeError);
    }
  }
});

test('multiangle: non-finite yaw/pitch aliases cannot silently become the front view', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) for (const axis of ['x', 'y', 'yaw', 'pitch']) {
    assert.throws(() => CTA.multiangle.classify({ [axis]: invalid }), TypeError, `${axis}=${invalid}`);
    assert.throws(() => CTA.multiangle.hold('C0', { [axis]: invalid }), TypeError, `held ${axis}=${invalid}`);
  }
});

test('multiangle: non-finite transition frame counts and angle IDs fail instead of producing invalid reports', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) {
    assert.throws(() => CTA.multiangle.transitionFrames(invalid), TypeError);
    for (const bad of [invalid, { id: invalid }]) {
      assert.throws(() => CTA.multiangle.smoothFFD(bad, 0, 0.5), TypeError);
      assert.throws(() => CTA.multiangle.smoothFFD(0, bad, 0.5), TypeError);
    }
  }
});

test('smoothFFD: malformed or non-finite point arrays fail before emitting NaN geometry', () => {
  const valid = { id: 536870912, points: [{ x: 3, y: 4 }] };
  for (const point of [{}, { x: 1 }, { y: 1 }, null, [1, 2], { x: NaN, y: 1 }, { x: 1, y: Infinity }, { x: -Infinity, y: 1 }]) {
    assert.throws(() => CTA.multiangle.smoothFFD({ id: 0, points: [point] }, valid, 0.5), TypeError);
    assert.throws(() => CTA.multiangle.smoothFFD({ id: 0, points: [{ x: 1, y: 2 }] }, { id: 536870912, points: [point] }, 0.5), TypeError);
  }
  for (const points of [{}, 'x', new Float64Array([1, 2])]) {
    assert.throws(() => CTA.multiangle.smoothFFD({ id: 0, points }, { id: 536870912, points }, 0.5), TypeError);
  }
});
