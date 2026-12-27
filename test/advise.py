# Test only: recommendations and content analysis with OpenWrt's own services
from playwright.sync_api import sync_playwright
bad=[];n=0
def ok(name,c,i=''):
    global n;n+=1;print(('ok   ' if c else 'FEHLER ')+name,'' if c else i)
    if not c: bad.append(name)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox','--no-proxy-server']);c=b.new_context(viewport={'width':430,'height':932},locale='de-DE',has_touch=True);g=c.new_page();err=[];g.on('pageerror',lambda e:err.append(str(e)+(e.stack or '')[:300]));g.on('console',lambda m:err.append(m.text) if m.type=='warning' else None)
    T=lambda s='#sheet':g.inner_text(s).replace('\xa0',' ')
    g.goto('http://127.0.0.8/wrthog/');g.wait_for_timeout(900);g.fill('#password','Geheim "x" 12');g.click('#gate button');g.wait_for_timeout(5000);g.click('[data-do=adopt]');g.wait_for_timeout(9000)
    ids=g.evaluate("WH.advised().map(x=>x.id)");ok('Empfehlung zum Prüfen','look/idunten/phy0-ap0' in ids,ids)
    g.evaluate("WH.open('advice','look/idunten/phy0-ap0')");g.wait_for_timeout(300);t=T();ok('begründet, aber ohne voreilige Zahl','der Funkzeit' not in t and 'Geteilter Kanal' in t and '40 MHz' in t and 'stocken' in t,t)
    g.click('#sheet [data-do^="around|"]');g.wait_for_timeout(2500);t=T();ok('nach der Prüfung ein Kanal','Kanal: 6 → 1' in t and 'Breite: 40 MHz → 20 MHz' in t,t)
    ok('eigener Access Point wird genannt','Auch AP-Oben' in t,t);ok('fremde Netze gezählt','3 fremde WLANs, das lauteste mit −55 dBm' in t,t)
    g.evaluate("WH.open('around','idunten/phy0-ap0')");g.wait_for_timeout(300);t=T();ok('Namen bleiben Text','Nachbar <b>zwei</b>' in t and g.locator('#sheet .list b').count()==0,t[-300:]);ok('Netz ohne Namen','ohne Namen' in t)
    g.evaluate("WH.does.advised('radio/idunten/phy0-ap0')");g.wait_for_timeout(1500);t=T();ok('Werte vorausgewählt','Kanal: 6 → 1' in t and 'Breite: 40 MHz → 20 MHz' in t and g.locator('#sheet [data-do=applytune]').count()==1,t[:400])
    g.click('#sheet [data-do=applytune]')
    for _ in range(40):
        g.wait_for_timeout(500)
        if 'bestätigt' in T(): break
    ok('übernommen','Übernommen und bestätigt' in T(),T()[:300])
    tr=g.evaluate("JSON.parse(localStorage.getItem('wh.trials'))");ok('Vergleich gemerkt',tr and tr[0]['key']=='idunten/phy0-ap0' and 'Kanal 6 → 1' in tr[0]['what'] and tr[0]['from']['channel']=='6',tr)
    g.evaluate("WH.close()");g.wait_for_timeout(6000);ids=g.evaluate("WH.advised().map(x=>x.id)");ok('Empfehlung ist erledigt',not any('idunten/phy0' in x for x in ids),ids)
    # read only: the scan is not offered and not allowed
    r=g.evaluate("(async()=>{const n=WH.sortedNodes().find(x=>x.id==='idgarten');return n?[n.has('iwinfo.scan'),(await n.call([['iwinfo','scan',{device:'phy0-ap0'}]]))[0].error]:null})()");ok('ohne Recht keine Prüfung',r and r[0] is False and r[1] is not None,r)
    ok('Inhaltsanalyse da',g.evaluate("!!WH.contentOf()"));g.evaluate("WH.does.go('traffic')");g.wait_for_timeout(1200);t=T('#page');ok('Dienste','Wofür wird das Internet genutzt?' in t and 'Netflix' in t and 'YouTube' in t,t[:500]);ok('Privates ohne Namen','aughty' not in t)
    g.evaluate("WH.open('service','YouTube')");g.wait_for_timeout(400);t=T();ok('Gerät zum Dienst','iPhone-von-Anna' in t and 'geladen' in t,t)
    g.evaluate("WH.open('client','4e123456789a')");g.wait_for_timeout(500);ok('Dienste am Gerät','YouTube' in T() and 'Nicht mehr auswerten' in T());g.click('#sheet [data-do$="|1"][data-do^="lookaway"]');g.wait_for_timeout(1500);ok('ausgenommen','wird nicht ausgewertet' in T(),T()[-500:]);ok('Daten sind weg',not g.evaluate("Object.keys(WH.contentOf().use).includes('4e:12:34:56:78:9a')"))
    g.click('#sheet [data-do$="|0"][data-do^="lookaway"]');g.wait_for_timeout(1200);ok('wieder dabei','wird nicht ausgewertet' not in T());g.evaluate("WH.open('privacy')");g.wait_for_timeout(300);g.click('#sheet [data-do=forgetall]');g.wait_for_timeout(1200);ok('gelöscht','gelöscht' in g.inner_text('#snack'))
    ok('keine Fehler',not err,err[:3]);print(n,'Prüfungen,',len(bad),'Fehler',bad);b.close()
