// 横向きに歩く少女の部品の決まり（ファイル名 → 部品の名前・描く順）と、仮の四角い部品を作る道具。
// 部品の PNG は「全部同じ大きさの画像で、キャラの位置に描いたレイヤー」（PSD のレイヤーを1枚ずつ書き出した形）を基本にする。
// 切り抜いた小さな PNG の場合は placement.json に {"ファイル名(拡張子なし)": [左上 x, 左上 y]} を書くと、その位置に置く。
// キャラは右を向いている前提（左向きなら build_walk.mjs に --facing left）。
import { deflateSync } from "node:zlib";

// 描く順は配列の順（先が奥）。key はファイル名（key.png）。
export const PARTS = [
  { key: "ponytail", name: "ポニーテール" },
  { key: "arm_far_upper", name: "奥の上腕" }, { key: "arm_far_fore", name: "奥の前腕" }, { key: "arm_far_hand", name: "奥の手" },
  { key: "hair_back", name: "後ろ髪" },
  { key: "leg_far_thigh", name: "奥の腿" }, { key: "leg_far_shin", name: "奥のすね" }, { key: "leg_far_foot", name: "奥の足" },
  { key: "leg_near_thigh", name: "手前の腿" }, { key: "leg_near_shin", name: "手前のすね" }, { key: "leg_near_foot", name: "手前の足" },
  { key: "skirt", name: "スカート" },
  { key: "head", name: "頭" },
  // 胴は頭より前に描く: 首は頭の絵と一体で、首の根元をパーカーの襟元の内側に差し込む（つなぎ目は襟に隠れる）
  { key: "torso", name: "胴" },
  { key: "eye_open", name: "開いた目" }, { key: "eye_closed", name: "閉じた目" },
  { key: "ribbon", name: "リボン" },
  { key: "arm_near_upper", name: "手前の上腕" }, { key: "arm_near_fore", name: "手前の前腕" }, { key: "arm_near_hand", name: "手前の手" },
];

// 腕・脚は「1本を1枚の絵」にもできる（つなぎ目を作らず、3本の骨のウェイトで曲げる）。
// leg_near.png があれば leg_near_thigh / shin / foot の代わりに使う（腕も同じ）。
export const LIMBS = {
  arm_far: { name: "奥の腕", segs: ["arm_far_upper", "arm_far_fore", "arm_far_hand"] },
  leg_far: { name: "奥の脚", segs: ["leg_far_thigh", "leg_far_shin", "leg_far_foot"] },
  leg_near: { name: "手前の脚", segs: ["leg_near_thigh", "leg_near_shin", "leg_near_foot"] },
  arm_near: { name: "手前の腕", segs: ["arm_near_upper", "arm_near_fore", "arm_near_hand"] },
};
// 使う部品の一覧（描く順）: has(key) はその PNG があるか
export function partList(has) {
  const out = [];
  for (const p of PARTS) {
    const limb = Object.entries(LIMBS).find(([, l]) => l.segs.includes(p.key));
    if (limb && has(limb[0])) { if (limb[1].segs[0] === p.key) out.push({ key: limb[0], name: limb[1].name, single: true }); continue; }
    out.push(p);
  }
  return out;
}

// ---- PNG を書く（依存なし） ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function png(w, h, rgba) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, "latin1"); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ---- 仮の部品（右向き、600×900 の画像に四角と丸） ----
// 関節の所は隣の部品と重なるように描く（隠れる側まで描いた部品と同じ形）。
const C = { skin: [245, 214, 190], hair: [120, 78, 50], top: [240, 240, 235], skirt: [60, 110, 160], leg: [70, 60, 90], shoe: [110, 60, 40], eye: [40, 30, 30], ribbon: [220, 60, 90] };
const SHAPES = {
  // [形, x0, y0, x1, y1, 色, 奥なら暗く]
  ponytail: ["round", 205, 110, 255, 300, C.hair],
  hair_back: ["round", 240, 70, 345, 260, C.hair],
  head: ["round", 245, 60, 365, 200, C.skin],
  eye_open: ["round", 330, 120, 344, 140, C.eye],
  eye_closed: ["rect", 328, 131, 346, 135, C.eye],
  ribbon: ["round", 230, 70, 268, 100, C.ribbon],
  torso: ["rect", 262, 195, 338, 400, C.top],
  skirt: ["rect", 245, 370, 355, 500, C.skirt],
  arm_far_upper: ["rect", 284, 205, 312, 335, C.top, 1], arm_far_fore: ["rect", 286, 318, 310, 440, C.skin, 1], arm_far_hand: ["round", 283, 425, 313, 475, C.skin, 1],
  arm_near_upper: ["rect", 284, 205, 312, 335, C.top], arm_near_fore: ["rect", 286, 318, 310, 440, C.skin], arm_near_hand: ["round", 283, 425, 313, 475, C.skin],
  leg_far_thigh: ["rect", 282, 405, 318, 610, C.leg, 1], leg_far_shin: ["rect", 285, 590, 315, 790, C.leg, 1], leg_far_foot: ["rect", 280, 772, 350, 800, C.shoe, 1],
  leg_near_thigh: ["rect", 282, 405, 318, 610, C.leg], leg_near_shin: ["rect", 285, 590, 315, 790, C.leg], leg_near_foot: ["rect", 280, 772, 350, 800, C.shoe],
};
export function dummyParts(w = 600, h = 900, single = false) {
  const out = {};
  if (single) for (const [limb, { segs }] of Object.entries(LIMBS)) {
    // 3つの形を1つの塊にして、外側だけに輪郭を描く（つなぎ目の線は無い）
    const mask = new Uint8Array(w * h), far = SHAPES[segs[0]][6];
    const col = {};
    for (const k of segs) { const [kind, x0, y0, x1, y1, c] = SHAPES[k], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (kind === "rect" || ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1) { mask[y * w + x] = 1; col[y * w + x] = c; } }
    const a = new Uint8Array(w * h * 4);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; if (!mask[i]) continue;
      let edge = false; for (let dy = -2; dy <= 2 && !edge; dy++) for (let dx = -2; dx <= 2; dx++) if (!mask[i + dy * w + dx]) { edge = true; break; }
      const c = far ? col[i].map((v) => v * 0.72) : col[i];
      a.set(edge ? [35, 25, 25, 255] : [c[0], c[1], c[2], 255], i * 4);
    }
    out[limb] = png(w, h, a);
  }
  for (const { key } of PARTS) {
    if (single && Object.values(LIMBS).some((l) => l.segs.includes(key))) continue;
    const [kind, x0, y0, x1, y1, col, far] = SHAPES[key], a = new Uint8Array(w * h * 4);
    const c = far ? col.map((v) => v * 0.72) : col, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const inside = kind === "rect" || ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;
      if (!inside) continue;
      const edge = kind === "rect" ? x < x0 + 2 || x >= x1 - 2 || y < y0 + 2 || y >= y1 - 2 : ((x + 0.5 - cx) / (rx - 2)) ** 2 + ((y + 0.5 - cy) / (ry - 2)) ** 2 > 1;
      a.set(edge ? [35, 25, 25, 255] : [c[0], c[1], c[2], 255], (y * w + x) * 4);
    }
    out[key] = png(w, h, a);
  }
  return out;
}
