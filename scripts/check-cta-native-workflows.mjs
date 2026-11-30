// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { dismissEditorStartup, ROOT, withBrowser } from './cta-browser-runtime.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--video')) throw new Error('Usage: node scripts/check-cta-native-workflows.mjs [--video FILE]');
const video = args[1] && path.resolve(args[1]);
const outputDir = path.join(ROOT, 'test/cta-browser/reports/native-workflows', video ? 'real-video' : 'observations');
await withBrowser({ outputDir }, async ({ page, baseURL }) => {
  const cases = [], errors = [];
  await page.addInitScript(() => Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: undefined }));
  const write = () => fs.writeFile(path.join(outputDir, 'report.json'), JSON.stringify({ cases, errors }, null, 2));
  page.on('pageerror', error => errors.push(error.message));
  const check = async (name, run) => {
    try { cases.push({ name, passed: true, details: await run() }); console.log(`PASS ${name}`); }
    catch (error) { cases.push({ name, passed: false, error: error.message }); await page.screenshot({ path: path.join(outputDir, 'failure.png') }).catch(() => {}); throw error; }
    finally { await write(); }
  };
  const dialog = page.getByRole('dialog', { name: 'CTA 工具箱', exact: true });
  const tab = name => dialog.getByRole('tab', { name, exact: true }).click();
  const click = name => dialog.getByRole('button', { name, exact: true }).click();
  const open = async () => {
    await page.locator('.menu-title[data-title="Scripts"]').click();
    await page.getByText('CTA 工具箱 / CTA Tools…', { exact: true }).click();
  };
  const good = async () => {
    const status = dialog.locator('.cta-status');
    assert.equal(await status.getAttribute('data-error'), 'false', await status.textContent());
  };
  const summary = () => page.evaluate(() => {
    const doc = window.rigby.app.doc, animation = window.rigby.app.currentAnimation();
    return { animation: animation ? { name: animation.name, bones: animation.bones.map(track => doc.bones[track.bone].name),
      deform: animation.deform.length, slots: animation.slots.length, drawOrder: animation.drawOrder.length, mocap: animation.extra.mocap } : null,
      names: doc.animations.map(a => a.name), profiles: Object.keys(doc.extra.cta?.profiles ?? {}),
      slots: doc.slots.map(s => ({ name: s.name, types: s.attachments.map(a => a.type) })) };
  });
  await page.goto(baseURL);
  await dismissEditorStartup(page);
  await open();
  await tab('CTA 参考角色');
  await dialog.getByLabel('网格间距', { exact: true }).fill('30');
  await click('创建 CTA 参考角色');
  await page.waitForFunction(() => !!window.rigby?.app.doc.extra.cta?.reference);

  await check(video ? 'real S18 video → lab capture → native animation' : '30fps observations → native animation + undo/redo', async () => {
    if (video) {
      await tab('18 阶段实验室');
      const frame = dialog.frameLocator('iframe');
      await frame.locator('.stage-btn[data-id="s18"]').click();
      await frame.locator('input[type=file]').setInputFiles(video);
      const status = frame.locator('#vmStatus');
      await status.filter({ hasText: /视频动作就绪|失败/ }).waitFor({ timeout: 120_000 });
      assert.match(await status.textContent(), /视频动作就绪/);
      await click('将实验室视频动作映射到角色');
    } else {
      await tab('视频动捕');
      const file = path.join(ROOT, 'public/cta-lab/test/fixtures/s18_landmarks_v1.json');
      await dialog.getByLabel('视频或姿态观测文件').setInputFiles(file);
    }
    const pre = await summary();
    await click('预览视频动作'); await good();
    assert.deepEqual(await summary(), pre);
    const slider = dialog.getByLabel('视频动作预览帧');
    const max = Number(await slider.getAttribute('max')); assert.ok(max > 1);
    const canvas = dialog.getByLabel('视频动作骨架预览');
    const start = await canvas.evaluate(element => element.toDataURL());
    await slider.fill(String(Math.floor(max / 2)));
    assert.notEqual(await canvas.evaluate(element => element.toDataURL()), start);
    await click('烘焙视频动作'); await good();
    const result = (await summary()).animation;
    assert.equal(result.mocap.type, 'video-2d');
    assert.equal(result.mocap.frames, max + 1);
    assert.equal(result.bones.length, 17);
    await click('关闭 CTA 工具箱');
    await page.locator('body').click({ position: { x: 800, y: 95 } });
    await page.keyboard.press('Control+z'); assert.deepEqual((await summary()).names, pre.names);
    await page.keyboard.press('Control+y'); assert.deepEqual((await summary()).names, [...pre.names, result.name]);
    return result.mocap;
  });
  if (video) {
    await open(); await tab('视频动捕');
    await check('direct video → 3D pose export → fixed-root native animation', async () => {
      const input = dialog.getByLabel('视频或姿态观测文件');
      await input.setInputFiles(video);
      const exportButton = dialog.getByRole('button', { name: '下载清理后的 3D 姿态' });
      await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).find(button => button.textContent === '下载清理后的 3D 姿态')?.disabled, null, { timeout: 120_000 });
      await click('预览视频动作'); await good();
      const download = page.waitForEvent('download'); await exportButton.click();
      const file = path.join(outputDir, 'video.cleaned3d.json'); await (await download).saveAs(file);
      await input.setInputFiles(file);
      await click('预览视频动作'); await good();
      await click('烘焙视频动作'); await good();
      const translations = await page.evaluate(() => window.rigby.app.currentAnimation().bones.flatMap(track => track.translate.map(key => key.value)));
      assert.ok(translations.length && translations.every(point => point.every(value => value === 0)));
      return { frames: translations.length };
    });
    assert.deepEqual(errors, []);
    return;
  }

  await open();
  await tab('当前角色工具');
  await dialog.getByRole('combobox', { name: '链末骨骼', exact: true }).selectOption({ label: 'shankL' });
  await check('multi-bone spring chain', async () => {
    const card = dialog.locator('.cta-card').filter({ has: page.getByRole('heading', { name: '三种弹簧模式' }) });
    await card.getByRole('combobox', { name: /^骨骼/ }).selectOption({ label: 'thighL' });
    await card.getByRole('combobox', { name: /^姿态刚度分布/ }).selectOption({ label: 'Root One Tail Half' });
    await card.getByLabel('时长（秒）', { exact: true }).fill('.2');
    await click('烘焙弹簧动画'); await good();
    const result = (await summary()).animation;
    assert.deepEqual(result.bones, ['thighL', 'shankL']);
    return result;
  });
  await tab('视角 / 面部 / 图层');
  await check('view and face calibration saved and baked through UI', async () => {
    const profile = { version: 1, views: { C0: { 'cta-character': 'cta-character' }, C45: { 'cta-character': null } },
      bones: { bone_07: { bone: 'head', rotate: 45 } } };
    await dialog.getByLabel('角色配置 JSON').fill(JSON.stringify(profile));
    await click('保存角色配置'); await good();
    assert.deepEqual((await summary()).profiles, ['角色标定']);
    await click('烘焙视角附件'); await good(); assert.equal((await summary()).animation.slots, 1);
    await click('烘焙面部动作'); await good(); assert.deepEqual((await summary()).animation.bones, ['head']);
    return summary();
  });
  await check('native cross-view deform, draw order and clipping controls', async () => {
    const points = x => Array.from({ length: 4 }, () => ({ x, y: 0 }));
    await dialog.getByLabel('跨视角 FFD JSON').fill(JSON.stringify({ slot: 'cta-character', attachment: 'cta-character',
      from: { angle: 'C0', points: points(0) }, to: { angle: 'C45', points: points(5) },
      lattice: { cols: 1, rows: 1, box: { x0: -100, y0: -20, x1: 100, y1: 420 } } }));
    await click('烘焙跨视角 FFD'); await good(); assert.equal((await summary()).animation.deform, 1);
    await dialog.getByLabel('图层规则 JSON').fill(JSON.stringify({ parts: { 'cta-character': 'UpperTorso' }, frames: [{ time: 0 }, { time: 1, yaw: 30 }] }));
    await click('烘焙图层顺序'); await good(); assert.equal((await summary()).animation.drawOrder, 2);
    await click('创建原生遮罩'); await good(); assert.ok((await summary()).slots[0].types.includes('clipping'));
    return summary();
  });
  await check('save and reopen native clips, mask and calibration', async () => {
    await click('关闭 CTA 工具箱');
    const snapshot = () => page.evaluate(() => window.rigby.app.doc.toSnapshot());
    const expected = JSON.parse(await snapshot());
    const translation = label => page.evaluate(async label => (await import('/src/editor/i18n.js')).t(label), label);
    const download = page.waitForEvent('download');
    await page.locator('.menu-title[data-title="File"]').click();
    await page.getByText(await translation('Save'), { exact: true }).click();
    const saved = path.join(outputDir, 'native-workflows.rigby');
    await (await download).saveAs(saved);
    await page.waitForFunction(() => !window.rigby.app.dirty());
    await open(); await tab('当前角色工具'); await click('烘焙弹簧动画'); await good();
    await click('关闭 CTA 工具箱');
    assert.equal((await summary()).names.length, expected.animations.length + 1);
    const discard = response => response.accept();
    page.once('dialog', discard);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.menu-title[data-title="File"]').click();
    await page.getByText(await translation('Open…'), { exact: true }).click();
    await (await chooser).setFiles(saved);
    await page.waitForFunction(() => !window.rigby.app.dirty());
    page.off('dialog', discard);
    assert.deepEqual(JSON.parse(await snapshot()), expected);
    return { file: saved, animations: expected.animations.length };
  });
  assert.deepEqual(errors, []);
});
