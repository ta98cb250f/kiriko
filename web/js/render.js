// WebGL で部品（テクスチャつき三角メッシュ）を描く。頂点はCPUでスキニング済みの世界座標を渡す
const VS = `attribute vec2 aPos; attribute vec2 aUV;
uniform mat3 uView; varying vec2 vUV;
void main(){ vec3 p = uView * vec3(aPos, 1.0); gl_Position = vec4(p.xy, 0.0, 1.0); vUV = aUV; }`;
// クリッピングマスク: uMaskOn のとき、先にマスクの部品を描いた画面と同じ大きさのテクスチャ（uMask）のアルファを掛ける（uMaskInv なら 1 − アルファ）
const FS = `precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform float uAlpha; uniform vec4 uTint;
uniform sampler2D uMask; uniform float uMaskOn; uniform float uMaskInv; uniform vec2 uSize;
void main(){ vec4 c = texture2D(uTex, vUV); float m = 1.0;
  if (uMaskOn > 0.5) { m = texture2D(uMask, gl_FragCoord.xy / uSize).a; if (uMaskInv > 0.5) m = 1.0 - m; }
  gl_FragColor = vec4(mix(c.rgb, uTint.rgb * c.a, uTint.a), c.a) * uAlpha * m; }`;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true }));
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = (this.prog = gl.createProgram());
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    this.loc = { aPos: gl.getAttribLocation(pr, "aPos"), aUV: gl.getAttribLocation(pr, "aUV"), uView: gl.getUniformLocation(pr, "uView"), uTex: gl.getUniformLocation(pr, "uTex"), uAlpha: gl.getUniformLocation(pr, "uAlpha"), uTint: gl.getUniformLocation(pr, "uTint"),
      uMask: gl.getUniformLocation(pr, "uMask"), uMaskOn: gl.getUniformLocation(pr, "uMaskOn"), uMaskInv: gl.getUniformLocation(pr, "uMaskInv"), uSize: gl.getUniformLocation(pr, "uSize") };
    this.bufPos = gl.createBuffer(); this.bufUV = gl.createBuffer(); this.bufIdx = gl.createBuffer();
    this.textures = new Map(); // key -> {tex, src}
  }

  texture(key, source) {
    const gl = this.gl;
    let t = this.textures.get(key);
    if (t && t.src === source) return t.tex;
    if (t) gl.deleteTexture(t.tex);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // 乗算済みで読む: 半透明の縁を補間するとき、透明な画素の色（黒）が混ざって縁が黒ずむのを防ぐ
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.textures.set(key, { tex, src: source });
    return tex;
  }

  // 書き出し用に一時的に作ったものを捨てる（WebGL の文脈の数には上限がある）
  dispose() { const ext = this.gl.getExtension("WEBGL_lose_context"); if (ext) ext.loseContext(); }

  begin(view, w, h) {
    const gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.w = w; this.h = h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog);
    gl.uniform1f(this.loc.uMaskOn, 0); gl.uniform2f(this.loc.uSize, w, h);
    // 画面の px → クリップ空間。view: {x, y, zoom}（世界の点 p は画面の (p - xy) * zoom + 中心）
    const sx = (2 * view.zoom) / w, sy = (-2 * view.zoom) / h;
    gl.uniformMatrix3fv(this.loc.uView, false, new Float32Array([sx, 0, 0, 0, sy, 0, -view.x * sx - 1, -view.y * sy + 1, 1]));
  }

  // マスクを描く: beginMask() → draw(...)（マスクの部品）→ endMask()。以後 draw の mask に {invert} を渡すとその形で切り抜く
  beginMask() {
    const gl = this.gl, w = this.w, h = this.h;
    if (!this.mask || this.mask.w !== w || this.mask.h !== h) {
      if (this.mask) { gl.deleteFramebuffer(this.mask.fb); gl.deleteTexture(this.mask.tex); }
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.mask = { w, h, fb, tex };
    }
    // 描き込む先のテクスチャを読む側に付けたままだとフィードバックになるので外す
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mask.fb);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  endMask() { this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null); }

  // verts: [[x,y]] 世界座標, uvs: [[u,v]] 0..1, tris: [[a,b,c]]。mask: null か { invert }（直前に描いたマスクで切り抜く）
  draw(texKey, source, verts, uvs, tris, alpha = 1, tint = null, mask = null) {
    const gl = this.gl, L = this.loc;
    if (mask && this.mask) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.mask.tex); gl.uniform1i(L.uMask, 1); gl.uniform1f(L.uMaskOn, 1); gl.uniform1f(L.uMaskInv, mask.invert ? 1 : 0); }
    else gl.uniform1f(L.uMaskOn, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texture(texKey, source)); gl.uniform1i(L.uTex, 0);
    gl.uniform1f(L.uAlpha, alpha);
    gl.uniform4fv(L.uTint, tint || [0, 0, 0, 0]);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufPos); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts.flat()), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(L.aPos); gl.vertexAttribPointer(L.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufUV); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs.flat()), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(L.aUV); gl.vertexAttribPointer(L.aUV, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bufIdx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(tris.flat()), gl.DYNAMIC_DRAW);
    gl.drawElements(gl.TRIANGLES, tris.length * 3, gl.UNSIGNED_SHORT, 0);
  }
}
