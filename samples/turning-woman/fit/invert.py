# register.py の対応（/tmp/reg_<単位>_<向き>.npz）から、部品の全頂点の左右の位置を求めて turn_fit.json を書く
import json, sys, numpy as np
MESH, OUT = sys.argv[1:3]
NAMES = {"後ろ髪":"hair_back","体":"body","顔":"face","左の白目":"eye_white_l","左の黒目":"iris_l","左のまつ毛":"lash_l","右の白目":"eye_white_r","右の黒目":"iris_r","右のまつ毛":"lash_r","左の閉じた目":"eye_closed_l","右の閉じた目":"eye_closed_r","左の眉":"brow_l","右の眉":"brow_r","口":"mouth","開いた口":"mouth_open","左の横髪":"side_hair_l","右の横髪":"side_hair_r","前髪":"bangs"}
UNIT = {"hair_back":"hair_back","body":"body","face":"face","eye_white_l":"eye_l","lash_l":"eye_l","eye_closed_l":"eye_l","eye_white_r":"eye_r","lash_r":"eye_r","eye_closed_r":"eye_r","iris_l":"iris_l","iris_r":"iris_r","brow_l":"brow_l","brow_r":"brow_r","mouth":"mouth","mouth_open":"mouth","side_hair_l":"side_hair_l","side_hair_r":"side_hair_r","bangs":"bangs"}
def load(u, v):
    z = np.load(f"/tmp/reg_{u}_{v}.npz"); return z["d"], z["box"]
def samp(d, box, p):
    x0, y0 = box[:2]; h, w = d.shape[1:]
    x = np.clip(p[:, 0] - x0, 0, w - 1.001); y = np.clip(p[:, 1] - y0, 0, h - 1.001)
    xi, yi = x.astype(int), y.astype(int); fx, fy = x - xi, y - yi
    return np.stack([a[yi, xi] * (1 - fx) * (1 - fy) + a[yi, xi + 1] * fx * (1 - fy) + a[yi + 1, xi] * (1 - fx) * fy + a[yi + 1, xi + 1] * fx * fy for a in d], 1)
def invert(d, box, V):
    p = V.copy()
    for _ in range(300): p = p - 0.6 * (p + samp(d, box, p) - V)
    return p, np.abs(p + samp(d, box, p) - V).max(1)
def area(Q, T): a, b, c = Q[T[:, 0]], Q[T[:, 1]], Q[T[:, 2]]; return (b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1]) - (b[:, 1]-a[:, 1])*(c[:, 0]-a[:, 0])
meshes = json.load(open(MESH)); res = {}
for pname, m in meshes.items():
    key = NAMES[pname]; V = np.array(m["verts"], float); T = np.array(m["tris"])
    for v in (-1, 1):
        d, box = load(UNIT[key], v); p, err = invert(d, box, V)
        a0, a1 = area(V, T), area(p, T)
        flips = int(((np.sign(a0) != np.sign(a1)) & (np.abs(a0) > 1)).sum())
        squash = float(np.percentile(a1[np.abs(a0) > 1] / a0[np.abs(a0) > 1], 1))
        print(f"{key:13s} {v:+d} 頂点 {len(V):4d} 逆の誤差 最大 {err.max():.2f}px 裏返り {flips} 面積比の1%点 {squash:.2f}")
        if key == "body":
            # 顎の下の首の陰（正面の絵で顎のすぐ下に描かれた陰）は、顎について動く。襟もとへ向かって体の対応に戻る
            fd, fb = load("face", v); pf, _ = invert(fd, fb, np.c_[V[:, 0], np.minimum(V[:, 1], 680)])
            dface = pf - np.c_[V[:, 0], np.minimum(V[:, 1], 680)]
            t = np.clip((750 - V[:, 1]) / 60, 0, 1) * np.clip((170 - np.abs(V[:, 0] - 520)) / 40, 0, 1); t = (t * t * (3 - 2 * t))[:, None]
            dd = p - V; dd[:, 1:] = (1 - t) * dd[:, 1:] + t * dface[:, 1:]; p = V + dd   # 縦だけ顎について動く（横は首の対応のまま）
            a1 = area(p, T); print("   首を顎に合わせた後の裏返り", int(((np.sign(a0) != np.sign(a1)) & (np.abs(a0) > 1)).sum()))
        res.setdefault(key, {})[str(v)] = (p - V).round(2).tolist()
json.dump(res, open(OUT, "w")); print("wrote", OUT)
