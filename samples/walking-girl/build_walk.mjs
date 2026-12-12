// 横向きに歩く少女の部品の PNG から、Web2D Rig の道具（window.web2dRig.call）だけで
// 骨・ウェイト・揺れ物・歩きのループ・まばたきを組み、プロジェクトと書き出しの zip を作る。
//
//   node samples/walking-girl/build_walk.mjs samples/walking-girl/parts --out samples/walking-girl   … このサンプルを組み直す
//   node samples/walking-girl/build_walk.mjs <部品の PNG のフォルダ> [--out 出力先] [--facing right|left] [--cycle 1.125]
//   node samples/walking-girl/build_walk.mjs --dummy [--single] [--out 出力先]   … 仮の四角い部品で組む（検査用。--single は腕・脚を1枚の絵に）
//
// 部品のファイル名は parts.mjs の PARTS（例 leg_near_thigh.png）。腕・脚は1本を1枚（leg_near.png など、parts.mjs の LIMBS）にもでき、
// そのときは腿・すね・足の3本の骨のウェイトで曲げる（つなぎ目ができない）。関節の位置は絵の幅から推し量るので、ずれたら joints.json で直す。全部同じ大きさの、キャラの位置に描いたレイヤーを基本にする。
// 切り抜いた PNG なら placement.json に {"leg_near_thigh": [左上 x, 左上 y], ...}。関節の位置を直したいときは joints.json（下の JOINT_NAMES の名前 → [x, y]）。
// 出力: walk.chara.json（ツールで開ける）、walk.zip（書き出し）、sheet.png（1周を8コマ並べた確認の絵）、report.json（検査の結果）。
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { PARTS, LIMBS, partList, dummyParts } from "./parts.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// Web2D Rig のリポジトリ（tests/serve.mjs と web/ を使う）。このフォルダの2つ上か、WEB2D_RIG_DIR
const repo = process.env.WEB2D_RIG_DIR || resolve(here, "..", "..");
if (!existsSync(join(repo, "tests", "serve.mjs"))) { console.error("Web2D Rig のリポジトリが見つかりません。WEB2D_RIG_DIR=<リポジトリ> を付けてください"); process.exit(2); }
const { serveWeb, playwright } = await import(join(repo, "tests", "serve.mjs"));

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dummy = args.includes("--dummy"), single = args.includes("--single"), src = dummy ? null : args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1]?.startsWith("--") !== true);
const out = resolve(opt("--out", dummy ? join(tmpdir(), "walk_rig_dummy" + (single ? "_single" : "")) : join(src || ".", "out")));
const facing = opt("--facing", "right"), cycle = parseFloat(opt("--cycle", "1.125"));
if (!dummy && !src) { console.error("使い方: node samples/walking-girl/build_walk.mjs <部品のフォルダ> | --dummy"); process.exit(2); }
mkdirSync(out, { recursive: true });

// ---- 部品の PNG を集める ----
const files = {};
if (dummy) Object.assign(files, dummyParts(600, 900, single));
else for (const key of [...PARTS.map((p) => p.key), ...Object.keys(LIMBS)]) { const f = join(src, key + ".png"); if (existsSync(f)) files[key] = readFileSync(f); }
const parts = partList((k) => !!files[k]);
const missing = parts.filter((p) => !files[p.key]).map((p) => p.key + ".png");
if (missing.length) { console.error("足りない部品:", missing.join(", "), dummy ? "" : `\nフォルダの中: ${readdirSync(src).join(", ")}`); process.exit(2); }
const placement = !dummy && existsSync(join(src, "placement.json")) ? JSON.parse(readFileSync(join(src, "placement.json"), "utf8")) : {};
const jointsFix = !dummy && existsSync(join(src, "joints.json")) ? JSON.parse(readFileSync(join(src, "joints.json"), "utf8")) : {};

// ---- 歩きの脚の角度 ----
// 人の実測の歩き: CMU Graphics Lab Motion Capture Database（http://mocap.cs.cmu.edu/）被験者 09 の歩き 09_12 の
// 6周を、かかとが着く時刻で合わせて平均し 32 点にしたもの。腿の前への角度（鉛直から）、ひざの曲げ（この被験者の立ち姿の
// 曲がり 10° を引く）、足の地面に対する傾き（つま先が上 +、片足立ちの真ん中を 0）。度。
const MOCAP = {"hip": [23.1, 23.2, 23.3, 22.9, 22.4, 20.7, 17.9, 14.6, 11.5, 8.7, 6.6, 5.0, 2.9, 0.2, -3.0, -6.5, -10.3, -13.9, -16.4, -17.1, -15.2, -10.5, -4.6, 1.5, 7.1, 12.2, 16.8, 20.6, 23.0, 24.3, 24.3, 24.1], "knee": [13.4, 9.8, 8.8, 10.8, 14.1, 16.7, 16.7, 15.4, 14.5, 13.7, 14.0, 14.8, 14.8, 13.9, 12.0, 9.7, 6.8, 4.4, 4.0, 6.8, 12.9, 22.7, 33.4, 42.7, 49.6, 53.5, 55.3, 53.8, 49.4, 42.3, 32.9, 23.6], "foot": [12.9, 15.9, 17.4, 12.6, 5.0, 2.8, 1.8, 0.8, 0.0, -1.0, -2.4, -4.3, -6.1, -8.0, -10.0, -12.0, -14.3, -17.1, -21.2, -27.7, -37.6, -50.4, -62.0, -67.2, -65.6, -59.1, -49.1, -38.6, -26.4, -14.3, -2.8, 7.1]};

const srv = await serveWeb();
const { chromium } = playwright();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errs = []; page.on("pageerror", (e) => errs.push(e.message)); page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
await page.goto(srv.base + "/"); await page.waitForFunction(() => window.web2dRig);

