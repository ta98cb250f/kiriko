// 検査用の見本のプロジェクト: 縞模様の PNG（node で作る）から胴・腕・脚の部品、骨、アニメを組み立てる。
// 骨のキー・緩急・格子と形・アニメの中の変形・不透明度・描く順・揺れ物・グルー・クリッピングマスクをすべて使う。
import { deflateSync } from "node:zlib";
import * as M from "../web/js/model.js";

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(w, h, rgba) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// 透明の地に、長方形の部品を3つ（縞と濃い輪郭つき）
const RECTS = { torso: [110, 40, 190, 220, [200, 80, 60]], arm: [20, 250, 200, 290, [60, 120, 210]], leg: [220, 40, 260, 260, [70, 170, 90]] };
export function samplePng() {
  const w = 300, h = 320, a = new Uint8Array(w * h * 4);
  for (const [x0, y0, x1, y1, c] of Object.values(RECTS))
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4, edge = x < x0 + 3 || x >= x1 - 3 || y < y0 + 3 || y >= y1 - 3, s = ((x + y) >> 3) & 1 ? 1 : 0.7;
      a.set(edge ? [30, 20, 20, 255] : [c[0] * s, c[1] * s, c[2] * s, 255], i);
    }
  return { w, h, bytes: png(w, h, a) };
}

export function sampleProject() {
  const img = samplePng();
  const p = M.newProject(); p.name = "sample"; p.description = "検査用の見本（胴・腕・脚）";
  const im = { id: "i1", name: "sample.png", src: "data:image/png;base64," + img.bytes.toString("base64"), w: img.w, h: img.h };
  p.images.push(im);
  const rect = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const torso = M.makePart(p, im, rect(RECTS.torso), "胴"); p.parts.push(torso);
  const arm = M.makePart(p, im, rect(RECTS.arm), "腕"); p.parts.push(arm);
  const leg = M.makePart(p, im, rect(RECTS.leg), "脚"); p.parts.push(leg);
  // 腕は胴の肩へ、脚は胴の下へ置く
  Object.assign(arm, { x: 185, y: 60, rot: 0 }); arm.pivot = [20, 270];
  Object.assign(leg, { x: 160, y: 220, rot: 0 }); leg.pivot = [240, 40];
  const bone = (id, parent, x, y, rot, length) => ({ id, name: id, parent, x, y, rot, length });
  p.bones.push(bone("root", null, 150, 220, -Math.PI / 2, 170), bone("upper", "root", 185, 60, 0, 90), bone("fore", "upper", 275, 60, 0, 90), bone("thigh", "root", 160, 220, Math.PI / 2, 220));
  p.bones.find((b) => b.id === "thigh").spring = { freq: 2.5, damping: 0.4, gravity: 300, mix: 1 };
  torso.bones = ["root"]; arm.bones = ["upper", "fore"]; leg.bones = ["root", "thigh"];
  for (const part of p.parts) M.autoWeights(p, part);
  M.ensureDeformData(p);
  const c = M.newClip("run"); p.clips.push(c);
  M.setKey(c, "root", "rot", 0, 0); M.setKey(c, "root", "rot", 0.5, 0.15); M.setKey(c, "root", "x", 0.3, 12);
  M.setKey(c, "upper", "rot", 0, -0.6); M.setKey(c, "upper", "rot", 0.5, 0.8);
  M.setKey(c, "fore", "rot", 0, 0.2); M.setKey(c, "fore", "rot", 0.4, 1.2); M.setKey(c, "fore", "sx", 0.6, 1.2);
  c.tracks.upper.rot[1].ease = "inout"; c.tracks.fore.rot[0].ease = [0.2, 0.9, 0.3, 1];
  // 格子と形（パラメータを時間で動かす）、腕のアニメの中の変形、不透明度、描く順
  const d = M.newDeformer(p, [torso], 4, 4); const q = M.newParam(p, "twist");
  const sh = M.editableShape(p, q, "deformer", d.id, 1); sh.offsets[5] = [30, -10]; sh.offsets[6] = [25, 5];
  M.setParamKey(c, q.id, 0, -1); M.setParamKey(c, q.id, 0.5, 1);
  M.setDeformKey(c, "part:" + arm.id, 0.2, arm.mesh.verts.map((_, i) => [(i % 5) * 2, 0]));
  M.setDeformKey(c, "part:" + arm.id, 0.7, arm.mesh.verts.map(() => [0, 0]));
  M.setPartKey(c, arm.id, "opacity", 0, 0.4); M.setPartKey(c, arm.id, "opacity", 0.5, 1);
  M.setPartKey(c, arm.id, "z", 0.6, -100);
  // グルー: 胴の下の縁と脚の上の縁（揺れ物の脚が離れても継ぎ目が開かない）
  M.newGlue(p, torso, leg, { radius: 12, weight: 0.3 });
  // クリッピングマスク: 脚の絵を横にした「帯」を胴に重ね、胴の形の内側だけに描く
  const band = M.makePart(p, im, rect(RECTS.leg), "帯"); p.parts.push(band);
  Object.assign(band, { x: 150, y: 130, rot: Math.PI / 2 + 0.3 }); band.pivot = [240, 150];
  band.bones = ["root"]; M.autoWeights(p, band); band.clip = { masks: [torso.id], invert: false };
  return p;
}
