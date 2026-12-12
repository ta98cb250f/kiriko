// プロジェクトのデータと計算（配置・骨・ウェイト・補間・スキニング）。DOM に依存しない（node で検査できる）
import { mat, mul, inv, apply, distToSegment, meshFromOutline, triangulateInside, pointInPolygon } from "./geom.js";

let _seq = 0;
export const uid = (p) => p + Date.now().toString(36) + (++_seq).toString(36) + Math.floor(Math.random() * 1e4).toString(36);

// 形式名。新しいものを先頭に、古い名前（Kiriko・muscle-chara の時代）も読む
export const PROJECT_FORMATS = ["web2d-rig-project", "kiriko-project", "muscle-chara-tool"];
export const EXPORT_FORMATS = ["web2d-rig-export", "kiriko-export", "muscle-chara-export"];

export function newProject() {
  return {
    format: "web2d-rig-project", version: 1, name: "character",
    images: [], parts: [], bones: [], clips: [],
    deformers: [], params: [], shapes: [], glues: [],
    settings: { exportScale: 1, fps: 30, meshStep: 40 },
  };
}

// ---- 部品 ----
// 部品の配置: world = T(x,y) R(rot) S(scale) (p - pivot)。p は元画像の座標
export const partMatrix = (part) => mul(mat(part.rot || 0, part.x, part.y, part.scale || 1, part.scale || 1), [1, 0, 0, 1, -part.pivot[0], -part.pivot[1]]);

export function bboxOf(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

// 輪郭を少し外へ広げる（縁の半透明の画素をメッシュに入れるため）
export function inflate(poly, d) {
  const n = poly.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const sgn = area > 0 ? 1 : -1;
  return poly.map((p, i) => {
    const a = poly[(i - 1 + n) % n], b = poly[(i + 1) % n];
    let nx = (b[1] - a[1]) * sgn, ny = -(b[0] - a[0]) * sgn;
    const l = Math.hypot(nx, ny) || 1;
    return [p[0] + (nx / l) * d, p[1] + (ny / l) * d];
  });
}

export function makePart(project, image, outline, name) {
  const bb = bboxOf(outline);
  const pivot = [Math.round(bb.minX + bb.w / 2), Math.round(bb.minY + bb.h / 2)];
  const part = {
    id: uid("p"), name: name || "部品" + (project.parts.length + 1), imageId: image.id,
    outline: outline.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]),
    pivot, x: pivot[0], y: pivot[1], rot: 0, scale: 1,
    z: project.parts.length ? Math.max(...project.parts.map((p) => p.z)) + 1 : 0,
    visible: true, bones: [], weights: {}, weightMode: "auto",
  };
  remesh(part, project.settings.meshStep);
  return part;
}

export function remesh(part, step) {
  const ring = inflate(part.outline, 1.5);
  const m = meshFromOutline(ring, Math.max(6, step));
  part.mesh = { verts: m.verts.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]), tris: m.tris, nOutline: m.nOutline };
}

// 頂点の追加・削除のあと三角形を作り直す（輪郭は先頭 nOutline 個の頂点）
export function retriangulate(part) {
  const m = part.mesh;
  const ring = m.verts.slice(0, m.nOutline);
  m.tris = triangulateInside(m.verts, ring);
}

export function restVerts(part) {
  const M = partMatrix(part);
  return part.mesh.verts.map((p) => apply(M, p));
}

// ---- 骨 ----
// 骨は休みの姿勢を世界座標で持つ: 根元 (x,y)、向き rot、長さ length
export const boneRestWorld = (b) => mat(b.rot, b.x, b.y);
export const boneById = (project, id) => project.bones.find((b) => b.id === id);

export function boneLocalRest(project, b) {
  const W = boneRestWorld(b);
  if (!b.parent) return W;
  return mul(inv(boneRestWorld(boneById(project, b.parent))), W);
}

// 親が子より先に来る順
export function bonesSorted(project) {
  const out = [], seen = new Set(), byId = new Map(project.bones.map((b) => [b.id, b]));
  const visit = (b) => {
    if (seen.has(b.id)) return;
    seen.add(b.id);
    if (b.parent && byId.has(b.parent)) visit(byId.get(b.parent));
    out.push(b);
  };
  project.bones.forEach(visit);
  return out;
}

export function descendants(project, id) {
  const out = [];
  const walk = (pid) => project.bones.filter((b) => b.parent === pid).forEach((b) => { out.push(b); walk(b.id); });
  walk(id);
  return out;
}

// 姿勢（骨ごとの休みからのずれ）: {boneId: {rot, x, y, sx}} から世界の行列
export function poseWorld(project, pose) {
  const W = {};
  for (const b of bonesSorted(project)) {
    const R = boneLocalRest(project, b);
    const o = (pose && pose[b.id]) || {};
    const ang = Math.atan2(R[1], R[0]) + (o.rot || 0);
    const L = mat(ang, R[4] + (o.x || 0), R[5] + (o.y || 0), o.sx ?? 1, 1);
    W[b.id] = b.parent && W[b.parent] ? mul(W[b.parent], L) : L;
  }
  return W;
}

export function skinMatrices(project, pose) {
  const W = poseWorld(project, pose), S = {};
  for (const b of project.bones) S[b.id] = mul(W[b.id], inv(boneRestWorld(b)));
  return { W, S };
}

// 部品を動かす候補の骨。指定がなければ、部品にいちばん近い骨とその親・子
// （全部の骨を候補にすると、横向きで胴に重なる腕が胴の骨にも引かれて伸びる）
export function partBones(project, part) {
  if (part.bones && part.bones.length) return part.bones.filter((id) => boneById(project, id));
  if (!project.bones.length) return [];
  const V = restVerts(part);
  let best = null, bd = Infinity;
  for (const b of project.bones) {
    const a = [b.x, b.y], c = [b.x + Math.cos(b.rot) * b.length, b.y + Math.sin(b.rot) * b.length];
    let s = 0;
    for (const p of V) s += distToSegment(p, a, c);
    if (s < bd) { bd = s; best = b; }
  }
  const ids = [best.id];
  if (best.parent && boneById(project, best.parent)) ids.push(best.parent);
  for (const b of project.bones) if (b.parent === best.id) ids.push(b.id);
  return ids;
}

// 距離によるウェイト: 近い骨ほど強く、上位3本まで
export function autoWeights(project, part, falloff = 4) {
  const ids = partBones(project, part);
  const V = restVerts(part);
  part.weights = {};
  ids.forEach((id) => (part.weights[id] = new Array(V.length).fill(0)));
  if (!ids.length) return;
  const segs = ids.map((id) => {
    const b = boneById(project, id);
    return [[b.x, b.y], [b.x + Math.cos(b.rot) * b.length, b.y + Math.sin(b.rot) * b.length]];
  });
  V.forEach((p, i) => {
    const ws = segs.map(([a, c]) => 1 / Math.pow(distToSegment(p, a, c) + 1, falloff));
    const order = ws.map((w, k) => [w, k]).sort((u, v) => v[0] - u[0]).slice(0, 3);
    const sum = order.reduce((s, [w]) => s + w, 0);
    order.forEach(([w, k]) => (part.weights[ids[k]][i] = Math.round((w / sum) * 1000) / 1000));
  });
}

