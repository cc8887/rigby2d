// SPDX-License-Identifier: MIT OR Apache-2.0
// Test-only Node 20+ ESM loader. It changes a single imported module in memory;
// the on-disk source, generated snapshots and manifests are never written.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(process.env.CTA_MUTATION_SPEC ?? 'null');
const permitted = new Set(['skin', 'spring', 'wave', 'multiangle'].map(name => `src/extensions/cta/vendor/${name}.js`));
if (!spec || !/^[a-z0-9-]+$/.test(spec.id) || !permitted.has(spec.file) ||
    !/^[0-9a-f]{64}$/.test(spec.sourceSha256) || !Array.isArray(spec.edits) || !spec.edits.length ||
    spec.edits.some(edit => typeof edit.find !== 'string' || !edit.find || typeof edit.replace !== 'string' || edit.find === edit.replace)) {
  throw new Error('CTA_MUTATION_INVALID_SPEC: expected an explicit approved vendor file and exact edits');
}
const target = pathToFileURL(path.resolve(root, spec.file)).href;
const inMemoryMarker = `// CTA_MUTATION_IN_MEMORY:${spec.id}`;
let applied = false;

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (url !== target) return result;
  if (result.format !== 'module' || result.source === undefined || result.source === null) {
    throw new Error(`CTA_MUTATION_INVALID_LOAD: ${spec.id} applied=${applied} format=${result.format} source=${result.source == null ? 'absent' : typeof result.source}`);
  }
  const bytes = Buffer.from(result.source);
  // Some Node test-runner versions register inherited loader flags twice.
  // The outer hook may see the inner hook's already transformed source. Accept
  // that exact marked source without applying/logging a second mutation.
  if (applied && bytes.toString('utf8').endsWith(`\n${inMemoryMarker}\n`)) return result;
  if (applied) throw new Error(`CTA_MUTATION_INVALID_LOAD: repeated unmarked source for ${spec.id}`);
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== spec.sourceSha256) throw new Error(`CTA_MUTATION_SOURCE_CHANGED: ${spec.file}`);
  let source = bytes.toString('utf8').replaceAll('\r\n', '\n');
  for (const [index, edit] of spec.edits.entries()) {
    const anchor = edit.find.replaceAll('\r\n', '\n');
    const count = source.split(anchor).length - 1;
    if (count !== 1) throw new Error(`CTA_MUTATION_ANCHOR_MISMATCH: ${spec.id} edit=${index} expected=1 actual=${count}`);
    source = source.replace(anchor, edit.replace.replaceAll('\r\n', '\n'));
  }
  applied = true;
  // The runner requires this exact acknowledgement AND an assertion failure.
  // A broken import, a missing anchor or a syntax error is never a killed mutant.
  console.error(`[CTA_MUTATION_APPLIED:${spec.id}] file=${spec.file} edits=${spec.edits.length}`);
  return { ...result, source: `${source}\n${inMemoryMarker}\n` };
}
