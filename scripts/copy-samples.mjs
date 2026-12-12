// ローカルと Pages で同じ見本を開けるように、編集用のプロジェクトだけを写す。
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

for (const dir of readdirSync("samples", { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const src = join("samples", dir.name), dest = join("web", src);
  for (const file of readdirSync(src)) {
    if (!file.endsWith(".chara.json")) continue;
    mkdirSync(dest, { recursive: true });
    copyFileSync(join(src, file), join(dest, file));
  }
}
