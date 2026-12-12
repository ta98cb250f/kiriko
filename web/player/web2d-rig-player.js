// Web2D Rig の書き出し（character.json と parts/*.png）だけを読んで、キャラクターを動かして描く最小の再生プログラム。
// ツールのコードは使わない（他のエンジンへ移すときの見本と、書き出しが過不足ないことの検査を兼ねる）。
// 計算の決まりは character.json の fields と FORMAT.md に書いたもの:
//   1) 骨: 休みの姿勢 + キーの補間（なめらか＝不等間隔 Catmull-Rom / 直線 / キーごとの curve）。揺れ物（spring）の骨は baked の値
//   2) 部品の頂点: 休みの頂点 → 格子デフォーマー（Catmull-Rom 双3次）→ 頂点の形 → スキニング → グルー（継ぎ目の頂点をつなぐ）
//   3) 表示・描く順は段階的、不透明度は補間して 0〜1 に収める
//   4) クリッピングマスク（parts[].clip）: マスクの部品（見えているもの）を別の面に描き、そのアルファを掛けて描く
// 使い方: const pl = new RigPlayer(json); pl.frame("run", 0.25) → { parts: [{ name, verts, uvs, triangles, opacity }]（描く順） }

const EASE = { in: [0.42, 0, 1, 1], out: [0, 0, 0.58, 1], inout: [0.42, 0, 0.58, 1] };

// 3次ベジェ (0,0)-(x1,y1)-(x2,y2)-(1,1) の x=u のときの y（x を二分法で解く）
export function bezier([x1, y1, x2, y2], u) {
  const bx = (s) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
  const by = (s) => 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
  let lo = 0, hi = 1, s = u;
  for (let i = 0; i < 40; i++) { s = (lo + hi) / 2; if (bx(s) < u) lo = s; else hi = s; }
  return by(s);
}

// キーの列（{time, value, curve?}）の時刻 t の値。anim: {length, loop, interpolation}
export function evalKeys(keys, t, anim, def) {
  if (!keys || !keys.length) return def;
  const K = keys.slice().sort((a, b) => a.time - b.time), n = K.length, L = anim.length;
  if (n === 1) return K[0].value;
  let i = -1;
  for (let k = 0; k < n; k++) if (K[k].time <= t) i = k;
  let k0, k1, t0, t1;
  if (i === -1 || i === n - 1) {
    if (!anim.loop) return i === -1 ? K[0].value : K[n - 1].value;
    k0 = n - 1; k1 = 0; t0 = K[n - 1].time; t1 = K[0].time + L;
    if (i === -1) t += L;
  } else { k0 = i; k1 = i + 1; t0 = K[k0].time; t1 = K[k1].time; }
  const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
  const p1 = K[k0].value, p2 = K[k1].value, c = K[k0].curve;
  if (c === "step") return p1;
  if (c === "linear") return p1 + (p2 - p1) * u;
  if (Array.isArray(c)) return p1 + (p2 - p1) * bezier(c, u);
  if (EASE[c]) return p1 + (p2 - p1) * bezier(EASE[c], u);
  if (anim.interpolation === "linear") return p1 + (p2 - p1) * u;
  // 不等間隔の Catmull-Rom（Hermite）。ループなら前後のキーを回り込み、ループでなければ端は平ら
  const at = (k) => {
    if (anim.loop) { const m = ((k % n) + n) % n; return { v: K[m].value, t: K[m].time + Math.floor(k / n) * L }; }
    const m = Math.max(0, Math.min(n - 1, k));
    return { v: K[m].value, t: K[m].time + (k - m) * 1e-3 };
  };
  const base = k0 === n - 1 && k1 === 0 ? n - 1 : k0;
  const a = at(base - 1), b = { v: p1, t: t0 }, cc = { v: p2, t: t1 }, d = at(base + 2);
  if (!anim.loop) { if (base === 0) a.v = b.v; if (base + 1 >= n - 1) d.v = cc.v; }
  const dt = cc.t - b.t;
  const m1 = b.t - a.t > 1e-9 ? ((cc.v - a.v) / (cc.t - a.t)) * dt : 0;
  const m2 = d.t - cc.t > 1e-9 ? ((d.v - b.v) / (d.t - b.t)) * dt : 0;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
}

