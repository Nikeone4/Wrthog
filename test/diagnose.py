#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Diagnosis in the example network. Needs files/www on port 8090.
import re, sys
from playwright.sync_api import sync_playwright
bad = 0
def ok(name, x, info=''):
    global bad; print(('ok   ' if x else 'FEHLER ') + name + ('' if x else ' | ' + str(info)[:500])); bad += 0 if x else 1
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); err = []
    g = b.new_context(viewport={'width': 430, 'height': 932}, device_scale_factor=1.5, locale='de-DE', timezone_id='Europe/Berlin', has_touch=True).new_page(); g.on('pageerror', lambda e: err.append(str(e) + (e.stack or '')[:200])); g.goto('http://127.0.0.1:8090/wrthog/?demo=voll'); g.wait_for_timeout(5500)
    T = lambda s='#sheet': g.inner_text(s).replace('\xa0', ' ')
    f = g.evaluate("WH.findings().map(x=>x.title+' / '+x.text)"); ok('Takt gemeldet', any('alle 35 Minuten' in x and 'adblock.sh' in x for x in f), f)
    r = g.evaluate("WH.sortedNodes().find(n=>WH.isRouter(n)).id"); g.evaluate("i=>WH.open('busy',i)", r); g.wait_for_timeout(500); g.screenshot(path='/tmp/s/d1.png'); t = T()
    ok('erklärt', 'Meist adblock.sh' in t and 'Kommt etwa alle 35' in t and 'Lastspitzen' in t, t); ok('Verkehr eingeordnet', 'Internetverkehr' in t or 'über die Leitung' in t, t)
    g.click('#sheet [data-do^="open|peak|"]'); g.wait_for_timeout(500); g.screenshot(path='/tmp/s/d2.png'); t = T(); ok('eine Spitze im Detail', 'Höchstwert' in t and 'dnsmasq' in t, t)
    g.evaluate("WH.close();WH.does.go('setup','diagnose')"); g.wait_for_timeout(400); t = T('#page'); ok('Karte Diagnose', 'Netz prüfen' in t and 'Bericht erstellen' in t, t[:300])
    g.click('#page [data-do="open|check"]'); g.wait_for_timeout(400); g.click('#sheet [data-do=check]'); g.wait_for_timeout(900); g.screenshot(path='/tmp/s/d3.png'); t = T(); ok('Netzprüfung', 'Alles Wichtige funktioniert' in t and 'Werbeblocker sperrt' in t and 'Uhrzeit' in t, t)
    g.evaluate("WH.open('report')"); g.wait_for_timeout(400); g.screenshot(path='/tmp/s/d4.png'); t = T('#report'); print(t[:700])
    names = g.evaluate("[...WH.net.clients.values()].map(c=>WH.clientName(c)).concat(WH.sortedNodes().map(n=>n.label))")
    ok('Bericht ohne Namen und Adressen', not re.search(r'\d+\.\d+\.\d+\.\d+|([0-9a-f]{2}:){3}', t) and not [n for n in names if len(n) > 3 and n in t], [n for n in names if len(n) > 3 and n in t]); ok('Bericht hat das Nötige', 'peaks every 35 min' in t and 'adblock.sh' in t and 'services:' in t and 'check:' in t)
    # what a real router said: the job has ended, 350 names from 9 lists
    g.evaluate("""() => { const n = WH.sortedNodes().find(n=>WH.isRouter(n)); Object.assign(n.svc.list.adblock, { run: false, code: 0, state: 'enabled', blocked: 350, feeds: Array(9).fill('x') }); }"""); f = g.evaluate("WH.findings().map(x=>x.title)")
    ok('Adblock: kein Fehlalarm, aber zu wenig', 'Adblock läuft nicht' not in f and 'Adblock sperrt auffällig wenig' in f, f)
    g.evaluate("""() => { const n = WH.sortedNodes().find(n=>WH.isRouter(n)); Object.assign(n.svc.list.adblock, { code: 1, state: null }); }"""); f = g.evaluate("WH.findings().map(x=>x.title)"); ok('echter Absturz wird gemeldet', 'Adblock läuft nicht' in f, f)
    # irregular peaks have no rhythm
    g.evaluate("""() => { const n = WH.sortedNodes().find(n=>WH.isRouter(n)), t = n.trace.now; n.trace.ev = [700, 655, 520, 505, 390, 210, 180, 33].map(m => ({ at: t - m * 60, end: t - m * 60 + 120, peak: 90, load: 2, part: { host: 34, user: 20 }, stuck: [], by: [{ n: 'sh', p: 5 }] })); }"""); g.evaluate("i=>WH.open('busy',i)", r); g.wait_for_timeout(400); t = T(); ok('kein Takt erfunden, Host erkannt', 'Kommt etwa' not in t and 'Der Host gibt zu wenig' in t, t)
    ok('keine Skriptfehler', not err, err[:2]); b.close()
print(bad, 'Fehler'); sys.exit(1 if bad else 0)
