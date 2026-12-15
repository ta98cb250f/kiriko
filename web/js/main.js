// 画面とその操作
import * as M from "./model.js";
import { apply, inv, dist, distToSegment, matAngle } from "./geom.js";
import { Renderer } from "./render.js";
import { ImageCache, chromaKey, hasTransparency, loadImageElement, partTexture, canvasToPngBytes, fileToDataURL } from "./textures.js";
import { outlineAt } from "./trace.js";
import { exportJson, FORMAT_MD, safeNames } from "./export.js";
import { makeZip } from "./zip.js";
import { readZip, projectFromZip } from "./unzip.js";
import { readPsd } from "./psd.js";
import { outlineOfAlpha } from "./trace.js";
import { saveLocal, loadLocal } from "./store.js";
import { installAgentTools } from "./agent.js";
import { HELP_TOPICS, HELP_FOR_MODE, helpTopic } from "./help.js";

const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;

// ---------- 状態 ----------
const app = {
  project: M.newProject(),
  mode: "source",
  sel: { imageId: null, partId: null, boneId: null, vert: -1, outlineVert: -1, keyTime: null },
  view: { x: 0, y: 0, zoom: 0.5 }, srcView: { x: 0, y: 0, zoom: 0.5 },
  time: 0, playing: false, speed: 1,
  srcTool: "auto", poly: [], rect: null,
  brush: { radius: 40, strength: 0.3 }, weightPreview: false,
  undo: [], redo: [], dirty: true, clipboard: null, paramEdit: {}, soft: null,
  mod: { shift: false, ctrl: false, alt: false, add: false, pan: false }, touch: 1,
};
window.__app = app; // 確認用
const images = new ImageCache();
const texCache = new Map(); // partId -> {sig, tex}
const glCanvas = $("gl"), ov = $("overlay"), og = ov.getContext("2d");
const R = new Renderer(glCanvas);

const P = () => app.project;
const curClip = () => P().clips.find((c) => c.id === app.sel.clipId) || P().clips[0] || null;
const selPart = () => P().parts.find((p) => p.id === app.sel.partId) || null;
const selBone = () => P().bones.find((b) => b.id === app.sel.boneId) || null;
const selImage = () => P().images.find((i) => i.id === app.sel.imageId) || null;

// ---------- 元に戻す ----------
const imageStore = new Map(); // id -> image（元に戻しても画像の中身は持ち続ける）
function snapshot() {
  const p = P();
  p.images.forEach((im) => imageStore.set(im.id, im));
  return JSON.stringify({ ...p, images: p.images.map((im) => im.id) });
}
function restore(s) {
  const o = JSON.parse(s);
  o.images = o.images.map((id) => imageStore.get(id)).filter(Boolean);
  app.project = o;
  fixSelection();
}
let lastSnap = null;
function commit() {
  M.cleanGlues(P()); M.cleanClips(P());
  const s = snapshot();
  if (s === lastSnap) return;
  if (lastSnap !== null) { app.undo.push(lastSnap); if (app.undo.length > 200) app.undo.shift(); }
  lastSnap = s; app.redo = [];
  changed();
}
function undo() { if (!app.undo.length) return; app.redo.push(lastSnap); lastSnap = app.undo.pop(); restore(lastSnap); changed(true); }
function redo() { if (!app.redo.length) return; app.undo.push(lastSnap); lastSnap = app.redo.pop(); restore(lastSnap); changed(true); }

let saveTimer = 0;
function changed(skipSave) {
  app.dirty = true;
  refreshLists(); refreshProps(); refreshTimelineBar();
  { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveLocal(P()).catch((e) => console.warn("autosave", e)), 800); }
}
function redraw() { app.dirty = true; }

function fixSelection() {
  const p = P();
  if (!p.images.find((i) => i.id === app.sel.imageId)) app.sel.imageId = p.images[0]?.id || null;
  if (!p.parts.find((x) => x.id === app.sel.partId)) app.sel.partId = null;
  if (!p.bones.find((x) => x.id === app.sel.boneId)) app.sel.boneId = null;
  if (!p.clips.find((x) => x.id === app.sel.clipId)) app.sel.clipId = p.clips[0]?.id || null;
}

// ---------- 座標 ----------
const curView = () => (app.mode === "source" ? app.srcView : app.view);
function toWorld(sx, sy) { const v = curView(); return [(sx - ov.clientWidth / 2) / v.zoom + v.x, (sy - ov.clientHeight / 2) / v.zoom + v.y]; }
function toScreen(p) { const v = curView(); return [(p[0] - v.x) * v.zoom + ov.clientWidth / 2, (p[1] - v.y) * v.zoom + ov.clientHeight / 2]; }

// ---------- 姿勢と頂点 ----------
function usePose() { return app.mode === "anim" || (app.mode === "weight" && app.weightPreview); }
function currentPose() { return usePose() ? M.clipPose(P(), curClip(), app.time) : {}; }
// パラメータの値: アニメはキー、変形のモードはスライダー
function currentValues(t = app.time) {
  if (app.mode === "anim" || (app.mode === "weight" && app.weightPreview)) return M.paramValues(P(), curClip(), t);
  if (app.mode === "deform") return M.paramValues(P(), null, 0, app.paramEdit);
  return null;
}
function currentAnim() { return usePose() && curClip() ? { clip: curClip(), t: app.time } : null; }
function computeFrame(pose) {
  const { W, S } = M.skinMatrices(P(), pose);
  const values = currentValues(), anim = currentAnim(), verts = M.posedVerts(P(), S, values, anim);
  const states = usePose() ? M.clipPartState(P(), curClip(), app.time) : M.clipPartState(P(), null, 0);
  return { W, S, verts, states, values, anim };
}

function partTex(part) {
  const img = images.get(part.imageId);
  if (!img) return null;
  const sig = JSON.stringify([part.outline, part.mesh.verts.length, M.bboxOf(part.mesh.verts), part.imageId, P().images.find((i) => i.id === part.imageId)?.src.length]);
  const c = texCache.get(part.id);
  if (c && c.sig === sig) return c.tex;
  const tex = partTexture(part, img);
  texCache.set(part.id, { sig, tex });
  return tex;
}

function drawParts(frame, alpha = 1, tint = null, highlight = null, rr = R) {
  const order = P().parts.slice().sort((a, b) => frame.states[a.id].z - frame.states[b.id].z);
  for (const part of order) {
    if (!frame.states[part.id].visible) continue;
    const t = partTex(part);
    if (!t) continue;
    const uvs = part.mesh.verts.map((p) => [(p[0] - t.origin[0]) / t.w, (p[1] - t.origin[1]) / t.h]);
    const a = (highlight && highlight !== part.id ? alpha * 0.35 : alpha) * (frame.states[part.id].opacity ?? 1);
    const masks = M.clipMasks(P(), part);
    if (masks) {
      // クリッピングマスク: 見えているマスクの部品（不透明度つき）を別の面に描き、そのアルファで切り抜く
      rr.beginMask();
      for (const m of masks) {
        const mt = partTex(m); if (!mt || !frame.states[m.id].visible) continue;
        rr.draw(m.id, mt.canvas, frame.verts[m.id], m.mesh.verts.map((p) => [(p[0] - mt.origin[0]) / mt.w, (p[1] - mt.origin[1]) / mt.h]), m.mesh.tris, frame.states[m.id].opacity ?? 1);
      }
      rr.endMask();
    }
    rr.draw(part.id, t.canvas, frame.verts[part.id], uvs, part.mesh.tris, a, tint, masks ? { invert: !!part.clip.invert } : null);
  }
}

// ---------- アニメを画像のコマにする（スプライトシート・連番・動画） ----------
function frameAt(clip, t) {
  const p = P(), { W, S } = M.skinMatrices(p, M.clipPose(p, clip, t));
  const values = M.paramValues(p, clip, t), anim = { clip, t }, verts = M.posedVerts(p, S, values, anim);
  return { W, S, verts, states: M.clipPartState(p, clip, t), values, anim };
}
// 全部のコマが入る大きさの枠で、fps ごとにコマを描く。origin はコマの中の世界の原点 (0,0) の位置
function renderClipFrames(clip, fps, scale, pad = 4) {
  const n = Math.max(1, Math.round(clip.length * fps)), times = [];
  for (let i = 0; i < n + (clip.loop ? 0 : 1); i++) times.push(Math.min(clip.length, i / fps));
  const frames = times.map((t) => frameAt(clip, t));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of frames) for (const part of P().parts) if (f.states[part.id].visible) for (const [x, y] of f.verts[part.id]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!isFinite(x0)) throw new Error("見える部品がありません");
  x0 -= pad / scale; y0 -= pad / scale; x1 += pad / scale; y1 += pad / scale;
  const w = Math.min(4096, Math.ceil((x1 - x0) * scale)), h = Math.min(4096, Math.ceil((y1 - y0) * scale));
  const glc = document.createElement("canvas"), rr = new Renderer(glc);
  const out = frames.map((f) => {
    rr.begin({ x: x0, y: y0, zoom: scale }, w, h);
    drawParts(f, 1, null, null, rr);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(glc, 0, 0);
    return c;
  });
  rr.dispose();
  return { frames: out, times, w, h, origin: [Math.round(-x0 * scale * 1e4) / 1e4, Math.round(-y0 * scale * 1e4) / 1e4] };
}
async function spriteFiles(scale, fps, sheet, seq) {
  const files = [], names = safeNames(P().clips, "anim");
  for (const clip of P().clips) {
    const r = renderClipFrames(clip, fps, scale), nm = names[clip.id];
    if (sheet) {
      const cols = Math.max(1, Math.min(r.frames.length, Math.floor(8192 / r.w), Math.ceil(Math.sqrt(r.frames.length * r.h / r.w))));
      const rows = Math.ceil(r.frames.length / cols);
      const c = document.createElement("canvas"); c.width = cols * r.w; c.height = rows * r.h;
      const g = c.getContext("2d");
      const rects = r.frames.map((f, i) => { const x = (i % cols) * r.w, y = Math.floor(i / cols) * r.h; g.drawImage(f, x, y); return { x, y, w: r.w, h: r.h, time: Math.round(r.times[i] * 1e7) / 1e7 }; });
      files.push({ name: `sprites/${nm}.png`, data: await canvasToPngBytes(c) });
      files.push({ name: `sprites/${nm}.json`, data: new TextEncoder().encode(JSON.stringify({
        description: `アニメ「${clip.name}」を ${fps} fps で描いたスプライトシート。frames を左上から順に表示する。origin は各コマの中でキャラクターの原点（ツールの座標 0,0）が来る位置（px）`,
        image: `${nm}.png`, fps, loop: !!clip.loop, length: clip.length, frameWidth: r.w, frameHeight: r.h, columns: cols, rows, scale, origin: r.origin, frames: rects }, null, 1)) });
    }
    if (seq) for (const [i, f] of r.frames.entries()) files.push({ name: `sprites/${nm}/${String(i).padStart(4, "0")}.png`, data: await canvasToPngBytes(f) });
  }
  return files;
}
// 今のアニメを動画に（MediaRecorder。再生と同じ時間がかかる）
async function exportVideo() {
  const clip = curClip(); if (!clip) return flash("アニメがありません");
  const fps = parseInt($("expFps").value) || 30, scale = parseFloat($("expScale").value) || 1, bg = $("expBg").value;
  const r = renderClipFrames(clip, fps, scale);
  const c = document.createElement("canvas"); c.width = r.w + (r.w % 2); c.height = r.h + (r.h % 2);
  const g = c.getContext("2d");
  const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("このブラウザは動画の書き出しに対応していません");
  const draw = (i) => { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); g.drawImage(r.frames[i % r.frames.length], 0, 0); };
  draw(0);
  const stream = c.captureStream(fps), rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 }), chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (rec.onstop = res));
  rec.start();
  const loops = clip.loop ? 3 : 1, total = r.frames.length * loops;
  flash(`動画を書き出し中（${(total / fps).toFixed(1)} 秒）…`);
  for (let i = 1; i <= total; i++) { await new Promise((res) => setTimeout(res, 1000 / fps)); draw(i); }
  await new Promise((res) => setTimeout(res, 1000 / fps));
  rec.stop(); await done;
  const ext = type.includes("mp4") ? "mp4" : "webm";
  download(new Blob(chunks, { type: type.split(";")[0] }), `${P().name || "character"}_${clip.name}.${ext}`);
  flash("動画を書き出しました");
}

// ---------- 描画 ----------
let lastFrame = null;
function render() {
  const w = ov.clientWidth, h = ov.clientHeight, dpr = window.devicePixelRatio || 1;
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (ov.width !== W || ov.height !== H) { ov.width = W; ov.height = H; }
  og.setTransform(dpr, 0, 0, dpr, 0, 0);
  og.clearRect(0, 0, w, h);
  const v = curView();
  R.begin({ x: v.x - w / 2 / v.zoom, y: v.y - h / 2 / v.zoom, zoom: v.zoom * dpr }, W, H);
  if (app.mode === "source") { renderSource(); return; }
  const frame = (lastFrame = computeFrame(currentPose()));
  // 前後のキー（オニオンスキン）
  if (app.mode === "anim" && $("chkOnion").checked && curClip()) {
    const ks = M.allKeyTimes(curClip());
    const prev = [...ks].reverse().find((t) => t < app.time - 1e-4), next = ks.find((t) => t > app.time + 1e-4);
    for (const [t, col] of [[prev, [1, 0.3, 0.3, 0.6]], [next, [0.3, 0.6, 1, 0.6]]]) {
      if (t === undefined) continue;
      const { S } = M.skinMatrices(P(), M.clipPose(P(), curClip(), t));
      const f = { verts: {}, states: M.clipPartState(P(), curClip(), t) };
      const vals = M.paramValues(P(), curClip(), t);
      f.verts = M.posedVerts(P(), S, vals, { clip: curClip(), t });
      drawParts(f, 0.3, col);
    }
  }
  const hl = app.mode === "mesh" || app.mode === "weight" ? app.sel.partId : null;
  drawParts(frame, 1, null, hl);
  // 原点
  const o = toScreen([0, 0]);
  og.strokeStyle = "#fff6"; og.lineWidth = 1;
  og.beginPath(); og.moveTo(o[0] - 12, o[1]); og.lineTo(o[0] + 12, o[1]); og.moveTo(o[0], o[1] - 12); og.lineTo(o[0], o[1] + 12); og.stroke();
  const part = selPart();
  if (app.mode === "layout" && part) drawPartBox(frame, part);
  if (app.mode === "mesh" && part) { drawMesh(frame.verts[part.id], part, true); drawGlues(frame, part); }
  if (app.mode === "weight" && part) drawWeights(frame.verts[part.id], part);
  if (app.mode === "deform") drawDeform(frame);
  if (app.mode === "anim" && app.mod.deform) drawAnimDeform(frame);
  if (app.mode === "bone" || app.mode === "anim" || app.mode === "weight") drawBones(frame.W);
  if (app.mode === "weight" && part && brushPos) {
    const s = toScreen(brushPos);
    og.strokeStyle = "#fffa"; og.beginPath(); og.arc(s[0], s[1], app.brush.radius * curView().zoom, 0, 7); og.stroke();
  }
  if (app.mode === "bone" && boneDraft) {
    const a = toScreen(boneDraft.a), b = toScreen(boneDraft.b);
    og.strokeStyle = "#ff0"; og.lineWidth = 2; og.beginPath(); og.moveTo(...a); og.lineTo(...b); og.stroke();
  }
}

