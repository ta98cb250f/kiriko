// AI の道具（WebMCP）の検査: node tests/agent.mjs   （Playwright と Chromium が要る）
// 1. WebMCP のあるブラウザ: 偽の document.modelContext を入れ、全部の道具が名前・説明・JSON Schema 付きで登録されることを見る。
//    登録された execute だけを使って（画面は触らずに）見本と同じキャラを一から作り、書き出し、再生の見本で読めることを確かめる。
// 2. WebMCP のないスマートフォン: 登録はせず、エラーも出ず、画面の操作は今までどおり。window.web2dRig からは同じ道具を呼べる。
// 3. 本物の WebMCP（Chromium の実験的な機能を有効にして起動。無い版なら飛ばす）: getTools と executeTool で、AI のクライアントと同じ道筋で呼ぶ。
import assert from "node:assert/strict";
import { samplePng } from "./sample_project.mjs";
import { serveWeb, playwright } from "./serve.mjs";
import { RigPlayer } from "../web/player/web2d-rig-player.js";

const { chromium, devices } = playwright();
const srv = await serveWeb();
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const pngUrl = "data:image/png;base64," + samplePng().bytes.toString("base64");
let failed = false;
const check = async (label, fn) => { try { await fn(); console.log("ok", label); } catch (e) { failed = true; console.log("NG", label, "\n ", e.message); } };

