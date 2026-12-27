#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Services, faults and internet breaks in the example network.
# Needs a web server for files/www on port 8090.  protect.py [folder for pictures]
import sys
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else None
bad = 0

def ok(name, x):
    global bad
    print('ok  ' if x else 'FEHLER', name)
    bad += 0 if x else 1

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 430, 'height': 932}, device_scale_factor=1.5, locale='de-DE', timezone_id='Europe/Berlin', has_touch=True)
    g = c.new_page(); err = []
    g.on('pageerror', lambda e: err.append(str(e) + (e.stack or '')[:300]))
    T = lambda s='#page': g.inner_text(s).replace('\xa0', ' ')
    def shot(n):
        g.wait_for_timeout(450)
        if OUT: g.screenshot(path=f'{OUT}/{n}.png')
    def act(js, n=None): g.evaluate(js); g.wait_for_timeout(600); n and shot(n)

    g.goto('http://127.0.0.1:8090/wrthog/?demo=voll'); g.wait_for_timeout(5500)
    act("WH.does.go('traffic','filter')"); t = T(); ok('Karte Schutz', 'Schutz' in t and 'Domains gesperrt' in t and 'Adressen gesperrt' in t)
    act("[...document.querySelectorAll('#page h2')].find(x=>x.textContent.trim()==='Schutz').scrollIntoView()", 'p1')
    g.click('#page [data-do^="open|svc|"]'); shot('p2'); t = T('#sheet')
    ok('Blatt Adblock', '118.432' in t and '10 Minuten Pause' in t)
    g.click('#sheet [data-do*="|suspend|10"]'); g.wait_for_timeout(900); shot('p3'); t = T('#sheet')
    ok('Pause mit Uhrzeit', 'Pause bis' in t and 'Weiter' in t)
    g.click('#sheet [data-do*="|resume|"]'); g.wait_for_timeout(900)
    ok('weiter', 'aktiv' in T('#sheet'))
    ok('Störungen gemeldet', 'verliert immer wieder' in g.evaluate("WH.findings().map(x=>x.title).join()") and 'falschem WLAN' in g.evaluate("WH.findings().map(x=>x.title).join()"))
    f = g.evaluate("WH.findings().find(x=>/falschem WLAN/.test(x.title)).act.split('|')[2]")
    act(f"WH.open('fault',{f!r})", 'p4'); t = T('#sheet')
    ok('Störung erklärt', 'Was hilft' in t and '23' in t)
    act("WH.close();WH.does.go('setup','services')"); ok('Dienste im System', 'Dienste' in T() and 'DDNS' in T())
    act("[...document.querySelectorAll('#page h2')].find(x=>x.textContent.trim()==='Dienste').scrollIntoView()", 'p5')
    i = g.evaluate("[...WH.net.clients.values()].find(c=>c.online!==false&&WH.clientName(c)).id")
    act(f"WH.open('client',{i!r})"); t = T('#sheet'); ok('Teil Internet', '30 Minuten Pause' in t and 'Schlafenszeit' in t)
    act("document.querySelector('#sheet #bed-from').scrollIntoView({block:'center'})", 'p6')
    g.click('#sheet [data-do$="|30"]'); g.wait_for_timeout(700); shot('p7'); ok('Gerät ohne Internet', 'ohne Internet bis' in T('#sheet'))
    act("WH.close();WH.does.go('home')"); ok('steht auf der Übersicht', 'ohne Internet' in T())
    act("WH.open('breaks')", 'p8'); ok('Liste der Pausen', 'ohne Internet bis' in T('#sheet') and 'Schlafenszeit' in T('#sheet'))
    act(f"WH.open('client',{i!r})"); g.click('#sheet [data-do^="pause|"][data-do$="|off"]'); g.wait_for_timeout(700); ok('wieder an', 'Internet ist an' in T('#sheet'))
    g.fill('#sheet #bed-from', '21:15'); g.fill('#sheet #bed-to', '06:45'); g.wait_for_timeout(6500)
    ok('Eingabe überlebt neue Messwerte', g.input_value('#sheet #bed-from') == '21:15')
    g.click('#sheet [data-do^="bed|"]'); g.wait_for_timeout(700); ok('Schlafenszeit', '21:15' in T('#sheet') and '06:45' in T('#sheet'))
    act("WH.close()")

    for kind, want in (('aps', False), ('solo', False), ('voll', True)):
        g.goto('http://127.0.0.1:8090/wrthog/?demo=' + kind); g.wait_for_timeout(5500)
        if want: act("WH.net.nodes.forEach(n=>{if(n.svc)for(const k of ['adblock','banip'])delete n.svc.list[k]});WH.render()")
        else: ok(kind + ': Reiter Filter fehlt', g.evaluate("!WH.tabsOf('traffic').some(x=>x[0]==='filter')"))
        l = g.evaluate("WH.advised().map(x=>x.id).join()"); ok(kind + ': Werbeblocker ' + ('empfohlen' if want else 'nicht empfohlen') + ' (' + l + ')', ('adblock' in l) == want)
        if want: act("WH.open('advice',WH.advised().find(x=>x.id.includes('adblock')).id)", 'p9'); g.click('#sheet [data-do^="open|install|"]'); shot('p10'); ok('Installationszeile', 'luci-app-adblock' in T('#sheet'))
    ok('keine Fehler ' + str(err[:3]), not err); b.close()

print(bad, 'Fehler'); sys.exit(1 if bad else 0)
