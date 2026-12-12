// 正面向きの女性（胸から上）の部品の PNG から、Web2D Rig の道具（window.web2dRig.call）だけで
// 骨・揺れ物・格子デフォーマー・パラメータの形・顔が左右を向くアニメを組み、プロジェクトと書き出しの zip を作る。
//
//   node samples/turning-woman/build_face.mjs samples/turning-woman/parts --out samples/turning-woman
//   node samples/turning-woman/build_face.mjs <部品のフォルダ> [--out 出力先] [--video]   … --video で確認の動画（ffmpeg）も作る
//
// 部品は全部同じ大きさ（1024×1536）の、キャラの位置に描いたレイヤー（PSD のレイヤーを1枚ずつ書き出した形）。
// 出力: face.chara.json（ツールで開ける）、face.zip（書き出し）、params.png（パラメータごとの形）、report.json（検査の結果）、
//       --video のとき face.mp4（アニメ）・face_lattice.mp4（格子を重ねた版と並べたもの）。
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repo = process.env.WEB2D_RIG_DIR || resolve(here, "..", "..");
if (!existsSync(join(repo, "tests", "serve.mjs"))) { console.error("Web2D Rig のリポジトリが見つかりません。WEB2D_RIG_DIR=<リポジトリ> を付けてください"); process.exit(2); }
const { serveWeb, playwright } = await import(join(repo, "tests", "serve.mjs"));

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const src = args.find((a, i) => !a.startsWith("--") && !(args[i - 1] || "").startsWith("--out"));
if (!src) { console.error("使い方: node samples/turning-woman/build_face.mjs <部品のフォルダ> [--out 出力先] [--video]"); process.exit(2); }
const out = resolve(opt("--out", join(src, "out"))), video = args.includes("--video");
mkdirSync(out, { recursive: true });

// 描く順（先が奥）。key はファイル名、step はメッシュの頂点の間隔 px
const PARTS = [
  { key: "hair_back", name: "後ろ髪", step: 28 },
  { key: "body", name: "体", step: 32 },
  { key: "face", name: "顔", step: 12 },
  { key: "eye_white_l", name: "左の白目", step: 6 }, { key: "iris_l", name: "左の黒目", step: 6 }, { key: "lash_l", name: "左のまつ毛", step: 6 },
  { key: "eye_white_r", name: "右の白目", step: 6 }, { key: "iris_r", name: "右の黒目", step: 6 }, { key: "lash_r", name: "右のまつ毛", step: 6 },
  { key: "eye_closed_l", name: "左の閉じた目", step: 8 }, { key: "eye_closed_r", name: "右の閉じた目", step: 8 },
  { key: "brow_l", name: "左の眉", step: 8 }, { key: "brow_r", name: "右の眉", step: 8 },
  { key: "mouth", name: "口", step: 8 }, { key: "mouth_open", name: "開いた口", step: 8 },
  { key: "side_hair_l", name: "左の横髪", step: 20 }, { key: "side_hair_r", name: "右の横髪", step: 20 },
  { key: "bangs", name: "前髪", step: 16 },
];
const files = {};
for (const p of PARTS) { const f = join(src, p.key + ".png"); if (!existsSync(f)) { console.error("足りない部品:", p.key + ".png"); process.exit(2); } files[p.key] = "data:image/png;base64," + readFileSync(f).toString("base64"); }

const srv = await serveWeb();
const { chromium } = playwright();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errs = []; page.on("pageerror", (e) => errs.push(e.message)); page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await page.goto(srv.base + "/"); await page.waitForFunction(() => window.web2dRig);

