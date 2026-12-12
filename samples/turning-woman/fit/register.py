# 部品ごとに、正面の部品の絵を左右を向いた絵のその部品に合わせる（色・輪郭・目印を同時に）。
# 求めるのは「左右の絵の点 p → 正面の部品の点 B(p)」の対応（粗い格子のずれを双3次でなめらかに広げたもの）。
# 合わせ方:
#   色      … 左右の絵でその部品と切り分けられた画素で、正面の部品の色と左右の絵の色の差
#   輪郭    … その部品の画素では正面の部品の不透明度が 1、より奥の部品・背景の画素では 0（手前の部品に隠れた画素は問わない）
#   目印    … 目・鼻・口・顎・眉・耳飾りの目印は、正面の目印へ写る
#   なめらかさ … ずれの2階差分を小さく、三角形が裏返らない（ヤコビアンが小さくならない）
# 頂点の新しい位置は、B(p) = 頂点 を解いて求める（不動点反復）。
import json, sys, math, numpy as np, torch, torch.nn.functional as F
from PIL import Image
from scipy.interpolate import RBFInterpolator
torch.set_num_threads(4)
import os as _os
_H = _os.path.dirname(_os.path.abspath(__file__)); PARTS = f"{_H}/../parts"; SEG = f"{_H}/../reference/seg"; SHEET = f"{_H}/../reference/sheet"
MESH = sys.argv[1]; OUT = sys.argv[2]; ONLY = sys.argv[3].split(",") if len(sys.argv) > 3 else None
NAMES = {"後ろ髪":"hair_back","体":"body","顔":"face","左の白目":"eye_white_l","左の黒目":"iris_l","左のまつ毛":"lash_l","右の白目":"eye_white_r","右の黒目":"iris_r","右のまつ毛":"lash_r","左の閉じた目":"eye_closed_l","右の閉じた目":"eye_closed_r","左の眉":"brow_l","右の眉":"brow_r","口":"mouth","開いた口":"mouth_open","左の横髪":"side_hair_l","右の横髪":"side_hair_r","前髪":"bangs"}
ORDER = ["hair_back","body","face","eye_white_l","iris_l","lash_l","eye_white_r","iris_r","lash_r","eye_closed_l","eye_closed_r","brow_l","brow_r","mouth","mouth_open","side_hair_l","side_hair_r","bangs"]
SEGN = ["hair_back","body","face","eye_white_l","eye_white_r","iris_l","iris_r","lash_l","lash_r","brow_l","brow_r","mouth","side_hair_l","side_hair_r","bangs"]
LM = {
 "left_eye":[[460,450],[372,452],[567,447]],"right_eye":[[572,450],[462,452],[667,447]],
 "nose_tip":[[520,522],[387,520],[650,520]],"nose_base":[[520,545],[412,540],[625,537]],
 "mouth_l":[[470,592],[380,580],[572,577]],"mouth_r":[[574,592],[465,580],[657,572]],"mouth_c":[[520,600],[412,590],[620,585]],
 "chin":[[520,687],[420,667],[620,662]],"jaw_l":[[420,600],[380,610],[500,600]],"jaw_r":[[625,600],[530,600],[667,600]],
 "cheek_l":[[412,485],[345,485],None],"cheek_r":[[630,485],None,[695,480]],
 "brow_lo":[[430,415],[350,422],[545,415]],"brow_li":[[495,415],[407,415],[620,410]],"brow_ri":[[550,417],[442,410],[650,412]],"brow_ro":[[605,407],[510,415],[690,422]],
 "earring_l":[[387,545],None,[427,539]],"earring_r":[[652,542],[599,544],None],
}
# 合わせる単位（同じ対応を使う部品の組）と、その単位に効く目印
UNITS = {
 "hair_back": (["hair_back"], []),
 "body": (["body"], []),
 "face": (["face"], list(LM)),
 "eye_l": (["eye_white_l", "lash_l"], ["left_eye"]),
 "eye_r": (["eye_white_r", "lash_r"], ["right_eye"]),
 "iris_l": (["iris_l"], ["left_eye"]),
 "iris_r": (["iris_r"], ["right_eye"]),
 "brow_l": (["brow_l"], ["brow_lo", "brow_li"]),
 "brow_r": (["brow_r"], ["brow_ri", "brow_ro"]),
 "mouth": (["mouth"], ["mouth_l", "mouth_r", "mouth_c"]),
 "side_hair_l": (["side_hair_l"], []),
 "side_hair_r": (["side_hair_r"], []),
 "bangs": (["bangs"], []),
}
FOLLOW = {"eye_closed_l": "eye_l", "eye_closed_r": "eye_r", "mouth_open": "mouth"}   # 左右の絵に無い部品は、同じ所の部品の対応を使う
# 単位ごとの設定: 格子の間隔（粗→細）、なめらかさ、色の重み、ぼかし
CFG = {"face": dict(g=[48, 24, 12, 8], reg=1.0, photo=1.0, blur=[6, 3, 1.5, 1]),
       "body": dict(g=[96, 48, 24, 12], reg=0.5, photo=1.0, blur=[6, 3, 2, 1.5]),
       "hair_back": dict(g=[96, 48, 24], reg=3.0, photo=0.3, blur=[8, 4, 3]),
       "side_hair_l": dict(g=[64, 32, 16], reg=2.0, photo=0.5, blur=[8, 4, 2.5]),
       "side_hair_r": dict(g=[64, 32, 16], reg=2.0, photo=0.5, blur=[8, 4, 2.5]),
       "bangs": dict(g=[64, 32, 16], reg=1.5, photo=0.6, blur=[8, 4, 2]),
       }
