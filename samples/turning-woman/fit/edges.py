# 写した部品（緑）と左右の絵（赤）の、模様の線を重ねる。重なると黄色
import sys, numpy as np, cv2
from PIL import Image
unit, view, members, out = sys.argv[1], int(sys.argv[2]), sys.argv[3].split(","), sys.argv[4]
crop = [int(c) for c in sys.argv[5].split(",")] if len(sys.argv) > 5 else None
import os as _os
_H=_os.path.dirname(_os.path.abspath(__file__)); PARTS=f"{_H}/../parts"; SEG=f"{_H}/../reference/seg"; SHEET=f"{_H}/../reference/sheet"
vn="left" if view<0 else "right"
z=np.load(f"/tmp/reg_{unit}_{view}.npz"); d=z["d"]; x0,y0,x1,y1=z["box"]
S=np.zeros((1536,1024,4),np.float32)
for k in members:
    s=np.array(Image.open(f"{PARTS}/{k}.png").convert("RGBA")).astype(np.float32)/255; a=s[...,3:4]
    S[...,:3]=s[...,:3]*a+S[...,:3]*(1-a); S[...,3:4]=a+S[...,3:4]*(1-a)
yy,xx=np.mgrid[y0:y1,x0:x1].astype(np.float32)
wr=cv2.remap(S,xx+d[0],yy+d[1],cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0)
T=np.array(Image.open(f"{SHEET}/turn_{vn}.png").convert("RGB"))[y0:y1,x0:x1]
pos=np.zeros(T.shape[:2],bool)
for k in members: pos|=np.array(Image.open(f"{SEG}/{vn}/{k}.png"))[y0:y1,x0:x1,3]>0
g1=cv2.cvtColor(T,cv2.COLOR_RGB2GRAY); g2=cv2.cvtColor((np.clip(wr[...,:3]*wr[...,3:4]+0.85*(1-wr[...,3:4]),0,1)*255).astype(np.uint8),cv2.COLOR_RGB2GRAY)
e1=cv2.Canny(cv2.GaussianBlur(g1,(0,0),1.5),20,50)>0; e2=cv2.Canny(cv2.GaussianBlur(g2,(0,0),1.5),20,50)>0
img=(0.35*T+0.65*255*0.5).astype(np.uint8).copy()
img[e1]=[230,40,40]; img[e2]=[40,200,40]; img[e1&e2]=[240,220,0]
if crop: cx0,cy0,cx1,cy1=crop; img=img[cy0-y0:cy1-y0,cx0-x0:cx1-x0]
img=cv2.resize(img,None,fx=2,fy=2,interpolation=cv2.INTER_NEAREST)
Image.fromarray(img).save(out)