const result = await page.evaluate(async (I) => {
  const call = window.web2dRig.call, M = await import("/js/model.js");
  const deg = Math.PI / 180, r2 = (v) => Math.round(v * 100) / 100;
  await call("new_project", { name: "face" });
  await call("set_project_info", { name: "左右を向く女性", description: "正面向きの女性の胸から上（部品の PNG から samples/turning-woman/build_face.mjs で組んだ）。格子デフォーマーとパラメータの形で、顔の向き・上下、体の向き、呼吸、目と口の開きを動かす。8 秒のループで左右を向く。" });

  // ---- 部品: 不透明な画素の外接の矩形（+3px）を輪郭にする（髪の離れた毛先も入るように） ----
  const B = {};
  for (const [z, { key, name, step }] of I.parts.entries()) {
    await call("add_image", { data_url: I.images[key], name: key, chroma_key: false });
    const img = await new Promise((ok, ng) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ng; im.src = I.images[key]; });
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    if (x1 < 0) throw new Error(key + ".png が透明だけ");
    x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(c.width, x1 + 4); y1 = Math.min(c.height, y1 + 4);
    await call("set_project_info", { mesh_step: step });
    await call("add_part", { image: key, rect: [x0, y0, x1 - x0, y1 - y0], name });
    await call("update_part", { part: name, z });
    B[key] = { name, x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  const p = window.__app.project, part = (k) => p.parts.find((q) => q.name === B[k].name);
  const HEAD = ["face", "eye_white_l", "iris_l", "lash_l", "eye_white_r", "iris_r", "lash_r", "eye_closed_l", "eye_closed_r", "brow_l", "brow_r", "mouth", "mouth_open", "bangs"];

  // ---- 骨: 体 → 頭（首の付け根で回る）→ 髪。髪の先の方は揺れ物 ----
  const CX = (B.face.x0 + B.face.x1) / 2, NECK = [CX, B.face.y1 + 10], TOP = [CX, B.bangs.y0];
  const bone = (name, parent, a, b) => call("add_bone", { name, parent, x: a[0], y: a[1], tip_x: b[0], tip_y: b[1] });
  await bone("体", undefined, [CX, B.body.y1 - 300], NECK);
  await bone("頭", "体", NECK, TOP);
  const hb = B.hair_back, hbY = [B.face.y1 - 120, hb.y0 + hb.h * 0.7, hb.y1];
  await bone("後ろ髪1", "頭", [CX, hbY[0]], [CX, hbY[1]]);
  await bone("後ろ髪2", "後ろ髪1", [CX, hbY[1]], [CX, hbY[2]]);
  for (const [s, nm] of [["l", "左"], ["r", "右"]]) {
    const b = B[`side_hair_${s}`], out = s === "l" ? -1 : 1, root = [s === "l" ? b.x1 - 40 : b.x0 + 40, b.y0 + 120];
    const j1 = [b.cx, b.y0 + b.h * 0.38], j2 = [b.cx - out * 5, b.y0 + b.h * 0.68], tip = [b.cx, b.y1];
    await bone(`${nm}の横髪1`, "頭", root, j1);
    await bone(`${nm}の横髪2`, `${nm}の横髪1`, j1, j2);
    await bone(`${nm}の横髪3`, `${nm}の横髪2`, j2, tip);
  }
  for (const k of HEAD) await call("set_weights", { part: B[k].name, mode: "rigid", bones: ["頭"] });
  await call("set_weights", { part: B.body.name, mode: "rigid", bones: ["体"] });
  await call("set_weights", { part: B.hair_back.name, mode: "auto", bones: ["頭", "後ろ髪1", "後ろ髪2"] });
  for (const nm of ["左", "右"]) await call("set_weights", { part: B[nm === "左" ? "side_hair_l" : "side_hair_r"].name, mode: "auto", bones: ["頭", `${nm}の横髪1`, `${nm}の横髪2`, `${nm}の横髪3`] });
  await call("update_bone", { bone: "後ろ髪1", spring: { freq: 1.8, damping: 0.5, mix: 0.35 } });
  await call("update_bone", { bone: "後ろ髪2", spring: { freq: 2.2, damping: 0.4, mix: 0.6 } });
  for (const nm of ["左", "右"]) {
    await call("update_bone", { bone: `${nm}の横髪1`, spring: { freq: 1.9, damping: 0.45, mix: 0.45 } });
    await call("update_bone", { bone: `${nm}の横髪2`, spring: { freq: 2.3, damping: 0.35, mix: 0.8 } });
    await call("update_bone", { bone: `${nm}の横髪3`, spring: { freq: 2.7, damping: 0.3, mix: 1 } });
  }

  // ---- 格子デフォーマー ----
  const dHead = await call("add_deformer", { parts: HEAD.map((k) => B[k].name), cols: 10, rows: 10, name: "頭の格子" });
  const dBack = await call("add_deformer", { parts: [B.hair_back.name], cols: 6, rows: 8, name: "後ろ髪の格子" });
  const dSideL = await call("add_deformer", { parts: [B.side_hair_l.name], cols: 4, rows: 9, name: "左の横髪の格子" });
  const dSideR = await call("add_deformer", { parts: [B.side_hair_r.name], cols: 4, rows: 9, name: "右の横髪の格子" });
  const dBody = await call("add_deformer", { parts: [B.body.name], cols: 7, rows: 7, name: "体の格子" });
  const pts = (d) => M.gridRest(p.deformers.find((x) => x.id === d.id));
  const shape = (param, value, d, f) => call("set_shape", { param, value, target_kind: "deformer", target: d.id, offsets: pts(d).map(([x, y]) => f(x, y).map(r2)) });
  const pshape = (param, value, k, f) => call("set_shape", { param, value, target_kind: "part", target: B[k].name, offsets: M.restVerts(part(k)).map(([x, y]) => f(x, y).map(r2)) });
  const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

  // 頭の奥行き: 髪を含む頭全体を、前後に少し長い楕円体（幅 2a・高さ 2b・奥行き 2c）とみる。
  // 縦の軸のまわりに θ 回すと、点は (x − 中心)(cosθ − 1) + z·sinθ だけ横にずれる（正射影）。z は楕円体の面の奥行き:
  // 顔・前髪・横髪は前の面（z > 0）で向く側へ、後ろ髪は後ろの面（z < 0）で反対へ動く。前に出た目・鼻・口ほど大きく動き、
  // 頭のてっぺんや輪郭も楕円体の面に沿って動くので、顔だけが引っ張られず頭ごと回って見える。
  const HC = [CX, (B.bangs.y0 + B.face.y1) / 2], HA = (B.face.x1 - B.face.x0) * 0.62, HB = (B.face.y1 - B.bangs.y0) * 0.54, HZ = HA * 1.1;
  const nose = [CX, (B.eye_white_l.y1 + B.mouth.y0) / 2 + 8];
  const shell = (x, y) => { const u = (x - HC[0]) / HA, v = (y - HC[1]) / HB; return HZ * Math.sqrt(Math.max(0, 1 - u * u - v * v)); };
  const depth = (x, y) => shell(x, y) + 22 * Math.exp(-(((x - nose[0]) / 30) ** 2 + ((y - nose[1]) / 42) ** 2));
  const YAW = (Number(I.yawDeg) || 22) * deg, PITCH = 12 * deg, TWIST = 8 * deg;
  const turn = (x, y, th) => [(x - HC[0]) * (Math.cos(th) - 1) + depth(x, y) * Math.sin(th), 0];
  const nod = (x, y, ph) => [0, (y - HC[1]) * (Math.cos(ph) - 1) + depth(x, y) * Math.sin(ph)];

  await call("add_param", { name: "顔の向き", min: -1, max: 1, default: 0, description: "顔の左右の向き。-1 で画面の左、1 で画面の右へ約 22°。頭の格子を奥行きのある面として回し、後ろ髪は逆へ、横髪は根元だけ付いていく" });
  await call("add_param", { name: "顔の上下", min: -1, max: 1, default: 0, description: "顔の上下の向き。-1 で上、1 で下へ約 12°" });
  await call("add_param", { name: "体の向き", min: -1, max: 1, default: 0, description: "胸から上のひねり。-1 で画面の左、1 で右へ約 8°。胸の前ほど大きく動く" });
  await call("add_param", { name: "呼吸", min: 0, max: 1, default: 0, description: "息を吸うと肩と胸が少し上がる" });
  await call("add_param", { name: "左目の開き", min: 0, max: 1, default: 1, description: "0 で閉じる（まぶたの線へ縮める）。閉じた目の絵はアニメの不透明度で重ねる" });
  await call("add_param", { name: "右目の開き", min: 0, max: 1, default: 1, description: "0 で閉じる" });
  await call("add_param", { name: "口の開き", min: 0, max: 1, default: 0, description: "1 で開く（下唇を下げる）。開いた口の絵はアニメの不透明度で重ねる" });

  // 後ろ髪: 頭の後ろ（奥行き −）は顔と逆へ。上ほど大きく、肩より下は動かない
  const backW = (y) => 1 - smooth(B.face.y1 - 60, B.face.y1 + 220, y);
  // 横髪: こめかみ（奥行きの浅い前）は顔に付いていき、下は胸の上に落ちているので体に付いていく
  const sideTop = (y) => 1 - smooth(B.face.y0 + 160, B.face.y1 + 260, y);
  const bodyDepth = (x) => 150 * Math.max(0, 1 - ((x - CX) / (B.body.w * 0.55)) ** 2);
  const neckW = (x, y) => 1 - smooth(B.face.y1 - 30, B.face.y1 + 150, y), jawY = B.face.y1 - 40;
  const chestW = (y) => smooth(B.face.y1 + 40, B.face.y1 + 260, y);
  // 顔の向き ±1 の頭の格子は、設定画（Codex の絵）の正面と左右を向いた絵で同じ所の位置を測った値（LM）に合わせて解く。
  // 格子の点のずれ o と、ある点のずれ d の関係は d = Σ w_k(p)·o_k（Catmull-Rom の重み）で線形なので、
  // Σ|d − 目標|² ＋ 0.04·Σ|o − 楕円体の式|² ＋ 0.6·Σ|格子の凸凹（ラプラシアン）|² を最小にする o を正規方程式で求める。
  // 目印の無い所（髪・額）は楕円体の式に近く、なめらかにつながる。
  const LM = {
    //  名前: [正面の位置, 画面の左を向いた絵の位置, 画面の右を向いた絵の位置]（1024×1536 の画像の画素）
    left_eye: [[460, 450], [372, 452], [567, 447]], right_eye: [[572, 450], [462, 452], [667, 447]],
    nose_tip: [[520, 522], [387, 520], [650, 520]], nose_base: [[520, 545], [412, 540], [625, 537]],
    mouth_l: [[470, 592], [380, 580], [572, 577]], mouth_r: [[574, 592], [465, 580], [657, 572]], mouth_c: [[520, 600], [412, 590], [620, 585]],
    chin: [[520, 687], [420, 667], [620, 662]],
    jaw_l: [[420, 600], [380, 610], [500, 600]], jaw_r: [[625, 600], [530, 600], [667, 600]],
    cheek_l: [[412, 485], [345, 485], [null, null]], cheek_r: [[630, 485], [null, null], [695, 480]],
    brow_lo: [[430, 415], [350, 422], [545, 415]], brow_li: [[495, 415], [407, 415], [620, 410]],
    brow_ri: [[550, 417], [442, 410], [650, 412]], brow_ro: [[605, 407], [510, 415], [690, 422]],
    earring_l: [[387, 545], [null, null], [427, 539]], earring_r: [[652, 542], [599, 544], [null, null]],
  };
  const fitHead = (v) => {
    const d = p.deformers.find((x) => x.id === dHead.id), R = M.gridRest(d), n = R.length, th = v * YAW;
    const prior = R.map(([x, y]) => turn(x, y, th));
    const basis = (k, p0) => { const o = R.map(() => [0, 0]); o[k] = [1, 0]; return M.latticeDisplace(d, o, p0)[0]; };
    const rows = [];
    for (const [f, l, r] of Object.values(LM)) { const t = v < 0 ? l : r; if (t[0] == null) continue; rows.push({ w: R.map((_, k) => basis(k, f)), d: [t[0] - f[0], t[1] - f[1]] }); }
    const lam = 0.04, mu = 0.6, A = Array.from({ length: n }, () => new Float64Array(n));
    for (const { w } of rows) for (let i = 0; i < n; i++) if (w[i]) for (let j = 0; j < n; j++) A[i][j] += w[i] * w[j];
    for (let i = 0; i < n; i++) A[i][i] += lam;
    const lap = [];
    for (let j = 0; j < d.rows; j++) for (let i = 0; i < d.cols; i++) {
      const nb = [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < d.cols && b < d.rows).map(([a, b]) => b * d.cols + a);
      const row = new Map([[j * d.cols + i, 1]]); for (const q of nb) row.set(q, -1 / nb.length); lap.push(row);
    }
    for (const row of lap) for (const [a, wa] of row) for (const [b, wb] of row) A[a][b] += mu * wa * wb;
    const solve = (ax) => {
      const b = new Float64Array(n);
      for (const { w, d: t } of rows) for (let i = 0; i < n; i++) b[i] += w[i] * t[ax];
      for (let i = 0; i < n; i++) b[i] += lam * prior[i][ax];
      for (const row of lap) { let s = 0; for (const [q, wq] of row) s += wq * prior[q][ax]; for (const [a, wa] of row) b[a] += mu * wa * s; }
      const M2 = A.map((r, i) => [...r, b[i]]);
      for (let c = 0; c < n; c++) { let pv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M2[r][c]) > Math.abs(M2[pv][c])) pv = r; [M2[c], M2[pv]] = [M2[pv], M2[c]];
        for (let r = 0; r < n; r++) if (r !== c) { const f = M2[r][c] / M2[c][c]; if (f) for (let k = c; k <= n; k++) M2[r][k] -= f * M2[c][k]; } }
      return M2.map((r, i) => r[n] / r[i]);
    };
    const X = solve(0), Y = solve(1);
    const o = R.map((_, i) => [X[i], Y[i]]);
    fitErr[v] = rows.map(({ w, d: t }) => Math.hypot(w.reduce((s, wi, i) => s + wi * X[i], 0) - t[0], w.reduce((s, wi, i) => s + wi * Y[i], 0) - t[1]));
    return o;
  };
  const fitErr = {};
  for (const v of [-1, 1]) {
    const th = v * YAW, ph = v * PITCH, tw = v * TWIST;
    const fit = fitHead(v);
    if (I.partFit) {
      // 部品ごとに、設定画の左右の絵へ合わせた頂点のずれ（turn_fit.json、fit_parts.py が作る）を形にする。頭の格子は使わない
      for (const [key, byV] of Object.entries(I.partFit)) if (B[key] && byV[v]) await call("set_shape", { param: "顔の向き", value: v, target_kind: "part", target: B[key].name, offsets: byV[v].map((q) => q.map(r2)) });
    } else await call("set_shape", { param: "顔の向き", value: v, target_kind: "deformer", target: dHead.id, offsets: fit.map((q) => q.map(r2)) });
    const dH = p.deformers.find((x) => x.id === dHead.id), headAt = (x, y) => M.latticeDisplace(dH, fit, [x, y]);
    if (!I.partFit) await shape("顔の向き", v, dBack, (x, y) => [((x - HC[0]) * (Math.cos(th) - 1) - shell(x, Math.min(y, HC[1] + HB * 0.5)) * Math.sin(th)) * backW(y), 0]);
    // 横髪と首は、頭の格子と同じ式を部品の頂点ごとに当てる（粗い格子だと頭とずれて、下の肌がのぞく）。
    // 横髪は根元（こめかみ）ほど顔に付いていき、胸の上に落ちた先は動かない。首は顎の下で顔と同じだけ動き、襟もとで 0 になる
    if (!I.partFit) for (const k of ["side_hair_l", "side_hair_r"]) await pshape("顔の向き", v, k, (x, y) => headAt(x, Math.min(y, B.face.y1 - 40)).map((q) => q * sideTop(y)));
    if (!I.partFit) await pshape("顔の向き", v, "body", (x, y) => headAt(Math.min(Math.max(x, B.face.x0 + 40), B.face.x1 - 40), Math.max(y, jawY)).map((q) => q * neckW(x, y)));
    await shape("顔の上下", v, dHead, (x, y) => nod(x, y, ph));
    await shape("顔の上下", v, dBack, (x, y) => [0, -shell(Math.min(Math.max(x, HC[0] - HA), HC[0] + HA), Math.min(y, HC[1])) * Math.sin(ph) * 0.5 * backW(y)]);
    for (const k of ["side_hair_l", "side_hair_r"]) await pshape("顔の上下", v, k, (x, y) => nod(x, Math.min(y, B.face.y1 - 40), ph).map((q) => q * sideTop(y)));
    await pshape("顔の上下", v, "body", (x, y) => nod(x, Math.max(y, jawY), ph).map((q) => q * neckW(x, y)));
    // 体のひねり: 胸の前（奥行き大）ほど横へ。首から上は付けない（頭の骨が首で回るので）
    await shape("体の向き", v, dBody, (x, y) => [Math.sin(tw) * bodyDepth(x) * (0.25 + 0.75 * chestW(y)), 0]);
    for (const d of [dSideL, dSideR]) await shape("体の向き", v, d, (x, y) => [Math.sin(tw) * bodyDepth(x) * chestW(y) * (1 - sideTop(y)), 0]);
  }
  // 呼吸: 肩と胸の上が上がり、少し横へ広がる。お腹のあたりは動かない
  const shoulderW = (y) => 1 - smooth(B.face.y1 + 300, B.body.y1, y);
  await shape("呼吸", 1, dBody, (x, y) => [(x - CX) / (B.body.w / 2) * 2.5 * shoulderW(y), -5 * shoulderW(y) * smooth(B.body.y0, B.body.y0 + 120, y)]);
  for (const d of [dSideL, dSideR]) await shape("呼吸", 1, d, (x, y) => [0, -4 * (1 - sideTop(y))]);

  // 目: まぶたの線（白目の下から 3 割）へ上まつ毛・白目・黒目を縮める。下まぶたの線は動かない
  for (const [s, nm] of [["l", "左"], ["r", "右"]]) {
    const w = B[`eye_white_${s}`], yc = w.y0 + (w.y1 - w.y0) * 0.68;
    await pshape(`${nm}目の開き`, 0, `lash_${s}`, (x, y) => [0, y < yc + 2 ? (yc - y) * 0.88 : 0]);
    for (const k of [`eye_white_${s}`, `iris_${s}`]) await pshape(`${nm}目の開き`, 0, k, (x, y) => [0, (yc - y) * 0.92]);
  }
  // 口: 開くと下唇が下がる。開いた口の絵は、閉じているときは唇の厚みまで縮めておく
  { const yc = (B.mouth.y0 + B.mouth.y1) / 2;
    await pshape("口の開き", 1, "mouth", (x, y) => [0, y > yc ? (y - yc) * 0.22 : (y - yc) * 0.04]);
    await pshape("口の開き", 0, "mouth_open", (x, y) => [0, (yc - y) * 0.25]); }
  for (const k of ["eye_closed_l", "eye_closed_r", "mouth_open"]) await call("update_part", { part: B[k].name, opacity: 0 });

  // ---- アニメ: 8 秒のループ。左を向く → 正面（少し上を見て微笑んで話す）→ 右を向く → 正面 ----
  const L = 8;
  await call("add_clip", { name: "左右を向く", length: L, loop: true, interp: "smooth" });
  const K = [], key = (kind, target, time, value, extra = {}) => K.push({ kind, target, time, value, ...extra });
  const track = (kind, target, list, extra) => list.forEach(([t, v]) => key(kind, target, t, v, extra));
  // 左右を向ききった所（0.9〜2.3 秒、4.9〜6.3 秒）は、設定画の左右の絵と同じ形になるよう、ほかの動き（上下・体のひねり・骨の回転）を 0 にする
  track("param", "顔の向き", [[0, 0], [0.9, -1], [2.3, -1], [3.3, 0], [4.9, 1], [6.3, 1], [7.3, 0], [L, 0]]);
  track("param", "顔の上下", [[0, 0], [0.9, 0], [2.3, 0], [3.3, -0.3], [3.9, -0.2], [4.9, 0], [6.3, 0], [7.3, 0], [L, 0]]);
  track("param", "呼吸", [[0, 0], [2, 1], [4, 0], [6, 1], [L, 0]]);
  // まばたき（2 回）: 0.07 秒で閉じ、0.05 秒止めて、0.12 秒で開く。閉じきる手前で閉じた目の絵を重ねる
  for (const tb of [2.6, 6.0]) {
    for (const nm of ["左", "右"]) track("param", `${nm}目の開き`, [[tb - 0.01, 1], [tb + 0.07, 0], [tb + 0.12, 0], [tb + 0.21, 1]]);
    // 開くときは、ほぼ開ききるまで閉じた目の絵を重ねておく（途中の細い目に、顔の部品のまぶたの陰が二重に見えないように）
    for (const k of ["eye_closed_l", "eye_closed_r"]) track("part", B[k].name, [[tb + 0.045, 0], [tb + 0.07, 1], [tb + 0.17, 1], [tb + 0.2, 0]], { channel: "opacity" });
  }
  // 話す: 3.45〜4.15 秒に2回口を開ける
  track("param", "口の開き", [[0, 0], [3.4, 0], [3.55, 0.8], [3.7, 0.25], [3.85, 0.7], [4.05, 0], [L, 0]]);
  track("part", B.mouth_open.name, [[3.4, 0], [3.5, 1], [3.72, 0.6], [3.82, 1], [4.0, 0]], { channel: "opacity" });
  track("part", B.mouth.name, [[3.4, 1], [3.5, 0], [3.72, 0.4], [3.82, 0], [4.0, 1]], { channel: "opacity" });
  await call("set_keys", { clip: "左右を向く", keys: K.map((k) => ({ ...k, time: Math.round(k.time * 1e4) / 1e4 })) });

  return {
    parts: p.parts.length, bones: p.bones.length, deformers: p.deformers.map((d) => ({ name: d.name, cols: d.cols, rows: d.rows })),
    fitErr: Object.fromEntries(Object.entries(fitErr).map(([k, e]) => [k, { max: r2(Math.max(...e)), mean: r2(e.reduce((a, b) => a + b, 0) / e.length) }])),
    params: p.params.map((q) => q.name), shapes: p.shapes.length, springs: p.bones.filter((b) => b.spring).map((b) => b.name),
    verts: Object.fromEntries(p.parts.map((q) => [q.name, q.mesh.verts.length])),
  };
}, { parts: PARTS, images: files, yawDeg: process.env.YAW_DEG, partFit: existsSync(join(src, "turn_fit.json")) ? JSON.parse(readFileSync(join(src, "turn_fit.json"), "utf8")) : null });
console.log(JSON.stringify(result));