export function normalizeWeights(part, nVerts) {
  const ids = Object.keys(part.weights);
  for (let i = 0; i < nVerts; i++) {
    let s = 0;
    for (const id of ids) s += part.weights[id][i] || 0;
    if (s > 0) for (const id of ids) part.weights[id][i] = (part.weights[id][i] || 0) / s;
  }
}

// 頂点を足した・消したあとにウェイトの配列を合わせる（足した頂点は最も近い頂点の値）
export function syncWeights(project, part, oldVerts) {
  if (part.weightMode === "auto") return autoWeights(project, part);
  const V = part.mesh.verts;
  for (const id of Object.keys(part.weights)) {
    const old = part.weights[id];
    part.weights[id] = V.map((p) => {
      let best = 0, bd = Infinity;
      oldVerts.forEach((q, k) => { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d < bd) { bd = d; best = k; } });
      return old[best] || 0;
    });
  }
}

// 骨を消したとき・変えたときにウェイトを掃除
export function cleanWeights(project) {
  for (const part of project.parts) {
    for (const id of Object.keys(part.weights)) if (!boneById(project, id)) delete part.weights[id];
    part.bones = (part.bones || []).filter((id) => boneById(project, id));
    if (part.weightMode === "auto") autoWeights(project, part);
    else normalizeWeights(part, part.mesh.verts.length);
  }
}

export function skinnedVerts(project, part, S, values, anim) {
  const V = values || anim ? deformedRestVerts(project, part, values || {}, anim) : restVerts(part);
  const ids = Object.keys(part.weights).filter((id) => S[id]);
  if (!ids.length) return V;
  return V.map((p, i) => {
    let x = 0, y = 0, s = 0;
    for (const id of ids) {
      const w = part.weights[id][i] || 0;
      if (!w) continue;
      const q = apply(S[id], p);
      x += w * q[0]; y += w * q[1]; s += w;
    }
    return s > 1e-6 ? [x / s, y / s] : p;
  });
}

// ---- グルー（2つの部品の継ぎ目の頂点をつなぐ） ----
// glue = { id, a, b（部品の id）, pairs: [[A の頂点, B の頂点]], weight 0〜1, radius（組を作る距離）, spread（まわりへ広げる距離） }。
// スキニングの後に、組ごとに q = (1−w)·A′ + w·B′ を求め、A′ = q − w·r、B′ = q + (1−w)·r とする（r = B の休み − A の休み）。
// 休みの姿勢では何も変わらず、動くと継ぎ目の2点が休みのときの位置関係のまま一緒に動く。w = 0 なら B が A に付いていき、1 なら A が B に付いていく。
export function gluePairs(project, a, b, radius) {
  const A = restVerts(a), B = restVerts(b), r2 = radius * radius, cand = [];
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
    const d = (A[i][0] - B[j][0]) ** 2 + (A[i][1] - B[j][1]) ** 2;
    if (d <= r2) cand.push([d, i, j]);
  }
  cand.sort((x, y) => x[0] - y[0]);
  const ua = new Set(), ub = new Set(), out = [];
  for (const [, i, j] of cand) if (!ua.has(i) && !ub.has(j)) { ua.add(i); ub.add(j); out.push([i, j]); }
  return out.sort((x, y) => x[0] - y[0]);
}
export function newGlue(project, a, b, opts = {}) {
  if (a.id === b.id) throw new Error("同じ部品どうしはつなげません");
  const radius = opts.radius ?? Math.max(4, Math.round((project.settings.meshStep || 40) / 2));
  const g = { id: uid("g"), name: opts.name || `${a.name}＋${b.name}`, a: a.id, b: b.id, weight: opts.weight ?? 0.5, radius, spread: opts.spread ?? radius * 2, pairs: opts.pairs || gluePairs(project, a, b, radius) };
  (project.glues ||= []).push(g);
  return g;
}
// 部品の頂点が変わったら、その部品のグルーの組を半径で作り直す
export function syncGlues(project, part) {
  for (const g of project.glues || []) {
    if (g.a !== part.id && g.b !== part.id) continue;
    const a = project.parts.find((x) => x.id === g.a), b = project.parts.find((x) => x.id === g.b);
    if (a && b) g.pairs = gluePairs(project, a, b, g.radius);
  }
}
// 消えた部品のグルーと、頂点の番号が外れた組を除く
export function cleanGlues(project) {
  const byId = Object.fromEntries(project.parts.map((x) => [x.id, x]));
  project.glues = (project.glues || []).filter((g) => byId[g.a] && byId[g.b] && g.a !== g.b);
  for (const g of project.glues) g.pairs = g.pairs.filter(([i, j]) => i < byId[g.a].mesh.verts.length && j < byId[g.b].mesh.verts.length);
}
// verts: { 部品の id: スキニング後の頂点 }。グルーを順に当てる（書き換えて返す）。
// spread px > 0 なら、組の頂点の動き δ を、同じ部品の組でない頂点へ休みの距離 d で弱めて配る:
// f = (1 + cos(π d / spread)) / 2（d < spread）、δ_k = max f · Σ f δ / Σ f（継ぎ目のまわりが折れずになめらかにつながる）
export function glueSpread(R, idx, spread) {
  if (!(spread > 0)) return null;
  const set = new Set(idx), out = [];
  for (let k = 0; k < R.length; k++) {
    if (set.has(k)) continue;
    const ws = [];
    idx.forEach((i, n) => { const d = Math.hypot(R[k][0] - R[i][0], R[k][1] - R[i][1]); if (d < spread) ws.push([n, (1 + Math.cos((Math.PI * d) / spread)) / 2]); });
    if (ws.length) out.push([k, ws]);
  }
  return out;
}
export function applyGlues(project, verts) {
  for (const g of project.glues || []) {
    const A = verts[g.a], B = verts[g.b];
    if (!A || !B || !g.pairs.length) continue;
    const a = project.parts.find((x) => x.id === g.a), b = project.parts.find((x) => x.id === g.b);
    const RA = restVerts(a), RB = restVerts(b), w = Math.max(0, Math.min(1, g.weight ?? 0.5));
    const pairs = g.pairs.filter(([i, j]) => A[i] && B[j]), dA = [], dB = [];
    for (const [i, j] of pairs) {
      const rx = RB[j][0] - RA[i][0], ry = RB[j][1] - RA[i][1];
      const qx = (1 - w) * A[i][0] + w * B[j][0], qy = (1 - w) * A[i][1] + w * B[j][1];
      const na = [qx - w * rx, qy - w * ry], nb = [qx + (1 - w) * rx, qy + (1 - w) * ry];
      dA.push([na[0] - A[i][0], na[1] - A[i][1]]); dB.push([nb[0] - B[j][0], nb[1] - B[j][1]]);
      A[i] = na; B[j] = nb;
    }
    for (const [V, R, idx, D] of [[A, RA, pairs.map((x) => x[0]), dA], [B, RB, pairs.map((x) => x[1]), dB]]) {
      for (const [k, ws] of glueSpread(R, idx, g.spread) || []) {
        let sx = 0, sy = 0, sw = 0, mx = 0;
        for (const [n, f] of ws) { sx += f * D[n][0]; sy += f * D[n][1]; sw += f; mx = Math.max(mx, f); }
        V[k] = [V[k][0] + (mx * sx) / sw, V[k][1] + (mx * sy) / sw];
      }
    }
  }
  return verts;
}
// ---- クリッピングマスク ----
// part.clip = { masks: [部品の id], invert }。この部品は、マスクの部品（見えているものだけ、不透明度つき）を重ねた形のアルファを掛けて描く（invert なら 1 − アルファ）
export function clipMasks(project, part) {
  if (!part.clip || !part.clip.masks || !part.clip.masks.length) return null;
  const list = part.clip.masks.map((id) => project.parts.find((x) => x.id === id)).filter((x) => x && x !== part);
  return list.length ? list : null;
}
export function cleanClips(project) {
  const ids = new Set(project.parts.map((x) => x.id));
  for (const p of project.parts) {
    if (!p.clip) continue;
    p.clip.masks = (p.clip.masks || []).filter((id) => ids.has(id) && id !== p.id);
    if (!p.clip.masks.length) delete p.clip;
  }
}

