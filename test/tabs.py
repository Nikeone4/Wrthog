# Test only: changing between areas with a finger, while values arrive, go missing or the connection hiccups
import os,sys,threading,http.server,functools
from playwright.sync_api import sync_playwright
root=sys.argv[1] if len(sys.argv)>1 else os.path.join(os.path.dirname(os.path.abspath(__file__)),"../files/www/wrthog")
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(s,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(H,directory=root));threading.Thread(target=srv.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{srv.server_port}/';bad=[];n=0
def ok(name,cond,info=''):
    global n;n+=1;print(('ok   ' if cond else 'FEHLER ')+name+(' | '+str(info) if info!='' else ''))
    if not cond: bad.append(name)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    c=b.new_context(viewport={'width':390,'height':760},has_touch=True,is_mobile=True,locale='de-DE');g=c.new_page();err=[];g.on('pageerror',lambda e:err.append(str(e)))
    g.goto(base+'?demo=voll');g.wait_for_timeout(6000);cd=c.new_cdp_session(g);W=g.wait_for_timeout;E=g.evaluate
    cur=lambda:(E("(document.querySelector('#nav [aria-current]')||{dataset:{}}).dataset.do"),E("WH.view.page"))
    def down(s):
        x,y=E("s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}",s);cd.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    up=lambda:cd.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    miss=[];ids=['net','devices','wifi','traffic','home']
    for i in range(40):
        q=ids[i*3%5];down(f'#nav [data-do="go|{q}"]');W(20);E("WH.render()");W([20,70,140][i%3]);up();W([30,120,400][i%3])
        if cur()!=('go|'+q,q) or E("document.querySelector('#page').scrollTop"): miss.append(q)
        E("document.querySelector('#page').scrollTop=500")
    ok('40 Wechsel mit dem Finger, jeder Tipp zählt und beginnt oben',not miss,miss)
    miss=0
    for i in range(10):
        E("()=>{WH.does.go('home');WH.pages.find(p=>p.id==='traffic').hidden=true;WH.render()}");W(500);down('#nav [data-do="go|devices"]');W(30);E("()=>{WH.pages.find(p=>p.id==='traffic').hidden=false;WH.render()}");W(50);up();W(100);miss+=cur()[1]!='devices'
    ok('Leiste ändert sich nicht unter dem Finger',miss==0,miss);W(500)
    ok('danach wird sie nachgezogen',E("document.querySelectorAll('#nav button:not(.sys)').length")==5)
    E("WH.does.go('devices')");W(300);E("()=>{window.K=WH.net.clients;WH.net.clients=new Map();WH.render()}");W(200)
    ok('fehlende Werte: Seite und Leiste bleiben',cur()==('go|devices','devices') and E("document.querySelectorAll('#nav button:not(.sys)').length")==5 and 'fehlen gerade Werte' in g.inner_text('#page'),cur())
    E("()=>{WH.net.clients=window.K;WH.render()}");W(200);ok('Werte wieder da',cur()[1]=='devices' and 'fehlen gerade' not in g.inner_text('#page'))
    E("()=>{WH.net.entry.state='down';WH.render()}");W(150);ok('kurzer Aussetzer verdeckt nichts',not g.is_visible('#wait') and g.is_visible('#nav') and 'Keine Verbindung' in g.inner_text('#source'))
    E("()=>{const r=Date.now;Date.now=()=>r()+25e3;WH.render();window.R=r}");W(150);ok('langer Ausfall wird gemeldet',g.is_visible('#wait'));E("()=>{Date.now=window.R;WH.net.entry.state='ok';WH.render()}");W(150);ok('und verschwindet wieder',not g.is_visible('#wait'))
    E("()=>{WH.does.go('home');window.on=false;WH.card({page:'home',id:'probe',order:11,when:()=>window.on,html:()=>'<div style=\"height:74px\">x</div>'})}");W(300)
    y="()=>Math.round(document.querySelector('#page > :last-child').getBoundingClientRect().top)"
    E("()=>{const s=document.querySelector('#page');s.scrollTop=document.querySelector('#page > :last-child').offsetTop-s.offsetTop-20}");W(100);a=E(y);E("()=>{window.on=true;WH.render()}");W(200);z=E(y);ok('neue Meldung oberhalb verschiebt nichts',abs(a-z)<=1 and g.locator('[data-key=probe]').count()==1,(a,z))
    # the tabs inside a page
    miss=[];E("WH.does.go('wifi')");W(500);T=E("[...document.querySelectorAll('#tabs button')].map(b=>b.dataset.do)")
    for i in range(30):
        q=T[(i*2+1)%len(T)];down(f'#tabs [data-do="{q}"]');W(20);E("WH.render()");W([20,70,140][i%3]);up();W([60,120,400][i%3])
        if E("(document.querySelector('#tabs [aria-current]')||{dataset:{}}).dataset.do")!=q or E("document.querySelector('#page').scrollTop"): miss.append(q)
        E("document.querySelector('#page').scrollTop=400")
    ok('30 Wechsel zwischen Reitern',not miss,miss)
    E("WH.does.go('devices','infra')");W(200);h=E("document.querySelectorAll('#tabs button').length");E("()=>{const n=WH.tabsOf;window.O=n;window.K=WH.net.clients;WH.net.clients=new Map();WH.render()}");W(200)
    ok('Reiter bleiben, wenn Werte fehlen',E("document.querySelectorAll('#tabs button').length")==h and E("document.querySelector('#tabs [aria-current]').dataset.do")=='go|devices|infra')
    E("WH.does.go('devices','clients')");W(200);ok('leerer Reiter springt nicht weg',E("document.querySelector('#tabs [aria-current]').dataset.do")=='go|devices|clients',E("document.querySelector('#tabs [aria-current]').dataset.do"));E("()=>{WH.net.clients=window.K;WH.render()}")
    g.goto(base+'?demo=voll#devices');g.reload();W(4000);ok('Neuladen bleibt auf der Seite',cur()[1]=='devices',cur())
    ok('keine Skriptfehler',not err,err[:2]);print(n,'Prüfungen,',len(bad),'Fehler',bad);b.close()
