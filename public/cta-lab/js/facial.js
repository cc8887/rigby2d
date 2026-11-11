/* S14: all 42 FaceGroup maps, 84 FaceProfile maps and 198 FacialDeform blocks.
 * Channel values stay in source percent units. Four nonnegative input weights
 * use L1 normalization when their sum exceeds one (demo blending policy).
 * Deform positions/scales interpolate piecewise from Def; quaternion interiors
 * use shortest-hemisphere normalized lerp. Literal endpoints are returned intact.
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math, D = NS.evidence.facial.files;
  const directions = ["X+", "X-", "Y+", "Y-"];
  const channels = [36, 12].flatMap((n, kind) => Array.from({ length: n }, (_, i) => (kind ? "bone_" : "morph_") + String(i + 1).padStart(2, "0")));
  const maps = {};
  for (const [file, data] of Object.entries(D)) {
    if (!file.startsWith("FaceGroup/") && !file.startsWith("FaceProfile/")) continue;
    maps[file.toLowerCase()] = Object.fromEntries(directions.map(dir => {
      const section = data[dir] || data[dir + "_"];
      if (!section) throw new Error("Missing facial direction " + file + " " + dir);
      return [dir, Object.fromEntries(Object.entries(section).map(([k, v]) => [k.toLowerCase(), Number(v)]))];
    }));
  }
  const controls = D["FacialDeform.ini"].controls;
  const morpher = D["FacialMorpherAni.ini"];
  const poseNames = morpher ? Object.keys(morpher.poses) : [];
  function poses() { return poseNames.slice(); }
  function poseEntry(name) {
    if (!morpher) throw new Error("FacialMorpherAni.ini evidence missing");
    const entry = morpher.poses[name];
    if (!entry) throw new RangeError("Unknown FacialMorpherAni pose: " + name);
    return entry;
  }
  function groupNames(mode) {
    const prefix = "facegroup/" + (mode || "KeyEdit").toLowerCase() + "/";
    return Object.keys(maps).filter(p => p.startsWith(prefix)).map(p => p.slice(prefix.length, -4));
  }
  const profiles = Object.keys(D).filter(p => p.startsWith("FaceProfile/")).map(p => p.slice("FaceProfile/".length, -4));
  function channelMix(inputs, options) {
    inputs = inputs || {}; options = options || inputs;
    const file = options.profile ? "FaceProfile/" + options.profile.replace(/\.ini$/i, "") + ".ini" :
      "FaceGroup/" + (options.mode || "KeyEdit") + "/" + (options.group || "mouth") + ".ini";
    const map = maps[file.toLowerCase()];
    if (!map) throw new RangeError("Unknown facial calibration: " + file);
    for (const axis of ["x", "y"]) if (inputs[axis] != null && !Number.isFinite(inputs[axis])) throw new TypeError("Finite facial axes required");
    const xy = { "X+": Math.max(0, inputs.x || 0), "X-": Math.max(0, -(inputs.x || 0)), "Y+": Math.max(0, inputs.y || 0), "Y-": Math.max(0, -(inputs.y || 0)) };
    const weights = {};
    for (const dir of directions) {
      const v = inputs[dir] == null ? xy[dir] : inputs[dir];
      if (!Number.isFinite(v)) throw new TypeError("Finite facial weights required");
      weights[dir] = M.clamp(v, 0, 1);
    }
    const normalization = Math.max(1, Object.values(weights).reduce((a, b) => a + b, 0));
    for (const dir of directions) weights[dir] /= normalization;
    const output = Object.fromEntries(channels.map(ch => [ch, directions.reduce((sum, dir) => sum + weights[dir] * (map[dir][ch] || 0), 0)]));
    return { channels: output, morph: Object.fromEntries(channels.slice(0, 36).map(k => [k, output[k]])),
      bone: Object.fromEntries(channels.slice(36).map(k => [k, output[k]])), weights, normalization, source: file };
  }
  function applyDeform(id, value) {
    if (!controls[id]) throw new RangeError("Unknown FacialDeform control: " + id);
    if (!Number.isFinite(value)) throw new TypeError("Finite deformation value required");
    const v = M.clamp(value, -100, 100), nodes = {};
    for (const [name, endpoints] of Object.entries(controls[id])) {
      const def = endpoints.Def, end = endpoints[v < 0 ? "Min" : "Max"];
      const u = Math.abs(v) / Math.abs(end.value);
      const exact = u === 0 ? def : u === 1 ? end : null;
      if (exact) { nodes[name] = { position: exact.position.slice(), rotation: exact.rotation.slice(), scale: exact.scale.slice() }; continue; }
      const dot = def.rotation.reduce((s, q, i) => s + q * end.rotation[i], 0);
      const q = def.rotation.map((a, i) => M.lerp(a, (dot < 0 ? -1 : 1) * end.rotation[i], u));
      const len = Math.hypot(...q);
      nodes[name] = { position: def.position.map((a, i) => M.lerp(a, end.position[i], u)),
        rotation: q.map(a => a / len), scale: def.scale.map((a, i) => M.lerp(a, end.scale[i], u)) };
    }
    return { id, value: v, nodes };
  }
  NS.facial = { channelMix, applyDeform, groupNames, profiles, directions, channels, controlNames: Object.keys(controls),
    controls, endpointBlocks: D["FacialDeform.ini"].blocks, poses, poseEntry, poseCount: morpher ? morpher.poseCount : 0,
    morpherNodeCount: morpher ? morpher.nodeCount : 0, morpherBlocks: morpher ? morpher.poseCount : 0 };
})(window.CTA);
