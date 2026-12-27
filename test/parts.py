#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Profiles and features in the example network.
# Needs a web server for files/www on port 8090.  parts.py [folder for pictures]
import sys
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else None
bad = 0
def ok(name, x, info=''):
    global bad
    print('ok  ' if x else 'FEHLER', name, '' if x else info); bad += 0 if x else 1
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 412, 'height': 892}, device_scale_factor=1.5, locale='de-DE', timezone_id='Europe/Berlin', has_touch=True)
    g = c.new_page(); err = []; g.on('pageerror', lambda e: err.append(str(e))); g.on('console', lambda m: err.append(m.text) if m.type in ('error', 'warning') else None)
    T = lambda s='#page': g.inner_text(s).replace('\xa0', ' ')
    def shot(n):
        g.wait_for_timeout(450)
        if OUT: g.screenshot(path=f'{OUT}/{n}.png')
        ok(n + ': nichts zu breit', g.evaluate("['#page','#sheet'].every(s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth})"))
    g.goto('http://127.0.0.1:8090/wrthog/?demo=voll'); g.wait_for_timeout(5500)
    g.evaluate("WH.does.go('setup','services')"); g.wait_for_timeout(500); t = T(); ok('Karte', 'Profile und Funktionen' in t and 'Access Point oder Switch' in t, t[:300])
    g.evaluate("[...document.querySelectorAll('#page h2')].find(x=>x.textContent.trim()==='Profile und Funktionen').scrollIntoView()"); shot('t1')
    g.click('#page [data-do="open|parts|demo-router"]'); t = T('#sheet'); ok('Router', all(x in t for x in ('Router', 'Grundfunktionen', 'Internet-Pausen', 'Inhaltsanalyse')), t); shot('t2')
    g.click('#sheet [data-do="open|part|demo-router/content"]'); shot('t3'); g.click('#sheet [data-do="part|demo-router/content|"]'); g.wait_for_timeout(1200); t = T('#sheet'); ok('ausgeschaltet', 'aus, hier möglich' in t and 'Einschalten' in t and 'Sag allen Bescheid' in t, t); shot('t4')
    ok('Verkehr zeigt nichts Altes', not g.evaluate("!!WH.contentOf()"))
    g.click('#sheet [data-do="part|demo-router/content|1"]'); g.wait_for_timeout(1200); ok('wieder an', 'Ausschalten' in T('#sheet'))
    g.evaluate("WH.open('part','demo-router/access')"); g.wait_for_timeout(400); g.click('#sheet [data-do="part|demo-router/access|"]'); g.wait_for_timeout(1200); ok('Pausen aus', not g.evaluate("WH.sortedNodes().some(n=>n.svc&&n.svc.access&&n.svc.access.can)"))
    g.click('#sheet [data-do="part|demo-router/access|1"]'); g.wait_for_timeout(1200); ok('Pausen an', g.evaluate("WH.sortedNodes().some(n=>n.svc&&n.svc.access&&n.svc.access.can)"))
    g.evaluate("WH.open('part','demo-router/firewall')"); g.wait_for_timeout(400); g.click('#sheet [data-do="part|demo-router/firewall|"]'); g.wait_for_timeout(1200); ok('Firewall aus', not g.evaluate("!!WH.gate()")); shot('t7')
    g.evaluate("WH.does.go('traffic','rules')"); g.wait_for_timeout(500); ok('keine Regeln mehr', 'Wer darf wohin' not in T(), T()[:200])
    g.click('#sheet [data-do="part|demo-router/firewall|1"]') if g.locator('#sheet [data-do="part|demo-router/firewall|1"]').is_visible() else g.evaluate("WH.does.part('demo-router/firewall','1')"); g.wait_for_timeout(1200); ok('Firewall an', g.evaluate("!!WH.gate()"))
    g.evaluate("WH.open('parts','demo-garten')"); g.wait_for_timeout(400); t = T('#sheet'); ok('Gerät ohne Oberfläche', 'hier nicht installiert' in t and 'nur auf einem Router' in t and '410 kB' in t, t); shot('t5')
    g.evaluate("WH.open('part','demo-garten/ui')"); g.wait_for_timeout(400); ok('mit Grund', '700 kB' in T('#sheet')); shot('t6')
    for k in ('aps', 'solo'):
        g.goto('http://127.0.0.1:8090/wrthog/?demo=' + k); g.wait_for_timeout(5000); g.evaluate("WH.does.go('setup','services')"); g.wait_for_timeout(500); ok(k + ': Karte ' + ('da' if k == 'aps' else 'fehlt'), ('Profile und Funktionen\n' in T().split('Module')[0]) == (k == 'aps'))
    ok('keine Fehler', not err, err[:4]); b.close()
print('Profile:', bad, 'Fehler')
