/* S13-S17 evidence + behavior tests. Installed files are read-only and optional:
 * portable snapshots retain original SHA-256, paths and line counts.
 * Evidence files/key values personally checked during implementation:
 * S13 MultiAngle/{AngleDef.ini:26, DefaultAngleMappingTable.ini:45,
 * ReplaceMap.ini:SwitchHold_Angle=15,Class0/1/2=26/10/6,
 * SmoothFFDMap.ini,SmoothFFDFootMap.ini:48,4..20,KeyProportion=4;
 * [0] normal Smooth/Squash=1/0, foot=0.6/0.3}.
 * S14 FaceGroup/KeyEdit/mouth.ini [X+] morph_25=-100,morph_26=100;
 * [X-] signs reversed (prompt's X- wording disagrees with installed text).
 * Puppet/Mouth.ini [X+] morph_26=100 only; KeyEdit/jaw.ini bone_07=-40,
 * bone_10=-8. All 42 group INIs and 84 FaceProfile INIs were read literally.
 * FaceProfile/0_Ariel/001.ini [X+_] Morph_01=50,Morph_03=100.
 * FacialDeform.ini:28 names,198 blocks,Min/Def/Max=-100/0/100;
 * Brow-Deform.01 left brow y=1.3/1.87223/2.37732.
 * S15 Spring/Setting.ini: Mode 0/1/2 (Position/Rotation default=1),
 * frequency=5, oscillation halfLife=0.1, dampingRatio=0.5,
 * exponential halfLife=0.02; seven CurveTypes 0..6; radius=0.1.
 * All 12 Spring/*.json: AngleLimit min/max=5, Light gravity=1000,
 * Weight=-1000, Stretch/Squash respective length ratios=100.
 * S16 ObjectPuppet/Setting.ini: [WAVE] TT_LINEAR=0,TT_STEP=1,
 * TT_EASE_IN_OUT_BOUNCE=35,36 exact enum names; four quadrant defaults=0;
 * ConvertToBezierPath.Threshold=0.03; AutoFlip thresholds=2/1;
 * InputDevice.deviceMode=mouse,path_mode_period=30.
 * S17 OptimizeLayer.ini,OptimizeLayerFront.ini,OptimizeLayerBack.ini,
 * OptimizePatch.ini: each 15 part pairs x100=1500 entries (6000 total).
 * First pair 269090816_268632064,C0_C0: base/front/back=F/F/B,patch=P;
 * C0_Top patch=C. SmoothAngle/FacialSmoothAngleDataPreset.ini: head
 * Left/Right/Bottom/Top=-45/45/-45/45, five MaskedSprites, four Layer
 * directions; Replace Rotate/Translate/Scale/Deform=true/false/true/true.
 */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { ROOT, parseIni, parseDeform, parseMorpherAni } = require("../../public/cta-lab/scripts/capture_evidence.js");
