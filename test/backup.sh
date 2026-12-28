#!/bin/bash
# Test only: copies of the settings with OpenWrt's own sysupgrade, rpcd and
# BusyBox in a throwaway copy of the system: what is in them, putting one back,
# and every way in which that can go wrong. "reboot" is a new boot_id here.
# Needs a copy of github.com/openwrt/openwrt (package/base-files) in HOST.
#   backup.sh [version of ucode]
V=${1:-25.12}; HOST=${HOST_BUILDS:-/opt/openwrt-host}; O=$HOST/ow; U=$HOST/uc-$V; HERE=$(cd "$(dirname "$0")/.." && pwd); B=/tmp/bktest
BF=$HOST/openwrt/package/base-files/files; [ -f $BF/sbin/sysupgrade ] || { echo "FEHLER base-files fehlt in $HOST/openwrt"; exit 1; }
rm -rf $B 2>/dev/null; mkdir -p $B/{u,w,m}
cat > $B/in.sh <<X
export PATH=/bb:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root; bad=0
ok() { if [ "\$2" = "\$3" ]; then echo "ok   \$1"; else echo "FEHLER \$1: \$2 statt \$3"; bad=\$((bad+1)); fi; }
j() { python3 -c "import json,sys;d=json.load(sys.stdin);print(\$1)" 2>&1 | tail -1; }
mkdir -p /etc/config /etc/init.d /etc/rc.d /etc/dropbear /etc/crontabs /lib/upgrade/keep.d /lib/functions /lib/apk/packages /usr/share/libubox /usr/share/rpcd/acl.d /var/run/ubus /usr/lib/rpcd /www/wrthog/extra /overlay /etc/nftables.d
cp $BF/sbin/sysupgrade /sbin/; cp $BF/lib/functions.sh /lib/; cp $BF/lib/functions/*.sh /lib/functions/; cp $BF/lib/upgrade/*.sh /lib/upgrade/ 2>/dev/null; cp $BF/lib/upgrade/keep.d/* /lib/upgrade/keep.d/; : > /usr/share/libubox/jshn.sh
rm -f /bin/sh; ln -s /bb/busybox /bin/sh; for a in tar gzip sha256sum cmp cp mv rm rmdir mkdir grep chmod sync df; do ln -sf /bb/busybox /usr/bin/\$a; done; ln -sf $O/bin/uci $O/bin/ubus $O/bin/uclient-fetch /usr/bin/
cp -r $HERE/files/usr/share/wrthog /usr/share/; cp $HERE/files/usr/share/rpcd/acl.d/*.json /tmp/unauth.json /usr/share/rpcd/acl.d/; cp $HERE/files/usr/sbin/wrthogd /usr/sbin/; echo x > /www/wrthog/core.js; echo '// mein' > /www/wrthog/extra/a.js
echo '{"app":"wrthog","api":1,"version":"x","id":"abcd1234"}' > /www/wrthog/node.json; printf '%s\n' /www/wrthog/ /usr/share/wrthog/ /usr/sbin/wrthogd /etc/wrthog-backup/ > /lib/upgrade/keep.d/wrthog
printf "DISTRIB_RELEASE='$V.1'\n" > /etc/openwrt_release; printf '#!/bin/sh\ncat /tmp/pakete\n' > /usr/bin/apk; chmod 755 /usr/bin/apk; printf 'adblock\nluci\n' > /tmp/pakete
root=\$($O/bin/uhttpd -m 'Wurzel "y" 34'); pw=\$($O/bin/uhttpd -m 'Geheim "x" 12')
printf "config login\n\toption username 'root'\n\toption password '%s'\n\tlist read '*'\n\tlist write '*'\n\nconfig login 'wrthog'\n\toption username 'wrthog'\n\toption password '%s'\n\tlist read 'wrthog'\n\tlist write 'wrthog'\n" "\$root" "\$pw" > /etc/config/rpcd
printf "config wifi-iface 'a'\n\toption ssid 'Alt'\n" > /etc/config/wireless; chmod 600 /etc/config/wireless; printf "config defaults\n" > /etc/config/firewall; printf "config wrthog 'main'\n\toption patience '30'\n" > /etc/config/wrthog
echo unberührt > "/etc/eigene datei"; echo "/etc/eigene datei" > /dev/null; echo eins > /etc/foo.conf; echo "/etc/foo.conf \$(sha256sum /etc/foo.conf | cut -d' ' -f1)" > /lib/apk/packages/foo.conffiles_static; echo gestern > /etc/bar.conf; echo /etc/bar.conf > /etc/sysupgrade.conf
for s in adblock sqm wrthog; do printf '#!/bin/sh\ncase \$1 in enable) ln -sf ../init.d/%s /etc/rc.d/S90%s ;; disable) rm -f /etc/rc.d/S90%s ;; esac\n' \$s \$s \$s > /etc/init.d/\$s; chmod 755 /etc/init.d/\$s; done; /etc/init.d/adblock enable; /etc/init.d/wrthog enable
printf '#!/bin/sh\necho x >> /tmp/reboots\n' > /sbin/reboot; chmod 755 /sbin/reboot; rm -f /bb/reboot; echo boot-0 > /tmp/bootid; mount --bind /tmp/bootid /proc/sys/kernel/random/boot_id
cat > /tmp/sys.uc <<'Y'
let u = require('ubus'), l = require('uloop'), fs = require('fs'); l.init(); let c = u.connect();
c.publish('system', { board: { args: { ubus_rpc_session: '' }, call: (r) => r.reply({ hostname: 'AP-Flur', model: 'Test', board_name: trim(fs.readfile('/tmp/board')), release: { version: '$V.1' } }) } }); l.run();
Y
echo test,a > /tmp/board
$O/sbin/ubusd -s /var/run/ubus/ubus.sock & sleep .3; $O/sbin/rpcd -s /var/run/ubus/ubus.sock & $U/bin/ucode -L "$U/lib/ucode/*.so" /tmp/sys.uc & sleep .5
up() { $U/bin/ucode -L "$U/lib/ucode/*.so" /usr/sbin/wrthogd >> /tmp/dienst.log 2>&1 & D=\$!; n=0; while ! ubus list wrthog >/dev/null 2>&1 && [ \$n -lt 50 ]; do sleep .1; n=\$((n+1)); done; }
down() { kill -9 \$D 2>/dev/null; wait \$D 2>/dev/null; sleep .2; }
N=0; starts() { down; N=\$((N+1)); echo boot-\$N > /tmp/bootid; rm -rf /tmp/.uci /tmp/wrthog; up; }
b() { ubus -t 20 call wrthog backup "\$1"; }; s() { ubus -t 20 call wrthog backups "\${1:-{\}}"; }
idle() { n=0; while [ \$n -lt 100 ]; do sleep .2; [ "\$(s | j "d['busy']")" = None ] && return; n=\$((n+1)); done; echo "FEHLER hängt"; }
reboots() { n=0; while [ ! -s /tmp/reboots ] && [ \$n -lt 60 ]; do sleep .2; n=\$((n+1)); done; wc -l < /tmp/reboots; rm -f /tmp/reboots; }
res() { n=0; while [ \$n -lt 100 ]; do r=\$(s | j "(d['result'] or {}).get('what')"); [ "\$r" != None ] && { echo \$r; return; }; sleep .2; n=\$((n+1)); done; echo haengt; }
up
ok "am Anfang nichts" "\$(s | j "(d['can'],d['stands'])")" "(True, [])"
b '{"act":"now"}' >/dev/null; idle; A=\$(s | j "d['stands'][0]['id']"); T=/etc/wrthog-backup/\$A.tgz
ok "ein Stand, alles wie jetzt" "\$(s | j "(len(d['stands']),d['stands'][0]['change'],d['stands'][0]['by'],d['stands'][0]['fits'],d['error'])")" "(1, [], 'hand', True, None)"
ok "nur für root lesbar" "\$(stat -c %a /etc/wrthog-backup /etc/wrthog-backup/* | tr '\n' ' ')" "700 600 600 "
ok "Einstellungen drin" "\$(tar -tzf \$T | grep -c '^etc/config/\(wireless\|firewall\|rpcd\|wrthog\)\$\|^etc/shadow\$\|^etc/bar.conf\$\|^www/wrthog/extra/a.js\$')" 7
ok "Wrthog selbst und alte Stände nicht" "\$(tar -tzf \$T | grep -c 'core.js\|wrthogd\|usr/share/wrthog\|wrthog-backup\|rc.d')" 0
ok "unveränderte Paketdatei nicht" "\$(tar -tzf \$T | grep -c foo.conf)" 0
ok "Rechte der Dateien bleiben" "\$(tar -tvzf \$T | grep config/wireless | cut -c1-10)" "-rw-------"
b '{"act":"now"}' >/dev/null; idle; ok "nichts geändert, kein neuer Stand" "\$(s | j "len(d['stands'])")" 1
uci set wrthog.aabbccddeeff=label; uci set wrthog.aabbccddeeff.pause=1; uci commit wrthog; uci delete wrthog.aabbccddeeff.pause; uci commit wrthog; b '{"act":"now"}' >/dev/null; idle; N1=\$(s | j "len(d['stands'])"); uci set wrthog.aabbccddeeff.pause=99; uci commit wrthog; b '{"act":"now"}' >/dev/null; idle; ok "eine Internet-Pause allein zählt nicht" "\$N1 \$(s | j "len(d['stands'])")" "2 2"
ok "falsches Passwort" "\$(b '{"act":"restore","id":'\$A',"password":"nein"}' | j "d['error']") \$(b '{"act":"open","password":"nein"}' | j "d['error']") \$(b '{"act":"restore","id":'\$A'}' | j "d['error']")" "password password invalid"
ok "ohne Eintrittskarte keine Datei" "\$(b '{"act":"piece","at":0}' | j "d['error']") \$(b '{"act":"piece","ticket":"","at":0}' | j "d['error']") \$(b '{"act":"unsinn"}' | j "d['error']")" "late late invalid"
ok "gibt es nicht" "\$(b '{"act":"restore","id":5,"password":"Wurzel \\"y\\" 34"}' | j "d['error']")" gone
echo test,b > /tmp/board; ok "anderes Gerätemodell" "\$(b '{"act":"restore","id":'\$A',"password":"Wurzel \\"y\\" 34"}' | j "d['error']") \$(s | j "d['stands'][0]['fits']")" "model False"; echo test,a > /tmp/board
echo '{}' > /etc/wrthog-undo.json; ok "offene Änderung der Firewall" "\$(b '{"act":"restore","id":'\$A',"password":"Wurzel \\"y\\" 34"}' | j "d['error']")" pending; rm /etc/wrthog-undo.json
# something changes: another name, a new file, a package file, a service, rights, a package is gone
change() { uci set wireless.a.ssid=Neu; uci commit wireless; echo zwei > /etc/foo.conf; rm -f /etc/bar.conf; echo neu > /etc/config/neu; /etc/init.d/adblock disable; /etc/init.d/sqm enable; uci -q del_list rpcd.wrthog.write=wrthog-backup; uci add_list rpcd.wrthog.write=wrthog-backup; uci commit rpcd; echo luci > /tmp/pakete; }
change; sleep 21
ok "was anders ist" "\$(s '{"id":'\$A'}' | j "[(x['change'],x['stay'],x['on'],x['off']) for x in d['stands'] if x['id']==\$A][0]")" "(['etc/bar.conf', 'etc/config/rpcd', 'etc/config/wireless', 'etc/config/wrthog'], ['etc/config/neu'], ['adblock'], ['sqm'])"
ok "fehlendes Paket" "\$(s '{"id":'\$A'}' | j "d['lack']")" "['adblock']"
R='{"act":"restore","id":'\$A',"password":"Wurzel \\"y\\" 34"}'
now() { echo "\$(uci get wireless.a.ssid) \$(cat /etc/foo.conf) \$(cat /etc/bar.conf 2>/dev/null) \$(cat /etc/config/neu) \$(ls /etc/rc.d | tr '\n' ' ')"; }
ok "zurückgespielt, Neustart" "\$(b "\$R" | j "(d.get('ok'),d.get('patience'))") \$(reboots)" "(True, 30) 1"
ok "alter Stand ist da, Neues bleibt liegen" "\$(now)" "Alt zwei gestern neu S90adblock S90wrthog "
ok "Rechte und Anmeldung von Wrthog bleiben" "\$(uci get rpcd.wrthog.write)" "wrthog wrthog-backup"
ok "vor dem Neustart zählt keine Bestätigung" "\$(b '{"act":"keep"}' | j "d['error']")" late
ok "keine Reste der Beschreibung" "\$(ls /etc/backup 2>/dev/null)" ""
starts; ok "wartet auf Rückmeldung" "\$(s | j "0<d['wait']['left']<=30")" True
ok "solange nichts anderes" "\$(b '{"act":"now"}' | j "d['error']")" busy
b '{"act":"keep"}' >/dev/null; ok "bestätigt" "\$(s | j "(d['wait'],d['result']['what'],d['restoring'])") \$(ls /etc/wrthog-restore.json 2>/dev/null)" "(None, 'kept', False) "
ok "der Stand davor ist aufgehoben" "\$(s | j "d['stands'][0]['by']")" restore
# nobody answers: exactly as before, also what only came with the copy
change; before=\$(now); b "\$R" >/dev/null; reboots >/dev/null; starts; sleep 27; ok "noch nicht" "\$(ls /tmp/reboots 2>/dev/null)" ""; sleep 4; ok "ohne Rückmeldung von selbst zurück" "\$(reboots) \$(now)" "1 \$before"
starts; ok "und sagt es" "\$(s | j "(d['result']['what'],d['result']['why'],d['wait'])")" "('back', 'silent', None)"; ok "auch die mitgebrachte Datei ist weg" "\$(ls /etc/bar.conf 2>/dev/null)" ""
# by hand
b "\$R" >/dev/null; reboots >/dev/null; starts; b '{"act":"undo"}' >/dev/null; ok "von Hand zurück" "\$(reboots) \$(now)" "1 \$before"; starts
# the plug is pulled in the middle of writing
b "\$R" >/dev/null; reboots >/dev/null; down; sed -i 's/"phase": "boot"/"phase": "write"/' /etc/wrthog-restore.json; printf 'kaputt' > /etc/config/wireless; starts; ok "Stromausfall beim Schreiben" "\$(reboots) \$(now)" "1 \$before"; starts
# starts again and again before anybody can answer
b "\$R" >/dev/null; reboots >/dev/null; starts; starts; starts; ok "startet immer wieder neu" "\$(reboots) \$(now)" "1 \$before"; starts; ok "Grund" "\$(s | j "d['result']['why']")" boots
# only the service was started again, not the device
b "\$R" >/dev/null; reboots >/dev/null; down; up; ok "nur der Dienst neu: Neustart nachholen" "\$(reboots) \$(b '{"act":"keep"}' | j "d['error']")" "1 late"; starts; b '{"act":"keep"}' >/dev/null
# a damaged copy
cp \$T /tmp/gut.tgz; head -c 300 /tmp/gut.tgz > \$T; change; before=\$(now); b "\$R" >/dev/null; ok "beschädigter Stand: alles bleibt" "\$(reboots) \$(now)" "1 \$before"; starts; ok "Grund genannt" "\$(s | j "d['result']['why']")" damaged; cp /tmp/gut.tgz \$T
# with a file: out in pieces, in again
cat > /tmp/file.py <<'Y'
import base64, json, subprocess, sys, time
def b(**a): return json.loads(subprocess.run(['ubus', '-t', '20', 'call', 'wrthog', 'backup', json.dumps(a)], capture_output=True, text=True).stdout or '{"error":"leer"}')
R = 'Wurzel "y" 34'
if sys.argv[1] == 'out':
    t = b(act='open', password=R, id=int(sys.argv[3]))['ticket']; s = b''
    while True:
        r = b(act='piece', ticket=t, at=len(s))
        if r.get('wait'): time.sleep(.2); continue
        s += base64.b64decode(r['data'])
        if len(s) >= r['size']: break
    open(sys.argv[2], 'wb').write(s); print(len(s) == r['size'])
else:
    s = open(sys.argv[2], 'rb').read(); o = b(act='open', kind='put', password=R); t = o['ticket']; at = 0
    if b(act='piece', ticket=t, at=0).get('error') != 'late': print('lesbar')
    while at < len(s):
        r = b(act='put', ticket=t, at=at, data=base64.b64encode(s[at:at + 32768]).decode())
        if not r.get('ok'): print(r['error']); sys.exit()
        at = r['at']
    r = b(act='take', ticket=t); print(r.get('error') or 'ok', b(act='take', ticket=t).get('error'))
Y
head -c 150000 /dev/urandom > /etc/config/gross; n=\$(s | j "len(d['stands'])"); ok "in Stücken heraus" "\$(python3 /tmp/file.py out /tmp/x.tgz 0) \$(tar -xzOf /tmp/x.tgz etc/config/gross | cmp - /etc/config/gross && echo gleich)" "True gleich"; rm /etc/config/gross
python3 /tmp/file.py out /tmp/y.tgz \$A >/dev/null; ok "ein bestimmter Stand" "\$(cmp /tmp/y.tgz \$T && echo gleich)" gleich
ok "wieder hinein" "\$(python3 /tmp/file.py in /tmp/x.tgz) \$(s | j "(d['stands'][0]['by'],'etc/config/gross' in d['stands'][0]['change'])")" "ok late ('file', True)"
ok "höchstens fünf Stände" "\$(s | j "len(d['stands'])<=5") \$(ls /etc/wrthog-backup | grep -vc 'tgz\|json')" "True 0"
echo Unsinn > /tmp/z; ok "keine Sicherung" "\$(python3 /tmp/file.py in /tmp/z)" "format late"; (cd / && tar -czf /tmp/z etc/config/wireless); ok "fremdes Archiv" "\$(python3 /tmp/file.py in /tmp/z)" "format late"
python3 - <<'Y'
import tarfile, io
i = tarfile.open('/tmp/y.tgz'); o = tarfile.open('/tmp/z', 'w:gz')
for m in i: o.addfile(m, i.extractfile(m))
m = tarfile.TarInfo('../../tmp/boese'); m.size = 1; o.addfile(m, io.BytesIO(b'x')); o.close()
Y
ok "Pfad nach draußen" "\$(python3 /tmp/file.py in /tmp/z) \$(ls /tmp/boese 2>/dev/null)" "ok late "
echo test,b > /tmp/board; ok "Datei eines anderen Modells" "\$(python3 /tmp/file.py in /tmp/x.tgz)" "model late"; echo test,a > /tmp/board
head -c 1200000 /dev/urandom > /etc/config/riesig; before=\$(ls /etc/wrthog-backup); b '{"act":"now"}' >/dev/null; idle; ok "zu groß: gemeldet, Altes bleibt" "\$(s | j "d['error']") \$([ "\$before" = "\$(ls /etc/wrthog-backup)" ] && echo gleich)" "big gleich"; rm /etc/config/riesig
mount -t tmpfs -o size=300k tmpfs /overlay; echo mehr >> /etc/config/neu; head -c 200000 /dev/urandom > /etc/config/gross; before=\$(ls /etc/wrthog-backup | wc -l); b '{"act":"now"}' >/dev/null; idle; ok "Flash knapp: gemeldet" "\$(s | j "d['error']") \$([ "\$before" = "\$(ls /etc/wrthog-backup | wc -l)" ] && echo gleich)" "space gleich"
# putting one back with a full flash: the check in store() is skipped when the
# stand is the same as now, and unpacking writes every file of the copy
umount /overlay; rm -f /etc/config/gross; b '{"act":"now"}' >/dev/null; idle; A2=\$(s | j "d['stands'][0]['id']"); before=\$(now); rm -f /tmp/reboots; mount -t tmpfs -o size=300k tmpfs /overlay; b '{"act":"restore","id":'\$A2',"password":"Wurzel \\"y\\" 34"}' >/dev/null; ok "zurückspielen bei vollem Speicher, Stand unverändert" "\$(res) \$(cat /tmp/reboots 2>/dev/null | wc -l) \$(now)" "not 0 \$before"
umount /overlay; head -c 2000000 /dev/zero > /etc/config/gross; b '{"act":"now"}' >/dev/null; idle; A3=\$(s | j "d['stands'][0]['id']"); mount -t tmpfs -o size=1500k tmpfs /overlay; echo mehr2 >> /etc/config/neu; before=\$(now); rm -f /tmp/reboots; b '{"act":"restore","id":'\$A3',"password":"Wurzel \\"y\\" 34"}' >/dev/null; ok "zurückspielen bei vollem Speicher, große Datei" "\$(res) \$(cat /tmp/reboots 2>/dev/null | wc -l) \$(now)" "not 0 \$before"
# the note cannot be written: the restore must not start and change nothing
umount /overlay; rm -f /etc/config/gross; b '{"act":"now"}' >/dev/null; idle; A2=\$(s | j "d['stands'][0]['id']"); mkdir /etc/wrthog-restore.json.wrthog; before=\$(now); rm -f /tmp/reboots; b '{"act":"restore","id":'\$A2',"password":"Wurzel \\"y\\" 34"}' >/dev/null; ok "Merkzettel nicht schreibbar" "\$(res) \$(cat /tmp/reboots 2>/dev/null | wc -l) \$(now)" "not 0 \$before"; rmdir /etc/wrthog-restore.json.wrthog
# the boot count itself cannot be written: the device goes back instead of starting for ever
b '{"act":"now"}' >/dev/null; idle; A4=\$(s | j "d['stands'][0]['id']"); before=\$(now); rm -f /tmp/reboots; b '{"act":"restore","id":'\$A4',"password":"Wurzel \\"y\\" 34"}' >/dev/null; reboots >/dev/null; mkdir /etc/wrthog-restore.json.wrthog; starts; ok "Zähler nicht schreibbar: geht zurück" "\$(reboots) \$(now)" "1 \$before"; rmdir /etc/wrthog-restore.json.wrthog; starts; ok "Grund" "\$(s | j "d['result']['why']")" boots
# tight memory: a small stand still goes through, a damaged one goes back byte for byte
uci set wireless.a.ssid=Neu2; uci commit wireless; b '{"act":"now"}' >/dev/null; idle; A2=\$(s | j "d['stands'][0]['id']"); uci set wireless.a.ssid=Neu3; uci commit wireless; mount -t tmpfs -o size=1500k tmpfs /overlay; cp /etc/wrthog-backup/\$A2.tgz /tmp/gut2.tgz; head -c 300 /tmp/gut2.tgz > /etc/wrthog-backup/\$A2.tgz; before=\$(now); rm -f /tmp/reboots; b '{"act":"restore","id":'\$A2',"password":"Wurzel \\"y\\" 34"}' >/dev/null; ok "Rückweg bei knappem Speicher, beschädigter Stand" "\$(reboots) \$(now)" "1 \$before"; starts; ok "Grund bei knappem Speicher" "\$(s | j "(d['result']['what'],d['result']['why'])")" "('back', 'damaged')"; cp /tmp/gut2.tgz /etc/wrthog-backup/\$A2.tgz; umount /overlay; ok "nichts bleibt im Arbeitsspeicher" "\$(ls /tmp/wrthog | grep -c backup)" 0
ok "ausgeschaltet" "\$(ubus call wrthog part '{"id":"backup","on":false}' | j "d['list']['backup']['state']") \$(b '{"act":"now"}' | j "d['error']") \$(s | j "d['can']")" "off off False"
ok "keine Meldungen außer den erwarteten" "\$(grep -v 'nobody confirmed the settings\|was interrupted\|note of the way back is not on flash' /tmp/dienst.log)" ""
echo "Sicherung (ucode $V): \$bad Fehler"; down; kill \$(jobs -p) 2>/dev/null; exit 0
X
echo '{ "unauthenticated": { "description": "x", "read": { "ubus": { "session": [ "access", "login" ] } } } }' > $B/unauth.json
unshare -m -p -f bash -c "
mount -t overlay overlay -o lowerdir=/,upperdir=$B/u,workdir=$B/w $B/m && mount -t proc proc $B/m/proc && mount --bind /dev $B/m/dev && mount -t tmpfs tmpfs $B/m/tmp
rm -rf $B/m/etc/{wrthog-backup,config,init.d,rc.d,crontabs} $B/m/www $B/m/usr/share/{rpcd,wrthog} $B/m/var/run/ubus $B/m/lib/upgrade; mkdir -p $B/m/bb; busybox --install -s $B/m/bb; ln -sf /usr/bin/busybox $B/m/bb/busybox
cp $B/in.sh $B/unauth.json $B/m/tmp/; exec chroot $B/m /bin/bash /tmp/in.sh"