// 段階的なキー（表示・描く順）。最初のキーより前は最後のキーの値（ループの続き）
export function evalStep(keys, t, def) {
  if (!keys || !keys.length) return def;
  const K = keys.slice().sort((a, b) => a.time - b.time);
  let v = K[K.length - 1].value;
  for (const k of K) if (k.time <= t) v = k.value;
  return v;
}

// 変形キー（offsets の列）: 各キーの重みを「そのキーだけ 1 の列」を evalKeys で補間して求め、足し合わせる
function evalOffsets(keys, t, anim, n) {
  if (!keys || !keys.length) return null;
  const K = keys.slice().sort((a, b) => a.time - b.time), out = Array.from({ length: n }, () => [0, 0]);
  K.forEach((k, j) => {
    const w = evalKeys(K.map((q, i) => ({ time: q.time, value: i === j ? 1 : 0, curve: q.curve })), t, anim, 0);
    if (Math.abs(w) < 1e-9) return;
    for (let i = 0; i < n; i++) { const o = k.offsets[i] || [0, 0]; out[i][0] += w * o[0]; out[i][1] += w * o[1]; }
  });
  return out;
}

// 2x3 行列 [a, b, c, d, tx, ty]（x' = a x + c y + tx, y' = b x + d y + ty）
const M = {
  trs: (r, x, y, sx = 1) => { const c = Math.cos(r), s = Math.sin(r); return [c * sx, s * sx, -s, c, x, y]; },
  mul: (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]],
  inv: (A) => { const d = A[0] * A[3] - A[1] * A[2]; return [A[3] / d, -A[1] / d, -A[2] / d, A[0] / d, (A[2] * A[5] - A[3] * A[4]) / d, (A[1] * A[4] - A[0] * A[5]) / d]; },
  apply: (A, p) => [A[0] * p[0] + A[2] * p[1] + A[4], A[1] * p[0] + A[3] * p[1] + A[5]],
};

// 格子の点のずれを Catmull-Rom の双3次で点 p へ配る（格子の外は端のずれ）
const CR = (t) => [(-t * t * t + 2 * t * t - t) / 2, (3 * t * t * t - 5 * t * t + 2) / 2, (-3 * t * t * t + 4 * t * t + t) / 2, (t * t * t - t * t) / 2];
export function latticeDisplace(d, offs, p) {
  const gu = Math.max(0, Math.min(d.cols - 1, ((p[0] - d.x) / d.width) * (d.cols - 1)));
  const gv = Math.max(0, Math.min(d.rows - 1, ((p[1] - d.y) / d.height) * (d.rows - 1)));
  const ci = Math.min(d.cols - 2, Math.floor(gu)), cj = Math.min(d.rows - 2, Math.floor(gv));
  const wu = CR(gu - ci), wv = CR(gv - cj);
  let x = 0, y = 0;
  for (let b = 0; b < 4; b++) {
    const j = Math.max(0, Math.min(d.rows - 1, cj - 1 + b));
    for (let a = 0; a < 4; a++) {
      const i = Math.max(0, Math.min(d.cols - 1, ci - 1 + a)), w = wu[a] * wv[b], o = offs[j * d.cols + i];
      x += w * o[0]; y += w * o[1];
    }
  }
  return [x, y];
}

export class RigPlayer {
  constructor(json) {
    if (!["web2d-rig-export", "kiriko-export", "muscle-chara-export"].includes(json.format)) throw new Error("Web2D Rig の character.json ではありません");
    this.j = json;
    this.bones = json.bones; // 親が先
    this.boneIdx = Object.fromEntries(json.bones.map((b, i) => [b.name, i]));
    // 休みの世界変換（親の世界 · ローカル）
    this.restW = [];
    for (const b of json.bones) {
      const L = M.trs(b.rotation, b.x, b.y);
      this.restW.push(b.parent ? M.mul(this.restW[this.boneIdx[b.parent]], L) : L);
    }
    this.restInv = this.restW.map(M.inv);
  }
  anim(name) { return this.j.animations.find((a) => a.name === name) || this.j.animations[0]; }