global.window = global;
for (const file of ["core", "mesh", "skin", "videomocap", "vmvideo", "evidence/multiangle", "multiangle", "evidence/facial", "facial", "evidence/spring", "spring", "evidence/wave", "wave", "evidence/layers", "layers", "render", "stages"]) require("../../public/cta-lab/js/" + file + ".js");
const CTA = window.CTA, MA = CTA.multiangle;
let passes = 0, fails = 0;
function test(name, run) {
  try { run(); passes++; console.log("PASS  " + name); }
  catch (e) { fails++; console.log("FAIL  " + name + " :: " + e.message); }
}
function near(a, b, eps = 1e-10) { assert.ok(Math.abs(a - b) <= eps, a + " != " + b); }
function snapshot(group) {
  test(group + " evidence hashes and source inventory", () => {
    const data = CTA.evidence[group];
    assert.equal(data.sources.length, Object.keys(data.files).length);
    for (const source of data.sources) {
      assert.match(source.sha256, /^[a-f0-9]{64}$/);
      const file = path.join(ROOT, source.file);
      if (fs.existsSync(file)) {
        const bytes = fs.readFileSync(file);
        assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), source.sha256, source.file);
        const text = bytes[0] === 0xef ? bytes.toString("utf8").replace(/^\uFEFF/, "") : new TextDecoder("big5").decode(bytes);
        const fresh = source.file === "FacialDeform.ini" ? parseDeform(text) : source.file === "FacialMorpherAni.ini" ? parseMorpherAni(text) : source.file.endsWith(".json") ? JSON.parse(text) : parseIni(text);
        if (group === "wave") fresh.enum = Object.fromEntries([...text.matchAll(/;\s*(TT_\w+)\s*=\s*(\d+)/g)].map(m => [m[1], Number(m[2])]));
        assert.deepEqual(data.files[source.file], fresh, source.file + " values differ from installed text");
      }
    }
  });
}
snapshot("multiangle");
test("S13 literal 26/10/6 classes and 26 AngleDef names", () => {
  assert.deepEqual(MA.classes.map(c => c.length), [26, 10, 6]); assert.equal(MA.names.length, 26);
  assert.equal(MA.settings.SwitchHold_Angle, 15); assert.equal(MA.settings.SwitchHold_Max_Angle, 22);
});
test("S13 each replacement class covers every grid cell exactly once", () => {
  for (const c of MA.classes) { const cells = c.flatMap(u => u.cells.map(p => p.join(","))); assert.equal(cells.length, 256); assert.equal(new Set(cells).size, 256); }
});
test("S13 all 45 literal ten-angle mapping samples including poles", () => {
  const d = CTA.evidence.multiangle.files["MultiAngle/DefaultAngleMappingTable.ini"];
  assert.equal(Number(d.NodeSelection.PointNum), 45);
  for (let i = 0; i < 45; i++) { const p = d["Point" + i]; assert.equal(MA.classify({ x: +p.X, y: +p.Y }).level10.id, +p.ID); }
});
test("S13 cascade C45 collapses to C0 in six-angle class", () => {
  const a = MA.classify(45); assert.equal(a.name, "C45"); assert.equal(a.level10.name, "C45"); assert.equal(a.level6.name, "C0");
});
test("S13 26-angle intermediate ring and 360 wrapping", () => {
  assert.equal(MA.classify({ x: 0, y: 45 }).name, "B0"); assert.equal(MA.classify({ x: 0, y: -45 }).name, "T0");
  assert.equal(MA.classify(-45).id, MA.classify(315).id); assert.equal(MA.classify(720).id, 0);
});
test("S13 hysteresis extends boundary by literal 15 degrees", () => {
  const old = MA.classify(0); assert.equal(MA.classify(30).name, "C45");
  assert.equal(MA.hold(old, 37).name, "C0"); assert.equal(MA.hold(old, 38).name, "C45");
  assert.equal(MA.hold(old, -37).name, "C0"); assert.equal(MA.hold(old, -38).name, "C315");
});
test("S13 48 directed pairs per part and literal frame limits", () => {
  assert.deepEqual(MA.transitionTables.map(t => t.pairs.length), [48, 48]);
  assert.deepEqual([MA.transitionFrames(0), MA.transitionFrames(12), MA.transitionFrames(100)], [4, 12, 20]);
  for (const t of MA.transitionTables) assert.equal(new Set(t.pairs.map(p => p.PreAngleID + ":" + p.CurAngleID)).size, 48);
});
test("S13 ordinary and foot [0] strength evidence", () => {
  const a = MA.smoothFFD("C0", "Bottom", 0.5), b = MA.smoothFFD("C0", "Bottom", 0.5, "foot");
  assert.deepEqual([a.smoothStrength, a.squashStrength, b.smoothStrength, b.squashStrength, a.keyProportion], [1, 0, 0.6, 0.3, 4]);
});
test("S13 reverse transition uses its own asymmetric table row", () => {
  assert.equal(MA.smoothFFD("C135", "C180", 0.5).smoothStrength, 0.3);
  assert.equal(MA.smoothFFD("C180", "C135", 0.5).smoothStrength, 0.8);
});
test("S13 FFD preserves endpoints, has part-specific intermediate shape", () => {
  const a = { angle: "C0", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, b = { angle: "Bottom", points: [{ x: 1, y: 2 }, { x: 3, y: 4 }] };
  assert.deepEqual(MA.smoothFFD(a, b, 0).points, a.points); assert.deepEqual(MA.smoothFFD(a, b, 1).points, b.points);
  assert.notDeepEqual(MA.smoothFFD(a, b, 0.5).points, MA.smoothFFD(a, b, 0.5, "foot").points);
  assert.deepEqual(a.points[0], { x: 0, y: 0 });
});
test("S13 unsupported pair is explicit linear fallback; invalid input rejected", () => {
  assert.equal(MA.smoothFFD("B0", "T0", 0.5).supported, false);
  assert.throws(() => MA.classify(NaN)); assert.throws(() => MA.smoothFFD("unknown", "C0", 0));
});

const F = CTA.facial;
snapshot("facial");
test("S14 all 42 calibration groups and 84 profiles captured", () => {
  assert.equal(F.groupNames("KeyEdit").length, 21); assert.equal(F.groupNames("Puppet").length, 21); assert.equal(F.profiles.length, 84);
  assert.equal(CTA.evidence.facial.sources.length, 128);
});
test("S14 FacialMorpherAni 58 poses x 117 nodes with literal TRS", () => {
  assert.equal(F.poseCount, 58); assert.equal(F.morpherNodeCount, 6786);
  assert.equal(F.poses().length, 58); assert.ok(F.poses().includes("01_def"));
  assert.ok(F.poses().includes("37_Open_Mouth")); assert.ok(F.poses().includes("15_W_OO"));
  const def = F.poseEntry("01_def");
  assert.equal(Object.keys(def).length, 117);
  const bc = def["Bone_Connect"];
  near(bc.position[0], -0.0129322); near(bc.position[1], 5.62187); near(bc.position[2], -8.41249);
  near(bc.rotation[0], 0.716931); near(bc.rotation[3], 0.697138);
  assert.deepEqual(bc.scale, [1, 1, 1]);
  assert.throws(() => F.poseEntry("no_such_pose"), RangeError);
});
test("S14 KeyEdit X+ literal signed mouth calibration", () => {
  const out = F.channelMix({ "X+": 1 });
  assert.equal(out.morph.morph_25, -100); assert.equal(out.morph.morph_26, 100);
  assert.equal(Object.keys(out.morph).length, 36); assert.equal(Object.keys(out.bone).length, 12);
});
test("S14 KeyEdit X- reverses signs; Puppet is unilateral", () => {
  assert.equal(F.channelMix({ "X-": 1 }).morph.morph_25, 100);
  const out = F.channelMix({ "X+": 1 }, { mode: "Puppet" });
  assert.equal(out.morph.morph_25, 0); assert.equal(out.morph.morph_26, 100);
});
test("S14 all four simultaneous directions normalize and cancel symmetrically", () => {
  const out = F.channelMix({ "X+": 1, "X-": 1, "Y+": 1, "Y-": 1 });
  assert.equal(out.normalization, 4); assert.deepEqual(Object.values(out.weights), [0.25, 0.25, 0.25, 0.25]);
  assert.ok(Object.values(out.channels).every(v => v === 0));
});
test("S14 sparse inputs keep amplitude; XY input selects directions", () => {
  assert.equal(F.channelMix({ x: -0.5 }).morph.morph_25, 50);
  assert.equal(F.channelMix({ "Y+": 0.25 }).morph.morph_24, 25);
  assert.equal(F.channelMix({ "Y+": 0.25 }).morph.morph_31, -25);
});
test("S14 jaw preserves nonzero bone channels", () => {
  const out = F.channelMix({ "X+": 1 }, { group: "jaw" });
  assert.equal(out.bone.bone_07, -40); assert.equal(out.bone.bone_10, -8);
  assert.ok(Object.values(out.morph).every(v => v === 0));
});
test("S14 0_Ariel/001 profile weights differ from mouth group", () => {
  const out = F.channelMix({ "X+": 1 }, { profile: "0_Ariel/001" });
  assert.equal(out.morph.morph_01, 50); assert.equal(out.morph.morph_03, 100); assert.equal(out.morph.morph_27, -50);
});
test("S14 every map and profile yields 48 finite channels", () => {
  for (const mode of ["KeyEdit", "Puppet"]) for (const group of F.groupNames(mode)) for (const dir of F.directions) {
    assert.ok(Object.values(F.channelMix({ [dir]: 1 }, { mode, group }).channels).every(Number.isFinite));
  }
  for (const profile of F.profiles) assert.ok(Object.values(F.channelMix({ "X+": 1, "Y-": 1 }, { profile }).channels).every(Number.isFinite));
});
test("S14 FacialDeform has exactly 28 controls and 198 endpoint blocks", () => {
  assert.equal(F.controlNames.length, 28); assert.equal(F.endpointBlocks, 198);
  const nodes = Object.values(F.controls).flatMap(Object.values); assert.equal(nodes.length * 3, 198);
  for (const n of nodes) assert.deepEqual([n.Min.value, n.Def.value, n.Max.value], [-100, 0, 100]);
});
test("S14 all literal endpoints are exact and input data is not aliased", () => {
  for (const id of F.controlNames) for (const [value, key] of [[-100, "Min"], [0, "Def"], [100, "Max"]]) {
    const out = F.applyDeform(id, value);
    for (const [name, node] of Object.entries(out.nodes)) for (const prop of ["position", "rotation", "scale"]) {
      assert.deepEqual(node[prop], F.controls[id][name][key][prop]); assert.notStrictEqual(node[prop], F.controls[id][name][key][prop]);
    }
  }
});
test("S14 signed interpolation crosses correct brow endpoints", () => {
  const id = "Brow-Deform.01", node = "Bone_Eyebrows-L";
  near(F.applyDeform(id, -100).nodes[node].position[1], 1.3);
  near(F.applyDeform(id, 0).nodes[node].position[1], 1.87223);
  near(F.applyDeform(id, 100).nodes[node].position[1], 2.37732);
  near(F.applyDeform(id, -50).nodes[node].position[1], (1.3 + 1.87223) / 2);
  near(F.applyDeform(id, 50).nodes[node].position[1], (2.37732 + 1.87223) / 2);
});
test("S14 interior quaternion normalization and range clamping", () => {
  for (const id of F.controlNames) for (const value of [-50, 50]) for (const node of Object.values(F.applyDeform(id, value).nodes)) {
    near(Math.hypot(...node.rotation), 1); assert.ok(node.position.every(Number.isFinite)); assert.ok(node.scale.every(Number.isFinite));
  }
  assert.equal(F.applyDeform(F.controlNames[0], 1000).value, 100);
  assert.throws(() => F.applyDeform("missing", 0)); assert.throws(() => F.channelMix({ "X+": NaN })); assert.throws(() => F.channelMix({ x: NaN }));
});

const S = CTA.spring;
snapshot("spring");
test("S15 literal three modes and physical parameters", () => {
  assert.equal(+S.settings.Position.Mode, 1); assert.equal(+S.settings.Rotation.Mode, 1);
  const d = S.settings.Preset_Default;
  for (const prefix of ["Position_", "Rotation_"]) assert.deepEqual([+d[prefix + "ExponentialHalfLife"], +d[prefix + "OscillationFrequency"], +d[prefix + "OscillationHalfLife"], +d[prefix + "OscillationDampingRatio"]], [0.02, 5, 0.1, 0.5]);
  assert.equal(+S.settings.ChainSetting.Root_CollisionRadius, 0.1);
});
test("S15 seven exact root/tail distribution endpoints", () => {
  assert.equal(S.curves.length, 7);
  assert.deepEqual(S.curves.map((_, m) => [S.curveDist(0, m), S.curveDist(1, m)]), [[1, 1], [0.5, 0.5], [0, 0], [1, 0.5], [1, 0], [0.5, 1], [0, 1]]);
  near(S.curveDist(0.5, 3), 0.75); near(S.curveDist(0.5, 6), 0.5);
});
test("S15 all twelve JSON presets retain literal constraints", () => {
  assert.equal(Object.keys(S.presets).length, 12);
  assert.equal(S.presets.AngleLimit.maxAngleLimit, 5); assert.equal(S.presets.AngleLimit.minAngleLimit, 5);
  assert.equal(S.presets.Light.gravity, 1000); assert.equal(S.presets.Weight.gravity, -1000);
  assert.equal(S.presets.Stretch.lengthStretchRatio, 100); assert.equal(S.presets.Squash.lengthSquashRatio, 100);
});
function springRun(params, seconds, nodes = 1) {
  const chain = S.createChain(Array(nodes).fill(1)); chain.nodes.forEach(n => { n.rotation = 1; });
  return S.simulate(params, chain, seconds);
}
test("S15 exponential mode exact half-life and no oscillation", () => {
  const c = springRun({ mode: 0 }, 0.1);
  near(c.nodes[0].rotation, Math.pow(0.5, 0.1 / 0.02));
  const a = springRun({ mode: 0 }, 0.2); assert.ok(a.nodes[0].rotation > 0 && a.nodes[0].rotation < c.nodes[0].rotation);
});
test("S15 half-life and damping-ratio modes oscillate then settle", () => {
  for (const mode of [1, 2]) {
    assert.ok(springRun({ mode }, 0.1).nodes[0].rotation < 0);
    const tail = springRun({ mode }, 3); assert.ok(Math.abs(tail.nodes[0].rotation) < 1e-6); assert.ok(Math.abs(tail.nodes[0].velocity) < 1e-6);
  }
});
test("S15 mode-1 analytic damped oscillator matches independent solution", () => {
  const t = 0.2, decay = Math.LN2 / 0.1, w = Math.sqrt(Math.pow(2 * Math.PI * 5, 2) - decay * decay);
  const expected = Math.exp(-decay * t) * (Math.cos(w * t) + decay / w * Math.sin(w * t));
  near(springRun({ mode: 1 }, t).nodes[0].rotation, expected);
});
test("S15 mode-2 critical and overdamped cases remain finite and monotone", () => {
  for (const dampingRatio of [1, 2]) {
    const a = springRun({ mode: 2, dampingRatio }, 0.1), b = springRun({ mode: 2, dampingRatio }, 0.3);
    assert.ok(a.nodes[0].rotation > b.nodes[0].rotation && b.nodes[0].rotation > 0);
  }
});
test("S15 fixed-step accumulator is invariant to dt partition", () => {
  const a = S.createChain([1, 1, 1]), b = S.createChain([1, 1, 1]);
  a.nodes[0].rotation = b.nodes[0].rotation = 1;
  S.simulate({ mode: 2 }, a, 1);
  for (let i = 0; i < 100; i++) S.simulate({ mode: 2 }, b, 0.01);
  assert.equal(a.steps, 120); assert.equal(b.steps, 120);
  near(a.nodes[0].rotation, b.nodes[0].rotation); near(a.nodes[0].velocity, b.nodes[0].velocity);
  const c = S.createChain([1]); S.simulate({}, c, S.FIXED_STEP / 2); assert.equal(c.steps, 0); S.simulate({}, c, S.FIXED_STEP / 2); assert.equal(c.steps, 1);
});
test("S15 curve distribution changes root/tail stiffness", () => {
  const a = springRun({ mode: 0, poseCurve: 4 }, 0.1, 3);
  assert.ok(a.nodes[0].rotation < a.nodes[1].rotation); near(a.nodes[2].rotation, 1);
});
test("S15 angular limits clamp both signed directions to five degrees", () => {
  for (const sign of [-1, 1]) {
    const c = S.createChain([1]); c.nodes[0].rotation = sign;
    S.simulate({ preset: "AngleLimit", targetRotation: sign }, c, 1);
    near(c.nodes[0].rotation, sign * 5 * Math.PI / 180); near(c.nodes[0].velocity, 0);
  }
});
test("S15 opposite gravity presets bend a horizontal chain oppositely", () => {
  const a = S.createChain([1]), b = S.createChain([1]); a.nodes[0].restAngle = b.nodes[0].restAngle = 0;
  S.simulate({ preset: "Light" }, a, 0.1); S.simulate({ preset: "Weight" }, b, 0.1);
  assert.ok(a.nodes[0].rotation < 0 && b.nodes[0].rotation > 0); near(a.nodes[0].rotation, -b.nodes[0].rotation);
});
test("S15 rotation/translation toggles and geometry preserve rest lengths", () => {
  const c = S.createChain([1, 2, 3]); S.simulate({ preset: "Separate", targetRotation: 1, targetOffset: { x: 1, y: 0 } }, c, 1);
  assert.ok(c.nodes[0].offset.x > 0.9); assert.ok(c.nodes.every(n => n.rotation === 0));
  const d = springRun({ preset: "Default" }, 0.5, 3);
  for (let i = 0; i < 3; i++) near(CTA.math.vdist(d.positions[i], d.positions[i + 1]), 1);
});
test("S15 stretch/squash ratio envelopes are independent", () => {
  for (const [preset, targetScale, lo, hi] of [["Stretch", 10, 1, 2], ["Stretch", 0, 1, 2], ["Squash", -10, 0, 1], ["Squash", 3, 0, 1]]) {
    const c = S.createChain([1]); S.simulate({ preset, targetScale }, c, 1);
    assert.ok(c.nodes[0].scale >= lo && c.nodes[0].scale <= hi);
    if (targetScale === 10) near(c.nodes[0].scale, 2); if (targetScale === -10) near(c.nodes[0].scale, 0);
  }
});
test("S15 every preset/mode/curve combination remains finite", () => {
  for (const preset of Object.keys(S.presets)) for (const mode of [0, 1, 2]) for (let poseCurve = 0; poseCurve < 7; poseCurve++) {
    const c = springRun({ preset, mode, poseCurve, targetScale: 2 }, 0.2, 3);
    assert.ok(c.positions.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))); assert.equal(c.collisionRadius, 0.1);
  }
  assert.throws(() => S.simulate({}, S.createChain([1]), -1)); assert.throws(() => S.curveDist(0, 7));
});

