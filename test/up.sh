#!/bin/bash
# Test only: starts four simulated devices from original OpenWrt services.
#   up.sh start [nodes...]   up.sh stop
# HOST holds builds of OpenWrt's own programs for this computer: ow (current
# ubus, rpcd, uhttpd, uci, uclient-fetch), ow23 (rpcd and uhttpd of 23.05) and
# uc-23.05, uc-24.10, uc-25.12 (ucode of these versions).
HOST=${HOST_BUILDS:-/opt/openwrt-host}; P=$HOST/ow; T=$(cd "$(dirname "$0")" && pwd); F=$T/../files
unset LD_LIBRARY_PATH
stop() { for p in $(cat /tmp/nw/pids 2>/dev/null); do kill $p 2>/dev/null; done; sleep .5; for p in $(cat /tmp/nw/pids 2>/dev/null); do kill -9 $p 2>/dev/null; done; rm -f /tmp/nw/pids; }
if [ "$1" = stop ]; then stop; exit; fi
shift; stop; rm -rf /tmp/nw; mkdir -p /tmp/nw /var/run/ubus /etc/config /www /tmp/wrthog /usr/share/rpcd/acl.d; date +%s > /tmp/nw/start
declare -A IP=([oben]=127.0.0.8 [unten]=127.0.0.9 [garten]=127.0.0.10 [router]=127.0.0.2) UC=([oben]=25.12 [unten]=24.10 [garten]=23.05 [router]=25.12)
for n in ${@:-oben unten garten router}; do
	D=/tmp/nw/$n; mkdir -p $D/{ubus,config,www/wrthog/mod,tmp,backup} /etc/wrthog-backup
	cp -r $F/www/wrthog/. $D/www/wrthog/; echo "{\"app\":\"wrthog\",\"api\":1,\"version\":\"0.7.7\",\"id\":\"id$n\"}" > $D/www/wrthog/node.json
	cp $F/etc/config/wrthog $D/config/ 2>/dev/null
	RO=$($P/bin/uhttpd -m 'Wurzel "y" 34'); [ -n "$OFFEN" ] && RO='$p$root'
	PW='$1$$9kIM2qTVaYwsKkf7lMAYR1'; [ $n = unten ] && [ -n "$ANDERES" ] && PW=$($P/bin/uhttpd -m "anderes-Passwort")
	printf "config login\n\toption username 'root'\n\toption password '$RO'\n\tlist read '*'\n\tlist write '*'\n\nconfig login 'wrthog'\n\toption username 'wrthog'\n\toption password '%s'\n\tlist read 'wrthog'\n\tlist write 'wrthog'\n" "$PW" > $D/config/rpcd
	[ -n "$AENDERN" ] && [ $n != garten ] && printf "\tlist read 'wrthog-config'\n\tlist write 'wrthog-config'\n" >> $D/config/rpcd
	false && printf "config wifi-device 'radio0'\n\toption type 'mac80211'\n\toption band '2g'\n\toption channel '6'\n\toption htmode 'HE40'\n\nconfig wifi-iface 'default_radio0'\n\toption device 'radio0'\n\toption mode 'ap'\n\toption ssid 'Zuhause'\n\toption encryption 'psk2'\n\toption key 'geheim-geheim'\n" > $D/config/wireless
	R=$P/sbin/rpcd; H=$P/bin/uhttpd; [ $n = garten ] && R=$HOST/ow23/sbin/rpcd && H=$HOST/ow23/bin/uhttpd
	U=$HOST/uc-${UC[$n]}
	declare -A NAME=([oben]=AP-Flur [unten]=AP-Wohnen [garten]=Garten [router]=Router)
	cat > $D/run.sh <<E
hostname ${NAME[$n]}
mount --bind $D/ubus /var/run/ubus && mount --bind $D/config /etc/config && mount --bind $D/www /www && mount --bind $D/tmp /tmp/wrthog && mount --bind $D/backup /etc/wrthog-backup && mkdir -p /usr/share/wrthog && mount --bind $F/usr/share/wrthog /usr/share/wrthog || exit 1
$( [ $n = router ] && echo "mount --bind $T/fake-nlbw /usr/sbin/nlbw" )
$( [ $n = unten ] && echo "mount --bind $T/fake-lldpcli /usr/sbin/lldpcli" )
$( [ $n = router ] && echo "mkdir -p $D/run /var/run/netifyd /etc/netify.d; mount --bind $D/run /var/run/netifyd; printf '%s' '{\"application_tag_index\":{\"streaming-media\":9,\"messaging\":5,\"adult\":12,\"social-media\":2}}' > /etc/netify.d/netify-categories.json; : > /usr/sbin/netifyd 2>/dev/null; chmod 755 /usr/sbin/netifyd; printf \"config wrthog 'main'\n\toption content '${INHALT:-1}'\n\" > $D/config/wrthog; python3 $T/fake-netifyd.py /var/run/netifyd/netifyd.sock /tmp/nw/erwartet.json >>$D/netifyd.log 2>&1 & echo \$! >> /tmp/nw/pids" )
$P/sbin/ubusd -s /var/run/ubus/ubus.sock >>$D/ubusd.log 2>&1 & echo \$! >> /tmp/nw/pids; sleep .3
$R -s /var/run/ubus/ubus.sock >>$D/rpcd.log 2>&1 & echo \$! >> /tmp/nw/pids
$U/bin/ucode -L '$U/lib/ucode/*.so' $T/mock.uc $n >>$D/mock.log 2>&1 & echo \$! >> /tmp/nw/pids; sleep .3
$( [ -z "$OHNE_DIENST" ] && echo "$U/bin/ucode -L '$U/lib/ucode/*.so' $F/usr/sbin/wrthogd >>$D/wrthogd.log 2>&1 & echo \$! >> /tmp/nw/pids; echo \$! > $D/dienst.pid" )
$( [ $n = garten ] && echo env LD_LIBRARY_PATH=$HOST/ow23/lib:$HOST/ow/lib ) $H -f -h /www -p ${IP[$n]}:80 -u /ubus -U /var/run/ubus/ubus.sock >>$D/uhttpd.log 2>&1 & echo \$! >> /tmp/nw/pids
wait
E
	setsid unshare -m -u bash $D/run.sh >$D/run.log 2>&1 &
	echo $! >> /tmp/nw/pids
done
sleep 2.5