SMALL = dict(g=[16, 8, 4], reg=3.0, photo=1.0, blur=[3, 1.5, 1])
import os
if os.environ.get("SMALL"): SMALL.update(json.loads(os.environ["SMALL"]))
if os.environ.get("HAIR"):
    for _k in ("hair_back", "side_hair_l", "side_hair_r", "bangs"): CFG[_k].update(json.loads(os.environ["HAIR"]))
POSW = float(os.environ.get("POSW", 1))
SILW = float(os.environ.get("SILW", 4)); LMW = float(os.environ.get("LMW", 0.15)); NIT = int(os.environ.get("NIT", 400))

def load_rgba(p): return np.array(Image.open(p).convert("RGBA")).astype(np.float32) / 255
def gblur(x, s):  # x: (C,H,W) tensor
    if s <= 0.3: return x
    r = int(math.ceil(3 * s)); t = torch.arange(-r, r + 1, dtype=torch.float32); k = torch.exp(-t * t / (2 * s * s)); k = k / k.sum()
    C = x.shape[0]; x = x[None]
    x = F.conv2d(F.pad(x, (r, r, 0, 0), mode="replicate"), k.view(1, 1, 1, -1).repeat(C, 1, 1, 1), groups=C)
    x = F.conv2d(F.pad(x, (0, 0, r, r), mode="replicate"), k.view(1, 1, -1, 1).repeat(C, 1, 1, 1), groups=C)
    return x[0]

src_img = {k: load_rgba(f"{PARTS}/{k}.png") for k in ORDER}
H, W = src_img["face"].shape[:2]
meshes = json.load(open(MESH))
res = {}; report = {}

