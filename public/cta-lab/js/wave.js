/* S16: exact 0..35 WAVE names; INI does not disclose easing formulas.
 * Demo definitions use mathematical in/out/in-out families. Generic Ease is
 * cubic; Back is t²(2t-1); Elastic is t² cos(3π(1-t)); Bounce uses successive
 * parabolic half-height rebounds. These parameter-free definitions introduce
 * no purported CTA tuning values. They are not a recovered native solver.
 * RDP tolerance is interpreted as Threshold times the path bounding diagonal.
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math, DATA = NS.evidence.wave.files["ObjectPuppet/Setting.ini"];
  const types = DATA.enum;
  const easeList = Object.entries(types).map(([name, id]) => ({ name, id })).sort((a, b) => a.id - b.id);
  const out = fn => t => 1 - fn(1 - t);
  const inout = fn => t => t < 0.5 ? fn(2 * t) / 2 : 1 - fn(2 - 2 * t) / 2;
  const outin = fn => t => t < 0.5 ? out(fn)(2 * t) / 2 : (1 + fn(2 * t - 1)) / 2;
  const cubic = t => t * t * t;
  const functions = [t => t, t => t < 1 ? 0 : 1, out(cubic), cubic, outin(cubic), inout(cubic)];
  const sine = t => 1 - Math.cos(Math.PI * t / 2);
  functions.push(sine, out(sine), inout(sine));
  for (let power = 2; power <= 5; power++) { const fn = t => Math.pow(t, power); functions.push(fn, out(fn), inout(fn)); }
  // Endpoint-normalized natural exponential: no undocumented exponent parameter.
  const expo = t => Math.expm1(t) / Math.expm1(1);
  const circ = t => 1 - Math.sqrt(Math.max(0, 1 - t * t));
  const back = t => t * t * (2 * t - 1);
  const elastic = t => t * t * Math.cos(3 * Math.PI * (1 - t));
  function bounceOut(t) {
    // Four parabola pieces derived from rebound durations 4:4:2:1.
    const speed = 11 / 4, acceleration = speed * speed;
    if (t < 4 / 11) return acceleration * t * t;
    if (t < 8 / 11) return acceleration * Math.pow(t - 6 / 11, 2) + 3 / 4;
    if (t < 10 / 11) return acceleration * Math.pow(t - 9 / 11, 2) + 15 / 16;
    return acceleration * Math.pow(t - 21 / 22, 2) + 63 / 64;
  }
  for (const fn of [expo, circ, back, elastic, out(bounceOut)]) functions.push(fn, out(fn), inout(fn));
  function ease(type, t) {
    const numeric = typeof type === "number" || (typeof type === "string" && type.trim() !== "");
    const id = typeof type === "string" && Object.hasOwn(types, type) ? types[type] : numeric ? Number(type) : NaN;
    if (!Number.isInteger(id) || !functions[id]) throw new RangeError("Unknown WAVE transition type: " + type);
    if (!Number.isFinite(t)) throw new TypeError("Finite easing progress required");
    const u = M.clamp(t, 0, 1);
    return u === 0 ? 0 : u === 1 ? 1 : functions[id](u);
  }
  const variants = {
    semicircle: [types.TT_EASE_OUT_CIRC, types.TT_EASE_IN_CIRC, types.TT_EASE_OUT_CIRC, types.TT_EASE_IN_CIRC],
    anticipate: [types.TT_EASE_IN_BACK, types.TT_EASE_OUT_BACK, types.TT_EASE_IN_BACK, types.TT_EASE_OUT_BACK],
    overshoot: [types.TT_EASE_OUT_BACK, types.TT_EASE_IN_BACK, types.TT_EASE_OUT_BACK, types.TT_EASE_IN_BACK],
    repeat: [types.TT_LINEAR, types.TT_LINEAR, types.TT_LINEAR, types.TT_LINEAR]
  };
  function waveform(phase, params) {
    if (!Number.isFinite(phase)) throw new TypeError("Finite wave phase required");
    const p = params || {}, u = ((phase % 1) + 1) % 1, quadrant = Math.floor(u * 4), local = u * 4 - quadrant;
    const q = p.variant && p.variant !== "custom" ? variants[p.variant] : p.quadrantTypes ||
      ["First", "Second", "Third", "Forth"].map(k => Number(DATA.WAVE[k + "QuadrantTransitionType"]));
    if (!q || q.length !== 4) throw new RangeError("Four quadrant transition types required");
    const levels = [0, 1, 0, -1, 0];
    return { quadrant, local, type: q[quadrant], value: M.lerp(levels[quadrant], levels[quadrant + 1], ease(q[quadrant], local)) };
  }
  function simplifyPath(points, threshold) {
    const tolerance = threshold == null ? Number(DATA.ConvertToBezierPath.Threshold) : threshold;
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new RangeError("Nonnegative path threshold required");
    const pts = [];
    for (const p of points) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new TypeError("Finite path points required");
      if (!pts.length || M.vdist(pts[pts.length - 1], p) > 0) pts.push({ x: p.x, y: p.y });
    }
    if (pts.length <= 2) return pts;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const eps = tolerance * Math.hypot(x1 - x0, y1 - y0);
    const keep = new Set([0, pts.length - 1]), stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [first, last] = stack.pop(); let max = eps, chosen = -1;
      const a = pts[first], b = pts[last], dx = b.x - a.x, dy = b.y - a.y;
      const squared = dx * dx + dy * dy, length = Math.hypot(dx, dy);
      for (let i = first + 1; i < last; i++) {
        const p = pts[i], px = p.x - a.x, py = p.y - a.y, dot = px * dx + py * dy;
        const distance = !length || dot <= 0 ? Math.hypot(px, py) : dot >= squared ? Math.hypot(p.x - b.x, p.y - b.y) : Math.abs(px * dy - py * dx) / length;
        if (distance > max) { max = distance; chosen = i; }
      }
      if (chosen >= 0) { keep.add(chosen); stack.push([first, chosen], [chosen, last]); }
    }
    return [...keep].sort((a, b) => a - b).map(i => pts[i]);
  }
  function samplePath(points, progress) {
    if (!Array.isArray(points) || !points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) throw new TypeError("Finite path points required");
    if (!Number.isFinite(progress)) throw new TypeError("Finite path progress required");
    if (!points.length) return null;
    if (points.length === 1) return { x: points[0].x, y: points[0].y };
    const lengths = points.slice(1).map((p, i) => M.vdist(points[i], p)), total = lengths.reduce((a, b) => a + b, 0);
    if (total === 0) return { x: points[0].x, y: points[0].y };
    // Overshooting eases extrapolate along the last nonzero segment even when
    // recording leaves repeated terminal points in this public API's input.
    let last = lengths.length - 1;
    while (lengths[last] === 0) last--;
    const distance = progress * total; let start = 0;
    for (let i = 0; i < lengths.length; i++) {
      if (lengths[i] && (distance <= start + lengths[i] || i === last)) {
        const u = (distance - start) / lengths[i];
        return { x: M.lerp(points[i].x, points[i + 1].x, u), y: M.lerp(points[i].y, points[i + 1].y, u) };
      }
      start += lengths[i];
    }
    return { x: points[points.length - 1].x, y: points[points.length - 1].y };
  }
  function createDriver() { return { points: [], position: null, flipAnchor: null, flipped: false, heading: 1, angle: 0 }; }
  function pathDrive(pos, params) {
    const p = params || {}, state = p.state || createDriver();
    let position, path, progress;
    if (pos) {
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) throw new TypeError("Finite cursor required");
      if (!state.points.length || M.vdist(state.points[state.points.length - 1], pos) > 0) state.points.push({ x: pos.x, y: pos.y });
      const u = ease(p.ease == null ? types.TT_LINEAR : p.ease, p.t == null ? 1 : p.t);
      const from = state.position || pos;
      position = { x: M.lerp(from.x, pos.x, u), y: M.lerp(from.y, pos.y, u) };
      path = simplifyPath(state.points, p.threshold);
    } else {
      path = simplifyPath(p.path || state.points, p.threshold);
      let t = p.t == null ? (p.frame || 0) / Number(DATA.InputDevice.path_mode_period) : p.t;
      if (p.repeat) t = ((t % 1) + 1) % 1;
      progress = ease(p.ease == null ? types.TT_LINEAR : p.ease, t);
      if (p.reverse) progress = 1 - progress;
      position = samplePath(path, progress);
    }
    if (position) {
      const threshold = Number(p.reverse ? DATA.AutoFlip.MotionReverseThreshold : DATA.AutoFlip.Threshold);
      if (!state.flipAnchor) state.flipAnchor = { x: position.x, y: position.y };
      const dx = position.x - state.flipAnchor.x;
      if (Math.abs(dx) > threshold) { state.heading = dx < 0 ? -1 : 1; state.flipped = dx < 0; state.flipAnchor = { x: position.x, y: position.y }; }
      if (state.position && M.vdist(state.position, position) > 0) state.angle = Math.atan2(position.y - state.position.y, position.x - state.position.x);
      state.position = position;
    }
    return { position, path, progress, flipped: state.flipped, heading: state.heading, angle: state.angle, state };
  }
  NS.wave = { eases: () => easeList.map(e => Object.assign({}, e)), ease, waveform, simplifyPath, pathDrive, createDriver, samplePath, variants, types, settings: DATA };
})(window.CTA);
