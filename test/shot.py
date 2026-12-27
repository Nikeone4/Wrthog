# Test only: opens Wrthog in a real browser. usage: shot.py [url] [width] [dark] [name]
import sys,time
from playwright.sync_api import sync_playwright
url=sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.8/wrthog/'
W=int(sys.argv[2]) if len(sys.argv)>2 else 430
dark=len(sys.argv)>3 and sys.argv[3]=='dark'
name=sys.argv[4] if len(sys.argv)>4 else 'n'
pw='Geheim "x" 12'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    c=b.new_context(viewport={'width':W,'height':932 if W<600 else 860},device_scale_factor=2 if W<600 else 1,color_scheme='dark' if dark else 'light',locale='de-DE',has_touch=W<600)
    g=c.new_page();err=[]
    g.on('console',lambda m:err.append(m.type+': '+m.text) if m.type in('error','warning') else None)
    g.on('pageerror',lambda e:err.append('PAGE '+str(e)+' '+(e.stack or '')[:300]))
    g.goto(url);g.wait_for_timeout(1200)
    if g.is_visible('#gate'):
        g.screenshot(path=f'/tmp/s/{name}_login.png');g.fill('#password',pw);g.click('#gate button')
    g.wait_for_timeout(int(__import__('os').environ.get('WARTE','14000')))
    pages=g.evaluate("Array.from(document.querySelectorAll('#nav button'),b=>b.dataset.do.split('|')[1])");print('Seiten',pages)
    for q in pages+['setup']:
        g.evaluate(f"WH.does.go('{q}')");g.wait_for_timeout(500)
        g.screenshot(path=f'/tmp/s/{name}_{q}.png')
        h=g.evaluate("[document.querySelector('#page').scrollHeight,document.querySelector('#page').clientHeight,document.documentElement.scrollWidth-innerWidth, document.querySelector('#page').scrollWidth-document.querySelector('#page').clientWidth]");print(q,h)
        k=1
        while h[0]>h[1]*k and k<5:
            g.evaluate(f"document.querySelector('#page').scrollTop={h[1]*k*0.93}");g.wait_for_timeout(120);g.screenshot(path=f'/tmp/s/{name}_{q}{k}.png');k+=1
    print('Geräte',g.evaluate("Array.from(WH.net.nodes.values()).map(n=>[n.id,n.state,n.label,n.active.map(m=>m.id).join(' '),n.via.join(' ')])"))
    print('\n'.join(err) or 'keine Fehler')
    b.close()
