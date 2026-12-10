"""Test pictures for the OCR bench (V6): rotated, sheared and perspective-warped text, small text on large photos,
camera-like small text. Needs opencv-python, numpy, pillow and the macOS font AppleSDGothicNeo (has Hangul + Latin).
Output: eval/.out/ocr-corpus/ (git-ignored). Run: python3 eval/scripts/ocr_corpus.py
"""
import cv2, numpy as np, json, os
from pathlib import Path
OUT = Path(__file__).resolve().parent.parent / ".out" / "ocr-corpus"
from PIL import Image, ImageDraw, ImageFont
KO="/System/Library/Fonts/AppleSDGothicNeo.ttc"
LINES=["서울역 Seoul Station","Open 24시간 Convenience Store","카페 CAFE & 베이커리 Bakery","Wi-Fi 비밀번호: abc12345","출구 Exit 3번 Platform"]
OUT.mkdir(parents=True, exist_ok=True); cases=[]
def base_img(size=(1100,640),scale=1.0,bg=(240,240,235)):
    img=Image.new("RGB",size,bg); d=ImageDraw.Draw(img); y=int(30*scale)
    for t,s in zip(LINES,[48,44,40,36,36]):
        s=int(s*scale); d.text((int(40*scale),y),t,font=ImageFont.truetype(KO,s),fill=(20,20,20)); y+=int(s*1.9)
    return cv2.cvtColor(np.asarray(img),cv2.COLOR_RGB2BGR)
def save(name,img,gt=LINES,q=95):
    cv2.imwrite(str(OUT / f"{name}.jpg"),img,[cv2.IMWRITE_JPEG_QUALITY,q]); cases.append({"name":name,"gt":gt,"size":list(img.shape[1::-1])})
b=base_img(); h,w=b.shape[:2]
save("straight",b)
def rot(img,deg):
    h,w=img.shape[:2]; M=cv2.getRotationMatrix2D((w/2,h/2),deg,1); c,s=abs(M[0,0]),abs(M[0,1]); nw,nh=int(h*s+w*c),int(h*c+w*s)
    M[0,2]+=nw/2-w/2; M[1,2]+=nh/2-h/2; return cv2.warpAffine(img,M,(nw,nh),borderValue=(240,240,235))
for d in [8,20,35,60,90,180,270,-15]: save(f"rot{d}".replace("-","m"),rot(b,d))
M=np.float32([[1,0.35,0],[0,1,0]]); save("shear",cv2.warpAffine(b,M,(int(w+0.35*h),h),borderValue=(240,240,235)))
def persp(img,k):
    h,w=img.shape[:2]; src=np.float32([[0,0],[w,0],[w,h],[0,h]]); dst=np.float32([[w*k,h*k*0.6],[w*(1-k),0],[w,h],[0,h*(1-k*0.3)]])
    return cv2.warpPerspective(img,cv2.getPerspectiveTransform(src,dst),(w,h),borderValue=(240,240,235))
save("persp_mild",persp(b,0.08)); save("persp_strong",persp(b,0.18))
# small text on large photos (text height native ~): place several scaled copies on a noisy "photo" background
def big(name,W,H,scale):
    rng=np.random.RandomState(5); bg=cv2.GaussianBlur((rng.rand(H//8,W//8,3)*120+90).astype(np.uint8),(0,0),2); bg=cv2.resize(bg,(W,H),interpolation=cv2.INTER_CUBIC)
    t=base_img((int(1100*scale),int(640*scale)),scale); th,tw=t.shape[:2]
    for (x,y) in [(int(W*0.08),int(H*0.1)),(int(W*0.55),int(H*0.45))]:
        bg[y:y+th,x:x+tw]=t
    bg=np.clip(bg+rng.normal(0,3,bg.shape),0,255).astype(np.uint8); save(name,bg,LINES+LINES,q=85)
big("photo4000_text14",4000,3000,0.38)   # text heights ~ 14-18 px native
big("photo4000_text10",4000,3000,0.27)   # ~10-13 px
big("photo3000_text9",3000,2000,0.22)
def cam(name,scale):
    t=base_img((1280,720),scale); t=cv2.GaussianBlur(t,(0,0),0.7); t=np.clip(t+np.random.RandomState(2).normal(0,5,t.shape),0,255).astype(np.uint8); save(name,t,q=70)
cam("cam720_text16",0.42); cam("cam720_text11",0.3)
# one tilted small block inside a camera frame
t=rot(base_img((1100,640),0.45),12); t2=np.full((720,1280,3),(120,125,130),np.uint8); hh,ww=min(t.shape[0],680),min(t.shape[1],1200); t2[40:40+hh,60:60+ww]=t[:hh,:ww]
save("cam720_tilted_small",t2,LINES,q=70)
json.dump(cases,open(OUT / "cases.json","w"),ensure_ascii=False)
print(len(cases),"images")