try {
  // ---------- 1. WebMCP のあるブラウザ ----------
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    window.__tools = new Map(); window.__aborted = false;
    Object.defineProperty(document, "modelContext", { configurable: true, value: {
      registerTool(def, opts) {
        if (window.__tools.has(def.name)) throw new Error("同じ名前: " + def.name);
        window.__tools.set(def.name, def);
        opts?.signal?.addEventListener("abort", () => { window.__aborted = true; window.__tools.delete(def.name); });
        return Promise.resolve();
      } } });
    // AI のクライアントと同じく、登録された execute を名前で呼ぶ（結果は JSON の文字列にして返す）
    window.__call = async (name, input) => JSON.parse(JSON.stringify(await window.__tools.get(name).execute(input, { signal: new AbortController().signal })));
  });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", (e) => errs.push(e.message)); page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await page.goto(srv.base + "/"); await page.waitForFunction(() => window.web2dRig && window.web2dRig.webmcp);
  const call = (name, input = {}) => page.evaluate(([n, i]) => window.__call(n, i), [name, input]);

  await check("全部の道具が登録される（名前・説明・JSON Schema）", async () => {
    const reg = await page.evaluate(() => [...window.__tools.values()].map((d) => ({ name: d.name, description: d.description, schema: d.inputSchema, ro: d.annotations?.readOnlyHint ?? false, exec: typeof d.execute })));
    const listed = await page.evaluate(() => window.web2dRig.tools.map((t) => t.name));
    assert.deepEqual(reg.map((r) => r.name).sort(), listed.sort());
    assert.ok(reg.length >= 25, `道具の数 ${reg.length}`);
    for (const r of reg) {
      assert.match(r.name, /^[a-z_]+$/); assert.ok(r.description.length > 10, r.name); assert.equal(r.exec, "function");
      assert.equal(r.schema.type, "object", r.name); assert.equal(typeof r.schema.properties, "object", r.name);
    }
    for (const n of ["get_project_summary", "get_project_json", "get_export_json", "render_frame", "get_mesh", "get_pose"]) assert.ok(reg.find((r) => r.name === n).ro, n + " は readOnlyHint");
  });

  let s;
  await check("道具だけでキャラを一から作る", async () => {
    s = await call("new_project", { name: "agent" });
    assert.equal(s.parts.length, 0);
    const im = await call("add_image", { data_url: pngUrl, name: "sample.png" });
    assert.equal(im.width, 300); assert.equal(im.chroma_keyed, false); // 透過画像は緑抜きしない
    const torso = await call("add_part", { image: im.id, auto_at: [150, 130], name: "胴" }); // 輪郭を自動で
    assert.ok(torso.vertices > 4 && Math.abs(torso.bounds[2] - 83) < 4, JSON.stringify(torso.bounds));
    await call("add_part", { rect: [20, 250, 180, 40], name: "腕" });
    await call("add_part", { outline: [[220, 40], [260, 40], [260, 260], [220, 260]], name: "脚" });
    await call("update_part", { part: "腕", x: 185, y: 60, pivot: [20, 270] });
    await call("update_part", { part: "脚", x: 160, y: 220, pivot: [240, 40] });
    await call("add_bone", { name: "root", x: 150, y: 220, tip_x: 150, tip_y: 50 });
    await call("add_bone", { name: "upper", parent: "root", x: 185, y: 60, tip_x: 275, tip_y: 60 });
    await call("add_bone", { name: "fore", parent: "upper", x: 275, y: 60, rot: 0, length: 90 });
    await call("add_bone", { name: "thigh", parent: "root", x: 160, y: 220, tip_x: 160, tip_y: 440 });
    await call("update_bone", { bone: "thigh", spring: { gravity: 300 } });
    await call("set_weights", { part: "胴", mode: "rigid", bones: ["root"] });
    await call("set_weights", { part: "腕", mode: "auto", bones: ["upper", "fore"] });
    const w = await call("set_weights", { part: "脚", mode: "auto", bones: ["root", "thigh"] });
    assert.deepEqual(Object.keys(w.weights).sort(), ["root", "thigh"]);
    const q = await call("add_param", { name: "twist" });
    const d = await call("add_deformer", { parts: ["胴"], cols: 4, rows: 4 });
    assert.equal(d.points.length, 16);
    await call("set_shape", { param: "twist", value: 1, target_kind: "deformer", target: d.id, offsets: { 5: [30, -10], 6: [25, 5] } });
    await call("add_clip", { name: "run", length: 1 });
    const mesh = await call("get_mesh", { part: "腕" });
    const r = await call("set_keys", { clip: "run", keys: [
      { kind: "bone", target: "root", channel: "rot", time: 0, value: 0 }, { kind: "bone", target: "root", channel: "rot", time: 0.5, value: 0.15 },
      { kind: "bone", target: "root", channel: "x", time: 0.3, value: 12 },
      { kind: "bone", target: "upper", channel: "rot", time: 0, value: -0.6 }, { kind: "bone", target: "upper", channel: "rot", time: 0.5, value: 0.8, ease: "inout" },
      { kind: "bone", target: "fore", channel: "rot", time: 0, value: 0.2, ease: [0.2, 0.9, 0.3, 1] }, { kind: "bone", target: "fore", channel: "rot", time: 0.4, value: 1.2 },
      { kind: "bone", target: "fore", channel: "sx", time: 0.6, value: 1.2 },
      { kind: "param", target: q.id, time: 0, value: -1 }, { kind: "param", target: "twist", time: 0.5, value: 1 },
      { kind: "deform", target: "腕", target_kind: "part", time: 0.2, value: mesh.rest_vertices.map((_, i) => [(i % 5) * 2, 0]) },
      { kind: "deform", target: "腕", target_kind: "part", time: 0.7, value: mesh.rest_vertices.map(() => [0, 0]) },
      { kind: "part", target: "腕", channel: "opacity", time: 0, value: 0.4 }, { kind: "part", target: "腕", channel: "opacity", time: 0.5, value: 1 },
      { kind: "part", target: "腕", channel: "z", time: 0.6, value: -100 } ] });
    assert.equal(r.set, 15);
    s = await call("get_project_summary");
    assert.deepEqual(s.parts.map((p) => p.name), ["胴", "腕", "脚"]);
    assert.equal(s.bones.length, 4); assert.equal(s.clips[0].keys, 15);
  });

  await check("姿勢・揺れ物・描画を読める", async () => {
    const a = await call("get_pose", { clip: "run", time: 0.25 }), b = await call("get_pose", { clip: "run", time: 0.25, physics: false });
    assert.ok(Math.abs(a.bones.upper.rot - b.bones.upper.rot) < 1e-9);
    assert.ok(Math.abs(a.bones.thigh.rot - b.bones.thigh.rot) > 1e-3, "揺れ物が揺れていない");
    assert.ok(a.parts["腕"].opacity > 0.4 && a.parts["腕"].opacity < 1);
    const f = await call("render_frame", { clip: "run", time: 0.25, max_size: 256 });
    assert.match(f.dataUrl, /^data:image\/png;base64,/); assert.ok(Math.max(f.width, f.height) <= 256);
    const rest = await call("render_frame", { rest: true });
    assert.ok(rest.width > 100);
  });

  await check("書き出し: JSON と zip を道具で受け取り、再生の見本で描ける", async () => {
    const j = await call("get_export_json", { fps: 12 });
    assert.equal(j.format, "web2d-rig-export"); assert.ok(j.algorithm && j.algorithm.steps.length > 5);
    const z = await call("export_zip", { download: false, return_base64: true, spritesheet: true, fps: 12 });
    assert.ok(z.files.some((f) => f.path === "character.json") && z.files.some((f) => f.path === "sprites/run.png"));
    const { readZip } = await import("../web/js/unzip.js");
    const files = await readZip(new Uint8Array(Buffer.from(z.base64, "base64")));
    const json = JSON.parse(new TextDecoder().decode(files.get("character.json")));
    const pl = new RigPlayer(json), fr = pl.frame("run", 0.25);
    assert.equal(fr.parts.length, 3);
    for (const p of fr.parts) assert.ok(files.has(p.image), p.image);
  });

  await check("道具: add_glue で継ぎ目をつなぎ、update_glue・delete_item で変えて消せる。書き出しと再生の見本にも入る", async () => {
    const g = await call("add_glue", { a: "胴", b: "脚", radius: 12, weight: 0.3 });
    assert.ok(g.pairs >= 1 && g.a_name === "胴" && g.b_name === "脚", JSON.stringify(g));
    const u = await call("update_glue", { glue: g.id, weight: 0.8, description: "腰の継ぎ目" });
    assert.equal(u.weight, 0.8);
    assert.equal((await call("get_project_summary")).glues.length, 1);
    const j = await call("get_export_json", { fps: 12 });
    assert.equal(j.glues.length, 1); assert.equal(j.glues[0].partA, "胴"); assert.equal(j.glues[0].description, "腰の継ぎ目");
    const pl = new RigPlayer(j), fr = pl.frame("run", 0.3), A = fr.parts.find((x) => x.name === "胴"), B = fr.parts.find((x) => x.name === "脚");
    const RA = j.parts.find((x) => x.name === "胴").vertices, RB = j.parts.find((x) => x.name === "脚").vertices;
    for (const [i, k] of j.glues[0].pairs) assert.ok(Math.hypot(B.verts[k][0] - A.verts[i][0] - (RB[k][0] - RA[i][0]), B.verts[k][1] - A.verts[i][1] - (RB[k][1] - RA[i][1])) < 1e-6, "継ぎ目が開かない");
    await assert.rejects(() => call("add_glue", { a: "胴", b: "腕", radius: 1 }), /組になる頂点がありません/);
    await call("delete_item", { kind: "glue", id: g.id });
    assert.equal((await call("get_project_summary")).glues.length, 0);
    await call("undo");
    assert.equal((await call("get_project_summary")).glues.length, 1);
  });

  await check("道具: update_part の clip_masks でクリッピングマスクを付け、反転・外せる。書き出しに入る", async () => {
    let r = await call("update_part", { part: "腕", clip_masks: ["胴"] });
    assert.deepEqual(r.clip, { masks: ["胴"], invert: false });
    r = await call("update_part", { part: "腕", clip_invert: true });
    assert.equal(r.clip.invert, true);
    const j = await call("get_export_json", { fps: 12 });
    assert.deepEqual(j.parts.find((x) => x.name === "腕").clip, { masks: ["胴"], invert: true });
    const f = await call("render_frame", { clip: "run", time: 0.25, max_size: 256 });
    assert.match(f.dataUrl, /^data:image\/png/);
    await assert.rejects(() => call("update_part", { part: "腕", clip_masks: ["腕"] }), /自分自身/);
    r = await call("update_part", { part: "腕", clip_masks: [] });
    assert.equal(r.clip, null);
  });

  await check("道具: get_help で案内、copy_keys でその時刻の全部のキーを別の時刻へ", async () => {
    const list = await call("get_help");
    assert.ok(list.topics.length >= 10 && list.topics.some((t) => t.id === "anim"));
    const h = await call("get_help", { topic: "anim" });
    assert.ok(h.steps.length >= 3 && /help\/anim\.jpg$/.test(h.image));
    assert.ok(await page.evaluate((u) => fetch(u).then((r) => r.ok && r.headers.get("content-type").includes("jpeg")), h.image), "案内の画像が読める");
    const count = (t) => page.evaluate(async (t) => { const M = await import("/js/model.js"); return M.copyFrameKeys(window.__app.project.clips[0], t).count; }, t);
    const t0 = await page.evaluate(async () => { const M = await import("/js/model.js"); const c = window.__app.project.clips[0]; return M.allKeyTimes(c).sort((a, b) => M.copyFrameKeys(c, b).count - M.copyFrameKeys(c, a).count)[0]; });
    const n0 = await count(t0);
    assert.ok(n0 >= 2, "キーの多い時刻");
    const r = await call("copy_keys", { clip: "run", time: t0, to_time: [0.9] });
    assert.equal(r.copied, n0); assert.ok((await count(0.9)) >= n0);
    await call("undo");
    assert.equal(await count(0.9), 0, "undo で戻る");
  });

  await check("画面: タイムラインの一番上の「全キー」の行で選び、キーを写す → 別の時刻に貼る・消す", async () => {
    await call("set_view", { mode: "anim", clip: "run", time: 0 });
    await page.waitForTimeout(100);
    const info = await page.evaluate(async () => {
      const M = await import("/js/model.js"); const c = window.__app.project.clips[0];
      const t = M.allKeyTimes(c).sort((a, b) => M.copyFrameKeys(c, b).count - M.copyFrameKeys(c, a).count)[0];
      const r = document.getElementById("tlCanvas").getBoundingClientRect();
      return { t, n: M.copyFrameKeys(c, t).count, x: r.left + 130 + ((r.width - 130 - 10) * t) / c.length, y: r.top + 20 + 9, nameX: r.left + 20 };
    });
    await page.mouse.click(info.x, info.y);
    assert.ok(await page.evaluate((t) => window.__app.sel.keyAll && Math.abs(window.__app.sel.keyTime - t) < 1e-4, info.t), "全キーの行のキーが選ばれる");
    await page.click("#btnCopyPose");
    await call("set_view", { time: 0.9 });
    await page.evaluate(() => { window.__app.sel.keyTime = null; });
    await page.click("#btnPastePose");
    const cnt = (t) => page.evaluate(async (t) => { const M = await import("/js/model.js"); return M.copyFrameKeys(window.__app.project.clips[0], t).count; }, t);
    assert.equal(await cnt(0.9), info.n, "全部のキーが貼られる");
    // 貼った時刻の全キーを選んで消す
    const x9 = await page.evaluate(() => { const r = document.getElementById("tlCanvas").getBoundingClientRect(); return r.left + 130 + (r.width - 140) * 0.9 / window.__app.project.clips[0].length; });
    await page.mouse.click(x9, info.y);
    await page.click("#modbar button:has-text('キーを消す')");
    assert.equal(await cnt(0.9), 0, "全キーの行で選んで消すと、その時刻のキーが全部消える");
    assert.equal(await cnt(info.t), info.n, "元の時刻は変わらない");
  });

  await check("画面: 「?」で画像つきの案内が開き、前へ・次へで移れる", async () => {
    await page.click("#modbar button.q");
    await page.waitForSelector("#dlgGuide[open]");
    assert.equal(await page.textContent("#guideTitle"), (await call("get_help", { topic: "anim" })).title);
    await page.waitForFunction(() => document.getElementById("guideImg").complete && document.getElementById("guideImg").naturalWidth > 0);
    assert.ok(await page.evaluate(() => document.querySelectorAll("#guideSteps li").length >= 3));
    await page.click("#guideNext");
    assert.notEqual(await page.textContent("#guideTitle"), (await call("get_help", { topic: "anim" })).title);
    await page.click("#guideClose");
    assert.equal(await page.evaluate(() => document.getElementById("dlgGuide").open), false);
    for (const sel of ["#btnHelp", "#left h3 button.q", "#timeline button.q"]) assert.ok(await page.isVisible(sel), sel + " が見える");
  });

  await check("元に戻す・誤りは説明つきのエラー・登録の取り消し", async () => {
    await call("delete_item", { kind: "part", id: "脚" });
    assert.equal((await call("get_project_summary")).parts.length, 2);
    await call("undo");
    assert.equal((await call("get_project_summary")).parts.length, 3);
    const msg = await page.evaluate(() => window.__call("update_bone", { bone: "ない骨" }).then(() => "", (e) => e.message));
    assert.match(msg, /見つかりません/);
    const bad = await page.evaluate(() => window.__call("set_keys", { clip: "run", keys: [{ kind: "bone", target: "root", channel: "rot", time: 5, value: 1 }] }).then(() => "", (e) => e.message));
    assert.match(bad, /長さ/);
    await page.evaluate(() => window.web2dRig.unregister());
    assert.ok(await page.evaluate(() => window.__aborted && window.__tools.size === 0));
  });
  await check("ページのエラーなし（WebMCP あり）", async () => assert.deepEqual(errs, []));
  await ctx.close();

  // ---------- 2. WebMCP のないスマートフォン ----------
  const phone = await browser.newContext({ ...devices["iPhone 13"] });
  const pp = await phone.newPage(), perrs = [];
  pp.on("pageerror", (e) => perrs.push(e.message)); pp.on("console", (m) => m.type() === "error" && perrs.push(m.text()));
  await pp.goto(srv.base + "/"); await pp.waitForFunction(() => window.web2dRig);
  await check("スマートフォン: WebMCP がなければ登録しない・画面はそのまま・window.web2dRig で使える", async () => {
    assert.equal(await pp.evaluate(() => "modelContext" in document), false);
    assert.equal(await pp.evaluate(() => window.web2dRig.webmcp), false);
    for (const id of ["#viewport", "#left", "#right", "#modes", "#timeline"]) assert.ok(await pp.isVisible(id), id + " が見える（縦画面の並び）");
    await pp.evaluate((u) => window.web2dRig.call("add_image", { data_url: u, name: "s.png" }), pngUrl);
    const part = await pp.evaluate(() => window.web2dRig.call("add_part", { auto_at: [150, 130] }));
    assert.ok(part.vertices > 4);
    // 指の操作: モードのボタンをタップで切り替え、一覧に部品が出る
    await pp.tap('#modes button[data-mode="layout"]'); await pp.waitForTimeout(200);
    assert.equal(await pp.evaluate(() => window.__app.mode), "layout");
    assert.ok((await pp.textContent("#left")).includes(part.name), "一覧に部品");
    assert.deepEqual(perrs, []);
  });
  await check("スマートフォン: メッシュの画面でグルーを指で作って外せる", async () => {
    await pp.evaluate(() => window.web2dRig.call("add_part", { outline: [[220, 40], [260, 40], [260, 260], [220, 260]], name: "脚" }));
    await pp.evaluate(() => window.web2dRig.call("update_part", { part: "脚", x: 150, y: 220, pivot: [240, 40] }));
    await pp.tap('#modes button[data-mode="mesh"]'); await pp.waitForTimeout(200);
    await pp.evaluate(() => window.web2dRig.call("set_view", { select: { part: "脚" } }));
    await pp.waitForTimeout(200);
    const props = pp.locator("#props");
    await props.getByRole("button", { name: "近い頂点をつなぐ" }).scrollIntoViewIfNeeded();
    await props.getByRole("button", { name: "近い頂点をつなぐ" }).tap(); await pp.waitForTimeout(200);
    let g = (await pp.evaluate(() => window.web2dRig.call("get_project_summary"))).glues;
    assert.equal(g.length, 1, "グルーができる"); assert.ok(g[0].pairs >= 1);
    assert.ok((await props.textContent()).includes(`${g[0].pairs} 組`));
    await props.getByRole("button", { name: "外す" }).tap(); await pp.waitForTimeout(200);
    g = (await pp.evaluate(() => window.web2dRig.call("get_project_summary"))).glues;
    assert.equal(g.length, 0, "外せる");
    assert.deepEqual(perrs, []);
  });
  await check("スマートフォン: 配置の画面でクリッピングマスクを指で足して外せる", async () => {
    await pp.tap('#modes button[data-mode="layout"]'); await pp.waitForTimeout(200);
    await pp.evaluate(() => window.web2dRig.call("set_view", { select: { part: "脚" } }));
    await pp.waitForTimeout(200);
    const props = pp.locator("#props");
    await props.getByRole("button", { name: "マスクに足す" }).scrollIntoViewIfNeeded();
    await props.getByRole("button", { name: "マスクに足す" }).tap(); await pp.waitForTimeout(200);
    let s = await pp.evaluate(() => window.web2dRig.call("get_project_summary"));
    assert.equal(s.parts.find((x) => x.name === "脚").clip.masks.length, 1, "マスクが付く");
    await props.getByText("反転（外側だけに描く）").tap(); await pp.waitForTimeout(200);
    s = await pp.evaluate(() => window.web2dRig.call("get_project_summary"));
    assert.equal(s.parts.find((x) => x.name === "脚").clip.invert, true, "反転できる");
    await props.getByRole("button", { name: "外す" }).first().tap(); await pp.waitForTimeout(200);
    s = await pp.evaluate(() => window.web2dRig.call("get_project_summary"));
    assert.equal(s.parts.find((x) => x.name === "脚").clip, null, "外せる");
    assert.deepEqual(perrs, []);
  });
  await phone.close();

  // ---------- スマートフォンの表示: 横に動かない・ファイル操作が上の段に見える ----------
  for (const dev of ["iPhone 13", "iPhone 13 landscape", "iPhone SE"]) {
    const c = await browser.newContext({ ...devices[dev] }), pg = await c.newPage();
    await pg.goto(srv.base + "/"); await pg.waitForFunction(() => window.web2dRig);
    await pg.evaluate((u) => window.web2dRig.call("add_image", { data_url: u, name: "とても長い名前の素材の画像ファイル.png" }), pngUrl);
    await pg.evaluate(() => window.web2dRig.call("add_part", { auto_at: [150, 130], name: "とても長い名前の部品をここに置く" }));
    await pg.waitForTimeout(300);
    await check(`${dev}: ページも一覧・設定の欄も横にはみ出さず、ファイル操作が上の段に見える`, async () => {
      const r = await pg.evaluate(() => {
        const d = document.documentElement, W = d.clientWidth, out = { page: d.scrollWidth - W, body: document.body.scrollWidth - W, over: [] };
        for (const e of document.querySelectorAll("header, main, aside, footer")) if (e.offsetWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "hidden") out.over.push(e.tagName + "#" + e.id);
        for (const e of document.querySelectorAll("aside *")) { const r = e.getBoundingClientRect(), a = e.closest("aside").getBoundingClientRect(); if (r.width && e.offsetParent && r.right > a.right + 1) out.over.push(e.tagName + "#" + e.id + "." + e.className); }
        const hdr = document.querySelector("header").getBoundingClientRect();
        out.file = ["btnNew", "btnOpen", "btnSave", "btnAddImageTop", "btnExport"].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return b.width > 0 && b.top >= hdr.top && b.bottom <= hdr.bottom && b.right <= W ? null : id; }).filter(Boolean);
        out.small = [...document.querySelectorAll("header button, #modes button")].filter((b) => b.offsetWidth && b.getBoundingClientRect().height < 32).map((b) => b.id || b.textContent);
        return out;
      });
      assert.equal(r.page, 0, "ページが横に動く"); assert.equal(r.body, 0);
      assert.deepEqual(r.over, [], "はみ出す要素"); assert.deepEqual(r.file, [], "上の段に見えないファイル操作");
      assert.deepEqual(r.small, [], "指で押すには小さいボタン（高さ 32px 未満）");
    });
    await check(`${dev}: 案内の画面が横にはみ出さず、画像が画面の幅に収まる`, async () => {
      await pg.tap("#modbar button.q"); await pg.waitForSelector("#dlgGuide[open]");
      await pg.waitForFunction(() => document.getElementById("guideImg").naturalWidth > 0);
      const r = await pg.evaluate(() => { const W = document.documentElement.clientWidth, d = document.getElementById("dlgGuide").getBoundingClientRect(), im = document.getElementById("guideImg").getBoundingClientRect(), b = document.getElementById("guideClose").getBoundingClientRect();
        return { d: [d.left, d.right], im: [im.left, im.right], W, close: b.height, font: parseFloat(getComputedStyle(document.querySelector("#guideSteps li")).fontSize) }; });
      assert.ok(r.d[0] >= 0 && r.d[1] <= r.W + 0.5, "案内がはみ出す " + r.d); assert.ok(r.im[0] >= r.d[0] && r.im[1] <= r.d[1] + 0.5, "画像がはみ出す");
      assert.ok(r.close >= 32, "閉じるボタンが小さい"); assert.ok(r.font >= 14, "文字が小さい " + r.font);
      await pg.tap("#guideClose");
    });
    await c.close();
  }
  // ---------- 3. 本物の WebMCP ----------
  const real = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-experimental-web-platform-features"] });
  try {
    const rp = await real.newPage(), rerrs = [];
    rp.on("pageerror", (e) => rerrs.push(e.message));
    await rp.goto(srv.base + "/"); await rp.waitForFunction(() => window.web2dRig);
    if (!(await rp.evaluate(() => "modelContext" in document))) console.log("skip 本物の WebMCP（この Chromium には document.modelContext が無い）");
    else await check("本物の WebMCP: getTools・executeTool で呼べる", async () => {
      const r = await rp.evaluate(async (u) => {
        const mc = document.modelContext, tools = await mc.getTools(), byName = (n) => tools.find((x) => x.name === n);
        const run = async (n, input) => JSON.parse(await mc.executeTool(byName(n), input));
        await run("add_image", { data_url: u, name: "s.png" });
        const part = await run("add_part", { auto_at: [150, 130] });
        const f = await run("render_frame", { rest: true, max_size: 128 });
        return { count: tools.length, webmcp: window.web2dRig.webmcp, part, png: f.dataUrl.slice(0, 22), summary: await run("get_project_summary", {}) };
      }, pngUrl);
      assert.equal(r.webmcp, true); assert.ok(r.count >= 25, "getTools " + r.count);
      assert.ok(r.part.vertices > 4); assert.equal(r.png, "data:image/png;base64,");
      assert.equal(r.summary.parts.length, 1);
      assert.deepEqual(rerrs, []);
    });
  } finally { await real.close(); }

  // 見本: ?sample=、「新規」→「見本を開く」、道具 open_project の sample
  const sctx = await browser.newContext(devices["iPhone 13"]);
  try {
    const sp = await sctx.newPage(); const serrs = [];
    sp.on("pageerror", (e) => serrs.push(e.message)); sp.on("dialog", (d) => d.accept());
    const info = () => sp.evaluate(() => ({ name: window.__app.project.name, parts: window.__app.project.parts.length, search: location.search }));
    await check("見本: ?sample=walking-girl・新規→見本を開く・open_project の sample で開ける、simplify_keys を呼べる、再生中にパラメータのスライダーが動く（スマートフォン）", async () => {
      await sp.goto(srv.base + "/?sample=walking-girl"); await sp.waitForFunction(() => window.web2dRig && window.__app.project.parts.length > 0, null, { timeout: 30000 });
      let i = await info(); assert.ok(i.parts >= 10, JSON.stringify(i)); assert.equal(i.search, "", "URL から ?sample を消す");
      await sp.click("#btnNew"); await sp.click("#btnNewEmpty"); await sp.waitForTimeout(300);
      assert.equal((await info()).parts, 0);
      await sp.click("#btnNew"); await sp.click('#dlgNew button[value="walking-girl"]'); await sp.waitForFunction(() => window.__app.project.parts.length > 0, null, { timeout: 30000 });
      await sp.click("#btnNew"); await sp.click("#btnNewEmpty"); await sp.waitForTimeout(300);
      const r = await sp.evaluate(() => window.web2dRig.call("open_project", { sample: "walking-girl" }));
      assert.ok(r.parts.length >= 10);
      const pp = await sp.evaluate(async () => { const C = window.web2dRig.call;
        const a = await C("pull_points", { part: "スカート", points: [40], dx: 10, dy: -5, param: "スカート前", value: 20 });
        const b = await C("pull_points", { part: "スカート", points: [40], dx: 10, radius: 0, clip: "歩き", time: 0.5 });
        return { a, b }; });
      assert.ok(pp.a.moved > 5 && pp.a.selected === 1, JSON.stringify(pp.a)); assert.equal(pp.b.moved, 1);
      // 再生中もアニメのパラメータのスライダーが今の値に合わせて動く
      await sp.evaluate(() => window.web2dRig.call("set_view", { mode: "anim", clip: "歩き", time: 0 }));
      await sp.click("#btnPlay");
      const seen = [];
      for (let n = 0; n < 4; n++) { await sp.waitForTimeout(250); seen.push(await sp.evaluate(async () => { const M = await import("/js/model.js"), a = window.__app, q = a.project.params.find((x) => x.name === "スカート前"), l = document.querySelector(`#props label.slider[data-param="${q.id}"] input`); return { ui: +l.value, now: M.paramValues(a.project, a.project.clips[0], a.time)[q.id] }; })); }
      await sp.click("#btnPlay");
      assert.ok(new Set(seen.map((x) => x.ui.toFixed(2))).size >= 2, "再生中にスライダーが動かない " + JSON.stringify(seen));
      for (const x of seen) assert.ok(Math.abs(x.ui - x.now) < 3, JSON.stringify(x));
      const k = await sp.evaluate(() => window.web2dRig.call("simplify_keys", { tolerance: 8, same_times: true }));
      assert.ok(k.keys_after <= k.keys_before && k.key_times > 3, JSON.stringify(k));
      assert.deepEqual(serrs, []);
    });
    await check("見本: 左右を向くコハクを新規・open_project・URL から開ける（スマートフォン）", async () => {
      await sp.click("#btnNew");
      assert.deepEqual(await sp.locator("#dlgNew .choices button").evaluateAll((buttons) => buttons.map((b) => b.value)), ["walking-girl", "kohaku", "cmb", "ribbon-90s", "empty"]);
      await sp.click('#dlgNew button[value="kohaku"]');
      await sp.waitForFunction(() => window.__app.project.name === "星の森のコハク");
      const r = await sp.evaluate(() => window.web2dRig.call("open_project", { sample: "kohaku" }));
      assert.equal(r.clips[0].name, "きょろきょろ");
      assert.equal(r.clips[0].length, 6);
      assert.equal(r.clips[0].loop, true);
      await sp.click("#btnNew"); await sp.click("#btnNewEmpty");
      await sp.waitForFunction(() => window.__app.project.parts.length === 0);
      await sp.goto(srv.base + "/?sample=kohaku");
      await sp.waitForFunction(() => window.web2dRig && window.__app.project.name === "星の森のコハク");
      assert.equal((await info()).search, "");
      assert.deepEqual(serrs, []);
    });
    await check("見本: 話すVTuberを新規から再生し、open_project・URL からも開ける（スマートフォン）", async () => {
      await sp.tap("#btnNew");
      await sp.tap('#dlgNew button[value="cmb"]');
      await sp.waitForFunction(() => document.querySelector("#projName").value === "マイクロ波背景放射");
      await sp.tap("#btnPlay");
      await sp.waitForFunction(() => window.__app.playing && window.__app.time > 0.5);
      await sp.tap("#btnPlay");
      const r = await sp.evaluate(() => window.web2dRig.call("open_project", { sample: "cmb" }));
      assert.equal(r.clips[0].name, "星空のごあいさつ");
      assert.equal(r.clips[0].length, 9);
      for (const name of ["口の開き", "口の横幅"]) assert.ok(r.params.some((p) => p.name === name));
      await sp.tap("#btnNew"); await sp.tap("#btnNewEmpty");
      await sp.waitForFunction(() => window.__app.project.parts.length === 0);
      await sp.goto(srv.base + "/?sample=cmb");
      await sp.waitForFunction(() => window.web2dRig && window.__app.project.name === "マイクロ波背景放射");
      assert.equal((await info()).search, "");
      assert.deepEqual(serrs, []);
    });
    await check("見本: リボンのリズムを新規から再生し、道具とURLでも開ける（スマートフォン）", async () => {
      await sp.tap("#btnNew");
      await sp.tap('#dlgNew button[value="ribbon-90s"]');
      await sp.waitForFunction(() => window.__app.project.name === "リボンのリズム" && window.__app.mode === "anim");
      await sp.tap("#btnPlay");
      await sp.waitForFunction(() => window.__app.playing && window.__app.time > 0.5);
      await sp.tap("#btnPlay");
      const r = await sp.evaluate(() => window.web2dRig.call("open_project", { sample: "ribbon-90s" }));
      assert.equal(r.clips[0].length, 16);
      assert.equal(r.clips[0].loop, true);
      assert.ok(r.params.some((p) => p.name === "口を開けて笑う"));
      await sp.tap("#btnNew"); await sp.tap("#btnNewEmpty");
      await sp.waitForFunction(() => window.__app.project.parts.length === 0);
      await sp.goto(srv.base + "/?sample=ribbon-90s");
      await sp.waitForFunction(() => window.web2dRig && window.__app.project.name === "リボンのリズム");
      assert.equal((await info()).search, "");
      assert.deepEqual(serrs, []);
    });
  } finally { await sctx.close(); }
} finally { await browser.close(); srv.close(); }
if (failed) process.exit(1);
console.log("agent ok");
