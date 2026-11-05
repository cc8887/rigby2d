// SPDX-License-Identifier: MIT OR Apache-2.0
// Independent classic-script reference, native Rigby evaluation, JSON/CSV/HTML reports.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { compareReferenceFrames, createDefaultFrameCases } from '../src/extensions/cta/frame-comparison.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let sourceTexts;
const classicGeometry = new Map();

/** Load reviewed migrated classic scripts in a fresh VM namespace, without vendor ESM. */
export async function loadClassicReferenceRuntime() {
  sourceTexts ??= Promise.all(['core', 'mesh', 'skin'].map(async (name) => ({
    name, source: await readFile(join(REPO, 'public', 'cta-lab', 'js', `${name}.js`), 'utf8'),
  })));
  const context = vm.createContext({ window: {} });
  for (const { name, source } of await sourceTexts) new vm.Script(source, { filename: `classic-reference/${name}.js` }).runInContext(context);
  const runtime = context.window.CTA, triangulate = runtime.mesh.triangulate;
  // Triangulation is deterministic and read-only after construction. Cache only that
  // expensive classic-script result; every case still gets its own namespace/Pipeline
  // and a fresh sequential spring history. No vendor-generated mesh is used here.
  runtime.mesh.triangulate = (options) => {
    const key = JSON.stringify(options);
    if (!classicGeometry.has(key)) classicGeometry.set(key, triangulate(options));
    return classicGeometry.get(key);
  };
  return runtime;
}

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const csv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
const display = (value) => value === null || value === undefined ? 'invalid' : Number(value).toExponential(3);

export function comparisonCsv(report) {
  const rows = [['case', 'variant', 'frame', 'time_s', 'passed', 'finite', 'vertex_count', 'vertex_max_px', 'vertex_rms_px', 'joint_max_px', 'tip_max_px', 'sample_time_error_s', 'issues']];
  for (const entry of report.cases) for (const [variant, frames] of [['native', entry.frames], ...Object.entries(entry.roundTrips).map(([name, result]) => [name, result.frames])]) {
    for (const frame of frames) rows.push([entry.id, variant, frame.index, frame.time, frame.passed, frame.finite, frame.vertex.count,
      frame.vertex.max, frame.vertex.rms, frame.bones.jointMax, frame.bones.tipMax, frame.timeError, frame.issues.join(';')]);
  }
  return rows.map((row) => row.map(csv).join(',')).join('\n') + '\n';
}

function curve(frames, tolerance, title) {
  const width = 680, height = 110, inset = 8;
  const maximum = Math.max(tolerance * 1.1, ...frames.map((frame) => Math.max(frame.vertex.max ?? 0, frame.bones.jointMax ?? 0, frame.bones.tipMax ?? 0)), 1e-15);
  const x = (i) => inset + (width - 2 * inset) * i / Math.max(1, frames.length - 1);
  const y = (value) => height - inset - (height - 2 * inset) * value / maximum;
  const paths = [['vertex', '#4fc3b4', (f) => f.vertex.max], ['joint', '#a2a7ff', (f) => f.bones.jointMax], ['tip', '#ffc578', (f) => f.bones.tipMax]]
    .map(([name, color, value]) => `<polyline fill="none" stroke="${color}" stroke-width="1.5" points="${frames.map((frame, i) => `${x(i)},${y(value(frame) ?? maximum)}`).join(' ')}"><title>${name} maximum error</title></polyline>`).join('');
  const failures = frames.filter((frame) => !frame.passed).map((frame) => `<a href="#${escape(title)}-${frame.index}"><circle cx="${x(frame.index)}" cy="${y(frame.vertex.max ?? maximum)}" r="3.5" fill="#ff7171"><title>Failed frame ${frame.index} at ${frame.time}s</title></circle></a>`).join('');
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(title)} error curve"><line x1="${inset}" x2="${width - inset}" y1="${y(tolerance)}" y2="${y(tolerance)}" stroke="#ff7171" stroke-dasharray="4 3"/>${paths}${failures}</svg><small>Scale: 0 to ${display(maximum)} px; dashed red = tolerance ${display(tolerance)} px. Green = vertex, purple = joint, orange = tip.</small>`;
}

