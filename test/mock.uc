// Test only: plays the ubus services of one OpenWrt device.
// usage: ucode mock.uc <node>     nodes: oben unten garten router
let ubus = require('ubus'), uloop = require('uloop'), fs = require('fs');
const me = ARGV[0], start = +(fs.readfile('/tmp/nw/start') || time());
uloop.init();
let c = ubus.connect();

const nodes = {
	oben:   { ip: '127.0.0.8',  host: 'AP-Flur',  model: 'Zyxel WSM20', ver: '25.12.6', mac: 'd8:ec:e5:00:08:', r: { 'phy0-ap0': [ 2412, 1, 'HE20', 17 ], 'phy1-ap0': [ 5180, 36, 'HE80', 23 ] } },
	unten:  { ip: '127.0.0.9',  host: 'AP-Wohnen', model: 'Zyxel WSM20', ver: '25.12.6', mac: 'd8:ec:e5:00:09:', r: { 'phy0-ap0': [ 2437, 6, 'HE40', 20 ], 'phy1-ap0': [ 5500, 100, 'HE80', 24 ] } },
	garten: { ip: '127.0.0.10', host: 'Garten',   model: 'TP-Link EAP225-Outdoor', ver: '23.05.6', mac: 'd8:ec:e5:00:10:', r: { 'phy0-ap0': [ 2462, 11, 'HT20', 14 ], 'phy1-ap0': [ 5500, 100, 'VHT80', 24 ] } },
	router: { ip: '127.0.0.2',  host: 'Router',   model: 'QEMU Standard PC', ver: '25.12.6', mac: 'd8:ec:e5:00:02:', r: {} }
};
const N = nodes[me], el = () => time() - start;

// the radios follow /etc/config/wireless, like the real thing
let away = 0;
const radioNo = (d) => substr(d, 3, 1);
{
	let s = '';
	for (let d, r in N.r)
		s += `config wifi-device 'radio${radioNo(d)}'\n\toption type 'mac80211'\n\toption band '${r[0] < 3000 ? '2g' : '5g'}'\n\toption channel '${r[1]}'\n\toption htmode '${r[2]}'\n\toption txpower '${r[3]}'\n\nconfig wifi-iface 'default_radio${radioNo(d)}'\n\toption device 'radio${radioNo(d)}'\n\toption mode 'ap'\n\toption ssid 'Zuhause'\n\toption encryption 'psk2'\n\toption key 'geheim-geheim'\n\n`;
	fs.writefile('/etc/config/wireless', s);
	if (me == 'oben')
		fs.writefile('/etc/config/network', `config bridge-vlan
	option device 'br-lan'
	option vlan '1'
	list ports 'wan:u*'
	list ports 'lan1:u*'

config bridge-vlan
	option device 'br-lan'
	option vlan '20'
	list ports 'wan:t'
	list ports 'lan2:u*'

`);
	else if (me == 'unten')
		fs.writefile('/etc/config/network', `config switch_vlan
	option device 'switch0'
	option vlan '1'
	option vid '20'
	option ports '0t 1 5t'

`);
}
function reload() {
	let u = require('uci').cursor();
	for (let d in keys(N.r)) {
		let c = u.get_all('wireless', 'radio' + radioNo(d)), ch = c.channel == 'auto' ? (c.band == '2g' ? 1 : 36) : +c.channel;
		N.r[d] = [ c.band == '2g' ? 2407 + ch * 5 : 5000 + ch * 5, ch, c.htmode, +(c.txpower || 20) ];
	}
	away = time() + (fs.access('/tmp/nw/kaputt') ? 9999 : 6);
}
const bssid = (n, dev) => nodes[n].mac + (dev == 'phy0-ap0' ? 'a0' : 'a1');

// mac, name, std, band, signal at each access point, megabit per second
const people = [
	[ '4e:12:34:56:78:9a', 'iPhone-von-Anna', 'he', 5, { oben: -52, unten: -74, garten: -88 }, 6 ],
	[ 'a4:83:e7:11:22:33', 'iPad', 'vht', 5, { oben: -61, unten: -66, garten: -90 }, 3 ],
	[ '5c:aa:fd:00:00:05', 'Sonos-Wohnzimmer', 'ht', 2, { oben: -78, unten: -55, garten: -80 }, 1 ],
	[ 'd8:0d:17:00:00:04', 'Trockner', 'ht', 2, { oben: -88, unten: -83, garten: -90 }, 0.01 ],
	[ '10:27:f5:00:00:07', 'Kamera-Garten', 'vht', 5, { oben: -90, unten: -82, garten: -58 }, 4 ],
	[ '84:f3:eb:00:00:08', 'ESP_00AA08', 'ht', 2, { oben: -64, unten: -70, garten: -85 }, 0.005 ]
];
const wired = [ [ '00:11:32:00:00:01', 'Synology', '127.0.0.20' ], [ '2c:f0:5d:00:00:02', 'Gaming-PC', '127.0.0.21' ] ];

