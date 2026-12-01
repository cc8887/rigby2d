// SPDX-License-Identifier: MIT OR Apache-2.0
// Exercise the editor's contextual commands in English. Toolbox regressions run in Chinese.
import assert from 'node:assert/strict';
import path from 'node:path';
import { dismissEditorStartup, ROOT, withBrowser } from './cta-browser-runtime.mjs';

const outputDir = path.join(ROOT, 'test/cta-browser/reports/editor-ui');
await withBrowser({ outputDir }, async ({ page, baseURL }) => {
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const dialog = name => page.getByRole('dialog', { name, exact: true });
  const command = async name => {
    await page.keyboard.press('Control+Shift+p');
    await page.locator('.cmd-input').fill(name);
    await page.locator('.cmd-item').filter({ has: page.getByText(name, { exact: true }) }).click();
  };
  const close = () => page.keyboard.press('Escape');
  try {
    await page.goto(baseURL);
    await dismissEditorStartup(page);
    await command('Film project');
    await command('Reference character…');
    const reference = dialog('Reference character');
    await reference.getByLabel('Mesh spacing').fill('30');
    await button('Create reference character', reference).click();
    await page.waitForFunction(() => !!window.rigby.app.doc.extra.cta?.reference);
    await close();

    const slot = page.locator('.row.slot[data-slot="0"]').first();
    await slot.getByText('cta-character', { exact: true }).click();
    for (const [action, title] of [['Bind with two influences…', 'Bind with two influences'], ['Bake mesh deformation…', 'Bake mesh deformation'], ['Layer rules…', 'Layer rules']]) {
      await button(action).click();
      const panel = dialog(title);
      await panel.waitFor();
      assert.equal(await panel.getByRole('tab').count(), 0);
      if (title === 'Layer rules') assert.equal(await panel.getByLabel('Mask slot').inputValue(), 'cta-character');
      else assert.match(await panel.getByLabel('Mesh', { exact: true }).locator('option:checked').innerText(), /cta-character/);
      if (title.startsWith('Bind')) await button('Generate weights', panel).click();
      await close();
    }

    const bone = page.locator('.row[data-bone="2"]').first();
    await bone.getByText('spine', { exact: true }).click();
    for (const [action, title] of [['Bake spring motion…', 'Bake spring motion'], ['Draw a motion path…', 'Draw a motion path']]) {
      await button(action).click();
      const panel = dialog(title);
      assert.equal(await panel.getByLabel('Bone', { exact: true }).inputValue(), '2');
      if (title.startsWith('Draw')) {
        await panel.getByLabel('Duration (seconds)').fill('1');
        await page.screenshot({ path: path.join(outputDir, 'bone-motion.png') });
        await button('Bake path', panel).click();
        await page.waitForFunction(() => window.rigby.app.currentAnimation()?.name === 'CTA path');
      }
      await close();
    }
    await command('Reduce keyframes…');
    await button('Reduce current animation', dialog('Reduce keyframes')).click();
    assert.match(await dialog('Reduce keyframes').getByRole('status').innerText(), /Removed \d+ key/);
    await close();

    await page.locator('#dopesheet canvas').click({ button: 'right', position: { x: 320, y: 8 } });
    await button('Reduce keyframes…').click();
    await dialog('Reduce keyframes').waitFor();
    await close();

    await command('Themes…');
    await page.locator('.theme-card').filter({ hasText: 'Rigby Light' }).click();
    await close();
    await page.locator('.menu-title[data-title="File"]').click();
    await page.locator('.popup .submenu').filter({ has: page.getByText('Import', { exact: true }) }).hover();
    await button('Video motion capture…').click();
    const video = dialog('Video motion capture');
    await video.getByLabel('Video or pose file').setInputFiles(path.join(ROOT, 'public/cta-lab/test/fixtures/s18_landmarks_v1.json'));
    await button('Preview video motion', video).click();
    await video.getByRole('slider').fill('60');
    await page.screenshot({ path: path.join(outputDir, 'capture.png') });
    await page.setViewportSize({ width: 660, height: 760 });
    const widthFits = await video.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth);
    assert.ok(widthFits);
    await page.setViewportSize({ width: 1600, height: 1050 });
    await button('Bake video motion', video).click();
    await page.waitForFunction(() => window.rigby.app.currentAnimation()?.extra.mocap?.type === 'video-2d');
    await close();
    await command('Import 3D motion capture…');
    await dialog('Import 3D motion capture').getByLabel('Cleaned 3D motion JSON').waitFor();
    await close();

    await command('Character calibration…');
    const face = dialog('Character calibration');
    await face.getByLabel('Profile name').fill('Speech');
    await face.getByLabel('Target bone').selectOption('head');
    await button('Map facial bone', face).click();
    await face.getByLabel('Viseme').selectOption('A');
    await button('Map mouth shape', face).click();
    await face.getByLabel('Face control').fill('open');
    await button('Map loudness control', face).click();
    await face.getByLabel('Viseme').selectOption('rest');
    await face.getByLabel('Channel strength (%)').fill('0');
    await button('Map mouth shape', face).click();
    await button('Save profile', face).click();
    await page.waitForFunction(() => window.rigby.app.doc.extra.cta?.profiles?.Speech?.visemes?.rest);
    await close();

    // A minimal source skeleton with a known displacement tests the actual FreeBone ratio.
    const root = await page.evaluate(() => window.rigby.app.doc.bones[0].name);
    const source = { skeleton: { spine: '4.2' }, bones: [{ name: root }], animations: {
      stride: { bones: { [root]: { translate: [{ time: 0 }, { time: 1, x: 100, y: 0 }] } } },
    } };
    let chooser = page.waitForEvent('filechooser');
    await command('Retarget animations…');
    await (await chooser).setFiles({ name: 'source.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) });
    const retarget = dialog('Retarget from source.json');
    await retarget.getByLabel('Scale by FreeBone leg length').check();
    await retarget.getByLabel('Target template').selectOption('200001');
    await button('Retarget', retarget).click();
    await page.waitForFunction(() => window.rigby.app.currentAnimation()?.name === 'stride');
    const x = await page.evaluate(() => window.rigby.app.currentAnimation().bones[0].translate.at(-1).value[0]);
    assert.ok(Math.abs(x - 100 * 74.872253 / 70.546921) < 1e-5);

    // One second of PCM audio and two mouth cues exercise a calibrated rig with no mouth sprites.
    const wav = Buffer.alloc(44 + 16000 * 2);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    for (let i = 4000; i < 10000; i++) wav.writeInt16LE(Math.round(12000 * Math.sin(i / 8)), 44 + i * 2);
    chooser = page.waitForEvent('filechooser');
    await command('Audio…');
    await (await chooser).setFiles({ name: 'speech.wav', mimeType: 'audio/wav', buffer: wav });
    await page.waitForFunction(() => window.rigby.app.doc.audio.length > 0);
    await page.locator('.inspector-tabs').getByText('Project', { exact: true }).click();
    const mouth = dialog('Lip-sync');
    await button('Lip-sync…').click();
    assert.equal(await mouth.getByLabel('Animation target').inputValue(), 'Speech');
    await mouth.getByLabel('Timing from').selectOption('file');
    chooser = page.waitForEvent('filechooser');
    await button('Choose timing file…', mouth).click();
    const cues = { mouthCues: [{ start: 0, end: 0.5, value: 'D' }, { start: 0.5, end: 1, value: 'X' }] };
    await (await chooser).setFiles({ name: 'timing.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(cues)) });
    await button('Generate lip-sync', mouth).click();
    await mouth.waitFor({ state: 'detached' });
    const mouthKeys = () => page.evaluate(() => {
      const { doc } = window.rigby.app;
      return window.rigby.app.currentAnimation().bones.find(tr => tr.bone === doc.boneIndex('head'))?.rotate ?? [];
    });
    assert.ok((await mouthKeys()).length > 0);
    await button('Lip-sync…').click();
    await mouth.getByLabel('Timing from').selectOption('loudness');
    await button('Generate lip-sync', mouth).click();
    await mouth.waitFor({ state: 'detached' });
    assert.ok((await mouthKeys()).length > 20);
    assert.deepEqual(errors, []);
    console.log('PASS contextual editor commands, mapped lip-sync and FreeBone scaling');
  } catch (error) {
    await page.screenshot({ path: path.join(outputDir, 'failure.png') });
    console.error((await page.locator('[role=dialog]').allTextContents()).join(' ').slice(-1800));
    throw error;
  }
});
