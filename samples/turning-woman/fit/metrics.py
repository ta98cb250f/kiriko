# 写した部品と左右の絵の部品の一致: 輪郭の一致(IoU、手前の部品に隠れた所は除く)、色の差(部品の画素の平均)
import sys, numpy as np, cv2
from PIL import Image
import os as _os
_H=_os.path.dirname(_os.path.abspath(__file__)); PARTS=f"{_H}/../parts"; SEG=f"{_H}/../reference/seg"; SHEET=f"{_H}/../reference/sheet"
ORDER=["hair_back","body","face","eye_white_l","iris_l","lash_l","eye_white_r","iris_r","lash_r","eye_closed_l","eye_closed_r","brow_l","brow_r","mouth","mouth_open","side_hair_l","side_hair_r","bangs"]
SEGN=["hair_back","body","face","eye_white_l","eye_white_r","iris_l","iris_r","lash_l","lash_r","brow_l","brow_r","mouth","side_hair_l","side_hair_r","bangs"]
def run(unit, view, members):
    vn="left" if view<0 else "right"
    z=np.load(f"/tmp/reg_{unit}_{view}.npz"); d=z["d"]; x0,y0,x1,y1=z["box"]
    S=np.zeros((1536,1024,4),np.float32)
    for k in members:
        s=np.array(Image.open(f"{PARTS}/{k}.png").convert("RGBA")).astype(np.float32)/255; a=s[...,3:4]
        S[...,:3]=s[...,:3]*a+S[...,:3]*(1-a); S[...,3:4]=a+S[...,3:4]*(1-a)
    yy,xx=np.mgrid[y0:y1,x0:x1].astype(np.float32)
    wr=cv2.remap(S,xx+d[0],yy+d[1],cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT,borderValue=0)
    lab=np.full((1536,1024),-1,int)
    for k in SEGN: lab[np.array(Image.open(f"{SEG}/{vn}/{k}.png"))[...,3]>0]=ORDER.index(k)
    lab=lab[y0:y1,x0:x1]; mi=[ORDER.index(k) for k in members]; lo=min(mi)
    pos=np.isin(lab,mi); neg=(lab==-1)|((lab<lo)&(lab>=0)); care=pos|neg
    wa=wr[...,3]>0.5
    iou=(wa&pos).sum()/max(1,((wa|pos)&care).sum())
    T=np.array(Image.open(f"{SHEET}/turn_{vn}.png").convert("RGB")).astype(np.float32)[y0:y1,x0:x1]
    m=pos&wa; cd=np.abs(wr[...,:3]*255-T)[m].mean() if m.any() else -1
    # 輪郭の距離: 左右の絵の部品の縁から、写した部品の縁までの平均距離（隠れていない縁だけ）
    e_t=cv2.Canny((pos*255).astype(np.uint8),50,150)>0; e_w=cv2.Canny((wa*255).astype(np.uint8),50,150)>0
    dt=cv2.distanceTransform((~e_w).astype(np.uint8),cv2.DIST_L2,3)
    # 縁のうち、外側が奥・背景の所だけ（手前の部品との境は形が見えないので除く）
    negd=cv2.dilate(neg.astype(np.uint8),np.ones((5,5),np.uint8))>0
    ee=e_t&negd
    ed=dt[ee].mean() if ee.any() else -1; e90=np.percentile(dt[ee],90) if ee.any() else -1
    print(f"{unit:12s} {vn:5s} IoU {iou:.3f} 色差 {cd:5.1f} 縁のずれ 平均 {ed:4.1f}px 90% {e90:4.1f}px")
if __name__=="__main__":
    U={"face":["face"],"hair_back":["hair_back"],"body":["body"],"eye_l":["eye_white_l","lash_l"],"eye_r":["eye_white_r","lash_r"],"iris_l":["iris_l"],"iris_r":["iris_r"],"brow_l":["brow_l"],"brow_r":["brow_r"],"mouth":["mouth"],"side_hair_l":["side_hair_l"],"side_hair_r":["side_hair_r"],"bangs":["bangs"]}
    import os
    for u,mem in U.items():
        for v in (-1,1):
            if os.path.exists(f"/tmp/reg_{u}_{v}.npz"): run(u,v,mem)
