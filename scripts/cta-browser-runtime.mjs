// SPDX-License-Identifier: MIT OR Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function playwright() {
  const candidate = process.env.CTA_PLAYWRIGHT_MODULE;
  if (candidate) return import(candidate.startsWith('file:') ? candidate : pathToFileURL(path.resolve(candidate)).href);
  const installed = path.join(ROOT, 'test/cta-browser/node_modules/playwright/index.mjs');
  if (fs.existsSync(installed)) return import(pathToFileURL(installed).href);
  try { return await import('playwright'); }
  catch { throw new Error('Install browser test dependencies: npm ci --prefix test/cta-browser, then node test/cta-browser/node_modules/playwright/cli.js install chromium'); }
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer(); server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(error => error ? reject(error) : resolve(port)); });
  });
}

export async function dismissEditorStartup(page) {
  const tour = page.locator('.wn-skip');
  const welcome = page.locator('.welcome .dialog-close');
  await tour.or(welcome).waitFor({ timeout: 15_000 });
  if (await tour.isVisible()) await tour.click();
  await welcome.click({ timeout: 15_000 });
}

/** Own an isolated Vite server and headless browser, or reuse an explicit --url. */
export async function withBrowser(options = {}, action) {
  const outputDir = path.resolve(options.outputDir ?? path.join(ROOT, 'test/cta-browser/reports/functional'));
  fs.mkdirSync(outputDir, { recursive: true });
  let server, browser, serverOutput = '';
  let baseURL = options.baseURL;
  try {
    if (!baseURL) {
      const port = await freePort(); baseURL = `http://127.0.0.1:${port}/`;
      server = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const capture = chunk => { serverOutput = (serverOutput + chunk.toString()).slice(-16000); };
      server.stdout.on('data', capture); server.stderr.on('data', capture);
      let failure; server.on('error', error => { failure = error; });
      const deadline = Date.now() + 30000;
      let ready = false;
      while (Date.now() < deadline) {
        if (failure) throw failure;
        if (server.exitCode !== null) throw new Error(`Vite exited before readiness: ${serverOutput}`);
        try { const response = await fetch(baseURL, { signal: AbortSignal.timeout(1000) }); if (response.ok) { ready = true; break; } } catch {}
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      if (!ready) throw new Error(`Vite startup timed out: ${serverOutput}`);
    }
    const { chromium } = await playwright();
    browser = await chromium.launch({ headless: options.headless !== false, ...(process.env.CTA_CHROMIUM_EXECUTABLE ? { executablePath: process.env.CTA_CHROMIUM_EXECUTABLE } : {}) });
    const page = await browser.newPage({ locale: options.locale ?? 'en-US', viewport: { width: 1600, height: 1050 }, acceptDownloads: true });
    return await action({ browser, page, baseURL: new URL(baseURL).href, outputDir });
  } finally {
    if (browser) await browser.close();
    if (server) {
      server.kill();
      await Promise.race([new Promise(resolve => server.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 3000))]);
      fs.writeFileSync(path.join(outputDir, 'vite.log'), serverOutput);
    }
  }
}
