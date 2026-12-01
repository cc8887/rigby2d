// SPDX-License-Identifier: MIT OR Apache-2.0
import { h } from '../../editor/widgets.js';
import { button, fieldRow, fields, section } from '../../editor/ui.js';

let nextField = 0;
export function row(label, input) {
  const [caption, value] = fieldRow(label, input);
  input.id ||= 'cta-field-' + ++nextField;
  caption.htmlFor = input.id;
  return fields(caption, value);
}

export function card(title, ...children) {
  const el = section(title, children);
  el.classList.add('cta-card');
  const heading = el.querySelector('.ui-section-title');
  heading.setAttribute('role', 'heading');
  heading.setAttribute('aria-level', '3');
  return el;
}

export function actionButton(label, onclick, { primary = false, disabled = false } = {}) {
  return button(label, { kind: primary ? 'primary' : 'secondary', onclick, disabled });
}

export function captureLayout(source, preview, mapping) {
  mapping.classList.add('cta-bone-mapping');
  return h('div', { class: 'cta-mocap-layout' }, source, preview, mapping);
}
