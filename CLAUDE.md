# Web2D Rig の決まりごと

- 2つの柱（吉野さん 2026-12-12）を崩さない: (1) スマートフォンで扱える（新しい操作は指だけ・幅 900px 以下の画面でもできるようにし、Playwright のスマートフォンの表示で確かめる）(2) AI に任せれば環境を選ばず使える（character.json の説明と algorithm だけで再現できる。特定のエンジン専用の書き出しを足さない）。

- ビルド不要の HTML + ES modules（`web/`）。依存のパッケージを足さない。`web/js/model.js` は DOM に依存させない（node で検査する）。
- 書き出し（character.json）の形を変えたら、`web/js/export.js` の `fields`・`ALGORITHM`・`FORMAT_MD` と、再生の見本 `web/player/web2d-rig-player.js` を同じ変更でそろえる。character.json とPNG だけで再現できることを保つ。
- ツールの名前は Web2D Rig（2026-12-12 に Kiriko から変更）。形式名は `web2d-rig-project` / `web2d-rig-export`。古い形式名（`kiriko-*`・`muscle-chara-*`、一覧は `web/js/model.js` の `PROJECT_FORMATS`・`EXPORT_FORMATS`）のファイルも読めるようにしておく。IndexedDB の名前 `muscle-chara-tool` は変えない（公開先の origin が同じなので、以前の作業がそのまま残る）。
- 画面を変えたら、使い方の案内（`web/js/help.js`）の文を直し、`node tests/help_shots.mjs` で案内の写真を撮り直す。
- 画面に操作を足したら、同じ操作を `web/js/agent.js` の道具にも足す（AI に任せられることを保つ）。WebMCP の無いブラウザでは登録しない。
- 検査: `node tests/test.mjs`（必須）、描画や書き出しを変えたら `node tests/pixel.mjs`、道具や画面を変えたら `node tests/agent.mjs` も。PR のマージは手元の検査で決め、CI を待たない。
- 公開リポジトリなので、個人の絵の素材や手元のパスを入れない。検査の見本は `tests/sample_project.mjs` で作る。
- GitHub Actions は利用時間を抑えるため手動の実行（workflow_dispatch）だけにする。push・PR・schedule では動かさない。ワークフローを起動するのはユーザーが Run workflow を押すときだけで、Claude は API・gh・MCP のどれでも起動・再実行しない（手順を渡して頼み、結果を報告する）。どのジョブにも timeout-minutes を付ける。