const input = {
  parts, facing, cycle, MOCAP, placement, jointsFix, keyTol: parseFloat(opt("--key-tol", "4")), keyTogether: !args.includes("--key-per-bone"), skirtRows: opt("--skirt-rows"), skirtCols: opt("--skirt-cols"), skirtKA: opt("--skirt-ka"),
  images: Object.fromEntries(Object.entries(files).filter(([k]) => parts.some((p) => p.key === k)).map(([k, b]) => [k, "data:image/png;base64," + Buffer.from(b).toString("base64")])),

};
const result = await page.evaluate(async (I) => {
  const call = window.web2dRig.call, M = await import("/js/model.js");
  const dir = I.facing === "left" ? -1 : 1, deg = Math.PI / 180;
  await call("new_project", { name: "walk" });
  await call("set_project_info", { name: "歩く少女", description: "横向きに歩く少女（部品の PNG から samples/walking-girl/build_walk.mjs で組んだ）。右向き、1周 " + I.cycle + " 秒の歩きのループとまばたき。" });

  // ---- 部品: 画像を足し、不透明な塊の輪郭を自動でとる ----
  const B = {};
  for (const { key, name } of I.parts) {
    await call("add_image", { data_url: I.images[key], name: key, chroma_key: false });
    const img = await new Promise((ok, ng) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ng; im.src = I.images[key]; });
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, sx = 0, sy = 0, n = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 128) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); sx += x; sy += y; n++; }
    if (!n) throw new Error(key + ".png が透明だけ");
    // 種の点: 重心にいちばん近い不透明な画素
    const mx = sx / n, my = sy / n; let best = null, bd = 1e18;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (d[(y * c.width + x) * 4 + 3] > 200) { const dd = (x - mx) ** 2 + (y - my) ** 2; if (dd < bd) { bd = dd; best = [x, y]; } }
    const r = await call("add_part", { image: key, auto_at: best, name });
    const [ox, oy] = I.placement[key] || [0, 0];
    if (ox || oy) { const q = window.__app.project.parts.find((p) => p.name === name); await call("update_part", { part: name, x: q.pivot[0] + ox, y: q.pivot[1] + oy }); }
    B[key] = { x0: x0 + ox, y0: y0 + oy, x1: x1 + 1 + ox, y1: y1 + 1 + oy }; const b = B[key]; b.w = b.x1 - b.x0; b.h = b.y1 - b.y0; b.cx = (b.x0 + b.x1) / 2; b.cy = (b.y0 + b.y1) / 2;
    B[key].part = r.name || name;
    // 行ごとの不透明な範囲（1枚の腕・脚の関節を推し量るため）
    B[key].rows = {}; for (let y = y0; y <= y1; y++) { let a = -1, b = -1; for (let x = x0; x <= x1; x++) if (d[(y * c.width + x) * 4 + 3] > 128) { if (a < 0) a = x; b = x; } if (a >= 0) B[key].rows[y + oy] = [a + ox, b + 1 + ox]; }
  }
  // 描く順は PARTS の順
  for (const [i, { name }] of I.parts.entries()) await call("update_part", { part: name, z: i });

  // ---- 関節の位置を部品の外接の箱から決める（joints.json で上書きできる） ----
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const front = (b) => (dir > 0 ? b.x1 : b.x0);
  const J = {};
  // 1枚の腕・脚: 行の中心から関節を推し量る（人の体の比率: 股関節は上端から 6%、足首は下端から 8%、ひざはその中間。
  // 腕は肩が上端から 5%、ひじ 45%、手首 76%、指先は下端の少し上）
  const rowMid = (b, y) => { const yy = Math.round(Math.max(b.y0, Math.min(b.y1 - 1, y))); for (let dy = 0; dy < 40; dy++) for (const q of [yy - dy, yy + dy]) if (b.rows[q]) return (b.rows[q][0] + b.rows[q][1]) / 2; return b.cx; };
  const at = (b, f) => { const y = b.y0 + b.h * f; return [rowMid(b, y), y]; };
  for (const s of ["far", "near"]) {
    const leg = B[`leg_${s}`];
    if (leg) {
      J[`hip_${s}`] = at(leg, 0.06); J[`ankle_${s}`] = [rowMid(leg, leg.y1 - leg.h * 0.11), leg.y1 - leg.h * 0.08]; J[`knee_${s}`] = at(leg, (0.06 + 0.92) / 2);
      let fx = dir > 0 ? -1e9 : 1e9; for (let y = Math.round(leg.y1 - leg.h * 0.06); y < leg.y1; y++) if (leg.rows[y]) fx = dir > 0 ? Math.max(fx, leg.rows[y][1]) : Math.min(fx, leg.rows[y][0]);
      J[`toe_${s}`] = [fx - dir * Math.abs(fx - J[`ankle_${s}`][0]) * 0.15, leg.y1 - leg.h * 0.035];
    }
    const arm = B[`arm_${s}`];
    if (arm) { J[`shoulder_${s}`] = at(arm, 0.05); J[`elbow_${s}`] = at(arm, 0.45); J[`wrist_${s}`] = at(arm, 0.76); J[`fingertip_${s}`] = at(arm, 0.96); }
  }
  for (const s of ["far", "near"]) {
    if (B[`leg_${s}`]) { /* 1枚の脚は上で決めた */ } else {
    const th = B[`leg_${s}_thigh`], sh = B[`leg_${s}_shin`], ft = B[`leg_${s}_foot`];
    J[`hip_${s}`] = [th.cx, th.y0 + th.w * 0.5];
    J[`knee_${s}`] = [(th.cx + sh.cx) / 2, (th.y1 + sh.y0) / 2];
    J[`ankle_${s}`] = [sh.cx, (sh.y1 + ft.y0) / 2];
    J[`toe_${s}`] = [front(ft) - dir * ft.w * 0.12, ft.cy];
    }
    if (B[`arm_${s}`]) continue;
    const up = B[`arm_${s}_upper`], fo = B[`arm_${s}_fore`], hd = B[`arm_${s}_hand`];
    J[`shoulder_${s}`] = [up.cx, up.y0 + up.w * 0.5];
    J[`elbow_${s}`] = [(up.cx + fo.cx) / 2, (up.y1 + fo.y0) / 2];
    J[`wrist_${s}`] = [(fo.cx + hd.cx) / 2, (fo.y1 + hd.y0) / 2];
    J[`fingertip_${s}`] = [hd.cx, hd.y1 - hd.h * 0.1];
  }
  const to = B.torso, hd = B.head;
  J.pelvis = mid(J.hip_far, J.hip_near);
  J.neck = [(to.cx + hd.cx) / 2, Math.min(to.y0 + to.w * 0.15, (to.y0 + hd.y1) / 2)];
  J.head_top = [hd.cx, hd.y0];
  J.skirt_top = [B.skirt.cx, B.skirt.y0]; J.skirt_hem = [B.skirt.cx, B.skirt.y1];
  J.hair_root = [B.hair_back.cx, B.hair_back.y0 + B.hair_back.h * 0.3]; J.hair_tip = [B.hair_back.cx, B.hair_back.y1];
  // ポニーテール: 頭の中心に近い端を根元に、長い向きに2本の骨
  { const p = B.ponytail, hc = [hd.cx, hd.cy], ends = p.h >= p.w ? [[p.cx, p.y0], [p.cx, p.y1]] : [[p.x0, p.cy], [p.x1, p.cy]];
    const d2 = (a) => (a[0] - hc[0]) ** 2 + (a[1] - hc[1]) ** 2; const [r0, r1] = d2(ends[0]) <= d2(ends[1]) ? ends : [ends[1], ends[0]];
    J.ponytail_root = r0; J.ponytail_mid = mid(r0, r1); J.ponytail_tip = r1; }
  J.ribbon_root = [B.ribbon.cx + dir * B.ribbon.w * 0.25, B.ribbon.cy]; J.ribbon_tip = [B.ribbon.cx - dir * B.ribbon.w * 0.5, B.ribbon.cy];
  Object.assign(J, I.jointsFix);

  // ---- 骨 ----
  const bone = (name, parent, a, b) => call("add_bone", { name, parent, x: a[0], y: a[1], tip_x: b[0], tip_y: b[1] });
  await bone("腰", undefined, J.pelvis, J.neck);
  await bone("頭", "腰", J.neck, J.head_top);
  const side = { far: "奥", near: "手前" };
  for (const s of ["far", "near"]) {
    const n = side[s];
    await bone(`${n}の腿`, "腰", J[`hip_${s}`], J[`knee_${s}`]);
    await bone(`${n}のすね`, `${n}の腿`, J[`knee_${s}`], J[`ankle_${s}`]);
    await bone(`${n}の足`, `${n}のすね`, J[`ankle_${s}`], J[`toe_${s}`]);
    await bone(`${n}の上腕`, "腰", J[`shoulder_${s}`], J[`elbow_${s}`]);
    await bone(`${n}の前腕`, `${n}の上腕`, J[`elbow_${s}`], J[`wrist_${s}`]);
    await bone(`${n}の手`, `${n}の前腕`, J[`wrist_${s}`], J[`fingertip_${s}`]);
  }
  await bone("スカート", "腰", J.skirt_top, J.skirt_hem);
  await bone("後ろ髪", "頭", J.hair_root, J.hair_tip);
  await bone("ポニーテール1", "頭", J.ponytail_root, J.ponytail_mid);
  await bone("ポニーテール2", "ポニーテール1", J.ponytail_mid, J.ponytail_tip);
  await bone("リボン", "頭", J.ribbon_root, J.ribbon_tip);

  // ---- ウェイト: 部品は1つの骨に固く付ける（ポニーテールだけ2本の骨で曲がる） ----
  const RIGID = { torso: "腰", skirt: "スカート", head: "頭", eye_open: "頭", eye_closed: "頭", ribbon: "リボン", hair_back: "後ろ髪" };
  for (const s of ["far", "near"]) for (const [k, b] of [["leg_%_thigh", "腿"], ["leg_%_shin", "すね"], ["leg_%_foot", "足"], ["arm_%_upper", "上腕"], ["arm_%_fore", "前腕"], ["arm_%_hand", "手"]]) RIGID[k.replace("%", s)] = `${side[s]}の${b}`;
  for (const [k, b] of Object.entries(RIGID)) if (B[k]) await call("set_weights", { part: B[k].part, mode: "rigid", bones: [b] });
  // 1枚の腕・脚は3本の骨のウェイト（骨からの距離で自動、関節のまわりで混ざる）
  for (const s of ["far", "near"]) {
    if (B[`leg_${s}`]) {
      // 1枚の脚: ひざのまわりは腿とすねをなめらかに混ぜ、足首より下（靴）は足の骨だけにする（かかとが地面からずれないように）
      const mesh = await call("get_mesh", { part: B[`leg_${s}`].part }), kn = J[`knee_${s}`][1], an = J[`ankle_${s}`][1], hp = J[`hip_${s}`][1];
      const sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)), bk = (an - hp) * 0.1, ba = 10;
      const wt = [], ws = [], wf = [];
      for (const [, y] of mesh.rest_vertices) { const f = sm((y - (an - ba)) / (2 * ba)), u = sm((y - (kn - bk)) / (2 * bk)); wf.push(f); ws.push((1 - f) * u); wt.push((1 - f) * (1 - u)); }
      await call("set_weights", { part: B[`leg_${s}`].part, mode: "manual", weights: { [`${side[s]}の腿`]: wt, [`${side[s]}のすね`]: ws, [`${side[s]}の足`]: wf } });
    }
    if (B[`arm_${s}`]) await call("set_weights", { part: B[`arm_${s}`].part, mode: "auto", bones: ["上腕", "前腕", "手"].map((b) => `${side[s]}の${b}`) });
  }
  await call("set_weights", { part: B.ponytail.part, mode: "auto", bones: ["ポニーテール1", "ポニーテール2"] });

  // ---- 揺れ物 ----
  await call("update_bone", { bone: "ポニーテール1", spring: { freq: 2.2, damping: 0.3, mix: 1 } });
  await call("update_bone", { bone: "ポニーテール2", spring: { freq: 2.6, damping: 0.25, mix: 1 } });
  await call("update_bone", { bone: "リボン", spring: { freq: 3.2, damping: 0.3, mix: 0.8 } });
  await call("update_bone", { bone: "スカート", spring: { freq: 3.0, damping: 0.45, mix: 0.5 } });
  await call("update_bone", { bone: "後ろ髪", spring: { freq: 2.6, damping: 0.45, mix: 0.4 } });

  // ---- 歩き: 2周（まばたきを1回入れるため）。1周を 32 等分した各点にキー ----
  // 1. 実測の歩きの角度（MOCAP）で姿勢を作り、低い方の足が地面に着く高さに腰を上下させる。腕は同じ側の脚と逆に振る。
  // 2. 立ち足（かかとが着いてからつま先が離れるまで、1周の 0〜0.625）は、かかと → つま先を地面に沿って一定の速さで
  //    後ろへ動かし、腿とすねを2本の骨の IK で解き直す（実測のままだと体型の違いで立ち足が前後に滑る）。
  // 3. つま先が離れた後・かかとが着く前の数点は、IK の角度と実測の角度の差を少しずつ減らしてつなぐ。
  const p = window.__app.project, L = I.cycle * 2, N = 32, steps = N * 2, STANCE = 0.625;
  await call("add_clip", { name: "歩き", length: L, loop: true, interp: "smooth" });
  const clip = p.clips.find((c) => c.name === "歩き");
  const cr = (arr, ph) => { const n = arr.length, x = ((ph % 1) + 1) % 1 * n, i = Math.floor(x), u = x - i, g = (k) => arr[((i + k) % n + n) % n];
    return 0.5 * (2 * g(0) + (-g(-1) + g(1)) * u + (2 * g(-1) - 5 * g(0) + 4 * g(1) - g(2)) * u * u + (-g(-1) + 3 * g(0) - 3 * g(1) + g(2)) * u * u * u); };
  const W0 = M.poseWorld(p, {}), bn = (nm) => p.bones.find((b) => b.name === nm), ang = (b) => Math.atan2(W0[b.id][1], W0[b.id][0]), pos = (b) => [W0[b.id][4], W0[b.id][5]];
  const feet = p.parts.filter((q) => q.name.endsWith("の足") || q.name.endsWith("の脚"));
  const lowest = (pose) => { const { S } = M.skinMatrices(p, pose); return Math.max(...feet.flatMap((q) => M.skinnedVerts(p, q, S).map((v) => v[1]))); };
  const ground = lowest({});
  // 角度の曲線から、各点の骨の回転（休みからのずれ、ラジアン）
  const curve = (ph) => {
    const o = {};
    for (const [s, off] of [["near", 0], ["far", 0.5]]) {
      const g = ph + off, n = side[s], sh = -14 * Math.cos(2 * Math.PI * g) + 2;
      { const th = cr(I.MOCAP.hip, g), kn = cr(I.MOCAP.knee, g), ft = cr(I.MOCAP.foot, g);
        o[`${n}の腿`] = -dir * th * deg; o[`${n}のすね`] = dir * kn * deg;
        // 足の骨は、地面に対する傾きが実測と同じになるように（腿とすねの回転を差し引く）
        o[`${n}の足`] = -dir * ft * deg - o[`${n}の腿`] - o[`${n}のすね`]; }
      o[`${n}の上腕`] = -dir * sh * deg; o[`${n}の前腕`] = -dir * (14 + 0.6 * Math.max(0, sh)) * deg;
    }
    const tw = 1.2 * Math.sin(4 * Math.PI * ph);
    o["腰"] = dir * tw * deg; o["頭"] = -dir * tw * 0.8 * deg;
    return o;
  };
  const toPose = (rots, y = 0) => { const pose = {}; for (const [nm, r] of Object.entries(rots)) pose[bn(nm).id] = { rot: r }; pose[bn("腰").id] = { ...(pose[bn("腰").id] || {}), y }; return pose; };
  const worldOf = (pose, nm) => { const W = M.poseWorld(p, pose), m = W[bn(nm).id]; return { a: Math.atan2(m[1], m[0]), p: [m[4], m[5]] }; };
  const phs = Array.from({ length: N }, (_, i) => i / N);
  const base = phs.map((ph) => { const r = curve(ph), y = ground - lowest(toPose(r)); return { r, y }; });
  // 立ち足の目標: 地面に着く点（かかと → つま先）が一定の速さで後ろへ動く。足の角度も決める
  const stance = phs.map(() => []);   // 点 k ごとの [{ n, tgt, footA }]
  const legs = {};
  for (const s of ["near", "far"]) {
    const n = side[s], off = s === "near" ? 0 : 0.5, th = bn(`${n}の腿`), sn = bn(`${n}のすね`), ft = bn(`${n}の足`);
    const Lt = th.length, Ls = sn.length, dTS = ang(sn) - ang(th), dSF = ang(ft) - ang(sn);
    legs[n] = { Lt, Ls, dTS, dSF };
    // 足の部品の頂点を足の骨から見た位置に直す（足の骨の向きが前、y が下）
    const fpart = p.parts.find((q) => q.name === `${n}の足` || q.name === `${n}の脚`), FW = W0[ft.id], fa0 = Math.atan2(FW[1], FW[0]), fp0 = [FW[4], FW[5]];
    const local = M.restVerts(fpart).map((v) => { const dx = v[0] - fp0[0], dy = v[1] - fp0[1]; return [Math.cos(-fa0) * dx - Math.sin(-fa0) * dy, Math.sin(-fa0) * dx + Math.cos(-fa0) * dy]; });
    // かかと・つま先は休みの姿勢（足が地面に平らに置かれている）で下端にある頂点の、後ろ端と前端
    const rv = M.restVerts(fpart), bottom = Math.max(...rv.map((v) => v[1])), lowI = rv.map((v, i) => i).filter((i) => rv[i][1] > bottom - 3);
    const heel = local[lowI.reduce((m, i) => (rv[i][0] * dir < rv[m][0] * dir ? i : m))], toe = local[lowI.reduce((m, i) => (rv[i][0] * dir > rv[m][0] * dir ? i : m))];
    const rot = (v, a) => [Math.cos(a) * v[0] - Math.sin(a) * v[1], Math.sin(a) * v[0] + Math.cos(a) * v[1]];
    const footAt = (k) => worldOf(toPose(base[k].r, base[k].y), `${n}の足`);
    const iOf = (g) => Math.round((((g - off) % 1 + 1) % 1) * N) % N;   // 脚の位相 g の点の番号
    // かかと（0〜HEELOFF）→ つま先（HEELOFF〜STANCE）。速さは曲線の姿勢で立ち足の間に足首が動く距離から
    const HEELOFF = 0.3, A0 = footAt(iOf(0)), A1 = footAt(iOf(STANCE)), v = (A1.p[0] - A0.p[0]) / STANCE;
    const h0 = A0.p[0] + rot(heel, A0.a)[0], toeStart = h0 + v * HEELOFF + (rot(toe, fa0)[0] - rot(heel, fa0)[0]);
    for (let j = 0; j <= Math.round(STANCE * N); j++) {
      const ph = j / N, k = iOf(ph);
      // 足の地面に対する角度: かかとで着く間はつま先が上か平ら、0.12〜HEELOFF は平ら、その後はかかとが上
      let rel = Math.atan2(Math.sin(footAt(k).a - fa0), Math.cos(footAt(k).a - fa0)) * dir;
      rel = ph < 0.12 ? Math.min(rel, 0) : ph < HEELOFF - 1e-9 ? 0 : Math.max(rel, 0);
      const footA = fa0 + rel * dir, useToe = ph >= HEELOFF - 1e-9, o = rot(useToe ? toe : heel, footA);
      const cx = useToe ? toeStart + v * (ph - HEELOFF) : h0 + v * ph;
      const lowY = Math.max(...local.map((v) => rot(v, footA)[1])); stance[k].push({ n, tgt: [cx - o[0], ground - lowY], footA });
    }
  }
  const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
  // 腰の高さ: 実測の脚の角度のまま、低い方の足が地面に着く高さ（前後の点と軽くならす）。立ち足は下の IK で地面に合わせる
  { const y0 = base.map((b) => ground - lowest(toPose(b.r, 0)));
    base.forEach((b, k) => { b.y = 0.25 * y0[(k + N - 1) % N] + 0.5 * y0[k] + 0.25 * y0[(k + 1) % N]; }); }
  for (const [k, b] of base.entries()) {
    // 立ち足を2本の骨の IK で目標へ
    for (const { n, tgt, footA } of stance[k]) {
      const { Lt, Ls, dTS, dSF } = legs[n], th = worldOf(toPose(b.r, b.y), `${n}の腿`), hip = th.p;
      let dx = tgt[0] - hip[0], dy = tgt[1] - hip[1], d = Math.hypot(dx, dy); const dm = (Lt + Ls) * 0.999; if (d > dm) { dx *= dm / d; dy *= dm / d; d = dm; }
      const b0 = Math.atan2(dy, dx), c = Math.acos(Math.max(-1, Math.min(1, (Lt * Lt + d * d - Ls * Ls) / (2 * Lt * d))));
      const cand = [b0 + c, b0 - c].map((tA) => { const kn = [hip[0] + Lt * Math.cos(tA), hip[1] + Lt * Math.sin(tA)]; return { tA, sA: Math.atan2(hip[1] + dy - kn[1], hip[0] + dx - kn[0]) }; });
      // ひざが前に出る方（右向きなら、腿から見てすねが時計回り＝ひざの曲げが +）
      const best = cand.find((q) => wrap(q.sA - q.tA) * dir >= 0) || cand[0];
      const parentA = th.a - b.r[`${n}の腿`];
      b.r[`${n}の腿`] = wrap(best.tA - parentA); b.r[`${n}のすね`] = wrap(best.sA - best.tA - dTS); b.r[`${n}の足`] = wrap(footA - best.sA - dSF);
    }
  }
  // 立ち足の最後（つま先が離れる点）と最初（かかとが着く点）で、地面に合わせた角度と実測の角度の差を、
  // 振り出しの側へ少しずつ減らしながら足す（値も速さもつながり、ひざが行き来しない）
  for (const n of Object.keys(legs)) {
    const inSt = (k) => stance[((k % N) + N) % N].some((x) => x.n === n), nm = ["腿", "すね", "足"].map((x) => `${n}の${x}`);
    const cur = (k) => curve(k / N);
    for (let k = 0; k < N; k++) {
      const sm = (x) => x * x * (3 - 2 * x);
      if (inSt(k) && !inSt(k + 1)) { const d = nm.map((x) => wrap(base[k].r[x] - cur(k)[x])), M = 7;
        for (let i = 1; i <= M; i++) { const kk = (k + i) % N; if (inSt(kk)) break; nm.forEach((x, j) => { base[kk].r[x] += d[j] * (1 - sm(i / (M + 1))); }); } }
      if (inSt(k) && !inSt(k - 1)) { const d = nm.map((x) => wrap(base[k].r[x] - cur(k)[x])), M = 3;
        for (let i = 1; i <= M; i++) { const kk = (k - i + N) % N; if (inSt(kk)) break; nm.forEach((x, j) => { base[kk].r[x] += d[j] * (1 - sm(i / (M + 1))); }); } }
    }
  }
  // 振り出しの間の脚の角度を前後の点となめらかにつなぐ（立ち足の最後の IK の姿勢から曲線の姿勢へ跳ばないように）。立ち足の点は動かさない
  for (const n of Object.keys(legs)) for (let pass = 0; pass < 3; pass++) {
    const nm = ["腿", "すね", "足"].map((x) => `${n}の${x}`), old = base.map((b) => nm.map((x) => b.r[x]));
    // 立ち足の最後の点（つま先が離れる直前）も混ぜる: ひざが曲がる → 伸びる → また曲がる、の戻りを消す
    const fixed = (k) => stance[k].some((x) => x.n === n) && stance[(k + 1) % N].some((x) => x.n === n);
    base.forEach((b, k) => { if (fixed(k)) return;
      const a = old[(k + N - 1) % N], c = old[(k + 1) % N];
      nm.forEach((x, j) => { b.r[x] = 0.25 * a[j] + 0.5 * old[k][j] + 0.25 * c[j]; }); });
  }
  for (const n of Object.keys(legs)) {
    // 足首の回転も、振り出しの間は前後の点となめらかにつなぐ（蹴り出しの角度から振り出しの角度へ急に戻らない）
    for (let pass = 0; pass < 4; pass++) {
      const old = base.map((b) => b.r[`${n}の足`]);
      base.forEach((b, k) => { if (stance[k].some((x) => x.n === n)) return; b.r[`${n}の足`] = 0.25 * old[(k + N - 1) % N] + 0.5 * old[k] + 0.25 * old[(k + 1) % N]; });
    }
  }
  // キーを打つ
  const keys = [], ys = [];
  for (let i = 0; i <= steps; i++) {
    const t = Math.round((i / steps) * L * 1e4) / 1e4, b = base[i % N], y = Math.round(b.y * 100) / 100;
    ys.push(y);
    for (const [nm, r] of Object.entries(b.r)) keys.push({ kind: "bone", target: nm, channel: "rot", time: t, value: Math.round(r * 1e5) / 1e5 });
    keys.push({ kind: "bone", target: "腰", channel: "y", time: t, value: y });
  }
  await call("set_keys", { clip: "歩き", keys });

  // ---- スカート全体を格子で曲げる: 腿が前（後ろ）へ出た角度に合わせて、裾の前（後ろ）を押し出す ----
  {
    const SK = B.skirt.part, MAXD = 40, hemD = J.skirt_hem[1] - J.pelvis[1], cols = +(I.skirtCols || 7), rows = +(I.skirtRows || 6), KA = +(I.skirtKA || 1.7);
    const dfm = await call("add_deformer", { parts: [SK], cols, rows, name: "スカートの格子" });
    const push = Math.max(20, hemD * Math.sin(MAXD * deg) - 30);
    // 扇の要: スカートの腰の幅と裾の幅から、左右の端の線が交わる点（腰の中央の上）
    const sv = M.restVerts(p.parts.find((q) => q.id === SK || q.name === SK)), sy0 = Math.min(...sv.map((v) => v[1])), sy1 = Math.max(...sv.map((v) => v[1]));
    const band = (y0, y1) => { const xs = sv.filter((v) => v[1] >= y0 && v[1] <= y1).map((v) => v[0]); return [Math.min(...xs), Math.max(...xs)]; };
    const wb = band(sy0, sy0 + 0.1 * (sy1 - sy0)), hb = band(sy1 - 0.1 * (sy1 - sy0), sy1);
    const waistY = sy0, hemY = sy1, waistW = wb[1] - wb[0], waistC = (wb[0] + wb[1]) / 2, hemW = hb[1] - hb[0];
    const apex = [waistC, waistY - (hemY - waistY) * waistW / Math.max(1, hemW - waistW)], hemLen = hemY - waistY;
    for (const [pn, side] of [["スカート前", 1], ["スカート後", -1]]) {
      await call("add_param", { name: pn, min: 0, max: MAXD, default: 0, description: `腿が${side > 0 ? "前" : "後ろ"}へ出た角度（度）。裾の${side > 0 ? "前" : "後ろ"}を押し出す` });
      // スカートは腰から裾へ扇形に広がるひだの線でできている。格子の点を、その点を通るひだの線（扇の要から引いた直線）の上の
      // 布として扱い、腰の線からの道のりを保ったまま線を曲げる＝丈が伸びない。前の端ほど大きく、裾ほど大きく曲げる（裾が前へ出ると上がる）
      const d = p.deformers.find((x) => x.id === dfm.id), offs = [];
      const amax = Math.asin(Math.min(0.95, push / hemLen)) * KA;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const P = [d.x + (d.w * i) / (cols - 1), d.y + (d.h * j) / (rows - 1)];
        let e = [P[0] - apex[0], P[1] - apex[1]]; const el = Math.hypot(...e); e = [e[0] / el, e[1] / el];
        const A = [apex[0] + (e[0] * (waistY - apex[1])) / e[1], waistY], rho = (P[1] - waistY) / e[1], Lline = (hemY - waistY) / e[1];
        if (rho <= 0) { offs.push([0, 0]); continue; }
        const u = Math.max(0, Math.min(1, (A[0] - (waistC - waistW / 2)) / waistW)), hf = (side * dir > 0 ? u : 1 - u) ** 1.5;
        const a = side * dir * amax * (0.35 + 0.65 * hf), n = 40;
        let x = A[0], y = A[1];
        for (let k = 0; k < n; k++) { const sg = ((k + 0.5) / n) * rho, th = a * Math.min(1.3, sg / Lline) ** 0.8, ds = rho / n;
          x += ds * (e[0] * Math.cos(th) + e[1] * Math.sin(th)); y += ds * (-e[0] * Math.sin(th) + e[1] * Math.cos(th)); }
        offs.push([x - P[0], y - P[1]]);
      }
      await call("set_shape", { param: pn, value: MAXD, target_kind: "deformer", target: dfm.id, offsets: offs });
    }
    const pk = [];
    for (let i = 0; i <= steps; i++) {
      const t = Math.round((i / steps) * L * 1e4) / 1e4, b = base[i % N];
      const fw = ["奥", "手前"].map((n) => -dir * b.r[`${n}の腿`] / deg);
      const f = Math.min(MAXD, Math.max(0, ...fw)), bk = Math.min(MAXD, Math.max(0, ...fw.map((v) => -v)));
      pk.push({ kind: "param", target: "スカート前", time: t, value: Math.round(f * 100) / 100 }, { kind: "param", target: "スカート後", time: t, value: Math.round(bk * 100) / 100 });
    }
    await call("set_keys", { clip: "歩き", keys: pk });
  }

  // ---- まばたき: 1.3 秒から 0.12 秒だけ閉じた目 ----
  const eyeO = B.eye_open.part, eyeC = B.eye_closed.part, tb = Math.min(1.3, L * 0.65);
  await call("set_keys", { clip: "歩き", keys: [
    { kind: "part", target: eyeO, channel: "visible", time: 0, value: true }, { kind: "part", target: eyeC, channel: "visible", time: 0, value: false },
    { kind: "part", target: eyeO, channel: "visible", time: tb, value: false }, { kind: "part", target: eyeC, channel: "visible", time: tb, value: true },
    { kind: "part", target: eyeO, channel: "visible", time: tb + 0.12, value: true }, { kind: "part", target: eyeC, channel: "visible", time: tb + 0.12, value: false },
  ] });
  await call("update_part", { part: eyeC, visible: false });
  await call("update_clip", { clip: "歩き", name: "歩き" });
  // キーを減らす: 全部の骨で同じ時刻にキーを残し、骨の位置のずれ --key-tol px（既定 4、0 で減らさない）以内（毎コマのキーは手で直しにくいため）
  const simp = I.keyTol > 0 ? await call("simplify_keys", { clip: "歩き", tolerance: I.keyTol, param_tolerance: 0.5, same_times: I.keyTogether }) : { keys_before: 0, keys_after: 0 };

  // ---- 検査に使う値 ----
  const boneAt = (nm) => p.bones.find((b) => b.name === nm);
  const tipOf = (W, b) => { const m = W[b.id]; return [m[0] * b.length + m[4], m[1] * b.length + m[5]]; };
  const rootOf = (W, b) => [W[b.id][4], W[b.id][5]];
  // 子の骨の根元が親の骨の先にあるか（腕・脚の鎖）
  const chain = [];
  for (const s of ["奥", "手前"]) for (const [a, b] of [["腿", "すね"], ["すね", "足"], ["上腕", "前腕"], ["前腕", "手"]]) {
    const pa = boneAt(`${s}の${a}`), ch = boneAt(`${s}の${b}`);
    for (const t of [0, 0.3, 0.7, 1.1]) { const W = M.poseWorld(p, M.clipPose(p, clip, t, { physics: false })); const e = tipOf(W, pa), r = rootOf(W, ch); chain.push(Math.hypot(e[0] - r[0], e[1] - r[1])); }
  }
  // 立ち足の滑り: 地面に着いている足の下端の点の横の速さ（一定なら歩く速さ）
  const fps = 60, contact = [];
  for (let f = 0; f < L * fps; f++) {
    const t = f / fps, pose = M.clipPose(p, clip, t, { physics: false }), { S } = M.skinMatrices(p, pose);
    let low = null; for (const q of feet) M.skinnedVerts(p, q, S).forEach((v, vi) => { if (!low || v[1] > low.y) low = { x: v[0], y: v[1], id: q.name + ":" + vi }; });
    contact.push({ t, ...low });
  }
  const st = M.clipPartState(p, clip, tb + 0.05), st0 = M.clipPartState(p, clip, 0.2);
  const pid = (nm) => p.parts.find((q) => q.name === nm).id;
  return {
    perFoot: base.map((b) => { const { S } = M.skinMatrices(p, toPose(b.r, b.y)); return feet.map((q) => Math.round(Math.max(...M.skinnedVerts(p, q, S).map((v) => v[1])) - ground)); }),
    keys: [simp.keys_before, simp.keys_after], joints: J, ground, rootY: ys, chainGap: Math.max(...chain), contact,
    blink: { closedAtBlink: st[pid(eyeC)].visible, openAtBlink: st[pid(eyeO)].visible, closedBefore: st0[pid(eyeC)].visible, openBefore: st0[pid(eyeO)].visible },
    springs: p.bones.filter((b) => b.spring).map((b) => b.name),
    unweighted: p.parts.filter((q) => !Object.keys(q.weights).length).map((q) => q.name),
    legLen: Math.hypot(...[0, 1].map((i) => J.hip_near[i] - J.ankle_near[i])),
  };
}, input);

