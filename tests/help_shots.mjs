// 使い方の案内の画面写真（web/help/<id>.jpg）を撮り、番号の印を付ける: node tests/help_shots.mjs
// 写すキャラはサンプルの歩く少女 samples/walking-girl/walk.chara.json（無ければ tests/sample_project.mjs の見本）。HELP_PROJECT=xxx.chara.json で差し替えられる。
// shot の部品・骨・パラメータ・アニメは名前（または番号）で指す。setup はツールの道具の呼び出し [名前, 入力] の列で、写す前に状態を作る。
// focus: [部品の名前, 倍率, 下へずらす画面の px] でその部品を中心に拡大して写す。
// 印の場所と手順は web/js/help.js の HELP_TOPICS（shot.marks）。手順の番号と印の番号が同じになる。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { serveWeb, playwright, web } from "./serve.mjs";
import { sampleProject } from "./sample_project.mjs";
import { HELP_TOPICS } from "../web/js/help.js";

const { chromium, devices } = playwright();
const srv = await serveWeb();
const girl = join(web, "..", "samples", "walking-girl", "walk.chara.json");
const projectFile = process.env.HELP_PROJECT || (existsSync(girl) ? girl : null);
const project = projectFile ? JSON.parse(readFileSync(projectFile, "utf8")) : sampleProject();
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
    const a = window.__app, call = window.web2dRig.call;
    for (const [name, input] of s.setup || []) await call(name, input);
    const p = a.project, pick = (list, v) => { const x = typeof v === "string" ? list.find((q) => q.name === v) : list[v]; if (!x) throw new Error("見つからない: " + v); return x.id; };
    const sel = {};
    if (s.select?.part != null) sel.part = pick(p.parts, s.select.part);
    if (s.mode === "source" && sel.part) sel.image = p.parts.find((q) => q.id === sel.part).imageId;
    if (s.select?.bone != null) sel.bone = pick(p.bones, s.select.bone);
    if (s.select?.param != null) sel.param = pick(p.params, s.select.param);
    await call("set_view", { mode: s.mode || "layout", select: sel, fit: true, ...(s.clip ? { clip: s.clip } : {}), ...(s.time != null ? { time: s.time } : {}) });
    if (sel.param && s.value != null) { a.paramEdit[sel.param] = s.value; await call("set_view", { mode: s.mode }); }
    if (s.focus) {
      const M = await import("/js/model.js"), q = p.parts.find((x) => x.name === s.focus[0]), bb = M.bboxOf(M.restVerts(q)), v = s.mode === "source" ? a.srcView : a.view;
      v.x = bb.minX + bb.w / 2; v.y = bb.minY + bb.h / 2; v.zoom *= s.focus[1]; v.y -= (s.focus[2] || 0) / v.zoom;
      await call("set_view", { mode: s.mode || "layout" });
    }
  }, shot);
  await page.waitForTimeout(400);
  if (shot.dialog === "export") { await page.click("#btnExport"); await page.waitForTimeout(300); }
  // 印の位置（CSS px）
  const pts = await page.evaluate(async (marks) => {
    const M = await import("/js/model.js"), G = await import("/js/geom.js");
    const a = window.__app, p = a.project, ov = document.getElementById("overlay").getBoundingClientRect();
    const v = a.mode === "source" ? a.srcView : a.view;
    const scr = ([x, y]) => [(x - v.x) * v.zoom + ov.width / 2 + ov.left, (y - v.y) * v.zoom + ov.height / 2 + ov.top];
    const clip = p.clips.find((c) => c.id === a.sel.clipId) || p.clips[0], posed = a.mode === "anim" || (a.mode === "weight" && a.weightPreview);
    const W = M.poseWorld(p, posed && clip ? M.clipPose(p, clip, a.time) : {});
    const pt = (q) => ({ pt: q });
    const P = (v) => (typeof v === "string" ? p.parts.find((q) => q.name === v) : p.parts[v]), B = (v) => (typeof v === "string" ? p.bones.find((q) => q.name === v) : p.bones[v]);
    return marks.map((m) => { const r0 = one(m); return r0 && m.dir ? { ...r0, dir: m.dir } : r0; });
    function one(m) {
      const box = (e) => { if (!e) return null; const as = e.closest("aside"); if (as) e.scrollIntoView({ block: "nearest" });
        const r = e.getBoundingClientRect(); if (!r.width) return null;
        // 一覧の欄の中の要素は、見えている範囲で切る
        const c = as ? as.getBoundingClientRect() : { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 }, l = Math.max(r.left, c.left), t = Math.max(r.top, c.top);
        return { rect: [l, t, Math.min(r.right, c.right) - l, Math.min(r.bottom, c.bottom) - t] }; };
      if (m.sel) return box(document.querySelector(m.sel));
      if (m.partRow != null) return box([...document.querySelectorAll("#partList li")].find((l) => l.textContent.trim().startsWith(P(m.partRow).name)));
      if (m.world) return pt(scr(m.world));
      // empty: [fx, fy] キャラ全体の休みの姿勢の外接の箱に対する割合の位置（1 より大きいと箱の外）
      if (m.empty) { const all = p.parts.flatMap((q) => M.restVerts(q)), bb = M.bboxOf(all); return pt(scr([bb.minX + bb.w * m.empty[0], bb.minY + bb.h * m.empty[1]])); }
      // partOutline: [部品, 点の番号] 素材の画像の上の輪郭の点（素材のモード）
      if (m.partOutline) return pt(scr(P(m.partOutline[0]).outline[m.partOutline[1]]));
      if (m.partCenter != null) { const bb = M.bboxOf(M.restVerts(P(m.partCenter))); return pt(scr([bb.minX + bb.w / 2, bb.minY + bb.h / 2])); }
      if (m.partPivot != null) { const q = P(m.partPivot); return pt(scr(G.apply(M.partMatrix(q), q.pivot))); }
      if (m.partVertex) return pt(scr(M.restVerts(P(m.partVertex[0]))[m.partVertex[1]]));
      if (m.boneTip != null) { const b = B(m.boneTip); return pt(scr(G.apply(W[b.id], [b.length, 0]))); }
      if (m.boneRoot != null) { const b = B(m.boneRoot); return pt(scr(G.apply(W[b.id], [0, 0]))); }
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