if (process.env.DUMP_MESH) {
  const meshes = await page.evaluate(async () => { const M = await import("/js/model.js"), p = window.__app.project; return Object.fromEntries(p.parts.map((q) => [q.image ? p.images.find((i) => i.id === q.image)?.name : q.name, { name: q.name, verts: M.restVerts(q), tris: q.mesh.tris }])); });
  writeFileSync(process.env.DUMP_MESH, JSON.stringify(meshes)); console.log("meshes", process.env.DUMP_MESH);
}
// ---- 書き出し ----
const proj = await page.evaluate(() => window.web2dRig.call("get_project_json", { include_images: true }));
writeFileSync(join(out, "face.chara.json"), JSON.stringify(proj));
const z = await page.evaluate(() => window.web2dRig.call("export_zip", { download: false, return_base64: true, spritesheet: false, fps: 12 }));
writeFileSync(join(out, "face.zip"), Buffer.from(z.base64 || z.zip_base64 || z.data || "", "base64"));

// ---- 確かめる絵: 1コマを固定の枠（部品の画像と同じ 1024×1536 の座標）に描き、格子を重ねることもできる ----
await page.evaluate(async () => {
  const M = await import("/js/model.js"), p = window.__app.project;
  window.__frame = async ({ clip, time, values, lattice, crop, scale }) => {
    let cl = p.clips.find((c) => c.name === clip), tmp = null;
    if (values) { // パラメータを決めた値で描く: 一時のアニメ
      tmp = M.newClip("__tmp"); tmp.length = 1; tmp.loop = false;
      for (const [nm, v] of Object.entries(values)) { const q = p.params.find((x) => x.name === nm); if (q) tmp.params[q.id] = [{ t: 0, v }]; }
      for (const [nm, v] of Object.entries(values)) { const q = p.parts.find((x) => x.name === nm); if (q) tmp.parts = { ...(tmp.parts || {}), [q.id]: { opacity: [{ t: 0, v }] } }; }
      p.clips.push(tmp); cl = tmp; time = 0;
    }
    const r = await window.web2dRig.call("render_frame", { clip: cl.id, time, max_size: 2048 });
    const img = await new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.src = r.dataUrl; });
    const c = document.createElement("canvas"); c.width = Math.round(crop[2] * scale); c.height = Math.round(crop[3] * scale);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.setTransform(scale, 0, 0, scale, -crop[0] * scale, -crop[1] * scale);
    g.drawImage(img, -r.origin[0] / r.scale, -r.origin[1] / r.scale, r.width / r.scale, r.height / r.scale);
    if (lattice) {
      // 格子の点を、付いている部品のいちばん近い頂点のウェイトで骨に乗せて描く
      const pose = M.clipPose(p, cl, time), { S } = M.skinMatrices(p, pose), vals = M.paramValues(p, cl, time), anim = { clip: cl, t: time };
      const COL = ["#ff3b6b", "#1f9bff", "#19c37d", "#ffb300", "#a259ff"];
      p.deformers.forEach((d, di) => {
        if (d.name === "後ろ髪の格子") return; // 頭の格子と重なって見づらいので描かない
        const q = p.parts.find((x) => x.deformer === d.id), R = M.gridRest(d), V = M.restVerts(q);
        const P = M.deformerPoints(p, d, vals, anim).map((pt, i) => {
          let bi = 0, bd = 1e18; V.forEach((v, k) => { const dd = (v[0] - R[i][0]) ** 2 + (v[1] - R[i][1]) ** 2; if (dd < bd) { bd = dd; bi = k; } });
          let x = 0, y = 0, s = 0;
          for (const [id, w] of Object.entries(q.weights)) { const ww = w[bi] || 0; if (!ww || !S[id]) continue; const m = S[id]; x += ww * (m[0] * pt[0] + m[2] * pt[1] + m[4]); y += ww * (m[1] * pt[0] + m[3] * pt[1] + m[5]); s += ww; }
          return s ? [x / s, y / s] : pt;
        });
        g.strokeStyle = COL[di % COL.length]; g.fillStyle = g.strokeStyle; g.lineWidth = 1.3 / scale; g.globalAlpha = 0.75;
        for (let j = 0; j < d.rows; j++) { g.beginPath(); for (let i = 0; i < d.cols; i++) { const [x, y] = P[j * d.cols + i]; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
        for (let i = 0; i < d.cols; i++) { g.beginPath(); for (let j = 0; j < d.rows; j++) { const [x, y] = P[j * d.cols + i]; j ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
        for (const [x, y] of P) { g.beginPath(); g.arc(x, y, 2.6 / scale, 0, 7); g.fill(); }
        g.globalAlpha = 1;
      });
    }
    if (tmp) p.clips.splice(p.clips.indexOf(tmp), 1);
    return c.toDataURL("image/png");
  };
});
const frame = (o) => page.evaluate((o) => window.__frame(o), o).then((u) => Buffer.from(u.split(",")[1], "base64"));

// パラメータごとの形（params.png）: 休み・顔の向き ±1・顔の上下 ±1・体の向き ±1・目を閉じる・口を開ける
const CROP = [150, 90, 724, 1200];
const poses = [
  ["休み", {}], ["顔の向き -1", { "顔の向き": -1 }], ["顔の向き +1", { "顔の向き": 1 }], ["顔の上下 -1", { "顔の上下": -1 }], ["顔の上下 +1", { "顔の上下": 1 }],
  ["体の向き -1", { "体の向き": -1 }], ["体の向き +1", { "体の向き": 1 }], ["目を閉じる", { "左目の開き": 0, "右目の開き": 0, "左の閉じた目": 1, "右の閉じた目": 1 }], ["口を開ける", { "口の開き": 1, "開いた口": 1, "口": 0 }],
];
const tmpd = join(tmpdir(), "face_frames"); rmSync(tmpd, { recursive: true, force: true }); mkdirSync(tmpd, { recursive: true });
for (const [i, [label, values]] of poses.entries()) {
  writeFileSync(join(tmpd, `pose_${i}.png`), await frame({ clip: "左右を向く", values, crop: CROP, scale: 0.5 }));
  writeFileSync(join(tmpd, `pose_${i}_lat.png`), await frame({ clip: "左右を向く", values, lattice: true, crop: CROP, scale: 0.5 }));
}
if (args.includes("--head")) for (const [i, [, values]] of poses.entries()) writeFileSync(join(tmpd, `head_${i}.png`), await frame({ clip: "左右を向く", values, crop: [290, 110, 460, 620], scale: 1 }));
if (process.env.HIDE) for (const nm of process.env.HIDE.split(",")) writeFileSync(join(tmpd, `hide_${nm}.png`), await frame({ clip: "左右を向く", values: { "顔の向き": Number(process.env.YAW || -1), [nm]: 0 }, crop: [290, 110, 460, 620], scale: 1 }));
if (process.env.POSES) for (const [i, v] of JSON.parse(process.env.POSES).entries()) writeFileSync(join(tmpd, `dbg_${i}.png`), await frame({ clip: "左右を向く", values: v, crop: [380, 360, 280, 140], scale: 3 }));
if (process.env.FULLYAW) for (const y of process.env.FULLYAW.split(",")) writeFileSync(join(tmpd, `full_${y}.png`), await frame({ clip: "左右を向く", values: { "顔の向き": Number(y) }, crop: [0, 0, 1024, 1536], scale: 1 }));
writeFileSync(join(tmpd, "labels.json"), JSON.stringify(poses.map((q) => q[0])));
console.log("poses", tmpd);

if (video) {
  const fps = 24, n = 8 * fps;
  for (let i = 0; i < n; i++) {
    writeFileSync(join(tmpd, `a_${String(i).padStart(4, "0")}.png`), await frame({ clip: "左右を向く", time: i / fps, crop: CROP, scale: 0.75 }));
    writeFileSync(join(tmpd, `b_${String(i).padStart(4, "0")}.png`), await frame({ clip: "左右を向く", time: i / fps, lattice: true, crop: CROP, scale: 0.75 }));
    if (i % 24 === 0) console.log("frame", i);
  }
  const ff = (a) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...a]);
  ff(["-framerate", String(fps), "-i", join(tmpd, "a_%04d.png"), "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", join(out, "face.mp4")]);
  ff(["-framerate", String(fps), "-i", join(tmpd, "a_%04d.png"), "-framerate", String(fps), "-i", join(tmpd, "b_%04d.png"), "-filter_complex", "[0][1]hstack,pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", join(out, "face_lattice.mp4")]);
}
if (errs.length) console.log("errors", errs);
await browser.close(); srv.close();