  // 骨の世界変換。spring の骨は baked（キーに入っていない揺れを含む）を直線で補間して使う
  boneWorld(a, t) {
    const W = [];
    // コマの間隔は baked.dt（= length / round(length × fps)）。古い書き出しで dt が無ければ times から求める
    const bt = a.baked && a.baked.times, dt = a.baked && (a.baked.dt || (bt.length > 1 ? a.length / (a.loop ? bt.length : bt.length - 1) : 1 / a.baked.fps));
    this.bones.forEach((b, i) => {
      const k = (a.keys.bones || {})[b.name] || {};
      let rot = b.rotation + evalKeys(k.rotation, t, a, 0), x = b.x + evalKeys(k.x, t, a, 0), y = b.y + evalKeys(k.y, t, a, 0), sx = evalKeys(k.scaleX, t, a, 1);
      if (b.spring && bt) {
        const B = a.baked.bones[b.name], n = bt.length, u = a.loop ? (((t % a.length) + a.length) % a.length) / dt : Math.max(0, Math.min(n - 1, t / dt));
        const i0 = a.loop ? Math.floor(u) % n : Math.min(n - 1, Math.floor(u)), i1 = a.loop ? (i0 + 1) % n : Math.min(n - 1, i0 + 1), f = u - Math.floor(u);
        const lerp = (arr) => arr[i0] + (arr[i1] - arr[i0]) * f;
        let r1 = B.rotation[i1]; while (r1 - B.rotation[i0] > Math.PI) r1 -= 2 * Math.PI; while (r1 - B.rotation[i0] < -Math.PI) r1 += 2 * Math.PI;
        rot = B.rotation[i0] + (r1 - B.rotation[i0]) * f; x = lerp(B.x); y = lerp(B.y); sx = lerp(B.scaleX);
      }
      const L = M.trs(rot, x, y, sx);
      W.push(b.parent ? M.mul(W[this.boneIdx[b.parent]], L) : L);
    });
    return W;
  }

  paramValues(a, t) {
    const v = {};
    for (const q of this.j.params || []) v[q.name] = Math.max(q.min, Math.min(q.max, evalKeys((a.keys.params || {})[q.name], t, a, q.default)));
    return v;
  }

  // 1つの対象（"deformer" の格子の点 / "part" の頂点）のずれ: パラメータごとの形の直線補間の和 + アニメの変形キー
  offsets(kind, name, n, values, a, t) {
    const out = Array.from({ length: n }, () => [0, 0]);
    let any = false;
    const ak = evalOffsets((a.keys.deforms || {})[`${kind}:${name}`], t, a, n);
    if (ak) { any = true; ak.forEach((o, i) => { out[i][0] += o[0]; out[i][1] += o[1]; }); }
    for (const q of this.j.params || []) {
      const list = (this.j.shapes || []).filter((s) => s.param === q.name && s.target === kind && s.name === name);
      if (!list.length) continue;
      any = true;
      const pts = list.map((s) => ({ v: s.value, o: s.offsets }));
      if (!pts.some((p) => Math.abs(p.v - q.default) < 1e-9)) pts.push({ v: q.default, o: null });
      pts.sort((x, y) => x.v - y.v);
      const x = values[q.name];
      let A = pts[0], B = pts[pts.length - 1];
      if (x <= A.v) B = A; else if (x >= B.v) A = B;
      else for (let k = 0; k < pts.length - 1; k++) if (x >= pts[k].v && x <= pts[k + 1].v) { A = pts[k]; B = pts[k + 1]; break; }
      const f = B.v > A.v ? (x - A.v) / (B.v - A.v) : 0;
      for (let i = 0; i < n; i++) { const p = (A.o && A.o[i]) || [0, 0], r = (B.o && B.o[i]) || [0, 0]; out[i][0] += p[0] + (r[0] - p[0]) * f; out[i][1] += p[1] + (r[1] - p[1]) * f; }
    }
    return any ? out : null;
  }