// 全部の部品の今の頂点（格子 → 頂点の形 → スキニング → グルー）
export function posedVerts(project, S, values, anim) {
  const verts = {};
  for (const part of project.parts) verts[part.id] = skinnedVerts(project, part, S, values, anim);
  return applyGlues(project, verts);
}

// ---- アニメーション ----
export const CHANNELS = ["rot", "x", "y", "sx"];
export const DEFAULTS = { rot: 0, x: 0, y: 0, sx: 1 };

export function newClip(name) {
  return { id: uid("c"), name: name || "clip", length: 1, loop: true, interp: "smooth", tracks: {}, parts: {}, params: {}, deforms: {} };
}

function sortedKeys(keys) { return keys.slice().sort((a, b) => a.t - b.t); }

// キーごとの緩急（そのキーから次のキーまでの区間に効く）。なし＝アニメ全体の補間（なめらか / 直線）
// "linear" 直線、"step" 次のキーまで止める、"in" ゆっくり出る、"out" ゆっくり止まる、"inout" 両方、[x1, y1, x2, y2] 3次ベジェ（CSS の cubic-bezier と同じ）
export const EASE_PRESETS = { in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], inout: [0.42, 0, 0.58, 1] };
export function easeCurve(ease) {
  const b = Array.isArray(ease) ? ease : EASE_PRESETS[ease];
  return b ? b.map(Number) : null;
}
// 3次ベジェ (0,0)-(x1,y1)-(x2,y2)-(1,1) の x=u の y
export function bezierEase(b, u) {
  const [x1, y1, x2, y2] = b;
  const bx = (s) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
  const by = (s) => 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
  let lo = 0, hi = 1, s = u;
  for (let i = 0; i < 40; i++) { s = (lo + hi) / 2; if (bx(s) < u) lo = s; else hi = s; }
  return by(s);
}

// 1つのチャンネルの値。smooth は Catmull-Rom（ループなら端を回り込む）、linear は直線
export function evalChannel(keys, t, clip, def) {
  if (!keys || !keys.length) return def;
  const K = sortedKeys(keys), n = K.length, L = clip.length;
  if (n === 1) return K[0].v;
  let i = -1;
  for (let k = 0; k < n; k++) if (K[k].t <= t) i = k;
  let k0, k1, t0, t1;
  if (i === -1 || i === n - 1) {
    if (!clip.loop) return i === -1 ? K[0].v : K[n - 1].v;
    k0 = n - 1; k1 = 0; t0 = K[n - 1].t; t1 = K[0].t + L;
    if (i === -1) t += L;
  } else { k0 = i; k1 = i + 1; t0 = K[k0].t; t1 = K[k1].t; }
  const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  const p1 = K[k0].v, p2 = K[k1].v;
  const e = K[k0].ease;
  if (e === "step") return p1;
  if (e === "linear") return p1 + (p2 - p1) * u;
  const bz = easeCurve(e);
  if (bz) return p1 + (p2 - p1) * bezierEase(bz, u);
  if (clip.interp === "linear") return p1 + (p2 - p1) * u;
  // 前後のキー（ループなら回り込み、時間の間隔の違いを考慮した Catmull-Rom）
  const at = (k) => {
    if (clip.loop) { const m = ((k % n) + n) % n; return { v: K[m].v, t: K[m].t + Math.floor(k / n) * L }; }
    const m = Math.max(0, Math.min(n - 1, k));
    return { v: K[m].v, t: K[m].t + (k - m) * 1e-3 };
  };
  const base = k0 === n - 1 && k1 === 0 ? n - 1 : k0;
  const a = at(base - 1), b = { v: p1, t: t0 }, c = { v: p2, t: t1 }, d = at(base + 2);
  if (!clip.loop) { if (base === 0) a.v = b.v; if (base + 1 >= n - 1) d.v = c.v; }
  const dt = c.t - b.t;
  const m1 = b.t - a.t > 1e-9 ? ((c.v - a.v) / (c.t - a.t)) * dt : 0;
  const m2 = d.t - c.t > 1e-9 ? ((d.v - b.v) / (d.t - b.t)) * dt : 0;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
}

export function evalStep(keys, t, def) {
  if (!keys || !keys.length) return def;
  const K = sortedKeys(keys);
  let v = K[K.length - 1].v;
  for (const k of K) if (k.t <= t) v = k.v;
  if (t < K[0].t) v = K[K.length - 1].v;
  return v;
}

// 姿勢 = キーの補間 + 揺れ物（ばね）の遅れ。opts.physics === false ならキーだけ（編集で値を読むとき）
export function clipPose(project, clip, t, opts = {}) {
  const pose = clipPoseKeys(project, clip, t);
  if (opts.physics === false || !clip) return pose;
  const sim = springSim(project, clip);
  if (!sim) return pose;
  for (const [id, off] of Object.entries(sim.at(t))) { pose[id] ||= { ...DEFAULTS }; pose[id].rot = (pose[id].rot || 0) + off; }
  return pose;
}

