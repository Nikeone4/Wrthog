#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# Test only: a browser in the home network of test/firewall.sh. Is a change
# confirmed through a new connection, and does a lockout undo itself? And does
# the model in the browser decide like the real firewall?
#   OBERFLAECHE=1 bash test/firewall.sh
import subprocess, time
from playwright.sync_api import sync_playwright
bad = 0
def ok(name, x, more=''):
    global bad
    bad += 0 if x else 1; print('ok  ' if x else 'FEHLER', name, '' if x else more, flush=True)
def real(ns, ip, port):
    c = f"import socket\ns=socket.socket();s.settimeout(1)\ntry: s.connect(('{ip}',{port}));print('ja')\nexcept Exception: print('nein')"
    return subprocess.run(['nsenter', '--net=/var/run/netns/' + ns, 'python3', '-c', c], capture_output=True, text=True).stdout.strip() == 'ja'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--no-proxy-server']); g = b.new_page(locale='de-DE', viewport={'width': 430, 'height': 932}); err = []
    g.on('pageerror', lambda e: err.append(str(e)))
    g.goto('http://192.168.1.1:8000/wrthog/'); g.wait_for_timeout(1500); g.fill('#password', 'Geheim "x" 12'); g.click('#gate button'); g.wait_for_timeout(9000)
    T = lambda s='#page': g.inner_text(s).replace('\xa0', ' ')
    ok('angemeldet, Router erkannt', g.evaluate("!!WH.gate()&&WH.mayRules()"))
    if bad: print(T(), g.evaluate("JSON.stringify([...WH.net.nodes.values()].map(n=>[n.state,n.active.map(m=>m.id),n.helper,Object.keys(n.fw||{})]))")); raise SystemExit(1)
    g.evaluate("WH.does.go('traffic','rules')"); ok('Matrix', 'Wer darf wohin?' in T())
    def rule(v, name):
        g.evaluate("([v,name])=>{WH.step(name,[{op:'add',type:'rule',id:WH.newId(),before:WH.rulesModel().rules[0].id,v:Object.assign({name},v)}]);WH.open('plan')}", [v, name]); g.wait_for_timeout(500)
        if not g.locator('[data-do=applyplan]').count(): print(T('#sheet'), g.evaluate("JSON.stringify([WH.plan,WH.gate().fw.rev,WH.gate().fw.pending])"), err)
        g.click('[data-do=applyplan]', timeout=5000)
    def model(src, ip, dest, dip, port): return g.evaluate("([a,ip,z,dip,p])=>WH.decide(WH.rulesModel(true),{src:a,ip,dest:z,dip,proto:'tcp',port:p}).ok", [src, ip, dest, dip, port])
    t = time.time(); rule({'src': 'guest', 'dest': 'lan', 'dest_port': ['80'], 'proto': ['tcp'], 'target': 'ACCEPT'}, 'Gast Web'); g.wait_for_function("document.querySelector('#sheet').innerText.includes('Übernommen und bestätigt')", timeout=60000)
    ok('bestätigt nach der Wartezeit', 22 < time.time() - t < 45, time.time() - t); ok('bleibt', g.evaluate("!WH.gate().fw.pending") and real('fg', '192.168.1.30', 80))
    g.wait_for_timeout(5000); rule({'src': '*', 'dest': 'lan', 'src_ip': ['192.168.30.0/24', '!192.168.30.99'], 'dest_port': ['400-500'], 'proto': ['tcp'], 'target': 'ACCEPT'}, 'Bereich'); g.wait_for_function("document.querySelector('#sheet').innerText.includes('Übernommen und bestätigt')", timeout=60000)
    for ns, a, ip, z, dip, port in [('fg', 'guest', '192.168.30.40', 'lan', '192.168.1.30', 80), ('fg', 'guest', '192.168.30.40', 'lan', '192.168.1.30', 445), ('fg', 'guest', '192.168.30.40', None, None, 22), ('fl', 'lan', '192.168.1.30', None, None, 22), ('fl', 'lan', '192.168.1.30', 'guest', '192.168.30.40', 80), ('fg', 'guest', '192.168.30.40', 'wan', '9.9.9.9', 443), ('fw', 'wan', '203.0.113.1', None, None, 22)]:
        m = model(a, ip, z, dip, port); r = real(ns, dip or {'fg': '192.168.30.1', 'fl': '192.168.1.1', 'fw': '203.0.113.2'}[ns], port); ok(f'Rechnung wie Firewall: {a} -> {z or "Router"} {port}: {r}', m == r, m)
    g.wait_for_timeout(5000); rule({'src': 'lan', 'proto': ['all'], 'target': 'DROP'}, 'Zu'); g.wait_for_timeout(45000)
    ok('ausgesperrt, nicht aus Versehen bestätigt', not real('fl', '192.168.1.1', 22) and 'bestätigt' not in T('#sheet').replace('Nicht bestätigt', '').replace('und bestätigt.', '')); g.wait_for_timeout(60000)
    ok('Router ist von selbst zurück', real('fl', '192.168.1.1', 22)); ok('die Oberfläche sagt es', 'Nicht bestätigt' in T('#sheet') or 'Nicht übernommen' in T('#sheet'), T('#sheet')[:200]); ok('keine Fehler im Browser', not err, err[:2])
    print(f'Aussperren: {bad} Fehler'); b.close(); raise SystemExit(1 if bad else 0)
