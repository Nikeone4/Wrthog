// Test only: the arithmetic and the nights of channels.uc with invented radios.
//   ucode -L ... test/channels.uc <folder for files>
let fs = require('fs'), uloop = require('uloop');
uloop.init();
const dir = ARGV[0], src = ARGV[1];
let bad = 0, n = 0;
const ok = (name, a, b) => { n++; if (sprintf('%J', a) != sprintf('%J', b)) { bad++; print('FEHLER ', name, ': ', sprintf('%J', a), ' statt ', sprintf('%J', b), '\n'); } else print('ok   ', name, '\n'); };

let clock = 1798000000, files = {}, sent = [], uci = {}, wifi = {};
clock -= clock % 86400;       // midnight UTC
const mac = (d, r) => sprintf('02:00:00:00:%02x:%02x', d, r);

// a house: every device has a 2.4 and a 5 GHz radio
function device(id, no, two, five, more) {
	let ch = { 'phy0-ap0': two, 'phy1-ap0': five }, conf = { labels: {}, channels: 'night', night: '02:30' }, me = { id, no, ch, conf, stuck: false, busy: 40, scans: 0, ...(more || {}) };
	fs.mkdir(`${dir}/${id}`);
	me.w = {
		fs: { ...{ readfile: fs.readfile, writefile: (p, s) => { files[p] = s; return fs.writefile(p, s); }, access: fs.access, unlink: () => 0, symlink: () => 0, readlink: () => `${dir}/${id}/channels.json`, mkdir: fs.mkdir, stat: () => ({ size: me.hand ? 9 : 0 }) } },
		uloop: { timer: (ms, f) => f() }, now: () => clock, pause: 1, TMP: `${dir}/${id}`, parse: (s) => { try { return json(s); } catch (e) { return null; } }, list: (v) => type(v) == 'array' ? v : v != null ? [ v ] : [],
		has: () => true, id: () => id, conf: () => conf, bus: { error: () => me.refuse ? 'no' : null }, commit: (c, x) => c.commit(x), busy: () => me.busy,
		cursor: () => ({ load: () => 1, set: (f, s, o, v) => { uci[`${id}/${s}`] = v; }, commit: () => true }),
		peers: () => map(filter(keys(wifi), x => x != id), x => ({ addr: x, id: x })), get: (addr, p, cb) => cb(me.deaf ? '' : files[`${dir}/${addr}/channels.json`] || ''),
		run: (argv, cb) => {
			if (argv[3] != 'call') { push(sent, `${id} ${join(' ', argv)}`); return cb(0, ''); }
			let dev = json(argv[6]).device, band = dev == 'phy0-ap0' ? 2 : 5, l = [];
			me.scans++;
			for (let x, d in wifi) if (x != id) push(l, { bssid: uc(mac(d.no, band)), channel: d.ch[dev], mhz: band == 2 ? 2407 + d.ch[dev] * 5 : 5000 + d.ch[dev] * 5, signal: -60, vht_operation: band == 5 ? { channel_width: 80 } : null });
			for (let x in (me.around || {})[dev] || []) push(l, { bssid: x[0], channel: x[1], mhz: band == 2 ? 2407 + x[1] * 5 : 5000 + x[1] * 5, signal: x[2] });
			cb(0, sprintf('%J', { results: l }));
		},
		call: (o, m, a) => {
			let dev = a?.device, k = substr(o, 0, 8) == 'hostapd.' ? substr(o, 8) : null;
			if (o == 'iwinfo' && m == 'devices') return { devices: [ ...keys(ch), ...(me.sta ? [ 'phy1-sta0' ] : []) ] };
			if (o == 'iwinfo' && m == 'info') return dev == 'phy1-sta0' ? { phy: 'phy1', mode: 'Client', bssid: uc(me.sta), channel: 36, frequency: 5180, htmode: 'VHT80' } : { phy: substr(dev, 0, 4), mode: 'Master', bssid: uc(mac(no, dev == 'phy0-ap0' ? 2 : 5)), channel: ch[dev], frequency: dev == 'phy0-ap0' ? 2407 + ch[dev] * 5 : 5000 + ch[dev] * 5, htmode: dev == 'phy0-ap0' ? (me.wide ? 'HE40' : 'HE20') : 'HE80' };
			if (o == 'iwinfo' && m == 'freqlist') return { results: map(dev == 'phy0-ap0' ? [ 1, 6, 11, 13 ] : [ 36, 40, 52, 100 ], c => ({ channel: c, mhz: c < 15 ? 2407 + c * 5 : 5000 + c * 5, restricted: false })) };
			if (o == 'network.wireless') return { radio0: { interfaces: [ { ifname: 'phy0-ap0' } ] }, radio1: { interfaces: [ { ifname: 'phy1-ap0' } ] } };
			if (k && m == 'get_clients') return { clients: me.wds && k == 'phy1-ap0' ? { 'aa:bb:cc:dd:ee:ff': { wds: true } } : {} };
			if (k && m == 'get_status') return { status: me.stuck ? 'DISABLED' : 'ENABLED', channel: ch[k] };
			if (k && m == 'switch_chan') { push(sent, `${id} ${k} ${a.freq}/${a.bandwidth}/${a.sec_channel_offset}/${a.center_freq1}`); if (!me.stuck && !me.refuse) ch[k] = a.freq < 3000 ? (a.freq - 2407) / 5 : (a.freq - 5000) / 5; return {}; }
			return {};
		}
	};
	wifi[id] = me;
	return me;
}
const start = (d) => { d.p = loadfile(src)()(d.w); return d; };
// one night, minute by minute, from 02:00 to 05:00 local time
let base = clock, night = 0;
{ let t = localtime(clock); base = clock - t.hour * 3600 - t.min * 60; }
function nightly() { night++; for (let m = 120; m < 300; m++) { clock = base + night * 86400 + m * 60; for (let id, d in wifi) d.p.tick(); } clock = base + night * 86400 + 43200; }
const chans = (dev) => map(sort(keys(wifi)), id => wifi[id].ch[dev]);
function fresh() { for (let id in keys(wifi)) { system([ 'rm', '-rf', `${dir}/${id}` ]); delete wifi[id]; } files = {}; sent = []; uci = {}; }

