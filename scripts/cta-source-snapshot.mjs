// SPDX-License-Identifier: MIT OR Apache-2.0
import { execFileSync } from 'node:child_process';

/** Read immutable Git blobs, not checkout-dependent CRLF/LF working-tree bytes. */
export function readSourceSnapshot(source) {
  const git = (args, encoding) => execFileSync('git', ['-C', source, ...args], { encoding, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  const commit = git(['rev-parse', 'HEAD'], 'utf8').trim();
  const files = git(['ls-tree', '-r', '--name-only', '-z', commit], 'utf8').split('\0').filter(name =>
    name === 'index.html' || /^(css|js|test)\//.test(name) || name === 'scripts/capture_evidence.js').sort();
  for (const required of ['index.html', 'js/core.js', 'js/skin.js', 'scripts/capture_evidence.js']) {
    if (!files.includes(required)) throw new Error(`Pinned CTA commit is missing ${required}`);
  }
  const dirty = git(['diff', '--name-only', commit, '--', ...files], 'utf8').trim();
  if (dirty) throw new Error(`CTA source has uncommitted changes; review and commit them before importing a pinned snapshot: ${dirty.split('\n').join(', ')}`);
  return { commit, files, contents: new Map(files.map(name => [name, git(['show', `${commit}:${name}`])])) };
}
