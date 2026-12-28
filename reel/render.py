from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import subprocess as sp,math
F,S=[Image.open(f+'.png').convert('RGB') for f in ('founders','studio')]
M=Image.open('../public/artiste-mark.png').resize((190,190))
P=S.crop((0,0,S.width,S.height//2-4))
C=S.crop((0,S.height//2+4,S.width,S.height))
cream='#fff3db'
dark='#152c24'
gold='#ffcd78'
shots=[
(0,F,2,.37,.30,'SRINJAY   /   VOICE NOTE','Hi, hello!',''),
(1.25,F,2,.73,.46,'RAYNA   /   VOICE NOTE','Chicken rice.',''),
(2.65,F,1,.5,.5,'CO-FOUNDERS','Srinjay & Rayna','Lunch ke alawa?'),
(5,F,1.22,.5,.57,'THE INDIAN ART HOUSE','Artiste™ ki poori','website humne banayi.'),
(8,P,1,.37,.5,'01    /    PAINTINGS','Indian artists ka','kaam dekho.'),
(10.5,C,1,.49,.5,'02    /    PHOTOGRAPHY','Unki nazar se','India dekho.'),
(13,S,1,.5,.5,'YOUR PICK','Painting ya photo?','Tumhari wall pe kya lagega?'),
(16,F,1,.5,.5,'THE INDIAN ART HOUSE','Artiste™','Comments mein batao.')]
W,H=900,1600
shade=Image.new('RGBA',(1,H))
shade.putdata([(8,13,10,int(235*min(1,max(0,(i-735)/450)))) for i in range(H)])
shade=shade.resize((W,H))
def txt(y,line,size,face='arialbd',col=cream):
 while True:
  font=ImageFont.truetype('C:/Windows/Fonts/'+face+'.ttf',size)
  if font.getlength(line)<770:break
  size-=2
 d.text((450,y),line,font=font,anchor='mm',fill=col)
dl=Path.home()/'Downloads'
a,b=[str(next(dl.glob('WhatsApp Ptt 2026-12-'+x+'.ogg'))) for x in ['28 at 7.33.24 PM','27 at 10.29.40 PM']]
mix="[1:a]volume='if(lt(t,2.6),0.23,0.85)':eval=frame,afade=t=out:st=19:d=1[m];"
for idx,start,end,delay in [(2,1.32,2.61,40),(3,4.55,5.94,1260)]:
 mix+=f"[{idx}:a]atrim=start={start}:end={end},asetpts=PTS-STARTPTS,highpass=f=100,loudnorm=I=-16:TP=-2:LRA=7,afade=t=in:d=0.025,afade=t=out:st={end-start-.055}:d=0.05,adelay={delay}:all=1[v{idx}];"
mix+='[m][v2][v3]amix=inputs=3:normalize=0,alimiter=limit=0.94:level=0[out]'
proc=sp.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','900x1600','-r','30','-i','-','-i','bed.wav','-i',a,'-i',b,'-filter_complex',mix,'-map','0:v','-map','[out]','-vf','scale=1080:1920:flags=lanczos','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-b:a','224k','-movflags','+faststart','Artiste.mp4'],stdin=sp.PIPE)
for n in range(600):
 t=n/30
 j=max(k for k,s in enumerate(shots) if s[0]<=t)
 start,img,z,x,y,label,title,sub=shots[j]
 dt=t-start
 u=dt/((shots[j+1][0] if j<7 else 20)-start)
 z+=.095*(1-u if j in [2,5,7] else u)
 w,h=img.size
 a=min(w,h*9/16)/z
 b=a*16/9
 l=min(w-a,max(0,w*x-a/2))
 top=min(h-b,max(0,h*y-b/2))
 frame=img.resize((W,H),Image.Resampling.BILINEAR,box=(l,top,l+a,top+b))
 frame.paste(shade,mask=shade)
 d=ImageDraw.Draw(frame)
 if j==7:
  d.ellipse((355,78,545,268),fill=cream)
  frame.paste(M,(355,78),M)
 if j<2:
  for i in range(31):
   v=6+abs(math.sin(i*.48+t*10)*math.cos(i*.13-t*3))*38
   d.rounded_rectangle((298+i*10,935-v,303+i*10,935+v),3,gold)
 off=int(54*max(0,1-dt*4)**3)
 txt(1030+off,label,29,col=gold)
 txt(1130+off,title,108 if j==7 else 85,'georgiai')
 if dt>.18:txt(1235+int(35*max(0,1-(dt-.18)*5)**2),sub,52)
 d.rectangle((75,1320,75+750*t/20,1323),gold)
 if n==110:frame.resize((1080,1920)).save('Cover.jpg',quality=96)
 proc.stdin.write(frame.tobytes())
proc.stdin.close()
assert proc.wait()==0
