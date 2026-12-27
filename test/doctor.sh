#!/bin/bash
# Test only: the Channel Doctor between devices with the original services of
# OpenWrt: what is published, who reads it, and one real change of a channel.
cd "$(dirname "$0")/.." || exit 1
H=${HOST_BUILDS:-/opt/openwrt-host}; bad=0
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FEHLER $1: $2 statt $3"; bad=$((bad+1)); fi; }
D=$(mktemp -d); for v in 22.03 25.12; do $H/uc-$v/bin/ucode -L "$H/uc-$v/lib/ucode/*.so" test/channels.uc $D $PWD/files/usr/share/wrthog/channels.uc 2>&1 | grep "FEHLER\|Kanalwahl:\|rror"; done; rm -rf $D
AENDERN=1 bash test/up.sh start >/dev/null 2>&1; sleep 6
in_() { n=$1; shift; nsenter -t "$(cat /tmp/nw/$n/dienst.pid)" -m "$@"; }
u() { n=$1; shift; in_ $n $H/ow/bin/ubus "$@"; }
j() { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>&1 | tail -1; }
ok "Webserver liefert die Funkdaten" "$(curl -s http://127.0.0.8/wrthog/channels.json | j "(d['id'],[(r['band'],r['ch'],r['skip']) for r in d['radios']])")" "('idoben', [(2, 1, None), (5, 36, None)])"
ok "ohne Namen von Netzen und Geräten" "$(curl -s http://127.0.0.8/wrthog/channels.json | grep -ci 'zuhause\|iphone\|nachbar')" 0
ok "40 MHz bei 2,4 GHz bleibt" "$(curl -s http://127.0.0.9/wrthog/channels.json | j "[r['skip'] for r in d['radios'] if r['band']==2]")" "['wide']"
ok "nichts im Flash" "$(in_ oben readlink /www/wrthog/channels.json)" /tmp/wrthog/channels.json
ok "Voreinstellung" "$(u oben call wrthog channels '{}' | j "(d['mode'],d['night'])")" "('suggest', '02:30')"; ok "Router ohne WLAN" "$(u router call wrthog channels '{}' | j "d['mode']") $(u router call wrthog doctor '{"look":true}' | j "d['error']")" "none no wifi"
ok "Unsinn abgelehnt" "$(u oben call wrthog doctor '{"mode":"x"}' | j "d['error']") $(u oben call wrthog doctor '{"night":"25:00"}' | j "d['error']")" "invalid invalid"
for n in oben unten; do u $n call wrthog doctor '{"look":true}' >/dev/null; sleep 4; done; ok "umgehört" "$(u unten call wrthog channels '{}' | j "(d['looking'],d['radios']['phy0-ap0']['looked']>0)")" "(False, True)"
u oben call wrthog doctor '{"mode":"night","night":"03:15"}' >/dev/null; sleep 2; ok "kennt den anderen Access Point" "$(u oben call wrthog channels '{}' | j "(d['mode'],d['night'],d['peers'],d['radios']['phy0-ap0']['radios'])")" "('night', '03:15', 2, 2)"; ok "gemerkt" "$(grep -c "channels 'night'\|night '03:15'" /tmp/nw/oben/config/wrthog)" 2
# one change with the real uci, ubus and timers: a crowded channel 1
cat > /tmp/nw/act.uc <<'X'
import * as fs from 'fs'; import * as uloop from 'uloop'; import { connect } from 'ubus'; import { cursor } from 'uci';
uloop.init(); let bus = connect(), clock = time(); system('mkdir -p /tmp/wrthog/probe');
let run = (a, cb) => { if (a[3] != 'call') { system('echo wifi >> /tmp/nw/wifi.log'); return cb(0, ''); } return cb(0, sprintf('%J', { results: [ { bssid: 'E8:00:00:00:00:01', channel: 1, mhz: 2412, signal: -45 }, { bssid: 'E8:00:00:00:00:02', channel: 1, mhz: 2412, signal: -50 }, { bssid: 'E8:00:00:00:00:03', channel: 6, mhz: 2437, signal: -48 } ] })); };
let w = { fs: { ...{ readfile: fs.readfile, writefile: fs.writefile, access: fs.access, mkdir: fs.mkdir, stat: fs.stat, unlink: () => 0, symlink: () => 0, readlink: () => '/tmp/wrthog/probe/channels.json' } }, uloop, cursor, run, bus, call: (o, m, a) => bus.call(o, m, a || {}), has: (n) => index(bus.list(), n) >= 0, parse: (s) => { try { return json(s); } catch (e) { return null; } }, list: (v) => type(v) == 'array' ? v : [], TMP: '/tmp/wrthog/probe', now: () => clock, pause: 700, id: () => 'x', peers: () => [], get: () => 0, busy: () => 50, conf: () => ({ channels: 'night', night: '02:30' }), commit: (c, n) => c.commit(n) || c.commit() };
let p = loadfile('/usr/share/wrthog/channels.uc')()(w);
p.look(() => p.act(() => p.act(() => { let l = p.table().log; print(sprintf('%J', [ length(l), l[0]?.a, l[0]?.b, l[0]?.ok ]), '\n'); uloop.end(); })));
uloop.timer(15000, () => uloop.end()); uloop.run();
X
act() { in_ oben $H/uc-25.12/bin/ucode -L "$H/uc-25.12/lib/ucode/*.so" /tmp/nw/act.uc 2>&1 | tail -1; }
in_ oben $H/ow/bin/uci set wireless.radio1.txpower=5   # somebody is in the middle of something
ok "angefangene Änderung von Hand: warten" "$(act)" "[ 0, null, null, null ]"; in_ oben sh -c 'rm -f /tmp/.uci/wireless; rm -rf /tmp/wrthog/probe'
ok "Wechsel auf Kanal 11" "$(act)" "[ 1, 1, 11, true ]"; ok "mit Ansage, 20 MHz" "$(tail -1 /tmp/nw/oben/csa.log | grep -c '2462.*"bandwidth": 20')" 1; ok "in der Konfiguration" "$(in_ oben sed -n '/radio0/,/config wifi-iface/p' /etc/config/wireless | grep -c "channel '11'")" 1
ok "Funk nicht neu gestartet" "$(ls /tmp/nw/wifi.log 2>/dev/null | wc -l)" 0
touch /tmp/nw/stur; in_ oben rm -rf /tmp/wrthog/probe; in_ oben $H/ow/bin/ubus call hostapd.phy0-ap0 get_status >/dev/null; sed -i "s/channel: 1, mhz: 2412, signal: -45/channel: 11, mhz: 2462, signal: -45/; s/channel: 1, mhz: 2412, signal: -50/channel: 11, mhz: 2462, signal: -50/" /tmp/nw/act.uc
ok "Funk gehorcht nicht: gemerkt, nichts gespeichert" "$(act) $(in_ oben grep -c "channel '1'" /etc/config/wireless)" "[ 1, 11, 1, false ] 0"
ok "keine Meldungen" "$(cat /tmp/nw/{router,unten,garten,oben}/wrthogd.log)" ""
echo "Doctor: $bad Fehler"; bash test/up.sh stop
