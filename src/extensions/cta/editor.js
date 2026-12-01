// SPDX-License-Identifier: MIT OR Apache-2.0
// Keep authoring code lazy, including when commands are indexed for command search.
import { t, tn } from '../../editor/i18n.js';

const titles = {
  toolbox: tn('CTA tools'), reference: tn('Reference character'), video: tn('Video motion capture'),
  mocap: tn('Import 3D motion capture'), calibration: tn('Character calibration'), layers: tn('Layer rules'),
  bind: tn('Bind with two influences'), deform: tn('Bake mesh deformation'), path: tn('Draw a motion path'),
  spring: tn('Bake spring motion'), optimize: tn('Reduce keyframes'),
};

export function ctaCommand(app, tool, target) {
  const disabled = (app.doc.scene && !['toolbox', 'reference'].includes(tool))
    || (tool === 'optimize' && !app.currentAnimation());
  return {
    label: t(titles[tool]) + '…',
    disabled: !!disabled,
    action: () => import('./workspace.js')
      .then(({ openCTAWorkspace }) => openCTAWorkspace(app, { tool, title: t(titles[tool]), target }))
      .catch(error => app.setStatus(error.message)),
  };
}
