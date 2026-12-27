#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Allowing something in the interface. Needs files/www on port 8090.
#   rights.py [folder for pictures]
import sys
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else None
bad = 0
def ok(name, x, info=''):
    global bad; print(('ok   ' if x else 'FEHLER ') + name + ('' if x else ' | ' + str(info)[:400])); bad += 0 if x else 1
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); err = []
    def page(kind='voll', lang='de-DE'):
        g = b.new_context(viewport={'width': 412, 'height': 892}, device_scale_factor=1.5, locale=lang, timezone_id='Europe/Berlin', has_touch=True).new_page(); g.on('pageerror', lambda e: err.append(str(e)))
        g.goto('http://127.0.0.1:8090/wrthog/?demo=' + kind); g.wait_for_timeout(5500); return g
    T = lambda g, s='#sheet': g.inner_text(s).replace('\xa0', ' ')
    def shot(g, n):
        g.wait_for_timeout(450)
        if OUT: g.screenshot(path=f'{OUT}/{n}.png')
        ok(n + ': nichts zu breit', g.evaluate("['#page','#sheet'].every(s=>{const e=document.querySelector(s);return e.scrollWidth<=e.clientWidth})"))
    def apply(g, pw='geheim'): g.fill('#root-password', pw); g.click('#sheet [data-do^="rights|"]'); g.wait_for_timeout(900)
    g = page(); g.evaluate("WH.does.go('setup','access')"); g.wait_for_timeout(500); t = T(g, '#page'); ok('Karte', 'Rechte' in t and 'darf ändern: Einstellungen, Updates, Firewall und Routing' in t, t); shot(g, 'r1')
    ok('nichts zu empfehlen', not g.evaluate("WH.advised(true).some(x=>x.id==='allow/firewall')"))
    # the state after an update from a version without the right
    g.click('#page [data-do="open|rights|demo-router"]'); g.wait_for_timeout(400); ok('ohne Änderung kein Knopf', g.is_disabled('#sheet [data-do^="rights|"]'))
    g.evaluate("document.querySelector('#sheet [data-id=firewall]').click()"); g.wait_for_timeout(300); apply(g, 'falsch'); ok('falsches Passwort', 'root stimmt nicht' in T(g, '#snack') and g.evaluate("WH.node('demo-router').helper.rights.firewall")); apply(g)
    ok('entzogen', not g.evaluate("WH.mayRules()") and not g.is_visible('#sheet'), T(g, '#snack'))
    ok('Empfehlung', g.evaluate("WH.advised().some(x=>x.id==='allow/firewall')")); g.evaluate("WH.open('advice','allow/firewall')"); g.wait_for_timeout(400); ok('Empfehlung lesbar', 'Erlauben' in T(g) and 'Ports ins Internet' in T(g), T(g)); shot(g, 'r2')
    g.evaluate("WH.close();WH.does.go('traffic','rules')"); g.wait_for_timeout(500); t = T(g, '#page'); ok('Hinweis bei den Regeln', 'nur an' in t and 'Erlauben' in t, t)
    g.evaluate("document.querySelector('#page [data-do=\"open|rights|demo-router/firewall\"]').scrollIntoView({block:'center'})"); shot(g, 'r3')
    g.click('#page [data-do="open|rights|demo-router/firewall"]'); g.wait_for_timeout(400); ok('schon angehakt', g.is_checked('#sheet [data-id=firewall]')); shot(g, 'r4')
    g.fill('#root-password', 'geheim'); g.wait_for_timeout(6500); ok('Passwort bleibt beim Tippen stehen', g.input_value('#root-password') == 'geheim'); g.press('#root-password', 'Enter'); g.wait_for_timeout(900)
    ok('erlaubt, sofort', g.evaluate("WH.mayRules()") and 'Gespeichert' in T(g, '#snack')); ok('Passwort ist weg', not g.evaluate("[...document.querySelectorAll('input')].some(x=>x.value==='geheim')||JSON.stringify([{...localStorage},{...sessionStorage}]).includes('geheim')"))
    g.evaluate("WH.open('rights','demo-garten')"); g.wait_for_timeout(400); ok('Access Point ohne Firewall', 'Firewall' not in T(g), T(g))
    # nothing allowed yet
    g = page('aps'); g.evaluate("WH.does.go('setup','access')"); g.wait_for_timeout(400); ok('nur ansehen', 'nur ansehen' in T(g, '#page')); i = g.evaluate("WH.sortedNodes().find(n=>n.helper).id")
    g.evaluate("WH.open('updates')"); g.wait_for_timeout(400); g.click(f'#sheet [data-do="open|rights|{i}/update"]'); g.wait_for_timeout(400); apply(g); ok('Update-Knopf da', g.evaluate(f"WH.node('{i}').rel.may")); g.evaluate("WH.open('updates')"); g.wait_for_timeout(400); ok('steht nicht mehr in der Liste', T(g).count('Erlauben') == 1 and not g.locator(f'#sheet [data-do="open|rights|{i}/update"]').count(), T(g))
    g.evaluate("WH.open('module','config')"); g.wait_for_timeout(400); ok('Modul: erlauben statt SSH', 'Erlauben' in T(g) and 'wget' not in T(g), T(g))
    g = page('solo'); g.evaluate("WH.does.go('setup','access')"); g.wait_for_timeout(400); ok('ohne Zusatzdienst keine Karte', '\nRechte\n' not in T(g, '#page'))
    g = page('voll', 'en-US'); g.evaluate("WH.open('rights','demo-router')"); g.wait_for_timeout(400); ok('Englisch', 'What may Wrthog do here?' in T(g) and 'Password of root' in T(g), T(g))
    ok('keine Skriptfehler', not err, err[:3]); b.close()
print('Freigabe:', bad, 'Fehler')