const W = CTA.wave;
snapshot("wave");
test("S16 literal 36 enum entries 0..35", () => {
  assert.equal(W.eases().length, 36); assert.deepEqual(W.eases().map(e => e.id), Array.from({ length: 36 }, (_, i) => i));
  assert.equal(W.types.TT_LINEAR, 0); assert.equal(W.types.TT_STEP, 1); assert.equal(W.types.TT_EASE_IN_OUT_BOUNCE, 35);
  assert.equal(+W.settings.ConvertToBezierPath.Threshold, 0.03); assert.equal(W.settings.InputDevice.deviceMode, "mouse");
  assert.equal(+W.settings.AutoFlip.Threshold, 2); assert.equal(+W.settings.AutoFlip.MotionReverseThreshold, 1);
});
test("S16 all 36 functions have exact endpoints and finite interiors", () => {
  for (const e of W.eases()) {
    assert.equal(W.ease(e.id, 0), 0); assert.equal(W.ease(e.name, 1), 1);
    for (let i = 0; i <= 100; i++) assert.ok(Number.isFinite(W.ease(e.id, i / 100)), e.name);
  }
});
test("S16 linear and step keep distinct holding behavior", () => {
  for (const t of [0, 0.2, 0.5, 0.999]) { near(W.ease(0, t), t); assert.equal(W.ease(1, t), 0); }
  assert.equal(W.ease(1, 1), 1); assert.equal(W.ease(0, -1), 0); assert.equal(W.ease(0, 2), 1);
});
test("S16 power and sine/circle families satisfy independent mathematical samples", () => {
  near(W.ease("TT_EASE_IN_QUAD", 0.5), 0.25); near(W.ease("TT_EASE_OUT_CUBIC", 0.5), 0.875);
  near(W.ease("TT_EASE_IN_QUART", 0.5), 1 / 16); near(W.ease("TT_EASE_IN_QUINT", 0.5), 1 / 32);
  near(W.ease("TT_EASE_IN_SINE", 0.5), 1 - Math.sqrt(0.5)); near(W.ease("TT_EASE_IN_CIRC", 0.5), 1 - Math.sqrt(0.75));
  near(W.ease("TT_EASE_IN_EXPO", 0.5), Math.expm1(0.5) / Math.expm1(1));
});
test("S16 in/out symmetry and in-out midpoint for all named families", () => {
  for (const family of ["SINE", "QUAD", "CUBIC", "QUART", "QUINT", "EXPO", "CIRC", "BACK", "ELASTIC", "BOUNCE"]) {
    for (const t of [0.1, 0.3, 0.7]) near(W.ease("TT_EASE_IN_" + family, t), 1 - W.ease("TT_EASE_OUT_" + family, 1 - t));
    near(W.ease("TT_EASE_IN_OUT_" + family, 0.5), 0.5);
  }
});
test("S16 back anticipation, elastic overshoot and bounce nonmonotonicity", () => {
  assert.ok(W.ease("TT_EASE_IN_BACK", 0.25) < 0); assert.ok(W.ease("TT_EASE_OUT_BACK", 0.75) > 1);
  assert.ok(W.ease("TT_EASE_OUT_ELASTIC", 0.4) > 1);
  assert.ok(W.ease("TT_EASE_OUT_BOUNCE", 4 / 11) > W.ease("TT_EASE_OUT_BOUNCE", 6 / 11));
  for (const t of [4 / 11, 8 / 11, 10 / 11]) near(W.ease("TT_EASE_OUT_BOUNCE", t - 1e-9), W.ease("TT_EASE_OUT_BOUNCE", t + 1e-9), 1e-7);
});
test("S16 four quadrant defaults, independent types and negative/repeated phase", () => {
  assert.deepEqual([0, 0.25, 0.5, 0.75, 1].map(t => W.waveform(t).value), [0, 1, 0, -1, 0]);
  const p = { quadrantTypes: [1, 0, 1, 0] };
  assert.equal(W.waveform(0.125, p).value, 0); near(W.waveform(0.375, p).value, 0.5);
  near(W.waveform(-0.1).value, W.waveform(0.9).value); near(W.waveform(1.1).value, W.waveform(0.1).value);
});
test("S16 all requested waveform variants execute and distinguish anticipation", () => {
  for (const variant of ["semicircle", "anticipate", "overshoot", "repeat"]) for (let i = 0; i < 100; i++) assert.ok(Number.isFinite(W.waveform(i / 100, { variant }).value));
  assert.ok(W.waveform(0.0625, { variant: "anticipate" }).value < 0);
  assert.ok(W.waveform(0.1875, { variant: "overshoot" }).value > 1);
});
test("S16 RDP retains corners, collapses collinear samples and handles duplicates", () => {
  const line = Array.from({ length: 101 }, (_, i) => ({ x: i, y: 0 })); assert.equal(W.simplifyPath(line).length, 2);
  const corner = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }]; assert.deepEqual(W.simplifyPath(corner), corner);
  assert.deepEqual(W.simplifyPath([{ x: 1, y: 2 }, { x: 1, y: 2 }]), [{ x: 1, y: 2 }]); assert.deepEqual(W.simplifyPath([]), []);
});
test("S16 independent path error stays inside 0.03 normalized tolerance", () => {
  const pts = Array.from({ length: 201 }, (_, i) => ({ x: i / 200, y: Math.sin(i / 200 * Math.PI) }));
  const simple = W.simplifyPath(pts), eps = 0.03 * Math.SQRT2;
  assert.ok(simple.length > 2 && simple.length < pts.length);
  for (const p of pts) {
    const best = Math.min(...simple.slice(1).map((b, i) => CTA.math.distToSeg(p, simple[i], b).d)); assert.ok(best <= eps + 1e-12);
  }
  const scaled = W.simplifyPath(pts.map(p => ({ x: 10 + p.x * 100, y: -20 + p.y * 100 })));
  assert.equal(scaled.length, simple.length);
});
test("S16 path drive uses arc length, easing, endpoints and 30-frame period", () => {
  const path = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }];
  assert.deepEqual(W.pathDrive(null, { path, t: 0.5 }).position, { x: 10, y: 10 });
  assert.deepEqual(W.pathDrive(null, { path, t: 0.5, ease: "TT_STEP" }).position, path[0]);
  assert.deepEqual(W.pathDrive(null, { path, frame: 30 }).position, path[2]);
  assert.deepEqual(W.pathDrive(null, { path, t: 0, reverse: true }).position, path[2]);
  assert.equal(W.pathDrive(null, {}).position, null);
});
test("S16 cursor point-to-point step holds and linear reaches the target", () => {
  const state = W.createDriver(); W.pathDrive({ x: 0, y: 0 }, { state });
  assert.deepEqual(W.pathDrive({ x: 10, y: 20 }, { state, ease: "TT_STEP", t: 0.5 }).position, { x: 0, y: 0 });
  assert.deepEqual(W.pathDrive({ x: 10, y: 20 }, { state, ease: "TT_LINEAR", t: 0.5 }).position, { x: 5, y: 10 });
});
test("S16 repeated endpoints preserve arc-length anticipation and overshoot", () => {
  const corner = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  const repeated = [corner[0], corner[0], corner[1], corner[1], corner[2], corner[2], corner[2]];
  for (const [t, expected] of [[-0.2, { x: -4, y: 0 }], [0.25, { x: 5, y: 0 }], [0.75, { x: 10, y: 5 }], [1.2, { x: 10, y: 14 }]]) {
    for (const points of [corner, repeated]) {
      const sample = W.samplePath(points, t);
      near(sample.x, expected.x); near(sample.y, expected.y);
    }
  }
  assert.deepEqual(W.samplePath([corner[0], corner[0]], 1.2), corner[0]);
});
test("S16 flip thresholds distinguish ordinary 2 and reverse 1", () => {
  for (const [reverse, threshold] of [[false, 2], [true, 1]]) {
    const state = W.createDriver(); W.pathDrive({ x: 0, y: 0 }, { state, reverse });
    assert.equal(W.pathDrive({ x: -threshold, y: 0 }, { state, reverse }).flipped, false);
    assert.equal(W.pathDrive({ x: -threshold - 0.1, y: 0 }, { state, reverse }).flipped, true);
  }
});
test("S16 unsupported enum and malformed geometry fail explicitly", () => {
  assert.throws(() => W.ease(36, 0.5)); assert.throws(() => W.ease(0, NaN)); assert.throws(() => W.simplifyPath([{ x: NaN, y: 0 }]));
});