// ------------------------------------------------------------- arithmetic
let a = start(device('aaaa', 1, 1, 36));
ok('Kanal 1 und 6 stören sich nicht', a.p.cover(2, 1, 20, 6, 20), 0); ok('1 und 3 schon', a.p.cover(2, 1, 20, 3, 20) > 0.4, true);
ok('36 und 44 mit 80 MHz sind dasselbe', a.p.cover(5, 36, 80, 44, 80) == 1, true); ok('36 und 52 nicht', a.p.cover(5, 36, 80, 52, 80), 0); ok('157 liegt im Block ab 149', a.p.block(5, 157, 80), [ 735, 815 ]);
const radio = (key, ch, more) => ({ key, band: 2, ch, w: 20, own: [ key ], skip: null, opts: [ 1, 6, 11 ], heard: [], air: {}, looked: 1, ...(more || {}) });
ok('drei auf Kanal 1 verteilen sich', sort(values(a.p.plan([ radio('a', 1, { heard: [ [ 'b', 1, 20, -60 ], [ 'c', 1, 20, -60 ] ] }), radio('b', 1, { heard: [ [ 'c', 1, 20, -60 ] ] }), radio('c', 1) ]).to), (x, y) => x - y), [ 1, 6, 11 ]);
{ let l = [ radio('a', 1, { heard: [ [ 'b', 1, 20, -60 ] ] }), radio('b', 1) ]; ok('Reihenfolge egal, gleicher Plan', a.p.plan(l).to, a.p.plan([ l[1], l[0] ]).to); }
ok('kein Grund, kein Wechsel', a.p.plan([ radio('a', 1), radio('b', 6) ]).to, { a: 1, b: 6 });
ok('ein leiser Nachbar ist kein Grund', a.p.plan([ radio('a', 1, { heard: [ [ 'x', 1, 20, -88 ] ] }) ]).to, { a: 1 });
ok('zwei laute schon', a.p.plan([ radio('a', 1, { heard: [ [ 'x', 1, 20, -50 ], [ 'y', 6, 20, -50 ] ] }) ]).to, { a: 11 });
ok('fester Funk bleibt, der andere weicht aus', a.p.plan([ radio('a', 1, { skip: 'link', heard: [ [ 'b', 1, 20, -50 ] ] }), radio('b', 1) ]).to.a, 1);
{ let l = []; for (let i = 0; i < 12; i++) push(l, radio(sprintf('%02d', i), 1, { heard: map([ ...l ], x => [ x.key, 1, 20, -65 ]) })); let c = {}; for (let k, v in a.p.plan(l).to) c[`${v}`] = (c[`${v}`] || 0) + 1; ok('zwölf Geräte: gleichmäßig', sort(values(c), (x, y) => x - y), [ 4, 4, 4 ]); }
// a stranger on the network
ok('Unsinn von fremden Geräten fällt weg', [ a.p.clean(null, 'x'), a.p.clean({ api: 1, id: 'y', radios: [] }, 'x'), a.p.clean({ api: 1, id: 'x', radios: [ { dev: '../x', band: 2, ch: 1, w: 20 }, { dev: 'a', band: 9, ch: 1, w: 20 }, { dev: 'a', band: 2, ch: 999, w: 20 }, 'x', null ], up: [ 'x', 5 ] }, 'x') ], [ null, null, { id: 'x', up: [], radios: [] } ]);
{ let c = a.p.clean({ api: 1, id: 'x', radios: [ { dev: 'a', band: 2, ch: 1, w: 20, own: 'x', opts: [ 1, 3, 'a' ], heard: [ [ 1 ], [ mac(1, 1), 1, 20, -50 ], [ mac(1, 1), 1, 1e9, -50 ] ], air: { x: 1, '6': 900, '1': 40 }, looked: 'x' } ] }, 'x').radios[0]; ok('nur Gültiges bleibt', [ c.opts, length(c.heard), c.air, c.own, c.looked ], [ [ 1 ], 1, { '1': 40 }, [], 0 ]); }

