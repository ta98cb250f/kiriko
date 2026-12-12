// WebGL で部品（テクスチャつき三角メッシュ）を描く。頂点はCPUでスキニング済みの世界座標を渡す
const VS = `attribute vec2 aPos; attribute vec2 aUV;
uniform mat3 uView; varying vec2 vUV;
void main(){ vec3 p = uView * vec3(aPos, 1.0); gl_Position = vec4(p.xy, 0.0, 1.0); vUV = aUV; }`;
const FS = `precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform float uAlpha; uniform vec4 uTint;
void main(){ vec4 c = texture2D(uTex, vUV); gl_FragColor = vec4(mix(c.rgb, uTint.rgb * c.a, uTint.a), c.a) * uAlpha; }`;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = (this.gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true }));
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = (this.prog = gl.createProgram());
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    this.loc = { aPos: gl.getAttribLocation(pr, "aPos"), aUV: gl.getAttribLocation(pr, "aUV"), uView: gl.getUniformLocation(pr, "uView"), uTex: gl.getUniformLocation(pr, "uTex"), uAlpha: gl.getUniformLocation(pr, "uAlpha"), uTint: gl.getUniformLocation(pr, "uTint") };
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
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog);
    // 画面の px → クリップ空間。view: {x, y, zoom}（世界の点 p は画面の (p - xy) * zoom + 中心）
    const sx = (2 * view.zoom) / w, sy = (-2 * view.zoom) / h;
    gl.uniformMatrix3fv(this.loc.uView, false, new Float32Array([sx, 0, 0, 0, sy, 0, -view.x * sx - 1, -view.y * sy + 1, 1]));
  }

  // verts: [[x,y]] 世界座標, uvs: [[u,v]] 0..1, tris: [[a,b,c]]
  draw(texKey, source, verts, uvs, tris, alpha = 1, tint = null) {
    const gl = this.gl, L = this.loc;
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
