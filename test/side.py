# side.py out.png a b c   puts screenshots of /tmp/s next to each other
import sys
from PIL import Image
im=[Image.open(f'/tmp/s/{n}.png').convert('RGB') for n in sys.argv[2:]]
h=max(i.height for i in im); w=sum(i.width for i in im)+20*(len(im)-1)
o=Image.new('RGB',(w,h),'#888'); x=0
for i in im: o.paste(i,(x,0)); x+=i.width+20
f=min(1,1760/w); o.resize((int(w*f),int(h*f)),Image.LANCZOS).save('/tmp/s/'+sys.argv[1])