function renderSource() {
  const im = selImage();
  if (!im) return;
  const c = images.get(im.id);
  if (!c) return;
  R.draw("img:" + im.id, c, [[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]], [[0, 0], [1, 0], [1, 1], [0, 1]], [[0, 1, 2], [0, 2, 3]]);
  og.lineWidth = 1;
  const tl = toScreen([0, 0]), br = toScreen([c.width, c.height]);
  og.strokeStyle = "#0008"; og.strokeRect(tl[0], tl[1], br[0] - tl[0], br[1] - tl[1]);
  for (const part of P().parts.filter((p) => p.imageId === im.id)) {
    const sel = part.id === app.sel.partId;
    og.strokeStyle = sel ? "#ffd400" : "#38d9ff"; og.lineWidth = sel ? 2 : 1;
    og.beginPath(); part.outline.forEach((p, i) => { const s = toScreen(p); i ? og.lineTo(...s) : og.moveTo(...s); }); og.closePath(); og.stroke();
    const s0 = toScreen(part.outline[0]);
    og.fillStyle = og.strokeStyle; og.font = "12px sans-serif"; og.fillText(part.name, s0[0] + 4, s0[1] - 4);
    if (sel) for (const [i, p] of part.outline.entries()) { const s = toScreen(p); og.fillStyle = i === app.sel.outlineVert ? "#f40" : "#ffd400"; og.fillRect(s[0] - 3, s[1] - 3, 6, 6); }
  }
  if (app.poly.length) {
    og.strokeStyle = "#f0f"; og.lineWidth = 2; og.beginPath();
    app.poly.forEach((p, i) => { const s = toScreen(p); i ? og.lineTo(...s) : og.moveTo(...s); });
    if (mouseWorld) og.lineTo(...toScreen(mouseWorld));
    og.stroke();
    app.poly.forEach((p) => { const s = toScreen(p); og.fillStyle = "#f0f"; og.fillRect(s[0] - 3, s[1] - 3, 6, 6); });
  }
  if (app.rect) {
    const a = toScreen(app.rect[0]), b = toScreen(app.rect[1]);
    og.strokeStyle = "#f0f"; og.lineWidth = 2; og.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]);
  }
}

function drawPartBox(frame, part) {
  const V = frame.verts[part.id].slice(0, part.mesh.nOutline);
  og.strokeStyle = "#ffd400"; og.lineWidth = 1.5; og.beginPath();
  V.forEach((p, i) => { const s = toScreen(p); i ? og.lineTo(...s) : og.moveTo(...s); }); og.closePath(); og.stroke();
  const c = toScreen(apply(M.partMatrix(part), part.pivot));
  og.fillStyle = "#ffd400"; og.beginPath(); og.arc(c[0], c[1], 4, 0, 7); og.fill();
}

function drawMesh(V, part, editable) {
  og.lineWidth = 1; og.strokeStyle = "#ffffffa0"; og.beginPath();
  for (const [a, b, c] of part.mesh.tris) { const A = toScreen(V[a]), B = toScreen(V[b]), C = toScreen(V[c]); og.moveTo(...A); og.lineTo(...B); og.lineTo(...C); og.closePath(); }
  og.stroke();
  if (!editable) return;
  V.forEach((p, i) => {
    const s = toScreen(p);
    og.fillStyle = i === app.sel.vert ? "#f40" : i < part.mesh.nOutline ? "#ffd400" : "#38d9ff";
    og.fillRect(s[0] - 3, s[1] - 3, 6, 6);
  });
}

// 変形の点の選択（まとめて動かす）。app.sel.dpoints は今の部品（か格子）の点の番号
function dsel() { return (app.sel.dpoints ||= []); }
function clearDsel() { app.sel.dpoints = []; app.sel.dpoint = -1; }
// やわらかく動かす半径（標準）。app.soft が null なら点の広がりの 20%（部品の大きさに合わせる）。「1点だけ」のときは 0
function effSoft(pts) {
  if (app.mod.single) return 0;
  if (app.soft != null) return app.soft;
  if (!pts || !pts.length) return 0;
  const bb = M.bboxOf(pts); return Math.round(0.2 * Math.hypot(bb.w, bb.h));
}
// 点を押した・範囲を囲んだときの共通の処理。動かすときは onMove(factors, dw) を呼ぶ。何もしなければ false
function downPoints(p, pts, onStart) {
  const sel = dsel().filter((i) => i < pts.length);
  // 選んだ点の近く（少し広め）を押したら、選んだ点のまとまりごと動かす
  let i = nearPoint(p, sel.map((k) => pts[k]), 14); i = i >= 0 ? sel[i] : nearPoint(p, pts, 9);
  if (app.mod.box) {
    // 範囲選択: ドラッグで四角に囲んだ点を足す。動かさずに離したら、その点を選ぶ・外す
    app.rect = [p, p];
    drag = { move: (q) => (app.rect[1] = q), up: () => {
      const [a, b] = app.rect; app.rect = null;
      if (dist(a, b) < tol(6)) { if (i >= 0) { const k = sel.indexOf(i); if (k >= 0) sel.splice(k, 1); else sel.push(i); app.sel.dpoints = sel; } }
      else app.sel.dpoints = [...new Set([...sel, ...M.pointsInRect(pts, a, b)])];
      changed();
    } };
    return true;
  }
  if (i < 0) return false;
  if (!sel.includes(i)) app.sel.dpoints = [i];
  app.sel.dpoint = i;
  const f = M.softFactors(pts, app.sel.dpoints, effSoft(pts)), move = onStart(i);
  if (!move) return true;
  drag = { move: (q) => move(f, [q[0] - p[0], q[1] - p[1]]) };
  return true;
}
// 点の色: 選んだ点は赤、やわらかく一緒に動く点は橙の濃さで
function drawPoints(pts, color, size = 8) {
  const rad = effSoft(pts), f = M.softFactors(pts, dsel().filter((i) => i < pts.length), rad);
  pts.forEach((g, i) => { const q = toScreen(g), s = f[i] >= 1 ? size + 2 : size;
    og.fillStyle = f[i] >= 1 ? "#f40" : f[i] > 0 ? `rgba(255,${Math.round(200 - 120 * f[i])},64,${0.5 + 0.5 * f[i]})` : color; og.fillRect(q[0] - s / 2, q[1] - s / 2, s, s); });
  if (app.rect) { const a = toScreen(app.rect[0]), b = toScreen(app.rect[1]); og.strokeStyle = "#f0f"; og.lineWidth = 2; og.setLineDash([6, 4]); og.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); og.setLineDash([]); }
  // やわらかく動かす範囲: 選んだ点のまわりの円
  if (rad > 0) { og.strokeStyle = "#ffffff55"; og.lineWidth = 1; for (const i of dsel()) if (pts[i]) { const q = toScreen(pts[i]); og.beginPath(); og.arc(q[0], q[1], rad * curView().zoom, 0, 7); og.stroke(); } }
}
function selDeformer() { const part = selPart(); return part && part.deformer ? P().deformers.find((d) => d.id === part.deformer) : null; }
function drawDeform(frame) {
  const part = selPart();
  if (!part) return;
  const d = selDeformer();
  if (d) {
    const G = M.deformerPoints(P(), d, frame.values);
    og.strokeStyle = "#5ad1ff"; og.lineWidth = 1.2; og.beginPath();
    for (let j = 0; j < d.rows; j++) for (let i = 0; i < d.cols; i++) {
      const q = toScreen(G[j * d.cols + i]);
      if (i) { og.moveTo(...toScreen(G[j * d.cols + i - 1])); og.lineTo(...q); }
      if (j) { og.moveTo(...toScreen(G[(j - 1) * d.cols + i])); og.lineTo(...q); }
    }
    og.stroke();
    drawPoints(G, "#5ad1ff");
  } else { drawMesh(frame.verts[part.id], part, true); drawPoints(frame.verts[part.id], "#5ad1ff", 6); }
}

// アニメの中の変形: 格子は部品のいちばん重い骨と一緒に動かして見せる
function domSkin(part, S) {
  let best = null, bw = 0;
  for (const [id, ws] of Object.entries(part.weights)) { const s = ws.reduce((a, b) => a + (b || 0), 0); if (s > bw && S[id]) { bw = s; best = id; } }
  return best ? S[best] : [1, 0, 0, 1, 0, 0];
}
function vertSkin(part, i, S) {
  const m = [0, 0, 0, 0, 0, 0]; let sw = 0;
  for (const [id, ws] of Object.entries(part.weights)) { const w = ws[i] || 0; if (!w || !S[id]) continue; sw += w; for (let k = 0; k < 6; k++) m[k] += w * S[id][k]; }
  return sw > 1e-6 ? m.map((x) => x / sw) : [1, 0, 0, 1, 0, 0];
}
function animDeformHandles(frame, part) {
  const d = selDeformerOf(part);
  if (d) { const Sk = domSkin(part, frame.S); return { d, pts: M.deformerPoints(P(), d, frame.values, frame.anim).map((g) => apply(Sk, g)), lin: () => Sk }; }
  return { d: null, pts: frame.verts[part.id], lin: (i) => vertSkin(part, i, frame.S) };
}
function selDeformerOf(part) { return part && part.deformer ? P().deformers.find((x) => x.id === part.deformer) : null; }
function drawAnimDeform(frame) {
  const part = selPart(); if (!part) return;
  const { d, pts } = animDeformHandles(frame, part);
  if (d) {
    og.strokeStyle = "#ff9f40"; og.lineWidth = 1.2; og.beginPath();
    for (let j = 0; j < d.rows; j++) for (let i = 0; i < d.cols; i++) {
      const q = toScreen(pts[j * d.cols + i]);
      if (i) { og.moveTo(...toScreen(pts[j * d.cols + i - 1])); og.lineTo(...q); }
      if (j) { og.moveTo(...toScreen(pts[(j - 1) * d.cols + i])); og.lineTo(...q); }
    }
    og.stroke();
    drawPoints(pts, "#ffd28a");
  } else {
    og.lineWidth = 1; og.strokeStyle = "#ffffff80"; og.beginPath();
    for (const [a, b, c] of part.mesh.tris) { og.moveTo(...toScreen(pts[a])); og.lineTo(...toScreen(pts[b])); og.lineTo(...toScreen(pts[c])); og.closePath(); }
    og.stroke();
    drawPoints(pts, "#ffd28a", 6);
  }
}
function downAnimDeform(p) {
  const part = selPart();
  if (part && lastFrame) {
    const { d, pts, lin } = animDeformHandles(lastFrame, part);
    const done = downPoints(p, pts, (i) => {
      const clip = ensureClip(), t = snapTime(app.time); app.time = t;
      const key = d ? "deformer:" + d.id : "part:" + part.id, n = pts.length;
      const base = M.animDeformOffsets(clip, key, t, n) || new Array(n).fill(null).map(() => [0, 0]);
      // 画面のずれを、点ごとに休みの空間へ戻す（格子は部品の骨と一緒、頂点はその頂点の骨と一緒に動いている）
      const Li = pts.map((_, k) => { const L = lin(d ? i : k); return inv([L[0], L[1], L[2], L[3], 0, 0]); });
      return (f, dw) => M.setDeformKey(clip, key, t, base.map((b, k) => { const dr = apply(Li[k], dw); return [b[0] + dr[0] * f[k], b[1] + dr[1] * f[k]]; }));
    });
    if (done) return;
  }
  const hit = lastFrame && M.hitPart(P(), lastFrame.states, lastFrame.verts, p);
  if ((hit ? hit.id : null) !== app.sel.partId) clearDsel();
  app.sel.partId = hit ? hit.id : null; changed();
}

function heat(w) { // 0 青 → 1 赤
  const r = Math.round(255 * Math.min(1, w * 2)), g = Math.round(255 * (1 - Math.abs(w - 0.5) * 2)), b = Math.round(255 * Math.min(1, (1 - w) * 2));
  return `rgb(${r},${g},${b})`;
}
function drawWeights(V, part) {
  const ws = (app.sel.boneId && part.weights[app.sel.boneId]) || [];
  og.globalAlpha = 0.45;
  for (const [a, b, c] of part.mesh.tris) {
    const w = ((ws[a] || 0) + (ws[b] || 0) + (ws[c] || 0)) / 3;
    og.fillStyle = heat(w); og.beginPath(); og.moveTo(...toScreen(V[a])); og.lineTo(...toScreen(V[b])); og.lineTo(...toScreen(V[c])); og.closePath(); og.fill();
  }
  og.globalAlpha = 1;
  drawMesh(V, part, false);
  V.forEach((p, i) => { const s = toScreen(p); og.fillStyle = heat(ws[i] || 0); og.beginPath(); og.arc(s[0], s[1], 3, 0, 7); og.fill(); });
}

