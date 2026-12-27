#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Makes docs/screens.png from the example network. Needs playwright and Pillow."""
import http.server,threading,functools,os,io,datetime
from PIL import Image,ImageDraw
from playwright.sync_api import sync_playwright
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
H=functools.partial(http.server.SimpleHTTPRequestHandler,directory='files/www');H.log_message=lambda *a:None
class Q(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k): super().__init__(*a,directory='files/www',**k)
    def log_message(s,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),Q);threading.Thread(target=srv.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{srv.server_port}/wrthog/index.html?demo=voll'
shots=[('light',"WH.does.go('home')",'home'),('light',"WH.does.go('home');[...document.querySelectorAll('#page h2')].find(x=>/^(Schutz|Protection)$/.test(x.textContent.trim())).scrollIntoView()",'protect'),('light',"WH.open('advice',WH.advised()[0].id)",'advice'),('dark',"WH.close();WH.does.go('traffic');document.querySelector('[data-key=content]')?.scrollIntoView()",'content')]
out=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROME','/usr/bin/google-chrome'),args=['--no-sandbox'])
    for mode,js,name in shots:
        c=b.new_context(viewport={'width':412,'height':892},device_scale_factor=2,color_scheme=mode,locale=os.environ.get('LANGUAGE_CODE','en-US'),timezone_id='Europe/Berlin',has_touch=True);g=c.new_page()
        g.clock.install(time=datetime.datetime(2026,12,26,19,52,tzinfo=datetime.timezone(datetime.timedelta(hours=1))));g.goto(url);g.wait_for_timeout(9000);g.evaluate(js);g.wait_for_timeout(900);g.evaluate("document.activeElement.blur()");g.wait_for_timeout(200)
        out.append(Image.open(io.BytesIO(g.screenshot())).convert('RGB'))
    b.close()
w,h=412,892;gap=28;im=Image.new('RGBA',(len(out)*w+(len(out)-1)*gap,h),(0,0,0,0))
for i,s in enumerate(out):
    s=s.resize((w,h),Image.LANCZOS);m=Image.new('L',(w*4,h*4),0);ImageDraw.Draw(m).rounded_rectangle([0,0,w*4-1,h*4-1],36*4,fill=255);m=m.resize((w,h),Image.LANCZOS);im.paste(s,(i*(w+gap),0),m)
im.save('docs/screens.png');print(im.size,os.path.getsize('docs/screens.png'))
