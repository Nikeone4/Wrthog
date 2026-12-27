#!/bin/bash
# Test only: runs install.sh with BusyBox in a throwaway copy of the system
# that looks like OpenWrt and uses its original services.
#   installer.sh [version] [scenario...]
V=${1:-25.12.6}; B=/tmp/inst; HOST=${HOST_BUILDS:-/opt/openwrt-host}; O=$HOST/ow; U=$HOST/uc-25.12; HERE=$(cd "$(dirname "$0")/.." && pwd)
rm -rf $B 2>/dev/null; mkdir -p $B/{u,w,m,src/local}
cp -r $HERE/dist/wrthog $B/src/local/wrthog
cat > $B/in.sh <<X
export PATH=/bb:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root
mkdir -p /etc/config /www /usr/lib/rpcd /usr/lib/ucode /var/run/ubus /usr/share/libubox /etc/rc.d /etc/init.d /tmp/sysinfo /overlay /usr/share/rpcd/acl.d
cp /tmp/unauth.json /usr/share/rpcd/acl.d/unauthenticated.json
printf "DISTRIB_ID='OpenWrt'\nDISTRIB_RELEASE='$V'\n" > /etc/openwrt_release; echo 'Zyxel WSM20' > /tmp/sysinfo/model
ln -sf $O/bin/uci $O/bin/ubus $O/bin/uclient-fetch $O/bin/jshn /usr/bin/; ln -sf $O/bin/uclient-fetch /usr/bin/wget; ln -sf $O/bin/uhttpd /usr/sbin/uhttpd; ln -sf $O/sbin/rpcd /sbin/rpcd
ln -sf $O/lib/uhttpd_ubus.so /usr/lib/uhttpd_ubus.so
printf '#!/bin/sh\nexec $U/bin/ucode -L "$U/lib/ucode/*.so" "\$@"\n' > /usr/bin/ucode; chmod 755 /usr/bin/ucode
for m in fs ubus uci uloop; do ln -sf $U/lib/ucode/\$m.so /usr/lib/ucode/\$m.so; done
printf "config login\n\toption username 'root'\n\toption password 'x'\n\tlist read '*'\n\tlist write '*'\n" > /etc/config/rpcd
printf "config interface 'lan'\n\toption ipaddr '192.168.1.2'\n" > /etc/config/network
printf '#!/bin/sh\necho "[apk \$*]"; [ "\$1" = add ] && for p in "\$@"; do case \$p in ucode-mod-*) ln -sf $U/lib/ucode/\${p#ucode-mod-}.so /usr/lib/ucode/ ;; esac; done; exit 0\n' > /usr/bin/apk; chmod 755 /usr/bin/apk
case $V in 2[0-4]*) mv /usr/bin/apk /usr/bin/opkg ;; esac
# the smallest possible procd: start runs the command, stop ends it
cat > /etc/rc.common <<'Y'
#!/bin/sh
. "\$1"; f=/tmp/dienst.pid
procd_open_instance() { :; }; procd_close_instance() { :; }; procd_add_mdns() { echo "mdns \$*" >> /tmp/procd.log; }
procd_set_param() { k=\$1; shift; [ \$k = command ] && { "\$@" >/tmp/dienst.log 2>&1 & echo \$! > \$f; }; }
stop() { [ -f \$f ] && kill \$(cat \$f) 2>/dev/null; rm -f \$f; sleep 1; }
case "\$2" in start) start_service ;; stop) stop ;; restart) stop; start_service ;; enable) ln -sf ../init.d/wrthog /etc/rc.d/S95wrthog ;; disable) rm -f /etc/rc.d/S95wrthog ;; esac
Y
chmod 755 /etc/rc.common
$O/sbin/ubusd -s /var/run/ubus/ubus.sock & sleep .3; rpcd -s /var/run/ubus/ubus.sock & sleep .3
uhttpd -f -h /www -p 127.0.0.50:80 -u /ubus -U /var/run/ubus/ubus.sock & (cd /src && python3 -m http.server -b 127.0.0.51 8123 >/dev/null 2>&1) & sleep 1
S=http://127.0.0.51:8123/local/wrthog
run() { echo; echo "=== \$1"; shift; i="\$1"; shift; printf "\$i" | busybox ash "\$@" 2>&1 | sed 's/^/    /'; }
login() { python3 -c 'import json,sys;print(json.dumps({"username":"wrthog","password":sys.argv[1]}))' "\$1" > /tmp/l.json; ubus call session login "\$(cat /tmp/l.json)" 2>&1 | grep -c ubus_rpc_session; }
state() { echo "    -> Dateien \$(ls /www/wrthog 2>/dev/null | wc -l), Dienst \$(ubus list wrthog 2>/dev/null | wc -l), Login \$(uci -q get rpcd.wrthog.read), node.json \$(cat /www/wrthog/node.json 2>/dev/null)"; }
wget -q -O /tmp/wrthog.sh \$S/install.sh
run "ohne Quelle" "" /tmp/wrthog.sh; run "falsche Adresse" "" /tmp/wrthog.sh http://127.0.0.51:8123/gibtsnicht de
run "Nein gesagt" "n\n" /tmp/wrthog.sh \$S de; state
run "zu kurzes Passwort" "j\nkurz\nkurz\nn\n" /tmp/wrthog.sh \$S de; state
run "Installation, nur Lesen" "j\nGeheim \"x\" 12\nGeheim \"x\" 12\nn\nn\nj\n" /tmp/wrthog.sh \$S de; state; echo "    -> Anmeldung \$(login 'Geheim "x" 12'), falsches Passwort \$(login falschfalsch)"
cat /lib/upgrade/keep.d/wrthog | sed 's/^/    keep /'; ls -la /www/wrthog/setup /usr/sbin/wrthogd /etc/init.d/wrthog | sed 's/^/    /'; cat /tmp/dienst.log /tmp/procd.log
echo "    über http: \$(wget -q -O - http://127.0.0.50/wrthog/node.json)"
run "Update von sich selbst, mit Rechten" "y\nn\ny\ny\n" /tmp/wrthog.sh http://127.0.0.50/wrthog en; state; uci show rpcd.wrthog | sed 's/^/    /'
echo "    -> altes Passwort gilt weiter: \$(login 'Geheim "x" 12')"
echo "x" >> /src/local/wrthog/ui.js; run "veränderte Datei" "j\n" /tmp/wrthog.sh \$S de; state; cp /quelle/wrthog/ui.js /src/local/wrthog/ui.js
rm /usr/lib/ucode/uloop.so; run "fehlendes Paket" "j\nn\nj\nj\n" /tmp/wrthog.sh \$S de; state
printf 'MemTotal: 60000 kB\nMemAvailable: 9000 kB\n' > /tmp/mem; mount --bind /tmp/mem /proc/meminfo; run "wenig Speicher" "j\nn\nj\nj\n" /tmp/wrthog.sh \$S de; umount /proc/meminfo
# a router: the question about the content analysis comes, no is the default
cat > /tmp/wan.uc <<'Y'
let u = require('ubus'), l = require('uloop'); l.init(); let c = u.connect();
c.publish('network.interface.wan', { status: { args: { ubus_rpc_session: '' }, call: (r) => r.reply({ up: true }) } }); l.run();
Y
/usr/bin/ucode /tmp/wan.uc & uci set network.wan=interface; uci commit network; sleep .5; rm -f /usr/sbin/netifyd
run "jetzt ein Router" "n\n" /tmp/wrthog.sh \$S de; uci -q delete wrthog.main.role; uci commit wrthog
inhalt() { echo "    -> Inhaltsanalyse '\$(uci -q get wrthog.main.content)', Freigabe nach außen: \$(grep enable_sink /etc/netifyd.conf 2>/dev/null)"; }
run "Router, Inhaltsanalyse nein" "j\nn\nj\nj\nj\nj\n\n" /tmp/wrthog.sh \$S de; inhalt
echo 'enable_sink = yes' > /etc/netifyd.conf
run "Router, Inhaltsanalyse ja" "j\nn\nj\nj\nj\nj\nj\n" /tmp/wrthog.sh \$S de; inhalt
run "Router, bleibt an" "j\nn\nj\nj\nj\nj\n\n" /tmp/wrthog.sh \$S de; inhalt
run "Router, wieder aus" "j\nn\nj\nj\nj\nj\nn\n" /tmp/wrthog.sh \$S de; inhalt
teile() { echo "    -> Teile \$(ls /usr/share/wrthog 2>/dev/null | tr '\n' ' ')| Rolle '\$(uci -q get wrthog.main.role)', Oberfläche '\$(uci -q get wrthog.main.ui)', Zentrale '\$(uci -q get wrthog.main.central)', Firewall-Recht \$(uci -q get rpcd.wrthog.write | grep -c firewall) | \$(du -sk /www/wrthog | cut -f1) kB, core.js \$(ls /www/wrthog/core.js 2>/dev/null | wc -l)"; }
teile
run "Rolle bleibt gewählt, anderes Profil: Access Point" "p\n1\nj\nn\nj\nj\nj\n" /tmp/wrthog.sh \$S de; teile
# another device with Wrthog at home: this one can do without the interface
mkdir -p /zentrale; cp -r /quelle/wrthog /zentrale/; echo '{"app":"wrthog","api":1,"version":"$(sed -n "s/^VERSION=//p" $HERE/dist/wrthog/install.sh)","id":"abcdef0123456789","name":"Zentrale"}' > /zentrale/wrthog/node.json
ip addr replace 10.99.0.1/32 dev lo; (cd /zentrale && python3 -m http.server -b 10.99.0.1 8124 >/dev/null 2>&1) & sleep 1; Z=http://10.99.0.1:8124/wrthog
run "Access Point ohne eigene Oberfläche" "j\nn\nj\nj\nn\nj\n" /tmp/wrthog.sh \$Z de; state; teile; echo "    SCHLANK \$(grep -c "\$Z/" /www/wrthog/index.html) \$(ls /www/wrthog | tr '\n' ' ')"
run "bleibt schlank" "j\nn\nj\nj\n\n" /tmp/wrthog.sh \$Z de; teile
run "Oberfläche kommt zurück" "j\nn\nj\nj\nj\n" /tmp/wrthog.sh \$Z de; teile
printf '#!/bin/sh\necho x; echo "overlay 9000 8600 400 95%% /overlay"\n' > /bb/df.neu; mv /bb/df /bb/df.alt; mv /bb/df.neu /bb/df; chmod 755 /bb/df; rm -rf /www/wrthog
run "wenig Flash" "j\nj\nGeheim \"x\" 12\nGeheim \"x\" 12\nj\nj\n" /tmp/wrthog.sh \$S de; state; teile
printf '#!/bin/sh\necho x; echo "overlay 9000 8900 100 99%% /overlay"\n' > /bb/df
run "zu wenig Flash" "j\n" /tmp/wrthog.sh \$S de; rm /bb/df; mv /bb/df.alt /bb/df
uci -q delete wrthog.main.ui; uci -q delete wrthog.main.role; uci commit wrthog; mkdir -p /www/wrthog
run "wieder erkannt als Router" "\nn\nj\nj\nj\n\n" /tmp/wrthog.sh \$S de; teile
# --- the button in the web interface: helper and installer together
cat > /tmp/procd.uc <<'Y'
let u = require('ubus'), l = require('uloop'), fs = require('fs'); l.init(); let c = u.connect();
c.publish('service', { list: { args: { ubus_rpc_session: '' }, call: (r) => r.reply({}) }, delete: { args: { ubus_rpc_session: '', name: '' }, call: (r) => 4 },
 add: { args: { ubus_rpc_session: '', name: '', instances: {} }, call: (r) => { let i = r.args.instances.run; fs.writefile('/tmp/add.json', sprintf('%J', r.args)); system('WRTHOG_AUTO=' + i.env.WRTHOG_AUTO + " setsid sh -c '" + join(' ', i.command) + " > /tmp/auto.log 2>&1' &"); return r.reply({}); } } }); l.run();
