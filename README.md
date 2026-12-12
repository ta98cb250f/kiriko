# Kiriko（切り子）

Kiriko — a browser-based 2D character rigging and animation tool that works on smartphones, and whose export is self-describing so any AI can reimplement playback for any engine. Cut parts from images or PSD files, add bones, meshes and deformers, animate them, and export a portable zip (PNG + JSON). No build step, no server: the images never leave your browser.

- 公開版: https://ta98cb250f.github.io/kiriko/
- English summary is at the end.

絵を切り出して組み、メッシュとボーンで動かす 2D キャラクターのリグ・アニメのツールです。ビルド不要の HTML と JavaScript だけで、ブラウザの中で動きます。

## Kiriko の2つの柱

1. **スマートフォンで扱える。** インストール不要で、スマートフォンのブラウザでも切り出し・骨・変形・アニメの編集から書き出しまでできます。狭い画面では一覧と設定を引き出しにし、2本指で移動・拡大し、修飾キーの代わりのボタンを出します。
2. **AI に任せれば、環境を選ばずに使える。** 書き出しの character.json は、概要・項目の意味（`fields`）・計算の手順（`algorithm`）を中に持っています。この JSON と PNG を AI に渡せば、Godot・Unity・Web など、どのエンジンや言語にも再生のコードを書かせられます。手本として、JSON と PNG だけで描く再生スクリプト（`web/player/kiriko-player.js`）を付けています。このスクリプトの描画がツールの描画と画素で一致することは、検査で確かめています。

新しい機能を足すときも、この2つを崩しません。スマートフォンで操作できること、JSON の説明だけで再現できることを保ちます。

## 流れ

画像を読み込む → 範囲を切り出して部品にする → 配置・描画順 → メッシュ → 骨 → ウェイト → 変形（デフォーマー）→ キーとアニメーション → zip で書き出し。

- **素材**: PSD（レイヤーごとに部品になり、位置・順・非表示・不透明度を保つ。8 bit の RGB とグレー、RLE と ZIP 圧縮）、透過画像（PNG・WebP）、緑 (#00FF00) の背景の画像。透過している画像には緑抜きをしない（緑の色を残す）。
- **変形（Live2D 型のデフォーマー）**: パラメータ（例: 胴のひねり）の値ごとに、格子の点か部品の頂点のずれ（形）を作る。値の間は直線で混ぜ、複数のパラメータは足し合わせる。格子のずれは Catmull-Rom の双3次で頂点へ配る。順番は 格子 → 頂点の形 → 骨のスキニング。アニメの中で形を直接キーにすることもできる。
- **アニメ**: 骨の回転・位置・伸び、パラメータ、部品の不透明度・描く順をキーにする。キーごとの緩急（直線・止める・ゆっくり出る/止まる・3次ベジェ）。揺れ物（ばね）の骨は時刻だけで決まる計算で揺れる。
- **スマートフォン**: 幅 900px 以下では一覧・設定を引き出しにし、2本指で移動・拡大、修飾キーの代わりのボタンを出す。
- **保存**: 作業はブラウザ（IndexedDB）に自動保存する。「保存」で `.chara.json` に書き出して持ち運ぶ。「開く」で `.chara.json` と書き出した zip を開ける。

## 書き出し（zip）

| ファイル | 中身 |
|---|---|
| `character.json` | 汎用の形式（`kiriko-export` v1）。骨・部品のメッシュとウェイト・変形・アニメ・焼いた値 |
| `parts/*.png` | 部品ごとの画像 |
| `FORMAT.md` | character.json の形式の説明 |
| `project.chara.json` | このツールのプロジェクト全体（もう一度開いて編集するため） |
| `sprites/`（選んだとき） | アニメごとのスプライトシート（透過 PNG ＋ JSON）と連番 PNG |

character.json は、他のエンジンや AI がこれ1つ（と PNG）だけで読んで再現できるように作ってあります。

- `overview`（全体の概要の文章）、要素ごとの `summary`、各項目の意味・型・単位の表 `fields`、ツールで書いた `description`。
- `algorithm`: 描くまでの計算の手順（評価の順番、補間とカーブの式、変形の混ぜ方、スキニング、揺れ物の扱い）。
- `baked`: 揺れ物を含む骨・部品の値を一定の間隔で焼いたもの。計算を再現しなくても使える。
- `files`: zip の中の各ファイルの種類・大きさ・画素数・元の素材の位置。

同じ計算を JavaScript で書いた見本が [`web/player/kiriko-player.js`](web/player/kiriko-player.js) です。ツールのコードを使わず、character.json と PNG だけで描きます。ツールの描画と画素で一致することを `tests/pixel.mjs` で確かめています。

```js
import { KirikoPlayer, drawFrame } from "./kiriko-player.js";
const player = new KirikoPlayer(characterJson);       // character.json を読んだもの
const frame = player.frame("run", 0.25);              // アニメ名と秒 → 描く順の部品（頂点・uv・三角形・不透明度）
cache = drawFrame(gl, frame, images, { x: 0, y: 0, zoom: 1 }, width, height, cache); // WebGL で描く
```

## ファイル

- `web/` 公開するツール（GitHub Pages の中身）
  - `js/model.js` データと計算（配置・骨・ウェイト・補間・スキニング・変形・揺れ物）。DOM に依存しない
  - `js/geom.js` 多角形・Delaunay・行列 / `js/trace.js` 透明でない画素から輪郭
  - `js/render.js` WebGL の描画 / `js/textures.js` 画像の読み込みと部品の切り抜き
  - `js/psd.js` PSD / `js/export.js` 書き出しの JSON と説明 / `js/zip.js`・`js/unzip.js` ZIP / `js/store.js` 自動保存
  - `js/main.js` 画面と操作
  - `player/kiriko-player.js` 書き出しの再生の見本
- `tests/` 検査

## 検査と手元での実行

```sh
npm test               # 計算・書き出し・読み込み・再生の見本との頂点の一致（node だけ）
npm run test:pixel     # 書き出しを再生の見本で描き直し、ツールの描画と画素で比べる（Playwright と Chromium が要る）
npm run serve          # http://localhost:8000/ で開く
```

`KIRIKO_PROJECTS=a.chara.json:b.chara.json` を付けると、手元のプロジェクトでも同じ検査をします。

## 公開

`.github/workflows/pages.yml` で `web/` を GitHub Pages に出します。きっかけは手動の実行（Actions の画面の Run workflow）だけです。

## 古いファイルとの互換

2026-12-12 以前の形式名 `muscle-chara-tool`（プロジェクト）と `muscle-chara-export`（書き出し）のファイルもそのまま開けます。自動保存の場所（IndexedDB の名前）は以前のまま `muscle-chara-tool` です。

## English summary

Kiriko is a no-build HTML/JavaScript tool for 2D mesh-deformation characters (similar in spirit to Spine or Live2D). Load PSD/PNG/WebP (or green-screen images), cut them into parts, build triangle meshes, add a bone hierarchy with weights, add lattice/vertex deformers driven by parameters, and animate bones, parameters, opacity and draw order with per-key easing and spring bones.

Export produces a zip with `character.json` (format `kiriko-export` v1) and part PNGs. The JSON is self-describing: it contains an overview, per-field documentation, and an `algorithm` section describing the exact evaluation order and formulas, plus baked samples. `web/player/kiriko-player.js` is a small reference player that renders from the export alone; `tests/pixel.mjs` checks it matches the editor's own rendering pixel by pixel.

Everything runs locally in the browser; images are not uploaded anywhere. MIT License.
