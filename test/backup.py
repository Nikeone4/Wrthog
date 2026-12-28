#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Backing up and putting back in the interface. Needs files/www on port 8090.
#   backup.py [folder for pictures]
import sys, tempfile, os
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else None
bad = 0
def ok(name, x, info=''):
    global bad; print(('ok   ' if x else 'FEHLER ') + name + ('' if x else ' | ' + str(info)[:400])); bad += 0 if x else 1
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); err = []
    def page(kind='voll', lang='de-DE', dark=False, width=412):
        g = b.new_context(viewport={'width': width, 'height': 892}, device_scale_factor=1.5, locale=lang, timezone_id='Europe/Berlin', has_touch=True, accept_downloads=True, color_scheme='dark' if dark else 'light').new_page(); g.on('pageerror', lambda e: err.append(str(e)))
        g.goto('http://127.0.0.1:8090/wrthog/?demo=' + kind); g.wait_for_timeout(5500); return g
    T = lambda g, s='#sheet': g.inner_text(s).replace('\xa0', ' ')
    def shot(g, n):
        g.wait_for_timeout(450)
        if OUT: g.screenshot(path=f'{OUT}/{n}.png')
        ok(n + ': nichts zu breit', g.evaluate("['#page','#sheet'].every(s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth})"))
    g = page(); g.evaluate("WH.does.go('setup','backup')"); g.wait_for_timeout(500); t = T(g, '#page')
    ok('Seite', 'Sicherungen' in t and 'Stände' in t and 'Zum Mitnehmen' in t, t); shot(g, 'b1')
    ok('Suche findet sie', g.evaluate("(()=>{WH.does.find();WH.inputs.find('backup');return String(WH.sheets.find().parts[1].html).includes('go|setup|backup')})()")); g.evaluate("WH.close()")
    # by hand
    g.click('#page [data-do="saveall"]'); g.wait_for_timeout(600); ok('sichert', 'sichert' in T(g, '#page') and g.is_disabled('#page [data-do="saveall"]'), T(g, '#page')); g.wait_for_timeout(5500); ok('gesichert', 'Gesichert' in T(g, '#snack'), T(g, '#snack'))
    # one device, one copy
    g.click('#page [data-do="open|backups|demo-oben"]'); g.wait_for_timeout(400); t = T(g); ok('Stände', t.count('von selbst') == 3 and 'Anders als heute' in t and 'Wie heute' in t, t); shot(g, 'b2')
    l = g.evaluate("[...document.querySelectorAll('#sheet [data-do^=\"open|stand|\"]')].map(x=>x.dataset.do)"); ok('fünf bleiben', len(l) == 5, l)
    g.click(f'#sheet [data-do="{l[0]}"]'); g.wait_for_timeout(500); ok('ohne Änderung kein Knopf', 'Nichts. Alles ist' in T(g) and not g.locator('#sheet [data-do^="putback"]').count(), T(g))
    g.evaluate("d=>WH.does.open(...d.split('|').slice(1))", l[4]); g.wait_for_timeout(700); t = T(g); ok('Änderungen in Worten', all(x in t for x in ['WLAN', 'Netzwerk und Adressen', 'DHCP und DNS', 'Zeitpläne', 'Dienste gehen an', 'sqm-scripts', '25.12.5', '10 Minuten']), t); shot(g, 'b3')
    g.evaluate("d=>WH.does.open(...d.split('|').slice(1))", l[3]); g.wait_for_timeout(700)
    g.click('#sheet [data-do^="putback|"]'); g.wait_for_timeout(200); ok('ohne Passwort nichts', g.evaluate("document.activeElement.id") == 'back-root')
    g.fill('#back-root', 'falsch'); g.click('#sheet [data-do^="putback|"]'); g.wait_for_timeout(500); ok('falsches Passwort', 'root stimmt nicht' in T(g, '#snack'), T(g, '#snack'))
    g.fill('#back-root', 'geheim'); g.wait_for_timeout(6000); ok('Passwort bleibt beim Tippen stehen', g.input_value('#back-root') == 'geheim'); g.press('#back-root', 'Enter'); g.wait_for_timeout(900)
    ok('läuft', 'Jetzigen Stand sichern' in T(g), T(g)); shot(g, 'b4'); g.wait_for_timeout(28000); ok('zurückgespielt', 'Zurückgespielt' in T(g) and 'Jetzigen Stand sichern' not in T(g), T(g)); shot(g, 'b5')
    # one file
    g.evaluate("WH.does.go('setup','backup')"); g.click('#page [data-do="open|takeaway"]'); g.wait_for_timeout(400); shot(g, 'b6')
    g.fill('#file-a', 'kurz'); g.click('#sheet [data-do="takeall"]'); g.wait_for_timeout(200); ok('kurzes Passwort', 'mindestens 10' in T(g, '#snack'))
    g.fill('#file-a', 'ein langes Wort'); g.fill('#file-b', 'ein anderes Wort'); g.click('#sheet [data-do="takeall"]'); g.wait_for_timeout(200); ok('verschiedene Passwörter', 'verschieden' in T(g, '#snack'))
    g.fill('#file-b', 'ein langes Wort'); g.fill('#take-root', 'falsch'); g.click('#sheet [data-do="takeall"]'); g.wait_for_timeout(1500); ok('fragt nach eigenem Passwort', 'Eigenes Passwort' in T(g), T(g)); ok('Passwort der Datei bleibt stehen', g.input_value('#file-a') == 'ein langes Wort')
    n = g.locator('#sheet [id^="own-"]').count(); ok('für jedes Gerät eins', n == g.evaluate("WH.sortedNodes().filter(n=>n.bak).length"), n); shot(g, 'b7')
    for i in range(n): g.locator('#sheet [id^="own-"]').nth(i).fill('geheim')
    g.click('#sheet [data-do="takeall"]'); g.wait_for_selector('#sheet a[download]', timeout=60000); shot(g, 'b8')
    with g.expect_download() as d: g.click('#sheet a[download]')
    f = os.path.join(tempfile.mkdtemp(), d.value.suggested_filename); d.value.save_as(f); ok('Datei', f.endswith('.tar') and os.path.getsize(f) > 2000, f)
    ok('Passwörter sind weg', not g.evaluate("[...document.querySelectorAll('input')].some(x=>x.value==='geheim'||x.value==='ein langes Wort')||/geheim|langes Wort/.test(JSON.stringify([{...localStorage},{...sessionStorage}]))"))
    # and back
    g.evaluate("WH.open('bring','demo-oben')"); g.wait_for_timeout(300); g.set_input_files('#sheet input[type=file]', f); g.wait_for_timeout(500); g.fill('#open-file', 'falsch'); g.click('#sheet [data-do="unlock"]'); g.wait_for_function("document.querySelector('#snack').innerText.includes('stimmt nicht')", timeout=60000); ok('Datei: falsches Passwort', True)
    g.fill('#open-file', 'ein langes Wort'); g.click('#sheet [data-do="unlock"]'); g.wait_for_selector('#bring-root', timeout=60000); t = T(g); ok('Datei geöffnet', 'AP-Flur' in t and 'Welche gehört zu' in t, t); shot(g, 'b9')
    g.fill('#bring-root', 'geheim'); g.locator('#sheet [data-do^="bringone|"]').first.click(); g.wait_for_timeout(1500); ok('eingespielt, zeigt was sich ändert', 'aus einer Datei' in T(g) and 'Das ändert sich' in T(g), T(g))
    g.set_viewport_size({'width': 360, 'height': 780}); g.evaluate("WH.does.go('setup','backup')"); shot(g, 'b10')
    # a device whose version does not know the right yet
    g.evaluate("()=>{const n=WH.node('demo-oben');delete n.helper.rights.backup;WH.open('rights','demo-oben')}"); g.wait_for_timeout(300); ok('ältere Version: Recht wird nicht angeboten', 'Sichern und zurückspielen' not in T(g), T(g))
    g = page('aps'); g.evaluate("WH.does.go('setup','backup')"); g.wait_for_timeout(400); t = T(g, '#page'); ok('ohne Recht: erlauben', 'Erlauben' in t and 'Alle sichern' not in t, t); shot(g, 'b11')
    g = page('solo'); ok('ohne Zusatzdienst kein Reiter', g.evaluate("WH.tabsOf('setup').every(([t])=>t!=='backup')"))
    g = page('voll', 'en-US', True, 1100); g.evaluate("WH.does.go('setup','backup')"); g.wait_for_timeout(400); g.evaluate("WH.open('backups','demo-router')"); t = T(g, '#page') + T(g); ok('Englisch', 'Back' in t and not any(x in t for x in ['Sicherung', 'Stände', 'heute']), t); shot(g, 'b12')
    # the tabs on the phone: swipe or show all
    g = page(); g.evaluate("WH.does.go('setup')"); g.wait_for_timeout(400)
    g.select_option('#page select[data-change="strip"]', 'alle'); g.wait_for_timeout(400); shot(g, 'b13')
    ok('Alle zeigen: Reiter passen ohne Wischen', g.evaluate("document.body.classList.contains('tight')&&(()=>{const e=document.querySelector('#tabs');return e.scrollWidth<=e.clientWidth})()"))
    g.reload(); g.wait_for_timeout(5500); ok('Wahl bleibt nach dem Neuladen', g.evaluate("document.body.classList.contains('tight')&&WH.keep('strip')==='alle'"))
    g.evaluate("WH.does.go('setup')"); g.wait_for_timeout(400); g.select_option('#page select[data-change="strip"]', ''); g.wait_for_timeout(400); ok('zurück auf Wischen: Klasse weg', g.evaluate("!document.body.classList.contains('tight')&&WH.keep('strip')===null"))
    ok('keine Skriptfehler', not err, err[:3]); b.close()
print('Sicherung, Oberfläche:', bad, 'Fehler')
