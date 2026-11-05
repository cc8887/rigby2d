#!/usr/bin/env node
// SPDX-License-Identifier: MIT OR Apache-2.0
// Prove that independent properties detect six previously observed regressions.
// Usage: node scripts/check-cta-mutations.mjs (Node >=20; no file writes).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loader = pathToFileURL(path.join(root, 'scripts/cta-mutation-loader.mjs')).href;
const geometry = 'test/cta-geometry-properties.test.js';
const dynamics = 'test/cta-dynamics-properties.test.js';
const calibration = 'test/cta-calibration-properties.test.js';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const vendor = name => `src/extensions/cta/vendor/${name}.js`;
const mutations = [
  {
    id: 'ffd-open-right-edge', file: vendor('skin'), suite: geometry,
    pattern: '^geometry FFD reproduces affine fields at all control points, interior grid edges and closed boundaries$',
    edits: [{ find: 'const u = M.clamp((p.x - b.x0) / (b.x1 - b.x0), 0, 1);',
      replace: 'const u = M.clamp((p.x - b.x0) / (b.x1 - b.x0), 0, 0.9999);' }],
  },
  {
    id: 'ik-absolute-reach-epsilon', file: vendor('skin'), suite: geometry,
    pattern: '^geometry IK is scale-covariant for positive near-zero bones and does not clamp a reachable target$',
    edits: [{ find: 'minD = Math.abs(L1 - L2);', replace: 'minD = Math.abs(L1 - L2) + 1e-4;' }],
  },
  {
    id: 'spring-nonfinite-forcing', file: vendor('spring'), suite: dynamics,
    pattern: '^CTA dynamics boundaries: reject NaN rotation target without poisoning state$',
    edits: [{ find: `    if (![anchor.x, anchor.y, targetOffset.x, targetOffset.y, p.targetScale == null ? 1 : p.targetScale].every(Number.isFinite) ||
        !(Array.isArray(target) ? Array.from(target).every(Number.isFinite) : Number.isFinite(target))) throw new TypeError("Finite spring anchor, targets and scale required");`,
      replace: '    // Mutation: omit finite forcing validation.' }],
  },
  {
    id: 'wave-coerce-null-id', file: vendor('wave'), suite: dynamics,
    pattern: '^CTA wave boundaries: null is not a transition name or id$',
    edits: [{ find: 'const id = typeof type === "string" && Object.hasOwn(types, type) ? types[type] : numeric ? Number(type) : NaN;',
      replace: 'const id = typeof type === "string" && Object.hasOwn(types, type) ? types[type] : Number(type);' }],
  },
  {
    id: 'rdp-rounded-collinear-distance', file: vendor('wave'), suite: dynamics,
    pattern: '^CTA path property: simplification bounds every omitted point against its own retained span$',
    edits: [{ find: 'const distance = !length || dot <= 0 ? Math.hypot(px, py) : dot >= squared ? Math.hypot(p.x - b.x, p.y - b.y) : Math.abs(px * dy - py * dx) / length;',
      replace: 'const distance = M.distToSeg(p, a, b).d;' }],
  },
  {
    id: 'multiangle-hide-nan-alias', file: vendor('multiangle'), suite: calibration,
    pattern: '^multiangle: non-finite yaw/pitch aliases cannot silently become the front view$',
    edits: [{ find: 'const x = p.x == null ? p.yaw == null ? 0 : p.yaw : p.x;',
      replace: 'const x = p.x == null ? p.yaw || 0 : p.x;' }],
  },
];

function inventory() {
  // Include tracked AND untracked working files; ignored dependencies, build
  // products and .git internals are outside the project's reviewable source tree.
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  const hashes = new Map();
  for (const relative of [...new Set(listed.split('\0').filter(Boolean))].sort()) {
    const absolute = path.resolve(root, relative);
    if (!absolute.startsWith(root + path.sep)) throw new Error(`Unexpected Git path: ${relative}`);
    if (!fs.existsSync(absolute)) { hashes.set(relative, '<missing>'); continue; }
    if (fs.statSync(absolute).isFile()) hashes.set(relative, sha(fs.readFileSync(absolute)));
  }
  return hashes;
}
function run(args, spec = null) {
  const env = { ...process.env };
  delete env.CTA_MUTATION_SPEC;
  if (spec) env.CTA_MUTATION_SPEC = JSON.stringify(spec);
  const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  return { ...result, output: (result.stdout ?? '') + (result.stderr ?? '') };
}
function errorDetail(result) {
  return result.error?.message ?? result.output.slice(-4500);
}

const started = performance.now(), before = inventory(), failures = [];
let killed = 0;
try {
  const baseline = run(['--test', '--test-reporter=tap', geometry, dynamics, calibration]);
  if (baseline.error || baseline.status !== 0 || !/# fail 0\b/.test(baseline.output) || !/# pass [1-9]\d*\b/.test(baseline.output)) {
    throw new Error(`Property baseline failed; no mutants were assessed.\n${errorDetail(baseline)}`);
  }
  console.log(`BASELINE PASS (${baseline.output.match(/# pass (\d+)/)?.[1]} property tests)`);
  for (const mutation of mutations) {
    const sourceSha256 = sha(fs.readFileSync(path.join(root, mutation.file)));
    const result = run(['--experimental-loader', loader, '--test', '--test-reporter=tap',
      `--test-name-pattern=${mutation.pattern}`, mutation.suite], { ...mutation, sourceSha256 });
    const marker = `[CTA_MUTATION_APPLIED:${mutation.id}]`;
    const applied = result.output.split(marker).length - 1;
    const assertion = /\bERR_ASSERTION\b/.test(result.output);
    const badEnvironment = /CTA_MUTATION_(?:INVALID|ANCHOR_MISMATCH|SOURCE_CHANGED)|SyntaxError|ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|ERR_LOADER_|ERR_UNSUPPORTED_ESM_URL_SCHEME|ERR_TEST_FAILURE.*test failed/s.test(result.output);
    const failedNames = [...result.output.matchAll(/^not ok \d+ - (.+)$/gm)].map(match => match[1]);
    const intendedFailure = failedNames.some(title => new RegExp(mutation.pattern).test(title));
    if (!result.error && result.signal === null && result.status !== 0 && applied === 1 && assertion && intendedFailure && !badEnvironment) {
      killed++;
      console.log(`KILLED ${mutation.id} (loader applied; intended property raised ERR_ASSERTION)`);
    } else {
      const reason = result.error ? 'subprocess/environment failure' : applied !== 1 ? `loader applied ${applied} times` :
        badEnvironment ? 'loader/import/syntax failure' : !assertion ? 'no assertion failure' : !intendedFailure ? 'intended property did not fail' : 'mutant survived';
      failures.push(`${mutation.id}: ${reason}\n${errorDetail(result)}`);
      console.error(`FAILED ${mutation.id}: ${reason}`);
    }
  }
} catch (error) {
  failures.push(error.message);
} finally {
  try {
    const after = inventory(), changed = [];
    for (const file of new Set([...before.keys(), ...after.keys()])) if (before.get(file) !== after.get(file)) changed.push(file);
    assert.deepEqual(changed, [], `Mutation run changed working files: ${changed.join(', ')}`);
    console.log(`UNCHANGED ${before.size} working-file SHA-256 hashes`);
  } catch (error) { failures.push(error.message); }
}
if (failures.length) {
  console.error(`\nMutation validation failed (${killed}/${mutations.length} killed):\n${failures.join('\n\n')}`);
  process.exitCode = 1;
} else console.log(`PASS ${killed}/${mutations.length} known regressions killed in ${((performance.now() - started) / 1000).toFixed(2)}s`);
