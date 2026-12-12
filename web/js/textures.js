// 画像の読み込み（緑の背景を透明に）と、部品ごとのテクスチャ（輪郭で切り抜いた画素）
import { bboxOf, inflate } from "./model.js";

export function loadImageElement(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}

// もう透過している画像か（不透明でない画素が 0.5% 以上）。透過 PNG・WebP には緑抜きをしない
export function hasTransparency(img) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const a = g.getImageData(0, 0, w, h).data;
  let n = 0;
  for (let i = 3; i < a.length; i += 4) if (a[i] < 250) n++;
  return n >= (w * h) * 0.005;
}

// #00FF00 に近い画素を透明にし、縁の緑のにじみを抑える
export function chromaKey(img, tol = 110) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    const r = a[i], gg = a[i + 1], b = a[i + 2];
    const k = gg - Math.max(r, b); // 緑の強さ
    if (k <= 0) continue;
    const dist = Math.hypot(r, 255 - gg, b);
    if (dist < tol) a[i + 3] = 0;
    else if (dist < tol * 1.8) a[i + 3] = Math.min(a[i + 3], Math.round((255 * (dist - tol)) / (tol * 0.8)));
    a[i + 1] = Math.max(r, b) + Math.min(k, 0); // 緑のにじみを消す
  }
  g.putImageData(d, 0, 0);
  return c;
}

// images の src（dataURL）から描画用の canvas を作る（キャッシュ）
export class ImageCache {
  constructor() { this.map = new Map(); }
  async ensure(image) {
    const e = this.map.get(image.id);
    if (e && e.src === image.src) return e.canvas;
    const im = await loadImageElement(image.src);
    const c = document.createElement("canvas");
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    c.getContext("2d", { willReadFrequently: true }).drawImage(im, 0, 0);
    this.map.set(image.id, { src: image.src, canvas: c });
    return c;
  }
  get(id) { const e = this.map.get(id); return e && e.canvas; }
}

// 部品のテクスチャ: メッシュの範囲を切り出し、輪郭の外を透明にする
export function partTexture(part, imgCanvas) {
  const bb = bboxOf(part.mesh.verts.concat(part.outline));
  const x0 = Math.floor(bb.minX) - 2, y0 = Math.floor(bb.minY) - 2;
  const w = Math.max(1, Math.ceil(bb.maxX) + 2 - x0), h = Math.max(1, Math.ceil(bb.maxY) + 2 - y0);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.save();
  g.beginPath();
  inflate(part.outline, 0.5).forEach(([x, y], i) => (i ? g.lineTo(x - x0, y - y0) : g.moveTo(x - x0, y - y0)));
  g.closePath();
  g.clip();
  g.drawImage(imgCanvas, -x0, -y0);
  g.restore();
  return { canvas: c, origin: [x0, y0], w, h };
}

export function canvasToPngBytes(canvas) {
  return new Promise((res) => canvas.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), "image/png"));
}

export function fileToDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
}
