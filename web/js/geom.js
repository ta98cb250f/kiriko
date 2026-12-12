// 幾何の道具: 多角形・三角分割（Delaunay）・行列（2x3 アフィン）

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function polygonArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distToPolygonEdge(p, poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

// 輪郭を一定の間隔で打ち直す（元の頂点は残す）
export function resampleOutline(poly, step) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.round(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

// Bowyer-Watson の Delaunay 三角分割。戻り値は頂点番号の三つ組の配列
export function delaunay(pts) {
  const n = pts.length;
  if (n < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const d = Math.max(maxX - minX, maxY - minY) * 20 + 1, cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const P = pts.map((p) => [p[0], p[1]]);
  P.push([cx - d, cy - d], [cx + d, cy - d], [cx, cy + d]);
  const circ = (t) => {
    const [ax, ay] = P[t[0]], [bx, by] = P[t[1]], [qx, qy] = P[t[2]];
    const D = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by));
    if (Math.abs(D) < 1e-12) return { x: 0, y: 0, r2: Infinity };
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = qx * qx + qy * qy;
    const ux = (a2 * (by - qy) + b2 * (qy - ay) + c2 * (ay - by)) / D;
    const uy = (a2 * (qx - bx) + b2 * (ax - qx) + c2 * (bx - ax)) / D;
    return { x: ux, y: uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2 };
  };
  let tris = [[n, n + 1, n + 2]].map((t) => ({ v: t, c: circ(t) }));
  for (let i = 0; i < n; i++) {
    const [px, py] = P[i];
    const bad = [], keep = [];
    for (const t of tris) ((px - t.c.x) ** 2 + (py - t.c.y) ** 2 < t.c.r2 * (1 + 1e-9) ? bad : keep).push(t);
    const edges = new Map();
    for (const t of bad) for (let k = 0; k < 3; k++) {
      const a = t.v[k], b = t.v[(k + 1) % 3];
      const key = a < b ? a + "," + b : b + "," + a;
      edges.set(key, edges.has(key) ? null : [a, b]);
    }
    tris = keep;
    for (const e of edges.values()) if (e) { const v = [e[0], e[1], i]; tris.push({ v, c: circ(v) }); }
  }
  return tris.filter((t) => t.v.every((k) => k < n)).map((t) => t.v);
}

// 輪郭（多角形）から内部の点を足して三角メッシュを作る。
// 戻り値 {verts, tris, nOutline}: verts の先頭 nOutline 個が輪郭
export function meshFromOutline(outline, step) {
  const ring = resampleOutline(outline, step);
  const verts = ring.slice();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const h = step * Math.sqrt(3) / 2;
  for (let y = minY + h / 2, row = 0; y < maxY; y += h, row++) {
    for (let x = minX + (row % 2 ? step / 2 : 0); x < maxX; x += step) {
      const p = [x, y];
      if (pointInPolygon(p, ring) && distToPolygonEdge(p, ring) > step * 0.45) verts.push(p);
    }
  }
  return { verts, tris: triangulateInside(verts, ring), nOutline: ring.length };
}

// 頂点を Delaunay で結び、輪郭の外の三角形を捨てる
export function triangulateInside(verts, outline) {
  const tris = delaunay(verts);
  return tris.filter(([a, b, c]) => {
    const A = verts[a], B = verts[b], C = verts[c];
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
    if (Math.abs(area) < 1e-6) return false;
    const m = [(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3];
    if (!pointInPolygon(m, outline)) return false;
    // 辺の中点も中にあること（凹んだ所をまたぐ三角形を捨てる）
    for (const [p, q] of [[A, B], [B, C], [C, A]]) {
      const e = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      if (!pointInPolygon(e, outline) && distToPolygonEdge(e, outline) > 0.5) return false;
    }
    return true;
  }).map(([a, b, c]) => {
    const A = verts[a], B = verts[b], C = verts[c];
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
    return area < 0 ? [a, c, b] : [a, b, c]; // 向きをそろえる
  });
}

// 2x3 アフィン行列 [a, b, c, d, tx, ty]: x' = a x + c y + tx, y' = b x + d y + ty（Godot の Transform2D と同じ並び）
export const IDENT = [1, 0, 0, 1, 0, 0];
export function mat(rot, x, y, sx = 1, sy = 1) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [c * sx, s * sx, -s * sy, c * sy, x, y];
}
export function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function inv(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
export const apply = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const matAngle = (m) => Math.atan2(m[1], m[0]);
