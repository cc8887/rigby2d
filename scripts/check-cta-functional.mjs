#!/usr/bin/env node
// SPDX-License-Identifier: MIT OR Apache-2.0
// Reproducible browser authoring, interaction and actual .rigby download/reopen checks.
import path from 'node:path';
import { withBrowser, ROOT } from './cta-browser-runtime.mjs';
import { runFunctionalScenarios } from '../test/cta-browser/functional-scenarios.mjs';

const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i++) {
  if (!['--url', '--out'].includes(args[i]) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Usage: node scripts/check-cta-functional.mjs [--url <Vite URL>] [--out <directory>]');
  options[args[i] === '--url' ? 'baseURL' : 'outputDir'] = args[i] === '--out' ? path.resolve(args[++i]) : args[++i];
}
options.outputDir ??= path.join(ROOT, 'test/cta-browser/reports/functional');
await withBrowser({ ...options, locale: 'zh-CN' }, context => runFunctionalScenarios(context));
