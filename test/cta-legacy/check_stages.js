/* 本地模拟浏览器环境加载 stages.js，验证 stageConfig 各阶段配置完整性 */
global.window = { CTA: {} };
const fs = require("fs");
const path = require("path");
const root = require("path").resolve(__dirname, "../../public/cta-lab");
/* 依次加载 math → skin → render → stages（模拟浏览器 script 顺序） */
for (const f of ["js/core.js", "js/mesh.js", "js/skin.js", "js/videomocap.js", "js/vmvideo.js", "js/render.js", "js/stages.js"]) {
  const code = fs.readFileSync(path.join(root, f), "utf8");
  try { eval(code); } catch (e) { console.log("LOAD FAIL", f, e.message); process.exit(1); }
}
const NS = window.CTA;
const list = NS.stages.stageList();
console.log("stages:", list.length, list.map(function (s) { return s.id; }).join(","));
for (const s of list) {
  const c = NS.stages.stageConfig(s.id, {});
  const ok = c && c.title && Array.isArray(c.algo) && Array.isArray(c.evidence) && Array.isArray(c.params) && typeof c.build === "function";
  console.log((ok ? "OK  " : "BAD ") + s.id, ok ? "" : JSON.stringify(c && Object.keys(c)));
}
