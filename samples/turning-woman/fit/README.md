# 左右を向いた絵への位置合わせ（作業中のサンプル）

- `reference/sheet/` 設定画（正面・左向き・右向き）、`reference/seg/` 左右の絵を正面と同じ部品に切り分けたもの。
- `register.py <メッシュ.json> <出力.json> [単位,...]`: 部品ごとに、正面の部品の絵を左右の絵のその部品へ合わせる（輪郭・明るさの模様・目印・なめらかさ・裏返り防止）。結果は `REGDIR`（既定 /tmp）の `reg_<単位>_<向き>.npz`。PyTorch（CPU）を使う。
- `invert.py <メッシュ.json> ../parts/turn_fit.json`: 対応から全頂点の左右の位置を求める。メッシュ.json は `DUMP_MESH=... node ../build_face.mjs ../parts` で書き出す。
- `metrics.py`・`paste.py`・`viz.py`・`edges.py`: 合い具合の確認。
- 5版の設定: `SMALL='{"photo":0.2,"reg":1.0}' SILW=10`、髪は `HAIR='{"photo":0.2,"reg":0.6}' POSW=3`。
