# Test only: changes a channel through the real rpcd and uci, twice: once confirmed, once with a radio that never comes back
import time,os,subprocess,sys
from playwright.sync_api import sync_playwright
def wifi(): return subprocess.run("cat /tmp/nw/unten/config/wireless | grep -A6 \"wifi-device 'radio0'\" | grep -E 'channel|htmode|txpower' | tr -d '\t\n'",shell=True,capture_output=True,text=True).stdout
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox']);c=b.new_context(viewport={'width':430,'height':932},device_scale_factor=2,locale='de-DE',has_touch=True)
    g=c.new_page();err=[]
    g.on('pageerror',lambda e:err.append('PAGE '+str(e)+' '+(e.stack or '')[:400]))
    g.goto('http://127.0.0.8/wrthog/');g.wait_for_timeout(1000);g.fill('#password','Geheim "x" 12');g.click('#gate button');g.wait_for_timeout(5000);g.click('[data-do=adopt]');g.wait_for_timeout(5000)
    print('Rechte',g.evaluate("Array.from(WH.net.nodes.values()).map(n=>n.label+': '+n.active.map(m=>m.id).includes('config'))"))
    print('vorher',wifi())
    g.evaluate("WH.open('node','idunten')");g.wait_for_timeout(500);g.click('[data-do="tune|idunten|phy0-ap0"]');g.wait_for_timeout(1500);g.screenshot(path='/tmp/s/k1.png')
    g.select_option('[data-id=channel]','1');g.select_option('[data-id=width]','20');g.wait_for_timeout(300);g.screenshot(path='/tmp/s/k2.png')
    g.click('[data-do=applytune]');g.wait_for_timeout(1500);g.screenshot(path='/tmp/s/k3.png');print('waehrend',wifi())
    t=time.time()
    while time.time()-t<40 and 'bestätigt' not in g.inner_text('#sheet'): g.wait_for_timeout(300)
    print('fertig nach',round(time.time()-t,1),'s:',g.inner_text('#sheet .list').replace('\n',' | '));g.screenshot(path='/tmp/s/k4.png');print('nachher',wifi(), g.evaluate("JSON.stringify(WH.node('idunten').radios['phy0-ap0'])"))
    if len(sys.argv)>1:
        open('/tmp/nw/kaputt','w').close()
        g.select_option('[data-id=channel]','11');g.wait_for_timeout(300);g.click('[data-do=applytune]');g.wait_for_timeout(3000);print('kaputt, waehrend',wifi())
        t=time.time()
        while time.time()-t<135 and 'Nicht bestätigt' not in g.inner_text('#sheet'): g.wait_for_timeout(500)
        print('nach',round(time.time()-t),'s:',g.inner_text('#sheet .list').replace('\n',' | '));g.screenshot(path='/tmp/s/k5.png');time.sleep(12);print('danach',wifi())
        os.unlink('/tmp/nw/kaputt')
    print(err or 'keine Fehler');b.close()
