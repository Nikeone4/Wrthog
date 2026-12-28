#!/bin/bash
# Test only: everything from all.sh and the settings backup, several at a time.
# Every test gets its own processes, network, /tmp, /run, /etc and /usr, so they
# cannot get into each other's way. Needs root, like the tests themselves.
#   fast.sh              everything
#   fast.sh name...      only these, see "fast.sh list"
#   JOBS=4 fast.sh       fewer at a time (default: all CPUs)
cd "$(dirname "$0")/.." || exit 1
HERE=$PWD; JOBS=${JOBS:-$(nproc)}; L=${LOGS:-/tmp/wrthog-fast}; export PYTHONDONTWRITEBYTECODE=1
WEB='python3 -m http.server 8090 -d files/www >/dev/null 2>&1 & sleep 1;'

# name|command, the long ones first so that nothing long is left for the end
LIST="trace|bash test/trace.sh
firewall-ui|OBERFLAECHE=1 bash test/firewall.sh
installer-21|bash test/installer.sh 21.02.7
installer-24|bash test/installer.sh 24.10.4
installer-25|bash test/installer.sh 25.12.6
firewall-23|KLEIN=1 bash test/firewall.sh 23.05
firewall-24|KLEIN=1 bash test/firewall.sh 24.10
firewall-25|KLEIN=1 bash test/firewall.sh 25.12
access|bash test/access.sh
services|bash test/services.sh
ui|bash test/up.sh start; python3 test/ui.py
live|bash test/up.sh start; python3 test/live.py alle
tabs|bash test/up.sh start; python3 test/tabs.py
backup-25|bash test/backup.sh 25.12
backup-23|bash test/backup.sh 23.05
backup-22|bash test/backup.sh 22.03
backup-ui|$WEB python3 test/backup.py
rules-ui|$WEB python3 test/rules.py
protect-ui|$WEB python3 test/protect.py
doctor-ui|$WEB python3 test/doctor.py
rights-ui|$WEB python3 test/rights.py
parts-ui|$WEB python3 test/parts.py
update-ui|$WEB python3 test/update.py
diagnose-ui|$WEB python3 test/diagnose.py
live-other|ANDERES=1 bash test/up.sh start; python3 test/live.py anderes
live-without|OHNE_DIENST=1 bash test/up.sh start; python3 test/live.py ohne
reload|bash test/up.sh start; python3 test/reload.py
advise|AENDERN=1 bash test/up.sh start; python3 test/advise.py
konfig|AENDERN=1 bash test/up.sh start; python3 test/konfig.py
content|INHALT=1 bash test/up.sh start; sleep 4; python3 test/content.py
doctor|bash test/doctor.sh
parts|bash test/parts.sh
rights|bash test/rights.sh
vault|node test/vault.mjs"

if [ "$1" = list ]; then cut -d'|' -f1 <<< "$LIST"; exit; fi
[ "$(id -u)" = 0 ] || { echo "FEHLER needs root"; exit 1; }

# ------------------------------------------------------------- one single test
if [ "$1" = _one ]; then
	n=$2; cmd=$(grep "^$n|" <<< "$LIST" | cut -d'|' -f2-); s=$(date +%s)
	export HERE cmd
	timeout -k 5 900 unshare -m -n -p -u -f --mount-proc bash -c '
		mount --make-rprivate / && mount -t tmpfs tmpfs /mnt && mkdir -p /mnt/{etc,usr}/{u,w} /mnt/tmp || exit 99
		for d in etc usr; do mount -t overlay overlay -o lowerdir=/$d,upperdir=/mnt/$d/u,workdir=/mnt/$d/w /$d || exit 99; done
		mount -t tmpfs tmpfs /run && mount -t tmpfs tmpfs /www && mount -t tmpfs tmpfs /tmp && chmod 1777 /tmp && mkdir -p /run/lock /run/ubus /usr/share/rpcd/acl.d || exit 99
		ip link set lo up; cd "$HERE" || exit 99
		rm -f /usr/share/rpcd/acl.d/wrthog*.json; cp files/usr/share/rpcd/acl.d/*.json /usr/share/rpcd/acl.d/
		echo "{ \"unauthenticated\": { \"description\": \"x\", \"read\": { \"ubus\": { \"session\": [ \"access\", \"login\" ] } } } }" > /usr/share/rpcd/acl.d/unauthenticated.json
		eval "$cmd"' > "$L/$n.log" 2>&1 < /dev/null
	c=$?; t=$(($(date +%s) - s)); bad=$(grep -a 'FEHLER\|^Traceback' "$L/$n.log" | head -8 | cut -c1-300)
	case $n in
		installer-*) x=$(grep -ac "Fertig, alles geprüft\|Done, everything checked\|Prüfsummen stimmen nicht\|ist entfernt\|es wurde nichts geändert\|Es wurde nichts geändert\|Anmeldung 1, falsches Passwort 0\|KNOPF" "$L/$n.log"); want=28; [ $n = installer-21 ] && want=27; [ "$x" = $want ] || bad="$bad
$x statt $want"; end="$x von $want" ;;
		*) end=$(grep -a 'Fehler' "$L/$n.log" | grep -av FEHLER | tail -1 | cut -c1-120); [ -n "$end" ] || bad="$bad
kein Ergebnis, Code $c: $(tail -2 "$L/$n.log" | cut -c1-200)" ;;
	esac
	[ $c = 124 ] && bad="$bad
nach 15 Minuten abgebrochen"
	if [ -n "$bad" ]; then echo "FEHLER $n (${t} s): $end"; sed '/^$/d; s/^/    /' <<< "$bad"; else echo "ok   $n (${t} s): $end"; fi > "$L/$n.result"
	cat "$L/$n.result"; exit 0
fi

# ------------------------------------------------------------------ all of them
start=$(date +%s); rm -rf "$L"; mkdir -p "$L" /www; export LOGS=$L
python3 tools/release.py > "$L/release.log" 2>&1 || { echo "FEHLER release.py"; tail -5 "$L/release.log"; exit 1; }
for v in 22.03 23.05 24.10 25.12; do
	u=${HOST_BUILDS:-/opt/openwrt-host}/uc-$v
	for p in files/usr/sbin/wrthogd files/usr/share/wrthog/*.uc; do $u/bin/ucode -L "$u/lib/ucode/*.so" -c -o /dev/null $p || echo "FEHLER $p unter $v"; done
done 2>&1 | tee "$L/compile.result"
if [ $# -gt 0 ]; then printf '%s\n' "$@"; else cut -d'|' -f1 <<< "$LIST"; fi | xargs -P "$JOBS" -I{} bash "$HERE/test/fast.sh" _one {}
b=$(cat "$L"/*.result | grep -c '^FEHLER'); echo "Zusammen: $(ls "$L"/*.result | wc -l) Teile, $b mit Fehlern, $(($(date +%s) - start)) s"
[ "$b" = 0 ]