function boneEnds(W, b) { const m = W[b.id]; return [apply(m, [0, 0]), apply(m, [b.length, 0])]; }
function drawBones(W) {
  for (const b of P().bones) {
    const [h, t] = boneEnds(W, b).map(toScreen);
    const sel = b.id === app.sel.boneId;
    const dx = t[0] - h[0], dy = t[1] - h[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, wd = Math.min(8, l * 0.15);
    og.fillStyle = sel ? "#ffd400cc" : "#e0e0e099"; og.strokeStyle = sel ? "#000" : "#0009"; og.lineWidth = 1;
    og.beginPath(); og.moveTo(...h); og.lineTo(h[0] + dx * 0.15 + nx * wd, h[1] + dy * 0.15 + ny * wd); og.lineTo(...t); og.lineTo(h[0] + dx * 0.15 - nx * wd, h[1] + dy * 0.15 - ny * wd); og.closePath(); og.fill(); og.stroke();
    og.beginPath(); og.arc(h[0], h[1], 4, 0, 7); og.fillStyle = sel ? "#f40" : "#fff"; og.fill(); og.stroke();
    if (sel || app.mode === "bone") { og.fillStyle = "#fff"; og.font = "11px sans-serif"; og.fillText(b.name, (h[0] + t[0]) / 2 + nx * 10, (h[1] + t[1]) / 2 + ny * 10); }
  }
}

// ---------- 当たり判定 ----------
// 当たりの幅（画面の px）。指は太いので広げる
function tol(px) { return (px * (app.touch || 1)) / curView().zoom; }
function hitBone(p, W) {
  let best = null, bd = tol(8);
  for (const b of P().bones) {
    const [h, t] = boneEnds(W, b);
    const d = distToSegment(p, h, t);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}
function nearPoint(p, pts, px = 7) {
  let best = -1, bd = tol(px);
  pts.forEach((q, i) => { const d = dist(p, q); if (d < bd) { bd = d; best = i; } });
  return best;
}

// ---------- 入力 ----------
let drag = null, mouseWorld = null, brushPos = null, boneDraft = null, spaceDown = false;
ov.addEventListener("contextmenu", (e) => e.preventDefault());
// 描く画面・タイムライン・ボタンの上では文字の選択を始めない（CSS の user-select が効かない古い Safari 向け）
document.addEventListener("selectstart", (e) => { const t = e.target instanceof Element ? e.target : e.target?.parentElement; if (!t || !t.closest("input, textarea, select, .guide-body")) e.preventDefault(); });
$("tlCanvas").addEventListener("contextmenu", (e) => e.preventDefault());
ov.addEventListener("wheel", (e) => {
  e.preventDefault();
  const v = curView(), r = ov.getBoundingClientRect();
  const before = toWorld(e.clientX - r.left, e.clientY - r.top);
  v.zoom = Math.min(20, Math.max(0.02, v.zoom * Math.exp(-e.deltaY * 0.0015)));
  const after = toWorld(e.clientX - r.left, e.clientY - r.top);
  v.x += before[0] - after[0]; v.y += before[1] - after[1];
  redraw();
}, { passive: false });

// 画面の外の修飾キー（スマートフォン用のボタン）と合わせた入力
function withMods(e) {
  return { shiftKey: e.shiftKey || app.mod.shift, ctrlKey: e.ctrlKey || app.mod.ctrl, metaKey: e.metaKey, altKey: e.altKey || app.mod.alt, pointerType: e.pointerType };
}
const pointers = new Map(); // 画面に触れている指
let pinch = null, pending = null;
function local(e) { const r = ov.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
function startAction(p, ev) {
  ({ source: downSource, layout: downLayout, mesh: downMesh, bone: downBone, weight: downWeight, deform: downDeform, anim: downAnim })[app.mode](p, ev);
  redraw();
}
function abortDrag() {
  // 2本目の指が来たら、1本目で始めた操作を取り消す（最後に確定した状態へ戻す）
  if (drag && drag.kind !== "pan") { restore(lastSnap); changed(true); }
  drag = null; boneDraft = null; app.rect = null; pending = null;
}
ov.addEventListener("pointerdown", (e) => {
  ov.setPointerCapture(e.pointerId);
  const [sx, sy] = local(e), p = toWorld(sx, sy);
  app.touch = e.pointerType === "touch" ? 2.5 : e.pointerType === "pen" ? 1.5 : 1;
  pointers.set(e.pointerId, [sx, sy]);
  if (pointers.size === 2) {
    abortDrag();
    const [a, b] = [...pointers.values()], v = curView();
    pinch = { d0: Math.max(10, dist(a, b)), z0: v.zoom, w0: toWorld((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) };
    return;
  }
  if (pointers.size > 2 || pinch) return;
  if (e.button === 1 || e.button === 2 || spaceDown || app.mod.pan) { drag = { kind: "pan", sx, sy, vx: curView().x, vy: curView().y }; return; }
  if (e.button !== 0) return;
  // 指: 少し動くか離すまで始めない（2本指の操作と区別する）
  if (e.pointerType === "touch") { pending = { p, sx, sy, ev: withMods(e) }; return; }
  startAction(p, withMods(e));
});
ov.addEventListener("pointermove", (e) => {
  const [sx, sy] = local(e), p = toWorld(sx, sy);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, [sx, sy]);
  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()], v = curView();
    v.zoom = Math.min(20, Math.max(0.02, (pinch.z0 * dist(a, b)) / pinch.d0));
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    v.x = pinch.w0[0] - (mx - ov.clientWidth / 2) / v.zoom; v.y = pinch.w0[1] - (my - ov.clientHeight / 2) / v.zoom;
    redraw(); return;
  }
  mouseWorld = p;
  if (app.mode === "weight") brushPos = p;
  if (pending && Math.hypot(sx - pending.sx, sy - pending.sy) > 6) { const pd = pending; pending = null; startAction(pd.p, pd.ev); }
  if (drag) {
    if (drag.kind === "pan") { const v = curView(); v.x = drag.vx - (sx - drag.sx) / v.zoom; v.y = drag.vy - (sy - drag.sy) / v.zoom; }
    else drag.move(p, withMods(e));
  }
  redraw();
});
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (pinch) { if (pointers.size === 0) pinch = null; return; }
  if (pending) { const pd = pending; pending = null; startAction(pd.p, pd.ev); }
  if (drag && drag.up) drag.up(mouseWorld, withMods(e));
  if (drag && drag.kind !== "pan") commit();
  drag = null; redraw();
  if (e.pointerType === "touch") brushPos = null;
}
ov.addEventListener("pointerup", endPointer);
ov.addEventListener("pointercancel", (e) => { pointers.delete(e.pointerId); pending = null; if (pointers.size === 0) pinch = null; if (drag) abortDrag(); redraw(); });
ov.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") { brushPos = null; redraw(); } });
ov.addEventListener("dblclick", (e) => {
  const r = ov.getBoundingClientRect(), p = toWorld(e.clientX - r.left, e.clientY - r.top);
  if (app.mode === "mesh") addMeshVertex(p);
  if (app.mode === "source" && app.srcTool === "poly" && app.poly.length >= 3) closePoly();
});

// ---------- 画面のボタン（修飾キー・キーボードの代わり） ----------
function refreshModbar() {
  const bar = $("modbar"); bar.innerHTML = "";
  const tog = (label, key, title) => { const b = document.createElement("button"); b.textContent = label; b.title = title || ""; if (app.mod[key]) b.classList.add("active"); b.onclick = () => { const v = !app.mod[key]; for (const k of ["shift", "ctrl", "alt", "add"]) if (k !== key && excl.includes(k) && excl.includes(key)) app.mod[k] = false; app.mod[key] = v; refreshModbar(); refreshHint(); }; bar.append(b); };
  const act = (label, fn, title) => { const b = document.createElement("button"); b.textContent = label; b.title = title || ""; b.onclick = () => { fn(); redraw(); }; bar.append(b); };
  const excl = ["shift", "ctrl", "alt", "add", "deform"];
  tog("✋ 移動", "pan", "画面を動かす（指1本で）");
  act("全体", fitView, "全体を表示 (F)");
  if (app.mode === "source") {
    if (app.srcTool === "poly") { act("閉じる", closePoly, "多角形を閉じて部品に (Enter)"); act("1点戻す", () => app.poly.pop(), "(Backspace)"); act("やめる", () => (app.poly = []), "(Esc)"); }
    act("削除", doDelete, "選んだ部品を消す (Delete)");
  }
  if (app.mode === "layout") { tog("回す", "shift", "ドラッグで回す (Shift)"); act("削除", doDelete, "(Delete)"); }
  if (app.mode === "mesh") { tog("頂点を足す", "add", "タップで頂点を足す（ダブルクリックと同じ）"); act("頂点を消す", deleteMeshVertex, "(Delete)"); }
  if (app.mode === "bone") { tog("子の骨を作る", "shift", "ドラッグで選んだ骨の子を作る (Shift)"); tog("子を動かさない", "alt", "(Alt)"); act("削除", deleteBone, "(Delete)"); }
  if (app.mode === "weight") { tog("減らす", "shift", "塗ると減る (Shift)"); tog("骨を選ぶ", "ctrl", "タップで骨を選ぶ (Ctrl)"); }
  const pointTools = () => { tog("1点だけ", "single", "選んだ点だけを動かす（まわりを一緒に動かさない）"); tog("範囲選択", "box", "ドラッグで囲んだ点を選ぶ（足していく）。点をタップで選ぶ・外す"); act("選択を解除", clearDsel, "選んだ点を外す"); };
  if (app.mode === "deform") { pointTools(); act("形を消す", () => clearShapeAtValue(), "今の値の形を消す"); }
  if (app.mode === "anim") { tog("変形", "deform", "部品の格子・頂点を動かして、この時刻の変形のキーにする"); if (app.mod.deform) pointTools(); tog("動かす", "ctrl", "骨を回さずに動かす (Ctrl)"); tog("IK", "alt", "骨の先を目標へ（親と2本） (Alt)"); act("キーを消す", deleteKeys, "(Delete)"); }
  const q = document.createElement("button"); q.className = "q"; q.textContent = "?"; q.title = "このモードの使い方"; q.dataset.help = HELP_FOR_MODE[app.mode] || "start"; bar.append(q);
}
function doDelete() {
  if (app.mode === "mesh") deleteMeshVertex();
  else if (app.mode === "anim") deleteKeys();
  else if (app.mode === "bone") deleteBone();
  else if (app.mode === "layout" || app.mode === "source") deletePart();
}

// --- 素材 ---
function downSource(p, e) {
  const im = selImage();
  if (!im) return;
  const part = selPart();
  if (part && part.imageId === im.id) {
    const i = nearPoint(p, part.outline);
    if (i >= 0 && app.poly.length === 0) {
      app.sel.outlineVert = i;
      drag = { move: (q) => { part.outline[i] = [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]; }, up: () => { const old = part.mesh.verts.map((v) => v.slice()); M.remesh(part, P().settings.meshStep); M.syncWeights(P(), part, old); M.syncPartShapes(P(), part, old); M.syncGlues(P(), part); } };
      return;
    }
  }
  if (app.srcTool === "auto") {
    const c = images.get(im.id);
    const out = outlineAt(c, p[0], p[1], 1.2);
    if (!out || out.length < 3) { flash("透明でない画素の上をクリックしてください（背景が透明な画像で使えます）"); return; }
    addPart(out);
  } else if (app.srcTool === "poly") {
    if (app.poly.length >= 3 && dist(p, app.poly[0]) < tol(8)) { closePoly(); return; }
    app.poly.push(p);
  } else if (app.srcTool === "rect") {
    app.rect = [p, p];
    drag = { move: (q) => (app.rect[1] = q), up: () => {
      const [a, b] = app.rect; app.rect = null;
      if (Math.abs(a[0] - b[0]) < 3 || Math.abs(a[1] - b[1]) < 3) return;
      addPart([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]);
    } };
  } else {
    // 選択: 輪郭の中をクリックで部品を選ぶ
    const hit = P().parts.filter((x) => x.imageId === im.id).reverse().find((x) => pointInPoly(p, x.outline));
    app.sel.partId = hit ? hit.id : null; changed();
  }
}
function pointInPoly(p, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c; } return c; }
function closePoly() { const pts = app.poly.filter((q, i, a) => i === 0 || dist(q, a[i - 1]) > 0.5); app.poly = []; if (pts.length >= 3) addPart(pts); }
function addPart(outline) {
  const im = selImage();
  const part = M.makePart(P(), im, outline);
  P().parts.push(part);
  M.autoWeights(P(), part);
  app.sel.partId = part.id;
  commit();
  flash(`「${part.name}」を作りました（頂点 ${part.mesh.verts.length}）`);
}

// --- 配置 ---
function downLayout(p, e) {
  const hit = lastFrame && M.hitPart(P(), lastFrame.states, lastFrame.verts, p);
  app.sel.partId = hit ? hit.id : null;
  if (!hit) { changed(); return; }
  const part = hit, x0 = part.x, y0 = part.y, r0 = part.rot || 0;
  const c = apply(M.partMatrix(part), part.pivot);
  const a0 = Math.atan2(p[1] - c[1], p[0] - c[0]);
  drag = { move: (q, ev) => {
    if (ev.shiftKey) part.rot = r0 + Math.atan2(q[1] - c[1], q[0] - c[0]) - a0;
    else { part.x = x0 + q[0] - p[0]; part.y = y0 + q[1] - p[1]; }
    if (part.weightMode === "auto") M.autoWeights(P(), part);
  } };
  changed();
}

// --- メッシュ ---
function downMesh(p) {
  const part = selPart();
  if (app.mod.add && part) { addMeshVertex(p); return; }
  if (part) {
    const V = M.restVerts(part);
    const i = nearPoint(p, V);
    if (i >= 0) {
      app.sel.vert = i;
      const Mi = inv(M.partMatrix(part));
      drag = { move: (q) => { const u = apply(Mi, q); part.mesh.verts[i] = [Math.round(u[0] * 10) / 10, Math.round(u[1] * 10) / 10]; },
        up: () => { M.retriangulate(part); if (part.weightMode === "auto") M.autoWeights(P(), part); } };
      refreshProps();
      return;
    }
  }
  const hit = lastFrame && M.hitPart(P(), lastFrame.states, lastFrame.verts, p);
  app.sel.partId = hit ? hit.id : null; app.sel.vert = -1;
  changed();
}
function addMeshVertex(p) {
  const part = selPart();
  if (!part) return;
  const u = apply(inv(M.partMatrix(part)), p);
  if (!pointInPoly(u, part.mesh.verts.slice(0, part.mesh.nOutline))) { flash("頂点は輪郭の中に足してください"); return; }
  const old = part.mesh.verts.map((v) => v.slice());
  part.mesh.verts.push([Math.round(u[0] * 10) / 10, Math.round(u[1] * 10) / 10]);
  M.retriangulate(part); M.syncWeights(P(), part, old); M.syncPartShapes(P(), part, old); M.syncGlues(P(), part);
  app.sel.vert = part.mesh.verts.length - 1;
  commit();
}
function deleteMeshVertex() {
  const part = selPart(), i = app.sel.vert;
  if (!part || i < 0) return;
  if (i < part.mesh.nOutline && part.mesh.nOutline <= 3) return;
  const old = part.mesh.verts.map((v) => v.slice());
  part.mesh.verts.splice(i, 1);
  if (i < part.mesh.nOutline) part.mesh.nOutline--;
  for (const id of Object.keys(part.weights)) part.weights[id].splice(i, 1);
  for (const sh of P().shapes) if (sh.target.kind === "part" && sh.target.id === part.id) sh.offsets.splice(i, 1);
  for (const c of P().clips) for (const k of (c.deforms || {})["part:" + part.id] || []) k.v.splice(i, 1);
  M.retriangulate(part);
  if (part.weightMode === "auto") M.autoWeights(P(), part);
  M.syncGlues(P(), part);
  void old;
  app.sel.vert = -1; commit();
}

// --- ボーン ---
function downBone(p, e) {
  const W = M.poseWorld(P(), {});
  const b = selBone();
  // 選んだ骨の根元・先をつかむ（Shift のときは新しい骨を作る）
  if (b && !e.shiftKey) {
    const [h, t] = boneEnds(W, b);
    if (dist(p, t) < tol(8)) return dragBoneTail(b, e);
    if (dist(p, h) < tol(8)) return dragBoneHead(b, p, e);
  }
  const hit = e.shiftKey ? null : hitBone(p, W);
  if (hit) {
    app.sel.boneId = hit.id; changed();
    const [h, t] = boneEnds(W, hit);
    if (dist(p, t) < dist(p, h) * 0.5) return dragBoneTail(hit, e);
    return dragBoneHead(hit, p, e);
  }
  // 新しい骨: 選んだ骨の先の近くから始めたら先に付ける
  let a = p;
  if (b) { const t = boneEnds(W, b)[1]; if (dist(p, t) < tol(16)) a = t; }
  boneDraft = { a, b: a };
  drag = { move: (q) => (boneDraft.b = q), up: () => {
    const { a, b: q } = boneDraft; boneDraft = null;
    const len = dist(a, q);
    if (len < tol(4)) return;
    const nb = { id: M.uid("b"), name: "骨" + (P().bones.length + 1), parent: b ? b.id : null, x: a[0], y: a[1], rot: Math.atan2(q[1] - a[1], q[0] - a[0]), length: len };
    P().bones.push(nb); app.sel.boneId = nb.id;
    M.cleanWeights(P());
  } };
}
function dragBoneHead(b, p, e) {
  const kids = e.altKey ? [] : M.descendants(P(), b.id);
  const start = [b, ...kids].map((x) => [x, x.x, x.y]);
  const tail = [b.x + Math.cos(b.rot) * b.length, b.y + Math.sin(b.rot) * b.length];
  drag = { move: (q) => {
    const dx = q[0] - p[0], dy = q[1] - p[1];
    if (e.altKey) { b.x = start[0][1] + dx; b.y = start[0][2] + dy; b.rot = Math.atan2(tail[1] - b.y, tail[0] - b.x); b.length = dist([b.x, b.y], tail); }
    else for (const [x, x0, y0] of start) { x.x = x0 + dx; x.y = y0 + dy; }
  }, up: () => M.cleanWeights(P()) };
}
function dragBoneTail(b, e) {
  const kids = e.altKey ? [] : M.descendants(P(), b.id);
  const r0 = b.rot, l0 = b.length;
  const k0 = kids.map((k) => ({ k, x: k.x, y: k.y, rot: k.rot }));
  drag = { move: (q) => {
    b.rot = Math.atan2(q[1] - b.y, q[0] - b.x); b.length = Math.max(1, dist([b.x, b.y], q));
    const d = b.rot - r0, s = b.length / l0, c = Math.cos(d), sn = Math.sin(d);
    for (const o of k0) {
      // 子は根元のまわりに回し、骨の向きに伸ばす（長さの比で根元からの距離を変える）
      const rx = o.x - b.x, ry = o.y - b.y;
      const ax = Math.cos(r0), ay = Math.sin(r0);
      const along = rx * ax + ry * ay, across = -rx * ay + ry * ax;
      const nx = along * s, X = nx * ax - across * ay, Y = nx * ay + across * ax;
      o.k.x = b.x + X * c - Y * sn; o.k.y = b.y + X * sn + Y * c; o.k.rot = o.rot + d;
    }
  }, up: () => M.cleanWeights(P()) };
}

