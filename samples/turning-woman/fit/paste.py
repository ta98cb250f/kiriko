# 左右の絵のその部品の画素を、写した正面の部品に置き換えた絵（合っていれば継ぎ目が見えない）と元の絵を並べる
import sys, numpy as np, cv2
from PIL import Image
unit, view, members, out = sys.argv[1], int(sys.argv[2]), sys.argv[3].split(","), sys.argv[4]
crop=[int(c) for c in sys.argv[5].split(",")]; sc=float(sys.argv[6]) if len(sys.argv)>6 else 1.5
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
T=np.array(Image.open(f"{SHEET}/turn_{vn}.png").convert("RGB")).astype(np.float32)/255
pos=np.zeros((1536,1024),bool)
for k in members: pos|=np.array(Image.open(f"{SEG}/{vn}/{k}.png"))[...,3]>0
C=T.copy(); sub=C[y0:y1,x0:x1]; m=pos[y0:y1,x0:x1]
a=wr[...,3:4]; sub[m]=(wr[...,:3]*a+sub*(1-a))[m]
cx0,cy0,cx1,cy1=crop
A=T[cy0:cy1,cx0:cx1]; B=C[cy0:cy1,cx0:cx1]
row=np.concatenate([A,np.ones((cy1-cy0,6,3)),B],1)
row=cv2.resize(row,None,fx=sc,fy=sc,interpolation=cv2.INTER_CUBIC)
Image.fromarray((np.clip(row,0,1)*255).astype(np.uint8)).save(out)
