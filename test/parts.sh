#!/bin/bash
# Test only: does every device load only the parts that suit it, and does
# switching them on and off leave nothing behind?
cd "$(dirname "$0")/.." || exit 1
H=${HOST_BUILDS:-/opt/openwrt-host}; bad=0
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: $2 statt $3"; bad=$((bad+1)); fi; }
AENDERN=1 bash test/up.sh start >/dev/null 2>&1; sleep 4
u() { n=$1; shift; nsenter -t "$(cat /tmp/nw/$n/dienst.pid)" -m $H/ow/bin/ubus "$@"; }
j() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)"; }
st() { u $1 call wrthog info '{}' | j "' '.join(d['parts']['list'][k]['state'] for k in ('traffic','access','firewall','content','ui'))"; }
role() { u $1 call wrthog info '{}' | j "d['parts']['role']+' '+str(d['parts']['chosen'])"; }
p() { u router call wrthog part "$1" | j "d.get('error') or d.get('ok')"; }
ok "Router erkannt" "$(role router)" "router False"; for n in unten garten; do ok "$n ist kein Router" "$(role $n | grep -c router)" 0; done
ok "Teile auf dem Router" "$(st router)" "on on on on on"; ok "Teile auf dem Access Point" "$(st unten)" "package role role role on"
ok "Router-Teile sind auf dem Access Point nicht nutzbar" "$(u unten call wrthog access '{"mac":"4e:12:34:56:78:9a","pause":"on"}' | j "d['error']") $(u unten call wrthog content '{}' | j "d['on']") $(u unten call wrthog forget '{}' | j "d['error']")" "no router False off"
ok "auf dem Access Point nicht einschaltbar" "$(u unten call wrthog part '{"id":"access","on":true}' | j "d['error']")" role
ok "Unsinn abgelehnt" "$(p '{"id":"../x","on":true}') $(p '{"id":"ui","on":false}') $(p '{"id":"access"}')" "invalid invalid invalid"
u router call wrthog access '{"mac":"4e:12:34:56:78:9a","pause":"on"}' >/dev/null; T=$(nsenter -t "$(cat /tmp/nw/router/dienst.pid)" -m -n nft list tables | grep -c 'inet wrthog$')
ok "Pause gesetzt" "$T" 1; ok "Pausen aus" "$(p '{"id":"access","on":false}')" True; sleep 1
ok "keine Regel bleibt" "$(nft list tables | grep -c 'inet wrthog$')" 0; ok "Zustand" "$(st router)" "on off on on on"; ok "abgelehnt, solange es aus ist" "$(u router call wrthog access '{"mac":"4e:12:34:56:78:9a","pause":"on"}' | j "d['error']")" "no router"
ok "Einstellung gemerkt" "$(grep -c "list off 'access'" /tmp/nw/router/config/wrthog)" 1
ok "Pausen wieder an" "$(p '{"id":"access","on":true}')" True; sleep 1; ok "alte Pause gilt wieder" "$(nft list tables | grep -c 'inet wrthog$')" 1; ok "Einstellung aufgeräumt" "$(grep -c "off" /tmp/nw/router/config/wrthog)" 0
u router call wrthog access '{"mac":"4e:12:34:56:78:9a","pause":"off"}' >/dev/null
ok "Inhaltsanalyse aus" "$(p '{"id":"content","on":false}') $(u router call wrthog content '{}' | j "(d['on'],d['wanted'],len(d['use']))")" "True (False, False, 0)"
FREE=$(awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo); [ "$FREE" -ge 96 ] && { ok "wieder an" "$(p '{"id":"content","on":true}')" True; sleep 3; ok "zählt wieder von vorn" "$(u router call wrthog content '{}' | j "(d['on'],len(d['use'])>0)")" "(True, True)"; }
# the firewall as a part of its own
ok "Firewall nur auf dem Router" "$(u router call wrthog firewall '{}' | j "d['can'] in (True, False) and 'rev' in d") $(u unten call wrthog firewall '{}' | j "(d['can'],len(d['sections']))") $(u unten call wrthog change '{"ops":[],"rev":"x"}' | j "d['error']") $(u unten call wrthog confirm '{}' | j "d['error']")" "True (False, 0) no router late"
ok "abgewiesene Zugriffe werden gezählt" "$(nft list tables | grep -c wrthog_watch)" 1
ok "Firewall aus" "$(p '{"id":"firewall","on":false}')" True; sleep 1
ok "Zähler ist weg" "$(nft list tables | grep -c 'wrthog_watch\|wrthog_way')" 0; ok "Zustand ohne Firewall" "$(st router)" "on on off on on"
ok "ohne Firewall keine Antwort" "$(u router call wrthog firewall '{}' | j "d['can']") $(u router call wrthog refused '{}' | j "d['on']") $(u router call wrthog change '{"ops":[],"rev":"x"}' | j "d['error']")" "False False no router"
ok "Firewall wieder an" "$(p '{"id":"firewall","on":true}')" True; sleep 1; ok "zählt wieder" "$(nft list tables | grep -c wrthog_watch)" 1
# little memory
P=$(cat /tmp/nw/router/dienst.pid); p '{"id":"content","on":false}' >/dev/null; printf 'MemTotal: 120000 kB\nMemAvailable: 40000 kB\n' > /tmp/nw/mem; nsenter -t $P -m mount --bind /tmp/nw/mem /proc/meminfo
ok "zu wenig Arbeitsspeicher" "$(p '{"id":"content","on":true}') $(u router call wrthog info '{}' | j "[d['parts']['list']['content'][k] for k in ('need','have')]")" "memory [96, 39]"; nsenter -t $P -m umount /proc/meminfo
# netifyd would send its data away
nsenter -t $P -m sh -c 'echo "enable_sink = yes" > /etc/netifyd.conf'; ok "netifyd darf nichts nach außen geben" "$(p '{"id":"content","on":true}')" sink; rm -f /etc/netifyd.conf
ok "keine Meldungen" "$(cat /tmp/nw/{router,unten,garten,oben}/wrthogd.log)" ""
for n in oben router; do echo "     $n: $(awk '/VmRSS/{print $2}' /proc/$(cat /tmp/nw/$n/dienst.pid)/status) kB Arbeitsspeicher"; done
echo "Teile: $bad Fehler"; bash test/up.sh stop
