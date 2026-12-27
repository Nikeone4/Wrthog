#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Firewall and routing in the example network, the way a person uses it.
# Needs a web server for files/www on port 8090.  rules.py [folder for pictures]
import sys
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else None
bad = n = 0

def ok(name, x):
    global bad, n
    n += 1
    if not x: bad += 1
    print('ok  ' if x else 'FEHLER', name)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    c = b.new_context(viewport={'width': 430, 'height': 932}, device_scale_factor=1.5, locale='de-DE', timezone_id='Europe/Berlin', has_touch=True)
    g = c.new_page(); err = []
    g.on('pageerror', lambda e: err.append(str(e) + (e.stack or '')[:300])); g.on('console', lambda m: err.append(m.text) if m.type in ('error', 'warning') and 'net::' not in m.text else None)
    T = lambda s='#page': g.inner_text(s).replace('\xa0', ' ')
    def js(x): r = g.evaluate(x); g.wait_for_timeout(450); return r
    def shot(k): OUT and g.screenshot(path=f'{OUT}/{k}.png')
    def do(x): g.locator(f'[data-do^="{x}"]:visible').first.click(); g.wait_for_timeout(450)
    def pick(f, label): g.select_option(f'#sheet select[data-id="{f}"]', label=label); g.wait_for_timeout(350)
    def fill(f, v): g.fill(f'#sheet input[data-id="{f}"]', v); g.locator(f'#sheet input[data-id="{f}"]').blur(); g.wait_for_timeout(350)
    wide = lambda: g.evaluate("[document.documentElement.scrollWidth-innerWidth, ...['#page','#sheet .in'].map(s=>{const e=document.querySelector(s);return e.scrollWidth-e.clientWidth})].every(x=>x<=0)")

    g.goto('http://127.0.0.1:8090/wrthog/?demo=voll'); g.wait_for_timeout(5500)
    js("WH.does.go('traffic')"); ok('drei Reiter', all(x in T('#tabs') for x in ('Nutzung', 'Regeln', 'Filter'))); do('go|traffic|rules')
    t = T(); ok('Matrix, Regeln, Freigaben', all(x in t for x in ('Wer darf wohin?', 'Kamera-Einfahrt darf das Internet nicht erreichen', 'TCP 443 führt zu NAS', 'keine eigene IPv4-Adresse'))); ok('passt auf das Handy', wide())
    ok('Zeitleiste ist hier weg', not g.is_visible('#time'))

    # allow a guest one service
    do('newrule'); pick('who', 'Lisas-Handy'); do('fwact|ACCEPT'); pick('to', 'Drucker-HP'); pick('svc', 'Drucken'); t = T('#sheet'); shot('regel')
    ok('Satz', 'Lisas-Handy darf Drucker-HP erreichen' in t); ok('feste Adresse angeboten', 'immer dieselbe Adresse' in t); ok('Blatt passt', wide())
    do('saverule'); ok('vorgemerkt', '1 Änderung vorgemerkt' in T()); ok('noch nicht am Router', js("WH.gate().fw.sections.filter(s=>s.type==='rule').length") == 9)
    # same network: no rule would help
    do('newrule'); pick('who', 'iPad'); pick('to', 'NAS'); ok('gleiches Netz erklärt', 'im selben Netz' in T('#sheet') and not g.locator('#sheet [data-do^="saverule"]').count()); js('WH.close()')
    # matrix: guests to the home network
    do('open|pair|gast|lan'); do('pairset|gast|lan|1'); ok('Feld grün', 'Grundsätzlich erlaubt' in T('#sheet')); do('pairset|gast|lan|0'); js("WH.close()"); ok('drei Schritte', '3 Änderungen' in T())
    do('open|plan'); t = T('#sheet'); ok('Vorschau ohne Wirkung zwischen Netzen', 'insgesamt ändert sich nichts' in t); do('unstep'); ok('Vorschau zeigt die Richtung', 'gast → Heimnetz' in T('#sheet') and 'gesperrt → erlaubt' in T('#sheet')); shot('vorschau'); do('unstep')
    do('applyplan'); g.wait_for_timeout(1000); ok('wartet auf neue Verbindung', 'Komme ich noch heran?' in T('#sheet')); g.wait_for_timeout(4000); ok('bestätigt', 'Übernommen und bestätigt' in T('#sheet') or 'Übernommen' in g.inner_text('#snack')); g.wait_for_timeout(4500)
    ok('Regel ist da, steht oben', js("(()=>{const l=WH.rulesModel(true).rules;return l.findIndex(r=>/Lisas/.test(r.v.name))<l.findIndex(r=>/Einfahrt/.test(r.v.name))&&WH.plan.steps.length===0&&!WH.gate().fw.pending})()"))
    ok('Adresse vergeben', js("Object.values(WH.gate().fw.hosts).some(h=>h.name==='Drucker-HP')"))

    # locking yourself out is announced
    js("WH.open('pair','lan|')"); do('pairset|lan||0'); js("WH.close()"); do('open|plan'); t = T('#sheet'); shot('aussperren'); ok('Warnung vor dem Aussperren', 'sperrst du dich aus' in t and 'Trotzdem anwenden' in t); do('dropplan'); ok('verworfen', 'vorgemerkt' not in T())

    # decide: the model of fw4
    D = lambda q: js(f"(()=>{{const d=WH.decide(WH.rulesModel(true),{q});return (d.ok?'ja':'nein')+' '+(d.rule?d.rule.v.name:d.way?'Richtung':'Zone')}})()")
    ok('Smart Home zu Home Assistant', D("{src:'iot',dest:'lan',ip:'192.168.20.40',dip:'192.168.1.11',proto:'tcp',port:8123}") == 'ja Smart Home zu Home Assistant'); ok('aber nicht SSH', D("{src:'iot',dest:'lan',ip:'192.168.20.40',dip:'192.168.1.11',proto:'tcp',port:22}") == 'nein Zone')
    ok('Netz mit Ausnahme ist grundsätzlich zu', D("{src:'iot',dest:'lan'}") == 'nein Zone'); ok('Kamera', D("{src:'lan',dest:'wan',mac:'10:27:f5:00:00:07',ip:'192.168.1.42',proto:'tcp',port:443}").startswith('nein Einfahrt')); ok('andere', D("{src:'lan',dest:'wan',mac:'10:27:f5:00:00:08',ip:'192.168.1.43',proto:'tcp',port:443}") == 'ja Richtung')
    do('open|probe'); pick('who', 'Kamera-Einfahrt'); pick('to', 'Internet'); g.wait_for_timeout(500); t = T('#sheet'); shot('probe'); ok('Kommt nicht durch, mit Grund', 'Kommt nicht durch' in t and 'Eine Regel sperrt es' in t and 'Einfahrt ohne Internet' in t); js('WH.close()')

    # an opening
    do('newopening'); pick('dev', 'Gaming-PC'); fill('outer', '3389'); t = T('#sheet'); shot('freigabe'); ok('Freigabe: Risiko und CGNAT', 'gehört nicht ins Internet' in t and 'CGNAT' in t); fill('outer', '443'); ok('Port vergeben', 'schon vergeben' in T('#sheet')); fill('outer', '27015'); do('saveopening'); ok('Freigabe vorgemerkt', 'TCP 27015 führt zu Gaming-PC' in T())
    # expert
    do('style|x'); t = T(); shot('experte'); ok('Zonen und Tabelle', 'Regeln in ihrer Reihenfolge' in t and 'Allow-Ping' in t and 'Treffer' in t); ok('Tabelle scrollt in sich', wide())
    g.locator('tr:has-text("WireGuard")').first.click(); g.wait_for_timeout(400); fill('dest_port', '51820 51821'); fill('limit', '10/minute'); shot('expertenregel'); do('saveexpert'); do('open|plan'); t = T('#sheet'); ok('Konfiguration im Klartext', "dest_port='51820' '51821'" in t and "limit='10/minute'" in t and "proto" not in t.split('WireGuard')[-1].split('redirect')[0].replace("proto='tcp'", '')); do('dropplan')
    do('open|fwzone|new/'); fill('name', 'kameras'); fill('network', 'iot'); do('zoneto|wan'); do('savezone'); js("WH.open('plan')"); t = T('#sheet'); ok('neue Zone, Netz zieht um', 'kameras' in t and "del firewall" in t); do('dropplan'); do('style|s')

    # routes
    js("WH.does.go('net','line')"); ok('Wege', 'Der Weg zu 10.8.0.0/24 führt über NAS' in T()); do('newroute'); fill('target', '10.20.0.0/16'); fill('gateway', '172.16.0.9'); ok('Router außerhalb', 'in keinem deiner Netze' in T('#sheet')); fill('gateway', '192.168.1.12'); shot('route'); do('saveroute'); ok('Route vorgemerkt', 'Der Weg zu 10.20.0.0/16 führt über Gaming-PC' in T()); do('open|plan'); do('applyplan'); g.wait_for_timeout(9500); ok('Route gilt', js("WH.gate().routing.routes.some(r=>r.to==='10.20.0.0/16')")); js('WH.close()')
    js("WH.open('client',[...WH.net.clients.values()].find(c=>WH.clientName(c)==='iPad').id)"); g.select_option('#sheet select[data-change="way"]', label='5G-Ersatz'); g.wait_for_timeout(700); ok('Gerät über die zweite Leitung', 'Nur diese Leitung' in T('#sheet')); js("document.querySelector('[data-change=way]').scrollIntoView({block:'center'})"); shot('weg'); js('WH.close()'); ok('steht bei den Wegen', 'iPad nutzt 5G-Ersatz' in T()); do('open|routes'); ok('ganze Tabelle', 'über 100.64.0.1' in T('#sheet')); js('WH.close()')

    # refused
    js("WH.does.go('traffic','filter')"); t = T(); shot('abgewiesen'); ok('Auswertung', 'Von außen abgewiesen' in t and 'Telnet (TCP 23)' in t and 'Rauschen' in t and 'Trockner → NAS' in t); do('open|refusedinner'); do('allow'); t = T('#sheet'); ok('mit einem Tipp erlauben', 'Trockner darf NAS erreichen' in t); js('WH.form(null);WH.close()')
    js("WH.does.go('home')"); js("WH.setLang('en');WH.does.go('traffic','rules')"); t = T(); ok('Englisch', 'Who may go where?' in t and 'may not reach the internet' in t and 'darf' not in t)
    ok('keine Fehler im Browser', not err); print(err[:3])
    # wide window
    c2 = b.new_context(viewport={'width': 1280, 'height': 860}, locale='de-DE', color_scheme='dark'); g = c2.new_page(); g.goto('http://127.0.0.1:8090/wrthog/?demo=voll'); g.wait_for_timeout(5000); js("WH.keep('rules','x');WH.does.go('traffic','rules')"); shot('breit'); ok('breit', wide())
    for k in ('aps', 'solo'):
        g.goto('http://127.0.0.1:8090/wrthog/?demo=' + k); g.wait_for_timeout(4500); js("WH.does.go('traffic')"); ok(f'ohne Router keine leeren Reiter ({k})', 'Regeln' not in T('#tabs'))
    print(f'Regeln: {n} Prüfungen, {bad} Fehler'); b.close()
