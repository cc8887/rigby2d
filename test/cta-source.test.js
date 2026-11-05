// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRuntime } from '../src/extensions/cta/runtime.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src/extensions/cta/vendor/source-manifest.json'), 'utf8'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));

test('CTA provenance covers every generated output and exact public source bytes', () => {
  assert.match(manifest.sourceCommit, /^[0-9a-f]{40}$/);
  for (const [name, expected] of Object.entries(manifest.outputs)) {
    assert.equal(sha(fs.readFileSync(path.join(root, name))), expected, name);
  }
  for (const [name, entry] of Object.entries(manifest.sources)) {
    if (!name.startsWith('test/')) assert.equal(sha(fs.readFileSync(path.join(root, 'public/cta-lab', name))), entry.sha256, name);
  }
  const html = fs.readFileSync(path.join(root, 'public/cta-lab/index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(match => match[1]);
  assert.equal(scripts.length, 16);
  for (const name of scripts) assert.ok(manifest.sources[name], name);
});

test('CTA runtime instances keep namespaces, tables and simulation state isolated', () => {
  const hadWindow = Object.hasOwn(globalThis, 'window'), originalWindow = globalThis.window;
  const a = createRuntime(), b = createRuntime();
  assert.equal(Object.hasOwn(globalThis, 'window'), hadWindow);
  assert.equal(globalThis.window, originalWindow);
  assert.notEqual(a.skin.BONES, b.skin.BONES);
  assert.notEqual(a.evidence.layers.files, b.evidence.layers.files);
  a.skin.BONES[0].j[0] = -999;
  a.wave.types.TT_LINEAR = 99;
  assert.equal(b.skin.BONES[0].j[0], 430);
  assert.equal(b.wave.types.TT_LINEAR, 0);
  const chain = a.spring.createChain([1, 2]);
  a.spring.simulate({ targetRotation: 0.4 }, chain, 0.1);
  assert.equal(b.spring.createChain([1, 2]).time, 0);
  assert.equal(a.render, undefined);
  const demo = createRuntime({ includeStages: true });
  assert.equal(demo.stages.stageList().length, 17);
});

test('ESM algorithms preserve baseline script behavior across every imported subsystem', () => {
  const context = vm.createContext({ console });
  context.window = context;
  const html = fs.readFileSync(path.join(root, 'public/cta-lab/index.html'), 'utf8');
  for (const [, name] of html.matchAll(/<script src="([^"]+)"/g)) {
    if (name === 'js/app.js') continue;
    vm.runInContext(fs.readFileSync(path.join(root, 'public/cta-lab', name), 'utf8'), context, { filename: name });
  }
  const reference = context.CTA, current = createRuntime({ includeStages: true });
  for (const namespace of Object.keys(reference)) {
    assert.deepEqual(Object.keys(current[namespace]).sort(), Object.keys(reference[namespace]).sort(), namespace);
  }
  const operations = runtime => ({
    delaunay: runtime.math.delaunay([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 20 }, { x: 8, y: 7 }]),
    binding: runtime.skin.buildBinding({ verts: [{ x: 430, y: 320 }, { x: 368, y: 258 }], tris: [[0, 1, 0]] }, 12, 200, 2),
    ffd: (() => { const points = [{ x: 0.5, y: 0.5 }]; runtime.skin.applyFFD(points,
      runtime.skin.buildLattice({ x0: 0, y0: 0, x1: 1, y1: 1 }, 1, 1), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 2 }, { x: 1, y: 2 }]); return points; })(),
    keys: runtime.skin.reduceKeys(Array.from({ length: 91 }, (_, i) => Math.sin(i / 7) / 100), 0.005),
    angle: [-90, 0, 22.5, 45, 90, 180, 315, 400].map(yaw => runtime.multiangle.classify({ yaw, pitch: 20 })),
    face: runtime.facial.channelMix({ 'X+': 1, 'Y-': 0.5 }, { mode: 'KeyEdit', group: 'mouth' }),
    deform: runtime.facial.applyDeform('Brow-Deform.01', -37),
    spring: (() => { const chain = runtime.spring.createChain([1, 1, 2]);
      for (let i = 0; i < 20; i++) runtime.spring.simulate({ mode: 2, targetRotation: 0.3 }, chain, 1 / 60); return chain; })(),
    eases: runtime.wave.eases().map(({ id }) => [0, 0.2, 0.5, 0.9, 1].map(t => runtime.wave.ease(id, t))),
    path: runtime.wave.pathDrive(null, { path: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }], t: 0.5 }),
    layers: runtime.layerorder.apply({ yaw: 45 }, [
      { name: 'UpperTorso', angles: 90, patch: { label: 'parent' } },
      { name: 'Neck', angles: 0, patch: { label: 'child' } },
    ]),
  });
  assert.deepEqual(plain(operations(current)), plain(operations(reference)));
});

// Execute the original assertions rather than translating them into weaker
// replicas. Their relocation only changes module paths/CommonJS packaging.
for (const [name, minimum, marker] of [
  ['smoke', 38, 'ALL TESTS PASSED'],
  ['codex_gen', 58, 'FAIL 0'],
  ['check_stages', 17, 'stages: 17'],
  ['verify_s11', 6, 'S11/S12 FIX VERIFIED'],
  ['codex_gap_tests', 82, 'FAIL 0'],
]) {
  test(`CTA original ${name} regression suite`, { timeout: 240_000 }, t => {
    const result = spawnSync(process.execPath, [path.join(root, 'test/cta-legacy', `${name}.js`)], {
      cwd: root, encoding: 'utf8', timeout: 230_000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(marker), result.stdout);
    assert.doesNotMatch(result.stdout, /^(?:FAIL|BAD)\b/m);
    const passed = (result.stdout.match(name === 'check_stages' ? /^OK\s+s\d+/gm : /^PASS\s+/gm) || []).length;
    assert.ok(passed >= minimum, `Expected at least ${minimum} original assertions, executed ${passed}.`);
    t.diagnostic(`${passed} original checks passed`);
  });
}
