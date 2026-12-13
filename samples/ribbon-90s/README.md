# リボンのリズム

[Web2D Rig で開く](https://ta98cb250f.github.io/web2d-rig/?sample=ribbon-90s)か、「開く」から[編集用のプロジェクト](ribbon-90s.chara.json)を読み込み、「アニメ」で「リズムに乗って」を再生します。16秒、120 BPM のループです。左右は画面を基準にしています。

- 7.5秒から8.5秒にかけて「上半身」「前腕」「手首」のキーをたどると、腕を開いて胸元へ戻す動きを確認できます。
- 「口を閉じる」「にっ」「口を開けて笑う」の不透明度と「にっこり」「口を開けて笑う」の変形を組み合わせています。横長の笑顔は5秒付近、口を開けた笑顔は8秒と14秒付近です。
- 左右の瞳と瞳の光は、それぞれ白目をクリッピングマスクにしています。目を閉じるときに白目が細くなると、瞳も一緒に隠れます。

エディタでは無音です。動画編集時に[音楽](beat.m4a)の先頭を映像の0秒に合わせると、腕の開閉や表情が曲の拍に合います。[プレビュー GIF](ribbon-90s.gif) は元の動画の6〜10秒を抜き出したものです。エディタでは背景を透過にし、髪や表情の動きをボーンと変形で再現しています。

## Ribbon Rhythm

Load [the project](ribbon-90s.chara.json) with Open and play the 16-second loop. Compare the arms and mouth at 5, 8 and 14 seconds. Each eye uses its own clipping mask for the iris and highlights. Align the [original 120 BPM track](beat.m4a) with the first frame in a video editor.
