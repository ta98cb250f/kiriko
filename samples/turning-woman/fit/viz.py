# 対応 B で正面の部品を左右の絵の形へ写した絵と、左右の絵のその部品を並べる（確認用）
import sys, numpy as np, cv2
from PIL import Image
unit, view = sys.argv[1], int(sys.argv[2]); members = sys.argv[3].split(","); out = sys.argv[4]
import os as _os
_H=_os.path.dirname(_os.path.abspath(__file__)); PARTS=f"{_H}/../parts"; SEG=f"{_H}/../reference/seg"; SHEET=f"{_H}/../reference/sheet"
vn = "left" if view < 0 else "right"
z = np.load(f"/tmp/reg_{unit}_{view}.npz"); d = z["d"]; x0, y0, x1, y1 = z["box"]
S = np.zeros((1536, 1024, 4), np.float32)
for k in members:
    s = np.array(Image.open(f"{PARTS}/{k}.png").convert("RGBA")).astype(np.float32) / 255; a = s[..., 3:4]
    S[..., :3] = s[..., :3] * a + S[..., :3] * (1 - a); S[..., 3:4] = a + S[..., 3:4] * (1 - a)
yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
wr = cv2.remap(S, xx + d[0], yy + d[1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
T = np.zeros((y1 - y0, x1 - x0, 4), np.float32)
for k in members:
    t = np.array(Image.open(f"{SEG}/{vn}/{k}.png").convert("RGBA")).astype(np.float32)[y0:y1, x0:x1] / 255
    T += t
full = np.array(Image.open(f"{SHEET}/turn_{vn}.png").convert("RGB")).astype(np.float32)[y0:y1, x0:x1] / 255
src = S[y0:y1, x0:x1]
def on_gray(im): return im[..., :3] * im[..., 3:4] + 0.6 * (1 - im[..., 3:4])
# 4枚: 正面の部品 / 写した部品 / 左右の絵の部品 / 写した部品を左右の絵に重ねた（50%）
over = full * 0.5 + on_gray(wr) * 0.5
row = np.concatenate([on_gray(src), on_gray(wr), on_gray(T), over], 1)
Image.fromarray((np.clip(row, 0, 1) * 255).astype(np.uint8)).save(out)
