// 画素の検査: ツールで書き出した zip（character.json・parts/・sprites/）を、ツールのコードを使わない再生の見本
// （web/player/web2d-rig-player.js）だけで描き直し、ツールが描いたスプライトシートと画素で比べる。
// samples/girl/mio.chara.json（README のサンプル）も調べる。
// 使い方: node tests/pixel.mjs   （Playwright と Chromium が要る。WEB2D_RIG_PROJECTS=a.chara.json:b.chara.json で手元のプロジェクトも調べる）
// 合格: 差が 32 を超える画素はすべて輪郭の縁（隣に透明の画素がある）、差が 2 を超える画素は見える画素の 0.5% 未満。
// 縁の画素は頂点の位置がわずかに違うだけで三角形の内外が入れ替わり差が 255 になるので、中身の色の一致とは分けて数える。
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sampleProject } from "./sample_project.mjs";
import { serveWeb, playwright } from "./serve.mjs";

const { chromium } = playwright();
const srv = await serveWeb(), base = srv.base;

const tmp = mkdtempSync(join(tmpdir(), "web2d-rig-pixel-"));
const cases = [];
const sample = join(tmp, "sample.chara.json"); writeFileSync(sample, JSON.stringify(sampleProject()));
for (const scale of [1, 0.5]) cases.push({ file: sample, scale, label: `見本×${scale}` });
cases.push({ file: new URL("../samples/girl/mio.chara.json", import.meta.url).pathname, scale: 1, label: "サンプル ミオ×1" }); // README に載せるサンプル
for (const f of (process.env.WEB2D_RIG_PROJECTS || "").split(":").filter(Boolean)) cases.push({ file: f, scale: 0.5, label: f });

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
let failed = false;
try {
  for (const cs of cases) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const errs = [], page = await ctx.newPage();
    page.on("pageerror", (e) => errs.push(e.message)); page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    page.on("dialog", (d) => { errs.push("dialog: " + d.message()); d.dismiss(); });
    await page.goto(base + "/"); await page.waitForFunction(() => window.__app);
    await page.setInputFiles("#fileProject", cs.file);
    await page.waitForFunction(() => window.__app.project.parts.length > 0);
    await page.waitForTimeout(500);
    await page.click("#btnExport");
    await page.fill("#expScale", String(cs.scale)); await page.fill("#expFps", "12"); await page.check("#expSheet");
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click("#btnDoExport")]);
    const zipPath = join(tmp, "out.zip"); await dl.saveAs(zipPath);
    const p2 = await ctx.newPage(); p2.on("pageerror", (e) => errs.push(e.message));
    await p2.goto(base + "/player/web2d-rig-player.js"); // 同じ origin で import するため
    const rows = await p2.evaluate(async (b64) => {
      const { RigPlayer, drawFrame } = await import("/player/web2d-rig-player.js");
      const { readZip } = await import("/js/unzip.js"); // zip を開くだけ（中身の計算には使わない）
      const files = await readZip(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
      const dec = new TextDecoder(), json = JSON.parse(dec.decode(files.get("character.json")));
      // 部品の画像は乗算済みで作る（WebGL は ImageBitmap には UNPACK_PREMULTIPLY_ALPHA_WEBGL を使わないので、
      // "none" で作ると半透明の縁が乗算されずに明るく出る）。比べるシートは 2D canvas で読むので "none" のまま
      const img = (path, premultiplyAlpha = "none") => createImageBitmap(new Blob([files.get(path)], { type: "image/png" }), { premultiplyAlpha, colorSpaceConversion: "none" });
      const images = {}; for (const pt of json.parts) images[pt.image] = await img(pt.image, "premultiply");
      const pl = new RigPlayer(json), out = [];
      for (const a of json.animations) {
        const meta = JSON.parse(dec.decode(files.get(`sprites/${a.name}.json`))), sheet = await img(`sprites/${a.name}.png`);
        const sc = new OffscreenCanvas(sheet.width, sheet.height), sg = sc.getContext("2d", { willReadFrequently: true }); sg.drawImage(sheet, 0, 0);
        const glc = new OffscreenCanvas(meta.frameWidth, meta.frameHeight), gl = glc.getContext("webgl", { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true });
        const rc = new OffscreenCanvas(meta.frameWidth, meta.frameHeight), rg = rc.getContext("2d", { willReadFrequently: true });
        let cache;
        for (const f of meta.frames) {
          cache = drawFrame(gl, pl.frame(a.name, f.time), images, { x: -meta.origin[0], y: -meta.origin[1], zoom: 1 }, meta.frameWidth, meta.frameHeight, cache);
          rg.clearRect(0, 0, rc.width, rc.height); rg.drawImage(glc, 0, 0);
          const W = rc.width, A = rg.getImageData(0, 0, W, rc.height).data, B = sg.getImageData(f.x, f.y, f.w, f.h).data;
          let opaque = 0, n = 0, big = 0, inner = 0, maxd = 0;
          for (let i = 0; i < A.length; i += 4) {
            const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]), Math.abs(A[i + 3] - B[i + 3]));
            if (B[i + 3] > 0) opaque++;
            if (d > 2) n++;
            maxd = Math.max(maxd, d);
            if (d <= 32) continue;
            big++;
            const x = (i / 4) % W, y = Math.floor(i / 4 / W);
            let edge = false;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const j = ((y + dy) * W + x + dx) * 4;
              if (x + dx < 0 || x + dx >= W || j < 0 || j >= A.length || A[j + 3] === 0 || B[j + 3] === 0) edge = true;
            }
            if (!edge) inner++;
          }
          out.push({ clip: a.name, time: f.time, opaque, n, big, inner, maxd });
        }
      }
      return out;
    }, readFileSync(zipPath).toString("base64"));
    const tot = rows.reduce((s, r) => s + r.opaque, 0), n = rows.reduce((s, r) => s + r.n, 0), big = rows.reduce((s, r) => s + r.big, 0), inner = rows.reduce((s, r) => s + r.inner, 0);
    const ok = rows.length > 0 && tot > 0 && inner === 0 && n / tot < 0.005 && errs.length === 0;
    console.log(`${ok ? "ok" : "NG"} ${cs.label}: ${rows.length} コマ、見える画素 ${tot}、差 2 超 ${n}（${((100 * n) / tot).toFixed(3)}%）、差 32 超 ${big}（縁でない所 ${inner}）`);
    if (errs.length) console.log("  エラー:", errs);
    if (process.env.VERBOSE) for (const r of rows) console.log("  ", r);
    if (!ok) failed = true;
    await ctx.close();
  }
} finally { await browser.close(); srv.close(); }
if (failed) process.exit(1);
console.log("pixel ok");