// ---- 揺れ物（ばね）: 骨の先を質点にして、キーの動きに遅れて付いていく角度を足す ----
// bone.spring = { freq: 揺れの速さ (Hz), damping: 減衰比 (0〜1), gravity: 下向きの重力 (px/s²), mix: 効き (0〜1) }
// アニメの時刻だけで決まるように、0 秒から一定の刻みで計算し（ループなら3周して落ち着いた最後の周）、結果を表にしておく
export const SPRING_DEFAULTS = { freq: 2.5, damping: 0.4, gravity: 0, mix: 1 };
const SIM_DT = 1 / 120;
const simCache = new WeakMap();
export function springBones(project) { return bonesSorted(project).filter((b) => b.spring); }
export function springSim(project, clip) {
  const sb = springBones(project);
  if (!sb.length) return null;
  const sig = JSON.stringify([clip.tracks, clip.length, clip.loop, clip.interp, project.bones.map((b) => [b.id, b.parent, b.x, b.y, b.rot, b.length, b.spring])]);
  const c = simCache.get(clip);
  if (c && c.sig === sig && c.project === project) return c.sim;
  const steps = Math.max(1, Math.round(clip.length / SIM_DT)), dt = clip.length / steps;
  const cycles = clip.loop ? 3 : 1;
  const st = {}, off = {};
  const table = sb.map(() => new Float32Array(steps + 1));
  for (let cyc = 0; cyc < cycles; cyc++) {
    for (let i = 0; i <= steps; i++) {
      if (cyc > 0 && i === 0) continue; // ループの継ぎ目は前の周の最後と同じ時刻
      const t = Math.min(clip.length, i * dt);
      const base = clipPoseKeys(project, clip, clip.loop && i === steps ? 0 : t);
      sb.forEach((b, j) => {
        const sp = { ...SPRING_DEFAULTS, ...b.spring };
        const pose = {};
        for (const [id, o] of Object.entries(base)) pose[id] = { ...o };
        for (const [id, a] of Object.entries(off)) if (id !== b.id) { pose[id] ||= { ...DEFAULTS }; pose[id].rot = (pose[id].rot || 0) + a; }
        const W = poseWorld(project, pose)[b.id];
        const o0 = apply(W, [0, 0]), tip = apply(W, [b.length, 0]);
        let s = st[b.id];
        if (!s) s = st[b.id] = { p: tip.slice(), v: [0, 0] };
        else {
          const w = 2 * Math.PI * sp.freq, k = w * w, cdamp = 2 * sp.damping * w;
          // 半陰的オイラー（刻みを細かくして安定させる）
          for (let q = 0; q < 4; q++) {
            const h = dt / 4;
            s.v[0] += (k * (tip[0] - s.p[0]) - cdamp * s.v[0]) * h;
            s.v[1] += (k * (tip[1] - s.p[1]) - cdamp * s.v[1] + sp.gravity) * h;
            s.p[0] += s.v[0] * h; s.p[1] += s.v[1] * h;
          }
          // 骨の長さを保つ（振り子）
          const dx = s.p[0] - o0[0], dy = s.p[1] - o0[1], L = Math.hypot(dx, dy) || 1, len = Math.hypot(tip[0] - o0[0], tip[1] - o0[1]);
          s.p = [o0[0] + (dx / L) * len, o0[1] + (dy / L) * len];
        }
        let a = Math.atan2(s.p[1] - o0[1], s.p[0] - o0[0]) - Math.atan2(tip[1] - o0[1], tip[0] - o0[0]);
        a = Math.atan2(Math.sin(a), Math.cos(a));
        a = Math.max(-1.6, Math.min(1.6, a)) * sp.mix;
        off[b.id] = a;
        table[j][i] = a;
        if (clip.loop && i === steps) table[j][0] = a; // ループの 0 秒は前の周の終わりと同じ
      });
    }
  }
  const sim = {
    at(t) {
      const L = clip.length, u = clip.loop ? (((t % L) + L) % L) / dt : Math.max(0, Math.min(steps, t / dt));
      const i = Math.min(steps - 1, Math.floor(u)), f = u - i, out = {};
      sb.forEach((b, j) => (out[b.id] = table[j][i] * (1 - f) + table[j][Math.min(steps, i + 1)] * f));
      return out;
    },
  };
  simCache.set(clip, { sig, sim, project });
  return sim;
}

export function clipPoseKeys(project, clip, t) {
  const pose = {};
  if (!clip) return pose;
  for (const b of project.bones) {
    const tr = clip.tracks[b.id];
    if (!tr) continue;
    const o = {};
    for (const ch of CHANNELS) o[ch] = evalChannel(tr[ch], t, clip, DEFAULTS[ch]);
    pose[b.id] = o;
  }
  return pose;
}

// 部品の表示・描画順の切り替え（段階的）
export function clipPartState(project, clip, t) {
  const st = {};
  for (const p of project.parts) {
    const tr = clip && clip.parts && clip.parts[p.id];
    const op0 = p.opacity ?? 1;
    st[p.id] = { visible: tr ? evalStep(tr.visible, t, p.visible) : p.visible, z: tr ? evalStep(tr.z, t, p.z) : p.z,
      opacity: tr && tr.opacity && tr.opacity.length ? Math.max(0, Math.min(1, evalChannel(tr.opacity, t, clip, op0))) : op0 };
  }
  return st;
}

export function setKey(clip, boneId, ch, t, v, eps = 1e-4) {
  clip.tracks[boneId] ||= {};
  const keys = (clip.tracks[boneId][ch] ||= []);
  const k = keys.find((k) => Math.abs(k.t - t) < eps);
  if (k) k.v = v; else keys.push({ t, v });
  keys.sort((a, b) => a.t - b.t);
}

export function setParamKey(clip, paramId, t, v, eps = 1e-4) {
  clip.params ||= {};
  const keys = (clip.params[paramId] ||= []);
  const k = keys.find((k) => Math.abs(k.t - t) < eps);
  if (k) k.v = v; else keys.push({ t, v });
  keys.sort((a, b) => a.t - b.t);
}

export function setPartKey(clip, partId, ch, t, v, eps = 1e-4) {
  clip.parts ||= {};
  clip.parts[partId] ||= {};
  const keys = (clip.parts[partId][ch] ||= []);
  const k = keys.find((k) => Math.abs(k.t - t) < eps);
  if (k) k.v = v; else keys.push({ t, v });
  keys.sort((a, b) => a.t - b.t);
}