export function comparisonHtml(report) {
  const sections = report.cases.map((entry) => {
    const variants = [['native', { ...entry.native, frames: entry.frames }], ...Object.entries(entry.roundTrips)];
    return `<section id="${escape(entry.id)}"><h2>${escape(entry.name)} <span class="${entry.passed ? 'pass' : 'fail'}">${entry.passed ? 'PASS' : 'FAIL'}</span></h2><p>${entry.counts.frames} frames · ${entry.counts.vertices} vertices · ${entry.counts.bones} bones · ${escape(entry.config.fps)} fps · ${escape(entry.config.duration)} s</p>${variants.map(([variant, result]) => {
      const key = `${entry.id}-${variant}`;
      const rows = result.frames.map((frame) => `<tr id="${escape(key)}-${frame.index}" class="${frame.passed ? '' : 'bad'}"><td>${frame.index}</td><td>${frame.time.toFixed(6)}</td><td>${frame.passed ? 'pass' : 'FAIL'}</td><td>${display(frame.vertex.max)}</td><td>${display(frame.vertex.rms)}</td><td>${display(frame.bones.jointMax)}</td><td>${display(frame.bones.tipMax)}</td><td>${escape(frame.issues.join(', '))}</td></tr>`).join('');
      return `<details ${result.passed ? '' : 'open'}><summary>${escape(variant)} — ${result.passed ? 'PASS' : 'FAIL'}; max vertex ${display(result.maxVertexError)} px</summary>${curve(result.frames, result.tolerance, key)}<table><thead><tr><th>Frame</th><th>Time (s)</th><th>Result</th><th>Vertex max</th><th>Vertex RMS</th><th>Joint max</th><th>Tip max</th><th>Issues</th></tr></thead><tbody>${rows}</tbody></table></details>`;
    }).join('')}</section>`;
  }).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>CTA demo / Rigby frame comparison</title><style>body{font:14px system-ui;margin:24px auto;padding:0 20px;max-width:1120px;background:#121820;color:#e3eaf0}h1{font-size:24px}h2{font-size:19px}section{margin:28px 0;padding-top:12px;border-top:1px solid #394350}.pass{color:#64d7a5}.fail,.bad{color:#ff9292}.bad{background:#49272c}a{color:#a5cdfa}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:5px 8px;border-bottom:1px solid #303d49;text-align:left}svg{display:block;max-width:860px;width:100%;background:#0c1118}summary{cursor:pointer;padding:10px 0}small{color:#aebbc6}nav a{margin-right:12px}tr:target{outline:2px solid #ff9292}details{overflow:auto}</style><h1>${escape(report.label)}</h1><p class="${report.passed ? 'pass' : 'fail'}">${report.passed ? 'PASS' : 'FAIL'} · ${report.totals.cases} cases · ${report.totals.frames} source frames · ${report.totals.vertexSamples.toLocaleString()} complete vertex samples · ${report.totals.evaluations} native/round-trip evaluations</p><p>Independent migrated classic scripts in Node VM versus the native Rigby Skeleton/Pose evaluator. This does not compare against proprietary Cartoon Animator software. Coordinates and tolerances are pixels. Snapshot is lossless; JSON 4.3 includes export quantization. Native/snapshot budget: ${report.precision.native.tolerance} px. Lossy JSON 4.3 budget: ${report.precision.json43.tolerance} px, at the same original sample times.</p><nav>${report.cases.map((entry) => `<a href="#${escape(entry.id)}">${escape(entry.id)}</a>`).join('')}</nav>${sections}</html>`;
}

export async function main(argv = process.argv.slice(2)) {
  let out = join(REPO, 'test', 'cta-browser', 'reports', 'frame-numeric'), spacing = 24, duration = 2, fps = 30, includeGeometry = false;
  const selected = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (['--out', '--spacing', '--duration', '--fps', '--case'].includes(arg) && (!argv[i + 1] || argv[i + 1].startsWith('--'))) throw new RangeError(`Missing value for ${arg}`);
    if (arg === '--out') out = resolve(argv[++i]);
    else if (arg === '--spacing') spacing = Number(argv[++i]);
    else if (arg === '--duration') duration = Number(argv[++i]);
    else if (arg === '--fps') fps = Number(argv[++i]);
    else if (arg === '--case') selected.push(argv[++i]);
    else if (arg === '--geometry') includeGeometry = true;
    else if (arg === '--help') { console.log('node scripts/check-cta-frames.mjs [--out DIRECTORY] [--case ID] [--spacing 24] [--duration 2] [--fps 30] [--geometry]'); return; }
    else throw new RangeError(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(spacing) || spacing < 8 || spacing > 30) throw new RangeError('spacing must be between 8 and 30');
  let cases = createDefaultFrameCases({ duration, fps });
  if (selected.length) {
    for (const id of selected) if (!cases.some((entry) => entry.id === id)) throw new RangeError(`Unknown case: ${id}`);
    cases = cases.filter((entry) => selected.includes(entry.id));
  }
  const started = performance.now();
  const report = await compareReferenceFrames({ cases, referenceFactory: loadClassicReferenceRuntime, meshOptions: { spacing }, includeGeometry });
  report.elapsedMs = performance.now() - started;
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'frames.json'), JSON.stringify(report));
  await writeFile(join(out, 'frames.csv'), comparisonCsv(report));
  await writeFile(join(out, 'index.html'), comparisonHtml(report));
  console.log(JSON.stringify({ label: report.label, passed: report.passed, finite: report.finite, ...report.totals, elapsedMs: Math.round(report.elapsedMs), firstFailure: report.firstFailure, out }));
  if (!report.passed) process.exitCode = 1;
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.stack ?? error.message); process.exitCode = 1; });
}
