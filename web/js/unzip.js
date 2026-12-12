// ZIP を読む（store と deflate）。書き出した zip からプロジェクトを組み立て直す
import { uid, EXPORT_FORMATS } from "./model.js";

// zip のバイト列 → Map(名前 → Uint8Array)。中央ディレクトリから読む（データ記述子つきの zip にも対応）
export async function readZip(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("zip ではありません");
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const dec = new TextDecoder(), out = new Map();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip の目次が壊れています");
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith("/") || name.startsWith("__MACOSX/")) continue;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = u8.subarray(start, start + csize);
    if (method === 0) out.set(name, raw.slice());
    else if (method === 8) out.set(name, await inflate(raw));
    else throw new Error(`${name} の圧縮方式 ${method} は読めません`);
  }
  return out;
}

async function inflate(raw) {
  const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function toDataUrl(bytes, type = "image/png") {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(s)}`;
}

// zip の中身 → このツールのプロジェクト（JSON のオブジェクト）
// project.chara.json があればそれを、なければ character.json と parts/*.png から組み立てる
export function projectFromZip(files) {
  const dec = new TextDecoder();
  const find = (base) => [...files.keys()].filter((n) => n === base || n.endsWith("/" + base)).sort((a, b) => a.length - b.length)[0];
  const pj = find("project.chara.json");
  if (pj) return JSON.parse(dec.decode(files.get(pj)));
  const cj = find("character.json");
  if (!cj) throw new Error("zip に project.chara.json も character.json もありません");
  const dir = cj.slice(0, cj.length - "character.json".length);
  return projectFromExport(JSON.parse(dec.decode(files.get(cj))), (path) => files.get(dir + path));
}

// 書き出しの character.json（web2d-rig-export v1。古い kiriko-export・muscle-chara-export も同じ）→ プロジェクト。部品ごとの PNG を1枚の素材にする
export function projectFromExport(ex, getFile) {
  if (!EXPORT_FORMATS.includes(ex.format)) throw new Error("character.json の形式が違います");
  const S = ex.scale || 1;
  const proj = {
    format: "web2d-rig-project", version: 1, name: ex.name || "character",
    images: [], parts: [], bones: [], clips: [], deformers: [], params: [], shapes: [], glues: [],
    ...(ex.description ? { description: ex.description } : {}),
    settings: { exportScale: S, fps: ex.animations?.[0]?.baked?.fps || 30, meshStep: 40 },
  };
  const boneId = {}, partId = {}, paramId = {}, defId = {};
  for (const b of ex.bones) boneId[b.name] = uid("b");
  for (const b of ex.bones) proj.bones.push({
    id: boneId[b.name], name: b.name, parent: b.parent ? boneId[b.parent] : null,
    x: b.world.x / S, y: b.world.y / S, rot: b.world.rotation, length: b.length / S, ...d(b), ...(b.spring ? { spring: { ...b.spring } } : {}),
  });
  for (const q of ex.params || []) { paramId[q.name] = uid("q"); proj.params.push({ id: paramId[q.name], name: q.name, min: q.min, max: q.max, def: q.default, ...d(q) }); }
  for (const d of ex.deformers || []) { defId[d.name] = uid("d"); proj.deformers.push({ id: defId[d.name], name: d.name, x: d.x / S, y: d.y / S, w: d.width / S, h: d.height / S, cols: d.cols, rows: d.rows, ...dsc(d) }); }
  for (const pt of ex.parts) {
    const bytes = getFile(pt.image);
    if (!bytes) throw new Error(`zip に ${pt.image} がありません`);
    const [w, h] = pt.imageSize;
    const im = { id: uid("i"), name: pt.name, src: toDataUrl(bytes), w, h };
    proj.images.push(im);
    // メッシュは画像の座標、配置は画像→休みの世界座標の相似変換（最小二乗）
    const src = pt.uvs.map(([u, v]) => [u * w, v * h]);
    const dst = pt.vertices.map(([x, y]) => [x / S, y / S]);
    const fit = similarity(src, dst);
    const id = (partId[pt.name] = uid("p"));
    const weights = {}, used = new Set();
    pt.weights.forEach((list, vi) => { for (const [bn, wt] of list) { const bid = boneId[bn]; if (!bid) continue; used.add(bid); (weights[bid] ||= new Array(src.length).fill(0))[vi] = wt; } });
    for (const bid of used) weights[bid] = Array.from({ length: src.length }, (_, i) => weights[bid][i] || 0);
    proj.parts.push({
      id, name: pt.name, imageId: im.id, ...d(pt),
      outline: src.slice(0, pt.outlineVertexCount).map(r1),
      pivot: fit.pivot, x: fit.x, y: fit.y, rot: fit.rot, scale: fit.scale,
      z: pt.drawOrder, visible: pt.visible !== false, ...(pt.opacity != null && pt.opacity < 1 ? { opacity: pt.opacity } : {}), bones: [...used], weights, weightMode: "manual",
      mesh: { verts: src.map(r1), tris: pt.triangles.map((t) => t.slice()), nOutline: pt.outlineVertexCount },
      ...(pt.deformer && defId[pt.deformer] ? { deformer: defId[pt.deformer] } : {}),
    });
  }
  for (const pt of ex.parts) if (pt.clip && pt.clip.masks) {
    const masks = pt.clip.masks.map((n) => partId[n]).filter(Boolean);
    if (masks.length) proj.parts.find((x) => x.id === partId[pt.name]).clip = { masks, invert: !!pt.clip.invert };
  }
  for (const g of ex.glues || []) if (partId[g.partA] && partId[g.partB]) proj.glues.push({ id: uid("g"), name: g.name, a: partId[g.partA], b: partId[g.partB], weight: g.weight ?? 0.5, spread: (g.spread || 0) / S, radius: 10, pairs: g.pairs.map((x) => x.slice()), ...dsc(g) });
  const targetId = (kind, name) => (kind === "part" ? partId[name] : defId[name]);
  for (const sh of ex.shapes || []) {
    const tid = targetId(sh.target, sh.name);
    if (!tid || !paramId[sh.param]) continue;
    proj.shapes.push({ id: uid("s"), param: paramId[sh.param], value: sh.value, target: { kind: sh.target, id: tid }, offsets: sh.offsets.map(([x, y]) => [x / S, y / S]) });
  }
  const chName = { rotation: "rot", x: "x", y: "y", scaleX: "sx" };
  for (const a of ex.animations || []) {
    const clip = { id: uid("c"), name: a.name, ...d(a), length: a.length, loop: !!a.loop, interp: a.interpolation === "linear" ? "linear" : "smooth", tracks: {}, parts: {}, params: {}, deforms: {} };
    for (const [bn, chs] of Object.entries(a.keys?.bones || {})) {
      const bid = boneId[bn]; if (!bid) continue;
      const tr = (clip.tracks[bid] = {});
      for (const [ch, keys] of Object.entries(chs)) if (chName[ch]) tr[chName[ch]] = keys.map((k) => ({ t: k.time, v: ch === "x" || ch === "y" ? k.value / S : k.value, ...ez(k) }));
    }
    for (const [pn, chs] of Object.entries(a.keys?.parts || {})) {
      const pid = partId[pn]; if (!pid) continue;
      const tr = (clip.parts[pid] = {});
      if (chs.opacity) tr.opacity = chs.opacity.map((k) => ({ t: k.time, v: k.value, ...ez(k) }));
      if (chs.visible) tr.visible = chs.visible.map((k) => ({ t: k.time, v: !!k.value }));
      // drawOrder n は「z がそれより小さい部品が n 個」。部品の z は 0,1,2… なので n-0.5 で同じ順になる
      if (chs.drawOrder) tr.z = chs.drawOrder.map((k) => ({ t: k.time, v: k.value - 0.5 }));
    }
    for (const [qn, keys] of Object.entries(a.keys?.params || {})) if (paramId[qn]) clip.params[paramId[qn]] = keys.map((k) => ({ t: k.time, v: k.value, ...ez(k) }));
    for (const [key, keys] of Object.entries(a.keys?.deforms || {})) {
      const i = key.indexOf(":"), kind = key.slice(0, i), tid = targetId(kind, key.slice(i + 1));
      if (tid) clip.deforms[kind + ":" + tid] = keys.map((k) => ({ t: k.time, v: k.offsets.map(([x, y]) => [x / S, y / S]), ...ez(k) }));
    }
    proj.clips.push(clip);
  }
  return proj;
}

const ez = (k) => (k.curve == null ? {} : { ease: Array.isArray(k.curve) ? k.curve.slice() : k.curve });
const d = (o) => (o.description ? { description: o.description } : {}), dsc = d;
const r1 = (p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

// src → dst の相似変換（回転・一様拡大・平行移動）。partMatrix の形（pivot＝src の重心、x,y＝dst の重心）で返す
function similarity(src, dst) {
  const n = src.length, c = (P) => P.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
  const ps = c(src), pd = c(dst);
  let re = 0, im = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const ax = src[i][0] - ps[0], ay = src[i][1] - ps[1], bx = dst[i][0] - pd[0], by = dst[i][1] - pd[1];
    re += bx * ax + by * ay; im += by * ax - bx * ay; den += ax * ax + ay * ay;
  }
  const a = den ? re / den : 1, b = den ? im / den : 0;
  return { pivot: ps, x: pd[0], y: pd[1], rot: Math.atan2(b, a), scale: Math.hypot(a, b) || 1 };
}
