// 不透明な画素のつながり（クリックした所）から輪郭の多角形を作る
// mask: Uint8Array(w*h) 1=中。外周をムーア近傍でたどり、Douglas-Peucker で間引く

export function componentMask(alpha, w, h, sx, sy, thr = 16) {
  const m = new Uint8Array(w * h);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || alpha[sy * w + sx] <= thr) return null;
  const st = [sy * w + sx];
  m[sy * w + sx] = 1;
  while (st.length) {
    const i = st.pop(), x = i % w, y = (i - x) / w;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
      const j = Y * w + X;
      if (!m[j] && alpha[j] > thr) { m[j] = 1; st.push(j); }
    }
  }
  return m;
}

// 穴を無視して外周だけをたどる（画素の角の座標で返す）
export function traceOutline(m, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;
  let sx = -1, sy = -1;
  outer: for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { sx = x; sy = y; break outer; }
  if (sx < 0) return [];
  // 画素の縁をたどる（中を右手に見て時計回り）。頂点 (x,y) は画素の左上の角。向き 0:右 1:下 2:左 3:上
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const pts = [];
  let x = sx, y = sy, dir = 0, guard = 0;
  do {
    pts.push([x, y]);
    let moved = false;
    for (const turn of [3, 0, 1]) {
      const d = (dir + turn) % 4;
      let right, left;
      if (d === 0) { right = at(x, y); left = at(x, y - 1); }
      else if (d === 1) { right = at(x - 1, y); left = at(x, y); }
      else if (d === 2) { right = at(x - 1, y - 1); left = at(x - 1, y); }
      else { right = at(x, y - 1); left = at(x - 1, y - 1); }
      if (right && !left) { x += DX[d]; y += DY[d]; dir = d; moved = true; break; }
    }
    if (!moved || ++guard > (w + 1) * (h + 1) * 4) break;
  } while (!(x === sx && y === sy && dir === 3));
  return pts;
}

export function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  // 閉じた線: いちばん遠い2点で2つに分けて開いた線として間引く
  let a = 0, b = 0, best = -1;
  for (let i = 0; i < pts.length; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
    if (d > best) { best = d; b = i; }
  }
  const dp = (P) => {
    if (P.length < 3) return P;
    const [p, q] = [P[0], P[P.length - 1]];
    const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1;
    let im = -1, dm = -1;
    for (let i = 1; i < P.length - 1; i++) {
      const d = Math.abs((P[i][0] - p[0]) * dy - (P[i][1] - p[1]) * dx) / l;
      if (d > dm) { dm = d; im = i; }
    }
    if (dm <= tol) return [p, q];
    const L = dp(P.slice(0, im + 1)), R = dp(P.slice(im));
    return L.slice(0, -1).concat(R);
  };
  const A = dp(pts.slice(a, b + 1)), B = dp(pts.slice(b).concat([pts[0]]));
  return A.slice(0, -1).concat(B.slice(0, -1));
}

export function outlineAt(canvas, x, y, tol = 1.5) {
  const w = canvas.width, h = canvas.height;
  const d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) alpha[i] = d[i * 4 + 3];
  const m = componentMask(alpha, w, h, Math.floor(x), Math.floor(y));
  if (!m) return null;
  return simplify(traceOutline(m, w, h), tol);
}

// 画像全体の不透明な画素を囲む輪郭（PSD のレイヤーを1つの部品にするとき）。
// 離れた塊があれば、1つにつながるまで膨らませてから外周をとる。つながらなければ外接矩形
export function outlineOfAlpha(alpha, w, h, thr = 16, tol = 1.2) {
  let m = new Uint8Array(w * h), total = 0;
  for (let i = 0; i < w * h; i++) if (alpha[i] > thr) { m[i] = 255; total++; }
  if (!total) return null;
  for (let r = 0; r <= 32; r += 4) {
    const mm = r ? dilate(m, w, h, r) : m;
    let seed = -1;
    for (let i = 0; i < w * h; i++) if (mm[i]) { seed = i; break; }
    const comp = componentMask(mm, w, h, seed % w, (seed / w) | 0, 0);
    let covered = 0;
    for (let i = 0; i < w * h; i++) if (comp[i] && m[i]) covered++;
    if (covered >= total * 0.999) return simplify(traceOutline(comp, w, h), tol);
  }
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let i = 0; i < w * h; i++) if (m[i]) { const x = i % w, y = (i / w) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

// 正方形で r 画素ふくらませる（横→縦の2回で）
function dilate(m, w, h, r) {
  const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { let last = -1e9; for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; if (x - last <= r) a[y * w + x] = 255; } last = 1e9; for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; if (last - x <= r) a[y * w + x] = 255; } }
  for (let x = 0; x < w; x++) { let last = -1e9; for (let y = 0; y < h; y++) { if (a[y * w + x]) last = y; if (y - last <= r) b[y * w + x] = 255; } last = 1e9; for (let y = h - 1; y >= 0; y--) { if (a[y * w + x]) last = y; if (last - y <= r) b[y * w + x] = 255; } }
  return b;
}