def fit_unit(uname, view):
    members, lms = UNITS[uname]; cfg = CFG.get(uname, SMALL)
    col = 1 if view < 0 else 2; vn = "left" if view < 0 else "right"
    tgt = np.array(Image.open(f"{SHEET}/turn_{vn}.png").convert("RGB")).astype(np.float32) / 255
    lab = np.full((H, W), -1, int)
    for i, k in enumerate(SEGN):
        a = np.array(Image.open(f"{SEG}/{vn}/{k}.png"))[..., 3]; lab[a > 0] = ORDER.index(k)
    # 正面の単位の絵（部品を重ねたもの）
    S = np.zeros((H, W, 4), np.float32)
    for k in members:
        a = src_img[k][..., 3:4]; S[..., :3] = src_img[k][..., :3] * a + S[..., :3] * (1 - a); S[..., 3:4] = a + S[..., 3:4] * (1 - a)
    S[..., :3] /= np.maximum(S[..., 3:4], 1e-3)
    midx = [ORDER.index(k) for k in members]; lo = min(midx)
    pos = np.isin(lab, midx)
    neg = (lab == -1) | ((lab < lo) & (lab >= 0))
    # 合わせる範囲: 正面の部品と左右の絵の部品を囲む四角＋余白
    ys, xs = np.nonzero((S[..., 3] > 0.05) | pos)
    m = 40 if uname in UNITS and len(members) == 1 and members[0] in ("hair_back", "body", "side_hair_l", "side_hair_r", "bangs", "face") else 16
    x0, x1, y0, y1 = max(0, xs.min() - m), min(W, xs.max() + m), max(0, ys.min() - m), min(H, ys.max() + m)
    h, w = y1 - y0, x1 - x0
    ST = 2 if h * w > 250000 else 1
    T = torch.tensor(tgt[y0:y1, x0:x1]).permute(2, 0, 1)
    P = torch.tensor(pos[y0:y1, x0:x1], dtype=torch.float32); N = torch.tensor(neg[y0:y1, x0:x1], dtype=torch.float32)
    Sfull = torch.tensor(S).permute(2, 0, 1)
    # 目印
    lm_t = np.array([LM[k][col] for k in lms if LM[k][col]], float); lm_s = np.array([LM[k][0] for k in lms if LM[k][col]], float)
    # 初期値: 目印の薄板スプライン（左右の絵 → 正面）。体は動かない点を加える
    allk = [k for k in LM if LM[k][col]]
    A = np.array([LM[k][col] for k in allk], float); Bp = np.array([LM[k][0] for k in allk], float)
    fixed = np.array([[x, y] for x in range(140, 900, 60) for y in (800, 950, 1100, 1300, 1500)] + [[x, 760] for x in (150, 250, 790, 880)], float)
    A2 = np.vstack([A, fixed]); D2 = np.vstack([Bp - A, np.zeros((len(fixed), 2))])
    rbf = RBFInterpolator(A2, D2, kernel="thin_plate_spline", smoothing=2.0)
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    yys, xxs = torch.tensor(yy[::ST, ::ST]), torch.tensor(xx[::ST, ::ST])
    def ctrl_grid(g):
        gh, gw = int(math.ceil(h / g)) + 1, int(math.ceil(w / g)) + 1
        return gh, gw
    u = None
    for li, g in enumerate(cfg["g"]):
        gh, gw = ctrl_grid(g)
        cy = y0 + np.linspace(0, (gh - 1) * g, gh); cx = x0 + np.linspace(0, (gw - 1) * g, gw)
        CY, CX = np.meshgrid(cy, cx, indexing="ij")
        if u is None:
            init = rbf(np.c_[CX.ravel(), CY.ravel()]).reshape(gh, gw, 2)
            if uname in ("body",): init *= 0
        else:
            prev = u.detach()  # (2,gh0,gw0) → 新しい格子へ
            init = F.interpolate(prev[None], size=(gh, gw), mode="bilinear", align_corners=True)[0].permute(1, 2, 0).numpy()
            # 格子の広がりが少し違うので、密なずれから取り直す
            dense = up(prev, gh0, gw0, g0)
            iy = np.clip(((CY - y0)).astype(int), 0, h - 1); ix = np.clip(((CX - x0)).astype(int), 0, w - 1)
            init = dense.permute(1, 2, 0).numpy()[iy, ix]
        u = torch.tensor(np.ascontiguousarray(init.transpose(2, 0, 1)), dtype=torch.float32, requires_grad=True)
        gh0, gw0, g0 = gh, gw, g
        bl = cfg["blur"][li]
        Tb = gblur(T, bl); Sb = gblur(Sfull, bl)
        Sb_rgb = Sb[:3] / Sb[3:4].clamp(min=1e-3) * (Sb[3:4] > 1e-3)
        Sb = torch.cat([Sb_rgb, Sb[3:4]], 0)
        Pb = gblur(P[None], bl * 0.5)[0]; Nb = gblur(N[None], bl * 0.5)[0]
        HP = max(6.0, bl * 4)
        Tg = (Tb * torch.tensor([0.3, 0.59, 0.11])[:, None, None]).sum(0, keepdim=True); Th = Tg - gblur(Tg, HP)
        Tb_, Th_, Pb_, Nb_, P_ = Tb[:, ::ST, ::ST], Th[:, ::ST, ::ST], Pb[::ST, ::ST], Nb[::ST, ::ST], P[::ST, ::ST]
        hs_, ws_ = Tb_.shape[1:]
        opt = torch.optim.Adam([u], lr=0.6 if g >= 24 else 0.3)
        lt = torch.tensor(lm_t, dtype=torch.float32); ls_ = torch.tensor(lm_s, dtype=torch.float32)
        iters = 260 if li < len(cfg["g"]) - 1 else NIT
        for it in range(iters):
            opt.zero_grad()
            hh, ww = (gh - 1) * g // ST + 1, (gw - 1) * g // ST + 1
            d = F.interpolate(u[None], size=(hh, ww), mode="bicubic", align_corners=True)[0][:, :hs_, :ws_]
            bx = xxs + d[0]; by = yys + d[1]
            gx = bx / (W - 1) * 2 - 1; gy = by / (H - 1) * 2 - 1
            smp = F.grid_sample(Sb[None], torch.stack([gx, gy], -1)[None], mode="bilinear", padding_mode="zeros", align_corners=True)[0]
            sa = smp[3]; srgb = smp[:3]
            e_sil = POSW * ((1 - sa) ** 2 * Pb_).sum() / (Pb_.sum() + 1) + (sa ** 2 * Nb_).sum() / (Nb_.sum() + 1)
            # 色そのものは左右の絵で明るさが違うので、明るさの細かい模様（ぼかした差）を主に、色は弱く合わせる
            gs = (srgb * torch.tensor([0.3, 0.59, 0.11])[:, None, None]).sum(0, keepdim=True)
            hs = gs - gblur(gs, HP)
            diff = (srgb - Tb_)
            wgt = P_ * sa.detach().clamp(0, 1)
            e_ph = (torch.sqrt((hs[0] - Th_[0]) ** 2 + 1e-4) * wgt).sum() / (P_.sum() + 1) * 6 + 0.3 * (torch.sqrt((diff ** 2).sum(0) + 1e-4) * wgt).sum() / (P_.sum() + 1)
            # なめらかさ（格子の2階差分、間隔で正規化）
            dyy = u[:, 2:, :] - 2 * u[:, 1:-1, :] + u[:, :-2, :]; dxx = u[:, :, 2:] - 2 * u[:, :, 1:-1] + u[:, :, :-2]
            dxy = u[:, 1:, 1:] - u[:, 1:, :-1] - u[:, :-1, 1:] + u[:, :-1, :-1]
            e_reg = ((dyy ** 2).mean() + (dxx ** 2).mean() + 2 * (dxy ** 2).mean()) / (g * g) * 40
            # 裏返り防止: B のヤコビアン（格子上）
            jx = 1 + (u[0, :, 1:] - u[0, :, :-1]) / g; jy = 1 + (u[1, 1:, :] - u[1, :-1, :]) / g
            e_fold = (F.relu(0.35 - jx) ** 2).mean() + (F.relu(0.35 - jy) ** 2).mean()
            e_lm = torch.tensor(0.)
            if len(lm_t):
                # 目印の位置での B
                lx = (lt[:, 0] - x0) / ST / (ws_ - 1) * 2 - 1; ly = (lt[:, 1] - y0) / ST / (hs_ - 1) * 2 - 1
                dl = F.grid_sample(d[None], torch.stack([lx, ly], -1)[None, None], align_corners=True)[0, :, 0].T
                e_lm = (((lt + dl - ls_) ** 2).sum(1)).mean() / 25
            loss = SILW * e_sil + cfg["photo"] * e_ph + cfg["reg"] * e_reg + 50 * e_fold + LMW * e_lm
            loss.backward(); opt.step()
        print(f"  {uname} {vn} g={g} sil={e_sil.item():.4f} ph={e_ph.item():.4f} reg={e_reg.item():.4f} lm={e_lm.item():.2f}", flush=True)
    d = up(u.detach(), gh, gw, g).numpy()   # (2,h,w)
    return dict(d=d, box=(x0, y0, x1, y1))

