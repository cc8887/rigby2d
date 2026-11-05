/* S13: literal replacement grids + directed transition parameters.
 * INIs describe data, not a solver. Demo conventions: input x/y is yaw/pitch
 * in DefaultAngleMappingTable coordinates; negating both addresses ReplaceMap.
 * Hold expands each old grid cell by SwitchHold_Angle. FFD uses an endpoint-
 * preserving polynomial envelope; direction enums are interpreted as 2D axes.
 * These formulas are reconstructions, not recovered native implementation.
 */
window.CTA = window.CTA || {};
(function (NS) {
  "use strict";
  const M = NS.math, D = NS.evidence.multiangle.files;
  const REPLACE = D["MultiAngle/ReplaceMap.ini"], SETUP = REPLACE.Setup;
  const wrap = a => ((a % 360) + 360) % 360;
  const numbers = s => s.split(",").map(Number);
  const classes = [0, 1, 2].map(i => {
    const c = REPLACE["Class" + i];
    return Array.from({ length: Number(c.UnitCount) }, (_, j) => ({
      id: Number(c["UnitID" + j]), name: c["UnitImage" + j].replace(/\.png$/i, ""),
      cells: c["UnitChildID" + j].split(";").map(numbers)
    }));
  });
  const definitions = D["MultiAngle/AngleDef.ini"].Angle;
  const names = Object.keys(definitions);
  const idOf = a => {
    if (a && typeof a === "object") return a.id == null ? idOf(a.angle) : idOf(a.id);
    if (typeof a === "number") {
      if (!Number.isFinite(a)) throw new TypeError("Finite angle ID required");
      return a;
    }
    const unit = classes[0].find(u => u.name === a);
    if (!unit) throw new RangeError("Unknown angle: " + a);
    return unit.id;
  };
  function input(a) {
    const p = typeof a === "number" ? { x: a, y: 0 } : a;
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new TypeError("An angle or yaw/pitch object is required");
    const x = p.x == null ? p.yaw == null ? 0 : p.yaw : p.x;
    const y = p.y == null ? p.pitch == null ? 0 : p.pitch : p.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Finite yaw/pitch required");
    const part = String(p.part == null ? 0 : p.part);
    if (!REPLACE[part]) throw new RangeError("Unknown replacement part: " + part);
    return { x: wrap(x), y: wrap(y), part };
  }
  function bins(p) {
    const table = REPLACE[p.part];
    const find = (axis, a) => {
      for (let i = 0; i < 16; i++) {
        const b = numbers(table[axis + i]);
        if (a >= b[0] && a < b[1]) return i;
      }
      throw new RangeError("Angle outside replacement domain");
    };
    return [find("Vert", wrap(-p.y)), find("Hori", wrap(-p.x))];
  }
  function classify(angle) {
    const p = input(angle), cell = bins(p);
    const levels = classes.map(c => c.find(u => u.cells.some(b => b[0] === cell[0] && b[1] === cell[1])));
    if (levels.some(u => !u)) throw new RangeError("Unmapped replacement cell");
    return { id: levels[0].id, name: levels[0].name, level26: levels[0], level10: levels[1], level6: levels[2], input: p, cell, held: false };
  }
  function hold(current, target) {
    const next = classify(target);
    if (current == null) return next;
    const unit = classes[0].find(u => u.id === idOf(current));
    if (!unit) throw new RangeError("Unknown current angle");
    if (unit.id === next.id) return next;
    const table = REPLACE[next.input.part];
    const margin = M.clamp(Number(SETUP.SwitchHold_Angle), Number(SETUP.SwitchHold_Min_Angle), Number(SETUP.SwitchHold_Max_Angle));
    const expanded = (a, b) => [a, a - 360, a + 360].some(v => v >= b[0] - margin && v < b[1] + margin);
    const held = unit.cells.some(c => expanded(wrap(-next.input.y), numbers(table["Vert" + c[0]])) && expanded(wrap(-next.input.x), numbers(table["Hori" + c[1]])));
    if (!held) return next;
    // Recover all three levels from one cell of the held unit, not the new cell.
    const levels = classes.map(c => c.find(u => u.cells.some(b => b[0] === unit.cells[0][0] && b[1] === unit.cells[0][1])));
    return { id: unit.id, name: unit.name, level26: unit, level10: levels[1], level6: levels[2], input: next.input, cell: unit.cells[0].slice(), held: true };
  }
  const transitionTables = ["SmoothFFDMap.ini", "SmoothFFDFootMap.ini"].map(file => {
    const raw = D["MultiAngle/" + file];
    return { setup: raw.Setup, pairs: Array.from({ length: Number(raw.Setup.UnitCount) }, (_, i) => Object.fromEntries(Object.entries(raw[i]).map(([k, v]) => [k, Number(v)]))) };
  });
  function transitionFrames(frames) {
    if (!Number.isFinite(frames)) throw new TypeError("Finite transition frame count required");
    const s = transitionTables[0].setup;
    return M.clamp(frames, Number(s.MinSpaceFrame), Number(s.MaxSpaceFrame));
  }
  function smoothFFD(from, to, t, part) {
    if (!Number.isFinite(t)) throw new TypeError("Finite transition progress required");
    const table = transitionTables[/foot/i.test(part || "") ? 1 : 0];
    const f = idOf(from), toId = idOf(to), u = M.clamp(t, 0, 1);
    const pair = table.pairs.find(p => p.PreAngleID === f && p.CurAngleID === toId);
    const result = { from: f, to: toId, t: u, supported: !!pair, smoothStrength: pair ? pair.SmoothStrength : 0,
      squashStrength: pair ? pair.SquashStrength : 0, smoothDirection: pair ? pair.SmoothDirection : null,
      adjustDirection: pair ? pair.AdjustDirection : null, keyProportion: Number(table.setup.KeyProportion) };
    const hasFromPoints = from && typeof from === "object" && Object.hasOwn(from, "points");
    const hasToPoints = to && typeof to === "object" && Object.hasOwn(to, "points");
    if (hasFromPoints || hasToPoints) {
      if (!hasFromPoints || !hasToPoints || !Array.isArray(from.points) || !Array.isArray(to.points)) throw new TypeError("Both FFD endpoints require point arrays");
      if (from.points.length !== to.points.length) throw new RangeError("FFD control counts differ");
      if (![...from.points, ...to.points].every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) throw new TypeError("Finite FFD points required");
      const env = 4 * u * (1 - u);
      const axis = result.smoothDirection === 1 ? "y" : "x";
      const other = axis === "y" ? "x" : "y";
      const sign = result.adjustDirection === 2 || result.adjustDirection === 3 ? -1 : 1;
      result.points = from.points.map((a, i) => {
        const b = to.points[i], p = { x: M.lerp(a.x, b.x, u), y: M.lerp(a.y, b.y, u) };
        p[axis] += env * result.smoothStrength * (b[axis] - a[axis]);
        p[other] -= env * result.squashStrength * sign * (b[other] - a[other]);
        return p;
      });
    }
    return result;
  }
  NS.multiangle = { classify, hold, smoothFFD, transitionFrames, classes, definitions, names, transitionTables,
    settings: Object.fromEntries(Object.entries(SETUP).map(([k, v]) => [k, Number(v)])) };
})(window.CTA);