const L = CTA.layerorder;
snapshot("layers");
test("S17 all four independent tables contain 1500 entries in 15 pairs", () => {
  assert.equal(L.partPairs.length, 15); assert.equal(L.angleNames.length, 10);
  for (const [name, table] of Object.entries(L.tables)) {
    assert.equal(Object.keys(table).length, 15); assert.equal(Object.values(table).reduce((n, rows) => n + Object.keys(rows).length, 0), 1500);
    for (const rows of Object.values(table)) { assert.equal(Object.keys(rows).length, 100); assert.ok(Object.values(rows).every(v => (name === "patch" ? ["P", "C"] : ["F", "B"]).includes(v))); }
  }
});
test("S17 all 6000 raw values agree with lookup and unique combination indices", () => {
  for (const pair of L.partPairs) {
    const indices = new Set();
    for (const key of Object.keys(L.tables.base[pair])) {
      const [parent, child] = key.split("_");
      for (const view of ["base", "front", "back"]) { const r = L.lookup(pair, { parent, child, view }); assert.equal(r.layer, L.tables[view][pair][key]); assert.equal(r.patch, L.tables.patch[pair][key]); indices.add(r.index); }
    }
    assert.equal(indices.size, 100); assert.equal(Math.min(...indices), 0); assert.equal(Math.max(...indices), 99);
  }
});
test("S17 front/back views retain literal divergent decisions", () => {
  const pair = "269090816_268632064", a = L.lookup(pair, ["C0", "C0"]);
  assert.deepEqual([a.base, a.front, a.back, a.patch], ["F", "F", "B", "P"]);
  assert.equal(L.lookup(pair, ["C0", "C0"], "back").layer, "B");
  assert.equal(L.lookup(["UpperTorso", "Neck"], ["C0", "Top"]).patch, "C");
});
test("S17 three-axis facing classification includes roll and poles", () => {
  assert.equal(L.angleClass({ y: 45 }), "C45"); assert.equal(L.angleClass({ y: 180 }), "C180");
  assert.equal(L.angleClass({ x: 90 }), "Bottom"); assert.equal(L.angleClass({ x: -90 }), "Top");
  assert.equal(L.angleClass({ x: 45, z: 0 }), "C0"); assert.equal(L.angleClass({ x: 45, z: 90 }), "C45");
  assert.equal(L.angleClass({ y: 720 }), "C0");
});
test("S17 F/B decisions produce actual stable painter order", () => {
  const front = L.apply(0, [{ name: "Neck" }, { name: "UpperTorso", view: "front" }]);
  assert.deepEqual(front.order, ["Upper Torso", "Neck"]);
  const back = L.apply(0, [{ name: "Neck" }, { name: "UpperTorso", view: "back" }]);
  assert.deepEqual(back.order, ["Neck", "Upper Torso"]); assert.equal(front.conflicts.length, 0);
});
test("S17 P/C patch selection names the correct parent or child", () => {
  const a = L.lookup(["UpperTorso", "Neck"], ["C0", "C0"]), b = L.lookup(["UpperTorso", "Neck"], ["C0", "Top"]);
  assert.equal(a.patchPart, "269090816"); assert.equal(b.patchPart, "268632064");
  const out = L.apply(0, [{ name: "UpperTorso", patch: { label: "parent" } }, { name: "Neck", angles: "Top", patch: { label: "child" } }]);
  assert.equal(out.patches[0].code, "C"); assert.equal(out.patches[0].source.label, "child");
});
test("S17 full skeleton resolves all 15 rules and preserves unknown sprites", () => {
  const ids = [...new Set(L.partPairs.flatMap(p => p.split("_")))];
  const sprites = ids.map(id => ({ id: +id, angles: { y: 135 } })).concat([{ name: "Custom" }]);
  const before = JSON.stringify(sprites), out = L.apply(0, sprites);
  assert.equal(out.rules.length, 15); assert.equal(out.patches.length, 15); assert.equal(out.sprites.length, sprites.length); assert.equal(out.conflicts.length, 0);
  assert.equal(out.order.filter(x => x === "Custom").length, 1); assert.equal(JSON.stringify(sprites), before);
});
test("S17 head yaw/pitch clamp to literal +/-45 degrees", () => {
  assert.deepEqual(L.apply({ yaw: 90, pitch: -90, roll: 20 }, []).headAngle, { yaw: 45, pitch: -45, roll: 20 });
  assert.deepEqual(L.apply({ yaw: -90, pitch: 90 }, []).headAngle, { yaw: -45, pitch: 45, roll: 0 });
});
const facialNames = ["Left Brow", "Left Eye", "Nose", "Mouth", "Right Brow", "Right Eye", "Left Ear", "Face", "Right Ear"];
test("S17 four literal directional face orders are enforced", () => {
  for (const [angle, dir] of [[{ yaw: -45 }, "(-1,0)"], [{ yaw: 45 }, "(1,0)"], [{ pitch: 45 }, "(0,1)"], [{ pitch: -45 }, "(0,-1)"]]) {
    const out = L.apply(angle, facialNames.map(name => ({ name }))), seq = L.facialPreset.Layer[dir].split(">");
    assert.equal(out.direction, dir);
    for (let i = 1; i < seq.length; i++) assert.ok(out.order.indexOf(seq[i - 1]) > out.order.indexOf(seq[i]));
  }
});
test("S17 exactly five sprites are masked; nose and ears stay unmasked", () => {
  const out = L.apply(0, facialNames.map(name => ({ name })));
  assert.deepEqual(out.maskedSprites, ["Left Brow", "Right Brow", "Left Eye", "Right Eye", "Mouth"]);
  assert.equal(out.sprites.filter(s => s.masked).length, 5);
  assert.ok(out.sprites.filter(s => ["Nose", "Left Ear", "Right Ear"].includes(s.name)).every(s => !s.masked));
});
test("S17 Replace flags choose content TRS/deform and actor translation", () => {
  const out = L.apply(0, [{ name: "Custom", contentTransform: { rotate: 1, translate: 1, scale: 1, deform: 1 }, actorTransform: { rotate: 2, translate: 2, scale: 2, deform: 2 } }]);
  assert.deepEqual(out.replace, { rotate: true, translate: false, scale: true, deform: true });
  assert.deepEqual(out.sprites[0].transform, { rotate: 1, translate: 2, scale: 1, deform: 1 });
});
test("S17 invalid pair, class, view and nonfinite Euler angles rejected", () => {
  assert.throws(() => L.lookup("missing", {})); assert.throws(() => L.angleClass("B0")); assert.throws(() => L.angleClass({ x: NaN }));
  assert.throws(() => L.lookup(L.partPairs[0], ["C0", "C0"], "missing"));
});
test("S17 scalar head angles reject NaN and infinities before clamping", () => {
  for (const angle of [NaN, Infinity, -Infinity]) {
    assert.throws(() => L.apply(angle, []), TypeError);
    assert.throws(() => L.angleClass(angle), TypeError);
  }
  assert.deepEqual(L.apply(0, []).headAngle, { yaw: 0, pitch: 0, roll: 0 });
});

