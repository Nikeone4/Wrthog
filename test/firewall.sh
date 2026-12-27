#!/bin/bash
# Test only: rules, port forwards, routes and the way back with the real fw4,
# the real nftables and packets. "Home", "guests", "the internet" and a VPN are
# network namespaces around a router.
#   FW4=<folder with github.com/openwrt/firewall4>  bash test/firewall.sh [ucode version]
cd "$(dirname "$0")/.." || exit 1
H=${HOST_BUILDS:-/opt/openwrt-host}; V=${1:-25.12}; U=$H/uc-$V; FW4=${FW4:-/opt/openwrt-host/firewall4}; D=/tmp/fwtest
[ -f "$FW4/root/sbin/fw4" ] || { echo "firewall4 fehlt: git clone https://github.com/openwrt/firewall4 $FW4"; exit 1; }
clean() { [ -f $D/pids ] && kill $(cat $D/pids) 2>/dev/null; sleep .3; for n in fr fl fg fw fv; do ip netns del $n 2>/dev/null; done; umount -l $D/ov 2>/dev/null; rm -rf $D; }
clean; mkdir -p $D/ov; mount -t tmpfs tmpfs $D/ov; mkdir -p $D/ov/{uu,uw,eu,ew}
for n in fr fl fg fw fv; do ip netns add $n; ip -n $n link set lo up; done
# router: lan0 = home, guest0 = guests, wan0 = internet, lte0 = second line
link() { ip link add $1 netns fr type veth peer name eth0 netns $2; ip -n fr link set $1 up; ip -n $2 link set eth0 up; ip -n fr addr add $3 dev $1; ip -n $2 addr add $4 dev eth0; }
link lan0 fl 192.168.1.1/24 192.168.1.30/24; link guest0 fg 192.168.30.1/24 192.168.30.40/24; link wan0 fw 203.0.113.2/24 203.0.113.1/24; link lte0 fv 198.51.100.2/24 198.51.100.1/24
ip -n fl link set eth0 address 4e:12:34:56:78:9a; ip -n fl addr add 192.168.1.31/24 dev eth0
ip -n fl route add default via 192.168.1.1; ip -n fg route add default via 192.168.30.1
ip -n fr route add default via 203.0.113.1 dev wan0 metric 10; ip -n fr route add default via 198.51.100.1 dev lte0 metric 20
# the same address "in the internet" behind both lines, each says who it is
for n in fw fv; do ip -n $n addr add 9.9.9.9/32 dev lo; done
ip netns exec fr sh -c 'echo 1 > /proc/sys/net/ipv4/ip_forward'
srv() { ip netns exec $1 python3 -c "
import socket,sys
s=socket.socket();s.setsockopt(1,2,1);s.bind(('0.0.0.0',$2));s.listen(20)
while 1:
    c,a=s.accept();c.sendall(b'$3 '+a[0].encode());c.close()" & echo $! >> $D/pids; }
srv fl 80 heim; srv fl 445 datei; srv fg 80 gast; srv fw 443 glas; srv fv 443 lte; srv fr 22 ssh; srv fr 53 dns; srv fr 80 oberflaeche
cat > $D/mock.uc <<'X'
let u = require('ubus'), l = require('uloop'), fs = require('fs'); l.init(); let c = u.connect(), S = { ubus_rpc_session: '' };
let i = (n, d, a, m, gw, metric, p) => ({ interface: n, up: true, l3_device: d, device: d, proto: p || 'static', metric, 'ipv4-address': [ { address: a, mask: m } ], 'ipv6-address': [], 'ipv6-prefix-assignment': [], data: {}, route: gw ? [ { target: '0.0.0.0', mask: 0, nexthop: gw } ] : [] });
c.publish('network.interface', { dump: { args: S, call: (r) => r.reply({ interface: [ i('lan', 'lan0', '192.168.1.1', 24), i('guest', 'guest0', '192.168.30.1', 24), ...(fs.access('/tmp/fwtest/wan-weg') ? [] : [ i('wan', 'wan0', '203.0.113.2', 24, '203.0.113.1', 10, 'dhcp') ]), ...(fs.access('/tmp/fwtest/lte-weg') ? [] : [ i('lte', 'lte0', '198.51.100.2', 24, '198.51.100.1', 20, 'dhcp') ]) ] }) } });
c.publish('network', { reload: { args: S, call: (r) => { system('sh /tmp/fwtest/netifd.sh'); return r.reply({}); } } });
c.publish('service', { list: { args: { ...S, name: '' }, call: (r) => r.reply({}) }, get_data: { args: { ...S, name: '', instance: '', type: '' }, call: (r) => r.reply({}) } });
c.publish('system', { board: { args: S, call: (r) => r.reply({ hostname: 'Router', release: { version: '25.12.6' } }) } });
l.run();
X
# stands in for netifd, with the big ip: the one of busybox does not know proto
cp -L "$(command -v ip)" $D/ip
cat > $D/netifd.sh <<X
$D/ip route flush proto 99 2>/dev/null
for s in \$($H/ow/bin/uci -q show network | sed -n 's/^network\.\([^=]*\)=route\$/\1/p'); do
	g() { $H/ow/bin/uci -q get "network.\$s.\$1"; }
	[ "\$(g disabled)" = 1 ] || $D/ip route add \$(g type) \$(g target) \$( [ -n "\$(g gateway)" ] && echo via \$(g gateway) ) proto 99
done
X
cat > $D/in.sh <<X
mount -t overlay overlay -o lowerdir=/usr,upperdir=$D/ov/uu,workdir=$D/ov/uw /usr && mount -t overlay overlay -o lowerdir=/etc,upperdir=$D/ov/eu,workdir=$D/ov/ew /etc || exit 1
mkdir -p $D/ubus $D/wt $D/run /var/run/ubus /etc/config /etc/init.d /usr/share/nftables.d; mount --bind $D/ubus /var/run/ubus; mkdir -p /tmp/wrthog; mount --bind $D/wt /tmp/wrthog
cp -r $FW4/root/usr/share/. /usr/share/; cp $FW4/root/sbin/fw4 /usr/sbin/fw4; chmod 755 /usr/sbin/fw4; rm -f /var/run/fw4.*
mkdir -p /usr/share/wrthog; cp $PWD/files/usr/share/wrthog/* /usr/share/wrthog/
ln -sf /usr/bin/bash /usr/bin/sh   # like the ash of OpenWrt it knows pipefail
printf '#!/bin/sh\nexec $U/bin/utpl -L "$U/lib/ucode/*.so" -L "/usr/share/ucode/*.uc" "\$@"\n' > /usr/bin/utpl; chmod 755 /usr/bin/utpl
printf '#!/bin/sh\ncase \$1 in reload) [ -f $D/kaputt ] && exit 1; echo x >> $D/reloads; exec fw4 -q reload ;; *) exec fw4 \$1 ;; esac\n' > /etc/init.d/firewall
printf '#!/bin/sh\necho dhcp >> $D/reloads\n' > /etc/init.d/dnsmasq; chmod 755 /etc/init.d/*
# OpenWrt has the ip of busybox, not the big one
[ -n "\$KLEIN" ] && { rm -f /usr/sbin/ip /usr/bin/ip; printf '#!/bin/sh\nexec busybox ip "\$@"\n' > /usr/sbin/ip; chmod 755 /usr/sbin/ip; cp /usr/sbin/ip /usr/bin/ip; }
cp $FW4/root/etc/config/firewall /etc/config/firewall
cat >> /etc/config/firewall <<Y

config zone 'gast'
	option name 'guest'
	list network 'guest'
	option input 'REJECT'
	option output 'ACCEPT'
	option forward 'REJECT'

config forwarding
	option src 'guest'
	option dest 'wan'

config rule
	option name 'Alt aus LuCI'
	option src 'guest'
	option dest_port '53'
	option target 'ACCEPT'
	option mark '0x0/0x1000'
Y
sed -i "s/list   network		'wan6'/list network 'lte'/" /etc/config/firewall
printf "config interface 'lan'\n\toption proto 'static'\n\nconfig interface 'guest'\n\nconfig interface 'wan'\n\toption password 'geheim'\n\nconfig interface 'lte'\n" > /etc/config/network
printf "config dnsmasq\n\nconfig host\n\toption name 'nas'\n\toption mac '00:11:32:00:00:01'\n\toption ip '192.168.1.10'\n" > /etc/config/dhcp
printf "config wrthog 'main'\n" > /etc/config/wrthog
$H/ow/sbin/ubusd -s /var/run/ubus/ubus.sock & echo \$! >> $D/pids; sleep .3
$U/bin/ucode -L '$U/lib/ucode/*.so' $D/mock.uc & echo \$! >> $D/pids; sleep .3
mkdir -p /usr/share/rpcd/acl.d $D/www; cp $PWD/files/usr/share/rpcd/acl.d/*.json /usr/share/rpcd/acl.d/; echo '{ "unauthenticated": { "description": "x", "read": { "ubus": { "session": [ "access", "login" ] } } } }' > /usr/share/rpcd/acl.d/unauthenticated.json; cp -r $PWD/files/www/wrthog $D/www/; echo '{"app":"wrthog","api":1,"version":"0.7.4","id":"idrouter"}' > $D/www/wrthog/node.json
printf "config login 'wrthog'\n\toption username 'wrthog'\n\toption password '%s'\n\tlist read 'wrthog'\n\tlist write 'wrthog'\n\tlist write 'wrthog-firewall'\n" '\$1\$\$9kIM2qTVaYwsKkf7lMAYR1' > /etc/config/rpcd
$H/ow/sbin/rpcd -s /var/run/ubus/ubus.sock & echo \$! >> $D/pids
$H/ow/bin/uhttpd -f -h $D/www -p 192.168.1.1:8000 -k 20 -u /ubus -U /var/run/ubus/ubus.sock & echo \$! >> $D/pids
fw4 start 2>$D/fw4.log; echo \$\$ > $D/ns
while :; do [ -f $D/halt ] || { $U/bin/ucode -L '$U/lib/ucode/*.so' $PWD/files/usr/sbin/wrthogd >> $D/log 2>&1 & echo \$! > $D/dienst; echo \$! >> $D/pids; wait \$!; }; sleep .3; done
X
ip netns exec fr unshare -m bash $D/in.sh > $D/in.log 2>&1 & echo $! >> $D/pids; sleep 4
NS=$(cat $D/ns); bad=0; all=0
ok() { all=$((all+1)); if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: '$2' statt '$3'"; bad=$((bad+1)); fi; }
in_() { nsenter -t $NS -m -n "$@"; }
u() { in_ $H/ow/bin/ubus "$@"; }
j() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>&1 | tail -1; }
to() { ip netns exec $1 python3 -c "
import socket
s=socket.socket();s.settimeout(1.2)
$( [ -n "$4" ] && echo "s.bind(('$4',0))" )
try: s.connect(('$2',$3));print(s.recv(60).decode())
except Exception: print('nein')"; }
rev() { u call wrthog firewall '{}' | j "d['rev']"; }
id() { u call wrthog firewall '{}' | j "[s['id'] for s in d['sections'] if s['type']=='$1' and s['v'].get('name')=='$2'][0]"; }
ch() { u call wrthog change "{\"rev\":\"${R:-$(rev)}\",\"seconds\":${T:-60},\"ops\":[$1],\"cut\":[${C}]}"; }
yes_() { u call wrthog confirm '{}' >/dev/null; }

# only the web interface, in a browser that sits in the home network
if [ -n "$OBERFLAECHE" ]; then ip netns exec fl python3 test/lockout.py; r=$?; [ -n "$BLEIB" ] || clean; exit $r; fi
ok "Tabelle lesbar" "$(u call wrthog firewall '{}' | j "(d['can'],len([s for s in d['sections'] if s['type']=='zone']),d['lines'],d['hosts']['00:11:32:00:00:01']['ip'])")" "(True, 3, ['wan', 'lte'], '192.168.1.10')"
ok "kein Passwort in der Ausgabe" "$(u call wrthog firewall '{}' | grep -c geheim)$(u call wrthog routing '{}' | grep -c geheim)" 00
ok "vorher: Heim ins Internet" "$(to fl 9.9.9.9 443)" "glas 203.0.113.2"; ok "vorher: Gast nicht ins Heimnetz" "$(to fg 192.168.1.30 80)" nein; ok "vorher: Gast nicht auf den Router" "$(to fg 192.168.30.1 22)" nein

# a rule: guests may use one service at home
A=$(ch '{"op":"add","type":"rule","id":"new1","before":"","v":{"name":"Gast darf Webseite","src":"guest","dest":"lan","dest_ip":"192.168.1.30","dest_port":"80","proto":["tcp"],"target":"ACCEPT"}}')
ok "Regel angenommen" "$(echo "$A" | j "d['ok']")" True; ok "Gast erreicht Port 80" "$(to fg 192.168.1.30 80)" "heim 192.168.30.40"; ok "und nur den" "$(to fg 192.168.1.30 445)" nein
ok "zweite Änderung muss warten" "$(ch '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP"}}' | j "d['error']")" pending
u call wrthog takeback '{}' >/dev/null; ok "zurückgenommen" "$(to fg 192.168.1.30 80)" nein; ok "Datei wie vorher" "$(in_ grep -c 'Webseite' /etc/config/firewall)$(in_ ls /etc/wrthog-undo.json 2>/dev/null)" 0

# nobody confirms: 30 seconds
T=30; ch '{"op":"add","type":"rule","id":"new1","before":"","v":{"name":"Aus Versehen zu","src":"lan","proto":["all"],"target":"DROP"}}' >/dev/null
ok "ausgesperrt" "$(to fl 192.168.1.1 80)" nein; sleep 32; ok "nach 30 s von selbst wieder da" "$(to fl 192.168.1.1 80)" "oberflaeche 192.168.1.30"; T=60
# power cut: helper dies hard, nobody confirmed
ch '{"op":"add","type":"rule","id":"new1","before":"","v":{"name":"Aus Versehen zu","src":"lan","proto":["all"],"target":"DROP"}}' >/dev/null
ok "wieder ausgesperrt" "$(to fl 192.168.1.1 80)" nein; kill -9 $(cat $D/dienst); sleep 2.5; ok "nach dem Absturz zurück" "$(to fl 192.168.1.1 80)" "oberflaeche 192.168.1.30"

# the same while the line is down: does not look like a router, and has to go back all the same
ch '{"op":"add","type":"rule","id":"new1","before":"","v":{"name":"Aus Versehen zu","src":"lan","proto":["all"],"target":"DROP"}}' >/dev/null
ok "Teil lässt sich so lange nicht abschalten" "$(u call wrthog part '{"id":"firewall","on":false}' | j "d['error']")" pending
touch $D/wan-weg $D/lte-weg; kill -9 $(cat $D/dienst); sleep 2.5; ok "Absturz ohne Internet: trotzdem zurück" "$(to fl 192.168.1.1 80)$(in_ ls /etc/wrthog-undo.json 2>/dev/null)" "oberflaeche 192.168.1.30"
rm $D/wan-weg $D/lte-weg; kill -9 $(cat $D/dienst); sleep 2.5; ok "Leitung wieder da" "$(u call wrthog firewall '{}' | j "d['can']")" True

# order, switches, port forward, reserved address in one go
P=$(ch '{"op":"add","type":"rule","id":"new1","before":"","v":{"name":"Eins","src":"guest","dest":"lan","proto":["tcp"],"target":"ACCEPT"}},{"op":"add","type":"rule","id":"new2","before":"new1","v":{"name":"Zwei","src":"guest","dest":"lan","dest_port":"445","proto":["tcp"],"target":"REJECT"}},{"op":"add","type":"redirect","id":"new3","v":{"name":"Webseite","src":"wan","dest":"lan","src_dport":"8080","dest_ip":"192.168.1.30","dest_port":"80","proto":["tcp"],"target":"DNAT"}},{"op":"add","type":"host","id":"new4","v":{"name":"iPhone","mac":"4E:12:34:56:78:9A","ip":"192.168.1.30"}}')
ok "vier auf einmal" "$(echo "$P" | j "d['ok']")" True; yes_; ok "bestätigt" "$(u call wrthog confirm '{}' | j "d['error']")" late
ok "oben steht die engere" "$(to fg 192.168.1.30 445)/$(to fg 192.168.1.30 80)" "nein/heim 192.168.30.40"
ok "Freigabe von außen" "$(to fw 203.0.113.2 8080)" "heim 203.0.113.1"; ok "Freigabe von innen über die äußere Adresse" "$(to fg 203.0.113.2 8080)$(to fl 203.0.113.2 8080)" "neinheim 192.168.1.1"
ok "feste Adresse, dnsmasq neu geladen" "$(in_ grep -c "4E:12:34:56:78:9A" /etc/config/dhcp)$(grep -c dhcp $D/reloads)" 11
ch "{\"op\":\"move\",\"type\":\"rule\",\"id\":\"$(id rule Eins)\",\"before\":\"$(id rule Zwei)\"}" >/dev/null; yes_; ok "Reihenfolge getauscht" "$(to fg 192.168.1.30 445)" "datei 192.168.30.40"
ch "{\"op\":\"move\",\"type\":\"rule\",\"id\":\"$(id rule Eins)\",\"before\":\"\"}" >/dev/null; yes_; ok "ans Ende" "$(u call wrthog firewall '{}' | j "[s['v'].get('name') for s in d['sections'] if s['type']=='rule'][-1]")" Eins
ch "{\"op\":\"set\",\"type\":\"rule\",\"id\":\"$(id rule Eins)\",\"v\":{\"enabled\":\"0\"}},{\"op\":\"del\",\"type\":\"rule\",\"id\":\"$(id rule Zwei)\"}" >/dev/null; yes_; ok "aus und gelöscht" "$(to fg 192.168.1.30 80)" nein
ch "{\"op\":\"set\",\"type\":\"rule\",\"id\":\"$(id rule 'Alt aus LuCI')\",\"v\":{\"dest_port\":[\"53\",\"123\"]}}" >/dev/null; yes_; ok "fremde Angaben bleiben" "$(in_ grep -A8 'Alt aus LuCI' /etc/config/firewall | grep -c "mark '0x0/0x1000'\|dest_port '53'\|dest_port '123'")" 3
ok "Kernel zählt Treffer" "$(to fg 192.168.30.1 53 >/dev/null; sleep 1; u call wrthog firewall '{}' >/dev/null; sleep 15; to fg 192.168.30.1 53 >/dev/null; u call wrthog firewall '{}' | j "d['hits']['Alt aus LuCI'][0]>0")" True

# zones: a new one, guests may not reach the internet any more
ch "{\"op\":\"del\",\"type\":\"forwarding\",\"id\":\"$(u call wrthog firewall '{}' | j "[s['id'] for s in d['sections'] if s['type']=='forwarding' and s['v']['src']=='guest'][0]")\"}" >/dev/null; yes_; ok "Gast ohne Internet" "$(to fg 9.9.9.9 443)" nein
ch '{"op":"add","type":"forwarding","id":"new1","v":{"src":"guest","dest":"wan"}},{"op":"add","type":"forwarding","id":"new2","v":{"src":"lan","dest":"guest"}}' >/dev/null; yes_; ok "wieder an, Heim erreicht Gast" "$(to fg 9.9.9.9 443)/$(to fl 192.168.30.40 80)/$(to fg 192.168.1.30 80)" "glas 203.0.113.2/gast 192.168.1.30/nein"
ch "{\"op\":\"set\",\"type\":\"zone\",\"id\":\"$(id zone guest)\",\"v\":{\"input\":\"ACCEPT\"}}" >/dev/null; yes_; ok "Zone geändert" "$(to fg 192.168.30.1 22)" "ssh 192.168.30.40"

# what must not get through
no() { ok "abgelehnt: $1" "$(ch "$2" | j "(d.get('error'),d.get('what'))")" "$3"; }
no "Programm als Einbindung" '{"op":"add","type":"include","id":"new1","v":{"path":"/tmp/x"}}' "('invalid', 'type')"
no "Angabe extra" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP","extra":"-j X"}}' "('invalid', 'extra')"
no "Zeilenumbruch im Namen" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP","name":"a\nconfig include"}}' "('invalid', 'name')"
no "Anführungszeichen im Namen" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP","name":"a\" drop"}}' "('invalid', 'name')"
no "Zone gibt es nicht" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP","src":"keller"}}' "('loose', 'src')"
no "Unsinn als Adresse" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP","src":"lan","src_ip":"999.1.1.1"}}' "('invalid', 'src_ip')"
no "Port zu groß" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP","src":"lan","dest_port":"70000"}}' "('invalid', 'dest_port')"
no "Schnittstelle ändern" '{"op":"set","type":"interface","id":"lan","v":{"proto":"dhcp"}}' "('invalid', 'type')"
no "falsche Art" "{\"op\":\"del\",\"type\":\"redirect\",\"id\":\"$(id rule Eins)\"}" "('invalid', 'id')"
no "Route ohne Schnittstelle" '{"op":"add","type":"route","id":"new1","v":{"target":"10.5.0.0/16","interface":"xyz"}}' "('loose', 'interface')"
R=veraltet; no "alter Stand" '{"op":"add","type":"rule","id":"new1","v":{"target":"DROP"}}' "('changed', None)"; R=
ok "nichts davon blieb liegen" "$(in_ grep -c 'keller\|999.1\|70000\|extra' /etc/config/firewall)$(in_ ls /etc/wrthog-undo.json 2>/dev/null)$(ls $D/wt/uci | xargs -I{} cat $D/wt/uci/{} | wc -c)" 00
touch $D/kaputt; ok "Neuladen scheitert" "$(ch '{"op":"add","type":"rule","id":"new1","v":{"name":"Rest","target":"DROP","src":"guest"}}' | j "d['error']")$(in_ grep -c "'Rest'" /etc/config/firewall)" reload0; rm $D/kaputt; in_ fw4 -q reload
ok "fw4 überspringt sie: zurück" "$(ch '{"op":"add","type":"rule","id":"new1","v":{"name":"Gemischt","target":"DROP","src":"lan","src_ip":"192.168.1.5","dest_ip":"2001:db8::1","dest":"wan"}}' | j "d['error']")" check

# routes
ch '{"op":"add","type":"route","id":"new1","v":{"interface":"lan","target":"10.77.0.0/16","gateway":"192.168.1.30"}},{"op":"add","type":"route","id":"new2","v":{"interface":"lan","target":"10.88.0.0/16","type":"blackhole"}}' >/dev/null; yes_
ok "Route gilt" "$(u call wrthog path '{"dst":"10.77.1.1"}' | j "(d['dev'],d['via'])")" "('lan0', '192.168.1.30')"; ok "Ziel gesperrt" "$(u call wrthog path '{"dst":"10.88.1.1"}' | j "d['ok']")" False
ok "Routentabelle" "$(u call wrthog routing '{}' | j "sorted((r['to'],r.get('via')) for r in d['routes'] if r['to'][:2] in('10','de') and not r['v6'])")" "[('10.77.0.0/16', '192.168.1.30'), ('10.88.0.0/16', None), ('default', '198.51.100.1'), ('default', '203.0.113.1')]"

# one device over the second line
way() { u call wrthog way "{\"mac\":\"4e:12:34:56:78:9a\",\"line\":\"$1\",\"strict\":${2:-false}}"; }
ok "Weg gesetzt" "$(way lte | j "(d['ok'],d['way']['list'])")" "(True, {'4e123456789a': {'line': 'lte', 'strict': False}})"
ok "Gerät geht über die zweite Leitung" "$(to fl 9.9.9.9 443)" "lte 198.51.100.2"; ok "alle anderen nicht" "$(to fg 9.9.9.9 443)" "glas 203.0.113.2"; ok "Heimnetz und Gäste weiter erreichbar" "$(to fl 192.168.30.40 80)/$(to fl 192.168.1.1 80)" "gast 192.168.1.30/oberflaeche 192.168.1.30"
touch $D/lte-weg; ip -n fr link set lte0 down; way lte >/dev/null; u call wrthog label '{"key":"4e123456789a","name":"Handy"}' >/dev/null; kill $(cat $D/dienst); sleep 4; ok "Leitung weg: Ersatz über die andere" "$(to fl 9.9.9.9 443)" "glas 203.0.113.2"
rm $D/lte-weg; ip -n fr link set lte0 up; ip -n fr route add default via 198.51.100.1 dev lte0 metric 20; way lte true >/dev/null; ok "wieder da" "$(to fl 9.9.9.9 443)" "lte 198.51.100.2"
touch $D/lte-weg; ip -n fr link set lte0 down; kill $(cat $D/dienst); sleep 4; ok "nur diese Leitung: dann lieber gar nicht" "$(to fl 9.9.9.9 443)" nein; ok "Heimnetz geht trotzdem" "$(to fl 192.168.30.40 80)" "gast 192.168.1.30"
rm $D/lte-weg; ip -n fr link set lte0 up; ip -n fr route add default via 198.51.100.1 dev lte0 metric 20
ok "Weg aufgehoben, nichts bleibt" "$(way '' | j "d['ok']")$(to fl 9.9.9.9 443)$(ip netns exec fr nft list tables | grep -c wrthog_way)$(ip -n fr rule | grep -c 701)" "Trueglas 203.0.113.200"

# the part off: no lines of their own, no counter, but the rules stay
way lte true >/dev/null; ok "Firewall-Teil aus" "$(u call wrthog part '{"id":"firewall","on":false}' | j "d['ok']")" True; sleep 1.5
ok "alles Eigene weg, Regeln bleiben" "$(to fl 9.9.9.9 443)/$(ip netns exec fr nft list tables | grep -c 'wrthog_')/$(ip -n fr rule | grep -c 701)/$(to fw 203.0.113.2 8080)" "glas 203.0.113.2/0/0/heim 203.0.113.1"
kill $(cat $D/dienst); sleep 4; ok "auch nach einem Neustart" "$(to fl 9.9.9.9 443)/$(ip netns exec fr nft list tables | grep -c 'wrthog_')" "glas 203.0.113.2/0"
u call wrthog part '{"id":"firewall","on":true}' >/dev/null; sleep 1.5; ok "wieder an: der Weg gilt wieder" "$(to fl 9.9.9.9 443)" "lte 198.51.100.2"; way '' >/dev/null

# what was refused
ip netns exec fr nft delete table inet wrthog_watch 2>/dev/null; kill $(cat $D/dienst); sleep 4.5
for p in 23 23 445 3389; do to fw 203.0.113.2 $p >/dev/null; done; to fw 203.0.113.2 8080 >/dev/null; to fg 192.168.1.30 445 >/dev/null; to fg 192.168.30.1 53 >/dev/null; to fl 9.9.9.9 443 >/dev/null
sleep 61; F=$(u call wrthog refused '{}')
ok "abgelehnte Ports" "$(echo "$F" | j "sorted(d['ports'])")" "['tcp/23', 'tcp/3389', 'tcp/445']"; ok "Freigabe zählt nicht" "$(echo "$F" | j "list(d['sources']),d['sources']['203.0.113.1']['n']")" "['203.0.113.1'] 4"
ok "zwischen den Netzen" "$(echo "$F" | j "list(d['inner'])")" "['192.168.30.40 192.168.1.30 tcp 445']"; ok "Summe der Stunde" "$(echo "$F" | j "[sum(h[i] for h in d['hours'].values()) for i in (0,2)]")" "[4, $(echo "$F" | j "sum(x['n'] for x in d['inner'].values())")]"
ok "Zählen stört nicht" "$(to fl 9.9.9.9 443)$(to fw 203.0.113.2 8080)" "glas 203.0.113.2heim 203.0.113.1"
grep -v 'nobody confirmed' $D/log | sort | uniq -c
echo "Firewall ($V): $all Prüfungen, $bad Fehler"; [ -n "$BLEIB" ] || clean
