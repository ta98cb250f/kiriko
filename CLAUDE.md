# Kiriko の決まりごと

- ビルド不要の HTML + ES modules（`web/`）。依存のパッケージを足さない。`web/js/model.js` は DOM に依存させない（node で検査する）。
- 書き出し（character.json）の形を変えたら、`web/js/export.js` の `fields`・`ALGORITHM`・`FORMAT_MD` と、再生の見本 `web/player/kiriko-player.js` を同じ変更でそろえる。character.json とPNG だけで再現できることを保つ。
- 古い形式名（`muscle-chara-tool` / `muscle-chara-export`）のファイルも読めるようにしておく。IndexedDB の名前 `muscle-chara-tool` は変えない（公開先の origin が同じなので、以前の作業がそのまま残る）。
- 検査: `node tests/test.mjs`（必須）、描画や書き出しを変えたら `node tests/pixel.mjs` も。PR のマージは手元の検査で決め、CI を待たない。
- 公開リポジトリなので、個人の絵の素材や手元のパスを入れない。検査の見本は `tests/sample_project.mjs` で作る。
- GitHub Actions は利用時間を抑えるため手動の実行（workflow_dispatch）だけにする。push・PR・schedule では動かさない。ワークフローを起動するのはユーザーが Run workflow を押すときだけで、Claude は API・gh・MCP のどれでも起動・再実行しない（手順を渡して頼み、結果を報告する）。どのジョブにも timeout-minutes を付ける。
