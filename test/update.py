#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# The update button in the example network. Needs files/www on port 8090.
import sys
from playwright.sync_api import sync_playwright
bad = 0
def ok(name, x, info=''):
    global bad; print(('ok   ' if x else 'FEHLER ') + name + ('' if x else ' | ' + str(info)[:300])); bad += 0 if x else 1
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); err = []
    def page(kind='voll', **k):
        g = b.new_context(viewport={'width': 430, 'height': 932}, device_scale_factor=1.5, locale='de-DE', timezone_id='Europe/Berlin', has_touch=True, **k).new_page(); g.on('pageerror', lambda e: err.append(str(e) + (e.stack or '')[:200])); g.goto('http://127.0.0.1:8090/wrthog/?demo=' + kind); g.wait_for_timeout(5500); return g
    T = lambda g, s='#sheet': g.inner_text(s).replace('\xa0', ' ')
    g = page(); ok('steht bei den Empfehlungen', g.evaluate("WH.advised().some(x=>x.id.startsWith('update/'))"))
    g.evaluate("WH.does.go('setup','updates')"); g.wait_for_timeout(400); ok('Karte', 'ist da' in T(g, '#page') and 'für ' in T(g, '#page')); g.screenshot(path='/tmp/s/q0.png')
    g.evaluate("WH.open('updates')"); g.wait_for_timeout(500); g.screenshot(path='/tmp/s/q1.png'); t = T(g); ok('Liste und Knopf', 'Alle 3 aktualisieren' in t and 'neu ist' in t, t)
    g.evaluate("WH.updatePause=700"); g.click('#sheet [data-do=updateall]'); g.wait_for_timeout(6500); g.screenshot(path='/tmp/s/q2.png'); t = T(g); ok('eins nach dem anderen', t.count('wartet') == 2 and ('startet neu' in t or 'lädt' in t), t)
    g.wait_for_timeout(27000); g.screenshot(path='/tmp/s/q3.png'); t = T(g); ok('alle fertig', 'Ergebnis' in t and t.count('läuft') >= 3 and 'wartet' not in t, t); ok('Empfehlung ist weg', not g.evaluate("WH.advised().some(x=>x.id.startsWith('update/'))"))
    # a single device: the others stay as they are
    g = page(); g.evaluate("WH.updatePause=300;WH.open('updates')"); g.wait_for_timeout(500); one = g.evaluate("WH.sortedNodes().find(n=>n.label==='AP-Wohnen').id")
    ok('Hinweis auf einzelne Geräte', 'Tippe auf ein Gerät' in T(g), T(g)); g.click(f'#sheet [data-do="open|update|{one}"]'); g.wait_for_timeout(500); t = T(g); ok('ein Gerät', 'AP-Wohnen aktualisieren' in t and 'behalten ihre Version' in t and 'Das ist der Router' not in t, t); g.screenshot(path='/tmp/s/q6.png')
    g.click(f'#sheet [data-do="updateone|{one}"]'); g.wait_for_timeout(1500); t = T(g); ok('nur dieses läuft', t.count('AP-Wohnen') == 1 and 'wartet' not in t and 'Router' not in t, t)
    g.wait_for_timeout(12000); t = T(g); ok('danach die Liste, zwei bleiben alt', 'Ergebnis' in t and t.count('neu ist') == 2 and 'Alle 2 aktualisieren' in t, t); g.screenshot(path='/tmp/s/q7.png')
    r = g.evaluate("WH.sortedNodes().find(n=>n.helper&&n.helper.router).id"); g.evaluate(f"WH.open('update','{r}')"); g.wait_for_timeout(400); ok('Router: Hinweis', 'Das ist der Router' in T(g), T(g))
    # the second one fails: the third must stay as it is
    g = page(); g.evaluate("""() => { WH.updatePause = 300; const o = WH.transport.post.bind(WH.transport); let k = 0, asked = 0; WH.transport = Object.assign({}, WH.transport, { post: async (a, l) => { const r = await o(a, l); l.forEach((q, i) => { if (q.params[1] !== 'wrthog') return; if (q.params[2] === 'update') { k++; asked = a; } if (q.params[2] === 'release' && k === 2 && a === asked) r[i].result = [0, { installed: '0.0.1', newest: '9.9.9', may: true, checked: 1, progress: { state: 'failed', why: 'die Prüfsummen stimmen nicht' } }]; }); return r; } }); }""")
    g.evaluate("WH.open('updates')"); g.wait_for_timeout(500); g.click('#sheet [data-do=updateall]'); g.wait_for_timeout(13000); g.screenshot(path='/tmp/s/q4.png'); t = T(g); ok('Fehler hält die übrigen an', 'Prüfsummen' in t and 'nicht begonnen' in t and 'Ergebnis' in t, t)
    g = page('aps'); g.evaluate("WH.open('updates')"); g.wait_for_timeout(500); t = T(g); ok('ohne Erlaubnis: Anleitung statt Knopf', 'Einmal von Hand' in t and 'wget' in t and not g.locator('#sheet [data-do=updateall]').count(), t); g.screenshot(path='/tmp/s/q5.png')
    g = page('solo'); g.evaluate("WH.does.go('setup','updates')"); g.wait_for_timeout(400); ok('ohne Zusatzdienst keine Karte', 'Nach Updates' not in T(g, '#page') and not g.evaluate("[...document.querySelectorAll('#page h2')].some(x=>x.textContent.trim()==='Updates')"))
    ok('keine Skriptfehler', not err, err[:2]); b.close()
print(bad, 'Fehler'); sys.exit(1 if bad else 0)
