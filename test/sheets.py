# Test only: opens every sheet. usage: sheets.py url name width dark
import sys,os
from playwright.sync_api import sync_playwright
url,name,W,dark=sys.argv[1],sys.argv[2],int(sys.argv[3]),sys.argv[4]=='dark'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    c=b.new_context(viewport={'width':W,'height':932 if W<600 else 860},device_scale_factor=2 if W<600 else 1,color_scheme='dark' if dark else 'light',locale=os.environ.get('SPRACHE','de-DE'),has_touch=W<600)
    g=c.new_page();err=[]
    g.on('console',lambda m:err.append(m.type+': '+m.text) if m.type in('error','warning') else None)
    g.on('pageerror',lambda e:err.append('PAGE '+str(e)+' '+(e.stack or '')[:400]))
    g.goto(url);g.wait_for_timeout(1200)
    if g.is_visible('#gate'): g.fill('#password','Geheim "x" 12');g.click('#gate button')
    g.wait_for_timeout(int(os.environ.get('WARTE','12000')))
    pick=g.evaluate("""(()=>{const i=WH.i(),on=WH.online(i),q=on.filter(c=>!WH.wired(c,i)).sort((a,b)=>WH.quality(a,i).v-WH.quality(b,i).v),r=Array.from(WH.net.clients.values()).sort((a,b)=>WH.roams(b).length-WH.roams(a).length)[0],w=on.find(c=>WH.wired(c,i));
      const L=[['client',q[0]&&q[0].id,'schwach'],['client',r&&r.id,'wechsel'],['walk',q[q.length-1]&&q[q.length-1].id,'rundgang'],['module','roaming','modul']];if(w)L.push(['client',w.id,'kabel']);
      for(const n of WH.net.nodes.values())L.push(['node',n.id,'knoten_'+n.label.replace(/[^\\w]/g,'')]);if(WH.wan)L.push(['line',WH.wan.lines[0].name,'leitung']);return L})()""")
    for s,a,t in pick:
        if not a: continue
        g.evaluate("([s,a])=>WH.open(s,a)",[s,a]);g.wait_for_timeout(700)
        g.screenshot(path=f'/tmp/s/{name}_{t}.png')
        h=g.evaluate("(()=>{const e=document.querySelector('#sheet .in');return [e.scrollHeight,e.clientHeight,e.scrollWidth-e.clientWidth]})()");print(t,h)
        k=1
        while h[0]>h[1]*k and k<4:
            g.evaluate(f"document.querySelector('#sheet .in').scrollTop={h[1]*k*0.93}");g.wait_for_timeout(120);g.screenshot(path=f'/tmp/s/{name}_{t}{k}.png');k+=1
    g.evaluate("WH.close()");g.click('[data-do=find]');g.wait_for_timeout(300);g.keyboard.type('garten' if 'demo' in url else 'ap');g.wait_for_timeout(500);g.screenshot(path=f'/tmp/s/{name}_suche.png');print('Fokus',g.evaluate("document.activeElement.id+' '+document.activeElement.value"))
    print('\n'.join(err) or 'keine Fehler');b.close()
