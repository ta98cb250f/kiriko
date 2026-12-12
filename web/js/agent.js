// AI の道具（WebMCP）。ツールの操作を一通り、名前・説明・JSON Schema・実行関数の組で登録する。
// - WebMCP のあるブラウザ（document.modelContext。古い版の navigator.modelContext も見る）では registerTool で登録する。
//   仕様: https://webmachinelearning.github.io/webmcp/ （W3C Web Machine Learning CG の草案。API は変わることがある）
// - ないブラウザ（スマートフォンを含む）では登録しない。画面の操作には何も足さない。
// - どのブラウザでも window.web2dRig.tools と window.web2dRig.call(name, input) から同じ道具を呼べる
//   （Playwright やブラウザ操作の AI から使うため。WebMCP が無い環境でも AI に任せられるようにする）。
// 座標: 素材の画像の画素と同じ（x 右、y 下）。角度はラジアンで、正は画面で時計回り。時刻は秒。

import { HELP_TOPICS } from "./help.js";

const EASES = ["linear", "step", "in", "out", "inout"];
const easeSchema = {
  description: "このキーから次のキーまでの緩急。linear 直線、step 次のキーまで止める、in ゆっくり出る、out ゆっくり止まる、inout 両方、[x1,y1,x2,y2] 3次ベジェ（CSS の cubic-bezier と同じ）。省くとアニメの補間（なめらか/直線）",
  anyOf: [{ type: "string", enum: EASES }, { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }, { type: "null" }],
};
const point = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 };
const r2 = (v) => Math.round(v * 100) / 100, r4 = (v) => Math.round(v * 1e4) / 1e4;