// ----------------------------------------------------------------- nights
fresh();
for (let i, id in [ 'aaaa', 'bbbb', 'cccc' ]) start(device(id, i + 1, 1, 36));
nightly(); ok('erste Nacht: nur vorgemerkt', [ chans('phy0-ap0'), length(sent) ], [ [ 1, 1, 1 ], 0 ]); ok('jedes hat je Funk einmal gesucht', map([ 'aaaa', 'bbbb', 'cccc' ], x => wifi[x].scans), [ 2, 2, 2 ]);
nightly(); ok('zweite Nacht: verteilt', sort(chans('phy0-ap0'), (x, y) => x - y), [ 1, 6, 11 ]); ok('nur zwei Wechsel', length(sent), 2); ok('in der Konfiguration', length(uci), 2); ok('5 GHz bleibt, ohne Radar-Kanäle gibt es keine Wahl', chans('phy1-ap0'), [ 36, 36, 36 ]);
nightly(); nightly(); ok('danach Ruhe', length(sent), 2);
ok('Verlauf', [ wifi.bbbb.p.table().log[0].why, wifi.bbbb.p.table().log[0].ok, wifi.bbbb.p.table().log[0].after ], [ 'plan', true, 40 ]);

fresh(); for (let i, id in [ 'aaaa', 'bbbb' ]) start(device(id, i + 1, 1, 36));
nightly(); nightly(); { let moved = filter(keys(wifi), x => wifi[x].ch['phy0-ap0'] != 1); ok('einer von zweien wechselt', length(moved), 1); wifi[moved[0]].busy = 75; nightly(); ok('danach voller: zurück', chans('phy0-ap0'), [ 1, 1 ]); let k = length(sent); nightly(); nightly(); nightly(); ok('und eine Woche Ruhe an diesem Gerät', wifi[moved[0]].ch['phy0-ap0'], 1); }

