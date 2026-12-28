# Test only: uses the interface like a person would and checks what it shows
import sys,os,re,time
from playwright.sync_api import sync_playwright
base=sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.8/wrthog/'
bad=[];n=0
def ok(name,cond,info=''):
    global n;n+=1
    print(('ok   ' if cond else 'FEHLER ')+name+(' | '+str(info) if info!='' else ''))
    if not cond: bad.append(name)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    def page(url,loc='de-DE',W=430):
        c=b.new_context(viewport={'width':W,'height':932},locale=loc,has_touch=True);g=c.new_page();g.err=[]
        g.on('pageerror',lambda e:g.err.append(str(e)+(e.stack or '')[:300]));g.on('console',lambda m:g.err.append(m.text) if m.type in('error','warning') else None)
        g.goto(url);g.wait_for_timeout(6500);return g
    T=lambda g,s='#page':g.inner_text(s).replace('\xa0',' ')
    nav=lambda g:[x.strip() for x in g.inner_text('#nav').split('\n') if x.strip()]
    if 'demo' in base or True:
        d=base.split('?')[0]
        g=page(d+'?demo=voll');ok('ganzes Netz: fünf Bereiche',nav(g)==['Übersicht','Geräte','WLAN','Netzwerk','Verkehr'],nav(g));t=T(g)
        ok('Internet-Karte','Internet läuft' in t and 'Glasfaser' in t);ok('Hinweise','braucht ein Update' in t);ok('eine Liste Zu tun','Zu tun' in t and 'Alle ' in t and 'AP-Wohnen: ' in t and 'Kamera-Einfahrt sendet viel' in t);ok('Ereignisse','Ereignisse' in t and g.evaluate("WH.events().some(e=>e.title==='Internet läuft jetzt über 5G-Ersatz')"))
        g.click('#nav [data-do="go|net"]');g.wait_for_timeout(300);g.click('[data-do=names]');g.wait_for_timeout(300);ok('Namen im Aufbau','Nintendo-Switch' in T(g) or 'Kamera-Garten' in T(g))
        g.click('#nav [data-do="go|devices"]');g.wait_for_timeout(300);g.fill('[data-input=q]','kamera');g.wait_for_timeout(300);ok('Suche in der Liste','2 Geräte' in T(g),T(g)[-90:].replace('\n',' '))
        g.fill('[data-input=q]','');g.click('[data-do="open|pick|tag"]');g.wait_for_timeout(300);g.click('#sheet [data-do="pick|tag|a:home"]');g.wait_for_timeout(400);t=T(g);ok('Filter nach Tag','Shelly-Flur' in t and 'Galaxy' not in t);g.click('[data-do="filter|all"]');g.click('[data-do="open|pick|net"]');g.wait_for_timeout(300);g.click('#sheet [data-do="pick|net|30"]');g.wait_for_timeout(400);ok('Filter nach VLAN','Lisas-Handy' in T(g) and '1 Gerät' in T(g));g.click('[data-do="filter|all"]')
        g.evaluate("WH.open('client','84f3eb000009')");g.wait_for_timeout(400);t=T(g,'#sheet');ok('Gerät erkannt','Shelly' in t and 'Plus1PM' in t and 'iot (VLAN 20)' in t);g.fill('#newtag','Büro, <i>');g.click('[data-do="addtag|84f3eb000009"]');g.wait_for_timeout(500);ok('eigener Tag','Büro <i>' in T(g,'#sheet') and g.locator('#sheet .tags i').count()==0);g.locator('#sheet [data-do^="untag|"]').first.click();g.wait_for_timeout(500);ok('Tag entfernt',g.locator('#sheet [data-do^="untag|"]').count()==0);g.evaluate("WH.close()")
        g.evaluate("WH.open('network','20')");g.wait_for_timeout(400);t=T(g,'#sheet');g.evaluate("WH.close();WH.does.go('wifi','channels')");g.wait_for_timeout(500);l=g.evaluate("Array.from(document.querySelectorAll('#page .heat > span')).map(e=>e.textContent)");ok('Funkzeit je Band einmal',len(l)>0 and len(l)==len(set(l)),l);g.evaluate("WH.does.go('devices')");g.wait_for_timeout(300);ok('Netz mit VLAN','192.168.20.0/24' in t and 'Zuhause-IoT' in t and 'mit Tag: wan' in t and 'endet an' not in t);g.evaluate("WH.close()")
        g.fill('[data-input=q]','');g.click('[data-do="filter|off"]');g.wait_for_timeout(300);ok('Filter Offline','nicht verbunden' in T(g));g.click('[data-do="filter|all"]')
        # back in time: the outage
        w=g.evaluate("WH.outages(0,Infinity)[0]");g.click('#nav [data-do="go|home"]');g.evaluate(f"WH.setTime({w[0]+60000})");g.wait_for_timeout(300);t=T(g);ok('Zeitreise in den Ausfall','Kein Internet' in t,g.inner_text('#live'))
        g.evaluate(f"WH.setTime({w[1]+300000})");g.wait_for_timeout(300);ok('danach über Ersatzleitung','5G-Ersatz' in T(g).split('Neu im')[0]);g.click('#live');g.wait_for_timeout(300);ok('zurück zu Live','Internet läuft' in T(g) and 'Live' in g.inner_text('#live'))
        box=g.locator('#slider').bounding_box();g.mouse.click(box['x']+box['width']*0.5,box['y']+20);g.wait_for_timeout(500);ok('Zeitleiste antippen',re.search(r'\d\d:\d\d',g.inner_text('#live')),g.inner_text('#live'));g.click('#live')
        g.click('#range');g.wait_for_timeout(200);ok('Zeitraum','1 h'==T(g,'#range'),T(g,'#range'));g.click('#range');g.click('#range')
        # rename
        g.click('[data-do=find]');g.wait_for_timeout(300);g.keyboard.type('pixel');g.wait_for_timeout(400);g.click('#sheet [data-do^="open|client"]');g.wait_for_timeout(500);f=g.locator('[data-change=clientName]');f.scroll_into_view_if_needed();f.fill('Bens Handy <b>');f.press('Enter');g.locator('#sheet h2').click();g.wait_for_timeout(600)
        ok('umbenennen, sicher eingesetzt',g.inner_text('#sheet h2')=='Bens Handy <b>' and g.locator('#sheet b b').count()==0,g.inner_text('#sheet h2'))
        g.select_option('[data-change=clientIcon]','watch');g.wait_for_timeout(400)
        # connect again, walk
        g.click('[data-do^="again|"]');g.wait_for_timeout(400);ok('neu verbinden','verbindet sich neu' in g.inner_text('#snack'))
        g.click('[data-do^="open|walk"]');g.wait_for_timeout(400);g.click('#sheet .chip >> nth=1');g.wait_for_timeout(400);ok('Rundgang','Küche' in T(g,'#sheet') and 'Festgehalten' in T(g,'#sheet'));g.keyboard.press('Escape');g.wait_for_timeout(300);ok('Escape schließt',not g.is_visible('#sheet'))
        # settings: scan, module, tune
        g.click('#gear');g.wait_for_timeout(300);ok('Installationsbefehl',re.search(r'wget -O /tmp/wrthog.sh http://127.0.0.8/wrthog/install.sh && sh /tmp/wrthog.sh http://127.0.0.8/wrthog de',T(g)) is not None)
        g.click('[data-do=scan]');g.wait_for_timeout(1500);ok('Suche läuft','Suche läuft' in T(g));g.wait_for_timeout(9500);ok('Suche findet Gerät','192.168.1.6' in T(g),g.inner_text('#snack'))
        g.evaluate("WH.open('node','demo-unten')");g.wait_for_timeout(400);g.click('[data-do="tune|demo-unten|phy0-ap0"]');g.wait_for_timeout(600);g.select_option('[data-id=width]','20');g.wait_for_timeout(300);ok('Änderung wird gezeigt','Breite: 40 MHz → 20 MHz' in T(g,'#sheet'))
        g.click('[data-do=applytune]');g.wait_for_timeout(800);ok('wird übernommen','Wird übernommen' in T(g,'#sheet'));g.wait_for_timeout(12500);ok('bestätigt','Übernommen und bestätigt' in T(g,'#sheet'),T(g,'#sheet')[:120].replace('\n',' '))
        g.evaluate("WH.close()");g.click('#nav [data-do="go|home"]');g.wait_for_timeout(400);ok('Empfehlung verschwindet, Vergleich beginnt',g.evaluate("!WH.advised().some(x=>x.want&&x.want.width)") and 'AP-Wohnen wird gemessen' in T(g))
        # tabs, address, floating time bar, search for a setting
        tabs=lambda g:[x.strip() for x in g.inner_text('#tabs').split('\n') if x.strip()]
        want={'devices':['Clients','Infrastruktur'],'wifi':['Funknetze','Kanäle','Roaming'],'net':['Plan','Netze','Internet'],'traffic':['Nutzung','Regeln','Filter'],'setup':['Zugang','Updates','Sicherung','Dienste','Diagnose']}
        got={}
        for q in want: g.evaluate(f"WH.does.go('{q}')");g.wait_for_timeout(200);got[q]=tabs(g)
        ok('Reiter',got==want,got);empty=g.evaluate("Object.keys(WH.tabs).flatMap(p=>WH.tabsOf(p).map(([t])=>{WH.does.go(p,t);return [p+'/'+t,document.querySelector('#page').innerText.trim().length]})).filter(x=>x[1]<20)");ok('kein Reiter ist leer',not empty,empty)
        g.evaluate("WH.does.go('home')");g.wait_for_timeout(200);ok('Übersicht ohne Reiter',not g.is_visible('#tabs'));g.evaluate("location.hash='net/nets'");g.wait_for_timeout(400);ok('Adresse führt zum Reiter','Netze und VLANs' in T(g));g.click('#tabs [data-do="go|net|line"]');g.wait_for_timeout(300);ok('Reiter antippen','Antwortzeit' in T(g) and g.evaluate("location.hash")=='#net/line')
        ok('Zeitleiste nur beim Zurückblicken',not g.is_visible('#time'));g.evaluate("WH.setTime(WH.net.readyAt-7200e3)");g.wait_for_timeout(300);ok('Zeitleiste schwebt ein',g.is_visible('#time'));g.click('#live');g.wait_for_timeout(300);ok('und verschwindet wieder',not g.is_visible('#time'))
        g.click('#seek');g.wait_for_timeout(300);g.keyboard.type('frequenz');g.wait_for_timeout(400);g.click('#sheet [data-do="go|wifi|channels"]');g.wait_for_timeout(400);ok('Suche springt zur Einstellung','Kanäle bei' in T(g) and not g.is_visible('#sheet'))
        g.evaluate("WH.does.go('wifi','ssids')");g.wait_for_timeout(300);g.click('#page [data-do="open|ssid|Zuhause"]');g.wait_for_timeout(300);t=T(g,'#sheet');ok('Funknetz','Wird gesendet von' in t and '5 GHz: Kanal' in t);g.evaluate("WH.close();WH.does.go('home')")
        ok('keine Skriptfehler',not g.err,g.err[:2])
        g=page(d+'?demo=aps');t=T(g);ok('fremder Router: ohne Internet-Karte','Internet läuft' not in t and 'Geräte im WLAN' in t);ok('fünf Bereiche',len(nav(g))==5,nav(g));g.click('#nav [data-do="go|net"]');g.wait_for_timeout(300);ok('fremder Router im Aufbau','Anbieter-Router' in T(g));g.evaluate("WH.open('client',WH.idOf('10:27:f5:00:00:07'))");g.wait_for_timeout(400);ok('DAWN liefert den Vergleich','Gemessen von DAWN' in T(g,'#sheet'));ok('keine Änderungen möglich',g.locator('[data-do^="again|"]').count()==0);ok('keine Skriptfehler',not g.err,g.err[:2])
        g=page(d+'?demo=solo');ok('ein Gerät: vier Bereiche, Verkehr erst mit Messwerten',nav(g)[:4]==['Übersicht','Geräte','WLAN','Netzwerk'] and set(nav(g)[4:])<={'Verkehr'},nav(g));ok('keine Zeitleiste',not g.is_visible('#time'));g.click('#gear');g.wait_for_timeout(300);ok('Suche ausgeschaltet',g.is_disabled('[data-do=scan]'));ok('keine Skriptfehler',not g.err,g.err[:2])
        g=page(d+'?demo=voll','en-US');words=[]
        for q in ['home','net','devices','wifi','traffic','setup']:
            for tab in g.evaluate(f"WH.tabsOf('{q}').map(x=>x[0])") or ['']:
                g.evaluate(f"WH.does.go('{q}','{tab}')");g.wait_for_timeout(300);words.append(T(g)+' '+T(g,'#tabs'))
        t=' '.join(words);hit=[x for x in ['Geräte','Übersicht','Kanal','Funk','Einstellung','Leitung','gestern','Ausfall','Verlust',' und ','Datenmenge'] if x in t];ok('Englisch vollständig','Internet is up' in t and not hit,hit);ok('keine Skriptfehler',not g.err,g.err[:2])
    print(n,'Prüfungen,',len(bad),'Fehler',bad);b.close()
