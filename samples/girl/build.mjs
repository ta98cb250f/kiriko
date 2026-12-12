// サンプルの少女キャラ「ミオ」を作り直す: node samples/girl/build.mjs   （Playwright と Chromium が要る。GIF には ffmpeg が要る）
// 1. art.mjs の部品の絵を、部品を並べた1枚の透過 PNG（mio_parts.png）にする。
// 2. ツールを開き、AI の道具（window.web2dRig.call。WebMCP と同じ道具）だけで、切り出し・配置・骨・ウェイト・揺れ物・アニメを組む。
// 3. プロジェクト（mio.chara.json）と書き出しの zip（mio.zip）を保存し、zip を再生の見本だけで描いて README の GIF（mio.gif）を作る。
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { PARTS, DEFS, W, H, ARM } from "./art.mjs";
import { serveWeb, playwright } from "../../tests/serve.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = playwright();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const srv = await serveWeb();
const mx = (x) => W - x; // 左右反転（キャラの左側）

try {
  // ---------- 1. 部品を並べた素材の画像 ----------
  const page = await browser.newPage();
  const atlas = await page.evaluate(async ({ parts, defs, W, H }) => {
    const load = (svg) => new Promise((ok, ng) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ng; im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
    const cv = new OffscreenCanvas(W, H), g = cv.getContext("2d", { willReadFrequently: true });
    const cut = [];
    for (const p of parts) {
      g.clearRect(0, 0, W, H);
      g.drawImage(await load(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${defs}${p.svg}</svg>`), 0, 0);
      const d = g.getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      cut.push({ name: p.name, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, bmp: await createImageBitmap(cv, x0, y0, x1 - x0 + 1, y1 - y0 + 1) });
    }
    // 棚詰め（高い順に左から並べ、部品の間を 8px 空ける）
    const AW = 1024, gap = 8, order = [...cut].sort((a, b) => b.h - a.h);
    let x = gap, y = gap, rowH = 0;
    for (const c of order) {
      if (x + c.w + gap > AW) { x = gap; y += rowH + gap; rowH = 0; }
      c.ax = x; c.ay = y; x += c.w + gap; rowH = Math.max(rowH, c.h);
    }
    const AH = y + rowH + gap, out = new OffscreenCanvas(AW, AH), og = out.getContext("2d");
    for (const c of cut) og.drawImage(c.bmp, c.ax, c.ay);
    const blob = await out.convertToBlob({ type: "image/png" }), buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { png: btoa(s), width: AW, height: AH, layout: cut.map(({ bmp, ...c }) => c) };
  }, { parts: PARTS, defs: DEFS, W, H });
  writeFileSync(join(here, "mio_parts.png"), Buffer.from(atlas.png, "base64"));
  console.log(`素材の画像 ${atlas.width}x${atlas.height}、部品 ${atlas.layout.length}`);

  // ---------- 2. 道具だけで組む ----------
  await page.goto(srv.base + "/"); await page.waitForFunction(() => window.web2dRig);
  const call = (name, input = {}) => page.evaluate(([n, i]) => window.web2dRig.call(n, i), [name, input]);
  await call("new_project", { name: "mio" });
  await call("set_project_info", { description: "Web2D Rig のサンプル。少女「ミオ」の正面の姿。部品 20・骨 13。アニメは 待機（息・まばたき・髪の揺れ）と 手を振る。" });
  const im = await call("add_image", { data_url: "data:image/png;base64," + atlas.png, name: "mio_parts.png" });
  // 細い部品（横髪・腕・脚）は頂点を細かくして曲げやすくする
  const STEP = { "右の横髪": 12, "左の横髪": 12, "胴": 24, "後ろ髪": 30 };
  for (const [i, c] of atlas.layout.entries()) {
    if (STEP[c.name]) await call("set_project_info", { mesh_step: STEP[c.name] });
    else await call("set_project_info", { mesh_step: 40 });
    await call("add_part", { image: im.id, rect: [c.ax - 2, c.ay - 2, c.w + 4, c.h + 4], name: c.name });
    // 素材の画像の左上 (ax,ay) が、組み上がった姿の (x,y) に来るように置く。z は art.mjs の並び（後ろほど手前）
    await call("update_part", { part: c.name, pivot: [c.ax, c.ay], x: c.x, y: c.y, z: PARTS.findIndex((p) => p.name === c.name) });
  }
  for (const n of ["右手（開く）", "閉じた目", "開いた口"]) await call("update_part", { part: n, visible: false });

  // 骨（組み上がった姿の座標）。腕と脚はキャラの右（画面の左）を ARM の点から作り、左は反転
  const bone = (name, parent, [x, y], [tx, ty], extra = {}) => call("add_bone", { name, ...(parent ? { parent } : {}), x, y, tip_x: tx, tip_y: ty, ...extra });
  await bone("腰", null, [240, 520], [240, 440], { description: "全体の根。スカートの付け根" });
  await bone("胸", "腰", [240, 440], [240, 300], { description: "胴の上。息で伸び縮みする" });
  await bone("頭", "胸", [240, 290], [240, 110], { description: "首の付け根を中心に傾く" });
  for (const [side, m] of [["右", (x) => x], ["左", mx]]) {
    const P = (p) => [m(p[0]), p[1]];
    await bone(`${side}上腕`, "胸", P(ARM.shoulder), P(ARM.elbow));
    await bone(`${side}前腕`, `${side}上腕`, P(ARM.elbow), P(ARM.wrist));
    await bone(`${side}手`, `${side}前腕`, P(ARM.wrist), P(ARM.hand));
    await bone(`${side}脚`, "腰", [m(216), 520], [m(216), 790]);
    await bone(`${side}横髪`, "頭", [m(180), 150], [m(160), 326], { description: "揺れ物" });
  }
  for (const side of ["右", "左"]) await call("update_bone", { bone: `${side}横髪`, spring: { freq: 1.6, damping: 0.28, gravity: 0, mix: 1 } });

  const rigid = { "後ろ髪": "頭", "顔": "頭", "目": "頭", "閉じた目": "頭", "口": "頭", "開いた口": "頭", "前髪": "頭", "首": "胸" };
  for (const side of ["右", "左"]) Object.assign(rigid, { [`${side}上腕`]: `${side}上腕`, [`${side}前腕`]: `${side}前腕`, [`${side}手`]: `${side}手`, [`${side}脚`]: `${side}脚` });
  rigid["右手（開く）"] = "右手";
  for (const [p, b] of Object.entries(rigid)) await call("set_weights", { part: p, mode: "rigid", bones: [b] });
  await call("set_weights", { part: "胴", mode: "auto", bones: ["腰", "胸"] });
  for (const side of ["右", "左"]) await call("set_weights", { part: `${side}の横髪`, mode: "auto", bones: ["頭", `${side}横髪`] });

  // ---------- アニメ ----------
  const K = (target, channel, pairs, ease = "inout") => pairs.map(([time, value]) => ({ kind: "bone", target, channel, time, value, ease }));
  const V = (target, pairs) => pairs.map(([time, value]) => ({ kind: "part", target, channel: "visible", time, value }));
  const blink = (t) => [...V("目", [[0, true], [t, false], [t + 0.12, true]]), ...V("閉じた目", [[0, false], [t, true], [t + 0.12, false]])];

  await call("add_clip", { name: "待機", length: 3, loop: true });
  await call("set_keys", { clip: "待機", keys: [
    ...K("胸", "sx", [[0, 1], [1.5, 1.012], [3, 1]]),
    ...K("腰", "x", [[0, 0], [1.5, 1.5], [3, 0]]),
    ...K("胸", "rot", [[0, 0], [1.5, -0.008], [3, 0]]),
    ...K("頭", "rot", [[0, 0], [0.9, 0.035], [2.2, -0.015], [3, 0]]),
    ...K("右上腕", "rot", [[0, 0], [1.6, -0.025], [3, 0]]), ...K("右前腕", "rot", [[0, 0], [1.8, -0.03], [3, 0]]),
    ...K("左上腕", "rot", [[0, 0], [1.6, 0.025], [3, 0]]), ...K("左前腕", "rot", [[0, 0], [1.8, 0.03], [3, 0]]),
    ...blink(2.3) ] });

  // 手を振る: 0〜0.45 秒で腕を上げ、肘から先を3往復、2.55〜3 秒で下ろす
  const up = 1.2, fore = 1.72, sway = 0.28;
  const waves = [[0.45, fore], [0.72, fore - sway], [0.99, fore + sway * 0.6], [1.26, fore - sway], [1.53, fore + sway * 0.6], [1.8, fore - sway], [2.07, fore + sway * 0.6], [2.3, fore]];
  await call("add_clip", { name: "手を振る", length: 3, loop: true });
  await call("set_keys", { clip: "手を振る", keys: [
    // 上げるときは肘を先に曲げ、下ろすときは肘を曲げたまま肩から下ろして最後に伸ばす（腕がまっすぐ横に伸びる瞬間を作らない）
    ...K("右上腕", "rot", [[0, 0], [0.45, up], [1.2, up + 0.04], [2.3, up], [2.8, 0], [3, 0]]),
    { kind: "bone", target: "右上腕", channel: "rot", time: 0, value: 0, ease: [0.45, 0, 0.3, 1] },
    ...K("右前腕", "rot", [[0, 0], [0.3, fore + 0.1], ...waves, [2.65, fore - 0.3], [2.95, 0], [3, 0]]),
    { kind: "bone", target: "右前腕", channel: "rot", time: 0, value: 0, ease: "out" },
    ...K("右手", "rot", [[0, 0], [0.45, 0], ...waves.slice(1, -1).map(([t, v]) => [t + 0.08, -(v - fore) * 0.5]), [2.3, 0], [3, 0]]),
    ...V("右手", [[0, true], [0.2, false], [2.6, true]]), ...V("右手（開く）", [[0, false], [0.2, true], [2.6, false]]),
    ...V("口", [[0, true], [0.3, false], [2.6, true]]), ...V("開いた口", [[0, false], [0.3, true], [2.6, false]]),
    ...K("頭", "rot", [[0, 0], [0.6, -0.07], [2.3, -0.06], [2.9, 0], [3, 0]]),
    ...K("胸", "rot", [[0, 0], [0.6, 0.025], [2.3, 0.02], [2.9, 0], [3, 0]]),
    ...K("胸", "sx", [[0, 1], [0.6, 1.01], [3, 1]]),
    ...K("左上腕", "rot", [[0, 0], [0.7, 0.04], [2.5, 0.03], [3, 0]]),
    ...blink(1.65) ] });

  // ---------- 3. 保存と書き出し ----------
  const proj = await call("get_project_json", { include_images: true });
  writeFileSync(join(here, "mio.chara.json"), JSON.stringify(proj));
  const z = await call("export_zip", { download: false, return_base64: true, fps: 30 });
  writeFileSync(join(here, "mio.zip"), Buffer.from(z.base64, "base64"));
  console.log(`mio.chara.json ${(JSON.stringify(proj).length / 1024) | 0} KB、mio.zip ${(z.zip_bytes / 1024) | 0} KB`);

  // 再生の見本（character.json と PNG だけ）で描いたコマ: 左に 待機、右に 手を振る
  const p2 = await browser.newPage();
  await p2.goto(srv.base + "/player/web2d-rig-player.js");
  const FPS = 20, SC = 0.5, CW = 260, CH = 430;
  const frames = await p2.evaluate(async ({ b64, FPS, SC, CW, CH }) => {
    const { RigPlayer, drawFrame } = await import("/player/web2d-rig-player.js");
    const { readZip } = await import("/js/unzip.js");
    const files = await readZip(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
    const json = JSON.parse(new TextDecoder().decode(files.get("character.json")));
    const images = {}; for (const pt of json.parts) images[pt.image] ??= await createImageBitmap(new Blob([files.get(pt.image)], { type: "image/png" }), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
    const pl = new RigPlayer(json), glc = new OffscreenCanvas(CW, CH), gl = glc.getContext("webgl", { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true });
    const out = new OffscreenCanvas(CW * 2, CH), g = out.getContext("2d"), list = [];
    let cache;
    for (let i = 0; i < 3 * FPS; i++) {
      g.fillStyle = "#f4f1ea"; g.fillRect(0, 0, out.width, out.height);
      g.fillStyle = "#e3ddd0"; g.fillRect(0, CH - 22, out.width, 22);
      for (const [k, name] of ["待機", "手を振る"].entries()) {
        cache = drawFrame(gl, pl.frame(name, i / FPS), images, { x: 240 - CW / 2 / SC, y: 30, zoom: SC }, CW, CH, cache);
        g.drawImage(glc, k * CW, 0);
      }
      const blob = await out.convertToBlob({ type: "image/png" }), buf = new Uint8Array(await blob.arrayBuffer());
      let s = ""; for (let j = 0; j < buf.length; j += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(j, j + 0x8000));
      list.push(s);
    }
    return list.map(btoa);
  }, { b64: z.base64, FPS, SC, CW, CH });
  const tmp = mkdtempSync(join(tmpdir(), "mio-"));
  frames.forEach((b, i) => writeFileSync(join(tmp, `f${String(i).padStart(3, "0")}.png`), Buffer.from(b, "base64")));
  if (process.env.KEEP_FRAMES) console.log("コマ:", tmp);
  try {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", join(tmp, "f%03d.png"),
      "-vf", "split[a][b];[a]palettegen=max_colors=128:reserve_transparent=0[p];[b][p]paletteuse=dither=none", "-loop", "0", join(here, "mio.gif")]);
    console.log("mio.gif");
  } catch (e) { console.log("ffmpeg が無いので GIF は作りません:", e.message); }
  if (!process.env.KEEP_FRAMES) rmSync(tmp, { recursive: true });
} finally { await browser.close(); srv.close(); }
