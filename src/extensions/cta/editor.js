// SPDX-License-Identifier: MIT OR Apache-2.0
// Local extension seam: keep the editor's integration to one import and one menu entry.
export function ctaMenuItems(app) {
  return [{
    label: 'CTA 工具箱 / CTA Tools…',
    action: () => import('./workspace.js').then(({ openCTAWorkspace }) => openCTAWorkspace(app))
      .catch((error) => app.setStatus(`CTA: ${error.message}`)),
  }];
}
