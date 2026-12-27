#!/bin/bash
# Test only: known services, the log and pauses with return, against files the
# way OpenWrt writes them. Init scripts here only note what they were asked.
cd "$(dirname "$0")/.." || exit 1
rm -f /tmp/asked; H=${HOST_BUILDS:-/opt/openwrt-host}; bad=0; T=$(mktemp -d)
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: $2 statt $3"; bad=$((bad+1)); fi; }
INHALT=0 bash test/up.sh start router >/dev/null 2>&1; NS=$(pgrep -f 'ubusd -s /var/run/ubus' | head -1)
inn() { nsenter -t "$NS" -m "$@"; }; u() { inn $H/ow/bin/ubus "$@"; }
j() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)"; }
# the helper has read the log once already, so it starts again further down
inn sh -c '
	mkdir -p /var/run/adblock /var/run/banIP /var/run/ddns /etc/init.d /etc/rc.d /etc/config
	for s in adblock banip ddns; do printf "#!/bin/sh\necho $s \$* >> /tmp/asked\n" > /etc/init.d/$s; chmod +x /etc/init.d/$s; ln -sf ../init.d/$s /etc/rc.d/S30$s; done
	printf "{\"adblock_status\":\"enabled\",\"blocked_domains\":\"118 432\",\"active_feeds\":[\"adguard\",\"certpl\"],\"last_run\":\"mode: reload, 2026-12-27 04:10:07, duration: 0m 21s\"}" > /var/run/adblock/adblock.runtime.json
	printf "{\"status\":\"active (nft: ok)\",\"element_count\":\"41 207 (chains: 7)\",\"active_feeds\":[\"debl\"]}" > /var/run/banIP/banIP.runtime.json
	printf "config adblock global\n\toption adb_enabled 1\n" > /etc/config/adblock; printf "config banip global\n\toption ban_enabled 1\n" > /etc/config/banip
	printf "config service home\n\toption enabled 1\n\toption lookup_host home.example.org\n" > /etc/config/ddns; echo "auth failed" > /var/run/ddns/home.err
'
cat > "$T/logread" <<'X'
#!/bin/sh
i=0; while [ $i -lt 8 ]; do echo "Sun Dec 27 19:3$i:40 2026 daemon.notice hostapd: phy0-ap0: AP-STA-POSSIBLE-PSK-MISMATCH 9c:7b:ef:05:06:07"; i=$((i+1)); done
echo "Sun Dec 27 19:40:00 2026 kern.err kernel: [ 812.10] Out of memory: Killed process 2211 (dnsmasq) total-vm:9000kB"
echo "Sun Dec 27 19:41:00 2026 daemon.info procd: Instance adblock::instance1 s in a crash loop 6 crashes, 0 seconds since last crash"
echo "Sun Dec 27 19:42:00 2026 kern.info kernel: [ 900.1] mt7530 mdio-bus:1f lan1: Link is Down"
cat <<Y
Sun Dec 27 19:20:00 2026 user.info adblock-4.5.11-r2[501]: download of 'old_list' failed, url: https://example.org/a, rc: 8
Sun Dec 27 19:42:10 2026 user.info adblock-4.5.11-r2[777]: download of 'certpl' failed, url: https://example.org/b, rc: 4
Sun Dec 27 19:42:20 2026 user.info adblock-4.5.11-r2[777]: blocklist with overall 118 432 blocked domains loaded successfully (x)
Sun Dec 27 19:42:30 2026 user.info banIP-1.8.0-r1[801]: download for feed 'asn/1' failed
Sun Dec 27 19:42:40 2026 user.info banIP-1.8.0-r1[802]: start banIP download processes
Y
echo "Sun Dec 27 19:43:00 2026 authpriv.info dropbear[912]: Password auth succeeded for 'root' from 192.168.1.5:5511"
X
chmod +x "$T/logread"; L=$(inn sh -c 'command -v logread' || echo /sbin/logread); [ -e "$L" ] || { cp "$T/logread" "$L"; gone=1; }; inn mount --bind "$T/logread" "$L"
PID=$(cat /tmp/nw/router/dienst.pid); CMD=$(tr '\0' '\n' < /proc/$PID/cmdline | tail -1); kill "$PID"; sleep 1.5
UC=$H/uc-25.12; nsenter -t "$NS" -m -n $UC/bin/ucode -L "$UC/lib/ucode/*.so" "$PWD/files/usr/sbin/wrthogd" > "$T/log" 2>&1 & W=$!; sleep 3
R=$(u call wrthog services '{}'); echo "$R" > /tmp/nw/services.json
ok "Adblock" "$(echo "$R" | j "[d['list']['adblock'][k] for k in ('state','blocked','feeds','last','wanted','boot')]")" "['enabled', 118432, ['adguard', 'certpl'], '2026-12-27 04:10:07', True, True]"
ok "banIP" "$(echo "$R" | j "[d['list']['banip'][k] for k in ('state','blocked')]")" "['active', 41207]"
ok "DDNS mit Fehler" "$(echo "$R" | j "d['list']['ddns']['hosts']")" "[{'name': 'home.example.org', 'ago': None, 'bad': True}]"
ok "Störungen" "$(echo "$R" | j "sorted((f['id'],f['n'],f['what'][0]) for f in d['faults'])")" "[('lists', 1, 'certpl'), ('loop', 1, 'adblock'), ('memory', 1, 'dnsmasq'), ('password', 8, '9c:7b:ef:05:06:07')]"
s() { u call wrthog service "$1"; }
ok "Pause" "$(s '{"name":"adblock","act":"suspend","minutes":1}' | j "d['ok']")" True; ok "Pause gemerkt" "$(u call wrthog services '{}' | j "d['resume']['adblock']['act']")" resume
ok "nicht erlaubt" "$(s '{"name":"dropbear","act":"stop"}' | grep -c error)$(s '{"name":"adblock","act":"flush"}' | grep -c error)$(s '{"name":"../../bin/sh","act":"start"}' | grep -c error)" 111
sleep 125; ok "geht von selbst weiter" "$(inn cat /tmp/asked | tr '\n' ',')" "adblock suspend,adblock resume,"
ok "keine Meldungen" "$(cat "$T/log")" ""
echo "Dienste: $bad Fehler"; kill $W 2>/dev/null; inn umount "$L"; [ -n "$gone" ] && rm -f "$L"; rm -rf /etc/init.d/{adblock,banip,ddns} /etc/rc.d/S30{adblock,banip,ddns} /var/run/{adblock,banIP,ddns} /tmp/asked /tmp/wrthog/resume.json; bash test/up.sh stop; rm -rf "$T"
