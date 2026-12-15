# Web2D Rig

[English](../README.md) | 日本語

- 公開版: https://ta98cb250f.github.io/web2d-rig/

絵を切り出して組み、メッシュとボーンで動かす 2D キャラクターのリグ・アニメのツールです。ビルド不要の HTML と JavaScript だけで、ブラウザの中で動きます。

## サンプル

### 横向きに歩く少女

<img src="../samples/walking-girl/walk.gif" alt="横向きに歩く少女" width="200">

[samples/walking-girl](../samples/walking-girl/) は、部品の PNG から AI の道具だけで組んだ、横向きに歩く少女です。腕と脚は1枚の絵をウェイトで曲げ、スカートは格子デフォーマー、ポニーテールとリボンは揺れ物、脚の動きは人の実測の歩きを載せ替えたものです。[ツールで開く](https://ta98cb250f.github.io/web2d-rig/?sample=walking-girl)（ダウンロード不要）か、ツールの「新規」→「見本を開く」で、そのまま編集できます。AI の道具では `open_project` に `sample: "walking-girl"`。

### 左右を向く子ぎつね「コハク」

<img src="../samples/kohaku/kohaku.gif" alt="まばたきして左右を向くコハク" width="200">

[コハク](../samples/kohaku/) は6秒間のループで左右を見回します。タイムラインで「目線」と「顔の向き」のキーを比べると、顔より先に目が動く様子がわかります。「まばたき」には、まぶたの不透明度の変化も組み合わせています。

[ツールで開く](https://ta98cb250f.github.io/web2d-rig/?sample=kohaku)か、「新規」→「見本を開く: 左右を向く子ぎつね『コハク』」を選びます。AI の道具では `open_project` に `sample: "kohaku"` を指定します。

### 話すVTuber「マイクロ波背景放射」

<img src="../samples/cmb/cmb.gif" alt="まばたきやうなずきを交えながら挨拶するマイクロ波背景放射" width="288">

[ツールで開く](https://ta98cb250f.github.io/web2d-rig/?sample=cmb)か、「新規」から「話すVTuber『マイクロ波背景放射』」を選びます。AI の道具では `open_project` に `sample: "cmb"` を指定します。

9秒間の「星空のごあいさつ」を再生し、「口の開き」と「口の横幅」のキーを比べると、発音に合わせた口の形の変化を確認できます。エディタでは無音です。音声を付けるには、動画編集ソフトで [voice.wav](../samples/cmb/voice.wav) を映像の先頭に合わせます。[音声のクレジット](../samples/cmb/README.md)

### 90年代アニメ風ダンス「リボンのリズム」

<img src="../samples/ribbon-90s/ribbon-90s.gif" alt="左右に揺れながら両腕を広げて笑うダンサー" width="288">

[ツールで開く](https://ta98cb250f.github.io/web2d-rig/?sample=ribbon-90s)か、「新規」から「90年代アニメ風ダンス『リボンのリズム』」を選びます。AI の道具では `open_project` に `sample: "ribbon-90s"` を指定します。

16秒のループです。8秒付近で前腕と手首のキーを比べると、両腕を広げて胸元に戻す動きがわかります。左右の瞳と光は白目のクリッピングマスクで隠れます。エディタでは無音です。[編集のヒントと別添の音楽（120 BPM）](../samples/ribbon-90s/)

## Web2D Rig の2つの柱

1. **スマートフォンで扱える。** インストール不要で、スマートフォンのブラウザでも切り出し・骨・変形・アニメの編集から書き出しまでできます。狭い画面では一覧と設定を引き出しにし、2本指で移動・拡大し、修飾キーの代わりのボタンを出します。
2. **AI に任せれば、環境を選ばずに使える。** 書き出しの character.json は、概要・項目の意味（`fields`）・計算の手順（`algorithm`）を中に持っています。この JSON と PNG を AI に渡せば、Godot・Unity・Web など、どのエンジンや言語にも再生のコードを書かせられます。手本として、JSON と PNG だけで描く再生スクリプト（`web/player/web2d-rig-player.js`）を付けています。このスクリプトの描画がツールの描画と画素で一致することは、検査で確かめています。

新しい機能を足すときも、この2つを崩しません。スマートフォンで操作できること、JSON の説明だけで再現できることを保ちます。

## 流れ

画像を読み込む → 範囲を切り出して部品にする → 配置・描画順 → メッシュ → 骨 → ウェイト → 変形（デフォーマー）→ キーとアニメーション → zip で書き出し。

- **素材**: PSD（レイヤーごとに部品になり、位置・順・非表示・不透明度を保つ。8 bit の RGB とグレー、RLE と ZIP 圧縮）、透過画像（PNG・WebP）、緑 (#00FF00) の背景の画像。透過している画像には緑抜きをしない（緑の色を残す）。
- **変形（Live2D 型のデフォーマー）**: パラメータ（例: 胴のひねり）の値ごとに、格子の点か部品の頂点のずれ（形）を作る。値の間は直線で混ぜ、複数のパラメータは足し合わせる。格子のずれは Catmull-Rom の双3次で頂点へ配る。順番は 格子 → 頂点の形 → 骨のスキニング → グルー。アニメの中で形を直接キーにすることもできる。
- **クリッピングマスク**: 部品を、別の部品の形の内側だけに描く（白目の中の黒目、顔の中のほお紅）。「反転」で外側だけ。マスクは動き・変形した形と不透明度に付いていく。
- **グルー**: 2つの部品の継ぎ目の近い頂点を組にし、スキニングの後に休みの位置関係のまま一緒に動かす（継ぎ目が開かない）。合わせる先でどちらの動きに寄せるかを決め、まわりの頂点にもなめらかに広げる。
- **アニメ**: 骨の回転・位置・伸び、パラメータ、部品の不透明度・描く順をキーにする。キーごとの緩急（直線・止める・ゆっくり出る/止まる・3次ベジェ）。揺れ物（ばね）の骨は時刻だけで決まる計算で揺れる。
- **スマートフォン**: 幅 900px 以下では一覧・設定を引き出しにし、2本指で移動・拡大、修飾キーの代わりのボタンを出す。
- **案内**: 画面のあちこちの「?」で、番号の印を付けた画面写真つきの使い方が開く。
- **全キー**: タイムラインの一番上の「全キー」の行で、その時刻の全部のキーをまとめて選ぶ・動かす・消す・写す・貼る。
- **保存**: 作業はブラウザ（IndexedDB）に自動保存する。「保存」で `.chara.json` に書き出して持ち運ぶ。「開く」で `.chara.json` と書き出した zip を開ける。

## 書き出し（zip）

| ファイル | 中身 |
|---|---|
| `character.json` | 汎用の形式（`web2d-rig-export` v1）。骨・部品のメッシュとウェイト・変形・アニメ・焼いた値 |
| `parts/*.png` | 部品ごとの画像 |
| `FORMAT.md` | character.json の形式の説明 |
| `project.chara.json` | このツールのプロジェクト全体（もう一度開いて編集するため） |
| `sprites/`（選んだとき） | アニメごとのスプライトシート（透過 PNG ＋ JSON）と連番 PNG |

character.json は、他のエンジンや AI がこれ1つ（と PNG）だけで読んで再現できるように作ってあります。

- `overview`（全体の概要の文章）、要素ごとの `summary`、各項目の意味・型・単位の表 `fields`、ツールで書いた `description`。
- `algorithm`: 描くまでの計算の手順（評価の順番、補間とカーブの式、変形の混ぜ方、スキニング、揺れ物の扱い）。
- `animations[].baked`: 揺れ物を含む骨・部品の値を等間隔 `dt`（= length / round(length × fps)）で焼いたもの。計算を再現しなくても使える。
- `files`: zip の中の各ファイルの種類・大きさ・画素数・元の素材の位置。

同じ計算を JavaScript で書いた見本が [`web/player/web2d-rig-player.js`](../web/player/web2d-rig-player.js) です。ツールのコードを使わず、character.json と PNG だけで描きます。ツールの描画と画素で一致することを `tests/pixel.mjs` で確かめています。

```js
import { RigPlayer, drawFrame } from "./web2d-rig-player.js";
const player = new RigPlayer(characterJson);       // character.json を読んだもの
const frame = player.frame("run", 0.25);              // アニメ名と秒 → 描く順の部品（頂点・uv・三角形・不透明度）
cache = drawFrame(gl, frame, images, { x: 0, y: 0, zoom: 1 }, width, height, cache); // WebGL で描く
```

## AI の道具（WebMCP）

Web2D Rig の操作は一通り、AI が呼べる道具（ツール）になっています。WebMCP に対応したブラウザでは、ページを開くと `document.modelContext.registerTool` で登録されます。WebMCP は W3C の Web Machine Learning コミュニティグループの草案です（[仕様](https://webmachinelearning.github.io/webmcp/)）。2026年12月の時点で使えるのは、Chrome の実験的な機能のフラグかオリジントライアルのときだけです。対応していないブラウザ（今のスマートフォンを含む）では何も登録せず、画面の操作は変わりません。

WebMCP が無くても、どのブラウザでも `window.web2dRig.call(名前, 入力)` で同じ道具を呼べます。道具の一覧は `window.web2dRig.tools` にあります。Playwright やブラウザを操作する AI からも、そのまま使えます。

```js
await web2dRig.call("add_image", { url: "body.png" });
await web2dRig.call("add_part", { auto_at: [150, 130], name: "胴" });        // 透明な背景の画像なら輪郭を自動でとる
await web2dRig.call("add_bone", { name: "背骨", x: 150, y: 220, tip_x: 150, tip_y: 50 });
await web2dRig.call("set_keys", { keys: [{ kind: "bone", target: "背骨", channel: "rot", time: 0.5, value: 0.2, ease: "inout" }] });
await web2dRig.call("render_frame", { time: 0.25 });                         // 見た目を PNG で確かめる
```

| 道具 | 何をするか |
|---|---|
| `get_project_summary` | 今のプロジェクトの一覧（画像・部品・骨・パラメータ・格子・アニメの id と名前・位置）と、今のモード・時刻・選択 |
| `get_project_json` | プロジェクト全体の JSON（ツールの保存形式 web2d-rig-project） |
| `get_export_json` | 書き出しの character.json（web2d-rig-export）の中身 |
| `render_frame` | キャラクターを1コマ描いた PNG（白い背景）を data URL で返す |
| `new_project` | 新しい空のプロジェクトにする（今のプロジェクトは消える） |
| `open_project` | プロジェクトを開く（JSON か URL。.chara.json と書き出した zip） |
| `set_project_info` | プロジェクトの名前・説明（書き出しの JSON に入る）、メッシュの細かさ（新しく作る部品の頂点の間隔 px）を変える |
| `undo` | 直前の変更を取り消して、1つ前の状態に戻す（道具で行った変更も画面での変更も同じ履歴） |
| `redo` | `undo` で取り消した変更をやり直す |
| `add_image` | 画像を素材に足す（PNG・WebP・JPEG。PSD はレイヤーごとに部品まで作る） |
| `add_part` | 素材の画像の範囲（多角形・矩形・自動の輪郭）を切り出して部品にする |
| `update_part` | 部品の配置・描く順・表示・不透明度・説明・輪郭・クリッピングマスクを変える |
| `add_bone` | 骨を足す（根元と先、親） |
| `update_bone` | 骨を変える（休みの姿勢の根元・先・親・名前・揺れ物） |
| `set_weights` | 部品のウェイト（どの骨にどれだけ付いて動くか）を決める |
| `get_mesh` | 部品のメッシュ（休みの頂点の世界座標・三角形・輪郭の頂点の数）とウェイトを返す |
| `add_param` | パラメータ（例: 胴のひねり）を足す |
| `add_deformer` | 部品を覆う格子デフォーマー（cols×rows の点、Catmull-Rom 双3次で頂点を曲げる）を作り、部品を付ける |
| `set_shape` | パラメータがある値のときの形（ずれ）を作る |
| `add_glue` / `update_glue` | 2つの部品の継ぎ目の頂点をつなぐグルーを作る・変える（合わせる先・半径・まわりへ広げる距離） |
| `add_clip` | アニメを足す（既定 1 秒・ループ・なめらか補間） |
| `update_clip` | アニメの名前・長さ・ループ・補間（なめらか `smooth` / 直線 `linear`）を変える |
| `set_keys` | アニメにキーをまとめて打つ（骨・パラメータ・不透明度と描く順・変形、キーごとの緩急） |
| `delete_keys` | キーを消す |
| `copy_keys` | ある時刻の全部のキー（骨・パラメータ・部品・変形、緩急も）を別の時刻や別のアニメへ写す |
| `simplify_keys` | 動きのずれが許す量（px）以内で骨とパラメータのキーを間引き、残したキーの値を合わせ直す。`same_times` で全部の骨の同じ時刻にキーを残す |
| `get_pose` | あるアニメのある時刻の、骨ごとの値・パラメータの値・部品の表示状態（揺れ物も含められる） |
| `delete_item` | 部品・骨・画像・パラメータ・格子・グルー・アニメを消す（関係するキー・形・ウェイト・グルーも消す） |
| `set_view` | 画面の表示（モード・アニメ・時刻・選択）を変える。人が見るためで、データは変わらない |
| `get_help` | 画面の使い方の案内（項目の一覧、または項目の説明・手順と印の付いた画面写真の URL） |
| `export_zip` | 書き出しの zip（character.json・parts/*.png・FORMAT.md・project.chara.json、選べば sprites/）を作る |

座標は素材の画像の画素（x は右、y は下）、角度はラジアン（正は画面で時計回り）、時刻は秒です。部品・骨などは id でも名前でも指せます。道具で行った変更も画面と同じ元に戻す（`undo`）の履歴に入り、自動保存されます。

## ファイル

- `web/` 公開するツール（GitHub Pages の中身）
  - `js/model.js` データと計算（配置・骨・ウェイト・補間・スキニング・変形・揺れ物）。DOM に依存しない
  - `js/geom.js` 多角形・Delaunay・行列 / `js/trace.js` 透明でない画素から輪郭
  - `js/render.js` WebGL の描画 / `js/textures.js` 画像の読み込みと部品の切り抜き
  - `js/psd.js` PSD / `js/export.js` 書き出しの JSON と説明 / `js/zip.js`・`js/unzip.js` ZIP / `js/store.js` 自動保存
  - `js/main.js` 画面と操作
  - `js/agent.js` AI の道具（WebMCP と window.web2dRig）
  - `js/help.js` 使い方の案内（画面の「?」で開く）の文と、写真の撮り方 / `help/*.jpg` 番号の印を付けた画面写真
  - `player/web2d-rig-player.js` 書き出しの再生の見本
- `samples/kohaku/` 子ぎつねのサンプル（プロジェクト・プレビュー GIF）
- `samples/cmb/` 話すVTuberのサンプル（プロジェクト・プレビュー GIF・別添の音声）
- `samples/ribbon-90s/` リボンのリズム（プロジェクト・プレビュー GIF・別添の音楽）
- `samples/walking-girl/` サンプル（部品・プロジェクト・書き出し・組み立てのスクリプト）
- `tests/` 検査
- `docs/README.ja.md` この文書（日本語の README）

## 検査と手元での実行

```sh
npm test               # 計算・書き出し・読み込み・再生の見本との頂点の一致（node だけ）
npm run test:pixel     # 書き出しを再生の見本で描き直し、ツールの描画と画素で比べる（Playwright と Chromium が要る）
npm run test:agent     # AI の道具だけでキャラを作って書き出す。WebMCP の登録、スマートフォンの表示も確かめる
npm run help:shots     # 案内の写真 web/help/*.jpg を撮り直す（画面を変えたら。HELP_PROJECT=x.chara.json で写すキャラを変えられる）
npm run serve          # 見本をコピーし、http://localhost:8000/ で開く
```

`WEB2D_RIG_PROJECTS=a.chara.json:b.chara.json` を付けると、手元のプロジェクトでも同じ検査をします。

## 公開

`.github/workflows/pages.yml` で `web/` を GitHub Pages に出します。きっかけは手動の実行（Actions の画面の Run workflow）だけです。

## 古いファイルとの互換

以前の名前（Kiriko、その前の muscle-chara）のときの形式名 `kiriko-project`・`muscle-chara-tool`（プロジェクト）と `kiriko-export`・`muscle-chara-export`（書き出し）のファイルも、そのまま開けます。自動保存の場所（IndexedDB の名前）は以前のまま `muscle-chara-tool` です。

## ライセンス

MIT
