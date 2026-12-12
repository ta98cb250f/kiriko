// 書き出し: zip に 部品の PNG + 汎用 JSON（character.json）+ 形式の説明（FORMAT.md）
import { SPRING_DEFAULTS, EASE_PRESETS, bonesSorted, boneLocalRest, boneRestWorld, clipPose, clipPartState, restVerts, paramValues, deformedRestVerts, deformableParts, CHANNELS } from "./model.js";

const r4 = (x) => Math.round(x * 1e4) / 1e4;
// 角度・uv・時刻は細かく（1e-4 rad でも 400px 先で 0.04px ずれ、uv の 1e-4 は大きな画像で 0.1px ずれる）
const r7 = (x) => Math.round(x * 1e7) / 1e7;

// 名前をファイル名・キーに使える形にして重複に番号を付ける
export function safeNames(items, fallback) {
  const used = new Set(), out = {};
  for (const it of items) {
    let base = String(it.name || fallback).replace(/[.:@/"%\\\s]+/g, "_").replace(/^_+|_+$/g, "") || fallback;
    let n = base, k = 2;
    while (used.has(n)) n = `${base}_${k++}`;
    used.add(n); out[it.id] = n;
  }
  return out;
}

// キーの緩急（なしならアニメ全体の interpolation）
const cv = (k) => (k.ease == null ? {} : { curve: Array.isArray(k.ease) ? k.ease.map(r4) : k.ease === "step" || k.ease === "linear" ? k.ease : (EASE_PRESETS[k.ease] || null) });
// 作った人が書いた説明（空なら入れない）
const desc = (o) => (o && typeof o.description === "string" && o.description.trim() ? { description: o.description.trim() } : {});

export function exportJson(project, tex, opts = {}) {
  const S = opts.scale ?? project.settings.exportScale ?? 1;
  const fps = opts.fps ?? project.settings.fps ?? 30;
  const bones = bonesSorted(project);
  const bName = safeNames(bones, "bone");
  const pName = safeNames(project.parts, "part");
  const cName = safeNames(project.clips, "anim");
  const qName = safeNames(project.params || [], "param");
  const dName = safeNames(project.deformers || [], "deformer");
  const defParts = deformableParts(project);
  const rest = {};
  const outBones = bones.map((b) => {
    const R = boneLocalRest(project, b), W = boneRestWorld(b);
    rest[b.id] = { x: R[4], y: R[5], a: Math.atan2(R[1], R[0]) };
    return {
      name: bName[b.id], ...desc(b), parent: b.parent ? bName[b.parent] : null,
      children: bones.filter((c) => c.parent === b.id).map((c) => bName[c.id]),
      ...(b.spring ? { spring: { ...SPRING_DEFAULTS, ...b.spring } } : {}),
      parts: project.parts.filter((pt) => Object.entries(pt.weights).some(([k, ws]) => k === b.id && ws.some((w) => w > 0))).map((pt) => pName[pt.id]),
      x: r4(R[4] * S), y: r4(R[5] * S), rotation: r7(Math.atan2(R[1], R[0])), length: r4(b.length * S),
      world: { x: r4(W[4] * S), y: r4(W[5] * S), rotation: r7(b.rot) },
    };
  });
  const order = project.parts.slice().sort((a, b) => a.z - b.z);
  const outParts = order.map((part, i) => {
    const t = tex[part.id];
    const V = restVerts(part);
    const wIds = Object.keys(part.weights).filter((k) => bName[k] && part.weights[k].some((w) => w > 0));
    return {
      name: pName[part.id], ...desc(part), image: t.path, imageSize: [t.w, t.h], drawOrder: i, visible: part.visible !== false, opacity: r4(part.opacity ?? 1),
      vertices: V.map((p) => [r4(p[0] * S), r4(p[1] * S)]),
      uvs: part.mesh.verts.map((p) => [r7((p[0] - t.origin[0]) / t.w), r7((p[1] - t.origin[1]) / t.h)]),
      triangles: part.mesh.tris.map((x) => x.slice()),
      outlineVertexCount: part.mesh.nOutline,
      deformer: part.deformer && dName[part.deformer] ? dName[part.deformer] : null,
      clip: part.clip && part.clip.masks && part.clip.masks.some((id) => pName[id]) ? { masks: part.clip.masks.filter((id) => pName[id]).map((id) => pName[id]), invert: !!part.clip.invert } : null,
      weights: part.mesh.verts.map((_, vi) => wIds.map((k) => [bName[k], r4(part.weights[k][vi] || 0)]).filter(([, w]) => w > 0)),
    };
  });
  const outAnims = project.clips.map((clip) => {
    const keys = { bones: {}, parts: {} };
    for (const b of bones) {
      const tr = clip.tracks[b.id];
      if (!tr) continue;
      const o = {};
      for (const ch of CHANNELS) if (tr[ch] && tr[ch].length) o[{ rot: "rotation", x: "x", y: "y", sx: "scaleX" }[ch]] =
        tr[ch].map((k) => ({ time: r7(k.t), value: ch === "x" || ch === "y" ? r4(k.v * S) : r7(k.v), ...cv(k) }));
      keys.bones[bName[b.id]] = o;
    }
    for (const part of order) {
      const tr = clip.parts && clip.parts[part.id];
      if (!tr) continue;
      const o = {};
      if (tr.visible && tr.visible.length) o.visible = tr.visible.map((k) => ({ time: r4(k.t), value: !!k.v }));
      if (tr.opacity && tr.opacity.length) o.opacity = tr.opacity.map((k) => ({ time: r4(k.t), value: r4(k.v), ...cv(k) }));
      if (tr.z && tr.z.length) o.drawOrder = tr.z.map((k) => ({ time: r4(k.t), value: order.filter((p) => p.z < k.v).length }));
      keys.parts[pName[part.id]] = o;
    }
    keys.params = {};
    for (const q of project.params || []) { const k = clip.params && clip.params[q.id]; if (k && k.length) keys.params[qName[q.id]] = k.map((x) => ({ time: r4(x.t), value: r4(x.v), ...cv(x) })); }
    keys.deforms = {};
    for (const [k, list] of Object.entries(clip.deforms || {})) {
      const [kind, id] = k.split(":"), nm = kind === "part" ? pName[id] : dName[id];
      if (nm && list.length) keys.deforms[kind + ":" + nm] = list.map((x) => ({ time: r4(x.t), offsets: x.v.map((o) => [r4(o[0] * S), r4(o[1] * S)]), ...cv(x) }));
    }
    // コマは等間隔 dt = length / n（n = round(length × fps)）。長さが 1/fps の整数倍でないときは dt が 1/fps と少し違う
    const n = Math.max(1, Math.round(clip.length * fps)), dt = clip.length / n;
    const times = [];
    for (let i = 0; i <= n - (clip.loop ? 1 : 0); i++) times.push(r7((clip.length * i) / n));
    const baked = {};
    for (const b of bones) baked[bName[b.id]] = { x: [], y: [], rotation: [], scaleX: [] };
    for (const t of times) {
      const pose = clipPose(project, clip, t);
      for (const b of bones) {
        const o = pose[b.id] || {}, r = rest[b.id], B = baked[bName[b.id]];
        B.x.push(r4((r.x + (o.x || 0)) * S)); B.y.push(r4((r.y + (o.y || 0)) * S));
        B.rotation.push(r7(r.a + (o.rot || 0))); B.scaleX.push(r4(o.sx ?? 1));
      }
    }
    const bakedParts = {};
    for (const part of defParts) bakedParts[pName[part.id]] = times.map((t) => deformedRestVerts(project, part, paramValues(project, clip, t), { clip, t }).map((p) => [r4(p[0] * S), r4(p[1] * S)]));
    const bakedOpacity = {};
    for (const part of order) if (clip.parts?.[part.id]?.opacity?.length) bakedOpacity[pName[part.id]] = times.map((t) => r4(clipPartState(project, clip, t)[part.id].opacity));
    return { name: cName[clip.id], ...desc(clip), length: r4(clip.length), loop: !!clip.loop, interpolation: clip.interp === "linear" ? "linear" : "catmull-rom", keys, baked: { fps, dt: r7(dt), times, bones: baked, parts: bakedParts, opacity: bakedOpacity } };
  });
  const out = {
    format: "web2d-rig-export", version: 1, name: project.name || "character", ...desc(project),
    generator: { name: "Web2D Rig", format: "web2d-rig-project", url: "https://ta98cb250f.github.io/web2d-rig/" },
    exportedAt: opts.exportedAt || new Date().toISOString(),
    ...(opts.files ? { files: opts.files } : {}),
    fields: FIELDS,
    algorithm: ALGORITHM,
    units: { length: "px", angle: "radian", axes: "x right, y down (rotation positive = clockwise on screen)" },
    scale: S, bones: outBones, parts: outParts, animations: outAnims,
    params: (project.params || []).map((q) => {
      const sh = (project.shapes || []).filter((x) => x.param === q.id);
      const tn = (kind) => [...new Set(sh.filter((x) => x.target.kind === kind).map((x) => (kind === "part" ? pName[x.target.id] : dName[x.target.id])).filter(Boolean))];
      return {
        name: qName[q.id], ...desc(q), min: q.min, max: q.max, default: q.def,
        affects: { deformers: tn("deformer"), parts: tn("part"),
          partsViaDeformers: project.parts.filter((pt) => pt.deformer && sh.some((x) => x.target.kind === "deformer" && x.target.id === pt.deformer)).map((pt) => pName[pt.id]) },
        shapeValues: [...new Set(sh.map((x) => r4(x.value)))].sort((a, b) => a - b),
        animatedIn: project.clips.filter((c) => c.params && c.params[q.id] && c.params[q.id].length).map((c) => cName[c.id]),
      };
    }),
    deformers: (project.deformers || []).map((d) => ({ name: dName[d.id], ...desc(d), x: r4(d.x * S), y: r4(d.y * S), width: r4(d.w * S), height: r4(d.h * S), cols: d.cols, rows: d.rows,
      parts: project.parts.filter((pt) => pt.deformer === d.id).map((pt) => pName[pt.id]) })),
    shapes: (project.shapes || []).filter((sh) => qName[sh.param] && (sh.target.kind === "part" ? pName[sh.target.id] : dName[sh.target.id])).map((sh) => ({
      param: qName[sh.param], value: r4(sh.value), target: sh.target.kind, name: sh.target.kind === "part" ? pName[sh.target.id] : dName[sh.target.id],
      offsets: sh.offsets.map((o) => [r4(o[0] * S), r4(o[1] * S)]),
    })),
    glues: (project.glues || []).filter((g) => pName[g.a] && pName[g.b] && g.pairs.length).map((g) => ({
      name: g.name || `${pName[g.a]}+${pName[g.b]}`, ...desc(g), partA: pName[g.a], partB: pName[g.b], weight: r4(Math.max(0, Math.min(1, g.weight ?? 0.5))), spread: r4((g.spread || 0) * S), pairs: g.pairs.map((x) => x.slice()),
    })),
  };
  addSummaries(out);
  return out;
}

// 他の AI や人が読んで分かるように、要素ごとに文章の要約（summary）と全体の概要（overview）を付ける
const list = (a) => (a && a.length ? a.join("・") : "なし");
export function addSummaries(o) {
  const tree = (name, depth) => {
    const b = o.bones.find((x) => x.name === name);
    return "  ".repeat(depth) + "- " + name + (b.description ? `（${b.description}）` : "") + "\n" + b.children.map((c) => tree(c, depth + 1)).join("");
  };
  for (const b of o.bones) b.summary = `骨「${b.name}」。親は${b.parent ? `「${b.parent}」` : "なし（根）"}、子は ${list(b.children)}。動かすと形が変わる部品: ${list(b.parts)}。` + (b.spring ? `揺れ物（ばね ${b.spring.freq} Hz、減衰 ${b.spring.damping}）で、動きに遅れて揺れる（baked に反映済み）。` : "") + (b.description ? `説明: ${b.description}` : "");
  for (const p of o.parts) {
    const bones = [...new Set(p.weights.flat().map(([n]) => n))];
    p.summary = `部品「${p.name}」（${p.imageSize[0]}×${p.imageSize[1]}px の画像、頂点 ${p.vertices.length}・三角形 ${p.triangles.length}、奥から ${p.drawOrder + 1} 番目）。付いている骨: ${list(bones)}。` +
      (p.deformer ? `格子「${p.deformer}」で曲がる。` : "") + (p.clip ? `部品 ${list(p.clip.masks)} の形の${p.clip.invert ? "外側" : "内側"}だけに描く（クリッピングマスク）。` : "") + (p.visible ? "" : "休みでは隠れている。") + (p.opacity < 1 ? `不透明度 ${p.opacity}。` : "") + (p.description ? `説明: ${p.description}` : "");
  }
  for (const q of o.params) {
    const a = q.affects, what = [];
    if (a.deformers.length) what.push(`格子 ${list(a.deformers)} を動かして 部品 ${list(a.partsViaDeformers)} を曲げる`);
    if (a.parts.length) what.push(`部品 ${list(a.parts)} の頂点を直接動かす`);
    q.summary = `パラメータ「${q.name}」。値は ${q.min}〜${q.max}（既定 ${q.default} で元の形）。${what.length ? what.join("。") : "まだ形がない"}。形を登録した値: ${list(q.shapeValues.map(String))}。キーのあるアニメ: ${list(q.animatedIn)}。` + (q.description ? `説明: ${q.description}` : "");
  }
  for (const g of o.glues || []) g.summary = `グルー「${g.name}」。部品「${g.partA}」と「${g.partB}」の継ぎ目の頂点 ${g.pairs.length} 組をつなぎ、動いても休みの位置関係のまま一緒に動かす（weight ${g.weight}: 0 なら ${g.partB} が ${g.partA} に付いていき、1 なら逆）。` + (g.description ? `説明: ${g.description}` : "");
  for (const d of o.deformers) d.summary = `格子デフォーマー「${d.name}」（${d.cols}×${d.rows} 点、x ${d.x}・y ${d.y}・幅 ${d.width}・高さ ${d.height}）。曲げる部品: ${list(d.parts)}。` + (d.description ? `説明: ${d.description}` : "");
  for (const a of o.animations) {
    const kb = Object.keys(a.keys.bones), kp = Object.keys(a.keys.params || {}), kd = Object.keys(a.keys.deforms || {}), ks = Object.entries(a.keys.parts || {}).filter(([, v]) => v.visible || v.drawOrder).map(([k]) => k), ko = Object.keys(a.baked.opacity || {});
    a.summary = `アニメ「${a.name}」。${a.length} 秒、${a.loop ? "ループする" : "1回だけ"}、補間 ${a.interpolation}。キーのある骨: ${list(kb)}。` +
      (kp.length ? `パラメータのキー: ${list(kp)}。` : "") + (kd.length ? `直接の変形のキー: ${list(kd)}。` : "") + (ks.length ? `表示・描く順を切り替える部品: ${list(ks)}。` : "") + (ko.length ? `不透明度が変わる部品: ${list(ko)}。` : "") + (a.description ? `説明: ${a.description}` : "");
  }
  const roots = o.bones.filter((b) => !b.parent).map((b) => b.name);
  o.overview = [
    `これは 2D のメッシュ変形キャラクター「${o.name}」のデータ（Web2D Rig で書き出した、形式 ${o.format} v${o.version}）。` + (o.description ? `説明: ${o.description}` : ""),
    `部品の画像（PNG）を三角形メッシュにし、骨（ボーン）のウェイトで変形させ（スキニング）、キーを補間してアニメにする。Spine や Live2D と同じ考え方。`,
    `骨 ${o.bones.length}・部品 ${o.parts.length}・アニメ ${o.animations.length}（${list(o.animations.map((a) => a.name))}）・パラメータ ${o.params.length}・格子 ${o.deformers.length}・グルー ${(o.glues || []).length}。座標は px で x 右・y 下、角度は rad で画面上の時計回りが正、値は scale ${o.scale} を掛けた後。`,
    `骨の親子:\n` + roots.map((r) => tree(r, 0)).join(""),
    `奥から描く順: ${o.parts.map((p) => p.name).join(" → ")}`,
    `各項目の意味・単位は fields、要素ごとの文章は summary、作った人の説明は description にある。補間を自前で持たない場合は animations[].baked（fps ごとに焼いた値）を使えばよい。`,
  ].join("\n");
  // 読む順で先頭に来るように並べ替え
  const first = ["format", "version", "name", "description", "overview", "generator", "exportedAt", "scale", "algorithm", "fields"];
  const sorted = {};
  for (const k of first) if (k in o) sorted[k] = o[k];
  for (const k of Object.keys(o)) if (!(k in sorted)) sorted[k] = o[k];
  for (const k of Object.keys(o)) delete o[k];
  Object.assign(o, sorted);
  return o;
}

// 再現のしかた（この JSON と parts/*.png だけで、ツールと同じ絵を描くための計算）。他の AI や人が一から実装できるように、式まで書く
export const ALGORITHM = {
  summary: "時刻 t の絵は 1) 骨の姿勢 2) 部品の頂点（格子 → 頂点の形 → スキニング → グルー）3) 表示・描く順・不透明度 を求めて、部品の三角形を奥から描く。値はすべて書き出しの倍率 scale を掛けた後の px。補間を実装したくなければ animations[].baked（fps ごとの骨の値と、形の変わる部品の頂点）を使ってもよい。",
  steps: [
    "1. 行列は 2x3 の [a, b, c, d, tx, ty]（x' = a x + c y + tx, y' = b x + d y + ty）。TRS(r, x, y, sx) = [cos r · sx, sin r · sx, −sin r, cos r, x, y]（骨の向きに sx 倍、横方向は 1 倍）。",
    "2. 休みの世界変換: R_bone = R_parent · TRS(bones[].rotation, bones[].x, bones[].y, 1)（根は親なし）。bones は親が先に並ぶ。",
    "3. 姿勢: 骨ごとに rot = rotation + key(rotation, 0)、x = x + key(x, 0)、y = y + key(y, 0)、sx = key(scaleX, 1)。W_bone = W_parent · TRS(rot, x, y, sx)。bones[].spring がある骨は keys に揺れが入っていないので、baked の x, y, rotation, scaleX（休みを足した値）を時刻で直線補間して使う。コマの位置は u = t / baked.dt（1/fps ではない。ループは t を length で割った余りで、最後のコマの次は 0 番）。rotation は差が ±π を超えないように直す。",
    "4. key(keys, 既定値): キーがなければ既定値。1つなら その値。t 以下で最も遅いキー k0 と次のキー k1 の間で u = (t − t0) / (t1 − t0)。ループで t が最後のキーより後（または最初のキーより前）なら k0 = 最後、k1 = 最初、t1 = 最初の time + length（前なら t += length）。ループでなければ端のキーの値のまま。",
    "5. 補間の種類: k0.curve が \"step\" なら k0 の値。\"linear\" なら p1 + (p2 − p1) u。[x1, y1, x2, y2] なら p1 + (p2 − p1) · B(u)、B は (0,0)-(x1,y1)-(x2,y2)-(1,1) の3次ベジェで x = u となる媒介変数 s を二分法（40 回）で求めた y(s)。curve がなく interpolation が linear なら直線。どれでもなければ不等間隔の Catmull-Rom。",
    "6. 不等間隔の Catmull-Rom: 区間の前のキー a と後のキー d をとる（ループなら回り込み、時刻は ±length。ループでなければ端で止め、a は先頭なら a.v = p1、d が末尾を越えるなら d.v = p2、時刻は (はみ出した数)×0.001 ずらす）。dt = t1 − t0、m1 = (p2 − a.v) / (t1 − a.t) · dt、m2 = (d.v − p1) / (d.t − t0) · dt（分母が 0 なら 0）。値 = (2u³ − 3u² + 1) p1 + (u³ − 2u² + u) m1 + (−2u³ + 3u²) p2 + (u³ − u²) m2。",
    "7. パラメータ: 値 = key(keys.params[名前], default) を min〜max に収める。",
    "8. 形のずれ（対象 = 格子の点 または 部品の頂点）: パラメータごとに、その対象の shapes を value の順に並べ（default に形がなければ ずれ 0 の点を足す）、パラメータの値を挟む2つを直線で混ぜる（範囲の外は端の形）。全パラメータの分を足し、さらに animations[].keys.deforms[\"deformer:格子\" | \"part:部品\"] を足す。変形キーは offsets の列なので、キーごとの重み w_j = key(そのキーだけ value 1・他は 0 の列, 0)（curve もそのまま）で Σ w_j · offsets_j。",
    "9. 格子デフォーマー: 点 (i, j) の休みの位置は (x + width · i / (cols − 1), y + height · j / (rows − 1))、番号は j · cols + i。頂点 v について gu = clamp((v.x − x) / width · (cols − 1), 0, cols − 1)、gv も同様。ci = min(cols − 2, floor(gu))、cj = min(rows − 2, floor(gv))。重み CR(t) = [(−t³ + 2t² − t)/2, (3t³ − 5t² + 2)/2, (−3t³ + 4t² + t)/2, (t³ − t²)/2] を wu = CR(gu − ci)、wv = CR(gv − cj)。ずれ = Σ_{a,b=0..3} wu[a] · wv[b] · offset[clamp(cj − 1 + b) · cols + clamp(ci − 1 + a)]（添字は 0〜cols−1 / rows−1 に収める）。",
    "10. 部品の頂点: V = vertices（休み）→ 格子があれば V += 格子のずれ → V += 部品の頂点の形のずれ → スキニング v' = Σ w · (W_bone · R_bone⁻¹) · v ÷ Σ w（weights が空の頂点は動かさない）。",
    "10b. グルー: 全部の部品のスキニングが済んでから、glues を並んだ順に当てる。組 [i, j] ごとに A = partA の頂点 i、B = partB の頂点 j（今の位置）、r = partB.vertices[j] − partA.vertices[i]（休みの位置の差）、w = weight。q = (1 − w) · A + w · B とし、A ← q − w · r、B ← q + (1 − w) · r。続いて spread > 0 なら、組の頂点の動き δ（A と B それぞれ、当てる前後の差）を同じ部品の組でない頂点 k へ配る: 組の頂点 i との休みの距離 d = |vertices[k] − vertices[i]| が spread 未満のものについて f_i = (1 + cos(π d / spread)) / 2、δ_k = max f · Σ f_i δ_i / Σ f_i を足す。休みの姿勢では位置は変わらない。baked.parts はスキニング前の値なので、baked を使うときもスキニングの後にこれを当てる。",
    "11. 表示: visible のキーは段階的（t 以下で最も遅いキーの値、最初のキーより前は最後のキーの値）。なければ parts[].visible。",
    "12. 描く順: drawOrder のキー（段階的、規則は表示と同じ）の値 n は「休みの drawOrder が n より小さい部品の数」なので位置 n − 0.5。キーがなければ休みの drawOrder。小さい順に奥から描き、同じなら休みの drawOrder の順。",
    "13. 不透明度: key(keys.parts[部品].opacity, parts[].opacity) を 0〜1 に収め、画素のアルファに掛ける。",
    "14. 描画: 各部品の PNG を uvs で三角形に貼る（線形補間、乗算済みアルファで合成: 色 = 部品 + (1 − 部品のα) · 下）。",
    "14b. クリッピングマスク: parts[].clip があれば、その部品を描く直前に、clip.masks の部品のうち今見えているものを、出力と同じ大きさの透明な面へ同じ合成で（不透明度を掛けて、描く順は問わない）描く。その面の画素のアルファ m（invert なら 1 − m）を、部品の画素の色とアルファに掛けて描く。マスクの部品が1つも見えていなければ m = 0。マスクの部品そのものは、ふだんどおり自分の順番で描かれる。",
    "15. 揺れ物（spring）の中身（自前で計算したい場合）: 0 秒から 1/120 秒刻み（ループは3周して最後の周）。骨の先を質点 p とし、ばねのない姿勢での先 tip へ ω = 2π·freq、加速度 = ω²(tip − p) − 2·damping·ω·v + (0, gravity) を半陰的オイラー（1 刻みを4分割）で進め、根元から骨の長さに戻す。足す角 = atan2(p − 根元) − atan2(tip − 根元) を ±1.6 rad に収め mix を掛ける。骨は親から順に計算する。",
  ],
  reference: "同じ計算を JavaScript で書いた見本: https://ta98cb250f.github.io/web2d-rig/player/web2d-rig-player.js（ツールのコードを使わずに書き出しだけで描く。ツールの描画と画素で一致することを確かめてある）",
};

// character.json の各項目の意味（他のツールがこれだけで読めるように JSON の中に入れる）。
// キーは項目の場所（[] は配列の各要素、{} は名前をキーにした表）。type は JSON の型、unit は単位
const F = (type, desc, unit) => (unit ? { type, unit, description: desc } : { type, description: desc });
export const FIELDS = {
  "": F("object", "キャラクター1体。骨（bones）・部品（parts）・アニメ（animations）・デフォーマー（params / deformers / shapes）からなる。座標は x 右・y 下、角度は画面上で時計回りが正"),
  "format": F("string", "形式の名前。常に web2d-rig-export（以前の書き出しは kiriko-export・muscle-chara-export で、中身は同じ）"),
  "version": F("number", "形式の版"),
  "name": F("string", "キャラクターの名前"),
  "description": F("string", "作った人が書いた説明（どの要素にも付きうる。書いていなければ項目ごとない）"),
  "generator": F("object", "書き出したツール（name: Web2D Rig、format: そのプロジェクトの形式名、url）"),
  "exportedAt": F("string", "書き出した日時（ISO 8601、UTC）"),
  "scale": F("number", "書き出しの倍率。座標・長さはすべてこれを掛けた後の値"),
  "files[]": F("object", "zip の中のファイル（path, kind, mime, bytes。kind が part-image なら width, height, part, sourceImage, sourceOrigin）"),
  "files[].kind": F("string", "part-image（部品の PNG）/ format-doc（FORMAT.md）/ tool-project（ツールで開き直すプロジェクト全体）/ spritesheet（アニメを描いたスプライトシート）/ spritesheet-data（その JSON: コマの位置・fps・原点）/ frame-image（連番 PNG の1コマ）"),
  "files[].sourceOrigin": F("[number, number]", "元の素材の画像の中で、部品の PNG の左上がある位置", "px（元の画像）"),
  "bones[]": F("object", "骨。親が子より先に並ぶ"),
  "bones[].parent": F("string|null", "親の骨の名前。根は null"),
  "bones[].x": F("number", "休みの姿勢の位置（親の座標系。根は世界座標）", "px"),
  "bones[].y": F("number", "休みの姿勢の位置（親の座標系。根は世界座標）", "px"),
  "bones[].rotation": F("number", "休みの姿勢の向き（親の座標系）", "rad"),
  "bones[].length": F("number", "骨の長さ（表示用、変形には使わない）", "px"),
  "bones[].world": F("object", "休みの姿勢の世界座標（x, y, rotation）。確認用"),
  "bones[].children": F("string[]", "子の骨の名前（確認用）"),
  "bones[].spring": F("object", "揺れ物（ばね）の設定。freq 揺れの速さ (Hz)、damping 減衰比 (0〜1)、gravity 下向きの重力 (px/s²)、mix 効き (0〜1)。骨の先を質点にしてキーの動きに遅れて付いていく角度を足す。その結果は animations[].baked に焼き込み済みで、keys には入っていない"),
  "bones[].parts": F("string[]", "この骨にウェイトを持つ部品の名前（この骨を動かすと形が変わる部品）"),
  "parts[]": F("object", "部品（メッシュ）。drawOrder の小さい順に奥から描く"),
  "parts[].image": F("string", "zip の中の PNG のパス"),
  "parts[].imageSize": F("[number, number]", "PNG の幅と高さ", "px"),
  "parts[].drawOrder": F("number", "描く順（0 がいちばん奥）"),
  "parts[].visible": F("boolean", "休みのときに見えるか"),
  "parts[].opacity": F("number", "休みのときの不透明度（0 透明〜1 不透明）。画像の画素のアルファに掛ける"),
  "parts[].vertices": F("[number, number][]", "休みの姿勢の頂点（世界座標）", "px"),
  "parts[].uvs": F("[number, number][]", "頂点ごとの画像の中の位置（0〜1、左上が原点）"),
  "parts[].triangles": F("[number, number, number][]", "三角形（頂点の番号）"),
  "parts[].outlineVertexCount": F("number", "先頭のこの数の頂点が輪郭（外周、順に結ぶと多角形）"),
  "parts[].clip": F("object|null", "クリッピングマスク。{ masks: 部品の名前の配列, invert }。この部品を masks の部品（見えているもの）を重ねた形の内側だけに描く（invert なら外側だけ）。algorithm の 14b"),
  "parts[].deformer": F("string|null", "この部品を曲げる格子デフォーマーの名前"),
  "parts[].weights": F("[string, number][][]", "頂点ごとの [骨の名前, 重み]（合計1）。頂点 v' = Σ w · (骨の今の世界変換 · 骨の休みの世界変換の逆) · v"),
  "animations[]": F("object", "アニメーション"),
  "animations[].length": F("number", "長さ", "s"),
  "animations[].loop": F("boolean", "くり返すか（くり返すなら終わりと始めをつないで補間）"),
  "animations[].interpolation": F("string", "キーの間の補間。catmull-rom（なめらか）か linear（直線）。visible と drawOrder は常に段階的"),
  "animations[].keys.*[].curve": F("\"linear\" | \"step\" | [x1, y1, x2, y2]", "そのキーから次のキーまでの緩急。なければ animations[].interpolation。step は次のキーまで止める。配列は CSS の cubic-bezier と同じ3次ベジェ（時間の割合 x → 値の割合 y）"),
  "animations[].keys.bones{}.rotation": F("{time, value}[]", "休みの向きからのずれ", "rad"),
  "animations[].keys.bones{}.x": F("{time, value}[]", "休みの位置からのずれ（親の座標系）", "px"),
  "animations[].keys.bones{}.y": F("{time, value}[]", "休みの位置からのずれ（親の座標系）", "px"),
  "animations[].keys.bones{}.scaleX": F("{time, value}[]", "骨の向きへの伸び（倍率、1 が元）"),
  "animations[].keys.parts{}.visible": F("{time, value}[]", "見える・隠れるの切り替え（段階的）"),
  "animations[].keys.parts{}.opacity": F("{time, value}[]", "不透明度（0〜1）。キーの間は骨と同じ補間（catmull-rom / linear）で、0〜1 に収める"),
  "animations[].keys.parts{}.drawOrder": F("{time, value}[]", "描く順の切り替え（段階的。value 個の部品より手前）"),
  "animations[].keys.params{}": F("{time, value}[]", "パラメータの値"),
  "animations[].keys.deforms{}": F("{time, offsets}[]", "アニメの中で直接付けた変形。キーは \"deformer:格子の名前\" か \"part:部品の名前\"、offsets は格子の点か頂点のずれ（px）。パラメータの形のずれに足す"),
  "animations[].baked": F("object", "等間隔のコマごとに焼いた値。コマの間隔は dt（s）= length / round(length × fps)。fps はおおよその目安で、長さが 1/fps の整数倍でないと 1/dt と少し違う。i 番目のコマの時刻は times[i] = i × dt（ループは length の手前まで、ループでなければ length まで）。times（s）、bones{}（x, y, rotation, scaleX＝休みを足した親の座標系での値）、parts{}（形の変わる部品のコマごとの頂点、スキニング前）、opacity{}（不透明度にキーのある部品のコマごとの値）。補間を持たないエンジンはこれを使う"),
  "params[]": F("object", "パラメータ（形を切り替えるつまみ。例: 胴のひねり）"),
  "params[].min": F("number", "最小値"),
  "params[].max": F("number", "最大値"),
  "params[].default": F("number", "既定値（このとき形のずれは 0）"),
  "params[].affects": F("object", "このパラメータで形が変わるもの: deformers（格子）, parts（頂点を直接動かす部品）, partsViaDeformers（格子を通して曲がる部品）"),
  "params[].shapeValues": F("number[]", "形を登録した値。値の間は隣の2つの形を直線で混ぜる"),
  "params[].animatedIn": F("string[]", "このパラメータにキーがあるアニメの名前"),
  "glues[]": F("object", "グルー。2つの部品（partA, partB）の継ぎ目の頂点を組（pairs）にしてつなぎ、別々に動いても継ぎ目が開かないようにする。スキニングの後に当てる（algorithm の 10b）"),
  "glues[].pairs": F("[number, number][]", "[partA の頂点の番号, partB の頂点の番号] の組"),
  "glues[].weight": F("number", "合わせる先（0〜1）。0 なら partB が partA に付いていき、1 なら partA が partB に付いていく、0.5 なら両方が半分ずつ寄る"),
  "glues[].spread": F("number", "組の頂点の動きを、同じ部品のまわりの頂点へ弱めて配る距離（0 なら組の頂点だけ動く）", "px"),
  "glues[].summary": F("string", "このグルーの要約（文章）"),
  "deformers[]": F("object", "格子デフォーマー。x, y, width, height の矩形に cols×rows の点（番号は 行×cols+列、左上から）。ずれは Catmull-Rom の双3次で頂点へ配る"),
  "deformers[].parts": F("string[]", "この格子で曲がる部品の名前"),
  "shapes[]": F("object", "パラメータ param が value のときの、格子の点（target deformer）か部品の頂点（target part）のずれ offsets（px）。計算の順は 格子 → 頂点の形 → スキニング"),
  "overview": F("string", "全体の概要（文章）。他の AI や人が最初に読むためのもの"),
  "bones[].summary": F("string", "この骨の要約（文章）"),
  "parts[].summary": F("string", "この部品の要約（文章）"),
  "params[].summary": F("string", "このパラメータが何をするかの要約（文章）"),
  "deformers[].summary": F("string", "この格子の要約（文章）"),
  "animations[].summary": F("string", "このアニメの要約（文章）"),
  "algorithm": F("object", "この JSON と parts/*.png だけでツールと同じ絵を描くための計算の手順と式（summary と steps）"),
  "fields": F("object", "この表（各項目の意味）"),
};

export const FORMAT_MD = `# character.json の形式（web2d-rig-export v1）

部品の画像（parts/*.png）、骨、メッシュ、ウェイト、アニメーションを書いた汎用の形式です。
座標は px、角度はラジアン、x は右、y は下が正（画面上で時計回りが正の回転）。値は書き出し時の倍率 scale を掛けた後のものです。

## 全体
- format "web2d-rig-export"（古い書き出しは "kiriko-export"・"muscle-chara-export"、中身は同じ）, version 1, name, generator（書き出したツール）, exportedAt（書き出した日時、ISO 8601 の UTC）
- overview: 全体の概要の文章、各要素の summary: その要素の要約の文章（他の AI や人がまず読むためのもの）
- algorithm: 再現のしかた（計算の順番・補間とカーブ・格子・スキニング・描く順・揺れ物の式）。JSON 単体で一から実装できるように書いてある
- fields: character.json の各項目の意味・型・単位の表（この文書と同じ内容を機械で読める形にしたもの）
- description: 作った人が書いた説明（全体・骨・部品・アニメ・パラメータ・格子。書いていなければない）
- files: zip の中のファイルの一覧（character.json 自身を除く）。各項目は
  path（zip の中のパス）, kind, mime, bytes（大きさ）。kind は
  "part-image"（部品の PNG。width, height＝画素数、part＝部品の名前、sourceImage＝元の素材の画像の名前、sourceOrigin＝その画像の中の切り出した左上）、
  "format-doc"（この説明）, "tool-project"（このツールで開き直すためのプロジェクト全体）

## bones（親が子より先）
- name, parent（親の名前、根は null）
- x, y, rotation: 親の座標系での休みの姿勢（根は世界座標）。length: 骨の長さ（表示用）
- world: 休みの姿勢の世界座標（確認用）
- 骨のローカル変換 = 平行移動(x, y) · 回転(rotation) · 拡大(scaleX, 1)。世界変換 = 親の世界変換 · ローカル変換

## parts（drawOrder の小さい順に奥から描く）
- image: zip の中の PNG、imageSize: その画素数
- vertices: 休みの姿勢の世界座標の頂点。uvs: 画像の中の位置（0〜1、左上が原点）
- triangles: 頂点番号の三つ組。outlineVertexCount: 先頭のこの数の頂点が輪郭（外周）
- weights: 頂点ごとの [骨の名前, 重み] の一覧（合計1）。空なら骨に付かず動かない
- スキニング: 頂点 v' = Σ w_i · (骨iの今の世界変換 · 骨iの休みの世界変換の逆) · v

- clip: クリッピングマスク { masks: [部品の名前], invert }（なければ null）。この部品を描く直前に、masks の部品のうち見えているものを
  出力と同じ大きさの透明な面に（不透明度を掛けて）描き、その面のアルファ m（invert なら 1 − m）を部品の画素に掛けて描く。白目の中の黒目、顔の中のほお紅など

## animations
- name, length（秒）, loop, interpolation（catmull-rom または linear）
- keys.bones[骨].rotation / x / y / scaleX: キー（time 秒, value）。rotation・x・y は休みの姿勢からのずれ（x, y は親の座標系）、scaleX は倍率
- どのキーにも curve（緩急）が付くことがある: そのキーから次のキーまでを "linear"（直線）/ "step"（止める）/ [x1, y1, x2, y2]（CSS の cubic-bezier と同じ3次ベジェ）で補間する。なければ interpolation
- keys.parts[部品].visible / drawOrder: 段階的に切り替わるキー
- keys.parts[部品].opacity: 不透明度（0〜1）のキー。キーの間は骨と同じ補間で、0〜1 に収める（parts[].opacity が休みの値）
- bones[].spring があれば揺れ物（ばね）: キーの動きに遅れて付いていく角度は baked にだけ入っている（keys には入っていない）
- baked: 等間隔 dt（= length / round(length × fps)、fps と少し違うことがある）ごとに焼いた値（times と同じ数、times[i] = i × dt）。時刻 t のコマの位置は t / dt（ループは t を length で割った余り、端のコマの次は 0 番に戻る）。骨ごとの x, y, rotation, scaleX は休みの姿勢を足した親の座標系での値そのもの。補間を自前で持たないエンジンはこれを使う

## デフォーマー（params / deformers / shapes）
- params: パラメータ（name, min, max, default）。アニメの keys.params[名前] がその値のキー
- deformers: 格子（x, y, width, height の矩形に cols×rows の点。点の番号は 行×cols+列、左上から）。parts[].deformer がその名前
- shapes: あるパラメータ（param）がある値（value）のときの、格子の点（target "deformer"）か部品の頂点（target "part"）のずれ offsets
- 計算: パラメータごとに、値を挟む2つの形を直線で混ぜる（default ではずれ 0、範囲の外は端の形）。全部のパラメータのずれを足す。
  格子のずれは Catmull-Rom の双3次で頂点へ配る（格子の外の頂点は端のずれ）。順番は 格子 → 部品の頂点の形 → 骨のスキニング
- animations[].keys.deforms["deformer:格子の名前" | "part:部品の名前"]: アニメの中で直接付けた変形のキー（time, offsets）。
  キーの間は骨と同じ補間（catmull-rom / linear）で offsets を混ぜ、パラメータの形のずれに足す
- baked.parts[部品]: 形の変わる部品の、コマごとの頂点（スキニング前の休みの座標）。これを vertices の代わりに使えば計算を持たなくてよい

## glues（グルー）
- name, partA, partB（部品の名前）, weight（0〜1）, spread（px）, pairs（[partA の頂点の番号, partB の頂点の番号] の組）
- 全部の部品のスキニングの後に、並んだ順に当てる。組ごとに A, B を今の位置、r = partB.vertices[j] − partA.vertices[i]（休みの差）として
  q = (1 − w)·A + w·B、A ← q − w·r、B ← q + (1 − w)·r。休みでは変わらず、動くと継ぎ目が休みの位置関係のまま一緒に動く
- spread > 0 なら、組の頂点の動き δ を同じ部品のまわりの頂点 k へ配る: 休みの距離 d < spread の組の頂点 i ごとに f = (1 + cos(π d / spread)) / 2、δ_k = max f · Σ f δ / Σ f
- baked.parts を使うときも、スキニングの後にこれを当てる

## project.chara.json
- このツールのプロジェクト全体（素材の画像は data URL）。ツールの「開く」でこの zip を選ぶと、これを読んで続きから編集できる。
  これがない zip（古い書き出し）は character.json と parts/*.png から組み立て直す（部品ごとに画像が1枚の素材になる）

## sprites/（書き出しで選んだとき）
- <アニメ>.png と <アニメ>.json: アニメを fps ごとに描いたスプライトシート（透過）。JSON に frames（各コマの x, y, w, h, time）、frameWidth/Height、columns、origin（コマの中のキャラの原点）
- <アニメ>/0000.png …: 同じコマの連番 PNG
- メッシュ変形を持たないエンジンや、動画・ゲームの確認用

`;