// ---- 書き出し・保存・確認の絵 ----
const proj = await page.evaluate(() => window.web2dRig.call("get_project_json", { include_images: true }));
writeFileSync(join(out, "walk.chara.json"), JSON.stringify(proj));
const z = await page.evaluate(() => window.web2dRig.call("export_zip", { download: false, return_base64: true, spritesheet: true, fps: 24 }));
// 保存する zip はスプライトシートなし（character.json・parts/・FORMAT.md・project.chara.json）。検査は上のスプライトつきで行う
const zs = await page.evaluate(() => window.web2dRig.call("export_zip", { download: false, return_base64: true, spritesheet: false }));
writeFileSync(join(out, "walk.zip"), Buffer.from(zs.base64, "base64"));
const sheet = await page.evaluate(async ([cycle, ground]) => {
  const n = 8, sz = 360, frames = [];
  for (let i = 0; i < n; i++) frames.push(await window.web2dRig.call("render_frame", { clip: "歩き", time: (i / n) * cycle, max_size: sz }));
  const ims = await Promise.all(frames.map(async (f) => createImageBitmap(await (await fetch(f.dataUrl)).blob())));
  const w = Math.max(...ims.map((m) => m.width)), h = Math.max(...ims.map((m) => m.height));
  const c = new OffscreenCanvas(w * n, h + 24), g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  ims.forEach((m, i) => { g.drawImage(m, i * w, 0); g.fillStyle = "#555"; g.font = "16px sans-serif"; g.fillText(`${i}/8`, i * w + 8, h + 18); });
  // 地面の線（休みの姿勢の足の下端）
  g.strokeStyle = "#e33"; g.lineWidth = 1;
  frames.forEach((f, i) => { const y = f.origin[1] + ground * f.scale; g.beginPath(); g.moveTo(i * w, y); g.lineTo(i * w + w, y); g.stroke(); });
  const b = await c.convertToBlob({ type: "image/png" }); const u = new Uint8Array(await b.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s);
}, [cycle, result.ground]);
writeFileSync(join(out, "sheet.png"), Buffer.from(sheet, "base64"));