def up(u, gh, gw, g):
    # 格子 (2,gh,gw) を (2,h,w) へ双3次で広げる（格子の (gh-1)*g の範囲を、そのまま画素へ）
    hh, ww = (gh - 1) * g + 1, (gw - 1) * g + 1
    d = F.interpolate(u[None], size=(hh, ww), mode="bicubic", align_corners=True)[0]
    return d[:, :BOX[1], :BOX[0]]

def invert(fit, V):
    # B(p) = p + d(p) = V を、p ← V - d(p) の反復で解く
    x0, y0, x1, y1 = fit["box"]; d = fit["d"]; h, w = d.shape[1:]
    def samp(p):
        x = np.clip(p[:, 0] - x0, 0, w - 1.001); y = np.clip(p[:, 1] - y0, 0, h - 1.001)
        xi, yi = x.astype(int), y.astype(int); fx, fy = x - xi, y - yi
        out = []
        for c in range(2):
            a = d[c]; out.append(a[yi, xi] * (1 - fx) * (1 - fy) + a[yi, xi + 1] * fx * (1 - fy) + a[yi + 1, xi] * (1 - fx) * fy + a[yi + 1, xi + 1] * fx * fy)
        return np.stack(out, 1)
    p = V.copy()
    for _ in range(200):
        r = p + samp(p) - V
        p = p - 0.7 * r
    err = np.abs(p + samp(p) - V).max(1)
    return p, err