Y
/usr/bin/ucode /tmp/procd.uc & sleep .5
j() { python3 -c "import json,sys;d=json.load(sys.stdin);print(\$1)" 2>&1 | tail -1; }
bump() { python3 - "\$1" "\$2" <<'Y'
import re,sys,os,hashlib
o='/src/local/wrthog/'; v,extra=sys.argv[1:]
for f in ('install.sh','core.js','setup/wrthogd'):
    s=open('/quelle/wrthog/'+f).read(); s=re.sub(r"(VERSION=|version: '|const VERSION = ')\d+\.\d+\.\d+",lambda m:m.group(1)+v,s)
    if f.endswith('wrthogd') and extra=='kaputt': s='exit(1);\n'+s
    open(o+f,'w').write(s)
with open(o+'SHA256SUMS','w') as h:
    for f in [l.split('  ')[1].strip() for l in open('/quelle/wrthog/SHA256SUMS')]: h.write(hashlib.sha256(open(o+f,'rb').read()).hexdigest()+'  '+f+'\n')
if extra=='summe': open(o+'ui.js','a').write('x')
Y
}
uci set wrthog.main.source=\$S; uci commit wrthog; /etc/init.d/wrthog stop; /etc/init.d/wrthog start; sleep 2; mkdir -p /www/wrthog/extra; echo '// mein' > /www/wrthog/extra/a.js
printf "    -> Kennung bleibt: "; A=\$(sed -n 's/.*"id": *"\([0-9a-f]*\)".*/\1/p' /www/wrthog/node.json); echo "\$A" | wc -c
echo; echo "=== Update per Knopf"; ist() { ubus call wrthog release '{}' | j "(d['installed'],(d['progress'] or {}).get('state'),(d['progress'] or {}).get('why'))"; }
u() { ubus call wrthog update '{"lang":"de"}' | j "d.get('error') or d.get('ok')"; }
echo "    nichts Neues: \$(u)"
bump 9.9.1 gut; echo "    neu: \$(ubus call wrthog release '{"fresh":true}' | j "d['newest']")"; sleep 1; H=\$(uci get rpcd.wrthog.password); echo "    gestartet: \$(u), noch einmal: \$(u)"; sleep 14
echo "    KNOPF \$(ist)"; echo "    KNOPF Passwort bleibt \$([ "\$H" = "\$(uci get rpcd.wrthog.password)" ] && echo ja), Rechte \$(uci get rpcd.wrthog.write), Kennung bleibt \$(grep -c "\$A" /www/wrthog/node.json), eigene Module \$(ls /www/wrthog/extra), node.json \$(grep -c 9.9.1 /www/wrthog/node.json)"
teile; bump 9.9.2 kaputt; u >/dev/null; sleep 30; echo "    KNOPF kaputt \$(ist)"; echo "    KNOPF alte Dateien wieder da \$(grep -c 9.9.1 /www/wrthog/node.json) \$(grep -c "'9.9.1'" /usr/sbin/wrthogd) \$(ls /www/wrthog/extra)"
uci set wrthog.main.ui=0; uci commit wrthog; bump 9.9.3 gut; u >/dev/null; sleep 14; echo "    KNOPF schlank \$(ist)"; teile; bump 9.9.5 summe; u >/dev/null; sleep 6; teile; echo "    KNOPF Prüfsumme \$(ist)"
cp /quelle/wrthog/SHA256SUMS /src/local/wrthog/; bump 9.9.0 gut; echo "    KNOPF ältere: \$(u)"
uci del_list rpcd.wrthog.write=wrthog-update; uci commit rpcd; bump 9.9.6 gut; echo "    KNOPF ohne Erlaubnis: \$(u)"
echo "    Reste: \$(ls -d /tmp/wrthog.* 2>/dev/null | tr '\n' ' ')"; tail -3 /tmp/dienst.log
run "entfernen" "j\n" /www/wrthog/install.sh remove de; state; ls /usr/share/rpcd/acl.d /etc/config /lib/upgrade/keep.d /etc/init.d /etc/rc.d | tr '\n' ' '
kill \$(jobs -p) 2>/dev/null; pkill -P \$\$ 2>/dev/null; exit 0
X
cat > /tmp/unauth.json <<'Y'
{ "unauthenticated": { "description": "Access controls for unauthenticated requests", "read": { "ubus": { "session": [ "access", "login" ] } } } }
Y
unshare -m -p -f bash -c "
mount -t overlay overlay -o lowerdir=/,upperdir=$B/u,workdir=$B/w $B/m && mount -t proc proc $B/m/proc && mount --bind /dev $B/m/dev && mount -t tmpfs tmpfs $B/m/tmp && rm -rf $B/m/www && mkdir -p $B/m/www $B/m/etc/config && mount -t tmpfs tmpfs $B/m/www && mount -t tmpfs tmpfs $B/m/etc/config
mkdir -p $B/m/src $B/m/bb $B/m/quelle; mount --bind $B/src $B/m/src; mount --bind $HERE/dist $B/m/quelle; cp $B/in.sh /tmp/unauth.json $B/m/tmp/; busybox --install -s $B/m/bb; rm -f $B/m/bb/{wget,uname}; ln -sf /usr/bin/busybox $B/m/bb/busybox
rm -rf $B/m/usr/share/rpcd $B/m/usr/share/wrthog $B/m/var/run/ubus $B/m/usr/sbin/wrthogd $B/m/etc/init.d/wrthog; exec chroot $B/m /bin/bash /tmp/in.sh"
