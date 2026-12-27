#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# One password for all devices, also after the page was loaded again.
# Needs the simulated devices: up.sh start
import subprocess
from playwright.sync_api import sync_playwright
PW = 'Geheim "x" 12'; bad = []; n = 0
def ok(name, x, info=''):
    global n; n += 1; print(('ok   ' if x else 'FEHLER ') + name + (' | ' + str(info) if not x else ''))
    if not x: bad.append(name)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); c = b.new_context(viewport={'width': 430, 'height': 932}, locale='de-DE', has_touch=True, device_scale_factor=1.5); g = c.new_page(); err = []
    g.on('pageerror', lambda e: err.append(str(e)))
    N = lambda: g.evaluate("Object.fromEntries([...WH.net.nodes.values()].map(n=>[n.id,n.state]))")
    all_ok = lambda: [N().get(k) for k in ('idoben', 'idunten', 'idgarten', 'idrouter')] == ['ok'] * 4
    g.goto('http://127.0.0.8/wrthog/'); g.wait_for_timeout(900); g.fill('#password', PW); g.check('#stay'); g.click('#gate button'); g.wait_for_timeout(4000)
    g.reload(); g.wait_for_timeout(5000)
    ok('bleibt angemeldet', not g.is_visible('#gate')); ok('andere warten noch', N().get('idunten') == 'found', N())
    g.click('[data-do=adopt]'); g.wait_for_timeout(700); g.screenshot(path='/tmp/s/r1.png')
    t = g.inner_text('#sheet').replace('\xa0', ' '); ok('fragt genau einmal und nennt die Geräte', 'AP-Wohnen' in t or '127.0.0.9' in t, t[:200]); ok('behauptet kein anderes Passwort', 'anderes Passwort' not in t)
    g.fill('#all-password', 'ganz falsch!!'); g.click('#sheet [data-do^="signall"]'); g.wait_for_timeout(1500); ok('falsches Passwort abgelehnt', 'stimmt nicht' in g.inner_text('#snack') and not all_ok())
    g.fill('#all-password', PW); g.click('#sheet [data-do^="signall"]'); g.wait_for_timeout(5000); ok('einmal eingegeben, alle verbunden', all_ok(), N())
    g.reload(); g.wait_for_timeout(6000); ok('nach dem nächsten Laden alle da', all_ok(), N())
    c2 = c.new_page(); g.close(); g = c2; g.goto('http://127.0.0.8/wrthog/'); g.wait_for_timeout(6000); ok('auch in einem neuen Tab', all_ok(), N())
    # one device restarts and forgets its sessions
    ids = "(async()=>{const s=WH.keep('sid');const n=WH.net.nodes.get('idunten');await n.call([['session','destroy']]);return 1})()"
    g.evaluate(ids); g.reload(); g.wait_for_timeout(6000); ok('Neustart eines Geräts: Anmeldung abgelaufen', N().get('idunten') == 'login' and 'anderes Passwort' not in g.inner_text('#page'), N())
    g.evaluate("WH.open('node','idunten')"); g.wait_for_timeout(600); g.screenshot(path='/tmp/s/r2.png'); g.click('#sheet [data-do^="adopt|"]'); g.wait_for_timeout(500); g.fill('#all-password', PW); g.press('#all-password', 'Enter'); g.wait_for_timeout(3500); ok('wieder verbunden', all_ok(), N())
    sid = g.evaluate("WH.net.nodes.get('idunten').sid"); g.evaluate("WH.does.leave()"); g.wait_for_timeout(2500)
    ok('Abmelden beendet die Anmeldung auf den Geräten', 'Access denied' in subprocess.run(['curl', '-s', 'http://127.0.0.9/ubus', '-d', '{"jsonrpc":"2.0","id":1,"method":"call","params":["%s","session","access",{}]}' % sid], capture_output=True, text=True).stdout)
    ok('keine Skriptfehler', not err, err[:2]); print(n, 'Prüfungen,', len(bad), 'Fehler', bad); b.close()