  // 時刻 t の全部の部品（描く順、見えるものだけ）
  frame(animName, t) {
    const a = this.anim(animName), W = this.boneWorld(a, t), values = this.paramValues(a, t);
    const S = W.map((w, i) => M.mul(w, this.restInv[i]));
    const out = [];
    for (const p of this.j.parts) {
      const k = (a.keys.parts || {})[p.name] || {};
      const visible = evalStep(k.visible, t, p.visible);
      const order = k.drawOrder && k.drawOrder.length ? evalStep(k.drawOrder, t, 0) - 0.5 : p.drawOrder;
      const opacity = Math.max(0, Math.min(1, evalKeys(k.opacity, t, a, p.opacity ?? 1)));
      let V = p.vertices.map((v) => v.slice());
      const d = p.deformer && (this.j.deformers || []).find((x) => x.name === p.deformer);
      if (d) {
        const o = this.offsets("deformer", d.name, d.cols * d.rows, values, a, t);
        if (o) V = V.map((v) => { const q = latticeDisplace(d, o, v); return [v[0] + q[0], v[1] + q[1]]; });
      }
      const po = this.offsets("part", p.name, V.length, values, a, t);
      if (po) V = V.map((v, i) => [v[0] + po[i][0], v[1] + po[i][1]]);
      // スキニング: v' = Σ w · S_bone · v（重みがなければ動かない）
      const verts = V.map((v, i) => {
        const ws = p.weights[i];
        if (!ws || !ws.length) return v;
        let x = 0, y = 0, sum = 0;
        for (const [bn, w] of ws) { const q = M.apply(S[this.boneIdx[bn]], v); x += w * q[0]; y += w * q[1]; sum += w; }
        return sum > 0 ? [x / sum, y / sum] : v;
      });
      out.push({ name: p.name, image: p.image, verts, uvs: p.uvs, triangles: p.triangles, opacity, visible, order, rest: p.drawOrder, clip: p.clip || null });
    }
    // グルー: 全部の部品のスキニングの後、組ごとに q = (1−w)A + wB、A = q − w·r、B = q + (1−w)·r（r は休みの B − A）
    const byName = Object.fromEntries(out.map((x, i) => [x.name, { o: x, rest: this.j.parts[i].vertices }]));
    for (const g of this.j.glues || []) {
      const A = byName[g.partA], B = byName[g.partB], w = g.weight ?? 0.5;
      if (!A || !B) continue;
      const dA = [], dB = [];
      for (const [i, j] of g.pairs) {
        const a = A.o.verts[i], b = B.o.verts[j], rx = B.rest[j][0] - A.rest[i][0], ry = B.rest[j][1] - A.rest[i][1];
        const qx = (1 - w) * a[0] + w * b[0], qy = (1 - w) * a[1] + w * b[1];
        const na = [qx - w * rx, qy - w * ry], nb = [qx + (1 - w) * rx, qy + (1 - w) * ry];
        dA.push([na[0] - a[0], na[1] - a[1]]); dB.push([nb[0] - b[0], nb[1] - b[1]]);
        A.o.verts[i] = na; B.o.verts[j] = nb;
      }
      // spread: 組の頂点の動きを、同じ部品のまわりの頂点へ f = (1 + cos(π d / spread)) / 2 で弱めて配る
      if (g.spread > 0) for (const [P, idx, D] of [[A, g.pairs.map((x) => x[0]), dA], [B, g.pairs.map((x) => x[1]), dB]]) {
        const set = new Set(idx);
        P.rest.forEach((r, k) => {
          if (set.has(k)) return;
          let sx = 0, sy = 0, sw = 0, mx = 0;
          idx.forEach((i, n) => { const d = Math.hypot(r[0] - P.rest[i][0], r[1] - P.rest[i][1]); if (d >= g.spread) return; const f = (1 + Math.cos((Math.PI * d) / g.spread)) / 2; sx += f * D[n][0]; sy += f * D[n][1]; sw += f; mx = Math.max(mx, f); });
          if (sw > 0) P.o.verts[k] = [P.o.verts[k][0] + (mx * sx) / sw, P.o.verts[k][1] + (mx * sy) / sw];
        });
      }
    }
    // 描く順: drawOrder のキーの値 n は「休みの drawOrder が n より小さい部品の数」＝ n−0.5 の位置。同じなら休みの順
    return { parts: out.filter((x) => x.visible).sort((x, y) => x.order - y.order || x.rest - y.rest) };
  }
}

