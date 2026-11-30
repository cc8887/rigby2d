// SPDX-License-Identifier: MIT OR Apache-2.0
// All authoring changes below are triggered through actual editor controls.
// The existing Vite DEV observer is used only to inspect the resulting document,
// evaluate its native Pose, and hash its decoded texture. No authoring API is called.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

export const IGNORED_CONSOLE_ERRORS = [
  { text: 'Failed to load resource', url: /https:\/\/(?:gc\.zgo\.at|rigby2d\.goatcounter\.com)\//,
    reason: 'Optional upstream analytics endpoint can be unavailable in offline CI.' },
  { text: 'Failed to load resource', url: /^https:\/\/rigby2d\.com\/news\.json$/,
    reason: 'Optional welcome-screen news feed is unrelated to local authoring.' },
];

/** Render already collected evidence as a portable local review page. Exported
 * separately so a completed run can gain a report view without rerunning tests. */
export async function writeFunctionalReport(report, outputDir) {
  await fs.mkdir(outputDir, { recursive: true });
  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const href = file => encodeURIComponent(path.basename(file));
  const passed = report.cases.filter(item => item.status === 'passed').length;
  const failed = report.cases.filter(item => item.status === 'failed').length;
  const elapsed = report.cases.reduce((total, item) => total + item.durationMs, 0);
  const rows = report.cases.map(item => `<tr><td>${escape(item.name)}</td><td class="${item.status === 'passed' ? 'pass' : 'fail'}">${escape(item.status)}</td><td>${(item.durationMs / 1000).toFixed(2)} s</td><td><details><summary>Evidence</summary><pre>${escape(JSON.stringify(item.details ?? { message: item.message, stack: item.stack }, null, 2))}</pre>${item.screenshot ? `<a href="${href(item.screenshot)}">Failure screenshot</a>` : ''}</details></td></tr>`).join('\n');
  const screenshots = report.screenshots.map(file => `<figure><a href="${href(file)}"><img loading="lazy" src="${href(file)}" alt="${escape(path.basename(file))}"></a><figcaption><a href="${href(file)}">${escape(path.basename(file))}</a></figcaption></figure>`).join('\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CTA functional browser report</title><style>
body{margin:32px auto;max-width:1420px;padding:0 20px;background:#111821;color:#dbe6ed;font:15px/1.5 system-ui,sans-serif}h1{font-size:25px}a{color:#8bd8ff}small,p{color:#b7c6d0}table{width:100%;border-collapse:collapse}th,td{padding:12px;text-align:left;vertical-align:top;border:1px solid #34424f}th{background:#20303d}td:first-child{min-width:260px}td:nth-child(3){white-space:nowrap}.pass{color:#84dfad}.fail{color:#ff9898}details{max-width:650px}summary{cursor:pointer;color:#9ed5f2}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#0b1118;padding:12px;max-height:460px;overflow:auto;font-size:12px}.screens{display:flex;gap:16px;flex-wrap:wrap}figure{margin:0;width:320px}img{width:100%;border:1px solid #34424f}figcaption{font-size:12px;padding:6px 0}
</style></head><body><h1>CTA functional browser report</h1><p><strong>${passed}/${report.cases.length} passed</strong> · ${failed} failed · ${(elapsed / 1000).toFixed(2)} s of case execution · status: ${escape(report.status ?? 'running')}</p><p>Target: ${escape(report.baseURL)}<br>Authoring used actual UI controls. Document assertions read the existing DEV observer; the save/reopen case used a real browser download and file chooser.</p><p><a href="functional-report.json">Raw JSON evidence</a> · <a href="functional-saved.rigby">Saved .rigby project</a></p><table><thead><tr><th>Case</th><th>Status</th><th>Duration</th><th>Observed evidence</th></tr></thead><tbody>${rows}</tbody></table><h2>Screenshots</h2><div class="screens">${screenshots}</div><h2>Browser diagnostics</h2><p>${report.errors.length} unapproved errors; ${report.ignoredConsoleErrors.length} explicitly classified optional network errors.</p><details><summary>Errors and explicit network exceptions</summary><pre>${escape(JSON.stringify({ errors: report.errors, ignoredConsoleErrors: report.ignoredConsoleErrors, dialogs: report.dialogs }, null, 2))}</pre></details></body></html>`;
  await Promise.all([
    fs.writeFile(path.join(outputDir, 'functional-report.json'), JSON.stringify(report, null, 2) + '\n'),
    fs.writeFile(path.join(outputDir, 'functional-report.html'), html + '\n'),
  ]);
}

export async function runFunctionalScenarios({ page, baseURL, outputDir }) {
  await fs.mkdir(outputDir, { recursive: true });
  const report = { schema: 'cta-browser-functional/1', baseURL, cases: [], screenshots: [], errors: [], ignoredConsoleErrors: [], dialogs: [] };
  page.on('pageerror', error => report.errors.push({ kind: 'pageerror', message: error.message, stack: error.stack }));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const item = { kind: 'consoleerror', message: message.text(), location: message.location() };
    const ignored = IGNORED_CONSOLE_ERRORS.find(rule => item.message.includes(rule.text) && rule.url.test(item.location.url));
    if (ignored) report.ignoredConsoleErrors.push({ ...item, reason: ignored.reason }); else report.errors.push(item);
  });
  page.on('dialog', async dialog => { report.dialogs.push({ type: dialog.type(), message: dialog.message() }); await dialog.accept(); });
  // Exercise the browser's documented download fallback, without mocking saving:
  // a headless OS directory chooser cannot be operated through a FileChooser.
  await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: undefined }));
  const saveReport = () => writeFunctionalReport(report, outputDir);
  const screenshot = async name => {
    const target = path.join(outputDir, `${name}.png`); await page.screenshot({ path: target, fullPage: true }); report.screenshots.push(target); return target;
  };
  const check = async (name, action) => {
    const started = Date.now();
    try {
      const details = await action(); report.cases.push({ name, status: 'passed', durationMs: Date.now() - started, details });
      console.log(`PASS ${name}`); await saveReport(); return details;
    } catch (error) {
      const failure = { name, status: 'failed', durationMs: Date.now() - started, message: error.message, stack: error.stack };
      try { failure.screenshot = await screenshot(`failure-${report.cases.length + 1}`); } catch (capture) { failure.captureError = capture.message; }
      report.cases.push(failure); await saveReport(); throw error;
    }
  };
  const dialog = () => page.getByRole('dialog', { name: 'CTA 工具箱', exact: true });
  const card = heading => dialog().locator('.cta-card').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
  const status = () => dialog().locator('.cta-status');
  const open = async () => {
    await page.locator('.menu-title[data-title="Scripts"]').click();
    await page.getByText('CTA 工具箱 / CTA Tools…', { exact: true }).click(); await dialog().waitFor();
  };
  const close = async () => { await dialog().getByRole('button', { name: '关闭 CTA 工具箱', exact: true }).click(); await dialog().waitFor({ state: 'detached' }); };
  const tab = name => dialog().getByRole('tab', { name, exact: true }).click();
  const translated = text => page.evaluate(async text => (await import('/src/editor/i18n.js')).t(text), text);
  const summary = () => page.evaluate(() => {
    const app = window.rigby.app, doc = app.doc, animation = app.currentAnimation();
    const hash = input => { let h = 2166136261; for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619); return (h >>> 0).toString(16); };
    const attachment = doc.slots[0]?.attachments.find(a => a.type === 'mesh');
    return { names: doc.animations.map(a => a.name), bones: doc.bones.length, meshVertices: attachment?.weights?.length,
      weightsHash: hash(JSON.stringify(attachment?.weights)), snapshotHash: hash(doc.toSnapshot()), dirty: app.dirty(), keymap: app.keymap,
      spacing: doc.extra.cta?.reference?.meshOptions?.spacing,
      last: animation ? { name: animation.name, duration: animation.duration, bones: animation.bones,
        deformKeys: animation.deform.reduce((n, track) => n + track.keys.length, 0), deformHash: hash(JSON.stringify(animation.deform)),
        keyCount: animation.bones.reduce((n, track) => n + Object.values(track).reduce((s, keys) => s + (Array.isArray(keys) ? keys.length : 0), 0), 0) + animation.deform.reduce((n, track) => n + track.keys.length, 0),
        options: animation.extra.cta?.pipeline } : null };
  });
  const snapshot = () => page.evaluate(() => window.rigby.app.doc.toSnapshot());
  const assertSnapshot = async (expected, label) => {
    const actual = await snapshot();
    if (actual === expected) return;
    const difference = (a, b, location = '$') => {
      if (Object.is(a, b)) return null;
      if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return { location, expected: a, actual: b };
      if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return { location: `${location}.length`, expected: a.length, actual: b.length };
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) { const item = difference(a[key], b[key], `${location}.${key}`); if (item) return item; }
      return null;
    };
    assert.equal(difference(JSON.parse(expected), JSON.parse(actual)), null, label + ': document must be semantically exact');
  };
  const poseVertices = (animationName = null, time = 0) => page.evaluate(async ({ animationName, time }) => {
    const { Pose } = await import('/src/core/pose.js'); const doc = window.rigby.app.doc, pose = new Pose(doc);
    if (animationName) pose.apply(doc, doc.animation(animationName), time, 1); pose.updateWorld(doc);
    return pose.worldVertices(doc, 0, doc.slots[0].attachments.find(a => a.type === 'mesh'));
  }, { animationName, time });
  const texture = () => page.evaluate(() => {
    const app = window.rigby.app, result = [];
    for (const image of app.doc.images) {
      const canvas = app.images.get(image.name); if (!canvas) { result.push({ name: image.name, missing: true }); continue; }
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      // Keep an independent preceding pixel buffer for save/reopen checks.
      // PNG decoding into Canvas may round premultiplied translucent RGB by
      // one byte. Alpha and fully opaque RGB must remain exactly identical.
      globalThis.__ctaTexturePixels ??= {};
      const previous=globalThis.__ctaTexturePixels[image.name];
      if(previous){let rawMax=0,alphaMax=0,premulMax=0,opaqueMax=0,changed=0;
        for(let i=0;i<pixels.length;i++){const c=i%4,at=i-c+3,d=Math.abs(pixels[i]-previous[i]);rawMax=Math.max(rawMax,d);if(d)changed++;
          if(c===3)alphaMax=Math.max(alphaMax,d);else {premulMax=Math.max(premulMax,Math.abs(Math.round(pixels[i]*pixels[at]/255)-Math.round(previous[i]*previous[at]/255)));if(previous[at]===255)opaqueMax=Math.max(opaqueMax,d);}}
        globalThis.__ctaTextureDifference={rawMax,alphaMax,premulMax,opaqueMax,changed};
      }
      globalThis.__ctaTexturePixels[image.name]=new Uint8ClampedArray(pixels);
      let hash = 2166136261, opaque = 0;
      for (let i = 0; i < pixels.length; i++) { hash = Math.imul(hash ^ pixels[i], 16777619); if (i % 4 === 3 && pixels[i]) opaque++; }
      result.push({ name: image.name, width: canvas.width, height: canvas.height, hash: (hash >>> 0).toString(16), opaque });
    }
    return result;
  });
  const bake = async (buttonName, count = 1) => {
    const before = await summary(); await dialog().getByRole('button', { name: buttonName, exact: true }).click();
    await page.waitForFunction(expected => window.rigby.app.doc.animations.length === expected || document.querySelector('.cta-status')?.dataset.error === 'true', before.names.length + count);
    assert.equal(await status().getAttribute('data-error'), 'false', await status().innerText());
    assert.equal((await summary()).names.length, before.names.length + count); return summary();
  };
  const hashCanvas = locator => locator.evaluate(canvas => {
    const bytes = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; let hash = 2166136261;
    for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
    return (hash >>> 0).toString(16);
  });
  const waitRender = frame => frame.locator('#cv').evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  let optimizedBefore, optimizedAfter, savedPath, savedSnapshot, savedTexture;
  try {
    await check('01 editor and toolbox lifecycle through the Scripts menu', async () => {
      await page.goto(baseURL);
      await page.waitForFunction(() => Boolean(window.rigby?.app), null, { timeout: 20_000 });
      const welcome = page.locator('.welcome .dialog-close'); await welcome.waitFor({ timeout: 15_000 }); await welcome.click();
      for (let cycle = 0; cycle < 2; cycle++) { await open(); assert.equal(await page.locator('.cta-dialog').count(), 1); await close(); }
      await open(); return { openedAndClosed: 2, openDialogs: await page.locator('.cta-dialog').count() };
    });
    await check('02 reference character creation honors mesh spacing and creates an actual textured weighted rig', async () => {
      await tab('CTA 参考角色'); await dialog().getByLabel('网格间距', { exact: true }).fill('30');
      await dialog().getByRole('button', { name: '创建 CTA 参考角色', exact: true }).click();
      await page.waitForFunction(() => window.rigby.app.doc.extra.cta?.reference?.meshOptions?.spacing === 30);
      const coarse = await summary(); assert.equal(coarse.bones, 22); assert.ok(coarse.meshVertices > 100); assert.equal(coarse.names.length, 0);
      await dialog().getByLabel('网格间距', { exact: true }).fill('24');
      await dialog().getByRole('button', { name: '创建 CTA 参考角色', exact: true }).click();
      await page.waitForFunction(() => window.rigby.app.doc.extra.cta?.reference?.meshOptions?.spacing === 24);
      const fine = await summary(); assert.notEqual(fine.meshVertices, coarse.meshVertices); assert.equal(fine.spacing, 24);
      const images = await texture(); assert.ok(images[0].opaque > 1000); assert.equal(fine.dirty, true);
      await screenshot('01-reference-created'); return { coarseVertices: coarse.meshVertices, fineVertices: fine.meshVertices, images };
    });
    await check('03 native double binding changes weights, preserves setup world vertices and creates no animation', async () => {
      await tab('当前角色工具'); const before = await summary(), rest = await poseVertices();
      await dialog().getByRole('button', { name: '生成双骨权重', exact: true }).click();
      assert.equal(await status().getAttribute('data-error'), 'false'); const after = await summary(), actual = await poseVertices();
      assert.notEqual(after.weightsHash, before.weightsHash); assert.equal(after.names.length, 0);
      assert.ok(actual.every((v, i) => Math.abs(v - rest[i]) < 1e-5));
      assert.equal(await page.evaluate(() => window.rigby.app.doc.slots[0].attachments[0].weights.every(weights => weights.length <= 2 && Math.abs(weights.reduce((sum, w) => sum + w.weight, 0) - 1) < 1e-6)), true);
      return { weightsChanged: true, setupMaxError: Math.max(...actual.map((v, i) => Math.abs(v - rest[i]))) };
    });
    await check('04 all reference effects produce native bone/deform keys and repeated baking uses unique names', async () => {
      await tab('CTA 参考角色'); await dialog().getByLabel('时长（秒）', { exact: true }).fill('.2');
      for (const label of ['FFD 呼吸', 'Smile / Blink', '视位口型', '头部角度', '精灵角度表', '弹簧惯性', '手部 IK']) await dialog().getByLabel(label, { exact: true }).check();
      const first = await bake('烘焙参考动作'); const second = await bake('烘焙参考动作');
      assert.equal(first.last.name, 'CTA walk'); assert.equal(second.last.name, 'CTA walk 2');
      assert.equal(second.last.bones.length, 22); assert.equal(second.last.deformKeys, 7);
      for (const key of ['useFFD', 'useMorph', 'useViseme', 'useAngle', 'useSpriteAngle', 'useSpring', 'useIK']) assert.equal(second.last.options[key], true, key);
      return { names: second.names, boneTracks: second.last.bones.length, deformSamples: second.last.deformKeys };
    });
    await check('05 rebinding a mesh with existing deform is rejected without changing the document or clips', async () => {
      await tab('当前角色工具'); const before = await snapshot(); await dialog().getByRole('button', { name: '生成双骨权重', exact: true }).click();
      assert.equal(await status().getAttribute('data-error'), 'true'); assert.match(await status().innerText(), /deform/i); assert.equal(await snapshot(), before);
      return { rejected: await status().innerText(), animationCount: (await summary()).names.length };
    });
    await check('06 FFD amplitude/duration and pinned vertices are observable in native animation geometry', async () => {
      const section = card('FFD / Morph / Pin'); await section.getByLabel('振幅（单位）').fill('8'); await section.getByLabel('时长（秒）').fill('.4'); await section.getByLabel('固定顶点编号').fill('0, 1');
      const before = await poseVertices(), after = await bake('烘焙网格变形'), animated = await poseVertices(after.last.name, .1);
      assert.equal(after.last.duration, .4); assert.equal(after.last.deformKeys, 13);
      for (let i = 0; i < 4; i++) assert.ok(Math.abs(animated[i] - before[i]) < 1e-5);
      assert.ok(animated.some((v, i) => i >= 4 && Math.abs(v - before[i]) > .1));
      return { name: after.last.name, duration: after.last.duration, pinnedVertices: [0, 1], samples: after.last.deformKeys };
    });
    await check('07 horizontal and vertical Morph controls produce different displacement axes', async () => {
      const section = card('FFD / Morph / Pin'); await section.getByLabel('固定顶点编号').fill(''); await section.getByLabel('振幅（单位）').fill('5');
      const baseline = await poseVertices(), clips = [];
      for (const shape of ['width', 'height']) {
        await section.getByLabel('形状').selectOption(shape); const after = await bake('烘焙网格变形'); const changed = await poseVertices(after.last.name, .1);
        let x = 0, y = 0; changed.forEach((value, i) => { if (i % 2) y = Math.max(y, Math.abs(value - baseline[i])); else x = Math.max(x, Math.abs(value - baseline[i])); });
        assert.ok(shape === 'width' ? x > 4 && y < 1e-5 : y > 4 && x < 1e-5); clips.push({ name: after.last.name, maxDx: x, maxDy: y });
      }
      return clips;
    });
    await check('08 invalid duration and pin inputs surface UI errors without leaving partial clips', async () => {
      const section = card('FFD / Morph / Pin'); const before = await snapshot(); await section.getByLabel('时长（秒）').fill('-1');
      await dialog().getByRole('button', { name: '烘焙网格变形', exact: true }).click(); assert.equal(await status().getAttribute('data-error'), 'true'); assert.equal(await snapshot(), before);
      await section.getByLabel('时长（秒）').fill('.4'); await section.getByLabel('固定顶点编号').fill('999999');
      await dialog().getByRole('button', { name: '烘焙网格变形', exact: true }).click(); assert.equal(await status().getAttribute('data-error'), 'true'); assert.equal(await snapshot(), before);
      await section.getByLabel('固定顶点编号').fill(''); return { invalidInputs: ['duration=-1', 'pin=999999'], noPartialClip: true };
    });
    await check('09 pointer-drawn paths bake different native curves for linear and quadratic easing', async () => {
      const section = card('物件路径 / 36 种缓动'); await section.getByRole('combobox', { name: /^骨骼/ }).selectOption({ label: 'spine' }); await section.getByLabel('时长（秒）').fill('.4');
      const canvas = section.locator('canvas'); await canvas.scrollIntoViewIfNeeded(); const initialHash = await hashCanvas(canvas), box = await canvas.boundingBox(); assert.ok(box);
      await page.mouse.move(box.x + box.width * .1, box.y + box.height * .7); await page.mouse.down();
      await page.mouse.move(box.x + box.width * .5, box.y + box.height * .2, { steps: 7 }); await page.mouse.move(box.x + box.width * .9, box.y + box.height * .6, { steps: 7 }); await page.mouse.up();
      assert.notEqual(await hashCanvas(canvas), initialHash);
      const clips = [];
      for (const easing of ['TT_LINEAR', 'TT_EASE_IN_QUAD']) {
        await section.getByLabel('缓动').selectOption(easing); const after = await bake('烘焙路径动画'); clips.push({ name: after.last.name, keys: after.last.bones.find(track => track.translate.length).translate });
      }
      assert.notDeepEqual(clips[0].keys[3].value, clips[1].keys[3].value); assert.deepEqual(clips[0].keys.at(-1).value, clips[1].keys.at(-1).value);
      await screenshot('02-native-tools'); return clips.map(clip => ({ name: clip.name, samples: clip.keys.length, quarter: clip.keys[3].value }));
    });
    await check('10 all three spring modes bake distinct rotation responses', async () => {
      const section = card('三种弹簧模式'); await section.getByLabel('时长（秒）').fill('.4'); await section.getByLabel('目标旋转（度）').fill('20');
      const values = [];
      for (const mode of ['0', '1', '2']) { await section.getByLabel('模式').selectOption(mode); const after = await bake('烘焙弹簧动画'); values.push(after.last.bones[0].rotate.map(key => key.value)); }
      assert.notDeepEqual(values[0], values[1]); assert.notDeepEqual(values[1], values[2]);
      return { modes: [0, 1, 2], samples: values.map(list => list.length), midRotations: values.map(list => list[6]) };
    });
    await check('11 Stretch and Squash presets expose real translate/scale tracks', async () => {
      const section = card('三种弹簧模式'), results = [];
      for (const preset of ['Stretch', 'Squash']) {
        await section.getByLabel('预设').selectOption(preset); await section.getByLabel('位移目标 X').fill('12');
        const after = await bake('烘焙弹簧动画'), track = after.last.bones[0];
        assert.ok(track.translate.some(key => Math.abs(key.value[0]) > .01));
        assert.ok(track.scale.some(key => preset === 'Stretch' ? key.value[0] > 1.01 : key.value[0] < .99));
        results.push({ preset, translation: track.translate.at(-1).value, scale: track.scale.at(-1).value });
      }
      return results;
    });
    await check('12 native key reduction lowers key count without adding a clip', async () => {
      const section = card('关键帧精简'); await section.getByLabel('允许误差').fill('.2');
      optimizedBefore = await snapshot(); const before = await summary(); await dialog().getByRole('button', { name: '精简当前动画', exact: true }).click();
      assert.equal(await status().getAttribute('data-error'), 'false'); const after = await summary(); optimizedAfter = await snapshot();
      assert.equal(after.names.length, before.names.length); assert.ok(after.last.keyCount < before.last.keyCount); assert.notEqual(optimizedAfter, optimizedBefore);
      return { before: before.last.keyCount, after: after.last.keyCount, name: after.last.name };
    });
    await check('13 project keymap Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z restore exact document snapshots', async () => {
      await close(); await page.locator('body').click({ position: { x: 800, y: 95 } });
      await page.keyboard.press('Control+z'); await assertSnapshot(optimizedBefore, 'Ctrl+Z');
      await page.keyboard.press('Control+y'); await assertSnapshot(optimizedAfter, 'Ctrl+Y');
      await page.keyboard.press('Control+z'); await assertSnapshot(optimizedBefore, 'second Ctrl+Z');
      await page.keyboard.press('Control+Shift+z'); await assertSnapshot(optimizedAfter, 'Ctrl+Shift+Z');
      await screenshot('03-native-viewport'); return { keymap: (await summary()).keymap, undoRedoExact: true };
    });
    await check('14 actual File Save downloads a .rigby project and clears dirty state', async () => {
      const pending = page.waitForEvent('download'); await page.locator('.menu-title[data-title="File"]').click(); await page.getByText(await translated('Save'), { exact: true }).click();
      const download = await pending; assert.match(download.suggestedFilename(), /\.rigby$/i);
      savedPath = path.join(outputDir, 'functional-saved.rigby'); await download.saveAs(savedPath);
      await page.waitForFunction(() => !window.rigby.app.dirty()); const bytes = await fs.readFile(savedPath); assert.equal(bytes.subarray(0, 2).toString(), 'PK'); assert.ok(bytes.length > 10_000);
      savedSnapshot = await snapshot(); savedTexture = await texture(); return { file: savedPath, bytes: bytes.length, dirty: (await summary()).dirty };
    });
    await check('15 actual file chooser reopens saved animations and PNG pixels after a dirty edit', async () => {
      await open(); await tab('当前角色工具'); const section = card('FFD / Morph / Pin'); await section.getByLabel('时长（秒）').fill('.1'); await bake('烘焙网格变形');
      assert.equal((await summary()).dirty, true); await close(); const chooserPromise = page.waitForEvent('filechooser');
      await page.locator('.menu-title[data-title="File"]').click(); await page.getByText(await translated('Open…'), { exact: true }).click(); const chooser = await chooserPromise; await chooser.setFiles(savedPath);
      await page.waitForFunction(expected => window.rigby.app.doc.toSnapshot() === expected && !window.rigby.app.dirty(), savedSnapshot);
      const reopenedTexture=await texture(),pixelDifference=await page.evaluate(()=>globalThis.__ctaTextureDifference);
      assert.deepEqual(reopenedTexture.map(({hash,...image})=>image),savedTexture.map(({hash,...image})=>image));
      assert.equal(pixelDifference.alphaMax,0);assert.equal(pixelDifference.opaqueMax,0);
      assert(pixelDifference.premulMax<=1,JSON.stringify(pixelDifference));
      await screenshot('04-reopened-project');
      return { animationCount: (await summary()).names.length, texture: reopenedTexture, pixelDifference, dirty: false, snapshotRestored: true };
    });
    await check('16 all 18 laboratory stages react to actual parameter control changes', async () => {
      await open(); await tab('18 阶段实验室'); const frame = page.frameLocator('iframe[title="CTA 全部 18 阶段交互实验室"]');
      await frame.locator('#meshStats').filter({ hasText: 'verts=' }).waitFor(); assert.equal(await frame.locator('.stage-btn').count(), 18);
      if ((await frame.locator('#btnPlay').innerText()).includes('暂停')) await frame.locator('#btnPlay').click();
      const parameters = [['maskExpand'], ['spacing'], ['radius'], ['bindPower'], ['ffdAmp'], ['smile'], ['angleDeg'], ['viseme', 'Ah'], ['ikRule'], ['optOn'], ['turnDeg'], ['fbHeight'], ['multiYaw'], ['faceValue'], ['springPreset', 'AngleLimit'], ['waveEase', 'TT_STEP'], ['layerHeadYaw'], ['vmocapCutoff']];
      const observations = [];
      for (let stage = 1; stage <= 18; stage++) {
        await frame.locator(`.stage-btn[data-id="s${stage}"]`).click(); await waitRender(frame);
        const canvas = frame.locator('#cv'), before = await hashCanvas(canvas), [parameter, selected] = parameters[stage - 1], input = frame.locator(`[data-k="${parameter}"]`), previousValue = await input.inputValue();
        if (selected) await input.selectOption(selected);
        else { await input.focus(); await input.press(previousValue === await input.getAttribute('max') ? 'Home' : 'End'); }
        assert.notEqual(await input.inputValue(), previousValue, `S${stage} must actually change its ${parameter} input`);
        await waitRender(frame); let after = await hashCanvas(canvas);
        for (let retry = 0; after === before && retry < 8; retry++) { await page.waitForTimeout(40); after = await hashCanvas(canvas); }
        assert.notEqual(after, before, `S${stage} ${parameter} must change visible canvas pixels`);
        observations.push({ stage, parameter, previousValue, value: await input.inputValue(), before, after, title: await frame.locator('#stageTitle').innerText() });
      }
      await screenshot('05-all-stages-laboratory'); return observations;
    });
    await check('17 laboratory Pin click, IK target dragging, path recording, pause and reset are interactive', async () => {
      const frame = page.frameLocator('iframe[title="CTA 全部 18 阶段交互实验室"]'), canvas = frame.locator('#cv');
      const coordinates = async (x, y) => { const box = await canvas.boundingBox(); return { x: box.x + x * box.width / 960, y: box.y + y * box.height / 640 }; };
      await frame.locator('.stage-btn[data-id="s4"]').click(); await waitRender(frame);
      const pinRedPixels = () => canvas.evaluate(canvas => {
        const bytes = canvas.getContext('2d').getImageData(405, 245, 50, 50).data; let count = 0;
        for (let i = 0; i < bytes.length; i += 4) if (bytes[i] > 200 && bytes[i + 1] < 130 && bytes[i + 2] < 130) count++;
        return count;
      });
      const pinPoint = await coordinates(430, 270), pinBefore = await pinRedPixels(); await page.mouse.click(pinPoint.x, pinPoint.y); await waitRender(frame);
      const pinAfter = await pinRedPixels(); assert.ok(pinAfter > pinBefore + 12, `Pin must draw its red circle/cross near the clicked vertex: ${pinBefore} -> ${pinAfter}`);
      await page.mouse.click(pinPoint.x, pinPoint.y); await waitRender(frame); const pinReleased = await pinRedPixels(); assert.ok(pinReleased < pinAfter - 12, 'Clicking again must release the visible Pin marker');
      await frame.locator('.stage-btn[data-id="s9"]').click(); await waitRender(frame);
      const ikBefore = await canvas.evaluate(() => ({ ...window.CTA.stages.IK_STATE.targetL }));
      const from = await coordinates(ikBefore.x, ikBefore.y), to = await coordinates(250, 275);
      await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 6 }); await page.mouse.up();
      const ikAfter = await canvas.evaluate(() => ({ ...window.CTA.stages.IK_STATE.targetL }));
      const box = await canvas.boundingBox();
      assert.ok(Math.abs(ikAfter.x - 250) < 960 / box.width * 1.5 && Math.abs(ikAfter.y - 275) < 640 / box.height * 1.5,
        `IK pointer did not reach the expected canvas coordinates: ${JSON.stringify(ikAfter)}`);
      await frame.locator('.stage-btn[data-id="s16"]').click(); await waitRender(frame);
      const a = await coordinates(120, 270), b = await coordinates(360, 180), c = await coordinates(700, 310);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.move(c.x, c.y, { steps: 5 }); await page.mouse.up();
      const recorded = await canvas.evaluate(() => window.CTA.stages.WAVE_STATE.driver.points.length); assert.ok(recorded >= 3);
      if (!(await frame.locator('#btnPlay').innerText()).includes('暂停')) await frame.locator('#btnPlay').click();
      await page.waitForTimeout(150); const playingHash = await hashCanvas(canvas); await page.waitForTimeout(180); assert.notEqual(await hashCanvas(canvas), playingHash);
      await frame.locator('#btnPlay').click(); await waitRender(frame); const pausedHash = await hashCanvas(canvas); await page.waitForTimeout(120); assert.equal(await hashCanvas(canvas), pausedHash);
      await frame.locator('#btnReset').click(); await waitRender(frame); assert.equal(await canvas.evaluate(() => window.CTA.stages.WAVE_STATE.driver), null);
      return { pinMarkerRedPixels: { before: pinBefore, pinned: pinAfter, released: pinReleased }, ikBefore, ikAfter, recordedPoints: recorded, pauseStable: true, resetClearedPath: true };
    });
    await check('18 browser reports no application script or unapproved console errors', async () => {
      assert.deepEqual(report.errors, []); return { pageAndConsoleErrors: 0, ignored: report.ignoredConsoleErrors };
    });
    report.status = 'passed'; await saveReport(); console.log(`PASS ${report.cases.length} functional cases; report=${path.join(outputDir, 'functional-report.json')}`);
    return report;
  } catch (error) {
    report.status = 'failed'; await saveReport(); throw error;
  }
}
