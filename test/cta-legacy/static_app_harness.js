/* Execute index.html's actual script order and app events in Node.
 * This is a DOM/canvas double, not a browser, web server or pixel-layout test.
 */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
module.exports = function runStaticApp(inspect) {
  const root = path.resolve(__dirname, "../../public/cta-lab"), elements = new Map(), events = new Map();
  let callback, clips = 0, frames = 0, clock = 0;
  const ctx = new Proxy({}, { get(obj, key) {
    if (key in obj) return obj[key];
    if (key === "measureText") return text => ({ width: String(text).length * 7 });
    if (key === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
    if (key === "clip") return () => { clips++; };
    return (...args) => { for (const a of args) if (typeof a === "number") assert.ok(Number.isFinite(a), key + ": " + a); };
  }, set(obj, key, value) { if (typeof value === "number") assert.ok(Number.isFinite(value)); obj[key] = value; return true; } });
  function element(tag) {
    return { tagName: tag, children: [], dataset: {}, classList: { toggle() {} }, _html: "", listeners: {},
      set innerHTML(value) { this._html = value; this.children = []; this._query = {}; },
      get innerHTML() { return this._html; },
      appendChild(node) { this.children.push(node); },
      querySelector(selector) {
        this._query = this._query || {};
        if (!this._query[selector]) {
          const selected = this._html.match(/<option value="([^"]+)" selected>/), first = this._html.match(/<option value="([^"]+)"/), value = this._html.match(/\bvalue="([^"]+)" data-k=/);
          this._query[selector] = { value: (selected || first || value || ["", ""])[1], textContent: "" };
        }
        return this._query[selector];
      },
      getContext() { return ctx; }, getBoundingClientRect() { return { left: 0, top: 0, width: 960, height: 640 }; },
      addEventListener(type, fn) { (this.listeners[type] || (this.listeners[type] = [])).push(fn); }
    };
  }
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, element(id === "cv" ? "canvas" : "div")); return elements.get(id); },
    createElement: element,
    querySelectorAll(selector) { assert.equal(selector, ".stage-btn"); return elements.get("stages").children; }
  };
  const cv = document.getElementById("cv"); cv.width = 960; cv.height = 640;
  const sandbox = { document, console, performance: { now: () => clock },
    requestAnimationFrame(fn) { callback = fn; }, addEventListener(type, fn) { (events.get(type) || events.set(type, []).get(type)).push(fn); } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const scripts = [...fs.readFileSync(path.join(root, "index.html"), "utf8").matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  for (const file of scripts) vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), sandbox, { filename: file });
  function frame() { clock += 16; callback(clock); frames++; }
  frame();
  const buttons = elements.get("stages").children;
  assert.equal(buttons.length, 18);
  if (typeof inspect === "function") inspect({ sandbox, elements, buttons, frame });
  for (const button of buttons) { button.onclick(); frame(); frame(); }
  const pathButton = buttons.find(b => b.dataset.id === "s16"); pathButton.onclick(); frame();
  function mouse(type, x, y) { for (const fn of cv.listeners[type] || []) fn({ clientX: x, clientY: y }); }
  mouse("mousedown", 100, 220); mouse("mousemove", 300, 210); mouse("mousemove", 500, 310);
  for (const fn of events.get("mouseup") || []) fn();
  const cursorPoints = sandbox.CTA.stages.WAVE_STATE.driver.points.length; assert.equal(cursorPoints, 3); frame();
  elements.get("btnReset").onclick(); assert.equal(sandbox.CTA.stages.WAVE_STATE.driver, null); frame();
  assert.ok(clips >= 10, "S17 must clip all five masked sprites each frame");
  return { stageCount: buttons.length, frames, cursorPoints, clips, scriptCount: scripts.length };
};
