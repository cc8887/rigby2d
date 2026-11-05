// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applySourcePatches, SOURCE_PATCHES } from '../scripts/cta-source-patches.mjs';
import { readSourceSnapshot } from '../scripts/cta-source-snapshot.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('reviewed source patches fail closed on removed or duplicate upstream anchors', () => {
  for (const patch of SOURCE_PATCHES) {
    const set = [patch], bytes = Buffer.from(patch.find, 'utf8');
    const applied = applySourcePatches(patch.file, bytes, set);
    assert.equal(applied.bytes.toString('utf8'), patch.replace, patch.id);
    assert.deepEqual(applied.patches, [patch.id]);
    assert.throws(() => applySourcePatches(patch.file, Buffer.from('changed implementation'), set), /exactly once/);
    assert.throws(() => applySourcePatches(patch.file, Buffer.concat([bytes, bytes]), set), /exactly once/);
    assert.equal(applySourcePatches(patch.file, Buffer.from(patch.find.replaceAll('\n', '\r\n')), set).bytes.toString('utf8'), patch.replace);
  }
});

test('unpatched source paths retain identical bytes and patch metadata is unique', () => {
  const bytes = Buffer.from('unmodified\r\nsource\n');
  assert.equal(applySourcePatches('js/evidence/facial.js', bytes).bytes, bytes);
  assert.equal(new Set(SOURCE_PATCHES.map(p => p.id)).size, SOURCE_PATCHES.length);
});

test('pinned source reads identical Git bytes across LF/CRLF checkouts and rejects uncommitted code', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cta-source-snapshot-'));
  const git = args => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', windowsHide: true });
  try {
    git(['init', '--quiet']); git(['config', 'core.autocrlf', 'false']);
    git(['config', 'user.name', 'CTA regression']); git(['config', 'user.email', 'cta-regression@example.invalid']);
    for (const name of ['index.html', 'js/core.js', 'js/skin.js', 'scripts/capture_evidence.js']) {
      const destination = path.join(dir, name); fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, 'first line\nsecond line\n');
    }
    git(['add', '.']); git(['-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'regression fixture']);
    const lf = readSourceSnapshot(dir);
    git(['config', 'core.autocrlf', 'true']);
    for (const name of lf.files) fs.writeFileSync(path.join(dir, name), lf.contents.get(name).toString().replaceAll('\n', '\r\n'));
    const crlf = readSourceSnapshot(dir);
    assert.equal(crlf.commit, lf.commit); assert.deepEqual(crlf.files, lf.files);
    for (const name of lf.files) assert.deepEqual(crlf.contents.get(name), lf.contents.get(name), name);
    fs.appendFileSync(path.join(dir, 'js/skin.js'), 'uncommitted change\r\n');
    assert.throws(() => readSourceSnapshot(dir), /uncommitted changes/);
  } finally {
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(dir).startsWith('cta-source-snapshot-'));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