BOX = (0, 0)
fits = {}
for view in (-1, 1):
    for uname in UNITS:
        if ONLY and uname not in ONLY: continue
        members = UNITS[uname][0]
        # 範囲の大きさを up() に渡すため
        _S = np.zeros((H, W), bool)
        for k in members: _S |= src_img[k][..., 3] > 0.05
        fit = None
        # 範囲の大きさを先に決める（fit_unit の中と同じ式）
        vn = "left" if view < 0 else "right"
        pos = np.zeros((H, W), bool)
        for k in members: pos |= np.array(Image.open(f"{SEG}/{vn}/{k}.png"))[..., 3] > 0
        ys, xs = np.nonzero(_S | pos)
        m = 40 if len(members) == 1 and members[0] in ("hair_back", "body", "side_hair_l", "side_hair_r", "bangs", "face") else 16
        x0, x1, y0, y1 = max(0, xs.min() - m), min(W, xs.max() + m), max(0, ys.min() - m), min(H, ys.max() + m)
        BOX = (x1 - x0, y1 - y0)
        fits[(uname, view)] = fit_unit(uname, view)
        np.savez_compressed(os.environ.get("REGDIR", "/tmp") + f"/reg_{uname}_{view}.npz", d=fits[(uname, view)]["d"], box=np.array(fits[(uname, view)]["box"]))
for pname, m in meshes.items():
    key = NAMES[pname]
    unit = FOLLOW.get(key) or next(u for u, (mem, _) in UNITS.items() if key in mem)
    V = np.array(m["verts"], float); Tr = np.array(m["tris"])
    for view in (-1, 1):
        if (unit, view) not in fits: continue
        p, err = invert(fits[(unit, view)], V)
        def area(Q): a, b, c = Q[Tr[:, 0]], Q[Tr[:, 1]], Q[Tr[:, 2]]; return (b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1]) - (b[:, 1]-a[:, 1])*(c[:, 0]-a[:, 0])
        flips = int(((np.sign(area(V)) != np.sign(area(p))) & (np.abs(area(V)) > 1)).sum())
        print(f"{key} {view}: verts {len(V)} inv_err max {err.max():.2f} flips {flips}")
        res.setdefault(key, {})[str(view)] = (p - V).round(2).tolist()
json.dump(res, open(OUT, "w")); print("wrote", OUT)
