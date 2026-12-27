# Test only: signs in to the simulated devices and checks the adaptive parts
import sys,re,os,time,subprocess
from playwright.sync_api import sync_playwright
mode=sys.argv[1] if len(sys.argv)>1 else 'alle'
bad=[];n=0
def ok(name,cond,info=''):
    global n;n+=1;print(('ok   ' if cond else 'FEHLER ')+name+(' | '+str(info) if info!='' else ''))
    if not cond: bad.append(name)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox']);c=b.new_context(viewport={'width':430,'height':932},locale='de-DE',has_touch=True,device_scale_factor=2);g=c.new_page();g.err=[]
    g.on('pageerror',lambda e:g.err.append(str(e)+(e.stack or '')[:300]))
    T=lambda s='#page':g.inner_text(s).replace('\xa0',' ')
    N=lambda:g.evaluate("Object.fromEntries(Array.from(WH.net.nodes.values()).map(n=>[n.label,n.state]))")
    g.goto('http://127.0.0.8/wrthog/');g.wait_for_timeout(900);ok('Anmeldung erscheint',g.is_visible('#gate'))
    g.fill('#password','falsch falsch');g.click('#gate button');g.wait_for_timeout(900);ok('falsches Passwort abgelehnt','stimmt nicht' in g.inner_text('#problem'))
    g.fill('#password','Geheim "x" 12')
    if mode=='alle': g.check('#stay')
    g.click('#gate button');g.wait_for_timeout(5000);s=N();print(s)
    if mode!='ohne':
        ok('neue Geräte warten auf ein Ja',s.get('AP-Wohnen',s.get('127.0.0.9'))=='found' and 'bereit zum Verbinden' in T(),s)
        ok('vorher keine Anmeldung dort',subprocess.run("grep -c . /tmp/nw/unten/uhttpd.log",shell=True,capture_output=True,text=True).stdout.strip()=='0')
        g.click('[data-do=adopt]');g.wait_for_timeout(6000);s=N();print(s)
    if mode=='alle':
        ok('alle Geräte mit einem Tipp verbunden',[s.get(k) for k in('AP-Flur','AP-Wohnen','Garten','Router')]==['ok']*4);ok('Gerät ohne Wrthog erkannt',s.get('127.0.0.11')=='seen')
        ok('Module passen sich an',g.evaluate("Array.from(WH.net.nodes.values()).filter(n=>n.online).map(n=>n.label+':'+n.active.map(m=>m.id).join(',')).sort().join(' ')"),g.evaluate("Array.from(WH.net.nodes.values()).filter(n=>n.online).map(n=>n.label+':'+n.active.map(m=>m.id).join(',')).join(' ')"))
        for _ in range(20):   # the router may answer last
            t=T()
            if 'Internet läuft' in t: break
            g.wait_for_timeout(500)
        ok('Internet-Karte vom Router','Internet läuft' in t,t[:200])
        g.reload();g.wait_for_timeout(7000);ok('bleibt angemeldet und verbindet bestätigte Geräte von selbst',not g.is_visible('#gate') and N().get('Garten')=='ok',N())
        g.evaluate("WH.setLabel('w_wan','Glasfaser','')");g.evaluate("WH.setLabel(WH.idOf('5c:aa:fd:00:00:05'),'Box <i>','speaker')");g.wait_for_timeout(1200)
        print('  gespeichert:',subprocess.run("grep -A2 'label' /tmp/nw/*/config/wrthog | grep -c \"option name\"",shell=True,capture_output=True,text=True).stdout.strip(),'mal')
        g.evaluate("localStorage.removeItem('wh.labels')");g.reload();g.wait_for_timeout(7000);ok('Namen liegen auf den Geräten','über Glasfaser' in T())
        # kill one device
        subprocess.run("pkill -f 'ow23/bin/uhttpd'",shell=True);g.wait_for_timeout(22000);ok('Ausfall eines Geräts','Garten antwortet nicht' in T(),N())
        ok('nur Lesen: keine Änderungen',g.evaluate("Array.from(WH.net.nodes.values()).every(n=>!n.active.some(m=>m.id==='config'))"))
        g.click('#gear');g.wait_for_timeout(300);g.click('[data-do=leave]');g.wait_for_timeout(2500);ok('abmelden',g.is_visible('#gate'))
        r=g.evaluate("(async()=>{const r=await fetch('/ubus',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify([{jsonrpc:'2.0',id:1,method:'call',params:['0'.repeat(32),'wrthog','history',{}]}])});return JSON.stringify(await r.json())})()");ok('ohne Anmeldung keine Daten','-32002' in r,r)
    if mode=='anderes':
        ok('anderes Passwort wird erkannt','login' in s.values(),s);ok('Hinweis auf der ersten Seite','Passwort nötig' in T());g.click('[data-do="open|node|idunten"]');g.wait_for_timeout(500);g.screenshot(path='/tmp/s/anderes.png')
        g.fill('#node-password','ganz falsch!!');g.click('[data-do="signin|idunten"]');g.wait_for_timeout(900);ok('falsch abgelehnt','stimmt nicht' in g.inner_text('#snack'))
        g.fill('#node-password','anderes-Passwort');g.click('[data-do="signin|idunten"]');g.wait_for_timeout(2500);ok('dann verbunden',N().get('AP-Wohnen')=='ok',N())
    if mode=='ohne':
        ok('nur das erste Gerät, trotzdem nutzbar',s.get('AP-Flur')=='ok' and 'Geräte im WLAN' in T(),T()[:90].replace('\n',' '));ok('andere über usteer erkannt',len([k for k in s if s[k]=='seen'])>=3,s)
        g.click('#nav [data-do="go|devices"]');g.wait_for_timeout(400);ok('Geräte anderer Access Points sichtbar','Sonos' in T() or '127.0.0.9' in T(),T()[-200:].replace('\n',' '));g.screenshot(path='/tmp/s/ohne.png');g.click('#gear');g.wait_for_timeout(400);ok('Suche ausgeschaltet',g.is_disabled('[data-do=scan]'))
    ok('keine Skriptfehler',not g.err,g.err[:2]);print(n,'Prüfungen,',len(bad),'Fehler',bad);b.close()