// --- ウェイト ---
function downWeight(p, e) {
  const part = selPart();
  const W = lastFrame ? lastFrame.W : M.poseWorld(P(), {});
  const hb = hitBone(p, W);
  if (hb && (!part || e.ctrlKey || e.metaKey || !pointInPoly(p, lastFrame.verts[part.id].slice(0, part.mesh.nOutline)))) { app.sel.boneId = hb.id; changed(); return; }
  if (!part) {
    const hit = lastFrame && M.hitPart(P(), lastFrame.states, lastFrame.verts, p);
    app.sel.partId = hit ? hit.id : null; changed(); return;
  }
  if (!app.sel.boneId) { flash("塗る骨を選んでください（骨をクリック）"); return; }
  const paint = (q, ev) => {
    const V = lastFrame.verts[part.id], id = app.sel.boneId, rad = app.brush.radius;
    if (part.weightMode === "auto") part.weightMode = "manual";
    if (!part.weights[id]) part.weights[id] = new Array(V.length).fill(0);
    if (part.bones.length && !part.bones.includes(id)) part.bones.push(id);
    const sub = ev.shiftKey;
    V.forEach((v, i) => {
      const d = dist(v, q);
      if (d > rad) return;
      const f = app.brush.strength * (1 - d / rad);
      const old = part.weights[id][i] || 0, nw = Math.max(0, Math.min(1, old + (sub ? -f : f)));
      // ほかの骨の重みを比例して減らす・増やす
      const others = Object.keys(part.weights).filter((k) => k !== id);
      const rest = others.reduce((s, k) => s + (part.weights[k][i] || 0), 0);
      part.weights[id][i] = nw;
      if (rest > 1e-6) for (const k of others) part.weights[k][i] = ((part.weights[k][i] || 0) / rest) * (1 - nw);
      else if (nw < 1 && others.length) { const nearest = others[0]; part.weights[nearest][i] = 1 - nw; }
    });
  };
  paint(p, e);
  drag = { move: paint };
}

// --- 変形（デフォーマー） ---
function selParam() { return P().params.find((q) => q.id === app.sel.paramId) || null; }
function downDeform(p) {
  const part = selPart();
  if (part && lastFrame) {
    const d = selDeformer();
    const pts = d ? M.deformerPoints(P(), d, lastFrame.values) : lastFrame.verts[part.id];
    const done = downPoints(p, pts, () => {
      const param = selParam();
      if (!param) { flash("先に右の「パラメータを足す」で、この変形を動かすパラメータを作ってください"); return null; }
      const x = lastFrame.values[param.id];
      if (Math.abs(x - param.def) < 1e-6) { flash(`「${param.name}」のスライダーを既定値（${param.def}）以外にしてから形を作ってください`); return null; }
      const shape = M.editableShape(P(), param, d ? "deformer" : "part", d ? d.id : part.id, x);
      const base = shape.offsets.map((q) => q.slice());
      return (f, dw) => f.forEach((w, k) => { if (w) shape.offsets[k] = [base[k][0] + dw[0] * w, base[k][1] + dw[1] * w]; });
    });
    if (done) return;
  }
  const hit = lastFrame && M.hitPart(P(), lastFrame.states, lastFrame.verts, p);
  if ((hit ? hit.id : null) !== app.sel.partId) clearDsel();
  app.sel.partId = hit ? hit.id : null; app.sel.dpoint = -1;
  changed();
}

// --- アニメ ---
function ensureClip() {
  if (!curClip()) { const c = M.newClip("run"); P().clips.push(c); app.sel.clipId = c.id; }
  return curClip();
}
function downAnim(p, e) {
  if (app.mod.deform) return downAnimDeform(p);
  const W = lastFrame.W;
  let b = hitBone(p, W);
  const sb = selBone();
  if (sb) { const [h, t] = boneEnds(W, sb); if (dist(p, t) < tol(10) || dist(p, h) < tol(8)) b = sb; }
  if (!b) {
    const hit = M.hitPart(P(), lastFrame.states, lastFrame.verts, p);
    app.sel.partId = hit ? hit.id : null; app.sel.boneId = null; changed(); return;
  }
  app.sel.boneId = b.id;
  const clip = ensureClip(), t = snapTime(app.time);
  app.time = t;
  const pose0 = M.clipPose(P(), clip, t, { physics: false });
  const o0 = { rot: 0, x: 0, y: 0, sx: 1, ...(pose0[b.id] || {}) };
  if (e.altKey && b.parent) {
    drag = { move: (q) => ikTwo(clip, t, b, q) };
  } else if (e.ctrlKey || e.metaKey) {
    const parentW = b.parent ? W[b.parent] : [1, 0, 0, 1, 0, 0];
    const Pi = inv(parentW), p0 = apply(Pi, p);
    drag = { move: (q) => { const u = apply(Pi, q); M.setKey(clip, b.id, "x", t, o0.x + u[0] - p0[0]); M.setKey(clip, b.id, "y", t, o0.y + u[1] - p0[1]); } };
  } else {
    const h = apply(W[b.id], [0, 0]);
    const a0 = Math.atan2(p[1] - h[1], p[0] - h[0]);
    drag = { move: (q) => { let d = Math.atan2(q[1] - h[1], q[0] - h[0]) - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; M.setKey(clip, b.id, "rot", t, o0.rot + d); } };
  }
  changed();
}
// 骨 b の先を q へ: 親 a と b の2本を曲げる（今の曲がる向きを保つ）
function ikTwo(clip, t, b, q) {
  const a = M.boneById(P(), b.parent);
  for (let it = 0; it < 2; it++) {
    const pose = M.clipPose(P(), clip, t, { physics: false }), W = M.poseWorld(P(), pose);
    const pa = apply(W[a.id], [0, 0]), pb = apply(W[b.id], [0, 0]), pt = apply(W[b.id], [b.length, 0]);
    const l1 = dist(pa, pb), l2 = dist(pb, pt);
    let d = dist(pa, q);
    d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const cross = (pb[0] - pa[0]) * (pt[1] - pb[1]) - (pb[1] - pa[1]) * (pt[0] - pb[0]);
    const sign = cross >= 0 ? 1 : -1;
    const base = Math.atan2(q[1] - pa[1], q[0] - pa[0]);
    const A = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
    const wantA = base - sign * A;
    const curA = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]);
    const oa = pose[a.id] || {};
    M.setKey(clip, a.id, "rot", t, (oa.rot || 0) + wrap(wantA - curA));
    const pose2 = M.clipPose(P(), clip, t, { physics: false }), W2 = M.poseWorld(P(), pose2);
    const pb2 = apply(W2[b.id], [0, 0]), pt2 = apply(W2[b.id], [b.length, 0]);
    const want = Math.atan2(q[1] - pb2[1], q[0] - pb2[0]), cur = Math.atan2(pt2[1] - pb2[1], pt2[0] - pb2[0]);
    const ob = pose2[b.id] || {};
    M.setKey(clip, b.id, "rot", t, (ob.rot || 0) + wrap(want - cur));
  }
}
const wrap = (d) => { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
function snapTime(t) { const fps = P().settings.fps || 30; return Math.round(t * fps) / fps; }

// ---------- キーボード ----------
window.addEventListener("keydown", (e) => {
  if (e.target.matches("input, select, textarea")) return;
  if (e.code === "Space") {
    if (app.mode === "anim" && !drag) { togglePlay(); e.preventDefault(); return; }
    spaceDown = true; e.preventDefault(); return;
  }
  const k = e.key;
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.shiftKey ? redo() : undo(); e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { redo(); e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "s") { saveProjectFile(); e.preventDefault(); return; }
  if ("1234567".includes(k) && !e.ctrlKey) { setMode(["source", "layout", "mesh", "bone", "weight", "deform", "anim"][+k - 1]); return; }
  if (k === "f" || k === "F") { fitView(); return; }
  if (app.mode === "source") {
    if (k === "Enter") closePoly();
    if (k === "Escape") { app.poly = []; }
    if (k === "Backspace") { app.poly.pop(); e.preventDefault(); }
  }
  if (app.mode === "source" && k === "Delete" && app.poly.length) return;
  if (k === "Delete" || (k === "Backspace" && app.mode !== "source")) {
    if (app.mode !== "source" || !app.poly.length) doDelete();
  }
  if (app.mode === "anim" && (e.ctrlKey || e.metaKey) && !e.shiftKey && (k.toLowerCase() === "c" || k.toLowerCase() === "v") && !getSelection().toString()) {
    k.toLowerCase() === "c" ? copyFrame() : pasteFrame(); e.preventDefault(); return;
  }
  if (app.mode === "anim") {
    if (k === "k") keySelected(); if (k === "K") keyAll();
    if (k === ",") jumpKey(-1); if (k === ".") jumpKey(1);
    if (k === "ArrowLeft") { setTime(app.time - 1 / P().settings.fps); }
    if (k === "ArrowRight") { setTime(app.time + 1 / P().settings.fps); }
  }
  redraw();
});
window.addEventListener("keyup", (e) => { if (e.code === "Space") spaceDown = false; });

// ---------- 操作 ----------
function setMode(m) {
  app.mode = m; app.poly = []; app.sel.vert = -1;
  for (const k of Object.keys(app.mod)) app.mod[k] = false;
  refreshModbar();
  document.querySelectorAll("#modes button").forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
  if (m !== "anim") stopPlay();
  refreshProps(); refreshHint(); redraw();
}
function deletePart() {
  const part = selPart(); if (!part) return;
  P().parts = P().parts.filter((p) => p !== part);
  for (const c of P().clips) if (c.parts) delete c.parts[part.id];
  P().shapes = P().shapes.filter((sh) => !(sh.target.kind === "part" && sh.target.id === part.id));
  for (const c of P().clips) if (c.deforms) delete c.deforms["part:" + part.id];
  app.sel.partId = null; commit();
}
function deleteBone() {
  const b = selBone(); if (!b) return;
  for (const k of P().bones) if (k.parent === b.id) k.parent = b.parent;
  P().bones = P().bones.filter((x) => x !== b);
  for (const c of P().clips) delete c.tracks[b.id];
  M.cleanWeights(P());
  app.sel.boneId = null; commit();
}
function keySelected() {
  const b = selBone(); if (!b) { flash("骨を選んでください"); return; }
  const clip = ensureClip(), t = snapTime(app.time), o = M.clipPose(P(), clip, t, { physics: false })[b.id] || {};
  for (const ch of M.CHANNELS) M.setKey(clip, b.id, ch, t, o[ch] ?? M.DEFAULTS[ch]);
  commit();
}
function keyAll() {
  const clip = ensureClip(), t = snapTime(app.time), pose = M.clipPose(P(), clip, t, { physics: false });
  for (const b of P().bones) { const o = pose[b.id] || {}; for (const ch of M.CHANNELS) M.setKey(clip, b.id, ch, t, o[ch] ?? M.DEFAULTS[ch]); }
  commit();
}
function deleteKeys() {
  const clip = curClip(); if (!clip) return;
  const t = app.sel.keyTime ?? app.time;
  if (app.sel.keyAll && app.sel.keyTime != null) {
    const drop = (a) => a.filter((k) => Math.abs(k.t - t) > 1e-4);
    for (const g of [...Object.values(clip.tracks || {}), ...Object.values(clip.parts || {})]) for (const ch of Object.keys(g)) g[ch] = drop(g[ch]);
    for (const g of [clip.params || {}, clip.deforms || {}]) for (const id of Object.keys(g)) g[id] = drop(g[id]);
    app.sel.keyTime = null; app.sel.keyAll = false; commit(); return;
  }
  if (app.sel.keyDeform) {
    const a = clip.deforms?.[app.sel.keyDeform];
    if (a) clip.deforms[app.sel.keyDeform] = a.filter((k) => Math.abs(k.t - t) > 1e-4);
    app.sel.keyTime = null; app.sel.keyDeform = null; commit(); return;
  }
  if (app.sel.keyParam) {
    const a = clip.params?.[app.sel.keyParam];
    if (a) clip.params[app.sel.keyParam] = a.filter((k) => Math.abs(k.t - t) > 1e-4);
    app.sel.keyTime = null; app.sel.keyParam = null; commit(); return;
  }
  const ids = app.sel.keyBone ? [app.sel.keyBone] : app.sel.boneId ? [app.sel.boneId] : Object.keys(clip.tracks);
  for (const id of ids) { const tr = clip.tracks[id]; if (!tr) continue; for (const ch of M.CHANNELS) if (tr[ch]) tr[ch] = tr[ch].filter((k) => Math.abs(k.t - t) > 1e-4); }
  if (app.sel.keyPart && clip.parts?.[app.sel.keyPart]) for (const ch of ["visible", "z", "opacity"]) { const a = clip.parts[app.sel.keyPart][ch]; if (a) clip.parts[app.sel.keyPart][ch] = a.filter((k) => Math.abs(k.t - t) > 1e-4); }
  app.sel.keyTime = null; commit();
}
// 選んだキー（タイムラインで選んだ時刻と行。行がなければその時刻の全部のキー）
function selectedKeys() {
  const clip = curClip(), t = app.sel.keyTime;
  if (!clip || t == null) return [];
  const at = (a) => (a || []).filter((k) => Math.abs(k.t - t) < 1e-4);
  const out = [];
  const bones = app.sel.keyBone ? [app.sel.keyBone] : (app.sel.keyPart || app.sel.keyParam || app.sel.keyDeform) ? [] : Object.keys(clip.tracks);
  for (const id of bones) { const tr = clip.tracks[id]; if (tr) for (const ch of M.CHANNELS) out.push(...at(tr[ch])); }
  const any = !app.sel.keyBone && !app.sel.keyPart && !app.sel.keyParam && !app.sel.keyDeform;
  for (const [id, tr] of Object.entries(clip.parts || {})) if (any || app.sel.keyPart === id) out.push(...at(tr.opacity));
  for (const [id, a] of Object.entries(clip.params || {})) if (any || app.sel.keyParam === id) out.push(...at(a));
  for (const [id, a] of Object.entries(clip.deforms || {})) if (any || app.sel.keyDeform === id) out.push(...at(a));
  return out;
}
const EASE_OPTS = [["", "アニメの補間（なめらか / 直線）"], ["linear", "直線（一定の速さ）"], ["inout", "ゆっくり出て、ゆっくり止まる"], ["in", "ゆっくり出る（加速）"], ["out", "ゆっくり止まる（減速）"], ["step", "止める（次のキーでぱっと切り替え）"], ["custom", "自分で決める（ベジェ）"]];
function easeProps(el) {
  const keys = selectedKeys();
  if (!keys.length) return;
  el.append(h4(`緩急（${app.sel.keyTime.toFixed(3)} s のキー ${keys.length} 個 → 次のキーまで）`));
  const e0 = keys[0].ease, cur = e0 == null ? "" : Array.isArray(e0) ? "custom" : e0;
  const setAll = (e) => { for (const k of keys) { if (e == null) delete k.ease; else k.ease = Array.isArray(e) ? e.slice() : e; } commit(); };
  el.append(field("種類", cur, (v) => setAll(v === "" ? null : v === "custom" ? (M.easeCurve(e0) || [0.25, 0.1, 0.25, 1]) : v), { options: EASE_OPTS }));
  const bz = M.easeCurve(e0);
  if (Array.isArray(e0)) ["x1", "y1", "x2", "y2"].forEach((nm, i) => el.append(field(nm, e0[i], (v) => { const b = e0.slice(); b[i] = i % 2 === 0 ? Math.max(0, Math.min(1, v)) : v; setAll(b); }, { type: "number", step: "any" })));
  // 形の見本（横＝時間、縦＝値の割合）
  const c = document.createElement("canvas"); c.width = 160; c.height = 90; c.className = "easeview";
  const g = c.getContext("2d"), X = (u) => 10 + u * 140, Y = (v) => 80 - v * 70;
  g.strokeStyle = "#555"; g.strokeRect(X(0), Y(1), 140, 70);
  g.strokeStyle = "#ffd400"; g.lineWidth = 2; g.beginPath();
  for (let i = 0; i <= 50; i++) { const u = i / 50; const v = cur === "step" ? (u < 1 ? 0 : 1) : bz ? M.bezierEase(bz, u) : cur === "" && curClip().interp !== "linear" ? u * u * (3 - 2 * u) : u; i ? g.lineTo(X(u), Y(v)) : g.moveTo(X(u), Y(v)); }
  g.stroke();
  if (cur === "") { g.fillStyle = "#888"; g.font = "10px sans-serif"; g.fillText("前後のキーで決まる", X(0) + 4, Y(1) + 12); }
  el.append(c);
}
function jumpKey(dir) {
  const clip = curClip(); if (!clip) return;
  const ks = M.allKeyTimes(clip);
  const t = dir < 0 ? [...ks].reverse().find((x) => x < app.time - 1e-4) : ks.find((x) => x > app.time + 1e-4);
  if (t !== undefined) setTime(t);
}
function setTime(t) {
  const clip = curClip(), L = clip ? clip.length : 1;
  app.time = Math.max(0, Math.min(L, t));
  $("timeLabel").textContent = app.time.toFixed(3) + " s";
  refreshProps(); redraw(); drawTimeline();
}
let playStart = 0, playT0 = 0;
function togglePlay() { app.playing ? stopPlay() : startPlay(); }
function startPlay() { if (!curClip()) return; app.playing = true; playStart = performance.now(); playT0 = app.time; $("btnPlay").textContent = "■"; }
function stopPlay() { app.playing = false; $("btnPlay").textContent = "▶"; refreshProps(); }
function fitView() {
  if (app.mode === "source") {
    const c = selImage() && images.get(app.sel.imageId); if (!c) return;
    const v = app.srcView; v.x = c.width / 2; v.y = c.height / 2; v.zoom = Math.min(ov.clientWidth / c.width, ov.clientHeight / c.height) * 0.9;
  } else {
    const pts = []; for (const part of P().parts) pts.push(...M.restVerts(part)); for (const b of P().bones) pts.push([b.x, b.y]);
    if (!pts.length) return;
    const bb = M.bboxOf(pts), v = app.view;
    v.x = bb.minX + bb.w / 2; v.y = bb.minY + bb.h / 2; v.zoom = Math.min(ov.clientWidth / (bb.w + 40), ov.clientHeight / (bb.h + 40)) * 0.9;
  }
  redraw();
}
let flashTimer = 0;
function flash(msg) { const h = $("hint"); h.textContent = msg; h.dataset.flash = "1"; clearTimeout(flashTimer); flashTimer = setTimeout(() => { delete h.dataset.flash; refreshHint(); }, 3500); }
function refreshHint() {
  if ($("hint").dataset.flash) return;
  $("hint").textContent = {
    source: { auto: "部品の上をクリック → 輪郭を自動でとって部品に", poly: "クリックで点 → 最初の点か Enter で閉じる（Backspace 1点戻す / Esc 取り消し）", rect: "ドラッグで矩形の部品", select: "輪郭の中をクリックで部品を選ぶ" }[app.srcTool] + "　|　選んだ部品の輪郭の点はドラッグで直せる",
    layout: "クリックで選ぶ・ドラッグで動かす・Shift+ドラッグで回す",
    mesh: "頂点をドラッグ・ダブルクリックで足す・Delete で消す",
    bone: "何もない所か Shift+ドラッグで骨を作る（選んだ骨の子、先の近くから始めると先につながる）・根元/先をドラッグで直す（Alt: 子を動かさない）",
    weight: "部品と骨を選んでドラッグで塗る（Shift で減らす / Ctrl+クリックで骨を選ぶ）",
    deform: "パラメータを選んでスライダーを動かし、格子の点（格子がなければ頂点）をドラッグで形を作る",
    anim: app.mod.deform ? "部品を選び、格子の点（なければ頂点）をドラッグで変形のキー" : "骨をドラッグで回す・Ctrl+ドラッグで動かす・Alt+ドラッグで先を目標へ（親と2本）・Space で再生",
  }[app.mode];
}

// ---------- 使い方の案内（画像つき） ----------
let guideId = "start";
function openGuide(id) {
  const t = helpTopic(id); guideId = t.id;
  $("guideTitle").textContent = t.title;
  $("guideLead").textContent = t.lead;
  const nav = $("guideNav"); nav.innerHTML = "";
  for (const x of HELP_TOPICS) { const b = document.createElement("button"); b.textContent = x.title.split("：")[0]; b.className = x.id === t.id ? "active" : ""; b.onclick = () => openGuide(x.id); nav.append(b); }
  const img = $("guideImg");
  $("guideFig").hidden = !t.shot;
  if (t.shot) { img.src = `help/${t.id}.jpg`; img.alt = t.title + "の画面"; $("guideImgLink").href = img.src; }
  const ol = $("guideSteps"); ol.innerHTML = "";
  t.steps.forEach((s, i) => { const li = document.createElement("li"); const n = document.createElement("span"); n.className = "badge"; n.textContent = i + 1; li.append(n, document.createTextNode(s)); ol.append(li); });
  const ul = $("guideTips"); ul.innerHTML = ""; ul.hidden = !t.tips?.length;
  for (const s of t.tips || []) { const li = document.createElement("li"); li.textContent = s; ul.append(li); }
  const i = HELP_TOPICS.indexOf(t);
  $("guidePrev").disabled = i === 0; $("guideNext").textContent = i === HELP_TOPICS.length - 1 ? "閉じる" : "次へ →";
  $("guideBody").scrollTop = 0;
  if (!$("dlgGuide").open) $("dlgGuide").showModal();
  nav.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "center" });
}