function where(p) {
	// the first one walks up and down, one minute each
	if (p[0] == '4e:12:34:56:78:9a')
		return (int(el() / 40) % 2) ? 'unten' : 'oben';
	let best = null;
	for (let n, s in p[4]) if (!best || s > p[4][best]) best = n;
	return best;
}
const sig = (p, n) => (p[0] == '4e:12:34:56:78:9a' && where(p) == 'unten') ? { oben: -73, unten: -54, garten: -80 }[n] : p[4][n] + (el() % 3) - 1;

const rate = (p) => ({ ht: p[2] == 'ht', vht: p[2] == 'vht', he: p[2] == 'he', eht: false, mhz: p[3] == 5 ? 80 : 20, rate: p[2] == 'he' ? 960800 : p[2] == 'vht' ? 433300 : 72200, mcs: 7, nss: 1 });

function assoc(dev) {
	let r = [], band = dev == 'phy0-ap0' ? 2 : 5;
	for (let p in people) {
		if (p[3] != band || where(p) != me) continue;
		let e = el() + 200;
		push(r, { mac: uc(p[0]), signal: sig(p, me), signal_avg: sig(p, me), noise: -92, inactive: 20, connected_time: e * 7, thr: 0,
			rx: { packets: e * 40, bytes: int(e * p[5] * 9000), ...rate(p) },
			tx: { failed: 0, retries: e * (sig(p, me) < -80 ? 70 : 6), packets: e * 90, bytes: int(e * p[5] * 125000), ...rate(p) } });
	}
	return { results: r };
}

function pub(name, methods) {
	for (let k, m in methods) {
		let f = m;
		methods[k] = { args: { ubus_rpc_session: '', device: '', name: '', array: true, service: '', type: '', data: {}, username: '', family: 0, freq: 0, bcn_count: 0, bandwidth: 0, sec_channel_offset: 0, center_freq1: 0 }, call: (req) => { let v = f(req.args); return req.reply(v); } };
	}
	if (!c.publish(name, methods)) print('failed ', name, ' ', c.error(), '\n');
}

pub('system', {
	board: () => ({ kernel: '6.12.112', hostname: N.host, system: 'test', model: N.model, board_name: 'test', release: { distribution: 'OpenWrt', version: N.ver, target: 'ramips/mt7621' } }),
	info: () => ({ localtime: time(), uptime: 200000 + el(), load: [ me == 'garten' ? 52000 : 9000, 8000, 7000 ], memory: { total: 254504960, free: 170000000, shared: 1, buffered: 1, available: 161730560 }, root: { total: 17920, free: 16691, used: 1229, avail: 16691 } }),
	reboot: () => { system('echo reboot >> /tmp/nw/' + me + '/service.log'); return {}; }
});

const lanRoute = me == 'router' ? [] : [ { target: '0.0.0.0', mask: 0, nexthop: '127.0.0.2', source: '0.0.0.0/0' } ];
let ifs = [
	{ interface: 'loopback', up: true, l3_device: 'lo', proto: 'static', 'ipv4-address': [ { address: '127.0.0.1', mask: 8 } ], route: [] },
	{ interface: 'lan', up: true, uptime: 200000 + el(), l3_device: 'br-lan', device: 'br-lan', proto: 'static', metric: 0, 'ipv4-address': [ { address: N.ip, mask: 28 } ], 'dns-server': [ '127.0.0.2' ], route: lanRoute }
];
if (me == 'router') {
	push(ifs, { interface: 'wan', up: true, uptime: 86000, l3_device: 'lo', device: 'lo', proto: 'dhcp', metric: 10, 'ipv4-address': [ { address: '100.72.3.4', mask: 10 } ], 'dns-server': [ '1.1.1.1' ], route: [ { target: '0.0.0.0', mask: 0, nexthop: '100.64.0.1' } ] });
	push(ifs, { interface: 'wwan', up: true, uptime: 5000, l3_device: 'usb0', device: 'usb0', proto: 'dhcp', metric: 20, 'ipv4-address': [ { address: '192.168.42.17', mask: 24 } ], 'dns-server': [ '192.168.42.129' ], route: [ { target: '0.0.0.0', mask: 0, nexthop: '192.168.42.129' } ] });
}
pub('network.interface', { dump: () => ({ interface: ifs }) });
const devs0 = me == 'router' ? { eth0: { present: true, carrier: true, speed: '1000F', type: 'Network device' }, eth1: { present: true, carrier: true, speed: '1000F' }, 'br-lan': { present: true, carrier: true } } : { lan1: { present: true, carrier: true, speed: '1000F' }, lan2: { present: true, carrier: false, speed: '-1F' }, lan3: { present: true, carrier: me == 'unten', speed: me == 'unten' ? '100F' : '-1F' }, 'br-lan': { present: true, carrier: true } };
pub('network.device', { status: (a) => a.name ? { present: true, carrier: true, statistics: { rx_bytes: int((el() + 100) * 5500000 + 9000000 * (el() % 7)), tx_bytes: int((el() + 100) * 700000) } } : devs0 });

