#!/bin/bash
# Test only: everything, about twenty minutes
cd "$(dirname "$0")/.." || exit 1
Q() { grep -v "agent-proxy\|google\|Allowed domains\|If a host\|Use the Read"; }
python3 tools/release.py || exit 1
# every ucode that OpenWrt has shipped since 22.03 has to understand the helper
for v in 22.03 23.05 24.10 25.12; do u=${HOST_BUILDS:-/opt/openwrt-host}/uc-$v; $u/bin/ucode -L "$u/lib/ucode/*.so" -c -o /dev/null files/usr/sbin/wrthogd || echo "FEHLER wrthogd unter $v"; for p in files/usr/share/wrthog/*.uc; do $u/bin/ucode -L "$u/lib/ucode/*.so" -c -o /dev/null $p || echo "FEHLER $p unter $v"; done; done
mkdir -p /usr/share/rpcd/acl.d; rm -f /usr/share/rpcd/acl.d/wrthog*.json; cp files/usr/share/rpcd/acl.d/*.json /usr/share/rpcd/acl.d/; echo '{ "unauthenticated": { "description": "x", "read": { "ubus": { "session": [ "access", "login" ] } } } }' > /usr/share/rpcd/acl.d/unauthenticated.json
bash test/up.sh start; python3 test/ui.py 2>&1 | Q | grep "FEHLER\|Prüfungen"; python3 test/live.py alle 2>&1 | Q | grep "FEHLER\|Prüfungen"
python3 test/tabs.py 2>&1 | Q | grep "FEHLER\|Prüfungen"
python3 -m http.server 8090 -d files/www >/dev/null 2>&1 & WWW=$!; sleep 1; python3 test/rules.py 2>&1 | Q | grep "FEHLER\|Regeln:"; python3 test/protect.py 2>&1 | Q | grep "FEHLER\| Fehler$"; python3 test/doctor.py 2>&1 | Q | grep "FEHLER\|Channel Doctor:"; python3 test/rights.py 2>&1 | Q | grep "FEHLER\|Freigabe:"; python3 test/parts.py 2>&1 | Q | grep "FEHLER\| Fehler$"; python3 test/update.py 2>&1 | Q | grep "FEHLER\| Fehler$"; python3 test/diagnose.py 2>&1 | Q | grep "FEHLER\| Fehler$"; kill $WWW
INHALT=1 bash test/up.sh start; sleep 4; python3 test/content.py 2>&1 | grep "FEHLER\|Inhalte:"
ANDERES=1 bash test/up.sh start; python3 test/live.py anderes 2>&1 | Q | grep "FEHLER\|Prüfungen"
OHNE_DIENST=1 bash test/up.sh start; python3 test/live.py ohne 2>&1 | Q | grep "FEHLER\|Prüfungen"
bash test/up.sh start; python3 test/reload.py 2>&1 | Q | grep "FEHLER\|Prüfungen"
AENDERN=1 bash test/up.sh start; python3 test/advise.py 2>&1 | Q | grep "FEHLER\|Prüfungen"
AENDERN=1 bash test/up.sh start; python3 test/konfig.py $1 2>&1 | Q | cut -c1-160
bash test/up.sh stop
bash test/services.sh 2>/dev/null | grep "FEHLER\|Dienste:"; bash test/access.sh 2>/dev/null | grep "FEHLER\|Pause:"; bash test/rights.sh 2>/dev/null </dev/null | grep "FEHLER\|Rechte:"; bash test/trace.sh 2>/dev/null | grep "FEHLER\|Flugschreiber:"; bash test/parts.sh 2>/dev/null | grep "FEHLER\|Teile:"; bash test/doctor.sh 2>/dev/null | grep "FEHLER\|Kanalwahl\|Doctor:"
for v in 21.02.7 24.10.4 25.12.6; do echo "Installation $v:"; timeout 280 bash test/installer.sh $v 2>&1 | grep -c "Fertig, alles geprüft\|Done, everything checked\|Prüfsummen stimmen nicht\|ist entfernt\|es wurde nichts geändert\|Es wurde nichts geändert\|Anmeldung 1, falsches Passwort 0\|KNOPF"; done
# needs a copy of github.com/openwrt/firewall4, see the script
for v in 23.05 24.10 25.12; do KLEIN=1 bash test/firewall.sh $v 2>&1 | grep "FEHLER\|Firewall ("; done; OBERFLAECHE=1 bash test/firewall.sh 2>&1 | grep "FEHLER\|Aussperren:"
