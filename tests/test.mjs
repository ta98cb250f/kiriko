// Web2D Rig の計算の検査: node tests/test.mjs
// WEB2D_RIG_PROJECTS=a.chara.json:b.chara.json を付けると、手元のプロジェクトでも書き出しの組み立て直しと再生の見本の一致を調べる
import assert from "node:assert/strict";
import * as G from "../web/js/geom.js";
import * as M from "../web/js/model.js";
import { traceOutline, componentMask, simplify } from "../web/js/trace.js";
import { exportJson } from "../web/js/export.js";
import { makeZip } from "../web/js/zip.js";
import { readZip, projectFromZip, projectFromExport } from "../web/js/unzip.js";
import { readFileSync, existsSync } from "node:fs";
import { readPsd } from "../web/js/psd.js";
import { RigPlayer } from "../web/player/web2d-rig-player.js";
import { outlineOfAlpha } from "../web/js/trace.js";
import { deflateRawSync } from "node:zlib";

const EXTRA_PROJECTS = (process.env.WEB2D_RIG_PROJECTS || "").split(":").filter(Boolean);

// 輪郭の自動取得: L字の画素の外周
{
  const w = 20, h = 20, a = new Uint8Array(w * h);
  for (let y = 2; y < 15; y++) for (let x = 3; x < 8; x++) a[y * w + x] = 255;
  for (let y = 10; y < 15; y++) for (let x = 3; x < 16; x++) a[y * w + x] = 255;
  const s = simplify(traceOutline(componentMask(a, w, h, 4, 4), w, h), 0.5);
  assert.equal(s.length, 6);
  assert.equal(Math.abs(G.polygonArea(s)), 5 * 13 + 8 * 5);
}
// メッシュ: 凹んだ多角形を隙間・はみ出しなく埋める
{
  const L = [[0, 0], [100, 0], [100, 300], [300, 300], [300, 400], [0, 400]];
  const m = G.meshFromOutline(L, 30);
  let area = 0;
  for (const [i, j, k] of m.tris) { const A = m.verts[i], B = m.verts[j], C = m.verts[k]; const s = ((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2; assert.ok(s > 0); area += s; }
  assert.ok(Math.abs(area - G.polygonArea(L)) < 1);
}
// 骨・スキニング・補間・書き出し
{
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 400, h: 400 }; p.images.push(im);
  const part = M.makePart(p, im, [[0, 0], [40, 0], [40, 200], [0, 200]], "arm"); p.parts.push(part);
  p.bones.push({ id: "b1", name: "upper", parent: null, x: 20, y: 0, rot: Math.PI / 2, length: 100 });
  p.bones.push({ id: "b2", name: "lower", parent: "b1", x: 20, y: 100, rot: Math.PI / 2, length: 100 });
  M.autoWeights(p, part);
  const rest = M.skinnedVerts(p, part, M.skinMatrices(p, {}).S), rv = M.restVerts(part);
  assert.ok(Math.max(...rest.map((q, i) => G.dist(q, rv[i]))) < 1e-9, "休みの姿勢では動かない");
  const c = M.newClip("swing"); p.clips.push(c);
  M.setKey(c, "b2", "rot", 0, 0); M.setKey(c, "b2", "rot", 0.5, Math.PI / 2);
  const { W } = M.skinMatrices(p, M.clipPose(p, c, 0.5));
  const tip = G.apply(W.b2, [100, 0]);
  assert.ok(G.dist(tip, [-80, 100]) < 1e-6);
  assert.ok(Math.abs(M.evalChannel(c.tracks.b2.rot, 0.25, c, 0) - Math.PI / 4) < 1e-9, "ループ2キーの中間");
  const js = exportJson(p, { [part.id]: { path: "parts/arm.png", origin: [0, 0], w: 40, h: 200 } }, { scale: 0.5, fps: 10 });
  assert.equal(js.animations[0].baked.times.length, 10);
  assert.equal(js.bones[1].parent, "upper");
  for (const ws of js.parts[0].weights) assert.ok(Math.abs(ws.reduce((s, [, w]) => s + w, 0) - 1) < 0.01);
}
// デフォーマー: 格子の点を動かすと、形の値の間で直線に混ざり、格子の外の頂点は端のずれ
{
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 400, h: 400 }; p.images.push(im);
  const part = M.makePart(p, im, [[0, 0], [100, 0], [100, 100], [0, 100]], "box"); p.parts.push(part);
  const d = M.newDeformer(p, [part], 3, 3, 0);
  const q = M.newParam(p, "twist");
  const V0 = M.restVerts(part);
  const same = M.deformedRestVerts(p, part, M.paramValues(p, null, 0));
  assert.ok(Math.max(...same.map((v, i) => G.dist(v, V0[i]))) < 1e-9, "形がなければ動かない");
  const sh = M.editableShape(p, q, "deformer", d.id, 1);
  sh.offsets[4] = [10, 0]; // 真ん中の点
  const full = M.deformedRestVerts(p, part, { [q.id]: 1 }), half = M.deformedRestVerts(p, part, { [q.id]: 0.5 });
  const cen = [d.x + d.w / 2, d.y + d.h / 2];
  let ci = 0; V0.forEach((v, i) => { if (G.dist(v, cen) < G.dist(V0[ci], cen)) ci = i; });
  assert.ok(G.dist(V0[ci], cen) < 25);
  const dx = full[ci][0] - V0[ci][0];
  assert.ok(dx > 5 && dx <= 10.01, "真ん中の近くの頂点は右へ " + dx);
  assert.ok(Math.abs((half[ci][0] - V0[ci][0]) - dx / 2) < 1e-6, "値 0.5 で半分");
  assert.ok(Math.abs(full[0][0] - V0[0][0]) < 1e-6, "角は動かない");
  const c = M.newClip("bend"); p.clips.push(c);
  M.setParamKey(c, q.id, 0, 0); M.setParamKey(c, q.id, 0.5, 1);
  const js = exportJson(p, { [part.id]: { path: "parts/box.png", origin: [0, 0], w: 100, h: 100 } }, { scale: 1, fps: 4 });
  assert.equal(js.animations[0].baked.parts.box.length, 4);
  assert.equal(js.shapes[0].target, "deformer");
}
// アニメの中の変形キー（パラメータなし）
{
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 400, h: 400 }; p.images.push(im);
  const part = M.makePart(p, im, [[0, 0], [100, 0], [100, 100], [0, 100]], "box"); p.parts.push(part);
  const c = M.newClip("wobble"); p.clips.push(c); c.interp = "linear";
  const n = part.mesh.verts.length;
  M.setDeformKey(c, "part:" + part.id, 0, new Array(n).fill(0).map(() => [0, 0]));
  M.setDeformKey(c, "part:" + part.id, 0.5, new Array(n).fill(0).map(() => [8, -4]));
  const V0 = M.restVerts(part), V = M.deformedRestVerts(p, part, {}, { clip: c, t: 0.25 });
  assert.ok(Math.abs(V[3][0] - V0[3][0] - 4) < 1e-9 && Math.abs(V[3][1] - V0[3][1] + 2) < 1e-9, "直線補間で半分");
  const Vl = M.deformedRestVerts(p, part, {}, { clip: c, t: 0.75 });
  assert.ok(Math.abs(Vl[3][0] - V0[3][0] - 4) < 1e-9, "ループで戻る");
  assert.deepEqual(M.deformableParts(p).map((x) => x.name), ["box"]);
  const js = exportJson(p, { [part.id]: { path: "parts/box.png", origin: [0, 0], w: 100, h: 100 } }, { scale: 1, fps: 4 });
  assert.equal(js.animations[0].keys.deforms["part:box"].length, 2);
}
// zip の読み込み: store と deflate、フォルダごと圧縮し直した zip、__MACOSX を無視
{
  const enc = new TextEncoder(), a = enc.encode("hello"), b = enc.encode("x".repeat(1000));
  const z = new Uint8Array(await makeZip([{ name: "a.txt", data: a }, { name: "d/b.txt", data: b }]).arrayBuffer());
  const m = await readZip(z);
  assert.deepEqual([...m.keys()], ["a.txt", "d/b.txt"]);
  assert.equal(new TextDecoder().decode(m.get("d/b.txt")), "x".repeat(1000));
  // deflate（方式8）の zip を手で作る
  const files = [["top/character.json", enc.encode("{}")], ["__MACOSX/top/._x", enc.encode("?")], ["top/big.txt", b]];
  const parts = [], central = []; let off = 0;
  for (const [n, d] of files) {
    const nm = enc.encode(n), c = deflateRawSync(d), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(8, 8, true); h.setUint32(18, c.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(h.buffer), nm, c);
    const ce = new DataView(new ArrayBuffer(46));
    ce.setUint32(0, 0x02014b50, true); ce.setUint16(10, 8, true); ce.setUint32(20, c.length, true); ce.setUint32(24, d.length, true); ce.setUint16(28, nm.length, true); ce.setUint32(42, off, true);
    central.push(new Uint8Array(ce.buffer), nm); off += 30 + nm.length + c.length;
  }
  const cs = central.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  const m2 = await readZip(new Uint8Array(await new Blob([...parts, ...central, new Uint8Array(e.buffer)]).arrayBuffer()));
  assert.deepEqual([...m2.keys()], ["top/character.json", "top/big.txt"]);
  assert.equal(m2.get("top/big.txt").length, 1000);
  // project.chara.json があればそれを優先
  const pj = { format: "web2d-rig-project", name: "z" };
  assert.equal(projectFromZip(new Map([["character.json", enc.encode("{}")], ["project.chara.json", enc.encode(JSON.stringify(pj))]])).name, "z");
}
// 古い zip（character.json と部品の PNG だけ）から組み立て直したプロジェクトが同じ動きになる
for (const file of EXTRA_PROJECTS) {
  if (!existsSync(file)) continue;
  const p = JSON.parse(readFileSync(file, "utf8")); M.ensureDeformData(p);
  const tex = {};
  for (const part of p.parts) { const bb = M.bboxOf(part.mesh.verts); tex[part.id] = { path: `parts/${part.id}.png`, origin: [Math.floor(bb.minX) - 2, Math.floor(bb.minY) - 2], w: Math.ceil(bb.w) + 4, h: Math.ceil(bb.h) + 4 }; }
  for (const S of [1, 0.5]) {
    const js = JSON.parse(JSON.stringify(exportJson(p, tex, { scale: S, fps: 30 })));
    const q = projectFromExport(js, () => new Uint8Array([137, 80, 78, 71]));
    M.ensureDeformData(q);
    const byName = (list, n) => list.find((x) => x.name === n);
    let maxd = 0;
    const dd = (A, B) => A.forEach((a, i) => (maxd = Math.max(maxd, Math.hypot(a[0] - B[i][0], a[1] - B[i][1]))));
    for (const b of p.bones) { const c = byName(q.bones, b.name); dd([[b.x, b.y]], [[c.x, c.y]]); assert.ok(Math.abs(b.rot - c.rot) < 1e-3); }
    for (const [ci, clip] of p.clips.entries()) {
      const qc = q.clips[ci];
      for (let t = 0; t < clip.length; t += clip.length / 7) {
        const S1 = M.skinMatrices(p, M.clipPose(p, clip, t)).S, S2 = M.skinMatrices(q, M.clipPose(q, qc, t)).S;
        const v1 = M.paramValues(p, clip, t), v2 = M.paramValues(q, qc, t);
        for (const part of p.parts) {
          const qp = byName(q.parts, part.name);
          dd(M.posedVerts(p, S1, v1, { clip, t })[part.id], M.posedVerts(q, S2, v2, { clip: qc, t })[qp.id]);
          assert.equal(M.clipPartState(p, clip, t)[part.id].visible, M.clipPartState(q, qc, t)[qp.id].visible);
        }
        // 描画順も同じ
        const ord = (pr, c, list) => { const st = M.clipPartState(pr, c, t); return list.map((x) => [x.name, st[x.id].z]).sort((a, b) => a[1] - b[1]).map((x) => x[0]).join(); };
        assert.equal(ord(p, clip, p.parts), ord(q, qc, q.parts));
      }
    }
    assert.ok(maxd < 0.2, `${file} scale ${S}: ずれ ${maxd}`);
  }
}
// 説明（メタ情報）: description・summary・overview・fields が入り、zip から開き直しても説明が残る。
{
  const p = M.newProject(); p.description = "テストの「キャラ」"; const im = { id: "i1", name: "x", src: "", w: 200, h: 200 }; p.images.push(im);
  const part = M.makePart(p, im, [[0, 0], [100, 0], [100, 100], [0, 100]], "body"); part.description = "胴"; p.parts.push(part);
  p.bones.push({ id: "b1", name: "root", parent: null, x: 50, y: 0, rot: Math.PI / 2, length: 100, description: "腰" });
  M.autoWeights(p, part);
  const d = M.newDeformer(p, [part], 3, 3); d.description = "胴の格子";
  const q = M.newParam(p, "twist"); q.description = "胴のひねり";
  const sh = M.editableShape(p, q, "deformer", d.id, 1); sh.offsets[4] = [10, 0];
  const c = M.newClip("run"); c.description = "走り"; p.clips.push(c); M.setParamKey(c, q.id, 0, 0.5);
  const js = exportJson(p, { [part.id]: { path: "parts/body.png", origin: [0, 0], w: 100, h: 100 } }, { scale: 1, fps: 4 });
  assert.deepEqual(Object.keys(js).slice(0, 5), ["format", "version", "name", "description", "overview"]);
  assert.ok(js.overview.includes("骨の親子") && js.overview.includes("- root（腰）"));
  assert.ok(js.fields["params[].affects"] && js.fields["bones[].x"].unit === "px");
  assert.deepEqual(js.params[0].affects, { deformers: ["格子1"], parts: [], partsViaDeformers: ["body"] });
  assert.deepEqual(js.params[0].shapeValues, [1]); assert.deepEqual(js.params[0].animatedIn, ["run"]);
  assert.ok(js.params[0].summary.includes("格子 格子1 を動かして 部品 body を曲げる") && js.params[0].summary.includes("説明: 胴のひねり"));
  assert.deepEqual(js.bones[0].parts, ["body"]); assert.deepEqual(js.deformers[0].parts, ["body"]);
  assert.equal(js.animations[0].description, "走り"); assert.equal(js.parts[0].description, "胴");
  const back = projectFromExport(JSON.parse(JSON.stringify(js)), () => new Uint8Array([1]));
  assert.equal(back.description, p.description); assert.equal(back.bones[0].description, "腰"); assert.equal(back.parts[0].description, "胴");
  assert.equal(back.params[0].description, "胴のひねり"); assert.equal(back.deformers[0].description, "胴の格子"); assert.equal(back.clips[0].description, "走り");
}
// 不透明度のアニメ: キーの間を補間し 0〜1 に収める。書き出し・zip からの開き直し
{
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 200, h: 200 }; p.images.push(im);
  const part = M.makePart(p, im, [[0, 0], [100, 0], [100, 100], [0, 100]], "fx"); part.opacity = 0.8; p.parts.push(part);
  const c = M.newClip("fade"); c.interp = "linear"; c.loop = false; p.clips.push(c);
  assert.equal(M.clipPartState(p, c, 0.3)[part.id].opacity, 0.8);
  M.setPartKey(c, part.id, "opacity", 0, 1); M.setPartKey(c, part.id, "opacity", 1, 0);
  assert.ok(Math.abs(M.clipPartState(p, c, 0.25)[part.id].opacity - 0.75) < 1e-9);
  c.interp = "smooth"; M.setPartKey(c, part.id, "opacity", 0.5, 1);
  for (let t = 0; t <= 1; t += 0.05) { const o = M.clipPartState(p, c, t)[part.id].opacity; assert.ok(o >= 0 && o <= 1); }
  c.interp = "linear";
  const js = exportJson(p, { [part.id]: { path: "parts/fx.png", origin: [0, 0], w: 100, h: 100 } }, { scale: 1, fps: 4 });
  assert.equal(js.parts[0].opacity, 0.8);
  assert.deepEqual(js.animations[0].keys.parts.fx.opacity.map((k) => k.value), [1, 1, 0]);
  assert.deepEqual(js.animations[0].baked.opacity.fx, [1, 1, 1, 0.5, 0]);
  assert.ok(js.animations[0].summary.includes("不透明度が変わる部品: fx"));
  const back = projectFromExport(JSON.parse(JSON.stringify(js)), () => new Uint8Array([1]));
  assert.equal(back.parts[0].opacity, 0.8);
  assert.equal(M.clipPartState(back, back.clips[0], 0.75)[back.parts[0].id].opacity, 0.5);
}
// キーごとの緩急: 直線・止める・ベジェ（CSS の ease-in と同じ値）、書き出しの curve、開き直し、変形キーにも効く
{
  const c = { length: 1, loop: false, interp: "smooth" };
  const K = (e) => [{ t: 0, v: 0, ease: e }, { t: 1, v: 10 }];
  assert.ok(Math.abs(M.evalChannel(K("linear"), 0.25, c, 0) - 2.5) < 1e-9);
  assert.equal(M.evalChannel(K("step"), 0.99, c, 0), 0);
  // CSS の ease-in（0.42,0,1,1）の 50% は約 0.3153
  assert.ok(Math.abs(M.evalChannel(K("in"), 0.5, c, 0) - 3.153) < 0.01);
  assert.ok(Math.abs(M.evalChannel(K([0, 0, 1, 1]), 0.3, c, 0) - 3) < 1e-6);
  // 全体が直線でも、キーの緩急が優先
  assert.ok(Math.abs(M.evalChannel(K("out"), 0.5, { ...c, interp: "linear" }, 0) - 6.847) < 0.01);
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 200, h: 200 }; p.images.push(im);
  const part = M.makePart(p, im, [[0, 0], [100, 0], [100, 100], [0, 100]], "box"); p.parts.push(part);
  p.bones.push({ id: "b1", name: "root", parent: null, x: 50, y: 0, rot: 0, length: 50 }); M.autoWeights(p, part);
  const clip = M.newClip("a"); clip.loop = false; p.clips.push(clip);
  M.setKey(clip, "b1", "rot", 0, 0); M.setKey(clip, "b1", "rot", 1, 1); clip.tracks.b1.rot[0].ease = "inout";
  const n = part.mesh.verts.length;
  M.setDeformKey(clip, "part:" + part.id, 0, new Array(n).fill([0, 0])); M.setDeformKey(clip, "part:" + part.id, 1, new Array(n).fill([10, 0]));
  clip.deforms["part:" + part.id][0].ease = "step";
  assert.equal(M.animDeformOffsets(clip, "part:" + part.id, 0.9, n)[0][0], 0);
  const js = exportJson(p, { [part.id]: { path: "parts/box.png", origin: [0, 0], w: 100, h: 100 } }, { scale: 1, fps: 4 });
  assert.deepEqual(js.animations[0].keys.bones.root.rotation[0].curve, [0.42, 0, 0.58, 1]);
  assert.equal(js.animations[0].keys.bones.root.rotation[1].curve, undefined);
  assert.equal(js.animations[0].keys.deforms["part:box"][0].curve, "step");
  assert.ok(Math.abs(js.animations[0].baked.bones.root.rotation[1] - M.bezierEase([0.42, 0, 0.58, 1], 0.25)) < 1e-3);
  const back = projectFromExport(JSON.parse(JSON.stringify(js)), () => new Uint8Array([1]));
  const bid = back.bones[0].id;
  assert.deepEqual(back.clips[0].tracks[bid].rot[0].ease, [0.42, 0, 0.58, 1]);
  assert.ok(Math.abs(M.clipPose(back, back.clips[0], 0.3)[bid].rot - M.clipPose(p, clip, 0.3).b1.rot) < 1e-3);
}
// 揺れ物（ばね）: 親を左右に振ると子が遅れて揺れる。ループの継ぎ目が切れない。キーだけの姿勢は変わらない
{
  const p = M.newProject();
  p.bones.push({ id: "r", name: "root", parent: null, x: 0, y: 0, rot: Math.PI / 2, length: 100 });
  p.bones.push({ id: "h", name: "hair", parent: "r", x: 0, y: 100, rot: Math.PI / 2, length: 80, spring: { freq: 2, damping: 0.3, gravity: 0, mix: 1 } });
  const c = M.newClip("swing"); p.clips.push(c);
  for (const [t, v] of [[0, 0], [0.25, 0.6], [0.5, 0], [0.75, -0.6]]) M.setKey(c, "r", "rot", t, v);
  const off = (t) => M.clipPose(p, c, t).h?.rot || 0;
  const vals = []; for (let t = 0; t < 1; t += 0.01) vals.push(off(t));
  assert.ok(vals.every(Number.isFinite));
  assert.ok(Math.max(...vals.map(Math.abs)) > 0.05, "揺れていない");
  assert.ok(Math.max(...vals.map(Math.abs)) < 1.6);
  assert.ok(Math.abs(off(0) - off(0.99999)) < 0.02, "ループの継ぎ目が切れている");
  // 親が右へ振れ始めた直後（0.1 s）、子は遅れるので逆向き（負）にずれる
  assert.ok(off(0.1) < 0, "遅れが逆");
  assert.equal(M.clipPose(p, c, 0.1, { physics: false }).h, undefined);
  // 書き出しの baked に入り、開き直しても同じ
  const js = exportJson(p, {}, { scale: 1, fps: 10 });
  const hb = js.animations[0].baked.bones.hair.rotation, rest = js.bones[1].rotation;
  assert.ok(Math.abs(hb[1] - rest - off(0.1)) < 1e-3);
  assert.equal(js.bones[1].spring.freq, 2);
  const back = projectFromExport(JSON.parse(JSON.stringify(js)), () => new Uint8Array([1]));
  const hid = back.bones.find((b) => b.name === "hair").id;
  assert.ok(Math.abs((M.clipPose(back, back.clips[0], 0.3)[hid]?.rot || 0) - off(0.3)) < 1e-3);
}
// 再生の見本（docs/player）: 書き出しの JSON だけで、ツールと同じ頂点・描く順・不透明度になる
function playerMatches(p, S, label) {
  const tex = {};
  for (const part of p.parts) { const bb = M.bboxOf(part.mesh.verts); tex[part.id] = { path: `parts/${part.id}.png`, origin: [Math.floor(bb.minX) - 2, Math.floor(bb.minY) - 2], w: Math.ceil(bb.w) + 4, h: Math.ceil(bb.h) + 4 }; }
  const js = JSON.parse(JSON.stringify(exportJson(p, tex, { scale: S, fps: 30 })));
  const pl = new RigPlayer(js), names = Object.fromEntries(js.parts.map((x, i) => [x.image, x.name]));
  let maxd = 0;
  for (const clip of p.clips) for (let i = 0; i <= 12; i++) {
    const dt = js.animations.find((x) => x.name === clip.name).baked.dt;
    const t = Math.round((clip.length * i / 12) / dt) * dt; // 揺れ物は baked の時刻（dt おき）で比べる
    const fr = pl.frame(clip.name, t);
    const { S: Sk } = M.skinMatrices(p, M.clipPose(p, clip, t)), vals = M.paramValues(p, clip, t), st = M.clipPartState(p, clip, t);
    const want = p.parts.filter((x) => st[x.id].visible).sort((a, b) => st[a.id].z - st[b.id].z);
    assert.deepEqual(fr.parts.map((x) => x.image), want.map((x) => tex[x.id].path), `${label} t=${t} 描く順`);
    for (const part of want) {
      const got = fr.parts.find((x) => x.image === tex[part.id].path);
      assert.ok(Math.abs(got.opacity - st[part.id].opacity) < 1e-3, `${label} 不透明度`);
      const V = M.posedVerts(p, Sk, vals, { clip, t })[part.id];
      V.forEach((v, k) => (maxd = Math.max(maxd, Math.hypot(v[0] * S - got.verts[k][0], v[1] * S - got.verts[k][1]))));
    }
  }
  assert.ok(maxd < 0.05, `${label}: 頂点のずれ ${maxd}`);
  if (process.env.VERBOSE) console.log(label, "頂点のずれの最大", maxd.toFixed(5));
  return maxd;
}
{
  // 格子・形・変形キー・緩急・不透明度・描く順のキー・揺れ物を全部持つ小さなキャラ
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 300, h: 300 }; p.images.push(im);
  const a = M.makePart(p, im, [[0, 0], [100, 0], [100, 200], [0, 200]], "body"); p.parts.push(a);
  const b = M.makePart(p, im, [[120, 0], [180, 0], [180, 150], [120, 150]], "arm"); p.parts.push(b);
  p.bones.push({ id: "r", name: "root", parent: null, x: 50, y: 0, rot: Math.PI / 2, length: 100 });
  p.bones.push({ id: "c", name: "child", parent: "r", x: 150, y: 0, rot: Math.PI / 2, length: 120, spring: { freq: 3, damping: 0.3, gravity: 200, mix: 1 } });
  a.weights = { r: a.mesh.verts.map(() => 1) }; a.weightMode = "manual"; M.autoWeights(p, b);
  const d = M.newDeformer(p, [a], 3, 4); const q = M.newParam(p, "twist");
  const sh = M.editableShape(p, q, "deformer", d.id, 1); sh.offsets[5] = [15, -4];
  const sh2 = M.editableShape(p, q, "part", b.id, -1); sh2.offsets[0] = [-6, 3];
  const c = M.newClip("run"); p.clips.push(c);
  for (const [t, v] of [[0, 0], [0.3, 0.5], [0.6, -0.3]]) M.setKey(c, "r", "rot", t, v);
  c.tracks.r.rot[1].ease = [0.2, 0.8, 0.4, 1];
  M.setKey(c, "c", "x", 0.2, 10); M.setKey(c, "c", "x", 0.7, -5); c.tracks.c.x[0].ease = "step";
  M.setParamKey(c, q.id, 0, -1); M.setParamKey(c, q.id, 0.5, 1);
  M.setDeformKey(c, "part:" + a.id, 0.1, a.mesh.verts.map((_, i) => [i % 3, -(i % 2)]));
  M.setDeformKey(c, "part:" + a.id, 0.8, a.mesh.verts.map(() => [0, 0]));
  M.setPartKey(c, b.id, "opacity", 0, 0.3); M.setPartKey(c, b.id, "opacity", 0.5, 1);
  M.setPartKey(c, b.id, "z", 0.4, -0.5); M.setPartKey(c, b.id, "visible", 0.9, false); M.setPartKey(c, b.id, "visible", 0.05, true);
  const c2 = M.newClip("once"); c2.loop = false; c2.interp = "linear"; p.clips.push(c2);
  M.setKey(c2, "r", "rot", 0, 0); M.setKey(c2, "r", "rot", 1, 1); M.setKey(c2, "r", "x", 0.5, 20);
  // 長さが 1/fps の整数倍でないループ（0.95 秒 × 30fps = 28.5 コマ）でも、揺れ物が再生側とずれない
  const c3 = M.newClip("odd"); c3.length = 0.95; p.clips.push(c3);
  for (const [t, v] of [[0, 0], [0.3, 0.8], [0.6, -0.6], [0.95, 0]]) M.setKey(c3, "r", "rot", t, v);
  playerMatches(p, 1, "small");
  playerMatches(p, 0.37, "small×0.37");
}
for (const file of EXTRA_PROJECTS) {
  if (!existsSync(file)) continue;
  const p = JSON.parse(readFileSync(file, "utf8")); M.ensureDeformData(p);
  playerMatches(p, 0.5, file);
}
// PSD: レイヤーの名前（日本語）・グループ・位置・不透明度・画素（RLE と予測つき ZIP）。psd-tools で作った小さなファイル
{
  const psd = await readPsd(readFileSync(new URL("./fixtures/small.psd", import.meta.url)));
  assert.equal(psd.width, 64); assert.equal(psd.height, 48);
  assert.deepEqual(psd.layers.map((l) => [l.name, l.groups.join("/"), l.left, l.top, l.width, l.height]), [["胴", "", 3, 5, 20, 10], ["手", "腕", 30, 20, 16, 16]]);
  assert.ok(Math.abs(psd.layers[1].opacity - 64 / 255) < 1e-9);
  assert.deepEqual([...psd.layers[0].rgba.slice(0, 4)], [200, 100, 50, 255]);
  const L = psd.layers[1]; const px = (x, y) => [...L.rgba.slice((y * L.width + x) * 4, (y * L.width + x) * 4 + 4)];
  assert.deepEqual(px(8, 8), [10, 20, 250, 255]); assert.equal(px(15, 0)[3], 0);
  // 輪郭: 離れた2つの塊は膨らませて1つで囲む
  const w = 40, h = 20, al = new Uint8Array(w * h);
  for (let y = 5; y < 15; y++) { for (let x = 2; x < 10; x++) al[y * w + x] = 255; for (let x = 20; x < 30; x++) al[y * w + x] = 255; }
  const o = outlineOfAlpha(al, w, h);
  for (let y = 5; y < 15; y++) for (const x of [2, 9, 20, 29]) { let c = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) { const [xi, yi] = o[i], [xj, yj] = o[j]; if ((yi > y + 0.5) !== (yj > y + 0.5) && x + 0.5 < ((xj - xi) * (y + 0.5 - yi)) / (yj - yi) + xi) c = !c; } assert.ok(c, `(${x},${y}) が輪郭の外`); }
}
// 古い名前（Kiriko・muscle-chara）の形式のファイルも読める
{
  assert.equal(M.newProject().format, "web2d-rig-project");
  for (const f of ["kiriko-project", "muscle-chara-tool"]) assert.ok(M.PROJECT_FORMATS.includes(f));
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 100, h: 100 }; p.images.push(im);
  const part = M.makePart(p, im, [[10, 10], [60, 10], [60, 60], [10, 60]], "a"); p.parts.push(part);
  const js = JSON.parse(JSON.stringify(exportJson(p, { [part.id]: { path: "parts/a.png", origin: [8, 8], w: 54, h: 54 } }, { scale: 1, fps: 30 })));
  assert.equal(js.format, "web2d-rig-export"); assert.equal(js.generator.name, "Web2D Rig");
  for (const f of ["kiriko-export", "muscle-chara-export"]) {
    const q = projectFromExport({ ...js, format: f }, () => new Uint8Array([137, 80, 78, 71]));
    assert.equal(q.parts.length, 1);
    assert.ok(new RigPlayer({ ...js, format: f }));
  }
  assert.throws(() => projectFromExport({ ...js, format: "other" }, () => new Uint8Array()));
}
// 1つの時刻の全部のキーを写す・貼る（骨・パラメータ・部品・変形、緩急も。キーの無い対象は変えない）
{
  const c = { tracks: { b1: { rot: [{ t: 0, v: 0 }, { t: 0.5, v: 1, ease: "in" }], x: [{ t: 0.2, v: 3 }] } }, params: { p1: [{ t: 0.5, v: 0.7 }] },
    parts: { a: { opacity: [{ t: 0.5, v: 0.3 }], z: [{ t: 0, v: 1 }] } }, deforms: { "part:a": [{ t: 0.5, v: [[1, 2]] }] } };
  const d = M.copyFrameKeys(c, 0.5);
  assert.equal(d.count, 4);
  assert.deepEqual(d.bones, { b1: { rot: { v: 1, ease: "in" } } });
  const c2 = { tracks: { b1: { rot: [{ t: 0.8, v: 9, ease: "out" }] } } };
  assert.equal(M.pasteFrameKeys(c2, d, 0.8), 4);
  assert.deepEqual(c2.tracks.b1.rot, [{ t: 0.8, v: 1, ease: "in" }]);
  assert.deepEqual(c2.params.p1, [{ t: 0.8, v: 0.7 }]); assert.deepEqual(c2.parts.a.opacity, [{ t: 0.8, v: 0.3 }]);
  c2.deforms["part:a"][0].v[0][0] = 99; assert.equal(c.deforms["part:a"][0].v[0][0], 1, "写したものは元と別のオブジェクト");
  M.pasteFrameKeys(c, d, 0); assert.deepEqual(c.tracks.b1.rot.map((k) => k.t), [0, 0.5]); assert.equal(c.tracks.b1.x.length, 1);
  assert.deepEqual(c.parts.a.z, [{ t: 0, v: 1 }]);
  assert.equal(M.copyFrameKeys(c, 0.33).count, 0);
}
// キーを減らす: 毎コマのなめらかなキー → 少ないキーで、骨の先のずれが許す量以内。緩急のあるチャンネルは変えない
for (const together of [false, true]) {
  const p = M.newProject();
  const b1 = { id: "b1", name: "a", parent: null, x: 0, y: 0, rot: 0, length: 100 }, b2 = { id: "b2", name: "b", parent: "b1", x: 100, y: 0, rot: 0, length: 100 };
  p.bones.push(b1, b2);
  const c = M.newClip("c"); c.length = 2; p.clips.push(c);
  for (let i = 0; i <= 60; i++) { const t = i / 30; M.setKey(c, "b1", "rot", t, 0.4 * Math.sin(Math.PI * t)); M.setKey(c, "b2", "rot", t, 0.3 * Math.sin(2 * Math.PI * t)); }
  c.tracks.b2.x = [{ t: 0, v: 0 }, { t: 0.5, v: 5, ease: "in" }, { t: 1, v: 0 }, { t: 1.5, v: 1 }];
  const tip = (cl, t) => { const W = M.poseWorld(p, M.clipPoseKeys(p, cl, t)); return [W.b2[0] * 100 + W.b2[4], W.b2[1] * 100 + W.b2[5]]; };
  const orig = JSON.parse(JSON.stringify(c)), r = M.simplifyClip(p, c, { tol: 1, together });
  assert.ok(r.after < r.before / 3, `${r.before} → ${r.after}`);
  assert.equal(c.tracks.b2.x.length, 4, "緩急のあるチャンネルは変えない");
  let e = 0; for (let i = 0; i <= 200; i++) { const t = i / 100, a = tip(orig, t), b = tip(c, t); e = Math.max(e, Math.hypot(a[0] - b[0], a[1] - b[1])); }
  assert.ok(e <= 1.01, "ずれ " + e);
  if (together) assert.deepEqual(c.tracks.b1.rot.map((k) => k.t), c.tracks.b2.rot.map((k) => k.t), "同じ時刻に残る");
}
// まとめて・やわらかく動かす: 選んだ点は 1、半径の外は 0、間は距離で弱まる。四角で選ぶ
{
  const pts = [[0, 0], [10, 0], [20, 0], [40, 0], [100, 0]];
  const f = M.softFactors(pts, [0, 1], 40);
  assert.deepEqual([f[0], f[1]], [1, 1]); assert.ok(Math.abs(f[2] - (0.5 + 0.5 * Math.cos(Math.PI / 4))) < 1e-9, f[2]); assert.equal(f[4], 0); assert.ok(f[3] > 0 && f[3] < f[2]);
  assert.deepEqual(M.softFactors(pts, [2], 0), [0, 0, 1, 0, 0]);
  assert.deepEqual(M.pointsInRect(pts, [35, -1], [5, 1]), [1, 2]);
}
console.log("ok");
// グルー: 休みでは変わらず、動くと組の2点が休みの位置関係のまま動く。weight 0 は B が A に付いていく。書き出しの再生でも同じ
{
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 300, h: 300 }; p.images.push(im);
  const a = M.makePart(p, im, [[0, 0], [100, 0], [100, 100], [0, 100]], "upper"); p.parts.push(a);
  const b = M.makePart(p, im, [[0, 100], [100, 100], [100, 200], [0, 200]], "lower"); p.parts.push(b);
  p.bones.push({ id: "r", name: "root", parent: null, x: 50, y: 0, rot: Math.PI / 2, length: 100 });
  p.bones.push({ id: "k", name: "knee", parent: "r", x: 50, y: 100, rot: Math.PI / 2, length: 100 });
  a.weights = { r: a.mesh.verts.map(() => 1) }; a.weightMode = "manual";
  b.weights = { k: b.mesh.verts.map(() => 1) }; b.weightMode = "manual";
  const g = M.newGlue(p, a, b, { radius: 6, spread: 0 });
  assert.ok(g.pairs.length >= 2, "継ぎ目の組ができる");
  const rest = M.posedVerts(p, M.skinMatrices(p, {}).S);
  const RA = M.restVerts(a), RB = M.restVerts(b);
  rest[a.id].forEach((v, i) => assert.ok(Math.hypot(v[0] - RA[i][0], v[1] - RA[i][1]) < 1e-9, "休みでは変わらない"));
  const pose = { k: { rot: 0.6, x: 30 } }, S = M.skinMatrices(p, pose).S;
  const plain = { [a.id]: M.skinnedVerts(p, a, S), [b.id]: M.skinnedVerts(p, b, S) };
  for (const w of [0, 0.5, 1]) {
    g.weight = w;
    const V = M.posedVerts(p, S);
    for (const [i, j] of g.pairs) {
      const d = [V[b.id][j][0] - V[a.id][i][0], V[b.id][j][1] - V[a.id][i][1]], r = [RB[j][0] - RA[i][0], RB[j][1] - RA[i][1]];
      assert.ok(Math.hypot(d[0] - r[0], d[1] - r[1]) < 1e-9, "組の2点は休みの位置関係");
      const q = (1 - w) * plain[a.id][i][0] + w * plain[b.id][j][0];
      assert.ok(Math.abs(V[a.id][i][0] + w * r[0] - q) < 1e-9, "q = (1−w)A + wB");
    }
    if (w === 0) for (const [i] of g.pairs) assert.ok(Math.hypot(V[a.id][i][0] - plain[a.id][i][0], V[a.id][i][1] - plain[a.id][i][1]) < 1e-9, "weight 0 なら A は動かない");
  }
  // 組にない頂点は変わらない
  const V = M.posedVerts(p, S), inA = new Set(g.pairs.map((x) => x[0]));
  plain[a.id].forEach((v, i) => { if (!inA.has(i)) assert.deepEqual(V[a.id][i], v); });
  // spread: 近い頂点ほど組の頂点に近い動き、spread より遠い頂点は変わらない
  g.spread = 40; g.weight = 0.5;
  const Vs = M.posedVerts(p, S), mv = (k) => Math.hypot(Vs[a.id][k][0] - plain[a.id][k][0], Vs[a.id][k][1] - plain[a.id][k][1]);
  const near = RA.map((r, k) => [k, Math.min(...g.pairs.map(([i]) => Math.hypot(r[0] - RA[i][0], r[1] - RA[i][1])))]).filter(([k]) => !inA.has(k));
  const far = near.filter(([, d]) => d >= 40), mid = near.filter(([, d]) => d > 0 && d < 40);
  assert.ok(far.length && mid.length);
  for (const [k] of far) assert.ok(mv(k) < 1e-9, "spread より遠い頂点は動かない");
  assert.ok(mid.some(([k]) => mv(k) > 0.5), "近い頂点は動く");
  const restS = M.posedVerts(p, M.skinMatrices(p, {}).S);
  restS[a.id].forEach((v, i) => assert.ok(Math.hypot(v[0] - RA[i][0], v[1] - RA[i][1]) < 1e-9, "spread があっても休みでは変わらない"));
  // 書き出し → 再生の見本・組み立て直しでも同じ
  const c = M.newClip("bend"); p.clips.push(c); M.setKey(c, "k", "rot", 0, 0); M.setKey(c, "k", "rot", 0.5, 0.8); M.setKey(c, "k", "x", 0.5, 20);
  const tex = {};
  for (const part of p.parts) { const bb = M.bboxOf(part.mesh.verts); tex[part.id] = { path: `parts/${part.name}.png`, origin: [Math.floor(bb.minX) - 2, Math.floor(bb.minY) - 2], w: Math.ceil(bb.w) + 4, h: Math.ceil(bb.h) + 4 }; }
  const js = JSON.parse(JSON.stringify(exportJson(p, tex, { scale: 0.5, fps: 30 })));
  assert.equal(js.glues.length, 1); assert.ok(js.fields["glues[]"] && js.algorithm.steps.some((x) => x.startsWith("10b.")) && js.glues[0].summary);
  const pl = new RigPlayer(js), fr = pl.frame("bend", 0.5), Sk = M.skinMatrices(p, M.clipPose(p, c, 0.5)).S, W = M.posedVerts(p, Sk, M.paramValues(p, c, 0.5), { clip: c, t: 0.5 });
  let md = 0;
  for (const part of p.parts) { const got = fr.parts.find((x) => x.name === part.name); W[part.id].forEach((v, k) => (md = Math.max(md, Math.hypot(v[0] * 0.5 - got.verts[k][0], v[1] * 0.5 - got.verts[k][1])))); }
  assert.ok(md < 0.01, `再生の見本とのずれ ${md}`);
  const q = projectFromExport(js, () => new Uint8Array([137, 80, 78, 71]));
  assert.equal(q.glues.length, 1); assert.deepEqual(q.glues[0].pairs, g.pairs);
  // 部品を消すとグルーも消える
  p.parts = p.parts.filter((x) => x !== b); M.cleanGlues(p); assert.equal(p.glues.length, 0);
}
console.log("glue ok");
// クリッピングマスク: 書き出し（clip・fields・algorithm・summary）、再生の見本の frame、組み立て直し、消した部品の整理
{
  const p = M.newProject(); const im = { id: "i1", name: "x", src: "", w: 300, h: 300 }; p.images.push(im);
  const eye = M.makePart(p, im, [[0, 0], [100, 0], [100, 50], [0, 50]], "白目"); p.parts.push(eye);
  const iris = M.makePart(p, im, [[30, 0], [70, 0], [70, 60], [30, 60]], "黒目"); p.parts.push(iris);
  iris.clip = { masks: [eye.id], invert: true };
  assert.deepEqual(M.clipMasks(p, iris), [eye]); assert.equal(M.clipMasks(p, eye), null);
  const tex = {};
  for (const part of p.parts) { const bb = M.bboxOf(part.mesh.verts); tex[part.id] = { path: `parts/${part.name}.png`, origin: [Math.floor(bb.minX) - 2, Math.floor(bb.minY) - 2], w: Math.ceil(bb.w) + 4, h: Math.ceil(bb.h) + 4 }; }
  p.clips.push(M.newClip("a"));
  const js = JSON.parse(JSON.stringify(exportJson(p, tex, { scale: 1, fps: 30 })));
  const ji = js.parts.find((x) => x.name === "黒目");
  assert.deepEqual(ji.clip, { masks: ["白目"], invert: true }); assert.equal(js.parts.find((x) => x.name === "白目").clip, null);
  assert.ok(js.fields["parts[].clip"] && js.algorithm.steps.some((x) => x.startsWith("14b.")) && /クリッピングマスク/.test(ji.summary));
  assert.deepEqual(new RigPlayer(js).frame("a", 0).parts.find((x) => x.name === "黒目").clip, { masks: ["白目"], invert: true });
  const q = projectFromExport(js, () => new Uint8Array([137, 80, 78, 71]));
  const qi = q.parts.find((x) => x.name === "黒目"), qe = q.parts.find((x) => x.name === "白目");
  assert.deepEqual(qi.clip, { masks: [qe.id], invert: true });
  p.parts = p.parts.filter((x) => x !== eye); M.cleanClips(p); assert.equal(iris.clip, undefined);
}
console.log("clip ok");