if (length(N.r)) {
	const info = (d) => d == 'phy1-sta0' ? { phy: 'phy1', ssid: 'Zuhause', bssid: bssid('unten', 'phy1-ap0'), mode: 'Client', channel: 100, frequency: 5500, signal: -61, noise: -94, htmode: 'VHT80', txpower: 24 } :
		{ phy: substr(d, 0, 4), ssid: 'Zuhause', bssid: uc(bssid(me, d)), country: 'DE', mode: 'Master', channel: N.r[d][1], center_chan1: d == 'phy0-ap0' && N.r[d][2] == 'HE40' ? 8 : N.r[d][1] + (d == 'phy1-ap0' ? 6 : 0), frequency: N.r[d][0], txpower: N.r[d][3], noise: -93, bitrate: 1000, htmode: N.r[d][2], htmodes: N.r[d][0] < 3000 ? [ 'HT20', 'HT40', 'HE20', 'HE40' ] : [ 'VHT20', 'VHT40', 'VHT80', 'HE20', 'HE40', 'HE80' ], hwmode: 'ax' };
	let devs = keys(N.r);
	if (me == 'garten') push(devs, 'phy1-sta0');
	// the old repeater has no iwinfo object, only hostapd
	if (me != 'garten')
		pub('iwinfo', {
			devices: () => ({ devices: devs }),
			info: (a) => info(a.device),
			assoclist: (a) => assoc(a.device),
			survey: (a) => { let t = el() * 1000 + 5000, b = a.device == 'phy0-ap0' ? 0.63 : 0.14, f = N.r[a.device]?.[0]; return { results: [ { mhz: 2467, noise: 0, active_time: 0, busy_time: 0 }, { mhz: f, noise: 164, active_time: t, busy_time: int(t * b) } ] }; },
			freqlist: (a) => ({ results: map(N.r[a.device][0] < 3000 ? [ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13 ] : [ 36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112 ], c => ({ band: c < 15 ? 2 : 5, channel: c, mhz: c < 15 ? 2407 + c * 5 : 5000 + c * 5, restricted: c == 13, active: c == N.r[a.device][1] })) }),
			txpowerlist: (a) => ({ results: [ { dbm: 0, mw: 1 }, { dbm: 10, mw: 10 }, { dbm: 14, mw: 25 }, { dbm: 17, mw: 50 }, { dbm: 20, mw: 100 } ] }),
			scan: (a) => ({ results: map(N.r[a.device][0] < 3000 ? [ [ 'Nachbar', 'E8:DF:70:00:00:01', 6, -55 ], [ 'Nachbar <b>zwei</b>', 'E8:DF:70:00:00:02', 6, -61 ], [ null, 'E8:DF:70:00:00:03', 7, -70 ], [ 'Zuhause', uc(bssid('oben', 'phy0-ap0')), 1, -80 ], [ 'Weit weg', 'E8:DF:70:00:00:04', 11, -90 ] ] : [], x => ({ ...(x[0] ? { ssid: x[0] } : {}), bssid: x[1], mode: 'Master', band: 2, channel: x[2], mhz: 2407 + x[2] * 5, signal: x[3], quality: 40, quality_max: 70, ht_operation: { primary_channel: x[2], secondary_channel_offset: 'no secondary', channel_width: 20 }, encryption: { enabled: true } })) })
		});
	for (let d in keys(N.r)) {
		let dev = d;
		pub('hostapd.' + dev, {
			get_status: () => ({ driver: 'nl80211', status: time() < away ? 'COUNTRY_UPDATE' : 'ENABLED', bssid: bssid(me, dev), ssid: 'Zuhause', freq: N.r[dev][0], channel: N.r[dev][1], op_class: 81, phy: substr(dev, 0, 4), airtime: { time: 100, time_busy: 30, utilization: 60 }, dfs: { cac_seconds: 60, cac_active: false, cac_seconds_left: 0 } }),
			get_clients: () => { let o = {}; for (let x in assoc(dev).results) o[lc(x.mac)] = { auth: true, assoc: true, authorized: true, ht: true, vht: x.rx.vht, he: x.rx.he, bytes: { rx: x.rx.bytes, tx: x.tx.bytes }, packets: { rx: 1, tx: 1 }, rate: { rx: x.rx.rate, tx: x.tx.rate }, signal: x.signal }; return { freq: N.r[dev][0], clients: o }; },
			del_client: () => ({}),
			switch_chan: (a) => { let f = +a.freq; if (!f || fs.access('/tmp/nw/stur')) return {}; N.r[dev] = [ f, f < 3000 ? int((f - 2407) / 5) : int((f - 5000) / 5), N.r[dev][2], N.r[dev][3] ]; system(`echo '${dev} ${sprintf('%J', a)}' >> /tmp/nw/${me}/csa.log`); return {}; }
		});
	}
	if (me != 'garten')
		pub('usteer', {
			remote_hosts: () => { let o = {}; for (let n, x in nodes) if (n != me && length(x.r)) o[x.ip] = { id: 5 }; o['127.0.0.11'] = { id: 9 }; return o; },
			local_info: () => { let o = {}; for (let d in keys(N.r)) o['hostapd.' + d] = { bssid: bssid(me, d), ssid: 'Zuhause', freq: N.r[d][0], n_assoc: length(assoc(d).results), noise: -93, load: 20 }; return o; },
			remote_info: () => { let o = { '127.0.0.11#hostapd.wlan0': { bssid: 'd8:ec:e5:00:11:a0', ssid: 'Zuhause', freq: 5240, n_assoc: 1, noise: -92, load: 9 } }; for (let n, x in nodes) if (n != me) for (let d in keys(x.r)) o[`${x.ip}#hostapd.${d}`] = { bssid: bssid(n, d), ssid: 'Zuhause', freq: x.r[d][0], n_assoc: 1, noise: -93, load: 20 }; return o; },
			get_clients: () => { let o = { '66:77:88:99:aa:bb': { '127.0.0.11#hostapd.wlan0': { connected: true, signal: -67 } } }; for (let p in people) { let r = {}, dev = p[3] == 2 ? 'phy0-ap0' : 'phy1-ap0'; for (let n in [ 'oben', 'unten', 'garten' ]) r[(n == me ? '' : nodes[n].ip + '#') + 'hostapd.' + dev] = { connected: where(p) == n, signal: sig(p, n) }; o[p[0]] = r; } return o; },
			connected_clients: () => ({}), set_config: () => ({})
		});
}

