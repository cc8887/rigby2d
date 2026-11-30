// SPDX-License-Identifier: MIT OR Apache-2.0
// Reviewed integration changes layered over the immutable source commit. Every anchor
// must match exactly once: a changed upstream implementation requires a new review.
export const PATCH_VERSION = 2;
export const SOURCE_PATCHES = [
  {
    id: 'expose-completed-video-capture', file: 'js/app.js',
    find: `  let vmSession = null;              /* 惰性创建：非 s18 路径零开销 */`,
    replace: `  let vmSession = null;              /* 惰性创建：非 s18 路径零开销 */
  // The same-origin editor reads completed observations only on a user action.
  NS.readVideoCapture = function () {
    const state = vmSession && vmSession.getState();
    if (!state || state.phase !== "done" || !state.capture) return null;
    const { frames, times, meta } = state.capture;
    return { observations: { frames, times, meta }, cleaned: vmSession.export3D(),
      options: { mirrorX: !!P.vmocapMirror, swapLR: !!P.vmocapSwap, minCutoff: P.vmocapCutoff, beta: P.vmocapBeta } };
  };`,
  },
  {
    id: 'ffd-closed-boundary', file: 'js/skin.js',
    find: `      const u = M.clamp((p.x - b.x0) / (b.x1 - b.x0), 0, 0.9999);
      const v = M.clamp((p.y - b.y0) / (b.y1 - b.y0), 0, 0.9999);
      const c0 = Math.floor(u * L.cols), r0 = Math.floor(v * L.rows);`,
    replace: `      const u = M.clamp((p.x - b.x0) / (b.x1 - b.x0), 0, 1);
      const v = M.clamp((p.y - b.y0) / (b.y1 - b.y0), 0, 1);
      const c0 = Math.min(L.cols - 1, Math.floor(u * L.cols));
      const r0 = Math.min(L.rows - 1, Math.floor(v * L.rows));`,
  },
  {
    id: 'ik-scale-independent-reach', file: 'js/skin.js',
    find: `    const dx = T.x - S.x, dy = T.y - S.y;
    const d = Math.hypot(dx, dy) || 1e-6;
    const ux = dx / d, uy = dy / d;
    const reach = L1 + L2, minD = Math.abs(L1 - L2) + 1e-4;
    let dd = d, clamped = false, stretched = false;
    if (d > reach) {
      if (squash) stretched = true;
      else { clamped = true; dd = reach - 1e-3; }
    } else if (d < minD) { clamped = true; dd = minD; }
    const cosA = M.clamp((L1 * L1 + dd * dd - L2 * L2) / (2 * L1 * dd), -1, 1);`,
    replace: `    if (!S || !T || ![S.x, S.y, T.x, T.y, L1, L2].every(Number.isFinite) || L1 <= 0 || L2 <= 0) throw new RangeError("Finite IK points and positive bone lengths required");
    ruleDeg = ruleDeg == null ? 0 : ruleDeg;
    if (!Number.isFinite(ruleDeg) || (sideSign != null && !Number.isFinite(sideSign))) throw new TypeError("Finite IK direction required");
    const dx = T.x - S.x, dy = T.y - S.y;
    const d = Math.hypot(dx, dy), reach = L1 + L2, minD = Math.abs(L1 - L2);
    if (!Number.isFinite(d) || !Number.isFinite(reach)) throw new RangeError("IK geometry exceeds the finite domain");
    const ux = d > 0 ? dx / d : 1, uy = d > 0 ? dy / d : 0;
    const dd = M.clamp(d, minD, reach);
    const stretched = !!squash && d > reach;
    const clamped = d < minD || (!stretched && d > reach);
    // Normalize the cosine law; no absolute epsilon changes the reachable annulus.
    const size = Math.max(L1, L2, dd), a1 = L1 / size, a2 = L2 / size, distance = dd / size;
    const cosA = dd === 0 ? 0 : M.clamp((a1 * a1 + distance * distance - a2 * a2) / (2 * a1 * distance), -1, 1);`,
  },
  {
    id: 'ik-project-endpoint-on-annulus', file: 'js/skin.js',
    find: `    const hdx = T.x - E.x, hdy = T.y - E.y;
    const hLen = Math.hypot(hdx, hdy) || 1e-6;
    const H = stretched ? { x: T.x, y: T.y } : { x: E.x + L2 * hdx / hLen, y: E.y + L2 * hdy / hLen };`,
    replace: `    const H = stretched || !clamped ? { x: T.x, y: T.y } : { x: S.x + ux * dd, y: S.y + uy * dd };`,
  },
  {
    id: 'easing-reject-coerced-type', file: 'js/wave.js',
    find: `    const id = typeof type === "string" && Object.hasOwn(types, type) ? types[type] : Number(type);`,
    replace: `    const numeric = typeof type === "number" || (typeof type === "string" && type.trim() !== "");
    const id = typeof type === "string" && Object.hasOwn(types, type) ? types[type] : numeric ? Number(type) : NaN;`,
  },
  {
    id: 'rdp-exact-collinear-distance', file: 'js/wave.js',
    find: `      for (let i = first + 1; i < last; i++) { const distance = M.distToSeg(pts[i], pts[first], pts[last]).d; if (distance > max) { max = distance; chosen = i; } }`,
    replace: `      const a = pts[first], b = pts[last], dx = b.x - a.x, dy = b.y - a.y;
      const squared = dx * dx + dy * dy, length = Math.hypot(dx, dy);
      for (let i = first + 1; i < last; i++) {
        const p = pts[i], px = p.x - a.x, py = p.y - a.y, dot = px * dx + py * dy;
        const distance = !length || dot <= 0 ? Math.hypot(px, py) : dot >= squared ? Math.hypot(p.x - b.x, p.y - b.y) : Math.abs(px * dy - py * dx) / length;
        if (distance > max) { max = distance; chosen = i; }
      }`,
  },
  {
    id: 'path-finite-inputs', file: 'js/wave.js',
    find: `  function samplePath(points, progress) {
    if (!points.length) return null;`,
    replace: `  function samplePath(points, progress) {
    if (!Array.isArray(points) || !points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) throw new TypeError("Finite path points required");
    if (!Number.isFinite(progress)) throw new TypeError("Finite path progress required");
    if (!points.length) return null;`,
  },
  {
    id: 'angle-finite-id', file: 'js/multiangle.js',
    find: `    if (a && typeof a === "object") return a.id == null ? idOf(a.angle) : a.id;
    if (typeof a === "number") return a;`,
    replace: `    if (a && typeof a === "object") return a.id == null ? idOf(a.angle) : idOf(a.id);
    if (typeof a === "number") {
      if (!Number.isFinite(a)) throw new TypeError("Finite angle ID required");
      return a;
    }`,
  },
  {
    id: 'angle-reject-nan-alias', file: 'js/multiangle.js',
    find: `    const p = typeof a === "number" ? { x: a, y: 0 } : a;
    const x = p.x == null ? p.yaw || 0 : p.x, y = p.y == null ? p.pitch || 0 : p.y;`,
    replace: `    const p = typeof a === "number" ? { x: a, y: 0 } : a;
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new TypeError("An angle or yaw/pitch object is required");
    const x = p.x == null ? p.yaw == null ? 0 : p.yaw : p.x;
    const y = p.y == null ? p.pitch == null ? 0 : p.pitch : p.y;`,
  },
  {
    id: 'transition-finite-frames', file: 'js/multiangle.js',
    find: `  function transitionFrames(frames) {
    const s = transitionTables[0].setup;`,
    replace: `  function transitionFrames(frames) {
    if (!Number.isFinite(frames)) throw new TypeError("Finite transition frame count required");
    const s = transitionTables[0].setup;`,
  },
  {
    id: 'transition-finite-points', file: 'js/multiangle.js',
    find: `    if (from && from.points && to && to.points) {
      if (from.points.length !== to.points.length) throw new RangeError("FFD control counts differ");`,
    replace: `    const hasFromPoints = from && typeof from === "object" && Object.hasOwn(from, "points");
    const hasToPoints = to && typeof to === "object" && Object.hasOwn(to, "points");
    if (hasFromPoints || hasToPoints) {
      if (!hasFromPoints || !hasToPoints || !Array.isArray(from.points) || !Array.isArray(to.points)) throw new TypeError("Both FFD endpoints require point arrays");
      if (from.points.length !== to.points.length) throw new RangeError("FFD control counts differ");
      if (![...from.points, ...to.points].every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) throw new TypeError("Finite FFD points required");`,
  },
  {
    id: 'spring-reject-unrepresentable-coefficients', file: 'js/spring.js',
    find: `    const decay = mode === 2 ? ratio * M.TAU * frequency * damping : Math.LN2 / (mode === 0 ? expHalfLife : halfLife) * damping;`,
    replace: `    const decay = mode === 2 ? ratio * M.TAU * frequency * damping : Math.LN2 / (mode === 0 ? expHalfLife : halfLife) * damping;
    const squaredFrequency = Math.pow(M.TAU * frequency, 2);
    if (!(squaredFrequency > 0) || !Number.isFinite(squaredFrequency) || !Number.isFinite(decay * decay)) throw new RangeError("Spring coefficients exceed the representable numeric domain");`,
  },
  {
    id: 'spring-validate-curves-before-state-change', file: 'js/spring.js',
    find: `    const blendCurve = p.blendCurve == null ? Number(setting.ChainSetting.Root_AnimationBlend_CurveType) : Number(p.blendCurve);`,
    replace: `    const blendCurve = p.blendCurve == null ? Number(setting.ChainSetting.Root_AnimationBlend_CurveType) : Number(p.blendCurve);
    for (const curve of [poseCurve, lengthCurve, blendCurve]) curveDist(0, curve);`,
  },
  {
    id: 'spring-finite-targets-before-state-change', file: 'js/spring.js',
    find: `    const anchor = p.anchor || { x: 0, y: 0 };
    const targetRotation = i => Array.isArray(p.targetRotation) ? p.targetRotation[i] || 0 : p.targetRotation || 0;`,
    replace: `    const anchor = p.anchor || { x: 0, y: 0 };
    const target = p.targetRotation == null ? 0 : p.targetRotation;
    const targetOffset = p.targetOffset || { x: 0, y: 0 };
    if (![anchor.x, anchor.y, targetOffset.x, targetOffset.y, p.targetScale == null ? 1 : p.targetScale].every(Number.isFinite) ||
        !(Array.isArray(target) ? Array.from(target).every(Number.isFinite) : Number.isFinite(target))) throw new TypeError("Finite spring anchor, targets and scale required");
    const targetRotation = i => Array.isArray(target) ? target[i] == null ? 0 : target[i] : target;`,
  },
  {
    id: 'document-gravity-sign', file: 'js/spring.js',
    find: ` * to Default.json, gravity in model units/sec², positive gravity points up.`,
    replace: ` * to Default.json, gravity in model units/sec²; a positive scalar points along
 * negative Y, while a vector is used directly in model coordinates.`,
  },
];

export function applySourcePatches(file, bytes, patches = SOURCE_PATCHES) {
  const selected = patches.filter(patch => patch.file === file);
  if (!selected.length) return { bytes, patches: [] };
  let text = bytes.toString('utf8').replaceAll('\r\n', '\n');
  for (const patch of selected) {
    if (!patch.find || text.split(patch.find).length !== 2) throw new Error(`CTA source patch '${patch.id}' must match exactly once in ${file}; review the changed source before importing.`);
    text = text.replace(patch.find, patch.replace);
  }
  return { bytes: Buffer.from(text, 'utf8'), patches: selected.map(patch => patch.id) };
}