// Execute the real stage builders on a numerical canvas double, with no browser.
const stageMesh = CTA.mesh.triangulate({ spacing: 20, maskExpand: 14, curveTol: 0.7, seed: 20261103 });
const stagePipe = new CTA.skin.Pipeline(); stagePipe.setMesh(stageMesh); stagePipe.setBinding(12, 200, 2);
const ctx = new Proxy({}, { get(obj, key) {
  if (key in obj) return obj[key];
  if (key === "measureText") return text => ({ width: String(text).length * 7 });
  return (...args) => { for (const v of args) if (typeof v === "number") assert.ok(Number.isFinite(v), key + " received " + v); };
}, set(obj, key, value) { if (typeof value === "number") assert.ok(Number.isFinite(value)); obj[key] = value; return true; } });
function stageCheck(id, params) {
  test(id + " registered config, parameter descriptors and finite canvas pipeline", () => {
    assert.ok(CTA.stages.stageList().some(s => s.id === id));
    const c = CTA.stages.stageConfig(id, params);
    for (const p of c.params) assert.ok(CTA.stages.PARAMS[p], p);
    for (const t of [0, 0.1, 0.6, 2, 4, 0]) {
      c.build(ctx, t, stagePipe);
      assert.ok(stagePipe.out.every(v => Number.isFinite(v.x) && Number.isFinite(v.y)));
    }
  });
}
stageCheck("s13", { multiPart: "foot", multiAuto: 1 });
stageCheck("s14", { faceGroup: "jaw", faceControl: "Brow-Deform.01", faceValue: 50 });
stageCheck("s15", { springCurve: "3", springPreset: "AngleLimit" });
stageCheck("s15", { springCurve: "0", springPreset: "Stretch" });
stageCheck("s16", { waveEase: "TT_STEP", waveVariant: "semicircle" });
stageCheck("s16", { waveEase: "TT_EASE_OUT_ELASTIC", waveVariant: "overshoot", pathReverse: 1 });
stageCheck("s17", { layerView: "front", layerHeadYaw: -90, layerPitch: 45, layerRoll: 90 });
stageCheck("s17", { layerView: "back", layerHeadPitch: 90, layerParentYaw: 135 });
stageCheck("s18", { vmocapMirror: 1, vmocapSwap: 0, vmocapCutoff: 1.5, vmocapBeta: 0.004, vmocapLM: 1 });
stageCheck("s18", { vmocapMirror: 0, vmocapSwap: 1, vmocapCutoff: 0.5, vmocapBeta: 0.02, vmocapLM: 0 });
test("S17 renderer applies five real canvas clips to the face shape", () => {
  let clips = 0; const previousClip = ctx.clip; ctx.clip = () => { clips++; };
  const sprites = facialNames.map(name => ({ name, shape: { type: "ellipse", c: { x: 1, y: 2 }, rx: 1, ry: 1 } }));
  CTA.render.drawLayerSprites(ctx, L.apply(-45, sprites)); assert.equal(clips, 5); ctx.clip = previousClip;
});
test("S17 capsule cap midpoints extend beyond both bone endpoints", () => {
  const arcs = [], previousArc = ctx.arc;
  ctx.arc = (...args) => { arcs.push(args); previousArc(...args); };
  try {
    for (const b of [{ x: 12, y: 2 }, { x: 2, y: 12 }, { x: -8, y: -8 }]) {
      arcs.length = 0;
      const a = { x: 2, y: 2 }, r = 2, length = Math.hypot(b.x - a.x, b.y - a.y);
      const axis = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
      CTA.render.drawLayerSprites(ctx, { sprites: [{ shape: { type: "capsule", a, b, r } }] });
      assert.equal(arcs.length, 2);
      arcs.forEach(([x, y, radius, start, end, counterclockwise], i) => {
        const full = 2 * Math.PI;
        const positive = ((end - start) % full + full) % full;
        const sweep = counterclockwise ? positive - full : positive;
        const midpoint = start + sweep / 2;
        const outward = radius * (Math.cos(midpoint) * axis.x + Math.sin(midpoint) * axis.y);
        near(outward, i === 0 ? r : -r);
        near(x, i === 0 ? b.x : a.x); near(y, i === 0 ? b.y : a.y);
      });
    }
  } finally { ctx.arc = previousArc; }
});
test("S13 interrupted FFD transition starts at its last displayed control points", () => {
  const c = CTA.stages.stageConfig("s13", { multiAuto: 0, multiYaw: 0 }); c.build(ctx, 0, stagePipe);
  CTA.stages.stageConfig("s13", { multiAuto: 0, multiYaw: 45 }).build(ctx, 0.1, stagePipe);
  CTA.stages.stageConfig("s13", { multiAuto: 0, multiYaw: 45 }).build(ctx, 0.2, stagePipe);
  const points = stagePipe.multiDemo.points.map(p => ({ x: p.x, y: p.y }));
  CTA.stages.stageConfig("s13", { multiAuto: 0, multiYaw: 90 }).build(ctx, 0.2, stagePipe);
  assert.deepEqual(stagePipe.multiDemo.points, points);
});
test("Static index/app bootstrap renders all 18 stages and handles mouse/reset events", () => {
  const result = require("./static_app_harness.js")(); assert.equal(result.stageCount, 18); assert.equal(result.cursorPoints, 3); assert.ok(result.frames >= 38);
});

console.log("\nTOTAL " + (passes + fails) + " | PASS " + passes + " | FAIL " + fails);
process.exitCode = fails ? 1 : 0;
