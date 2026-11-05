/* S17: four independent 15x100 literal tables; no front/back table merging.
 * Demo conventions (not disclosed by native code): Euler Rz*Ry*Rx rotates the
 * facing normal (0,0,1); F places child in front of parent, B behind; P/C
 * selects parent/child patch. Facial '>' is front-to-back. Stable topology
 * sorting yields painter order; conflicts are surfaced, never silently lost.
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math, D = NS.evidence.layers.files;
  const tables = { base: D["OptimizeLayer.ini"], front: D["OptimizeLayerFront.ini"], back: D["OptimizeLayerBack.ini"], patch: D["OptimizePatch.ini"] };
  const facial = D["SmoothAngle/FacialSmoothAngleDataPreset.ini"];
  const partPairs = Object.keys(tables.base), angleNames = [...new Set(Object.keys(tables.base[partPairs[0]]).map(k => k.split("_")[0]))];
  const parts = NS.skin.SPRITE_ANGLE_TABLE;
  const byId = Object.fromEntries(Object.values(parts).map(p => [p.id, p.name]));
  function partId(value) {
    if (typeof value === "number" || /^\d+$/.test(String(value))) return String(value);
    if (parts[value]) return String(parts[value].id);
    const found = Object.values(parts).find(p => p.name === value);
    if (!found) throw new RangeError("Unknown sprite part: " + value);
    return String(found.id);
  }
  function euler(angle) {
    const a = typeof angle === "number" ? { y: angle } : angle || {};
    const xyz = { x: a.pitch == null ? a.x == null ? 0 : a.x : a.pitch, y: a.yaw == null ? a.y == null ? 0 : a.y : a.yaw, z: a.roll == null ? a.z == null ? 0 : a.z : a.roll };
    if (!Object.values(xyz).every(Number.isFinite)) throw new TypeError("Finite three-axis angles required");
    return xyz;
  }
  function angleClass(angle) {
    if (typeof angle === "string") {
      if (!angleNames.includes(angle)) throw new RangeError("Unknown layer angle: " + angle);
      return angle;
    }
    const a = euler(angle), x = a.x * Math.PI / 180, y = a.y * Math.PI / 180, z = a.z * Math.PI / 180;
    const nx = Math.cos(z) * Math.sin(y) * Math.cos(x) + Math.sin(z) * Math.sin(x);
    const ny = Math.sin(z) * Math.sin(y) * Math.cos(x) - Math.cos(z) * Math.sin(x);
    const nz = Math.cos(y) * Math.cos(x);
    const yaw = Math.atan2(nx, nz) * 180 / Math.PI, pitch = Math.asin(M.clamp(-ny, -1, 1)) * 180 / Math.PI;
    return NS.multiangle.classify({ x: yaw, y: pitch }).level10.name;
  }
  function lookup(partPair, angles, view) {
    const pair = Array.isArray(partPair) ? partPair.map(partId).join("_") : partPair;
    if (!tables.base[pair]) throw new RangeError("Unknown layer part pair: " + pair);
    const a = angles || {}, isPair = Array.isArray(a);
    const parent = angleClass(isPair ? a[0] : a.parent == null ? a : a.parent);
    const child = angleClass(isPair ? a[1] : a.child == null ? a : a.child);
    const key = parent + "_" + child;
    const mode = view || a.view || "base";
    if (!["base", "front", "back"].includes(mode)) throw new RangeError("Unknown layer view: " + mode);
    const [parentId, childId] = pair.split("_");
    const layer = tables[mode][pair][key], patch = tables.patch[pair][key];
    return { pair, key, parentAngle: parent, childAngle: child, index: angleNames.indexOf(parent) * angleNames.length + angleNames.indexOf(child),
      layer, patch, base: tables.base[pair][key], front: tables.front[pair][key], back: tables.back[pair][key],
      frontPart: layer === "F" ? childId : parentId, backPart: layer === "F" ? parentId : childId,
      patchPart: patch === "P" ? parentId : childId, view: mode };
  }
  function apply(headAngle, sprites) {
    const h = euler(headAngle), range = facial.HeadTurnAngleRange;
    const head = { yaw: M.clamp(h.y, Number(range.LeftMost), Number(range.RightMost)), pitch: M.clamp(h.x, Number(range.BottomMost), Number(range.TopMost)), roll: h.z };
    const replace = Object.fromEntries(Object.entries(facial.Replace).map(([k, v]) => [k.toLowerCase(), v.toLowerCase() === "true"]));
    const masks = facial.Mask.MaskedSprites.split(",");
    const canonicalName = s => s.id != null && byId[s.id] || (parts[s.name] ? parts[s.name].name : s.name);
    const result = sprites.map(s => {
      const name = canonicalName(s), transform = {};
      for (const [key, content] of Object.entries(replace)) {
        const source = content ? s.contentTransform : s.actorTransform;
        if (source && source[key] != null) transform[key] = source[key];
      }
      return Object.assign({}, s, { name, masked: masks.includes(name), mask: masks.includes(name) ? "Face" : null, transform });
    });
    const ids = new Map(), names = new Map();
    result.forEach((s, i) => {
      let id;
      try { id = partId(s.id == null ? s.name : s.id); } catch (_) { id = null; }
      if (id) { if (!ids.has(id)) ids.set(id, []); ids.get(id).push(i); }
      if (!names.has(s.name)) names.set(s.name, []); names.get(s.name).push(i);
    });
    const edges = result.map(() => new Set()), degree = result.map(() => 0);
    function edge(a, b) { if (a !== b && !edges[a].has(b)) { edges[a].add(b); degree[b]++; } }
    const rules = [], patches = [];
    for (const pair of partPairs) {
      const [parent, child] = pair.split("_");
      if (!ids.has(parent) || !ids.has(child)) continue;
      const p = result[ids.get(parent)[0]], c = result[ids.get(child)[0]];
      const rule = lookup(pair, { parent: p.angles || 0, child: c.angles || 0, view: p.view || c.view || "base" });
      const selectedPatchSprite = result[ids.get(rule.patchPart)[0]];
      rules.push(rule); patches.push({ pair, code: rule.patch, part: rule.patchPart, source: selectedPatchSprite.patch || null });
      for (const back of ids.get(rule.backPart)) for (const front of ids.get(rule.frontPart)) edge(back, front);
    }
    // Dominant head direction chooses one of the four literal layer lists.
    const horizontal = Math.abs(head.yaw) >= Math.abs(head.pitch);
    const dir = horizontal ? head.yaw < 0 ? "(-1,0)" : head.yaw > 0 ? "(1,0)" : null : head.pitch > 0 ? "(0,1)" : "(0,-1)";
    const faceOrder = dir ? facial.Layer[dir].split(">") : [];
    const visible = faceOrder.filter(n => names.has(n));
    for (let i = 1; i < visible.length; i++) for (const front of names.get(visible[i - 1])) for (const back of names.get(visible[i])) edge(back, front);
    const ordered = [], remaining = new Set(result.map((_, i) => i));
    while (remaining.size) {
      const next = [...remaining].find(i => degree[i] === 0);
      if (next == null) break;
      ordered.push(next); remaining.delete(next);
      for (const to of edges[next]) degree[to]--;
    }
    const conflicts = [...remaining].map(i => result[i].name);
    ordered.push(...remaining);
    return { sprites: ordered.map(i => result[i]), order: ordered.map(i => result[i].name), rules, patches, conflicts, headAngle: head,
      maskedSprites: masks, direction: dir, replace, replacementSource: Object.fromEntries(Object.entries(replace).map(([k, v]) => [k, v ? "content" : "actor"])) };
  }
  NS.layerorder = { lookup, apply, angleClass, angleNames, partPairs, tables, facialPreset: facial, partId };
})(window.CTA);
