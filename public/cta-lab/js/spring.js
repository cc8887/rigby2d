/* S15: three spring modes and seven chain distributions from Spring/Setting.ini.
 * Engine integrator/UI conversion are not disclosed. Reconstruction: analytic
 * damped-oscillator substeps, Hz -> radians/sec, preset speed/damping relative
 * to Default.json, gravity in model units/sec²; a positive scalar points along
 * negative Y, while a vector is used directly in model coordinates.
 * The two positive angle limits are interpreted as opposite signed magnitudes.
 * FIXED_STEP is a numerical-demo choice, not an installed CTA parameter.
 * CollisionRadius is reported for drawing only; no collision solver is implied.
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math, D = NS.evidence.spring.files, setting = D["Spring/Setting.ini"];
  const DEFAULT = setting.Preset_Default, FIXED_STEP = 1 / 120;
  const presets = Object.fromEntries(Object.entries(D).filter(([k]) => k.endsWith(".json")).map(([k, v]) => [k.slice(7, -5), v]));
  const curves = ["Constant One", "Constant Half", "Constant Zero", "Root One Tail Half", "Root One Tail Zero", "Root Half Tail One", "Root Zero Tail One"];
  function curveDist(k, mode) {
    if (!Number.isFinite(k)) throw new TypeError("Finite chain coordinate required");
    const u = M.clamp(k, 0, 1);
    const values = [1, 0.5, 0, 1 - u / 2, 1 - u, (1 + u) / 2, u];
    if (!Number.isInteger(mode) || mode < 0 || mode >= curves.length) throw new RangeError("Unknown chain curve");
    return values[mode];
  }
  function createChain(lengths) {
    if (!lengths.length || !lengths.every(x => Number.isFinite(x) && x > 0)) throw new RangeError("Positive chain lengths required");
    return { nodes: lengths.map((length, i) => ({ length, restAngle: i ? 0 : Math.PI / 2, rotation: 0, velocity: 0,
      offset: { x: 0, y: 0 }, offsetVelocity: { x: 0, y: 0 }, scale: 1, scaleVelocity: 0 })), accumulator: 0, time: 0, positions: [], steps: 0 };
  }
  // Exact solution over one fixed substep, including critical/over damping.
  function oscillator(x, v, target, omega, decay, h) {
    const y = x - target, disc = omega * omega - decay * decay;
    if (Math.abs(disc) < 1e-12) {
      const b = v + decay * y, e = Math.exp(-decay * h);
      return [target + (y + b * h) * e, (v - decay * b * h) * e];
    }
    if (disc > 0) {
      const w = Math.sqrt(disc), s = Math.sin(w * h), c = Math.cos(w * h), b = (v + decay * y) / w, e = Math.exp(-decay * h);
      return [target + e * (y * c + b * s), e * (v * c - (decay * b + w * y) * s)];
    }
    const w = Math.sqrt(-disc), r1 = -decay + w, r2 = -decay - w;
    const a = (v - r2 * y) / (r1 - r2), b = y - a, e1 = Math.exp(r1 * h), e2 = Math.exp(r2 * h);
    return [target + a * e1 + b * e2, a * r1 * e1 + b * r2 * e2];
  }
  function simulate(params, chain, dt) {
    const p = params || {};
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError("Nonnegative finite dt required");
    if (!chain || !chain.nodes || !chain.nodes.length) throw new TypeError("createChain state required");
    const base = presets[p.preset || "Default"];
    if (!base) throw new RangeError("Unknown spring preset");
    const cfg = Object.assign({}, base, p);
    const mode = p.mode == null ? Number(setting.Rotation.Mode) : Number(p.mode);
    if (![0, 1, 2].includes(mode)) throw new RangeError("Unknown spring mode");
    const frequency = p.frequency == null ? Number(DEFAULT.Rotation_OscillationFrequency) * cfg.speed / presets.Default.speed : p.frequency;
    const halfLife = p.halfLife == null ? Number(DEFAULT.Rotation_OscillationHalfLife) : p.halfLife;
    const expHalfLife = p.exponentialHalfLife == null ? Number(DEFAULT.Rotation_ExponentialHalfLife) : p.exponentialHalfLife;
    const ratio = p.dampingRatio == null ? Number(DEFAULT.Rotation_OscillationDampingRatio) : p.dampingRatio;
    if (![frequency, halfLife, expHalfLife, ratio, cfg.damping].every(Number.isFinite) || frequency <= 0 || halfLife <= 0 || expHalfLife <= 0 || ratio < 0 || cfg.damping < 0) throw new RangeError("Invalid spring parameters");
    const damping = cfg.damping / presets.Default.damping;
    const decay = mode === 2 ? ratio * M.TAU * frequency * damping : Math.LN2 / (mode === 0 ? expHalfLife : halfLife) * damping;
    const squaredFrequency = Math.pow(M.TAU * frequency, 2);
    if (!(squaredFrequency > 0) || !Number.isFinite(squaredFrequency) || !Number.isFinite(decay * decay)) throw new RangeError("Spring coefficients exceed the representable numeric domain");
    const poseCurve = p.poseCurve == null ? Number(setting.ChainSetting.Root_PoseStiffness_CurveType) : Number(p.poseCurve);
    const lengthCurve = p.lengthCurve == null ? Number(setting.ChainSetting.Root_LengthStiffness_CurveType) : Number(p.lengthCurve);
    const blendCurve = p.blendCurve == null ? Number(setting.ChainSetting.Root_AnimationBlend_CurveType) : Number(p.blendCurve);
    for (const curve of [poseCurve, lengthCurve, blendCurve]) curveDist(0, curve);
    const gravity = typeof cfg.gravity === "number" ? { x: 0, y: -cfg.gravity } : cfg.gravity;
    if (!gravity || !Number.isFinite(gravity.x) || !Number.isFinite(gravity.y)) throw new TypeError("Finite gravity required");
    for (const key of ["maxAngleLimit", "minAngleLimit", "lengthStretchRatio", "lengthSquashRatio"]) if (!Number.isFinite(cfg[key]) || cfg[key] < 0) throw new RangeError("Invalid limit " + key);
    const anchor = p.anchor || { x: 0, y: 0 };
    const target = p.targetRotation == null ? 0 : p.targetRotation;
    const targetOffset = p.targetOffset || { x: 0, y: 0 };
    if (![anchor.x, anchor.y, targetOffset.x, targetOffset.y, p.targetScale == null ? 1 : p.targetScale].every(Number.isFinite) ||
        !(Array.isArray(target) ? Array.from(target).every(Number.isFinite) : Number.isFinite(target))) throw new TypeError("Finite spring anchor, targets and scale required");
    const targetRotation = i => Array.isArray(target) ? target[i] == null ? 0 : target[i] : target;
    function advance(x, v, target, stiffness) {
      if (mode === 0) {
        const q = target + (x - target) * Math.exp(-decay * stiffness * FIXED_STEP);
        return [q, -decay * stiffness * (q - target)];
      }
      return oscillator(x, v, target, M.TAU * frequency * Math.sqrt(stiffness), decay, FIXED_STEP);
    }
    chain.accumulator += dt;
    const steps = Math.floor((chain.accumulator + 1e-12) / FIXED_STEP);
    for (let step = 0; step < steps; step++) {
      let parentAngle = 0;
      chain.nodes.forEach((n, i) => {
        const k = chain.nodes.length === 1 ? 0 : i / (chain.nodes.length - 1);
        const stiffness = curveDist(k, poseCurve), lenStiffness = curveDist(k, lengthCurve);
        const rest = parentAngle + n.restAngle;
        const torque = (Math.cos(rest) * gravity.y - Math.sin(rest) * gravity.x) / n.length;
        const omega2 = Math.pow(M.TAU * frequency, 2);
        const target = targetRotation(i) + torque / omega2;
        if (cfg.rotate) {
          [n.rotation, n.velocity] = advance(n.rotation, n.velocity, target, stiffness);
          const limited = M.clamp(n.rotation, -cfg.minAngleLimit * Math.PI / 180, cfg.maxAngleLimit * Math.PI / 180);
          if (limited !== n.rotation) n.velocity = 0;
          n.rotation = limited;
        } else { n.rotation = 0; n.velocity = 0; }
        if (cfg.translate) {
          const targetOffset = p.targetOffset || { x: 0, y: 0 };
          for (const axis of ["x", "y"]) [n.offset[axis], n.offsetVelocity[axis]] = advance(n.offset[axis], n.offsetVelocity[axis], targetOffset[axis] + gravity[axis] / omega2, stiffness);
          [n.scale, n.scaleVelocity] = advance(n.scale, n.scaleVelocity, p.targetScale == null ? 1 : p.targetScale, lenStiffness);
          const limited = M.clamp(n.scale, Math.max(0, 1 - cfg.lengthSquashRatio / 100), 1 + cfg.lengthStretchRatio / 100);
          if (limited !== n.scale) n.scaleVelocity = 0;
          n.scale = limited;
        } else { n.offset.x = n.offset.y = n.offsetVelocity.x = n.offsetVelocity.y = 0; n.scale = 1; n.scaleVelocity = 0; }
        parentAngle = rest + n.rotation;
      });
    }
    chain.accumulator = Math.max(0, chain.accumulator - steps * FIXED_STEP);
    chain.steps += steps; chain.time = chain.steps * FIXED_STEP;
    const positions = [{ x: anchor.x, y: anchor.y }]; let angle = 0;
    chain.nodes.forEach((n, i) => {
      const k = chain.nodes.length === 1 ? 0 : i / (chain.nodes.length - 1), prev = positions[i];
      const blend = curveDist(k, blendCurve);
      angle += n.restAngle + M.lerp(n.rotation, targetRotation(i), blend);
      positions.push({ x: prev.x + Math.cos(angle) * n.length * n.scale + n.offset.x,
        y: prev.y + Math.sin(angle) * n.length * n.scale + n.offset.y });
    });
    chain.positions = positions;
    chain.collisionRadius = Number(setting.ChainSetting.Root_CollisionRadius);
    return chain;
  }
  NS.spring = { simulate, createChain, curveDist, curves, presets, settings: setting, FIXED_STEP };
})(window.CTA);
