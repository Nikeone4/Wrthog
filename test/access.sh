#!/bin/bash
# Test only: does a paused device really lose the internet and nothing else?
# A client, a router and "the internet" as network namespaces, real nftables.
cd "$(dirname "$0")/.." || exit 1
H=${HOST_BUILDS:-/opt/openwrt-host}; U=$H/uc-25.12; bad=0
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: $2 statt $3"; bad=$((bad+1)); fi; }
INHALT=0 bash test/up.sh start router >/dev/null 2>&1; NS=$(pgrep -f 'ubusd -s /var/run/ubus' | head -1); kill "$(cat /tmp/nw/router/dienst.pid)"; sleep 1
for n in tr tc tk tw; do ip netns del $n 2>/dev/null; ip netns add $n; ip -n $n link set lo up; done
ip link add lan1 netns tr type veth peer name eth0 netns tc; ip link add lan2 netns tr type veth peer name eth0 netns tk; ip link add usb0 netns tr type veth peer name eth0 netns tw
ip -n tr link add br-lan type bridge; for i in lan1 lan2; do ip -n tr link set $i master br-lan up; done; ip -n tr link set br-lan up; ip -n tr link set usb0 up
ip -n tc link set eth0 address 4e:12:34:56:78:9a; ip -n tk link set eth0 address a4:83:e7:11:22:33
ip -n tr addr add 10.9.0.1/24 dev br-lan; ip -n tr addr add 10.8.0.1/24 dev usb0; ip -n tc addr add 10.9.0.2/24 dev eth0; ip -n tk addr add 10.9.0.3/24 dev eth0; ip -n tw addr add 10.8.0.2/24 dev eth0
for n in tc tk tw; do ip -n $n link set eth0 up; done; ip -n tc route add default via 10.9.0.1; ip -n tk route add default via 10.9.0.1; ip -n tw route add default via 10.8.0.1
ip netns exec tr sh -c 'echo 1 > /proc/sys/net/ipv4/ip_forward'
nft() { ip netns exec tr /usr/sbin/nft "$@"; }
nft -f - <<X
table inet fw4 { chain forward { type filter hook forward priority filter; policy accept; }; }
X
p() { ip netns exec "$1" busybox ping -c1 -W1 "$2" >/dev/null 2>&1 && echo ja || echo nein; }
u() { nsenter -t "$NS" -m $H/ow/bin/ubus "$@"; }
ip netns exec tr nsenter -t "$NS" -m $U/bin/ucode -L "$U/lib/ucode/*.so" "$PWD/files/usr/sbin/wrthogd" > /tmp/nw/access.log 2>&1 & W=$!; sleep 3
M=4e:12:34:56:78:9a
ok "vorher Internet" "$(p tc 10.8.0.2)" ja
R=$(u call wrthog access "{\"mac\":\"$M\",\"pause\":\"on\"}"); ok "Antwort" "$(echo "$R" | grep -c '"4e123456789a"')" 2
ok "pausiert: kein Internet" "$(p tc 10.8.0.2)" nein; ok "pausiert: Router erreichbar" "$(p tc 10.9.0.1)" ja; ok "pausiert: anderes Gerät zu Hause erreichbar" "$(p tc 10.9.0.3)" ja; ok "das andere Gerät hat Internet" "$(p tk 10.8.0.2)" ja
nft flush ruleset; ok "Firewall von außen geleert" "$(p tc 10.8.0.2)" ja; u call wrthog access "{\"mac\":\"$M\",\"pause\":\"on\"}" >/dev/null; ok "Tabelle kommt wieder" "$(p tc 10.8.0.2)" nein
nft add table inet fw4; u call wrthog label '{"key":"4e123456789a","name":"Handy","icon":"mobile","tags":"Kinder"}' >/dev/null; u call wrthog access '{}' >/dev/null; ok "neuer Name hebt die Pause nicht auf" "$(p tc 10.8.0.2)" nein
u call wrthog access "{\"mac\":\"$M\",\"pause\":\"off\"}" >/dev/null; ok "weiter: Internet" "$(p tc 10.8.0.2)" ja; ok "Tabelle ist weg, fw4 bleibt" "$(nft list tables | tr '\n' ' ')" "table inet fw4 "
F=$(date -d '-5 min' +%H:%M); T=$(date -d '+5 min' +%H:%M); L=$(date -d '+20 min' +%H:%M)
u call wrthog access "{\"mac\":\"$M\",\"bed\":\"$F-$T\"}" >/dev/null; ok "Schlafenszeit" "$(p tc 10.8.0.2)" nein
u call wrthog access "{\"mac\":\"$M\",\"bed\":\"$T-$L\"}" >/dev/null; ok "noch nicht Schlafenszeit" "$(p tc 10.8.0.2)" ja
u call wrthog access "{\"mac\":\"$M\",\"bed\":\"$F-$(date -d '-10 min' +%H:%M)\"}" >/dev/null; ok "über Mitternacht" "$(p tc 10.8.0.2)" nein
u call wrthog access "{\"mac\":\"$M,a4:83:e7:11:22:33\",\"bed\":\"off\",\"pause\":\"1\"}" >/dev/null; ok "zwei auf einmal" "$(p tc 10.8.0.2)$(p tk 10.8.0.2)" neinnein
ok "Unsinn abgelehnt" "$(u call wrthog access '{"mac":"x; reboot","pause":"on"}' | grep -c invalid)$(u call wrthog access "{\"mac\":\"$M\",\"bed\":\"25:00\"}" | grep -c invalid)" 11
sleep 122; ok "Pause läuft von selbst ab" "$(p tc 10.8.0.2)$(p tk 10.8.0.2)" jaja
ok "keine Meldungen" "$(cat /tmp/nw/access.log)" ""
echo "Pause: $bad Fehler"; kill $W 2>/dev/null; for n in tr tc tk tw; do ip netns del $n; done; bash test/up.sh stop