fresh(); for (let i, id in [ 'aaaa', 'bbbb' ]) start(device(id, i + 1, 1, 36, { conf0: 1 })); for (let id, d in wifi) d.conf.channels = 'suggest';
nightly(); nightly(); nightly(); ok('nur vorschlagen: kein Wechsel', length(sent), 0); ok('Vorschlag ist da', length(filter(keys(wifi), x => wifi[x].p.table().radios['phy0-ap0'].to != 1)), 1);
for (let id, d in wifi) d.conf.channels = 'off'; { let k = wifi.aaaa.scans; nightly(); ok('aus: keine Suche', wifi.aaaa.scans, k); }

fresh(); for (let i, id in [ 'aaaa', 'bbbb' ]) start(device(id, i + 1, 1, 36, { stuck: true })); nightly(); nightly();
ok('Funk kommt nicht an: nichts gespeichert, neu gestartet', [ length(uci), length(filter(sent, x => index(x, 'wifi up') >= 0)) > 0 ], [ 0, true ]); { let k = length(sent); nightly(); nightly(); nightly(); ok('danach eine Woche nicht mehr versucht', length(sent), k); }
fresh(); for (let i, id in [ 'aaaa', 'bbbb' ]) start(device(id, i + 1, 1, 36, { refuse: true })); nightly(); nightly(); ok('hostapd lehnt ab: nichts gespeichert', length(uci), 0);

fresh(); start(device('aaaa', 1, 1, 36, { hand: true })); wifi.aaaa.around = { 'phy0-ap0': [ [ mac(9, 1), 1, -40 ], [ mac(9, 2), 1, -45 ] ] }; nightly(); nightly(); { let k = length(sent); wifi.aaaa.hand = false; nightly(); ok('angefangene Änderung von Hand: erst danach', [ k, length(sent) ], [ 0, 1 ]); }
// repeaters
fresh(); start(device('aaaa', 1, 1, 100)); start(device('bbbb', 2, 6, 36)); start(device('cccc', 3, 11, 36, { sta: mac(2, 5) })); wifi.bbbb.around = { 'phy1-ap0': [ [ mac(9, 1), 36, -40 ] ] };
nightly(); nightly(); ok('Repeater und sein Gegenüber bleiben', [ wifi.cccc.p.table().radios['phy1-ap0'].skip, wifi.bbbb.p.table().radios['phy1-ap0'].skip, chans('phy1-ap0') ], [ 'link', 'link', [ 100, 36, 36 ] ]);
fresh(); start(device('aaaa', 1, 1, 36, { wds: true, wide: true })); nightly(); ok('fremder Repeater und 40 MHz bei 2,4 GHz', [ wifi.aaaa.p.table().radios['phy1-ap0'].skip, wifi.aaaa.p.table().radios['phy0-ap0'].skip ], [ 'link', 'wide' ]);
// from a crowded radar channel to a free one with 80 MHz
fresh(); start(device('aaaa', 1, 1, 100)); wifi.aaaa.around = { 'phy1-ap0': [ [ mac(9, 1), 100, -40 ], [ mac(9, 2), 104, -45 ] ] }; nightly(); nightly(); ok('5 GHz mit 80 MHz', [ chans('phy1-ap0'), sent ], [ [ 36 ], [ 'aaaa phy1-ap0 5180/80/1/5210' ] ]);
// a peer that never looked around: do not guess
fresh(); start(device('aaaa', 1, 1, 36)); start(device('bbbb', 2, 1, 36)); wifi.bbbb.p.tick = () => 0; wifi.bbbb.p.think(); nightly(); nightly(); ok('ein Gerät hat noch nie gesucht: abwarten', length(sent), 0);
// the helper starts again between two nights
fresh(); for (let i, id in [ 'aaaa', 'bbbb' ]) start(device(id, i + 1, 1, 36)); nightly(); for (let id, d in wifi) { d.p.save(); start(d); } nightly(); ok('Neustart vergisst nichts', length(sent), 1);
fresh();
print('Kanalwahl: ', n, ' Prüfungen, ', bad, ' Fehler\n');
