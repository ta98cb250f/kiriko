// 使い方の案内の画面写真（web/help/<id>.jpg）を撮り、番号の印を付ける: node tests/help_shots.mjs
// 写すキャラは tests/sample_project.mjs の見本。HELP_PROJECT=xxx.chara.json で別のプロジェクト（例: 見本の少女キャラ）に差し替えられる。
// 印の場所と手順は web/js/help.js の HELP_TOPICS（shot.marks）。手順の番号と印の番号が同じになる。
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { serveWeb, playwright, web } from "./serve.mjs";
import { sampleProject } from "./sample_project.mjs";
import { HELP_TOPICS } from "../web/js/help.js";

const { chromium, devices } = playwright();
const srv = await serveWeb();
const project = process.env.HELP_PROJECT ? JSON.parse(readFileSync(process.env.HELP_PROJECT, "utf8")) : sampleProject();
const outDir = join(web, "help"); mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const only = process.argv[2];
let failed = false;

for (const topic of HELP_TOPICS) {
  const shot = topic.shot;
  if (!shot || (only && only !== topic.id)) continue;
  const phone = shot.device === "phone";
  const ctx = await browser.newContext(phone ? { ...devices["iPhone 13"], deviceScaleFactor: 2 } : { viewport: { width: 1180, height: 740 }, deviceScaleFactor: 1.5 });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  await page.goto(srv.base + "/"); await page.waitForFunction(() => window.web2dRig);
  await page.evaluate((p) => window.web2dRig.call("open_project", { project: p }), project);
  // 状態を作る
  await page.evaluate(async (s) => {
    const a = window.__app, p = a.project, call = window.web2dRig.call;
    const sel = {};
    if (s.select?.part != null) sel.part = p.parts[s.select.part].id;
    if (s.select?.bone != null) sel.bone = p.bones[s.select.bone].id;
    if (s.select?.param != null && p.params[s.select.param]) sel.param = p.params[s.select.param].id;
    await call("set_view", { mode: s.mode || "layout", select: sel, fit: true, ...(s.time != null ? { time: s.time } : {}) });
    if (sel.param && s.value != null) { a.paramEdit[sel.param] = s.value; await call("set_view", { mode: s.mode }); }
    if (s.mode === "source") await call("set_view", { select: { part: p.parts[0].id } });
  }, shot);
  await page.waitForTimeout(400);
  if (shot.dialog === "export") { await page.click("#btnExport"); await page.waitForTimeout(300); }
  // 印の位置（CSS px）
  const pts = await page.evaluate(async (marks) => {
    const M = await import("/js/model.js"), G = await import("/js/geom.js");
    const a = window.__app, p = a.project, ov = document.getElementById("overlay").getBoundingClientRect();
    const v = a.mode === "source" ? a.srcView : a.view;
    const scr = ([x, y]) => [(x - v.x) * v.zoom + ov.width / 2 + ov.left, (y - v.y) * v.zoom + ov.height / 2 + ov.top];
    const clip = p.clips[0], posed = a.mode === "anim" || (a.mode === "weight" && a.weightPreview);
    const W = M.poseWorld(p, posed && clip ? M.clipPose(p, clip, a.time) : {});
    const pt = (q) => ({ pt: q });
    return marks.map((m) => { const r0 = one(m); return r0 && m.dir ? { ...r0, dir: m.dir } : r0; });
    function one(m) {
      if (m.sel) { const e = document.querySelector(m.sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { rect: [r.left, r.top, r.width, r.height] } : null; }
      if (m.world) return pt(scr(m.world));
      if (m.partCenter != null) { const bb = M.bboxOf(M.restVerts(p.parts[m.partCenter])); return pt(scr([bb.minX + bb.w / 2, bb.minY + bb.h / 2])); }
      if (m.partPivot != null) { const q = p.parts[m.partPivot]; return pt(scr(G.apply(M.partMatrix(q), q.pivot))); }
      if (m.partVertex) return pt(scr(M.restVerts(p.parts[m.partVertex[0]])[m.partVertex[1]]));
      if (m.boneTip != null) { const b = p.bones[m.boneTip]; return pt(scr(G.apply(W[b.id], [b.length, 0]))); }
      if (m.boneRoot != null) { const b = p.bones[m.boneRoot]; return pt(scr(G.apply(W[b.id], [0, 0]))); }
      return null;
    }
  }, shot.marks);
  const png = await page.screenshot({ type: "png" });
  const dpr = phone ? 2 : 1.5;
  // 写真に番号の印を描く（ブラウザの canvas で）
  const jpg = await page.evaluate(async ({ b64, pts, dpr }) => {
    const img = await createImageBitmap(await (await fetch("data:image/png;base64," + b64)).blob());
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const R = 14 * dpr, OR = "#ff9b4a";
    const badge = (x, y, n) => {
      x = Math.max(R + 3, Math.min(img.width - R - 3, x)); y = Math.max(R + 3, Math.min(img.height - R - 3, y));
      g.save(); g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 6 * dpr;
      const gr = g.createLinearGradient(0, y - R, 0, y + R); gr.addColorStop(0, "#ffb86b"); gr.addColorStop(1, "#f08a3c");
      g.beginPath(); g.arc(x, y, R, 0, 7); g.fillStyle = gr; g.fill(); g.restore();
      g.lineWidth = 2 * dpr; g.strokeStyle = "#fff"; g.beginPath(); g.arc(x, y, R, 0, 7); g.stroke();
      g.fillStyle = "#1b1206"; g.font = `800 ${15 * dpr}px Inter, system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(String(n), x, y + dpr);
    };
    const outline = (draw) => { g.save(); g.shadowColor = "rgba(255,155,74,.6)"; g.shadowBlur = 8 * dpr; g.lineWidth = 2.5 * dpr; g.strokeStyle = OR; draw(); g.stroke(); g.restore(); };
    pts.forEach((m, i) => {
      if (!m) return;
      if (m.rect) {
        let [l, t, w, h] = m.rect.map((v) => v * dpr); const pad = 3 * dpr;
        l = Math.max(pad, l - pad); t = Math.max(pad, t - pad); w = Math.min(img.width - pad - l, w + pad * 2); h = Math.min(img.height - pad - t, h + pad * 2);
        outline(() => { g.beginPath(); g.roundRect(l, t, w, h, 8 * dpr); });
        // 番号は枠の左上の角の外側（大きな欄は見出しを隠さないよう内側の右上）
        const big = w * h > img.width * img.height * 0.08;
        badge(big ? l + w - R - 10 * dpr : l - R * 0.3, big ? t : t - R * 0.3, i + 1);
      } else {
        const [x, y] = m.pt.map((v) => v * dpr);
        outline(() => { g.beginPath(); g.arc(x, y, 11 * dpr, 0, 7); });
        // 番号は点の左上（dir: [sx, sy] で向きを変える）
        const [sx, sy] = m.dir || [-1, -1];
        badge(x + sx * 24 * dpr, y + sy * 24 * dpr, i + 1);
      }
    });
    // 案内の画像は横 1400px までに縮める（スマホでも軽く）
    const s = Math.min(1, 1400 / img.width), o = new OffscreenCanvas(Math.round(img.width * s), Math.round(img.height * s));
    const og = o.getContext("2d"); og.imageSmoothingQuality = "high"; og.drawImage(c, 0, 0, o.width, o.height);
    const blob = await o.convertToBlob({ type: "image/jpeg", quality: 0.84 });
    const buf = new Uint8Array(await blob.arrayBuffer()); let s2 = ""; for (let i = 0; i < buf.length; i += 0x8000) s2 += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s2);
  }, { b64: png.toString("base64"), pts, dpr });
  const out = join(outDir, `${topic.id}.jpg`);
  writeFileSync(out, Buffer.from(jpg, "base64"));
  const missing = pts.map((p, i) => (p ? null : i + 1)).filter(Boolean);
  console.log(`${missing.length || errs.length ? "NG" : "ok"} ${topic.id}: 印 ${pts.length} 個` + (missing.length ? `（場所が見つからない: ${missing.join(", ")}）` : "") + (errs.length ? ` エラー: ${errs.join(" / ")}` : ""));
  if (missing.length || errs.length) failed = true;
  if (pts.length !== topic.steps.length) { console.log(`NG ${topic.id}: 印の数 ${pts.length} と手順の数 ${topic.steps.length} が違う`); failed = true; }
  await ctx.close();
}
await browser.close(); srv.close();
if (failed) process.exit(1);