export function installAgentTools(ctx) {
  const { app, M, P, commit } = ctx;

  // ---- 参照（id か名前）----
  const find = (list, ref, what) => {
    if (ref == null) throw new Error(`${what} を指定してください（id か名前）`);
    const hit = list.find((x) => x.id === ref) || list.find((x) => x.name === ref);
    if (!hit) throw new Error(`${what}「${ref}」が見つかりません。get_project_summary で一覧を見てください`);
    return hit;
  };
  const part = (ref) => find(P().parts, ref, "部品");
  const bone = (ref) => find(P().bones, ref, "骨");
  const image = (ref) => find(P().images, ref, "画像");
  const param = (ref) => find(P().params, ref, "パラメータ");
  const deformer = (ref) => find(P().deformers, ref, "格子");
  const clip = (ref) => (ref == null ? P().clips.find((c) => c.id === app.sel.clipId) || P().clips[0] : find(P().clips, ref, "アニメ")) || (() => { throw new Error("アニメがありません。add_clip で作ってください"); })();
  const nameOf = (list, id) => list.find((x) => x.id === id)?.name ?? null;

  // ---- 読むための形 ----
  const partInfo = (q) => {
    const bb = M.bboxOf(M.restVerts(q));
    return { id: q.id, name: q.name, image: q.imageId, x: r2(q.x), y: r2(q.y), rot: r4(q.rot || 0), scale: q.scale ?? 1, pivot: q.pivot, z: q.z, visible: q.visible, opacity: q.opacity ?? 1,
      vertices: q.mesh.verts.length, triangles: q.mesh.tris.length, bounds: [r2(bb.minX), r2(bb.minY), r2(bb.w), r2(bb.h)], deformer: q.deformer || null,
      clip: q.clip ? { masks: q.clip.masks.map((id) => nameOf(P().parts, id) ?? id), invert: !!q.clip.invert } : null,
      weightMode: q.weightMode, weightBones: Object.keys(q.weights || {}).map((id) => nameOf(P().bones, id) ?? id), description: q.description || "" };
  };
  const boneInfo = (b) => ({ id: b.id, name: b.name, parent: b.parent, x: r2(b.x), y: r2(b.y), rot: r4(b.rot), length: r2(b.length),
    tip: [r2(b.x + Math.cos(b.rot) * b.length), r2(b.y + Math.sin(b.rot) * b.length)], spring: b.spring || null, description: b.description || "" });
  const keyCount = (c) => {
    let n = 0;
    for (const tr of Object.values(c.tracks || {})) for (const a of Object.values(tr)) n += a.length;
    for (const tr of Object.values(c.parts || {})) for (const a of Object.values(tr)) n += a.length;
    for (const a of Object.values(c.params || {})) n += a.length;
    for (const a of Object.values(c.deforms || {})) n += a.length;
    return n;
  };
  const summary = () => {
    const p = P();
    return {
      name: p.name, description: p.description || "",
      coordinates: "素材の画像の画素（x 右・y 下）。角度はラジアン（正は時計回り）。時刻は秒",
      mode: app.mode, time: r4(app.time), selected: { image: app.sel.imageId, part: app.sel.partId, bone: app.sel.boneId, clip: app.sel.clipId },
      images: p.images.map((i) => ({ id: i.id, name: i.name, width: i.w, height: i.h })),
      parts: p.parts.map(partInfo),
      bones: M.bonesSorted(p).map(boneInfo),
      params: p.params.map((q) => ({ id: q.id, name: q.name, min: q.min, max: q.max, default: q.def, shapes: p.shapes.filter((s) => s.param === q.id).map((s) => ({ value: s.value, target: s.target })) })),
      glues: (p.glues || []).map(glueInfo),
      deformers: p.deformers.map((d) => ({ id: d.id, name: d.name, x: r2(d.x), y: r2(d.y), width: r2(d.w), height: r2(d.h), cols: d.cols, rows: d.rows, parts: p.parts.filter((q) => q.deformer === d.id).map((q) => q.id) })),
      clips: p.clips.map((c) => ({ id: c.id, name: c.name, length: c.length, loop: !!c.loop, interp: c.interp, keys: keyCount(c) })),
      undo: app.undo.length, redo: app.redo.length,
    };
  };
  const glueInfo = (g) => ({ id: g.id, name: g.name, a: g.a, b: g.b, a_name: nameOf(P().parts, g.a), b_name: nameOf(P().parts, g.b), weight: g.weight, radius: g.radius, spread: g.spread || 0, pairs: g.pairs.length, description: g.description || "" });
  const glue = (ref) => find(P().glues || [], ref, "グルー");
  const withoutImages = (p) => ({ ...p, images: p.images.map((i) => ({ ...i, src: `（${i.src.length} 文字の data URL。include_images で含める）` })) });

  // ---- 画像の取り込み ----
  async function fetchBytes(input) {
    const src = input.data_url || input.url;
    if (!src) throw new Error("url か data_url を指定してください");
    const res = await fetch(src);
    if (!res.ok) throw new Error(`読めませんでした（HTTP ${res.status}）`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get("content-type") || "" };
  }
  const toDataUrl = (bytes, type) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(new Blob([bytes], { type })); });

  const after = (out) => { commit(); return out; };
  const tools = [];
  const tool = (name, description, properties, execute, opts = {}) =>
    tools.push({ name, title: opts.title, description, inputSchema: { type: "object", properties, ...(opts.required ? { required: opts.required } : {}), additionalProperties: false }, annotations: opts.annotations || {}, execute });
  const RO = { readOnlyHint: true };

  // ================= 読む =================
  tool("get_project_summary", "今のプロジェクトの一覧（画像・部品・骨・パラメータ・格子・アニメの id と名前・位置）と、今のモード・時刻・選択。最初にこれを呼び、以後の道具では id か名前で指す。",
    {}, async () => summary(), { title: "プロジェクトの一覧", annotations: RO });
  tool("get_project_json", "プロジェクト全体の JSON（ツールの保存形式 web2d-rig-project）。メッシュの頂点・ウェイト・キーまで全部。画像の中身は既定で省く。",
    { include_images: { type: "boolean", description: "画像の data URL も含める（大きい）" } },
    async ({ include_images } = {}) => (include_images ? P() : withoutImages(P())), { title: "プロジェクトの JSON", annotations: RO });
  tool("get_export_json", "書き出しの character.json（web2d-rig-export）の中身。概要・項目の説明・計算の手順（algorithm）・焼いた値を含み、他のエンジンで再現するときの元になる。",
    { scale: { type: "number", description: "書き出しの倍率（既定 1）" }, fps: { type: "number", description: "焼く fps（既定 30）" } },
    async ({ scale = 1, fps = 30 } = {}) => (await ctx.buildExport({ scale, fps })).json, { title: "書き出しの JSON", annotations: RO });
  tool("render_frame", "キャラクターを1コマ描いた PNG（白い背景）を data URL で返す。見た目を確かめるため。clip を省くと今のアニメ、アニメがなければ休みの姿勢。",
    { clip: { type: "string", description: "アニメの id か名前" }, time: { type: "number", description: "秒（既定 今の時刻）" }, rest: { type: "boolean", description: "アニメを使わず休みの姿勢で描く" }, max_size: { type: "number", description: "長い辺の最大 px（既定 512）" } },
    async ({ clip: c, time, rest, max_size = 512 } = {}) => {
      const cl = rest || !P().clips.length ? null : clip(c);
      const r = await ctx.renderStill(cl, time ?? app.time, Math.max(16, Math.min(2048, max_size)));
      return { mimeType: "image/png", ...r, note: "origin は画像の中で世界の (0,0) が来る位置、scale は世界 1px あたりの画像の px" };
    }, { title: "1コマを描く", annotations: RO });

  // ================= プロジェクト =================
  tool("new_project", "新しい空のプロジェクトにする（今のプロジェクトは消える。必要なら先に get_project_json で保存）。",
    { name: { type: "string" } }, async ({ name } = {}) => { const p = M.newProject(); if (name) p.name = name; await ctx.openProject(p); return summary(); },
    { title: "新しいプロジェクト", annotations: { consequentialHint: true } });
  tool("open_project", `プロジェクトを開く。project（web2d-rig-project の JSON）か url（.chara.json か書き出した zip）か sample（見本の名前。${Object.entries(ctx.SAMPLES || {}).map(([id, s]) => id + "＝" + s.name).join("、")}）。今のプロジェクトは置き換わる。`,
    { project: { type: "object", description: "get_project_json（include_images）で得た形" }, url: { type: "string" }, sample: { type: "string", enum: Object.keys(ctx.SAMPLES || {}), description: "見本を開く（画面の「新規」→「見本を開く」と同じ）" } },
    async ({ project, url, sample } = {}) => {
      if (sample) { await ctx.openSample(sample); return summary(); }
      let obj = project;
      if (!obj) {
        const { bytes } = await fetchBytes({ url });
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) { const { readZip, projectFromZip } = await import("./unzip.js"); obj = projectFromZip(await readZip(bytes)); }
        else obj = JSON.parse(new TextDecoder().decode(bytes));
      }
      await ctx.openProject(JSON.parse(JSON.stringify(obj)));
      return summary();
    }, { title: "プロジェクトを開く", annotations: { consequentialHint: true } });
  tool("set_project_info", "プロジェクトの名前・説明（書き出しの JSON に入る）、メッシュの細かさ（新しく作る部品の頂点の間隔 px）を変える。",
    { name: { type: "string" }, description: { type: "string" }, mesh_step: { type: "number" } },
    async ({ name, description, mesh_step } = {}) => {
      const p = P();
      if (name != null) p.name = name;
      if (description != null) p.description = description;
      if (mesh_step != null) p.settings.meshStep = Math.max(6, mesh_step);
      return after({ name: p.name, description: p.description || "", mesh_step: p.settings.meshStep });
    }, { title: "名前と説明" });
  tool("undo", "直前の変更を取り消して、1つ前の状態に戻す（道具で行った変更も画面での変更も同じ履歴）。", {}, async () => { ctx.undo(); return summary(); }, { title: "元に戻す" });
  tool("redo", "undo で取り消した変更をやり直す。", {}, async () => { ctx.redo(); return summary(); }, { title: "やり直す" });

  // ================= 素材と部品 =================
  tool("add_image", "画像を素材に足す。url か data_url（PNG・WebP・JPEG・PSD）。PSD はレイヤーごとに部品まで作る。緑 (#00FF00) の背景の画像は chroma_key で抜く（透過している画像は抜かない）。",
    { url: { type: "string" }, data_url: { type: "string" }, name: { type: "string", description: "素材の名前（既定 URL のファイル名）" }, chroma_key: { type: "boolean", description: "緑の背景を抜く（既定 true）" } },
    async (input = {}) => {
      const { bytes, type } = await fetchBytes(input);
      const name = input.name || (input.url ? decodeURIComponent(input.url.split(/[?#]/)[0].split("/").pop()) : "") || "image";
      if (bytes[0] === 0x38 && bytes[1] === 0x42 && bytes[2] === 0x50 && bytes[3] === 0x53) { // "8BPS"
        const made = await ctx.importPsdBytes(bytes, /\.ps[db]$/i.test(name) ? name : name + ".psd");
        return after({ psd: true, parts: made.map(partInfo), images: made.map((q) => q.imageId) });
      }
      const { image: im, keyed } = await ctx.addImageSrc(input.data_url || (await toDataUrl(bytes, type || "image/png")), name, input.chroma_key !== false);
      ctx.setMode("source"); ctx.fitView();
      return after({ id: im.id, name: im.name, width: im.w, height: im.h, chroma_keyed: keyed });
    }, { title: "画像を足す", required: [] });
  tool("add_part", "素材の画像の範囲を切り出して部品にする。範囲は outline（多角形の点、画像の画素）、rect [x,y,幅,高さ]、auto_at [x,y]（透明な背景の画像で、その点を含む不透明な塊の輪郭を自動でとる）のどれか1つ。部品は画像と同じ位置に置かれる。",
    { image: { type: "string", description: "画像の id か名前（既定 選んでいる画像）" }, outline: { type: "array", items: point, minItems: 3 }, rect: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }, auto_at: point, name: { type: "string" } },
    async ({ image: ref, outline, rect, auto_at, name } = {}) => {
      const im = ref ? image(ref) : P().images.find((i) => i.id === app.sel.imageId);
      if (!im) throw new Error("画像がありません。add_image で足してください");
      let out = outline;
      if (rect) { const [x, y, w, h] = rect; out = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
      if (auto_at) {
        await ctx.images.ensure(im);
        out = ctx.outlineAt(ctx.images.get(im.id), auto_at[0], auto_at[1], 1.2);
        if (!out || out.length < 3) throw new Error("その点は透明です（auto_at は透明な背景の画像の、不透明な画素の上を指す）");
      }
      if (!out || out.length < 3) throw new Error("outline・rect・auto_at のどれかを指定してください");
      const q = M.makePart(P(), im, out, name);
      P().parts.push(q); M.autoWeights(P(), q); app.sel.partId = q.id;
      return after(partInfo(q));
    }, { title: "部品を切り出す" });
  tool("update_part", "部品の配置・描く順・表示・不透明度・説明・輪郭・クリッピングマスクを変える。位置 x,y は回転の中心 pivot（画像の画素）が来る世界の位置。outline を変えるとメッシュを作り直す。clip_masks に部品を並べると、この部品をその部品（見えているもの）を重ねた形の内側だけに描く（clip_invert なら外側だけ、[] で外す）。",
    { part: { type: "string" }, name: { type: "string" }, x: { type: "number" }, y: { type: "number" }, rot: { type: "number" }, scale: { type: "number" }, pivot: point, z: { type: "number", description: "描く順（大きいほど手前）" },
      visible: { type: "boolean" }, opacity: { type: "number", minimum: 0, maximum: 1 }, description: { type: "string" }, outline: { type: "array", items: point, minItems: 3 }, mesh_step: { type: "number", description: "メッシュを作り直す（頂点の間隔 px）" },
      clip_masks: { type: "array", items: { type: "string" }, description: "クリッピングマスクにする部品（id か名前）。[] で外す" }, clip_invert: { type: "boolean", description: "マスクの外側だけに描く" } },
    async ({ part: ref, ...o } = {}) => {
      const q = part(ref);
      for (const k of ["name", "x", "y", "rot", "scale", "z", "visible", "description"]) if (o[k] != null) q[k] = o[k];
      if (o.pivot) q.pivot = o.pivot;
      if (o.clip_masks) {
        const ids = [...new Set(o.clip_masks.map((r) => part(r).id))];
        if (ids.includes(q.id)) throw new Error("自分自身はマスクにできません");
        if (ids.length) q.clip = { masks: ids, invert: !!(o.clip_invert ?? q.clip?.invert) }; else delete q.clip;
      } else if (o.clip_invert != null) { if (!q.clip) throw new Error("先に clip_masks でマスクを決めてください"); q.clip.invert = !!o.clip_invert; }
      if (o.opacity != null) { if (o.opacity >= 0.999) delete q.opacity; else q.opacity = Math.max(0, o.opacity); }
      if (o.outline || o.mesh_step != null || o.x != null || o.y != null || o.rot != null || o.scale != null || o.pivot) {
        const old = q.mesh.verts.map((v) => v.slice());
        if (o.outline) q.outline = o.outline.map((p) => [r2(p[0]), r2(p[1])]);
        if (o.outline || o.mesh_step != null) { M.remesh(q, o.mesh_step ?? P().settings.meshStep); M.syncWeights(P(), q, old); M.syncPartShapes(P(), q, old); M.syncGlues(P(), q); }
        else if (q.weightMode === "auto") M.autoWeights(P(), q);
      }
      return after(partInfo(q));
    }, { title: "部品を変える", required: ["part"] });

  // ================= 骨とウェイト =================
  tool("add_bone", "骨を足す。根元 x,y と、先 tip_x,tip_y（または rot と length）を世界の座標で指定。parent を付けると親子になる。自動ウェイトの部品は付け直す。",
    { name: { type: "string" }, parent: { type: "string", description: "親の骨（id か名前）" }, x: { type: "number" }, y: { type: "number" }, tip_x: { type: "number" }, tip_y: { type: "number" }, rot: { type: "number" }, length: { type: "number" }, description: { type: "string" } },
    async (o = {}) => {
      const par = o.parent ? bone(o.parent) : null;
      if (o.x == null || o.y == null) throw new Error("根元の x, y を指定してください");
      let rot = o.rot ?? 0, len = o.length ?? 50;
      if (o.tip_x != null && o.tip_y != null) { rot = Math.atan2(o.tip_y - o.y, o.tip_x - o.x); len = Math.hypot(o.tip_x - o.x, o.tip_y - o.y); }
      if (len < 1) throw new Error("骨が短すぎます");
      const b = { id: M.uid("b"), name: o.name || "骨" + (P().bones.length + 1), parent: par ? par.id : null, x: o.x, y: o.y, rot, length: len, ...(o.description ? { description: o.description } : {}) };
      P().bones.push(b); app.sel.boneId = b.id; M.cleanWeights(P());
      return after(boneInfo(b));
    }, { title: "骨を足す" });
  tool("update_bone", "骨を変える（休みの姿勢の根元・先・親・名前・揺れ物）。spring を付けるとキーの動きに遅れて揺れる（freq Hz、damping 0〜1、gravity px/s²、mix 0〜1）。spring: null で外す。",
    { bone: { type: "string" }, name: { type: "string" }, parent: { type: ["string", "null"] }, x: { type: "number" }, y: { type: "number" }, tip_x: { type: "number" }, tip_y: { type: "number" }, rot: { type: "number" }, length: { type: "number" }, description: { type: "string" },
      spring: { anyOf: [{ type: "null" }, { type: "object", properties: { freq: { type: "number" }, damping: { type: "number" }, gravity: { type: "number" }, mix: { type: "number" } }, additionalProperties: false }] } },
    async ({ bone: ref, ...o } = {}) => {
      const b = bone(ref);
      if (o.name != null) b.name = o.name;
      if (o.description != null) b.description = o.description;
      if (o.parent !== undefined) {
        const par = o.parent ? bone(o.parent) : null;
        if (par && (par.id === b.id || M.descendants(P(), b.id).some((d) => d.id === par.id))) throw new Error("自分の子孫を親にはできません");
        b.parent = par ? par.id : null;
      }
      if (o.x != null) b.x = o.x; if (o.y != null) b.y = o.y;
      if (o.rot != null) b.rot = o.rot; if (o.length != null) b.length = o.length;
      if (o.tip_x != null && o.tip_y != null) { b.rot = Math.atan2(o.tip_y - b.y, o.tip_x - b.x); b.length = Math.hypot(o.tip_x - b.x, o.tip_y - b.y); }
      if (o.spring === null) delete b.spring; else if (o.spring) b.spring = { ...M.SPRING_DEFAULTS, ...(b.spring || {}), ...o.spring };
      M.cleanWeights(P());
      return after(boneInfo(b));
    }, { title: "骨を変える", required: ["bone"] });
  tool("set_weights", "部品のウェイト（どの骨にどれだけ付いて動くか）を決める。mode auto: 骨との距離から自動（骨や配置を変えると付け直す。bones で使う骨を絞れる）。mode rigid: bones の1本に固く付ける。mode manual: weights に骨ごとの頂点の値の配列（頂点の数と同じ長さ、合計は自動で1にそろえる）。",
    { part: { type: "string" }, mode: { type: "string", enum: ["auto", "rigid", "manual"] }, bones: { type: "array", items: { type: "string" } }, weights: { type: "object", additionalProperties: { type: "array", items: { type: "number" } } } },
    async ({ part: ref, mode, bones = [], weights } = {}) => {
      const q = part(ref), n = q.mesh.verts.length;
      if (mode === "auto") { q.weightMode = "auto"; q.bones = bones.map((r) => bone(r).id); M.autoWeights(P(), q); }
      else if (mode === "rigid") { if (bones.length !== 1) throw new Error("rigid は bones に骨を1本"); q.weightMode = "manual"; q.weights = { [bone(bones[0]).id]: new Array(n).fill(1) }; }
      else if (mode === "manual") {
        if (!weights) throw new Error("manual は weights が要る");
        q.weightMode = "manual"; q.weights = {};
        for (const [r, a] of Object.entries(weights)) { if (a.length !== n) throw new Error(`骨「${r}」の値の数 ${a.length} が頂点の数 ${n} と違います`); q.weights[bone(r).id] = a.map((v) => Math.max(0, v)); }
        M.normalizeWeights(q, n);
      } else throw new Error("mode は auto / rigid / manual");
      return after({ part: q.id, weightMode: q.weightMode, weights: Object.fromEntries(Object.entries(q.weights).map(([id, a]) => [nameOf(P().bones, id) ?? id, a.map((v) => r4(v))])) });
    }, { title: "ウェイト", required: ["part", "mode"] });
  tool("get_mesh", "部品のメッシュ（休みの頂点の世界座標・三角形・輪郭の頂点の数）とウェイトを返す。頂点の番号は set_weights・set_shape・set_keys の deform で使う。",
    { part: { type: "string" } }, async ({ part: ref } = {}) => {
      const q = part(ref);
      return { part: q.id, rest_vertices: M.restVerts(q).map((p) => [r2(p[0]), r2(p[1])]), triangles: q.mesh.tris, outline_vertices: q.mesh.nOutline,
        weights: Object.fromEntries(Object.entries(q.weights).map(([id, a]) => [nameOf(P().bones, id) ?? id, a.map((v) => r4(v))])) };
    }, { title: "メッシュを読む", annotations: RO, required: ["part"] });

  // ================= 変形（パラメータ・格子・形）=================
  tool("add_param", "パラメータ（例: 胴のひねり）を足す。値ごとに格子や部品の頂点のずれ（形）を set_shape で作り、アニメで値をキーにする。",
    { name: { type: "string" }, min: { type: "number" }, max: { type: "number" }, default: { type: "number" }, description: { type: "string" } },
    async (o = {}) => {
      const q = M.newParam(P(), o.name);
      if (o.min != null) q.min = o.min; if (o.max != null) q.max = o.max; if (o.default != null) q.def = o.default; if (o.description) q.description = o.description;
      if (!(q.min < q.max) || q.def < q.min || q.def > q.max) throw new Error("min < max、min ≤ default ≤ max にしてください");
      return after(q);
    }, { title: "パラメータを足す" });
  tool("add_deformer", "部品を覆う格子デフォーマー（cols×rows の点、Catmull-Rom 双3次で頂点を曲げる）を作り、部品を付ける。",
    { parts: { type: "array", items: { type: "string" }, minItems: 1 }, cols: { type: "integer", minimum: 2, maximum: 12 }, rows: { type: "integer", minimum: 2, maximum: 12 }, name: { type: "string" } },
    async ({ parts, cols = 4, rows = 4, name } = {}) => {
      const d = M.newDeformer(P(), parts.map(part), cols, rows);
      if (name) d.name = name;
      return after({ ...d, points: M.gridRest(d).map((p) => [r2(p[0]), r2(p[1])]), note: "points の番号は左上から行ごと（i + j·cols）" });
    }, { title: "格子を作る", required: ["parts"] });
  tool("set_shape", "パラメータがある値のときの形（ずれ）を作る。target は deformer（格子の点）か part（部品の頂点）。offsets はずれ [dx,dy] の配列（点の数と同じ長さ）か、{番号: [dx,dy]} の一部だけの指定（他は今の値のまま）。既定値ではずれ 0。",
    { param: { type: "string" }, value: { type: "number" }, target_kind: { type: "string", enum: ["deformer", "part"] }, target: { type: "string" },
      offsets: { anyOf: [{ type: "array", items: point }, { type: "object", additionalProperties: point }] } },
    async ({ param: pr, value, target_kind, target, offsets } = {}) => {
      const q = param(pr), id = target_kind === "deformer" ? deformer(target).id : part(target).id;
      if (value == null || value < q.min || value > q.max) throw new Error(`value は ${q.min}〜${q.max}`);
      const s = M.editableShape(P(), q, target_kind, id, value), n = s.offsets.length;
      if (Array.isArray(offsets)) { if (offsets.length !== n) throw new Error(`offsets の数 ${offsets.length} が点の数 ${n} と違います`); s.offsets = offsets.map((o) => [o[0], o[1]]); }
      else for (const [k, o] of Object.entries(offsets || {})) { const i = +k; if (!(i >= 0 && i < n)) throw new Error(`番号 ${k} は 0〜${n - 1}`); s.offsets[i] = [o[0], o[1]]; }
      return after({ id: s.id, param: q.id, value: s.value, target: s.target, points: n });
    }, { title: "形を作る", required: ["param", "value", "target_kind", "target"] });

  tool("add_glue", "グルー: 2つの部品の継ぎ目の頂点を組にしてつなぎ、別々に動いても（骨・格子・形）継ぎ目が開かないようにする。スキニングの後に、組ごとに休みの位置関係を保ったまま weight の割合で寄せる。pairs を省くと、休みの姿勢で radius px 以内の近い頂点どうしを1対1で組にする。",
    { a: { type: "string", description: "部品 A（id か名前）" }, b: { type: "string", description: "部品 B" }, radius: { type: "number", description: "組にする距離 px（既定 メッシュの間隔の半分）" },
      weight: { type: "number", minimum: 0, maximum: 1, description: "合わせる先。0 なら B が A に付いていき、1 なら A が B に、0.5（既定）なら半分ずつ" },
      spread: { type: "number", minimum: 0, description: "組の頂点の動きを、同じ部品のまわりの頂点へ弱めて配る距離 px（既定 radius の2倍。0 なら組の頂点だけ動く）" },
      pairs: { type: "array", items: { type: "array", items: { type: "integer" }, minItems: 2, maxItems: 2 }, description: "[A の頂点の番号, B の頂点の番号] を直接指定（get_mesh で番号を見る）" }, name: { type: "string" }, description: { type: "string" } },
    async ({ a, b, radius, weight, spread, pairs, name, description } = {}) => {
      const A = part(a), B = part(b);
      if (pairs) for (const [i, j] of pairs) if (!(i >= 0 && i < A.mesh.verts.length && j >= 0 && j < B.mesh.verts.length)) throw new Error(`組 [${i}, ${j}] の番号が頂点の数を超えています`);
      const g = M.newGlue(P(), A, B, { radius, weight, spread, pairs: pairs && pairs.map((x) => [x[0], x[1]]), name });
      if (description) g.description = description;
      if (!g.pairs.length) { P().glues = P().glues.filter((x) => x !== g); throw new Error(`半径 ${g.radius}px の中に組になる頂点がありません。radius を大きくしてください`); }
      return after(glueInfo(g));
    }, { title: "グルーでつなぐ", required: ["a", "b"] });
  tool("update_glue", "グルーの合わせる先（weight）・半径・まわりへ広げる距離（spread）・名前・説明を変える。radius を変えると組を作り直す。",
    { glue: { type: "string", description: "グルーの id か名前" }, weight: { type: "number", minimum: 0, maximum: 1 }, radius: { type: "number" }, spread: { type: "number", minimum: 0 }, name: { type: "string" }, description: { type: "string" } },
    async ({ glue: ref, weight, radius, spread, name, description } = {}) => {
      const g = glue(ref);
      if (spread != null) g.spread = Math.max(0, spread);
      if (weight != null) g.weight = Math.max(0, Math.min(1, weight));
      if (name != null) g.name = name;
      if (description != null) { if (description.trim()) g.description = description.trim(); else delete g.description; }
      if (radius != null) { g.radius = Math.max(1, radius); g.pairs = M.gluePairs(P(), part(g.a), part(g.b), g.radius); }
      return after(glueInfo(g));
    }, { title: "グルーを変える", required: ["glue"] });

  tool("pull_points", "部品の格子の点（格子が無ければ頂点）を、まとめて・やわらかく引っ張る（画面の変形の点のドラッグと同じ）。points（番号）か rect（休みの姿勢の世界座標の四角 [x0,y0,x1,y1]）で選び、選んだ点は [dx,dy] だけ、まわりの点は選んだ点までの距離が radius px より近いほど強く（cos で弱まる）動く。radius 0 なら選んだ点だけ。param と value を渡すとパラメータの形に、clip と time を渡すとアニメのその時刻の変形のキーに足す。",
    { part: { type: "string" }, points: { type: "array", items: { type: "integer" } }, rect: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 },
      dx: { type: "number" }, dy: { type: "number" }, radius: { type: "number", description: "やわらかく一緒に動く範囲（px）。省くと点の広がりの 20%" },
      param: { type: "string" }, value: { type: "number" }, clip: { type: "string" }, time: { type: "number" } },
    async ({ part: pref, points, rect, dx = 0, dy = 0, radius, param: pr, value, clip: cref, time } = {}) => {
      const q = part(pref), d = q.deformer ? P().deformers.find((x) => x.id === q.deformer) : null;
      const kind = d ? "deformer" : "part", id = d ? d.id : q.id, pts = d ? M.gridRest(d) : M.restVerts(q);
      const sel = [...(points || []), ...(rect ? M.pointsInRect(pts, [rect[0], rect[1]], [rect[2], rect[3]]) : [])];
      if (!sel.length) throw new Error("points か rect で点を選んでください（rect に入る点がありません）");
      for (const i of sel) if (!(i >= 0 && i < pts.length)) throw new Error(`番号 ${i} は 0〜${pts.length - 1}`);
      const bb = M.bboxOf(pts), rad = radius ?? Math.round(0.2 * Math.hypot(bb.w, bb.h)), f = M.softFactors(pts, sel, rad);
      const moved = f.filter((w) => w > 0).length;
      if (pr != null) {
        const qq = param(pr); if (value == null || value < qq.min || value > qq.max) throw new Error(`value は ${qq.min}〜${qq.max}`);
        if (Math.abs(value - qq.def) < 1e-9) throw new Error("既定値では形を作れません（既定値のずれは 0）");
        const sh = M.editableShape(P(), qq, kind, id, value);
        sh.offsets = sh.offsets.map((o, k) => [o[0] + dx * f[k], o[1] + dy * f[k]]);
        return after({ shape: sh.id, target: sh.target, selected: [...new Set(sel)].length, moved, radius: rad });
      }
      if (time == null) throw new Error("param と value（パラメータの形）か、time（アニメの変形のキー）を渡してください");
      const c = clip(cref), key = `${kind}:${id}`, base = M.animDeformOffsets(c, key, time, pts.length) || pts.map(() => [0, 0]);
      M.setDeformKey(c, key, time, base.map((o, k) => [o[0] + dx * f[k], o[1] + dy * f[k]]));
      return after({ clip: c.id, key, time, selected: [...new Set(sel)].length, moved, radius: rad });
    }, { title: "点をまとめて引っ張る", required: ["part"] });

  // ================= アニメ =================
  tool("add_clip", "アニメを足す（既定 1 秒・ループ・なめらか補間）。", { name: { type: "string" }, length: { type: "number" }, loop: { type: "boolean" }, interp: { type: "string", enum: ["smooth", "linear"] } },
    async (o = {}) => {
      const c = M.newClip(o.name || "anim" + (P().clips.length + 1));
      if (o.length) c.length = o.length; if (o.loop != null) c.loop = o.loop; if (o.interp) c.interp = o.interp;
      P().clips.push(c); app.sel.clipId = c.id;
      return after({ id: c.id, name: c.name, length: c.length, loop: c.loop, interp: c.interp });
    }, { title: "アニメを足す" });
  tool("update_clip", "アニメの名前・長さ・ループ・補間（smooth なめらか / linear 直線）を変える。", { clip: { type: "string" }, name: { type: "string" }, length: { type: "number" }, loop: { type: "boolean" }, interp: { type: "string", enum: ["smooth", "linear"] } },
    async ({ clip: ref, ...o } = {}) => { const c = clip(ref); for (const k of ["name", "length", "loop", "interp"]) if (o[k] != null) c[k] = o[k]; return after({ id: c.id, name: c.name, length: c.length, loop: c.loop, interp: c.interp }); },
    { title: "アニメを変える" });
  tool("set_keys", "アニメにキーをまとめて打つ（同じ時刻のキーは上書き）。各キーは kind で種類を選ぶ: bone（channel rot ラジアン・x・y px は休みの姿勢からのずれ、sx は骨の向きの倍率）、param（パラメータの値）、part（channel opacity 0〜1・z 描く順・visible 表示。z と visible は次のキーまで止める）、deform（target_kind deformer/part の点ごとのずれ [dx,dy] の配列を value に）。ease でキーごとの緩急。",
    { clip: { type: "string", description: "既定 今のアニメ（なければ作る）" },
      keys: { type: "array", minItems: 1, items: { type: "object", properties: {
        kind: { type: "string", enum: ["bone", "param", "part", "deform"] }, target: { type: "string", description: "骨・パラメータ・部品・格子の id か名前" }, target_kind: { type: "string", enum: ["deformer", "part"], description: "deform のとき" },
        channel: { type: "string", enum: ["rot", "x", "y", "sx", "opacity", "z", "visible"] }, time: { type: "number" }, value: {}, ease: easeSchema }, required: ["kind", "target", "time", "value"], additionalProperties: false } } },
    async ({ clip: ref, keys } = {}) => {
      let c;
      try { c = clip(ref); } catch (e) { if (ref != null) throw e; c = M.newClip("anim"); P().clips.push(c); app.sel.clipId = c.id; }
      M.ensureDeformData(P());
      const done = [];
      for (const k of keys) {
        if (k.time < 0 || k.time > c.length + 1e-9) throw new Error(`time ${k.time} がアニメの長さ 0〜${c.length} の外です`);
        let list;
        if (k.kind === "bone") {
          if (!M.CHANNELS.includes(k.channel)) throw new Error("bone の channel は rot / x / y / sx");
          const b = bone(k.target); M.setKey(c, b.id, k.channel, k.time, +k.value); list = c.tracks[b.id][k.channel];
        } else if (k.kind === "param") {
          const q = param(k.target); M.setParamKey(c, q.id, k.time, Math.max(q.min, Math.min(q.max, +k.value))); list = c.params[q.id];
        } else if (k.kind === "part") {
          if (!["opacity", "z", "visible"].includes(k.channel)) throw new Error("part の channel は opacity / z / visible");
          const q = part(k.target), v = k.channel === "visible" ? !!k.value : k.channel === "opacity" ? Math.max(0, Math.min(1, +k.value)) : +k.value;
          M.setPartKey(c, q.id, k.channel, k.time, v); list = c.parts[q.id][k.channel];
        } else if (k.kind === "deform") {
          const tk = k.target_kind || "part", id = tk === "deformer" ? deformer(k.target).id : part(k.target).id, n = M.targetSize(P(), tk, id);
          if (!Array.isArray(k.value) || k.value.length !== n) throw new Error(`deform の value は [dx,dy] を ${n} 個`);
          M.setDeformKey(c, `${tk}:${id}`, k.time, k.value); list = c.deforms[`${tk}:${id}`];
        } else throw new Error("kind は bone / param / part / deform");
        const key = list.find((q) => Math.abs(q.t - k.time) < 1e-4);
        if (k.ease === null) delete key.ease; else if (k.ease !== undefined) key.ease = k.ease;
        done.push({ kind: k.kind, target: k.target, channel: k.channel, time: k.time });
      }
      return after({ clip: c.id, set: done.length });
    }, { title: "キーを打つ", required: ["keys"] });
  tool("delete_keys", "キーを消す。time を省くとその対象の全部の時刻、target を省くとその時刻の全部の対象。",
    { clip: { type: "string" }, time: { type: "number" }, kind: { type: "string", enum: ["bone", "param", "part", "deform"] }, target: { type: "string" }, target_kind: { type: "string", enum: ["deformer", "part"] } },
    async ({ clip: ref, time, kind, target, target_kind = "part" } = {}) => {
      const c = clip(ref); let n = 0;
      const keep = (a) => (a || []).filter((k) => { const hit = time == null || Math.abs(k.t - time) < 1e-4; if (hit) n++; return !hit; });
      const want = (k) => !kind || kind === k;
      if (want("bone")) for (const [id, tr] of Object.entries(c.tracks)) if (!target || (kind === "bone" && bone(target).id === id)) for (const ch of Object.keys(tr)) tr[ch] = keep(tr[ch]);
      if (want("param")) for (const id of Object.keys(c.params || {})) if (!target || (kind === "param" && param(target).id === id)) c.params[id] = keep(c.params[id]);
      if (want("part")) for (const [id, tr] of Object.entries(c.parts || {})) if (!target || (kind === "part" && part(target).id === id)) for (const ch of Object.keys(tr)) tr[ch] = keep(tr[ch]);
      if (want("deform")) for (const key of Object.keys(c.deforms || {})) if (!target || (kind === "deform" && key === `${target_kind}:${(target_kind === "deformer" ? deformer(target) : part(target)).id}`)) c.deforms[key] = keep(c.deforms[key]);
      return after({ clip: c.id, deleted: n });
    }, { title: "キーを消す" });
  tool("copy_keys", "ある時刻の全部のキー（骨・パラメータ・部品・変形、緩急も）を、別の時刻（いくつでも）や別のアニメへ写す。写し先の同じ時刻・同じ対象のキーは上書きし、写し元にキーの無い対象は変えない。画面の「キーを写す」「貼る」と同じ。",
    { clip: { type: "string", description: "写し元のアニメ（省くと今のアニメ）" }, time: { type: "number", description: "写し元の時刻（キーのある時刻）" },
      to_time: { anyOf: [{ type: "number" }, { type: "array", items: { type: "number" }, minItems: 1 }], description: "写し先の時刻（配列で複数）" }, to_clip: { type: "string", description: "写し先のアニメ（省くと写し元と同じ）" } },
    async ({ clip: ref, time, to_time, to_clip } = {}) => {
      const c = clip(ref), d = to_clip ? clip(to_clip) : c, data = M.copyFrameKeys(c, time);
      if (!data.count) throw new Error(`時刻 ${time} にキーがありません`);
      let n = 0; for (const t of [].concat(to_time)) n += M.pasteFrameKeys(d, data, t);
      return after({ clip: d.id, copied: data.count, pasted: n });
    }, { title: "キーを写す", required: ["time", "to_time"] });
  tool("simplify_keys", "アニメのキーを減らす。動きがほぼ変わらない範囲で、骨とパラメータのキーを間引き、残したキーの値を合わせ直す（骨は、その骨と子孫の骨の根元・先の位置のずれが tolerance px 以内。揺れ物は含めずに比べる）。緩急の付いたキーがあるチャンネルは変えない。undo で戻せる。",
    { clip: { type: "string", description: "アニメ（省くと今のアニメ）" }, tolerance: { type: "number", description: "骨の位置の許すずれ（px、既定 1）" }, param_tolerance: { type: "number", description: "パラメータの値の許すずれ（既定 0.5）" }, same_times: { type: "boolean", description: "true なら時刻ごとにまとめて消し、全部の骨で同じ時刻にキーを残す（タイムラインが見やすい。減り方は少ない）" } },
    async ({ clip: ref, tolerance = 1, param_tolerance = 0.5, same_times = false } = {}) => {
      const c = clip(ref), r = M.simplifyClip(P(), c, { tol: tolerance, paramTol: param_tolerance, together: same_times });
      return after({ clip: c.id, keys_before: r.before, keys_after: r.after, ...(r.times ? { key_times: r.times } : {}) });
    }, { title: "キーを減らす" });
  tool("get_pose", "あるアニメのある時刻の、骨ごとの値（休みからのずれ rot・x・y・sx。physics で揺れ物を含める）とパラメータの値・部品の表示状態を返す。",
    { clip: { type: "string" }, time: { type: "number" }, physics: { type: "boolean", description: "揺れ物の揺れを含める（既定 true）" } },
    async ({ clip: ref, time, physics = true } = {}) => {
      const c = clip(ref), t = time ?? app.time, pose = M.clipPose(P(), c, t, { physics });
      return { clip: c.id, time: t,
        bones: Object.fromEntries(P().bones.map((b) => { const o = pose[b.id] || {}; return [b.name, { rot: r4(o.rot || 0), x: r2(o.x || 0), y: r2(o.y || 0), sx: r4(o.sx ?? 1) }]; })),
        params: Object.fromEntries(Object.entries(M.paramValues(P(), c, t)).map(([id, v]) => [nameOf(P().params, id) ?? id, r4(v)])),
        parts: Object.fromEntries(Object.entries(M.clipPartState(P(), c, t)).map(([id, s]) => [nameOf(P().parts, id) ?? id, { ...s, opacity: r4(s.opacity) }])) };
    }, { title: "姿勢を読む", annotations: RO });

  // ================= 消す・画面 =================
  tool("delete_item", "部品・骨・画像・パラメータ・格子・グルー・アニメを消す（関係するキー・形・ウェイト・グルーも消す。undo で戻せる）。",
    { kind: { type: "string", enum: ["part", "bone", "image", "param", "deformer", "glue", "clip"] }, id: { type: "string", description: "id か名前" } },
    async ({ kind, id } = {}) => {
      const p = P();
      if (kind === "part") {
        const q = part(id); p.parts = p.parts.filter((x) => x !== q);
        for (const c of p.clips) { if (c.parts) delete c.parts[q.id]; if (c.deforms) delete c.deforms["part:" + q.id]; }
        p.shapes = p.shapes.filter((s) => !(s.target.kind === "part" && s.target.id === q.id));
      } else if (kind === "bone") {
        const b = bone(id); for (const k of p.bones) if (k.parent === b.id) k.parent = b.parent;
        p.bones = p.bones.filter((x) => x !== b); for (const c of p.clips) delete c.tracks[b.id]; M.cleanWeights(p);
      } else if (kind === "image") {
        const im = image(id); if (p.parts.some((q) => q.imageId === im.id)) throw new Error("この画像を使う部品があります。先に部品を消してください");
        p.images = p.images.filter((x) => x !== im);
      } else if (kind === "param") {
        const q = param(id); p.params = p.params.filter((x) => x !== q); p.shapes = p.shapes.filter((s) => s.param !== q.id);
        for (const c of p.clips) if (c.params) delete c.params[q.id];
      } else if (kind === "deformer") {
        const d = deformer(id); p.deformers = p.deformers.filter((x) => x !== d);
        for (const q of p.parts) if (q.deformer === d.id) delete q.deformer;
        p.shapes = p.shapes.filter((s) => !(s.target.kind === "deformer" && s.target.id === d.id));
        for (const c of p.clips) if (c.deforms) delete c.deforms["deformer:" + d.id];
      } else if (kind === "glue") { const g = glue(id); p.glues = p.glues.filter((x) => x !== g); }
      else if (kind === "clip") { const c = clip(id); p.clips = p.clips.filter((x) => x !== c); }
      else throw new Error("kind が違います");
      return after(summary());
    }, { title: "消す", required: ["kind", "id"] });
  tool("set_view", "画面の表示を変える（人が見るため。データは変わらない）。mode: source 素材 / layout 配置 / mesh / bone 骨 / weight / deform 変形 / anim アニメ。clip と time で今のアニメと時刻、select で選ぶもの。",
    { mode: { type: "string", enum: ["source", "layout", "mesh", "bone", "weight", "deform", "anim"] }, clip: { type: "string" }, time: { type: "number" },
      select: { type: "object", properties: { image: { type: "string" }, part: { type: "string" }, bone: { type: "string" }, param: { type: "string" } }, additionalProperties: false }, fit: { type: "boolean", description: "全体が入るように表示を合わせる" } },
    async ({ mode, clip: c, time, select = {}, fit } = {}) => {
      if (select.image) app.sel.imageId = image(select.image).id;
      if (select.part) app.sel.partId = part(select.part).id;
      if (select.bone) app.sel.boneId = bone(select.bone).id;
      if (select.param) app.sel.paramId = param(select.param).id;
      if (c) app.sel.clipId = clip(c).id;
      if (mode) ctx.setMode(mode);
      if (time != null) ctx.setTime(time);
      if (fit) ctx.fitView();
      return { mode: app.mode, time: app.time, selected: { ...app.sel } };
    }, { title: "表示を変える" });

  tool("get_help", "画面の使い方の案内（人向けの説明）。topic を省くと項目の一覧（id・題）、topic を指すとその項目の説明・手順・補足と、印の付いた画面写真の URL。人に操作を説明するときや、画面の操作の意味を知りたいときに。",
    { topic: { type: "string", enum: HELP_TOPICS.map((t) => t.id) } },
    async ({ topic } = {}) => {
      if (!topic) return { topics: HELP_TOPICS.map((t) => ({ id: t.id, title: t.title, lead: t.lead })) };
      const t = HELP_TOPICS.find((x) => x.id === topic); if (!t) throw new Error("案内の項目が無い: " + topic);
      return { id: t.id, title: t.title, lead: t.lead, steps: t.steps, tips: t.tips || [], image: t.shot ? new URL(`help/${t.id}.jpg`, location.href).href : null };
    }, { title: "使い方の案内", annotations: RO });

  // ================= 書き出し =================
  tool("export_zip", "書き出しの zip（character.json・parts/*.png・FORMAT.md・project.chara.json、選べば sprites/）を作る。download で保存のダイアログ（ダウンロード）、return_base64 で zip の中身を base64 で返す。",
    { scale: { type: "number" }, fps: { type: "number" }, spritesheet: { type: "boolean" }, sequence: { type: "boolean" }, download: { type: "boolean", description: "ブラウザでダウンロードする（既定 true）" }, return_base64: { type: "boolean" } },
    async ({ scale, fps, spritesheet = false, sequence = false, download = true, return_base64 = false } = {}) => {
      const p = P();
      scale = scale ?? p.settings.exportScale ?? 1; fps = fps ?? p.settings.fps ?? 30;
      const r = await ctx.buildExport({ scale, fps, sheet: spritesheet, seq: sequence });
      if (download) {
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([r.zip], { type: "application/zip" })); a.download = (p.name || "character") + ".zip"; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
      let b64;
      if (return_base64) { let s = ""; for (let i = 0; i < r.zip.length; i += 0x8000) s += String.fromCharCode.apply(null, r.zip.subarray(i, i + 0x8000)); b64 = btoa(s); }
      return { files: r.files.map((f) => ({ path: f.name, bytes: f.data.length })), zip_bytes: r.zip.length, downloaded: !!download, ...(b64 ? { base64: b64 } : {}) };
    }, { title: "zip を書き出す" });

  // ---- 公開: window.web2dRig（いつでも）と WebMCP（あるとき）----
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  const call = async (name, input = {}) => {
    const t = byName[name];
    if (!t) throw new Error(`道具「${name}」はありません。window.web2dRig.tools で一覧`);
    return t.execute(input || {});
  };
  // window.kiriko は以前の名前（Kiriko）のときの呼び方。同じものを指す
  window.web2dRig = window.kiriko = { tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })), call, webmcp: false };

  const mc = (typeof document !== "undefined" && document.modelContext) || (typeof navigator !== "undefined" && navigator.modelContext);
  if (!mc || typeof mc.registerTool !== "function") return { tools, registered: false };
  const abort = new AbortController();
  let ok = 0;
  for (const t of tools) {
    const def = { name: t.name, description: t.description, inputSchema: t.inputSchema, execute: (input) => t.execute(input || {}) };
    if (t.title) def.title = t.title;
    if (Object.keys(t.annotations).length) def.annotations = t.annotations;
    try {
      const r = mc.registerTool(def, { signal: abort.signal });
      if (r && typeof r.catch === "function") r.catch((e) => console.warn("WebMCP", t.name, e));
      ok++;
    } catch (e) { console.warn("WebMCP", t.name, e); }
  }
  window.web2dRig.webmcp = ok > 0;
  window.web2dRig.unregister = () => abort.abort();
  return { tools, registered: ok > 0 };
}
