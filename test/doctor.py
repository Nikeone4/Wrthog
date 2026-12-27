#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# The Channel Doctor in the example network. Needs files/www on port 8090.
#   doctor.py [folder for pictures]
import sys
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else None
bad = 0
def ok(name, x, info=''):
    global bad; print(('ok   ' if x else 'FEHLER ') + name + ('' if x else ' | ' + str(info)[:400])); bad += 0 if x else 1
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); err = []
    def page(kind='voll', lang='de-DE', **k):
        g = b.new_context(viewport={'width': 412, 'height': 892}, device_scale_factor=1.5, locale=lang, timezone_id='Europe/Berlin', has_touch=True, **k).new_page(); g.on('pageerror', lambda e: err.append(str(e))); g.goto('http://127.0.0.1:8090/wrthog/?demo=' + kind); g.wait_for_timeout(5500); g.evaluate("WH.does.go('wifi','channels')"); g.wait_for_timeout(600); return g
    T = lambda g, s='#page': g.inner_text(s).replace('\xa0', ' ')
    def shot(g, n):
        g.wait_for_timeout(450)
        if OUT: g.screenshot(path=f'{OUT}/{n}.png')
        ok(n + ': nichts zu breit', g.evaluate("['#page','#sheet'].every(s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth})"))
    g = page(); t = T(g); ok('Karte', all(x in t for x in ('Channel Doctor', '1 Kanal ginge besser', 'Garten, 2,4 GHz', 'Kanal 6 → 1', 'Vorschlagen')), t[:500]); shot(g, 'd1')
    g.evaluate("WH.open('doctor')"); g.wait_for_timeout(400); t = T(g, '#sheet'); ok('Blatt', all(x in t for x in ('Jetzt umhören', 'trägt die Funkverbindung', 'zu breit eingestellt', 'zurück, weil es voller wurde', 'vorher 61 %, danach 38 %', 'Radarprüfung')), t); shot(g, 'd2')
    r = g.evaluate("WH.sortedNodes().find(n=>n.label==='Garten').id"); g.evaluate(f"WH.open('doctorradio','{r}/phy0-ap0')"); g.wait_for_timeout(400); t = T(g, '#sheet'); ok('ein Vorschlag', 'Besser wäre' in t and 'Kanal 1 einstellen' in t and '41 %' in t, t); shot(g, 'd3')
    g.click('#sheet [data-do^="doctorapply|"]'); g.wait_for_timeout(900); ok('öffnet die Einstellung mit dem Kanal', g.evaluate("document.querySelector('#sheet select[data-id=channel]').value") == '1', T(g, '#sheet'))
    g.evaluate("WH.close&&WH.close()"); g.evaluate("WH.does.go('wifi','channels')"); g.wait_for_timeout(400)
    g.evaluate("WH.does.doctormode('night')"); g.wait_for_timeout(1500); t = T(g); ok('nachts selbst', 'zwei Nächte lang' in t and g.evaluate("WH.sortedNodes().filter(n=>n.doc).every(n=>n.doc.mode==='night')"), t[:500])
    g.evaluate("WH.does.doctormode('off')"); g.wait_for_timeout(1500); t = T(g); ok('aus', 'Ausgeschaltet' in t and '→' not in t.split('Kanäle bei')[0], t[:400])
    g.evaluate("WH.does.doctormode('suggest')"); g.wait_for_timeout(1200); g.evaluate("()=>{WH.doctorPause=400;WH.open('doctor');WH.does.doctorlook()}"); g.wait_for_timeout(900); ok('hört sich um', 'Hört sich um' in T(g, '#sheet'), T(g, '#sheet')[:300] + str(g.evaluate("WH.sortedNodes().filter(n=>n.doc).map(n=>[n.label,n.doc.looking])"))); g.wait_for_timeout(13000); ok('fertig', 'Jetzt umhören' in T(g, '#sheet'), T(g, '#sheet')[:200])
    g.fill('#sheet input[type=time]', '04:10'); g.dispatch_event('#sheet input[type=time]', 'change'); g.wait_for_timeout(1200); ok('Uhrzeit', g.evaluate("WH.sortedNodes().filter(n=>n.doc).every(n=>n.doc.night==='04:10')"))
    g = page('aps'); t = T(g); ok('nur Lesen: kein Schalter', 'Channel Doctor' in t and 'Vorschlagen' not in t and 'nur mit dem Recht' in t, t[:400])
    g = page('solo'); ok('ohne Zusatzdienst keine Karte', 'Channel Doctor' not in T(g))
    g = page(lang='en-GB'); t = T(g); ok('Englisch', 'Channel 6 → 1' in t and 'Suggest' in t, t[:300])
    g = page(color_scheme='dark'); shot(g, 'd4'); ok('keine Skriptfehler', not err, err[:3]); b.close()
print('Channel Doctor:', bad, 'Fehler'); sys.exit(1 if bad else 0)
