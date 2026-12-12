# サンプル: 横向きに歩く少女

![歩く少女](walk.gif)

Web2D Rig の道具（`window.web2dRig.call`）だけで組んだ、右向きに歩く少女のキャラクターです。部品の PNG からプロジェクトと書き出しまでを、`build_walk.mjs` が組み立てます。

| ファイル | 中身 |
|---|---|
| `parts/*.png` | 部品（700×1100 の同じ大きさの画像に、キャラの位置で描いたレイヤー）。腕と脚は肩から指先・腿の付け根から靴までを1枚にしてある |
| `parts/joints.json` | 関節の位置の直し（股関節・ひざ・足首・つま先、ポニーテール、リボン） |
| `walk.chara.json` | ツールのプロジェクト（「開く」でそのまま開ける） |
| `walk.zip` | 書き出し（character.json・parts/・FORMAT.md・project.chara.json） |
| `sheet.png` | 1周を8コマに並べた確認の絵 |
| `build_walk.mjs`・`parts.mjs` | 組み立てのスクリプト。`report.json` に検査の結果を書く |

```sh
node samples/walking-girl/build_walk.mjs samples/walking-girl/parts --out samples/walking-girl
```

## 組み方

- **骨とウェイト**: 腰・頭、腕と脚は3本ずつ（上腕・前腕・手、腿・すね・足）。腕と脚は1枚の絵なので、肘とひざは2本の骨のウェイトを混ぜて曲げ、つなぎ目の線が出ない。足首より下（靴）は足の骨だけに付ける。
- **揺れ物**: ポニーテール（2本）・リボン・スカート・後ろ髪。
- **変形**: スカートは格子デフォーマー。パラメータ「スカート前」「スカート後」（腿が前・後ろへ出た角度）で裾ごと押し出し、脚がスカートからはみ出さない。
- **歩き**: 1周 1.125 秒（書き出しの fps 12・24・60 でちょうど割り切れる長さ。揺れ物の baked とスプライトの時刻がそろう）。脚の角度は人の実測の歩きを、このキャラの脚に載せ替えたもの。立ち足は、かかと → つま先を地面に着けたまま一定の速さで後ろへ動かす（2本の骨の IK）。歩く速さは約 395 px/秒（絵の座標）。
- **まばたき**: 開いた目と閉じた目の部品を、表示のキーで入れ替える。

検査（`report.json`）: 全部の部品に骨、関節のつながり、揺れ物、まばたき、足が地面に着く・めり込まない、立ち足が滑らない（後ろへ動く速さがほぼ一定）、書き出し。`tests/pixel.mjs` は、このサンプルの書き出しを再生の見本で描き直し、ツールの描画と画素で比べる。

## 出どころ

- 絵: 画像生成（OpenAI Codex CLI の画像生成）で設定画と部品を描き、透明な背景で切り分けたオリジナルのキャラクター。
- 歩きの角度: CMU Graphics Lab Motion Capture Database（http://mocap.cs.cmu.edu/ ）の被験者 09 の歩き（09_12）の6周を、かかとが着く時刻で合わせて平均した値。"The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217."
