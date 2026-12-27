#!/bin/bash
# Test only: giving and taking rights with the original rpcd and uhttpd of
# OpenWrt, over the web server like the interface does it.
cd "$(dirname "$0")/.." || exit 1
H=${HOST_BUILDS:-/opt/openwrt-host}; bad=0
mkdir -p /usr/share/rpcd/acl.d; cp files/usr/share/rpcd/acl.d/*.json /usr/share/rpcd/acl.d/
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: $2 statt $3"; bad=$((bad+1)); fi; }
cat > /tmp/rights.py <<'P'
import json, sys, urllib.request
def call(ip, sid, o, m, a):
    q = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'call', 'params': [sid, o, m, a]}).encode()
    r = json.load(urllib.request.urlopen(urllib.request.Request(f'http://{ip}/ubus', q, {'Content-Type': 'application/json'}), timeout=15))
    return 'verboten' if 'error' in r else r['result'][1] if len(r['result']) > 1 else r['result'][0]
def login(ip): return call(ip, '0' * 32, 'session', 'login', {'username': 'wrthog', 'password': 'Geheim "x" 12'})['ubus_rpc_session']
def may(ip, sid, group): r = call(ip, sid, 'session', 'access', {}); return group in r.get('access-group', {}), 'part' in r['ubus'].get('wrthog', []), 'change' in r['ubus'].get('wrthog', []), 'wireless' in r.get('uci', {})
R = 'Wurzel "y" 34'
P
py() { python3 -c "exec(open('/tmp/rights.py').read())
$1" 2>&1 | tail -1; }
bash test/up.sh start oben garten router >/dev/null 2>&1; sleep 4
in_() { nsenter -t "$(cat /tmp/nw/$1/dienst.pid)" -m "${@:2}"; }
for x in oben:127.0.0.8 garten:127.0.0.10; do n=${x%:*}; ip=${x#*:}
	ok "$n: am Anfang nur lesen" "$(py "s=login('$ip'); print(call('$ip',s,'wrthog','info',{})['rights'], may('$ip',s,'wrthog-config'), call('$ip',s,'wrthog','part',{'id':'access','on':False}))")" "{'config': False, 'update': False, 'firewall': False, 'backup': False} (False, False, False, False) verboten"
	ok "$n: ohne Anmeldung nichts" "$(py "print(call('$ip','0'*32,'wrthog','rights',{'password':R,'config':True}))")" verboten
	ok "$n: falsches Passwort" "$(py "s=login('$ip'); print(call('$ip',s,'wrthog','rights',{'password':'Geheim \"x\" 12','config':True}))")" "{'error': 'password', 'rights': {'config': False, 'update': False, 'firewall': False, 'backup': False}}"
	ok "$n: ohne Passwort" "$(py "s=login('$ip'); print(call('$ip',s,'wrthog','rights',{'config':True})['error'])")" invalid
	ok "$n: Firewall nur auf Routern" "$(py "s=login('$ip'); print(call('$ip',s,'wrthog','rights',{'password':R,'firewall':True})['error'])")" role
	in_ $n $H/ow/bin/uci set rpcd.wrthog.timeout=99    # somebody else has begun something
	ok "$n: angefangene Änderung: nichts tun" "$(py "s=login('$ip'); print(call('$ip',s,'wrthog','rights',{'password':R,'config':True})['error'])")" pending; in_ $n rm -f /tmp/.uci/rpcd
	ok "$n: erlaubt, sofort und für alle Angemeldeten" "$(py "a=login('$ip'); b=login('$ip'); r=call('$ip',a,'wrthog','rights',{'password':R,'config':True,'update':True}); print(r, may('$ip',a,'wrthog-config'), may('$ip',b,'wrthog-config'), call('$ip',b,'uci','set',{'config':'rpcd','section':'wrthog','values':{'x':'1'}}), may('$ip',login('$ip'),'wrthog-update'))")" "{'ok': True, 'rights': {'config': True, 'update': True, 'firewall': False, 'backup': False}} (True, True, False, True) (True, True, False, True) 6 (True, True, False, True)"
	ok "$n: Passwörter bleiben" "$(in_ $n grep -c "list write 'wrthog" /etc/config/rpcd) $(in_ $n grep -c "option password" /etc/config/rpcd) $(in_ $n grep -c "list read 'wrthog-config'" /etc/config/rpcd)" "3 2 1"
	ok "$n: wieder entzogen, sofort und für alle" "$(py "a=login('$ip'); b=login('$ip'); r=call('$ip',a,'wrthog','rights',{'password':R,'config':False}); print(r['ok'], r['rights']['update'], may('$ip',a,'wrthog-config'), may('$ip',b,'wrthog-config'), call('$ip',b,'wrthog','part',{'id':'access','on':False}), type(call('$ip',b,'wrthog','info',{})).__name__)")" "True True (False, False, False, False) (False, False, False, False) verboten dict"
	ok "$n: keine Sitzung von root bleibt" "$(sleep 6; in_ $n $H/ow/bin/ubus -S call session list | grep -c '"root"')" 0
done
ok "Router: Firewall" "$(py "s=login('127.0.0.2'); print(call('127.0.0.2',s,'wrthog','change',{})); r=call('127.0.0.2',s,'wrthog','rights',{'password':R,'firewall':True}); print(r.get('ok'), r.get('error'), may('127.0.0.2',s,'wrthog-firewall')[:3], call('127.0.0.2',s,'wrthog','change',{}) != 'verboten')")" "True None (True, False, True) True"
ok "Raten wird gebremst" "$(py "s=login('127.0.0.2'); l=[call('127.0.0.2',s,'wrthog','rights',{'password':'nein%d'%i,'config':True})['error'] for i in range(6)]; print(l[0], l[4], l[5], call('127.0.0.2',s,'wrthog','rights',{'password':R,'config':True})['error'])")" "password password wait wait"
ok "Passwort steht nirgends" "$(grep -rl 'Wurzel' /tmp/nw /tmp/wrthog 2>/dev/null | wc -l)" 0
OFFEN=1 bash test/up.sh start oben >/dev/null 2>&1; sleep 4; echo 'root::0:0:99999:7:::' > /tmp/nw/shadow; nsenter -t "$(cat /tmp/nw/oben/dienst.pid)" -m mount --bind /tmp/nw/shadow /etc/shadow
ok "Gerät ohne root-Passwort" "$(py "s=login('127.0.0.8'); print(call('127.0.0.8',s,'wrthog','rights',{'password':'egal','config':True}))")" "{'error': 'open', 'rights': {'config': False, 'update': False, 'firewall': False, 'backup': False}}"
ok "keine Meldungen" "$(cat /tmp/nw/*/wrthogd.log)" ""
echo "Rechte: $bad Fehler"; bash test/up.sh stop; rm -f /tmp/rights.py