// ---- まとめて・やわらかく動かす: 選んだ点は 1、まわりの点は選んだ点までの距離が radius より近いほど強く（cos で 1 → 0）----
export function softFactors(pts, selected, radius = 0) {
  const sel = [...new Set(selected)].filter((i) => i >= 0 && i < pts.length), on = new Set(sel);
  return pts.map((p, k) => {
    if (on.has(k)) return 1;
    if (!(radius > 0) || !sel.length) return 0;
    let d = Infinity; for (const i of sel) d = Math.min(d, Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
    return d < radius ? 0.5 + 0.5 * Math.cos((Math.PI * d) / radius) : 0;
  });
}
// 四角の中の点の番号
export function pointsInRect(pts, a, b) {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  return pts.map((p, i) => (p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1 ? i : -1)).filter((i) => i >= 0);
}

// ---- キーを減らす: 動きがほぼ変わらない範囲で、骨とパラメータのキーを間引く ----
// 骨のキーは、その骨と子孫の骨の根元・先の位置（キーだけの姿勢、揺れ物なし）が元の動きから tol px 以内に収まるものだけ消す。
// パラメータのキーは値の差が paramTol 以内。緩急（ease）の付いたキーがあるチャンネルは触らない。1つずつ、ずれの一番小さいキーから消す。
export function simplifyClip(project, clip, opts = {}) {
  const tol = opts.tol ?? 0.5, paramTol = opts.paramTol ?? 0.2, fps = opts.fps ?? 120, L = clip.length;
  const times = Array.from({ length: Math.max(2, Math.round(L * fps) + 1) }, (_, i) => (i / Math.round(L * fps)) * L);
  const before = countClipKeys(clip);
  const pts = (W, ids) => ids.flatMap((id) => { const b = project.bones.find((x) => x.id === id), m = W[id]; return [[m[4], m[5]], [m[0] * b.length + m[4], m[1] * b.length + m[5]]]; });
  // 窓: K（キーを1つ消した後）の i 番の前後 span 個のキーの間の時刻
  const windowOf = (K, i, span) => {
    const n = K.length, out = [];
    if (clip.loop && n <= 2 * span) return times.map((_, j) => j);
    const a = i - span, b = i + span - 1;
    const tA = clip.loop ? K[((a % n) + n) % n].t - Math.ceil(-a / n) * L * (a < 0) : K[Math.max(0, a)].t;
    const tB = clip.loop ? K[((b % n) + n) % n].t + Math.floor(b / n) * L : K[Math.min(n - 1, b)].t;
    for (let j = 0; j < times.length; j++) { const t = times[j]; for (const s of clip.loop ? [t - L, t, t + L] : [t]) if (s >= tA - 1e-9 && s <= tB + 1e-9) { out.push(j); break; } }
    return out;
  };
  // 1つのチャンネルを減らす。キーを1つ消すたびに、近くの4つのキーの値を最小二乗で合わせ直す（元のチャンネルの曲線に近づける）
  const solve = (A, y) => { // 正規方程式（小さい）
    const m = A[0].length, N = Array.from({ length: m }, () => new Array(m + 1).fill(0));
    A.forEach((row, r) => { for (let i = 0; i < m; i++) { for (let j = 0; j < m; j++) N[i][j] += row[i] * row[j]; N[i][m] += row[i] * y[r]; } });
    for (let i = 0; i < m; i++) N[i][i] += 1e-9;
    for (let i = 0; i < m; i++) { let pv = i; for (let r = i + 1; r < m; r++) if (Math.abs(N[r][i]) > Math.abs(N[pv][i])) pv = r; [N[i], N[pv]] = [N[pv], N[i]];
      for (let r = 0; r < m; r++) if (r !== i) { const f = N[r][i] / N[i][i]; for (let c = i; c <= m; c++) N[r][c] -= f * N[i][c]; } }
    return N.map((row, i) => row[m] / row[i]);
  };
  const reduce = (keys, errAt, def) => {
    if (!keys || keys.length < 3 || keys.some((k) => k.ease)) return;
    keys.sort((a, b) => a.t - b.t);
    const ref = times.map((t) => evalChannel(keys, t, clip, def));
    for (;;) {
      const n = keys.length; if (n <= 2) return;
      let best = null, bestE = Infinity;
      for (let i = 0; i < n; i++) {
        if (!clip.loop && (i === 0 || i === n - 1)) continue;
        const k = keys.splice(i, 1)[0], m = keys.length;
        // 合わせ直すキー（消した所の前後2つずつ。端は固定）
        let idx = [i - 2, i - 1, i, i + 1].map((j) => (clip.loop ? ((j % m) + m) % m : j)).filter((j, q, a) => j >= 0 && j < m && a.indexOf(j) === q && (clip.loop || (j > 0 && j < m - 1)));
        const old = idx.map((j) => keys[j].v), win = windowOf(keys, i, 4);
        if (idx.length && win.length) {
          const base = win.map((j) => evalChannel(keys, times[j], clip, def));
          const A = win.map(() => []);
          idx.forEach((kj, c) => { keys[kj].v += 1; win.forEach((j, r) => { A[r][c] = evalChannel(keys, times[j], clip, def) - base[r]; }); keys[kj].v -= 1; });
          const d = solve(A, win.map((j, r) => ref[j] - base[r]));
          if (d.every(Number.isFinite)) idx.forEach((kj, c) => { keys[kj].v += d[c]; });
        }
        let e = 0; for (const j of win) { e = Math.max(e, errAt(j)); if (e > bestE) break; }
        const vals = idx.map((j) => keys[j].v);
        idx.forEach((j, c) => { keys[j].v = old[c]; });
        keys.splice(i, 0, k);
        if (e < bestE) { bestE = e; best = { i, idx: idx.map((j) => (j >= i ? j + 1 : j)), vals }; }
      }
      if (!best || bestE > 1) return;
      best.idx.forEach((j, c) => { keys[j].v = best.vals[c]; });
      keys.splice(best.i, 1);
    }
  };
  // together: 時刻ごとにまとめて消す（全部の骨・パラメータで同じ時刻のキーを残す。タイムラインが見やすい）
  if (opts.together) {
    const chans = [];
    for (const b of project.bones) { const tr = clip.tracks[b.id]; if (tr) for (const ch of CHANNELS) if (tr[ch] && tr[ch].length >= 3 && !tr[ch].some((k) => k.ease)) chans.push({ keys: tr[ch], def: DEFAULTS[ch] }); }
    const pch = [];
    for (const [id, keys] of Object.entries(clip.params || {})) if (keys.length >= 3 && !keys.some((k) => k.ease)) { const prm = (project.params || []).find((x) => x.id === id); pch.push({ keys, def: prm ? prm.def ?? 0 : 0 }); }
    const all = [...chans, ...pch];
    all.forEach((c) => { c.keys.sort((a, b) => a.t - b.t); c.ref = times.map((t) => evalChannel(c.keys, t, clip, c.def)); });
    pch.forEach((c) => { c.param = true; });
    const ids = project.bones.map((b) => b.id), W0p = times.map((t) => pts(poseWorld(project, clipPoseKeys(project, clip, t)), ids));
    const tkey = (t) => Math.round(t * 1e4);
    const colTimes = () => [...new Set(all.flatMap((c) => c.keys.map((k) => tkey(k.t))))].sort((a, b) => a - b);
    for (;;) {
      const cols = colTimes(); if (cols.length <= 3) break;
      let best = null, bestE = Infinity;
      for (let ci = 0; ci < cols.length; ci++) {
        if (!clip.loop && (ci === 0 || ci === cols.length - 1)) continue;
        const T = cols[ci], saved = [];
        // 窓: その時刻の前後4列
        const lo = cols[ci - 4] ?? (clip.loop ? cols[(ci - 4 + cols.length) % cols.length] - Math.round(L * 1e4) : cols[0]);
        const hi = cols[ci + 4] ?? (clip.loop ? cols[(ci + 4) % cols.length] + Math.round(L * 1e4) : cols[cols.length - 1]);
        const win = []; times.forEach((t, j) => { const x = tkey(t); if ([x - Math.round(L * 1e4), x, x + Math.round(L * 1e4)].some((y) => y >= lo && y <= hi)) win.push(j); });
        let ok = true;
        for (const c of all) {
          const i = c.keys.findIndex((k) => tkey(k.t) === T); if (i < 0) continue;
          if (c.keys.length <= 2) { ok = false; break; }
          const k = c.keys.splice(i, 1)[0], m = c.keys.length;
          const idx = [i - 2, i - 1, i, i + 1].map((j) => (clip.loop ? ((j % m) + m) % m : j)).filter((j, q, a) => j >= 0 && j < m && a.indexOf(j) === q && (clip.loop || (j > 0 && j < m - 1)));
          const old = idx.map((j) => c.keys[j].v);
          saved.push({ c, i, k, idx, old });
          const base = win.map((j) => evalChannel(c.keys, times[j], clip, c.def)), A = win.map(() => []);
          idx.forEach((kj, cc) => { c.keys[kj].v += 1; win.forEach((j, r) => { A[r][cc] = evalChannel(c.keys, times[j], clip, c.def) - base[r]; }); c.keys[kj].v -= 1; });
          const d = idx.length && win.length ? solve(A, win.map((j, r) => c.ref[j] - base[r])) : [];
          if (d.every(Number.isFinite)) idx.forEach((kj, cc) => { c.keys[kj].v += d[cc]; });
        }
        let e = ok ? 0 : Infinity;
        if (ok) for (const j of win) {
          const P = pts(poseWorld(project, clipPoseKeys(project, clip, times[j])), ids);
          P.forEach((q, k) => { e = Math.max(e, Math.hypot(q[0] - W0p[j][k][0], q[1] - W0p[j][k][1]) / tol); });
          for (const c of pch) e = Math.max(e, Math.abs(evalChannel(c.keys, times[j], clip, c.def) - c.ref[j]) / paramTol);
          if (e > bestE) break;
        }
        const vals = saved.map((s) => s.idx.map((j) => s.c.keys[j].v));
        for (const s of saved.reverse()) { s.idx.forEach((j, cc) => { s.c.keys[j].v = s.old[cc]; }); s.c.keys.splice(s.i, 0, s.k); }
        saved.reverse();
        if (e < bestE) { bestE = e; best = { T, saved: saved.map((s, n) => ({ c: s.c, i: s.i, idx: s.idx.map((j) => (j >= s.i ? j + 1 : j)), vals: vals[n] })) }; }
      }
      if (!best || bestE > 1) break;
      for (const s of best.saved) { s.idx.forEach((j, cc) => { s.c.keys[j].v = s.vals[cc]; }); }
      for (const s of best.saved) { const i = s.c.keys.findIndex((k) => tkey(k.t) === best.T); if (i >= 0) s.c.keys.splice(i, 1); }
    }
    return { before, after: countClipKeys(clip), times: colTimes().length };
  }
  // 骨: 元の動きの点を先に測る
  const W0 = times.map((t) => poseWorld(project, clipPoseKeys(project, clip, t)));
  for (const b of bonesSorted(project)) {
    const tr = clip.tracks[b.id]; if (!tr) continue;
    const ids = [b.id, ...descendants(project, b.id).map((x) => x.id)];
    const ref = W0.map((W) => pts(W, ids));
    for (const ch of CHANNELS) reduce(tr[ch], (j) => {
      const P = pts(poseWorld(project, clipPoseKeys(project, clip, times[j])), ids);
      let e = 0; P.forEach((q, k) => { e = Math.max(e, Math.hypot(q[0] - ref[j][k][0], q[1] - ref[j][k][1])); });
      return e / tol;
    }, DEFAULTS[ch]);
  }
  for (const [id, keys] of Object.entries(clip.params || {})) {
    const prm = (project.params || []).find((x) => x.id === id), def = prm ? prm.def ?? 0 : 0;
    const ref = times.map((t) => evalChannel(keys, t, clip, def));
    reduce(keys, (j) => Math.abs(evalChannel(keys, times[j], clip, def) - ref[j]) / paramTol, def);
  }
  return { before, after: countClipKeys(clip) };
}
export function countClipKeys(clip) {
  let n = 0;
  for (const tr of Object.values(clip.tracks || {})) for (const ks of Object.values(tr)) n += ks.length;
  for (const ks of Object.values(clip.params || {})) n += ks.length;
  for (const tr of Object.values(clip.parts || {})) for (const ks of Object.values(tr)) n += ks.length;
  for (const ks of Object.values(clip.deforms || {})) n += (ks.length || 0);
  return n;
}

export function keyTimes(clip, boneId) {
  const s = new Set();
  const tr = clip.tracks[boneId];
  if (tr) for (const ch of CHANNELS) (tr[ch] || []).forEach((k) => s.add(Math.round(k.t * 1e4) / 1e4));
  return [...s].sort((a, b) => a - b);
}

export function allKeyTimes(clip) {
  const s = new Set();
  for (const id of Object.keys(clip.tracks)) keyTimes(clip, id).forEach((t) => s.add(t));
  for (const pt of Object.values(clip.parts || {})) for (const keys of Object.values(pt)) keys.forEach((k) => s.add(Math.round(k.t * 1e4) / 1e4));
  for (const keys of Object.values(clip.params || {})) keys.forEach((k) => s.add(Math.round(k.t * 1e4) / 1e4));
  for (const keys of Object.values(clip.deforms || {})) keys.forEach((k) => s.add(Math.round(k.t * 1e4) / 1e4));
  return [...s].sort((a, b) => a - b);
}

// ---- 1つの時刻の全部のキー（骨・パラメータ・部品・変形）を写す・貼る ----
// 写したもの: { bones: {骨id: {ch: {v, ease}}}, params: {id: {v, ease}}, parts: {部品id: {ch: {v, ease}}}, deforms: {key: {v, ease}} }
// その時刻にキーが無い対象は入らない（貼っても今のキーを変えない）。緩急（ease）もそのまま写す。
export function copyFrameKeys(clip, t, eps = 1e-4) {
  const at = (keys) => (keys || []).find((k) => Math.abs(k.t - t) < eps);
  const pick = (k) => ({ v: structuredClone(k.v), ...(k.ease != null ? { ease: structuredClone(k.ease) } : {}) });
  const out = { bones: {}, params: {}, parts: {}, deforms: {} };
  let n = 0;
  for (const [id, tr] of Object.entries(clip.tracks || {})) for (const ch of CHANNELS) { const k = at(tr[ch]); if (k) { (out.bones[id] ||= {})[ch] = pick(k); n++; } }
  for (const [id, keys] of Object.entries(clip.params || {})) { const k = at(keys); if (k) { out.params[id] = pick(k); n++; } }
  for (const [id, pt] of Object.entries(clip.parts || {})) for (const [ch, keys] of Object.entries(pt)) { const k = at(keys); if (k) { (out.parts[id] ||= {})[ch] = pick(k); n++; } }
  for (const [key, keys] of Object.entries(clip.deforms || {})) { const k = at(keys); if (k) { out.deforms[key] = pick(k); n++; } }
  out.count = n;
  return out;
}

export function pasteFrameKeys(clip, data, t, eps = 1e-4) {
  const put = (keys, src) => {
    const k = keys.find((q) => Math.abs(q.t - t) < eps), v = structuredClone(src.v);
    const nk = k || { t }; nk.v = v;
    if (src.ease != null) nk.ease = structuredClone(src.ease); else delete nk.ease;
    if (!k) keys.push(nk);
    keys.sort((a, b) => a.t - b.t);
  };
  let n = 0;
  clip.tracks ||= {};
  for (const [id, chs] of Object.entries(data.bones || {})) for (const [ch, src] of Object.entries(chs)) { clip.tracks[id] ||= {}; put((clip.tracks[id][ch] ||= []), src); n++; }
  for (const [id, src] of Object.entries(data.params || {})) { clip.params ||= {}; put((clip.params[id] ||= []), src); n++; }
  for (const [id, chs] of Object.entries(data.parts || {})) for (const [ch, src] of Object.entries(chs)) { clip.parts ||= {}; clip.parts[id] ||= {}; put((clip.parts[id][ch] ||= []), src); n++; }
  for (const [key, src] of Object.entries(data.deforms || {})) { clip.deforms ||= {}; put((clip.deforms[key] ||= []), src); n++; }
  return n;
}

export function hitPart(project, partStates, posedVerts, p) {
  const order = project.parts.slice().sort((a, b) => partStates[b.id].z - partStates[a.id].z);
  for (const part of order) {
    if (!partStates[part.id].visible) continue;
    const V = posedVerts[part.id];
    for (const [a, b, c] of part.mesh.tris) if (pointInPolygon(p, [V[a], V[b], V[c]])) return part;
  }
  return null;
}

// ---- デフォーマー（Live2D 型） ----
// 格子デフォーマー: 休みの姿勢の世界座標の矩形 (x, y, w, h) に cols×rows の点。部品は part.deformer で付く。
// パラメータ: 値（min..max、既定 def）。形（shape）: あるパラメータのある値のときの、格子の点・部品の頂点のずれ。
// 値の間は隣の形どうしを直線で混ぜ（既定値ではずれ 0）、複数のパラメータのずれは足し合わせる。
// 順番: 部品の休みの頂点 → 格子で曲げる → 部品の頂点の形を足す → 骨でスキニング

export function ensureDeformData(project) {
  project.deformers ||= []; project.params ||= []; project.shapes ||= []; project.glues ||= [];
  for (const c of project.clips) { c.params ||= {}; c.deforms ||= {}; }
  return project;
}

export function newParam(project, name) {
  const p = { id: uid("q"), name: name || "パラメータ" + (project.params.length + 1), min: -1, max: 1, def: 0 };
  project.params.push(p);
  return p;
}

export function newDeformer(project, parts, cols = 4, rows = 4, pad = 10) {
  const pts = [];
  for (const part of parts) pts.push(...restVerts(part));
  const bb = bboxOf(pts);
  const d = { id: uid("d"), name: "格子" + (project.deformers.length + 1), x: bb.minX - pad, y: bb.minY - pad, w: bb.w + pad * 2, h: bb.h + pad * 2, cols, rows };
  project.deformers.push(d);
  for (const part of parts) part.deformer = d.id;
  return d;
}

export function gridRest(d) {
  const out = [];
  for (let j = 0; j < d.rows; j++) for (let i = 0; i < d.cols; i++) out.push([d.x + (d.w * i) / (d.cols - 1), d.y + (d.h * j) / (d.rows - 1)]);
  return out;
}

export function targetSize(project, kind, id) {
  if (kind === "deformer") { const d = project.deformers.find((x) => x.id === id); return d ? d.cols * d.rows : 0; }
  const part = project.parts.find((x) => x.id === id); return part ? part.mesh.verts.length : 0;
}

// パラメータの今の値: 既定値に、アニメのキー（clip.params）や手で決めた値（override）を重ねる
export function paramValues(project, clip, t, override) {
  const v = {};
  for (const p of project.params || []) {
    let x = p.def;
    const keys = clip && clip.params && clip.params[p.id];
    if (keys && keys.length) x = evalChannel(keys, t, clip, p.def);
    if (override && override[p.id] !== undefined) x = override[p.id];
    v[p.id] = Math.max(p.min, Math.min(p.max, x));
  }
  return v;
}

// 1つのパラメータ・1つの対象の、値 x のときのずれ（形の間を直線で混ぜる）
export function shapeOffsetsAt(project, param, kind, id, x, n) {
  const list = project.shapes.filter((s) => s.param === param.id && s.target.kind === kind && s.target.id === id);
  if (!list.length) return null;
  const pts = list.map((s) => ({ v: s.value, o: s.offsets }));
  if (!pts.some((q) => Math.abs(q.v - param.def) < 1e-9)) pts.push({ v: param.def, o: null });
  pts.sort((a, b) => a.v - b.v);
  const get = (q, i) => (q.o && q.o[i]) || [0, 0];
  let a = pts[0], b = pts[pts.length - 1];
  if (x <= a.v) b = a; else if (x >= b.v) a = b;
  else for (let k = 0; k < pts.length - 1; k++) if (x >= pts[k].v && x <= pts[k + 1].v) { a = pts[k]; b = pts[k + 1]; break; }
  const f = b.v > a.v ? (x - a.v) / (b.v - a.v) : 0;
  const out = new Array(n);
  for (let i = 0; i < n; i++) { const p = get(a, i), q = get(b, i); out[i] = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; }
  return out;
}

export function targetOffsets(project, kind, id, values, anim) {
  const n = targetSize(project, kind, id);
  const out = new Array(n).fill(null).map(() => [0, 0]);
  let any = false;
  const ak = anim && animDeformOffsets(anim.clip, kind + ":" + id, anim.t, n);
  if (ak) { any = true; for (let i = 0; i < n; i++) { out[i][0] += ak[i][0]; out[i][1] += ak[i][1]; } }
  for (const param of project.params || []) {
    const o = shapeOffsetsAt(project, param, kind, id, values[param.id] ?? param.def, n);
    if (!o) continue;
    any = true;
    for (let i = 0; i < n; i++) { out[i][0] += o[i][0]; out[i][1] += o[i][1]; }
  }
  return any ? out : null;
}

export function deformerPoints(project, d, values, anim) {
  const R = gridRest(d), o = (values || anim) && targetOffsets(project, "deformer", d.id, values || {}, anim);
  return o ? R.map((p, i) => [p[0] + o[i][0], p[1] + o[i][1]]) : R;
}

// 格子の点のずれを、なめらか（Catmull-Rom の双3次）に内側の点へ配る。格子の外は端のずれのまま
const CR = (t) => [(-t * t * t + 2 * t * t - t) / 2, (3 * t * t * t - 5 * t * t + 2) / 2, (-3 * t * t * t + 4 * t * t + t) / 2, (t * t * t - t * t) / 2];
export function latticeDisplace(d, offs, p) {
  const gu = Math.max(0, Math.min(d.cols - 1, ((p[0] - d.x) / d.w) * (d.cols - 1)));
  const gv = Math.max(0, Math.min(d.rows - 1, ((p[1] - d.y) / d.h) * (d.rows - 1)));
  const ci = Math.min(d.cols - 2, Math.floor(gu)), cj = Math.min(d.rows - 2, Math.floor(gv));
  const wu = CR(gu - ci), wv = CR(gv - cj);
  let x = 0, y = 0;
  for (let b = 0; b < 4; b++) {
    const j = Math.max(0, Math.min(d.rows - 1, cj - 1 + b));
    for (let a = 0; a < 4; a++) {
      const i = Math.max(0, Math.min(d.cols - 1, ci - 1 + a));
      const w = wu[a] * wv[b], o = offs[j * d.cols + i];
      x += w * o[0]; y += w * o[1];
    }
  }
  return [x, y];
}

export function deformedRestVerts(project, part, values, anim) {
  let V = restVerts(part);
  const d = part.deformer && (project.deformers || []).find((x) => x.id === part.deformer);
  if (d) {
    const offs = targetOffsets(project, "deformer", d.id, values, anim);
    if (offs) V = V.map((p) => { const q = latticeDisplace(d, offs, p); return [p[0] + q[0], p[1] + q[1]]; });
  }
  const po = targetOffsets(project, "part", part.id, values, anim);
  if (po) V = V.map((p, i) => [p[0] + po[i][0], p[1] + po[i][1]]);
  return V;
}

// 形を編集する: パラメータ param の値 x の形（なければ今の見た目から作る）
export function editableShape(project, param, kind, id, x) {
  let s = project.shapes.find((q) => q.param === param.id && q.target.kind === kind && q.target.id === id && Math.abs(q.value - x) < 1e-6);
  if (!s) {
    const n = targetSize(project, kind, id);
    const cur = shapeOffsetsAt(project, param, kind, id, x, n) || new Array(n).fill(null).map(() => [0, 0]);
    s = { id: uid("s"), param: param.id, value: Math.round(x * 1e4) / 1e4, target: { kind, id }, offsets: cur.map((q) => [q[0], q[1]]) };
    project.shapes.push(s);
  }
  return s;
}

// 部品の頂点数が変わったら、その部品の形を合わせる（足した頂点は近い頂点のずれ）
export function syncPartShapes(project, part, oldVerts) {
  const lists = (project.shapes || []).filter((s) => s.target.kind === "part" && s.target.id === part.id).map((s) => [s, "offsets"]);
  for (const c of project.clips) for (const k of (c.deforms || {})["part:" + part.id] || []) lists.push([k, "v"]);
  for (const [s, f] of lists) {
    const old = s[f];
    s[f] = part.mesh.verts.map((p) => {
      let best = 0, bd = Infinity;
      oldVerts.forEach((q, k) => { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; if (d < bd) { bd = d; best = k; } });
      return (old[best] || [0, 0]).slice();
    });
  }
}

// 形（ずれ）を持つ部品: 格子に付いていてその格子に形がある、または部品自身に形がある
export function deformableParts(project) {
  const sh = project.shapes || [];
  const keyed = new Set();
  for (const c of project.clips) for (const [k, keys] of Object.entries(c.deforms || {})) if (keys.length) keyed.add(k);
  return project.parts.filter((part) => keyed.has("part:" + part.id) || (part.deformer && keyed.has("deformer:" + part.deformer)) ||
    sh.some((s) => (s.target.kind === "part" && s.target.id === part.id) || (s.target.kind === "deformer" && s.target.id === part.deformer)));
}

// ---- アニメの中の変形（パラメータなし）: clip.deforms["deformer:<id>" | "part:<id>"] = [{t, v: [[dx, dy], ...]}] ----
// 補間は骨と同じ（なめらか / 直線）。値はキーの値の線形結合なので、キーごとの重みを求めて配列を混ぜる
export function animDeformOffsets(clip, key, t, n) {
  const keys = clip && clip.deforms && clip.deforms[key];
  if (!keys || !keys.length) return null;
  const K = keys.slice().sort((a, b) => a.t - b.t);
  const out = new Array(n).fill(null).map(() => [0, 0]);
  K.forEach((k, j) => {
    const w = evalChannel(K.map((q, i) => ({ t: q.t, v: i === j ? 1 : 0, ease: q.ease })), t, clip, 0);
    if (Math.abs(w) < 1e-9) return;
    for (let i = 0; i < n; i++) { const o = k.v[i] || [0, 0]; out[i][0] += w * o[0]; out[i][1] += w * o[1]; }
  });
  return out;
}

export function setDeformKey(clip, key, t, offsets, eps = 1e-4) {
  clip.deforms ||= {};
  const keys = (clip.deforms[key] ||= []);
  const k = keys.find((q) => Math.abs(q.t - t) < eps);
  const v = offsets.map((o) => [Math.round(o[0] * 100) / 100, Math.round(o[1] * 100) / 100]);
  if (k) k.v = v; else keys.push({ t, v });
  keys.sort((a, b) => a.t - b.t);
}