// ---------- 画像の読み込み ----------
// PSD: レイヤーごとに画像と部品を作る（位置・描く順・表示・不透明度はそのまま、グループの名前は説明へ）
async function importPsd(f) { return (await importPsdBytes(new Uint8Array(await f.arrayBuffer()), f.name)).length; }
async function importPsdBytes(bytes, fileName) {
  const psd = await readPsd(bytes);
  const base = fileName.replace(/\.[^.]+$/, ""), made = [];
  let n = 0, skipped = 0, blends = new Set();
  for (const L of psd.layers) {
    const alpha = new Uint8Array(L.width * L.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = L.rgba[i * 4 + 3];
    const outline = outlineOfAlpha(alpha, L.width, L.height);
    if (!outline) { skipped++; continue; }
    const c = document.createElement("canvas"); c.width = L.width; c.height = L.height;
    c.getContext("2d").putImageData(new ImageData(L.rgba, L.width, L.height), 0, 0);
    const rec = { id: M.uid("i"), name: `${base}/${[...L.groups, L.name].join("/")}`, src: c.toDataURL("image/png"), w: L.width, h: L.height };
    P().images.push(rec); imageStore.set(rec.id, rec); await images.ensure(rec);
    const part = M.makePart(P(), rec, outline, L.name || "レイヤー" + (n + 1));
    part.x += L.left; part.y += L.top; // ドキュメントの中の位置へ
    if (!L.visible) part.visible = false;
    if (L.opacity < 0.999) part.opacity = Math.round(L.opacity * 1000) / 1000;
    if (L.groups.length) part.description = "PSD のグループ: " + L.groups.join(" / ");
    if (L.blend !== "norm" && L.blend !== "pass") blends.add(L.blend);
    P().parts.push(part); M.autoWeights(P(), part);
    app.sel.imageId = rec.id; app.sel.partId = part.id; n++; made.push(part);
  }
  flash(`${fileName}: レイヤー ${n} 枚を部品にしました` + (skipped ? `（空のレイヤー ${skipped} 枚は飛ばした）` : "") + (blends.size ? `。描画モード（${[...blends].join(", ")}）は通常として扱います` : ""));
  return made;
}

async function addImageFiles(files) {
  let psdParts = 0;
  for (const f of files) {
    if (/\.ps[db]$/i.test(f.name)) { psdParts += await importPsd(f); continue; }
    await addImageSrc(await fileToDataURL(f), f.name, $("chkChroma").checked);
  }
  document.body.classList.remove("show-left", "show-right");
  if (psdParts) { setMode("layout"); fitView(); app.mode = "source"; fitView(); app.mode = "layout"; commit(); redraw(); return; }
  setMode("source"); fitView(); commit();
}

// 画像（data: URL）を素材に足す。chroma: 緑 (#00FF00) の背景を抜く（透過画像なら抜かない）
async function addImageSrc(src, fileName, chroma) {
  let keyed = false;
  if (chroma) {
    const im = await loadImageElement(src);
    // 透過画像（PNG・WebP など）はそのまま使う。緑抜きをすると緑の色まで消えるため
    if (hasTransparency(im)) flash(`${fileName}: 透過画像なので、そのまま使います（緑抜きはしません）`);
    else { src = chromaKey(im).toDataURL("image/png"); keyed = true; }
  }
  const im = await loadImageElement(src);
  const rec = { id: M.uid("i"), name: fileName.replace(/\.[^.]+$/, ""), src, w: im.naturalWidth, h: im.naturalHeight };
  P().images.push(rec); imageStore.set(rec.id, rec);
  await images.ensure(rec);
  app.sel.imageId = rec.id;
  return { image: rec, keyed };
}

// ---------- 保存・開く・書き出し ----------
function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
function saveProjectFile() { download(new Blob([JSON.stringify(P())], { type: "application/json" }), (P().name || "character") + ".chara.json"); }
async function openProject(obj) {
  if (!M.PROJECT_FORMATS.includes(obj.format)) throw new Error("このツールのプロジェクトではありません");
  M.ensureDeformData(obj);
  app.project = obj;
  for (const im of obj.images) { imageStore.set(im.id, im); await images.ensure(im); }
  texCache.clear(); app.undo = []; app.redo = []; lastSnap = snapshot();
  fixSelection(); $("projName").value = obj.name || "character";
  changed();
  // 両方の画面（素材・組み立て）を合わせる
  const m = app.mode; app.mode = "layout"; fitView(); app.mode = "source"; fitView(); app.mode = m; redraw();
}
// Pages のワークフローが各見本のプロジェクトを web/samples/ に写す
export const SAMPLES = {
  "walking-girl": { name: "横向きに歩く少女", url: "samples/walking-girl/walk.chara.json" },
  kohaku: { name: "左右を向く子ぎつね「コハク」", url: "samples/kohaku/kohaku.chara.json" },
  cmb: { name: "話すVTuber「マイクロ波背景放射」", url: "samples/cmb/cmb.chara.json" },
  "ribbon-90s": { name: "90年代アニメ風ダンス「リボンのリズム」", url: "samples/ribbon-90s/ribbon-90s.chara.json" },
};
async function openSample(id) {
  const s = SAMPLES[id]; if (!s) throw new Error("見本がありません: " + id);
  flash("見本を読み込み中…");
  const r = await fetch(new URL(s.url, document.baseURI));
  if (!r.ok) throw new Error(`${s.url} を読めません（${r.status}）`);
  await openProject(await r.json());
  setMode("anim"); fitView();
  flash(`見本「${s.name}」を開きました`);
}
// zip の中のファイルの情報（character.json の files 欄）
const FILE_KIND = { "FORMAT.md": ["format-doc", "text/markdown"], "project.chara.json": ["tool-project", "application/json"] };
function filesMeta(files, tex, names) {
  const byPath = {};
  for (const [id, t] of Object.entries(tex)) byPath[t.path] = { id, t };
  return files.map((f) => {
    const u = byPath[f.name];
    if (u) return { path: f.name, kind: "part-image", mime: "image/png", bytes: f.data.length, width: u.t.w, height: u.t.h, part: names[u.id], sourceImage: P().images.find((i) => i.id === P().parts.find((q) => q.id === u.id)?.imageId)?.name ?? null, sourceOrigin: u.t.origin };
    const [kind, mime] = FILE_KIND[f.name] || (/^sprites\/[^/]+\.png$/.test(f.name) ? ["spritesheet", "image/png"] : /^sprites\/[^/]+\.json$/.test(f.name) ? ["spritesheet-data", "application/json"] : /^sprites\/.+\/\d+\.png$/.test(f.name) ? ["frame-image", "image/png"] : ["other", "application/octet-stream"]);
    return { path: f.name, kind, mime, bytes: f.data.length };
  });
}
async function doExport() {
  const p = P();
  p.settings.exportScale = parseFloat($("expScale").value) || 1;
  p.settings.fps = parseInt($("expFps").value) || 30;
  const { zip } = await buildExport({ scale: p.settings.exportScale, fps: p.settings.fps, sheet: $("expSheet").checked, seq: $("expSeq").checked });
  download(new Blob([zip], { type: "application/zip" }), (p.name || "character") + ".zip");
  commit();
}
// 書き出しの中身（zip のファイル一覧と character.json）を作る
async function buildExport({ scale = 1, fps = 30, sheet = false, seq = false } = {}) {
  const p = P();
  const names = safeNames(p.parts, "part");
  const files = [], tex = {};
  for (const part of p.parts) {
    const t = partTex(part); if (!t) continue;
    const file = `parts/${names[part.id]}.png`;
    files.push({ name: file, data: await canvasToPngBytes(t.canvas) });
    tex[part.id] = { path: file, origin: t.origin, w: t.w, h: t.h };
  }
  const enc = new TextEncoder();
  files.push({ name: "FORMAT.md", data: enc.encode(FORMAT_MD) });
  if (sheet || seq) files.push(...(await spriteFiles(scale, fps, sheet, seq)));
  // このツールで開き直すためのプロジェクト全体（素材の画像を含む）
  files.push({ name: "project.chara.json", data: enc.encode(JSON.stringify(p)) });
  const json = exportJson(p, tex, { scale, fps, files: filesMeta(files, tex, names) });
  files.unshift({ name: "character.json", data: enc.encode(JSON.stringify(json, null, 1)) });
  const zip = makeZip(files);
  return { files, json, zip: zip instanceof Blob ? new Uint8Array(await zip.arrayBuffer()) : zip };
}
// 1コマを PNG に（アニメがなければ休みの姿勢）。AI が今の見た目を確かめるため
async function renderStill(clip, t, maxSize = 512) {
  const p = P();
  const f = clip ? frameAt(clip, t) : (() => { const { W, S } = M.skinMatrices(p, {}); const verts = {}; for (const part of p.parts) verts[part.id] = M.restVerts(part); return { W, S, verts, states: M.clipPartState(p, null, 0) }; })();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const part of p.parts) if (f.states[part.id].visible) for (const [x, y] of f.verts[part.id]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (!isFinite(x0)) throw new Error("見える部品がありません");
  const pad = 8, scale = Math.min(1, maxSize / Math.max(x1 - x0 + pad * 2, y1 - y0 + pad * 2));
  const w = Math.max(1, Math.ceil((x1 - x0 + pad * 2) * scale)), h = Math.max(1, Math.ceil((y1 - y0 + pad * 2) * scale));
  const glc = document.createElement("canvas"), rr = new Renderer(glc);
  rr.begin({ x: x0 - pad, y: y0 - pad, zoom: scale }, w, h);
  drawParts(f, 1, null, null, rr);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(glc, 0, 0);
  rr.dispose();
  return { dataUrl: c.toDataURL("image/png"), width: w, height: h, scale, origin: [Math.round((pad - x0) * scale * 100) / 100, Math.round((pad - y0) * scale * 100) / 100] };
}

// ---------- 左の一覧 ----------
function li(text, sel, onclick, extra = []) {
  const el = document.createElement("li");
  if (sel) el.className = "sel";
  const n = document.createElement("span"); n.className = "name"; n.textContent = text;
  el.append(...extra.filter((x) => x.tagName === "IMG"), n, ...extra.filter((x) => x.tagName !== "IMG"));
  el.onclick = onclick;
  return el;
}
function btn(text, title, fn) { const b = document.createElement("button"); b.textContent = text; b.title = title; b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; }
function refreshLists() {
  const p = P();
  const il = $("imageList"); il.innerHTML = "";
  for (const im of p.images) {
    const th = document.createElement("img"); th.src = im.src;
    il.append(li(`${im.name} (${im.w}×${im.h})`, im.id === app.sel.imageId, () => { app.sel.imageId = im.id; document.body.classList.remove("show-left"); setMode("source"); fitView(); refreshLists(); }, [th,
      btn("×", "画像を消す（この画像の部品も消える）", () => { if (!confirm(`画像「${im.name}」とその部品を消しますか`)) return; p.images = p.images.filter((x) => x !== im); p.parts = p.parts.filter((x) => x.imageId !== im.id); fixSelection(); commit(); })]));
  }
  const pl = $("partList"); pl.innerHTML = "";
  const order = p.parts.slice().sort((a, b) => b.z - a.z);
  order.forEach((part, i) => {
    const vis = btn(part.visible ? "👁" : "—", "表示", () => { part.visible = !part.visible; commit(); });
    const up = btn("▲", "手前へ", () => swapZ(order, i, i - 1));
    const dn = btn("▼", "奥へ", () => swapZ(order, i, i + 1));
    pl.append(li(part.name, part.id === app.sel.partId, () => { app.sel.partId = part.id; if (app.mode === "source") app.sel.imageId = part.imageId; changed(); }, [vis, up, dn]));
  });
  const bl = $("boneList"); bl.innerHTML = "";
  const depth = (b) => (b.parent ? 1 + depth(M.boneById(p, b.parent) || {}) : 0);
  const walk = (pid) => p.bones.filter((b) => (b.parent || null) === pid).forEach((b) => {
    bl.append(li("　".repeat(depth(b)) + b.name, b.id === app.sel.boneId, () => { app.sel.boneId = b.id; changed(); }));
    walk(b.id);
  });
  walk(null);
  // 親が消えた骨
  p.bones.filter((b) => b.parent && !M.boneById(p, b.parent)).forEach((b) => (b.parent = null));
  document.querySelectorAll("#modes button").forEach((b) => b.classList.toggle("active", b.dataset.mode === app.mode));
  $("btnUndo").disabled = !app.undo.length; $("btnRedo").disabled = !app.redo.length;
}
function swapZ(order, i, j) {
  if (j < 0 || j >= order.length) return;
  const a = order[i], b = order[j], z = a.z; a.z = b.z; b.z = z;
  commit();
}

// ---------- 右の設定 ----------
function field(label, value, onchange, opts = {}) {
  const l = document.createElement("label"); l.textContent = label;
  let inp;
  if (opts.options) { inp = document.createElement("select"); for (const [v, t] of opts.options) { const o = document.createElement("option"); o.value = v; o.textContent = t; inp.append(o); } inp.value = value; }
  else { inp = document.createElement("input"); inp.type = opts.type || "text"; if (opts.step) inp.step = opts.step; if (inp.type === "checkbox") inp.checked = !!value; else inp.value = value; }
  inp.onchange = () => { onchange(inp.type === "checkbox" ? inp.checked : inp.type === "number" ? parseFloat(inp.value) : inp.value); commit(); };
  l.append(inp); return l;
}
// 説明の欄（書き出しの JSON の description に入る。他の AI や人が読むためのもの）
function noteField(obj, placeholder = "何のためのものか（書き出しの JSON に入る）") {
  const l = document.createElement("label"); l.className = "note"; l.textContent = "説明";
  const t = document.createElement("textarea"); t.rows = 2; t.placeholder = placeholder; t.value = obj.description || "";
  t.onchange = () => { const v = t.value.trim(); if (v) obj.description = v; else delete obj.description; commit(); };
  l.append(t); return l;
}
const r2 = (x) => Math.round(x * 100) / 100;
function h4(t) { const e = document.createElement("h4"); e.textContent = t; return e; }
function para(t) { const e = document.createElement("p"); e.textContent = t; return e; }
function row(...els) { const d = document.createElement("div"); d.className = "row"; d.append(...els); return d; }
function button(text, fn, title = "") { const b = document.createElement("button"); b.textContent = text; b.title = title; b.onclick = fn; return b; }

function refreshProps() {
  const el = $("props"); el.innerHTML = "";
  const p = P(), part = selPart(), b = selBone();
  if (app.mode === "source") {
    el.append(h4("切り出し"));
    const tools = [["auto", "自動"], ["poly", "多角形"], ["rect", "矩形"], ["select", "選ぶ"]];
    el.append(row(...tools.map(([k, t]) => { const x = button(t, () => { app.srcTool = k; app.poly = []; refreshProps(); refreshModbar(); refreshHint(); redraw(); }); if (app.srcTool === k) x.classList.add("active"); return x; })));
    el.append(field("メッシュの間隔 (px)", p.settings.meshStep, (v) => (p.settings.meshStep = Math.max(6, v || 40)), { type: "number", step: 2 }));
    if (!p.images.length) el.append(para("左の「読み込む」で画像を追加してください。部品は元の画像の位置のまま並ぶので、全身の絵から切り出すとそのまま組み上がります。"));
  }
  if (part && ["source", "layout", "mesh", "weight", "anim"].includes(app.mode)) {
    el.append(h4("部品: " + part.name));
    el.append(field("名前", part.name, (v) => (part.name = v)));
    if (app.mode === "layout" || app.mode === "source") el.append(noteField(part, "例: 手前の上腕。ひじの裏まで描き足してある"));
    if (app.mode === "layout" || app.mode === "source") {
      el.append(field("X", r2(part.x), (v) => (part.x = v), { type: "number" }));
      el.append(field("Y", r2(part.y), (v) => (part.y = v), { type: "number" }));
      el.append(field("回転 (°)", r2((part.rot || 0) * DEG), (v) => (part.rot = v / DEG), { type: "number" }));
      el.append(field("倍率", part.scale || 1, (v) => (part.scale = v || 1), { type: "number", step: 0.05 }));
      el.append(slider({ name: "不透明度", min: 0, max: 1 }, part.opacity ?? 1, (v) => { if (v >= 0.999) delete part.opacity; else part.opacity = v; redraw(); }, () => commit()));
      el.append(row(button("複製", () => { const c = JSON.parse(JSON.stringify(part)); c.id = M.uid("p"); c.name += "_2"; c.z = Math.max(...p.parts.map((x) => x.z)) + 1; c.x += 20; p.parts.push(c); app.sel.partId = c.id; commit(); }),
        button("削除", deletePart), button("元の位置へ", () => { part.x = part.pivot[0]; part.y = part.pivot[1]; part.rot = 0; part.scale = 1; commit(); })));
      clipProps(el, part);
    }
    if (app.mode === "mesh") {
      el.append(para(`頂点 ${part.mesh.verts.length}（輪郭 ${part.mesh.nOutline}）・三角形 ${part.mesh.tris.length}`));
      let step = p.settings.meshStep;
      el.append(field("間隔 (px)", step, (v) => (step = p.settings.meshStep = Math.max(6, v || 40)), { type: "number", step: 2 }));
      el.append(row(button("作り直す", () => { const old = part.mesh.verts.map((v) => v.slice()); M.remesh(part, p.settings.meshStep); M.syncWeights(p, part, old); M.syncPartShapes(p, part, old); M.syncGlues(p, part); commit(); }, "輪郭からメッシュを作り直す"),
        button("頂点を消す", deleteMeshVertex)));
      glueProps(el, part);
    }
    if (app.mode === "weight") {
      el.append(h4("この部品を動かす骨"));
      const ids = M.partBones(p, part);
      el.append(para(part.bones.length ? "" : `何も選ばないと、いちばん近い骨とその親・子が候補（今: ${ids.map((id) => M.boneById(p, id).name).join("・")}）`));
      for (const bone of p.bones) el.append(field(bone.name, part.bones.includes(bone.id), (v) => { part.bones = v ? [...part.bones, bone.id] : part.bones.filter((x) => x !== bone.id); M.cleanWeights(p); }, { type: "checkbox" }));
      el.append(row(button("自動ウェイト", () => { part.weightMode = "auto"; M.autoWeights(p, part); commit(); }, "骨との距離から付け直す"),
        button("選んだ骨だけに付ける", () => { if (!b) return flash("骨を選んでください"); part.weightMode = "manual"; part.weights = { [b.id]: part.mesh.verts.map(() => 1) }; commit(); }, "部品を1本の骨で固く動かす")));
      el.append(para(part.weightMode === "auto" ? "今は自動（骨や配置を変えると付け直す）" : "今は手で塗った値"));
      el.append(h4("ブラシ"));
      el.append(field("半径 (px)", app.brush.radius, (v) => (app.brush.radius = Math.max(1, v)), { type: "number" }));
      el.append(field("強さ", app.brush.strength, (v) => (app.brush.strength = Math.max(0.01, Math.min(1, v))), { type: "number", step: 0.05 }));
      el.append(field("アニメの姿勢で確かめる", app.weightPreview, (v) => (app.weightPreview = v), { type: "checkbox" }));
    }
    if (app.mode === "anim") {
      const clip = curClip();
      el.append(para("表示・描画順の切り替え（差し替え）を今の時刻にキーとして入れる"));
      const st = M.clipPartState(p, clip, app.time)[part.id];
      el.append(row(button(st.visible ? "隠すキー" : "見せるキー", () => { M.setPartKey(ensureClip(), part.id, "visible", snapTime(app.time), !st.visible); commit(); }),
        button("手前へキー", () => { const zs = p.parts.map((x) => x.z); M.setPartKey(ensureClip(), part.id, "z", snapTime(app.time), Math.max(...zs) + 0.5); commit(); }),
        button("奥へキー", () => { const zs = p.parts.map((x) => x.z); M.setPartKey(ensureClip(), part.id, "z", snapTime(app.time), Math.min(...zs) - 0.5); commit(); })));
      el.append(para("不透明度（変えると今の時刻にキー。キーの間はなめらかに変わる）"));
      el.append(slider({ name: "不透明度", min: 0, max: 1 }, st.opacity, (v) => { M.setPartKey(ensureClip(), part.id, "opacity", snapTime(app.time), Math.round(v * 1000) / 1000); redraw(); }, () => commit()));
    }
  }
  if (b && ["bone", "weight", "anim"].includes(app.mode)) {
    el.append(h4("骨: " + b.name));
    if (app.mode === "bone") {
      el.append(field("名前", b.name, (v) => (b.name = v)));
      el.append(noteField(b, "例: 手前のひじ。腕を曲げる"));
      el.append(field("親", b.parent || "", (v) => { if (v && (v === b.id || M.descendants(p, b.id).some((x) => x.id === v))) return flash("子孫を親にはできません"); b.parent = v || null; },
        { options: [["", "（なし）"], ...p.bones.filter((x) => x !== b).map((x) => [x.id, x.name])] }));
      el.append(field("X", r2(b.x), (v) => (b.x = v), { type: "number" }));
      el.append(field("Y", r2(b.y), (v) => (b.y = v), { type: "number" }));
      el.append(field("向き (°)", r2(b.rot * DEG), (v) => (b.rot = v / DEG), { type: "number" }));
      el.append(field("長さ", r2(b.length), (v) => (b.length = Math.max(1, v)), { type: "number" }));
      el.append(row(button("削除", deleteBone)));
      el.append(h4("揺れ物（ばね）"));
      el.append(field("この骨を揺らす", !!b.spring, (v) => { if (v) b.spring = { ...M.SPRING_DEFAULTS }; else delete b.spring; }, { type: "checkbox" }));
      if (b.spring) {
        const sp = b.spring, set = (k) => (v) => { sp[k] = v; redraw(); };
        el.append(slider({ name: "揺れの速さ (Hz)", min: 0.3, max: 8 }, sp.freq ?? M.SPRING_DEFAULTS.freq, set("freq"), () => commit()));
        el.append(slider({ name: "止まりやすさ", min: 0.05, max: 1 }, sp.damping ?? M.SPRING_DEFAULTS.damping, set("damping"), () => commit()));
        el.append(slider({ name: "重力", min: 0, max: 3000 }, sp.gravity ?? 0, set("gravity"), () => commit()));
        el.append(slider({ name: "効き", min: 0, max: 1 }, sp.mix ?? 1, set("mix"), () => commit()));
        el.append(para("親の骨の動きに遅れて付いてくる（髪・布・裾など）。アニメのモードで再生すると見える。キーはそのままで、遅れの角度が足される。子の骨も揺らすと鎖のように揺れる。書き出しでは焼いた値に入る。"));
      }
    }
    if (app.mode === "anim") {
      const clip = curClip();
      const o = { ...M.DEFAULTS, ...(M.clipPose(p, clip, app.time, { physics: false })[b.id] || {}) };
      const t = () => snapTime(app.time);
      el.append(para(`時刻 ${app.time.toFixed(3)} s の値（変えるとキーが入る）`));
      el.append(field("回転 (°)", r2(o.rot * DEG), (v) => M.setKey(ensureClip(), b.id, "rot", t(), v / DEG), { type: "number" }));
      el.append(field("X", r2(o.x), (v) => M.setKey(ensureClip(), b.id, "x", t(), v), { type: "number" }));
      el.append(field("Y", r2(o.y), (v) => M.setKey(ensureClip(), b.id, "y", t(), v), { type: "number" }));
      el.append(field("伸び", r2(o.sx), (v) => M.setKey(ensureClip(), b.id, "sx", t(), v || 1), { type: "number", step: 0.05 }));
      el.append(row(button("キー", keySelected), button("この骨のキーを消す", () => { app.sel.keyBone = b.id; app.sel.keyAll = false; deleteKeys(); app.sel.keyBone = null; })));
    }
  }
  if (app.mode === "anim") easeProps(el);
  if (app.mode === "deform") deformProps(el);
  if (app.mode === "anim" && app.mod.deform) {
    el.append(h4("変形（この時刻のキー）"));
    if (!part) el.append(para("部品をタップ・クリックで選び、格子の点（なければ頂点）をドラッグすると、今の時刻に変形のキーが入ります。"));
    else {
      const d = selDeformerOf(part), key = d ? "deformer:" + d.id : "part:" + part.id;
      if (d) el.append(row(button("格子を外す", () => { part.deformer = null; commit(); }, "この部品は頂点を直接動かす")));
      else el.append(row(button("格子を付ける", () => { M.newDeformer(p, [part], 4, 4); commit(); }, "広い範囲をなめらかに曲げる")));
      if (d) {
        el.append(field("横の点の数", d.cols, (v) => resizeDeformer(d, v, d.rows), { type: "number", step: 1 }));
        el.append(field("縦の点の数", d.rows, (v) => resizeDeformer(d, d.cols, v), { type: "number", step: 1 }));
      }
      el.append(row(button("この時刻の変形のキーを消す", () => { const c = curClip(); if (!c?.deforms?.[key]) return; c.deforms[key] = c.deforms[key].filter((k) => Math.abs(k.t - snapTime(app.time)) > 1e-4); commit(); })));
    }
    el.append(...softFields());
  }
  if (app.mode === "anim" && p.params.length) {
    el.append(h4("パラメータ（変えると今の時刻にキー）"));
    const vals = M.paramValues(p, curClip(), app.time);
    for (const q of p.params) { const sl = slider(q, vals[q.id], (v) => { M.setParamKey(ensureClip(), q.id, snapTime(app.time), v); redraw(); }, () => commit()); sl.dataset.param = q.id; el.append(sl); }
  }
  if (app.mode === "anim" && curClip()) { const c = curClip(); el.append(h4("アニメ: " + c.name)); el.append(noteField(c, "例: 全力で走る。1周で左右1歩ずつ")); }
  if (app.mode === "source") { el.append(h4("キャラクター")); el.append(noteField(p, "例: 筋肉質の格闘家。横向きに右へ走る")); }
  if (app.mode === "bone" && !b) el.append(para("何もない所からドラッグで最初の骨（根）を作ります。骨を選んだまま Shift+ドラッグすると子の骨になります（先の近くから始めると先につながる）。"));
  if (app.mode === "anim" && !p.bones.length) el.append(para("先に「4 ボーン」で骨を作り、「5 ウェイト」で部品に付けてください。"));
}

// 再生中など、時刻が変わったらアニメのパラメータのスライダーを今の値に合わせる（指で動かしている最中のものは触らない）
function syncParamSliders() {
  if (app.mode !== "anim") return;
  const ls = document.querySelectorAll("#props label.slider[data-param]"); if (!ls.length) return;
  const vals = M.paramValues(P(), curClip(), app.time);
  for (const l of ls) {
    const r = l.querySelector("input"), num = l.querySelector(".mono"), v = vals[l.dataset.param];
    if (v == null || document.activeElement === r || r.matches(":active")) continue;
    r.value = v; num.textContent = (+v).toFixed(2);
  }
}
// クリッピングマスク: この部品を、選んだ部品（マスク）の形の内側（反転なら外側）だけに描く
function clipProps(el, part) {
  const p = P(), others = p.parts.filter((x) => x !== part);
  el.append(h4("クリッピング（マスク）"));
  el.append(para("この部品を、マスクの部品の形の内側だけに描く（白目の中の黒目、顔の中のほお紅など）。マスクの部品が隠れているときは描かない。"));
  const masks = M.clipMasks(p, part) || [];
  for (const m of masks) el.append(row(para(`マスク: ${m.name}`), button("外す", () => { part.clip.masks = part.clip.masks.filter((id) => id !== m.id); commit(); }, "このマスクを外す")));
  if (masks.length) el.append(field("反転（外側だけに描く）", !!part.clip.invert, (v) => (part.clip.invert = v), { type: "checkbox" }));
  const cand = others.filter((x) => !masks.includes(x));
  if (!cand.length) return;
  if (!cand.some((x) => x.id === app.clipWith)) app.clipWith = cand[0].id;
  el.append(field("マスクにする部品", app.clipWith, (v) => (app.clipWith = v), { options: cand.map((x) => [x.id, x.name]) }));
  el.append(row(button("マスクに足す", () => { part.clip ||= { masks: [], invert: false }; if (!part.clip.masks.includes(app.clipWith)) part.clip.masks.push(app.clipWith); commit(); }, "選んだ部品の形で切り抜く（いくつでも足せる。足した形を合わせた内側）")));
}
// グルー: この部品と別の部品の継ぎ目の頂点をつなぎ、別々に動いても継ぎ目が開かないようにする
function glueProps(el, part) {
  const p = P(), others = p.parts.filter((x) => x !== part);
  el.append(h4("グルー（継ぎ目をつなぐ）"));
  el.append(para("近い頂点どうしを組にして、動いても休みのときの位置関係のまま一緒に動かす。組は緑の線。"));
  for (const g of (p.glues || []).filter((x) => x.a === part.id || x.b === part.id)) {
    const a = p.parts.find((x) => x.id === g.a), b = p.parts.find((x) => x.id === g.b);
    el.append(para(`「${a.name}」と「${b.name}」: ${g.pairs.length} 組`));
    el.append(slider({ name: `合わせる先 ${a.name}→${b.name}`, min: 0, max: 1 }, g.weight, (v) => { g.weight = Math.round(v * 100) / 100; redraw(); }, () => commit()));
    el.append(field("まわりへ広げる (px)", g.spread || 0, (v) => (g.spread = Math.max(0, v || 0)), { type: "number", step: 1 }));
    el.append(row(field("半径 (px)", g.radius, (v) => { g.radius = Math.max(1, v || g.radius); g.pairs = M.gluePairs(p, a, b, g.radius); }, { type: "number", step: 1 }),
      button("外す", () => { p.glues = p.glues.filter((x) => x !== g); commit(); }, "このグルーを消す")));
  }
  if (!others.length) return;
  if (!others.some((x) => x.id === app.glueWith)) app.glueWith = others[0].id;
  if (app.glueRadius == null) app.glueRadius = Math.max(4, Math.round((p.settings.meshStep || 40) / 2));
  const sel = field("相手の部品", app.glueWith, (v) => (app.glueWith = v), { options: others.map((x) => [x.id, x.name]) });
  const rad = field("半径 (px)", app.glueRadius, (v) => (app.glueRadius = Math.max(1, v || 1)), { type: "number", step: 1 });
  el.append(sel, rad, row(button("近い頂点をつなぐ", () => {
    const other = p.parts.find((x) => x.id === app.glueWith); if (!other) return;
    const g = M.newGlue(p, part, other, { radius: app.glueRadius });
    if (!g.pairs.length) { p.glues = p.glues.filter((x) => x !== g); flash("半径の中に相手の頂点がありません。半径を大きくしてください"); return; }
    flash(`${g.pairs.length} 組の頂点をつなぎました`); commit();
  }, "半径の中で近い頂点どうしを1対1で組にする")));
}
function drawGlues(frame, part) {
  og.lineWidth = 2; og.strokeStyle = "#3f6"; og.fillStyle = "#3f6";
  for (const g of P().glues || []) {
    if (g.a !== part.id && g.b !== part.id) continue;
    const A = frame.verts[g.a], B = frame.verts[g.b]; if (!A || !B) continue;
    og.beginPath();
    for (const [i, j] of g.pairs) { const s = toScreen(A[i]), t = toScreen(B[j]); og.moveTo(...s); og.lineTo(...t); og.moveTo(t[0] + 4, t[1]); og.arc(t[0], t[1], 4, 0, 7); }
    og.stroke();
  }
}
function slider(q, value, oninput, onchange) {
  const l = document.createElement("label"); l.className = "slider";
  const name = document.createElement("span"); name.textContent = q.name;
  const r = document.createElement("input"); r.type = "range"; r.min = q.min; r.max = q.max; r.step = "any"; r.value = value;
  const num = document.createElement("span"); num.className = "mono"; num.textContent = (+value).toFixed(2);
  r.oninput = () => { num.textContent = (+r.value).toFixed(2); oninput(parseFloat(r.value)); };
  r.onchange = () => onchange && onchange(parseFloat(r.value));
  l.append(name, r, num); return l;
}
function clearShapeAtValue() {
  const q = selParam(), part = selPart(); if (!q || !part) return;
  const d = selDeformer(), x = app.paramEdit[q.id] ?? q.def;
  const kind = d ? "deformer" : "part", id = d ? d.id : part.id;
  const n0 = P().shapes.length;
  P().shapes = P().shapes.filter((sh) => !(sh.param === q.id && sh.target.kind === kind && sh.target.id === id && Math.abs(sh.value - x) < 1e-6));
  if (P().shapes.length === n0) flash("この値には形がありません"); else commit();
}
// 格子の点の数を変えたら、今までの形を新しい点へ写す
function resizeDeformer(d, cols, rows) {
  const old = { ...d }, oldPts = M.gridRest(old);
  d.cols = Math.max(2, Math.min(12, cols | 0)); d.rows = Math.max(2, Math.min(12, rows | 0));
  const R = M.gridRest(d);
  for (const sh of P().shapes) if (sh.target.kind === "deformer" && sh.target.id === d.id) sh.offsets = R.map((pt) => M.latticeDisplace(old, sh.offsets, pt));
  for (const c of P().clips) for (const k of (c.deforms || {})["deformer:" + d.id] || []) k.v = R.map((pt) => M.latticeDisplace(old, k.v, pt));
  void oldPts;
}
// やわらかく動かす範囲（スライダーと数）。選んだ点から離れるほど弱く一緒に動く
function curPoints() {
  const part = selPart(); if (!part || !lastFrame) return null;
  if (app.mode === "anim") return animDeformHandles(lastFrame, part).pts;
  const d = selDeformer(); return d ? M.deformerPoints(P(), d, lastFrame.values) : lastFrame.verts[part.id];
}
function softFields() {
  const l = document.createElement("label"); l.textContent = "やわらかさの範囲 (px)";
  const cur = effSoft(curPoints()) || 0;
  const r = document.createElement("input"); r.type = "range"; r.min = 0; r.max = 400; r.step = 5; r.value = cur; r.id = "softRange";
  const n = document.createElement("input"); n.type = "number"; n.step = 5; n.min = 0; n.value = cur; n.className = "num"; n.id = "softNum";
  const set = (v) => { app.soft = Math.max(0, +v || 0); r.value = app.soft; n.value = app.soft; redraw(); };
  r.oninput = () => set(r.value); n.onchange = () => set(n.value);
  l.append(r, n);
  const hint = para(`選んだ点 ${dsel().length} 個。点を引っ張ると、まわりの点も円の中で弱まりながら一緒に動きます。「範囲選択」で囲むとまとめて選べ、「1点だけ」でその点だけを動かします。`);
  return [l, hint];
}
function deformProps(el) {
  const p = P(), part = selPart(), q = selParam();
  el.append(h4("パラメータ"));
  for (const x of p.params) {
    const b = button(x.name, () => { app.sel.paramId = x.id; refreshProps(); redraw(); });
    if (x.id === app.sel.paramId) b.classList.add("active");
    el.append(b);
  }
  el.append(row(button("パラメータを足す", () => { const nq = M.newParam(p, prompt("パラメータの名前（例: 胴のひねり）", "パラメータ" + (p.params.length + 1)) || undefined); app.sel.paramId = nq.id; commit(); })));
  if (q) {
    el.append(slider(q, app.paramEdit[q.id] ?? q.def, (v) => { app.paramEdit[q.id] = v; redraw(); }, () => refreshProps()));
    el.append(row(button("最小", () => { app.paramEdit[q.id] = q.min; refreshProps(); redraw(); }), button("既定", () => { app.paramEdit[q.id] = q.def; refreshProps(); redraw(); }), button("最大", () => { app.paramEdit[q.id] = q.max; refreshProps(); redraw(); })));
    const vals = [...new Set(p.shapes.filter((sh) => sh.param === q.id).map((sh) => sh.value))].sort((a, b) => a - b);
    if (vals.length) el.append(para("形がある値: " + vals.map((v) => v.toFixed(2)).join("・")));
    el.append(field("名前", q.name, (v) => (q.name = v)));
    el.append(noteField(q, "例: 胴のひねり。1 で胸が手前を向く、-1 で背中側"));
    el.append(field("最小", q.min, (v) => (q.min = Math.min(v, q.def)), { type: "number", step: "any" }));
    el.append(field("最大", q.max, (v) => (q.max = Math.max(v, q.def)), { type: "number", step: "any" }));
    el.append(field("既定（形のずれ 0）", q.def, (v) => (q.def = v), { type: "number", step: "any" }));
    el.append(row(button("この値の形を消す", clearShapeAtValue), button("パラメータを消す", () => {
      if (!confirm(`「${q.name}」とその形・キーを消しますか`)) return;
      p.params = p.params.filter((x) => x !== q); p.shapes = p.shapes.filter((sh) => sh.param !== q.id);
      for (const c of p.clips) if (c.params) delete c.params[q.id];
      delete app.paramEdit[q.id]; app.sel.paramId = null; commit();
    })));
  }
  el.append(h4("まとめて・やわらかく動かす"));
  el.append(...softFields());
  if (!part) { el.append(para("部品をタップ・クリックで選ぶと、その部品の格子か頂点を動かせます。")); return; }
  el.append(h4("部品: " + part.name));
  const d = selDeformer();
  if (d) {
    el.append(field("格子の名前", d.name, (v) => (d.name = v)));
    el.append(noteField(d, "例: 胴を曲げる格子"));
    el.append(field("横の点の数", d.cols, (v) => resizeDeformer(d, v, d.rows), { type: "number", step: 1 }));
    el.append(field("縦の点の数", d.rows, (v) => resizeDeformer(d, d.cols, v), { type: "number", step: 1 }));
    el.append(para("同じ格子で曲げる部品:"));
    for (const other of p.parts) el.append(field(other.name, other.deformer === d.id, (v) => { other.deformer = v ? d.id : other.deformer === d.id ? null : other.deformer; }, { type: "checkbox" }));
    el.append(row(button("格子を外す", () => {
      part.deformer = null;
      if (!p.parts.some((x) => x.deformer === d.id)) { p.deformers = p.deformers.filter((x) => x !== d); p.shapes = p.shapes.filter((sh) => !(sh.target.kind === "deformer" && sh.target.id === d.id)); }
      commit();
    })));
  } else {
    el.append(para("格子がない部品は、頂点を直接動かして形を作ります。広い範囲をなめらかに曲げるなら格子を付けます。"));
    el.append(row(button("格子デフォーマーを付ける", () => { M.newDeformer(p, [part], 4, 4); commit(); })));
  }
}

// ---------- タイムライン ----------
const tlc = $("tlCanvas"), tg = tlc.getContext("2d");
const TL = { left: 130, row: 18, top: 20 };
function selectRow(row) {
  if (row.kind === "all") return;
  if (row.kind === "bone") app.sel.boneId = row.id; else if (row.kind === "part") app.sel.partId = row.id; else if (row.kind === "param") app.sel.paramId = row.id;
  else if (row.kind === "deform") { const [kind, id] = row.id.split(":"); const part = kind === "part" ? P().parts.find((x) => x.id === id) : P().parts.find((x) => x.deformer === id); if (part) app.sel.partId = part.id; app.sel.deformKey = row.id; }
}
function tlRows() {
  const p = P(), clip = curClip(), rows = [];
  // 一番上は「全キー」の行: その時刻の全部のキー（骨・パラメータ・部品・変形）をまとめて選ぶ・動かす・消す・写す
  if (clip) rows.push({ kind: "all", id: "*", name: "全キー", times: M.allKeyTimes(clip) });
  for (const b of M.bonesSorted(p)) rows.push({ kind: "bone", id: b.id, name: b.name, times: clip ? M.keyTimes(clip, b.id) : [] });
  if (clip && clip.parts) for (const part of p.parts) {
    const tr = clip.parts[part.id]; if (!tr) continue;
    const s = new Set(); for (const keys of Object.values(tr)) keys.forEach((k) => s.add(Math.round(k.t * 1e4) / 1e4));
    if (s.size) rows.push({ kind: "part", id: part.id, name: "◇ " + part.name, times: [...s].sort((a, b) => a - b) });
  }
  if (clip && clip.deforms) for (const [k, keys] of Object.entries(clip.deforms)) {
    if (!keys.length) continue;
    const [kind, id] = k.split(":");
    const nm = kind === "part" ? p.parts.find((x) => x.id === id)?.name : p.deformers.find((x) => x.id === id)?.name;
    if (nm) rows.push({ kind: "deform", id: k, name: "▲ " + nm + "の変形", times: keys.map((x) => Math.round(x.t * 1e4) / 1e4) });
  }
  for (const q of p.params) rows.push({ kind: "param", id: q.id, name: "◆ " + q.name, times: clip && clip.params && clip.params[q.id] ? clip.params[q.id].map((k) => Math.round(k.t * 1e4) / 1e4) : [] });
  return rows;
}
function drawTimeline() {
  const rows = tlRows(), w = $("tlScroll").clientWidth, h = Math.max($("tlScroll").clientHeight, TL.top + rows.length * TL.row + 4), dpr = devicePixelRatio || 1;
  tlc.style.height = h + "px";
  if (tlc.width !== Math.round(w * dpr) || tlc.height !== Math.round(h * dpr)) { tlc.width = Math.round(w * dpr); tlc.height = Math.round(h * dpr); }
  tg.setTransform(dpr, 0, 0, dpr, 0, 0); tg.clearRect(0, 0, w, h);
  const clip = curClip(), L = clip ? clip.length : 1, fps = P().settings.fps || 30;
  const X = (t) => TL.left + ((w - TL.left - 10) * t) / L;
  tg.font = "11px Inter, system-ui, -apple-system, \"Hiragino Sans\", \"Noto Sans JP\", sans-serif";
  // 目盛り
  tg.fillStyle = "#161920"; tg.fillRect(TL.left, 0, w - TL.left, TL.top);
  const n = Math.round(L * fps), every = Math.max(1, Math.ceil(n / ((w - TL.left) / 8)));
  for (let i = 0; i <= n; i += every) {
    const x = X(i / fps); tg.fillStyle = i % (every * 5) === 0 ? "#6b7385" : "#353b48";
    tg.fillRect(x, i % (every * 5) === 0 ? 8 : 14, 1, TL.top);
    if (i % (every * 5) === 0) { tg.fillStyle = "#8a92a6"; tg.fillText(String(i), x + 2, 10); }
  }
  rows.forEach((r, i) => {
    const y = TL.top + i * TL.row;
    const sel = (r.kind === "all" && app.sel.keyAll && app.sel.keyTime != null) || (r.kind === "bone" && r.id === app.sel.boneId) || (r.kind === "part" && r.id === app.sel.partId) || (r.kind === "param" && r.id === app.sel.paramId) || (r.kind === "deform" && r.id === app.sel.deformKey);
    const all = r.kind === "all";
    tg.fillStyle = sel ? "#262d44" : all ? "#1f2330" : i % 2 ? "#161920" : "#191c24"; tg.fillRect(0, y, w, TL.row);
    if (all) { tg.fillStyle = "#2c3242"; tg.fillRect(0, y + TL.row - 1, w, 1); }
    tg.fillStyle = sel ? "#ffffff" : all ? "#ffb86b" : "#c9cfdc"; tg.font = (all ? "600 " : "") + "11px Inter, system-ui, -apple-system, \"Hiragino Sans\", \"Noto Sans JP\", sans-serif"; tg.fillText(r.name, 6, y + 13);
    for (const t of r.times) {
      const x = X(t), on = app.sel.keyTime !== null && Math.abs(app.sel.keyTime - t) < 1e-4 && (sel || app.sel.keyAll);
      tg.fillStyle = on ? "#ffd166" : all ? "#ffb86b" : "#8aa2ff"; tg.beginPath(); tg.moveTo(x, y + 3); tg.lineTo(x + 5, y + 9); tg.lineTo(x, y + 15); tg.lineTo(x - 5, y + 9); tg.closePath(); tg.fill();
    }
  });
  const x = X(app.time); tg.fillStyle = "#ff7a85"; tg.fillRect(x - 0.5, 0, 1.5, h);
  if (!clip) { tg.fillStyle = "#8a92a6"; tg.fillText("＋ でアニメーションを作るか、アニメのモードで骨を動かすと作られます", TL.left + 10, TL.top + 14); }
}
let tlDrag = null;
tlc.addEventListener("pointerdown", (e) => {
  tlc.setPointerCapture(e.pointerId);
  const r = tlc.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = r.width;
  const clip = curClip(), L = clip ? clip.length : 1, fps = P().settings.fps || 30;
  const T = (px) => Math.max(0, Math.min(L, Math.round((((px - TL.left) / (w - TL.left - 10)) * L) * fps) / fps));
  const X = (t) => TL.left + ((w - TL.left - 10) * t) / L;
  if (y < TL.top || x < TL.left) {
    if (x >= TL.left) { setTime(T(x)); tlDrag = { kind: "time", T }; }
    else if (y >= TL.top) { const row = tlRows()[Math.floor((y - TL.top) / TL.row)]; if (row) { selectRow(row); changed(); drawTimeline(); } }
    return;
  }
  const row = tlRows()[Math.floor((y - TL.top) / TL.row)];
  if (!row) { setTime(T(x)); tlDrag = { kind: "time", T }; return; }
  const hit = row.times.find((t) => Math.abs(X(t) - x) < (e.pointerType === "touch" ? 12 : 6));
  selectRow(row);
  if (hit !== undefined) {
    app.sel.keyTime = hit; app.sel.keyAll = row.kind === "all"; app.sel.keyBone = row.kind === "bone" ? row.id : null; app.sel.keyPart = row.kind === "part" ? row.id : null; app.sel.keyParam = row.kind === "param" ? row.id : null; app.sel.keyDeform = row.kind === "deform" ? row.id : null;
    setTime(hit);
    tlDrag = { kind: "key", row, from: hit, T, moved: false };
  } else { app.sel.keyTime = null; app.sel.keyAll = false; setTime(T(x)); tlDrag = { kind: "time", T }; }
  changed(); drawTimeline();
});
tlc.addEventListener("pointermove", (e) => {
  if (!tlDrag) return;
  const r = tlc.getBoundingClientRect(), t = tlDrag.T(e.clientX - r.left);
  if (tlDrag.kind === "time") { setTime(t); return; }
  if (Math.abs(t - tlDrag.from) < 1e-6) return;
  // キーの時刻を動かす（同じ行の、その時刻のキーを全部）
  const clip = curClip(), from = tlDrag.from;
  const rk = tlDrag.row.kind;
  const groups = rk === "all" ? [...Object.values(clip.tracks || {}), ...Object.values(clip.parts || {}), clip.params || {}, clip.deforms || {}] : rk === "bone" ? [clip.tracks[tlDrag.row.id] || {}] : rk === "part" ? [clip.parts[tlDrag.row.id] || {}] : rk === "deform" ? [{ k: (clip.deforms || {})[tlDrag.row.id] || [] }] : [{ k: (clip.params || {})[tlDrag.row.id] || [] }];
  // 全キーの行は、動かす先の時刻にキーが1つでもあれば動かさない（一部だけ動くと姿勢が崩れる）
  if (rk === "all" && groups.some((g) => Object.values(g).some((keys) => keys.some((k) => Math.abs(k.t - t) < 1e-4)))) return;
  for (const g of groups) for (const keys of Object.values(g)) {
    if (keys.some((k) => Math.abs(k.t - t) < 1e-4)) continue;
    keys.forEach((k) => { if (Math.abs(k.t - from) < 1e-4) k.t = t; });
    keys.sort((a, b) => a.t - b.t);
  }
  tlDrag.from = t; tlDrag.moved = true; app.sel.keyTime = t; setTime(t);
});
tlc.addEventListener("pointerup", () => { if (tlDrag && tlDrag.moved) commit(); tlDrag = null; });

function refreshTimelineBar() {
  const p = P(), sel = $("clipSel"), clip = curClip();
  sel.innerHTML = "";
  for (const c of p.clips) { const o = document.createElement("option"); o.value = c.id; o.textContent = c.name; sel.append(o); }
  if (clip) sel.value = clip.id;
  $("clipLen").value = clip ? clip.length : ""; $("clipLoop").checked = clip ? clip.loop : false; $("clipInterp").value = clip ? clip.interp : "smooth";
  $("timeLabel").textContent = app.time.toFixed(3) + " s";
  drawTimeline();
}

// ---------- ボタン ----------
$("btnAddImage").onclick = () => $("fileImages").click();
$("fileImages").onchange = (e) => { addImageFiles([...e.target.files]).catch((er) => alert(er.message)); e.target.value = ""; };
$("btnOpen").onclick = () => $("fileProject").click();
$("fileProject").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const buf = new Uint8Array(await f.arrayBuffer());
    const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
    await openProject(isZip ? projectFromZip(await readZip(buf)) : JSON.parse(new TextDecoder().decode(buf)));
  } catch (er) { alert("開けませんでした: " + er.message); }
};
$("btnSave").onclick = saveProjectFile;
// ボタンと読み込み処理が同じ見本一覧を使う。古い HTML のボタンも置き換える。
const sampleButtons = Object.entries(SAMPLES).map(([id, sample]) => {
  const button = document.createElement("button");
  button.value = id;
  button.className = "primary";
  button.textContent = "見本を開く: " + sample.name;
  return button;
});
$("dlgNew").querySelector(".choices").replaceChildren(...sampleButtons, $("btnNewEmpty"));
$("btnNew").onclick = () => { $("dlgNew").returnValue = ""; $("dlgNew").showModal(); };
$("dlgNew").addEventListener("close", () => {
  const v = $("dlgNew").returnValue;
  if (v === "empty") openProject(M.newProject()).then(() => setMode("source"));
  else if (SAMPLES[v]) openSample(v).catch((er) => alert("見本を開けませんでした: " + er.message));
});
$("btnExport").onclick = () => {
  if (!P().parts.length) return flash("部品がありません");
  $("expScale").value = P().settings.exportScale ?? 1; $("expFps").value = P().settings.fps ?? 30;
  $("dlgExport").showModal();
};
$("btnVideo").onclick = () => { $("dlgExport").close("cancel"); exportVideo().catch((er) => alert("動画を書き出せませんでした: " + er.message)); };
$("dlgExport").addEventListener("close", () => { if ($("dlgExport").returnValue === "ok") doExport().catch((er) => alert("書き出せませんでした: " + er.message)); });
$("btnHelp").onclick = () => openGuide("start");
$("btnLeft").onclick = () => { document.body.classList.toggle("show-left"); document.body.classList.remove("show-right"); };
$("btnRight").onclick = () => { document.body.classList.toggle("show-right"); document.body.classList.remove("show-left"); };
// 引き出しの外（描く画面）に触れたら閉じる
ov.addEventListener("pointerdown", () => document.body.classList.remove("show-left", "show-right"), true);
$("btnAddImageTop").onclick = () => $("fileImages").click();
$("btnHelp2").onclick = () => openGuide("start");
// 「?」ボタン（data-help の項目を開く）
document.addEventListener("click", (e) => { const q = e.target.closest("button.q[data-help]"); if (!q) return; e.preventDefault(); e.stopPropagation(); openGuide(q.dataset.help); }, true);
$("guideClose").onclick = () => $("dlgGuide").close();
$("guidePrev").onclick = () => { const i = HELP_TOPICS.findIndex((t) => t.id === guideId); openGuide(HELP_TOPICS[Math.max(0, i - 1)].id); };
$("guideNext").onclick = () => { const i = HELP_TOPICS.findIndex((t) => t.id === guideId); if (i >= HELP_TOPICS.length - 1) $("dlgGuide").close(); else openGuide(HELP_TOPICS[i + 1].id); };
$("dlgGuide").addEventListener("click", (e) => { if (e.target === $("dlgGuide")) $("dlgGuide").close(); }); // 外側をタップで閉じる
$("btnUndo").onclick = undo; $("btnRedo").onclick = redo;
$("projName").onchange = (e) => { P().name = e.target.value; commit(); };
document.querySelectorAll("#modes button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
$("clipSel").onchange = (e) => { app.sel.clipId = e.target.value; app.time = 0; changed(); };
$("btnClipAdd").onclick = () => { const name = prompt("アニメーションの名前", "anim" + (P().clips.length + 1)); if (!name) return; const c = M.newClip(name); P().clips.push(c); app.sel.clipId = c.id; app.time = 0; commit(); };
$("btnClipDup").onclick = () => { const c = curClip(); if (!c) return; const d = JSON.parse(JSON.stringify(c)); d.id = M.uid("c"); d.name += "_2"; P().clips.push(d); app.sel.clipId = d.id; commit(); };
$("btnClipDel").onclick = () => { const c = curClip(); if (!c || !confirm(`「${c.name}」を消しますか`)) return; P().clips = P().clips.filter((x) => x !== c); fixSelection(); commit(); };
$("clipLen").onchange = (e) => { const c = ensureClip(); c.length = Math.max(0.05, parseFloat(e.target.value) || 1); commit(); };
$("clipLoop").onchange = (e) => { ensureClip().loop = e.target.checked; commit(); };
$("clipInterp").onchange = (e) => { ensureClip().interp = e.target.value; commit(); };
$("playSpeed").onchange = (e) => (app.speed = parseFloat(e.target.value));
$("btnPlay").onclick = () => { if (app.mode !== "anim") setMode("anim"); togglePlay(); };
$("btnPrevKey").onclick = () => jumpKey(-1); $("btnNextKey").onclick = () => jumpKey(1);
$("btnKeyBone").onclick = keySelected; $("btnKeyAll").onclick = keyAll; $("btnKeyDel").onclick = deleteKeys;
// その時刻の全部のキー（骨・パラメータ・部品・変形、緩急も）を写す・貼る。キーが無い時刻では、その時刻の骨の姿勢を写す
function copyFrame() {
  const clip = curClip(); if (!clip) return flash("アニメがありません");
  const t = app.sel.keyTime ?? snapTime(app.time);
  let data = M.copyFrameKeys(clip, t), what = `${data.count} 個のキーを写しました`;
  if (!data.count) {
    data = { bones: {}, params: {}, parts: {}, deforms: {} };
    for (const [id, o] of Object.entries(M.clipPose(P(), clip, t, { physics: false }))) { data.bones[id] = {}; for (const ch of M.CHANNELS) data.bones[id][ch] = { v: o[ch] ?? M.DEFAULTS[ch] }; }
    what = "キーが無い時刻なので、骨の姿勢を写しました";
  }
  app.clipboard = data; flash(what);
}
function pasteFrame() {
  if (!app.clipboard) return flash("先に「キーを写す」");
  const clip = ensureClip(), n = M.pasteFrameKeys(clip, app.clipboard, snapTime(app.time));
  commit(); flash(`${n} 個のキーを貼りました`);
}
$("btnCopyPose").onclick = copyFrame;
$("btnPastePose").onclick = pasteFrame;
$("chkOnion").onchange = redraw;
// タブを閉じる・隠すときはすぐ保存する
const flushSave = () => { clearTimeout(saveTimer); saveLocal(P()).catch(() => {}); };
window.addEventListener("pagehide", flushSave);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); });
new ResizeObserver(() => { redraw(); drawTimeline(); }).observe($("viewport"));

