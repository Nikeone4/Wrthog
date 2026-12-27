#!/bin/bash
# Test only: does the flight recorder name the process that is to blame?
cd "$(dirname "$0")/.." || exit 1
H=${HOST_BUILDS:-/opt/openwrt-host}; bad=0
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: $2 statt $3"; bad=$((bad+1)); fi; }
INHALT=0 bash test/up.sh start router unten >/dev/null 2>&1
ns() { for p in $(pgrep -f 'ubusd -s /var/run/ubus'); do [ "$(nsenter -t $p -u hostname)" = "$1" ] && echo $p; done | head -1; }
R=$(ns Router); u() { nsenter -t "$R" -m $H/ow/bin/ubus call wrthog "$@"; }; j() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)"; }
cat > /tmp/fresser.sh <<'X'
#!/bin/sh
# many short programs, as adblock and others do it
e=$(( $(date +%s) + 150 )); while [ $(date +%s) -lt $e ]; do for i in 1 2 3 4 5 6; do seq 1 40000 | sort -rn | md5sum >/dev/null; done; done
X
sleep 62; for i in $(seq $(nproc)); do sh /tmp/fresser.sh "geheim=passwort123" & done; sleep 215; T=$(u trace '{}'); echo "$T" > /tmp/nw/trace.json
ok "eine Spitze" "$(echo "$T" | j "len(d['ev'])")" 1
ok "der Schuldige steht vorn" "$(echo "$T" | j "d['ev'][0]['by'][0]['n']")" fresser.sh
ok "und zwar deutlich" "$(echo "$T" | j "d['ev'][0]['by'][0]['p'] > 50")" True
ok "Dauer stimmt" "$(echo "$T" | j "120 <= d['ev'][0]['end']-d['ev'][0]['at'] <= 240")" True
ok "keine Argumente gespeichert" "$(echo "$T" | grep -c passwort123)" 0
ok "Summen über 100 gibt es nicht" "$(echo "$T" | j "all(0<=x['p']<=101 for x in d['ev'][0]['by']) and sum(x['p'] for x in d['ev'][0]['by'])<=105")" True
cat > /tmp/nslookup <<'X'
#!/bin/sh
printf 'Server:\t\t%s\nAddress:\t%s:53\n\n' "${2:-127.0.0.1}" "${2:-127.0.0.1}"
case "$1" in
	openwrt.org) printf 'Non-authoritative answer:\nName:\topenwrt.org\nAddress: 64.226.122.113\n\nNon-authoritative answer:\nName:\topenwrt.org\nAddress: 2a03:b0c0:3:d0::1a51:c001\n' ;;
	doubleclick.net) echo "** server can't find doubleclick.net: NXDOMAIN"; exit 1 ;;
	*) printf 'Name:\t%s\nAddress: %s\n' "$1" "$(cat /tmp/ads)" ;;
esac
X
chmod +x /tmp/nslookup; echo 0.0.0.0 > /tmp/ads; L=$(nsenter -t "$R" -m sh -c 'command -v nslookup'); [ -n "$L" ] || { L=/usr/bin/nslookup; : > $L; chmod +x $L; own=1; }
nsenter -t "$R" -m mount --bind /tmp/nslookup "$L"; mkdir -p /etc/rc.d; : > /etc/rc.d/S30adblock
C=$(u check '{}'); echo "$C" > /tmp/nw/check.json; ok "Netzprüfung antwortet" "$(echo "$C" | j "sorted(x['id'] for x in d['list'])[:3]!=[] and any(x['id']=='internet' for x in d['list'])")" True
v() { python3 -c "import json,sys;print({x['id']:(x['ok'],(x['v'] or {}).get('hit')) for x in json.load(sys.stdin)['list']}.get('$1'))"; }
ok "DNS erkannt" "$(echo "$C" | v dns)$(echo "$C" | v dnsout)" "(True, None)(True, None)"; ok "Werbeblocker sperrt" "$(echo "$C" | v ads)" "(True, 2)"
echo 142.250.1.1 > /tmp/ads; sleep 11; ok "Werbung kommt durch" "$(u check '{}' | v ads)" "(False, 1)"
rm -f /etc/rc.d/S30adblock /tmp/ads; nsenter -t "$R" -m umount "$L"; [ -n "$own" ] && rm -f "$L"
echo "Arbeitszeit des Dienstes in $(awk '{print int($1)}' /proc/uptime >/dev/null; echo 5) min: $(awk '{print ($14+$15)/100" s"}' /proc/$(cat /tmp/nw/router/dienst.pid)/stat)"
ok "keine Meldungen" "$(grep -v '^$' /tmp/nw/router/wrthogd.log)" ""
echo "Flugschreiber: $bad Fehler"; bash test/up.sh stop; rm -f /tmp/fresser.sh