// WebGL で描く（乗算済みのテクスチャ・線形補間・ONE, ONE_MINUS_SRC_ALPHA）。クリッピングマスクは画面と同じ大きさの面（フレームバッファ）に描いて使う。images: { path → 画像（img / canvas / ImageBitmap） }
// ImageBitmap は createImageBitmap(blob, { premultiplyAlpha: "premultiply" }) で作る（WebGL は ImageBitmap には UNPACK_PREMULTIPLY_ALPHA_WEBGL を使わない。
// "none" で作ると半透明の縁が乗算されずに明るく出る）。img と canvas はそのままでよい
export function drawFrame(gl, frame, images, view, w, h, cache = new Map()) {
  if (!gl.__kp) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, "attribute vec2 aPos; attribute vec2 aUV; uniform mat3 uView; varying vec2 vUV; void main(){ vec3 p = uView * vec3(aPos, 1.0); gl_Position = vec4(p.xy, 0.0, 1.0); vUV = aUV; }"));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform float uAlpha; uniform sampler2D uMask; uniform float uMaskOn; uniform float uMaskInv; uniform vec2 uSize;" +
      " void main(){ vec4 c = texture2D(uTex, vUV); float m = 1.0; if (uMaskOn > 0.5) { m = texture2D(uMask, gl_FragCoord.xy / uSize).a; if (uMaskInv > 0.5) m = 1.0 - m; } gl_FragColor = c * uAlpha * m; }"));
    gl.linkProgram(pr);
    gl.__kp = { pr, pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer() };
  }
  const K = gl.__kp;
  gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(K.pr);
  const sx = (2 * view.zoom) / w, sy = (-2 * view.zoom) / h;
  gl.uniformMatrix3fv(gl.getUniformLocation(K.pr, "uView"), false, new Float32Array([sx, 0, 0, 0, sy, 0, -view.x * sx - 1, -view.y * sy + 1, 1]));
  const U = (n) => gl.getUniformLocation(K.pr, n);
  gl.uniform2f(U("uSize"), w, h); gl.uniform1i(U("uMask"), 1);
  const texOf = (p) => {
    let tex = cache.get(p.image);
    if (!tex) {
      tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, images[p.image]);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      cache.set(p.image, tex);
    }
    return tex;
  };
  const drawMesh = (p) => {
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texOf(p));
    gl.uniform1i(U("uTex"), 0); gl.uniform1f(U("uAlpha"), p.opacity);
    const bind = (buf, data, name) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.flat()), gl.DYNAMIC_DRAW); const l = gl.getAttribLocation(K.pr, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0); };
    bind(K.pos, p.verts, "aPos"); bind(K.uv, p.uvs, "aUV");
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, K.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(p.triangles.flat()), gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES, p.triangles.length * 3, gl.UNSIGNED_SHORT, 0);
  };
  for (const p of frame.parts) {
    if (p.clip) {
      // マスクの面: 画面と同じ大きさのテクスチャ。マスクの部品（見えているもの）を描き、そのアルファで切り抜く
      if (!K.mask || K.mask.w !== w || K.mask.h !== h) {
        const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        K.mask = { w, h, tex, fb };
      }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, K.mask.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform1f(U("uMaskOn"), 0);
      for (const m of frame.parts) if (p.clip.masks.includes(m.name) && m !== p) drawMesh(m);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, K.mask.tex);
      gl.uniform1f(U("uMaskOn"), 1); gl.uniform1f(U("uMaskInv"), p.clip.invert ? 1 : 0);
    } else gl.uniform1f(U("uMaskOn"), 0);
    drawMesh(p);
  }
  gl.uniform1f(U("uMaskOn"), 0);
  return cache;
}