// ---------- ループ ----------
function loop(now) {
  if (app.playing) {
    const clip = curClip();
    if (clip) {
      let t = playT0 + ((now - playStart) / 1000) * app.speed;
      if (clip.loop) t %= clip.length; else if (t >= clip.length) { t = clip.length; stopPlay(); }
      app.time = t; $("timeLabel").textContent = t.toFixed(3) + " s"; drawTimeline(); syncParamSliders(); app.dirty = true;
    }
  }
  if (app.dirty) { app.dirty = false; try { render(); } catch (e) { console.error(e); } }
  requestAnimationFrame(loop);
}

// ---------- 起動 ----------
(async () => {
  try {
    const saved = await loadLocal();
    if (saved) await openProject(saved);
  } catch (e) { console.warn("restore", e); }
  lastSnap = snapshot();
  setMode(P().parts.length ? "layout" : "source");
  changed(true);
  fitView();
  requestAnimationFrame(loop);
  // ?sample=walking-girl で見本を開く（作業中の部品があるときは確かめる）
  const sampleId = new URLSearchParams(location.search).get("sample");
  if (sampleId) {
    history.replaceState(null, "", location.pathname + location.hash);
    if (!SAMPLES[sampleId]) flash("見本がありません: " + sampleId);
    else if (!P().parts.length || confirm(`見本「${SAMPLES[sampleId].name}」を開きますか（今のプロジェクトは閉じます）`)) {
      try { await openSample(sampleId); } catch (e) { alert("見本を開けませんでした: " + e.message); }
    }
  }
  // AI の道具（WebMCP。対応していないブラウザでは window.web2dRig からだけ使える）
  installAgentTools({ app, M, P, images, commit, undo, redo, openProject, openSample, SAMPLES, setMode, setTime, fitView, addImageSrc, importPsdBytes, buildExport, renderStill, flash, outlineAt, snapTime });
})();

export { app, matAngle };