// ---- 検査 ----
const checks = [];
const ok = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
ok("ページのエラーなし", errs.length === 0, errs.slice(0, 3));
ok("全部の部品に骨が付いている", result.unweighted.length === 0, result.unweighted);
ok("腕・脚の関節がつながっている（子の根元が親の先から 0.5px 以内）", result.chainGap < 0.5, result.chainGap.toFixed(3) + "px");
ok("揺れ物 5 本（ポニーテール2・リボン・スカート・後ろ髪）", result.springs.length === 5, result.springs);
ok("まばたき: 閉じた目と開いた目が入れ替わる", result.blink.closedAtBlink && !result.blink.openAtBlink && !result.blink.closedBefore && result.blink.openBefore, result.blink);
const dy = result.contact.map((c) => Math.abs(c.y - result.ground)), maxDy = Math.max(...dy);
ok("どのコマも低い方の足が地面に着く（脚の長さの 3% 以内）", maxDy < result.legLen * 0.03, `${maxDy.toFixed(2)}px / 脚 ${result.legLen.toFixed(0)}px`);
// 立ち足が後ろへ動く速さ（ほぼ一定で、前へ戻らない＝滑りがない）。キーの間はなめらか補間なので、平均の ±35% を許す
// 同じ足の同じ頂点が続けて地面に着いているコマの間だけを比べる（かかと → つま先へ着く点が移るのは滑りではない）
const vx = []; for (let i = 1; i < result.contact.length; i++) { const a = result.contact[i - 1], b = result.contact[i]; if (a.id === b.id) vx.push((b.x - a.x) * 60); }
const back = vx.map((v) => -Math.sign(facing === "left" ? -1 : 1) * v), mean = back.reduce((s, v) => s + v, 0) / back.length;
const forwardFrames = back.filter((v) => v < 0).length;
ok("立ち足は前へ戻らない（後ろへ動き続ける）", forwardFrames <= back.length * 0.05, `前へ動いたコマ ${forwardFrames}/${back.length}`);
ok("書き出しの zip がある", z.files.some((f) => f.path === "character.json") && z.files.some((f) => f.path.startsWith("sprites/")), z.files.length + " ファイル");
const sorted = [...back].sort((a, b) => a - b), q = (f) => Math.round(sorted[Math.floor(f * (sorted.length - 1))]);
ok("立ち足の後ろへ動く速さがほぼ一定（90% 点 / 10% 点 が 1.25 以下＝地面の上で滑って見えない）", q(0.9) / Math.max(1, q(0.1)) <= 1.25, [q(0.1), q(0.5), q(0.9)]);
const sink = Math.max(...result.perFoot.flat());
ok("キーの姿勢でどちらの足も地面にめり込まない（2px 以内）", sink <= 2, sink + "px");
const report = { facing, cycle, keys_before_after: result.keys, walkSpeed_px_per_s: Math.round(mean), stanceSpeed_p10_p50_p90: [q(0.1), q(0.5), q(0.9)], ground: result.ground, legLen: Math.round(result.legLen), joints: result.joints, rootY: result.rootY, checks };
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
for (const c of checks) console.log(c.pass ? "ok" : "NG", c.name, c.pass ? "" : JSON.stringify(c.detail));
console.log(`キー ${result.keys[0]} → ${result.keys[1]}（--key-tol ${input.keyTol}px）`);
console.log(`歩く速さ（立ち足が後ろへ動く平均）${Math.round(mean)} px/秒 → ゲームの移動速度の目安。出力: ${out}`);
await browser.close(); srv.close?.();
process.exit(checks.every((c) => c.pass) ? 0 : 1);