pub('luci-rpc', { getHostHints: () => { let o = {}; if (me != 'router') return { 'D8:EC:E5:00:02:01': { ipaddrs: [ '127.0.0.2' ], ip6addrs: [] } };
	for (let p in people) o[uc(p[0])] = { ipaddrs: [ '192.168.1.' + (30 + ord(p[0], 16) % 60) ], ip6addrs: [], name: p[1] }; for (let w in wired) o[uc(w[0])] = { ipaddrs: [ w[2] ], ip6addrs: [], name: w[1] }; return o; } });
if (length(N.r))
	pub('network.wireless', { status: () => { let o = {}, u = require('uci').cursor(); for (let d in keys(N.r)) { let c = u.get_all('wireless', 'radio' + radioNo(d)); o['radio' + radioNo(d)] = { up: time() >= away, pending: time() < away, config: { channel: c.channel, htmode: c.htmode, band: c.band, txpower: c.txpower }, interfaces: [ { section: 'default_radio' + radioNo(d), ifname: d, config: { mode: 'ap', ssid: 'Zuhause', network: [ 'lan' ], key: 'geheim-geheim' } } ] }; } return o; } });
pub('service', { event: (a) => { if (a.data?.package == 'wireless') reload(); system(`echo '${sprintf('%J', a)}' >> /tmp/nw/${me}/service.log`); return {}; } });
print('mock ', me, ' ready\n');
uloop.run();
