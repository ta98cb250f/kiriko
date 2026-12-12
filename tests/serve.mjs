// 検査用: web/ を配信する小さな HTTP サーバーと Playwright の読み込み
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

export const web = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };

export async function serveWeb() {
  const server = createServer((req, res) => {
    if (req.url === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    // 公開先と同じく samples/ はリポジトリの samples/ を返す（Pages のワークフローが web/samples へ写す）
    const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname), root = pathname.startsWith("/samples/") ? join(web, "..") : web;
    const path = join(root, pathname.replace(/\/$/, "/index.html"));
    if (!path.startsWith(root) || !existsSync(path)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": MIME[extname(path)] || "application/octet-stream" }); res.end(readFileSync(path));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

export function playwright() {
  const require = createRequire(import.meta.url);
  try { return require("playwright"); } catch { return require(join(execSync("npm root -g").toString().trim(), "playwright")); }
}
