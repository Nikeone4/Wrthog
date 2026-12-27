// SPDX-License-Identifier: Apache-2.0
//
// A made-up network. It answers exactly like real devices would over ubus, so
// the rest of Wrthog does not know the difference. Three sizes show how the
// interface adapts: ?demo=voll, ?demo=aps, ?demo=solo

'use strict';

(() => {

const { h, _ } = WH, MIN = 60e3, DAY = 1440;
const known = (k) => ['voll', 'aps', 'solo'].includes(k), asked = (/[?&]demo=(\w+)/.exec(location.search) || [])[1], K = [asked, WH.keep('demo')].find(known) || 'voll';

// steady random numbers: the same place and time always give the same value
const rnd = (a, b) => { let x = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263); x = Math.imul(x ^ (x >>> 13), 1274126177); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
const wave = (a, t) => { const i = Math.floor(t), f = t - i, s = f * f * (3 - 2 * f); return rnd(a, i) * (1 - s) + rnd(a, i + 1) * s; };

// names of the example devices for everybody who does not read German
const EN = { 'Smart Home zu Home Assistant': 'Smart home to Home Assistant', 'Einfahrt ohne Internet': 'Driveway without internet', 'AP-Flur': 'AP-Hallway', 'AP-Wohnen': 'AP-Living', Garten: 'Garden', Keller: 'Basement', 'x86/64 (virtuelle Maschine)': 'x86/64 (virtual machine)', 'Anbieter-Router': 'ISP-Router', Glasfaser: 'Fibre', '5G-Ersatz': '5G backup', Zuhause: 'Home', 'Annas-iPhone': 'iPhone-Anna', 'Schul-Laptop': 'School-Laptop', 'Sonos-Wohnzimmer': 'Sonos-Livingroom', 'Sonos-Kueche': 'Sonos-Kitchen', Trockner: 'Dryer', Waschmaschine: 'Washer', 'Drucker-HP': 'HP-Printer', 'Kamera-Einfahrt': 'Camera-Driveway', 'Kamera-Garten': 'Camera-Garden', Saugroboter: 'Vacuum', 'Shelly-Heizraum': 'Shelly-Boiler', 'Shelly-Flur': 'Shelly-Hallway', 'WLED-Regal': 'WLED-Shelf', Wechselrichter: 'Solar-Inverter', 'ESP-Gewaechshaus': 'ESP-Greenhouse', 'Thermostat-Bad': 'Thermostat-Bath', Fernseher: 'TV', 'Zuhause-IoT': 'Home-IoT', 'Gäste': 'Guests', gast: 'guest', 'Lisas-Handy': 'Phone-Lisa', Kinder: 'Kids', Arbeit: 'Work', 'Fernseher Wohnzimmer': 'Living room TV' };
const named = (s) => (WH.code !== 'de' && EN[s]) || s;

// ------------------------------------------------------------------- places
// signal at 5 GHz for every room, seen from: oben, unten, garten, keller

const ROOM = { wohn: [-72, -47, -80, -79], kueche: [-73, -56, -76, -82], schlaf: [-49, -70, -90, -92], kind: [-55, -73, -88, -93], bad: [-60, -76, -91, -93], buero: [-52, -67, -85, -91], terrasse: [-84, -69, -51, -92], einfahrt: [-83, -71, -74, -90], keller: [-90, -74, -92, -48], garage: [-88, -80, -62, -85] };

const MACS = 'd8:ec:e5:00:0', dev = (key, n, host, model, version, radios, ports, more) => Object.assign({ key, id: 'demo-' + key, addr: '192.168.1.' + n, host: named(host), model: named(model), version, mac: MACS + n + ':', radios, ports }, more);

const ALL = [
	dev('router', 1, 'Router', 'x86/64 (virtuelle Maschine)', '25.12.6', {}, { wan: 2500, lan1: 1000, lan2: 1000, lan3: 1000, lan4: 0 }, { router: true, load: 4, ram: 21 }),
	dev('oben', 2, 'AP-Flur', 'Zyxel WSM20', '25.12.6', { 'phy0-ap0': [2, 1, 20, 'HE20', 17], 'phy1-ap0': [5, 36, 80, 'HE80', 23] }, { wan: 1000, lan1: 0, lan2: 1000, lan3: 0 }, { col: 0, load: 9, ram: 37 }),
	dev('unten', 3, 'AP-Wohnen', 'Zyxel WSM20', '25.12.6', { 'phy0-ap0': [2, 11, 40, 'HE40', 20], 'phy1-ap0': [5, 100, 80, 'HE80', 24] }, { wan: 1000, lan1: 1000, lan2: 100, lan3: 0 }, { col: 1, load: 14, ram: 39 }),
	dev('garten', 4, 'Garten', 'TP-Link EAP225-Outdoor', '24.10.4', { 'phy0-ap0': [2, 6, 20, 'HT20', 14], 'phy1-ap0': [5, 100, 80, 'VHT80', 24] }, { lan1: 0 }, { col: 2, load: 38, ram: 52, uplink: 'unten' }),
	dev('keller', 5, 'Keller', 'Cudy WR3000', '25.12.6', { 'phy0-ap0': [2, 6, 20, 'HE20', 17], 'phy1-ap0': [5, 48, 80, 'HE80', 23] }, {}, { col: 3, silent: true })
];

const devs = K === 'solo' ? ALL.slice(1, 2) : K === 'aps' ? [Object.assign(ALL[0], { host: named('Anbieter-Router'), silent: true, foreign: true }), ALL[1], ALL[2]] : ALL;
const byKey = (k) => devs.find((d) => d.key === k), aps = devs.filter((d) => d.col !== undefined), helper = K !== 'solo';

// the whole network has three VLANs, each with its own Wi-Fi
const WIFI = { 'phy0-ap0': ['Zuhause', 'lan', 'a0'], 'phy1-ap0': ['Zuhause', 'lan', 'a1'], 'phy0-ap1': ['Zuhause-IoT', 'iot', 'a2'], 'phy1-ap1': ['Gäste', 'gast', 'a3'] }, VLAN = { lan: [1, '192.168.1.'], iot: [20, '192.168.20.'], gast: [30, '192.168.30.'] };

if (K === 'voll') aps.forEach((d) => { d.radios['phy0-ap1'] = d.radios['phy0-ap0']; d.radios['phy1-ap1'] = d.radios['phy1-ap0']; });

const ssidOf = (r) => named(WIFI[r][0]), radioFor = (p) => p.net === 'iot' ? 'phy0-ap1' : p.net === 'gast' ? 'phy1-ap1' : p.band === 2 ? 'phy0-ap0' : 'phy1-ap0';
const now0 = Date.now(), entry = K === 'solo' || K === 'aps' ? devs.find((d) => d.key === 'oben') : byKey('oben');

// ------------------------------------------------------------------- people
// [hour, room] - nobody at home without a room

const DAYS = {
	anna: [[0, 'schlaf'], [6.5, 'bad'], [6.9, 'kueche'], [7.6, ''], [16.2, 'kueche'], [17.4, 'terrasse'], [18.1, 'kueche'], [19.2, 'wohn'], [22.3, 'bad'], [22.6, 'schlaf']],
	ben: [[0, 'schlaf'], [6.2, 'bad'], [6.5, 'kueche'], [6.9, 'buero'], [9.5, 'kueche'], [9.8, 'buero'], [12.1, 'kueche'], [12.9, 'buero'], [15.2, 'garage'], [15.9, 'buero'], [17.3, 'wohn'], [18, 'kueche'], [18.7, 'terrasse'], [19.4, 'wohn'], [23.1, 'bad'], [23.4, 'schlaf']],
	kind: [[0, 'kind'], [6.8, 'bad'], [7.1, 'kueche'], [7.5, ''], [13.4, 'kueche'], [14, 'kind'], [16.5, 'terrasse'], [17.2, 'kind'], [18.2, 'kueche'], [18.8, 'kind']]
};

const netFor = (p) => K !== 'voll' ? 'lan' : p[0] === 'Lisas-Handy' ? 'gast' : p[5] === 'iot' && p[3] === 2 ? 'iot' : 'lan';

// name, mac, wifi generation, band, place, traffic, icon-friendly label
const P = [
	['Annas-iPhone', '4e:12:34:56:78:9a', 6, 5, 'anna', 'phone'], ['Pixel-9', 'fe:0a:11:22:33:44', 7, 5, 'ben', 'phone'], ['Galaxy-A54', '8a:55:21:09:4c:11', 6, 5, 'kind', 'phone', 1],
	['iPad', 'a4:83:e7:11:22:33', 5, 5, 'wohn', 'tablet'], ['MacBook', '3c:22:fb:10:20:30', 6, 5, 'buero', 'work'], ['Schul-Laptop', '70:1a:b8:41:52:63', 6, 5, 'kind', 'school'],
	['Sonos-Wohnzimmer', '5c:aa:fd:00:00:05', 4, 2, 'wohn', 'music'], ['Sonos-Kueche', '5c:aa:fd:00:00:06', 4, 2, 'kueche', 'music'], ['Nintendo-Switch', '98:41:5c:02:03:04', 5, 5, 'kind', 'games'],
	['Trockner', 'd8:0d:17:00:00:04', 4, 2, 'garage', 'iot'], ['Waschmaschine', 'd8:0d:17:00:00:09', 4, 2, 'keller', 'iot'], ['Drucker-HP', '9c:7b:ef:05:06:07', 5, 2, 'buero', 'iot'],
	['Kamera-Einfahrt', '10:27:f5:00:00:07', 5, 5, 'einfahrt', 'cam'], ['Kamera-Garten', '10:27:f5:00:00:08', 5, 5, 'terrasse', 'cam'], ['Bambu-P1S', '64:e8:33:0a:0b:0c', 4, 2, 'buero', 'iot'],
	['Saugroboter', '50:ec:50:01:02:03', 4, 2, 'wohn', 'iot'], ['Shelly-Heizraum', '84:f3:eb:00:00:08', 4, 2, 'keller', 'iot'], ['Shelly-Flur', '84:f3:eb:00:00:09', 4, 2, 'kueche', 'iot'],
	['WLED-Regal', 'ec:fa:bc:00:00:11', 4, 2, 'wohn', 'iot'], ['Wechselrichter', '30:83:98:00:00:12', 4, 2, 'garage', 'iot'], ['ESP-Gewaechshaus', '24:0a:c4:00:00:13', 4, 2, 'terrasse', 'iot'], ['Thermostat-Bad', '00:1a:22:00:00:14', 4, 2, 'bad', 'iot'], ['Lisas-Handy', 'da:33:41:7c:90:15', 6, 5, 'wohn', 'phone']
].map((p, n) => ({ n, name: named(p[0]), mac: p[1], std: p[2], band: p[3], place: p[4], use: p[5], stubborn: p[6], ip: VLAN[netFor(p)][1] + (30 + n), net: netFor(p), ap: null, tx: 1e8 * rnd(n, 1), rx: 2e7 * rnd(n, 2), sent: 1e5, again: 1e4, d: 0, u: 0, s: null, hist: {} }))
	.filter((p) => K === 'voll' || p.n < (K === 'solo' ? 9 : 22));

const WIRED = [['NAS', '00:11:32:00:00:01', 'router', 'lan3', '192.168.1.10'], ['Home-Assistant', '02:42:ac:00:00:02', 'router', 'lan3', '192.168.1.11'], ['Gaming-PC', '2c:f0:5d:00:00:02', 'oben', 'lan2', '192.168.1.12'], ['Fernseher', '04:5d:4b:00:00:03', 'unten', 'lan1', '192.168.1.13'], ['Hue-Bridge', '00:17:88:00:00:04', 'unten', 'lan2', K === 'voll' ? '192.168.20.14' : '192.168.1.14']];

const kids = { name: '', icon: '', tags: named('Kinder') }, LABELS = K === 'voll' ? { w_wan: { name: named('Glasfaser') }, w_wwan: { name: named('5G-Ersatz') }, '8a5521094c11': kids, '701ab8415263': kids, '98415c020304': kids, '3c22fb102030': { name: '', icon: '', tags: named('Arbeit') } } : {};

const hourOf = (slot) => { const d = new Date(slot * MIN); return d.getHours() + d.getMinutes() / 60; };
const roomOf = (p, hour) => { const l = DAYS[p.place]; if (!l) return p.place; let r = ''; for (const [t, x] of l) if (hour + (rnd(p.n, 3) - 0.5) * 0.3 >= t) r = x; return r; };
const hears = (p, col, room, t) => ROOM[room][col] + (p.band === 2 ? 7 : 0) + (wave(p.n * 10 + col, t / 7) - 0.5) * 6;

// megabit per second down and up
function flow(p, hour, slot) {
	const v = wave(p.n + 50, slot / 4), b = rnd(p.n + 80, Math.floor(slot / 6)), awake = hour > 6.4 && hour < 23.2;

	switch (p.use) {
	case 'phone': return !awake ? [0.02 * v, 0.01] : b > 0.86 ? [4 + 16 * v, 0.6] : [0.1 + 0.5 * v, 0.08 + 0.2 * v];
	case 'tablet': return hour > 16.5 && hour < 20.5 ? [4 + 6 * v, 0.2] : [0.03, 0.01];
	case 'work': return hour > 7 && hour < 17.3 ? b > 0.6 ? [3.2 + v, 2.6 + v] : [0.6 + 8 * v * v, 0.3] : [0.02, 0.01];
	case 'school': return hour > 14 && hour < 18 ? [1 + 5 * v, 0.2] : null;
	case 'games': return hour > 17 && hour < 20 ? [0.6 + (b > 0.85 ? 45 : 0), 0.3] : null;
	case 'music': return awake && b > 0.35 ? [0.32, 0.02] : [0.004, 0.002];
	case 'cam': return [0.03, 2.6 + 1.2 * v];
	default: return [0.002 + 0.01 * v * v, 0.003 + 0.004 * v];
	}
}

// ------------------------------------------------------------- the last day

const enc = (v) => v == null ? ' ' : String.fromCharCode(35 + Math.max(0, Math.min(91, Math.floor(v))));
const lg = (v, k) => { let x = 1 + Math.max(0, v), e = 0; while (x >= 2) { x /= 2; e++; } return (e + x - 1) * k; };
const H = { l: {}, r: {}, w: { p: '', d: '', u: '', l: '', x: '' }, n: 0 };
const down = Math.floor(now0 / MIN) - 195;     // the fibre line fails here, for a quarter of an hour
let slotNow = Math.floor(now0 / MIN) - DAY, wan = { p: 0, d: 0, u: 0, l: 5, x: 0 };

const loadOf = (d, slot) => Math.min(96, d.load * (0.7 + 0.8 * wave(d.addr.length + d.load, slot / 9)) + (d.key === 'garten' && hourOf(slot) > 16 ? 14 : 0));
const busyOf = (d, dv, slot) => { const r = d.radios[dv], hour = hourOf(slot), day = hour > 7 && hour < 23 ? 1 : 0.55; return Math.min(97, (r[0] === 2 ? (r[2] === 40 ? 58 : 34) : r[1] === 100 ? 19 : 11) * day + 24 * wave(d.col * 7 + r[1], slot / 11)); };

function step(slot) {
	const hour = hourOf(slot);
	let D = 0.4 + wave(300, slot / 5), U = 0.3;

	H.n = Math.min(DAY, H.n + 1);
	for (const p of P) {
		const room = roomOf(p, hour), f = room ? flow(p, hour, slot) : null, old = p.ap;

		p.room = room;
		if (!f) p.ap = null;
		else {
			const s = aps.map((d) => hears(p, d.col, room, slot)), best = s.indexOf(Math.max(...s)), cur = p.ap ? aps.indexOf(p.ap) : -1;

			// phones move on late, one of them far too late
			if (cur < 0) p.ap = aps[DAYS[p.place] && rnd(p.n, slot) > 0.8 ? s.indexOf(s.slice().sort((a, b) => b - a)[Math.min(1, s.length - 1)]) : best];
			else if (best !== cur && s[cur] < (p.stubborn ? -80 : -70) && s[best] > s[cur] + 7 && rnd(p.n, slot) > (p.stubborn ? 0.75 : 0.3)) p.ap = aps[best];

			p.s = Math.round(s[aps.indexOf(p.ap)]);
			p.d = f[0]; p.u = f[1];
			if (p.s < -78) { p.d = Math.min(p.d, 3); }
			if (p.use !== 'cam') { D += p.d; U += p.u; }
		}
		if (p.ap !== old) p.since = slot * MIN;
		for (const d of aps) {
			const a = p.hist[d.key] = p.hist[d.key] || { r: '', s: '', d: '', u: '' }, on = p.ap === d;

			a.r += on ? enc(Object.keys(WIFI).indexOf(radioFor(p))) : ' '; a.s += on ? enc(-p.s - 20) : ' '; a.d += on ? enc(lg(p.d * 1000, 4.5)) : ' '; a.u += on ? enc(lg(p.u * 1000, 4.5)) : ' ';
		}
	}

	// cables: television in the evening, a big download, the nightly backup
	if (hour > 19.6 && hour < 23.3) D += 17 + 9 * wave(301, slot);
	if (hour > 20.3 && hour < 20.8) D += 480 + 180 * wave(302, slot / 2);
	if (hour > 2 && hour < 2.7) U += 210 + 60 * wave(303, slot / 2);

	const gap = slot - down, off = gap >= 0 && gap < 2, spare = gap >= 2 && gap < 15;

	wan = { p: off ? null : spare ? 1 : 0, d: off ? 0 : Math.min(D, spare ? 160 : 940), u: off ? 0 : Math.min(U, spare ? 38 : 470), l: off ? null : spare ? 29 + 16 * wave(304, slot) : 4.6 + 2 * wave(305, slot / 3), x: off ? 100 : spare && rnd(306, slot) > 0.7 ? 1.4 : 0 };
	H.w.p += wan.p == null ? ' ' : enc(wan.p); H.w.d += enc(lg(wan.d * 1000, 4.5)); H.w.u += enc(lg(wan.u * 1000, 4.5)); H.w.l += wan.l == null ? ' ' : enc(lg(wan.l * 10, 6)); H.w.x += enc(wan.x * 0.9);
	for (const d of devs) {
		H.l[d.key] = (H.l[d.key] || '') + enc(loadOf(d, slot) * 0.9);
		for (const r of Object.keys(d.radios)) H.r[d.key + r] = (H.r[d.key + r] || '') + enc(busyOf(d, r, slot) * 0.9);
	}
}

let last = now0;
const count = { rx: 4e12, tx: 9e11 }, survey = {};
const live = (seed, v) => v * (0.75 + 0.5 * wave(seed, Date.now() / 5000));

function advance() {
	while (slotNow < Math.floor(Date.now() / MIN)) step(++slotNow);

	const t = Date.now(), dt = (t - last) / 1000;

	last = t;
	if (dt <= 0) return;
	for (const p of P) {
		if (!p.ap) continue;

		const lossy = Math.max(4, Math.min(48, (-p.s - 58) * 1.3 + (p.ap.radios['phy0-ap0'][2] === 40 && p.band === 2 ? 14 : 0))), n = dt * (6 + p.d * 90);

		p.tx += live(p.n, p.d) * dt * 125000; p.rx += live(p.n + 40, p.u) * dt * 125000;
		p.sent += n; p.again += n * lossy / (100 - lossy);
	}
	count.rx += live(90, wan.d) * dt * 125000; count.tx += live(91, wan.u) * dt * 125000;
	for (const d of aps) for (const r of Object.keys(d.radios)) { const s = survey[d.key + r] = survey[d.key + r] || { a: 1e6, b: 2e5 }; s.a += dt * 1000; s.b += dt * 10 * busyOf(d, r, t / MIN); }
}

// networks of made-up neighbours: name, channel, signal, width
const NEIGHBOURS = [['Haus-Nr-7', 11, -61, 20], ['WLAN-Dachgeschoss', 11, -70, 20], ['Gartenzwerg', 6, -79, 20], ['Drei-Musketiere', 1, -88, 20], ['Bitte-nicht-stoeren', 9, -74, 20], ['Haus-Nr-7', 44, -78, 80], ['Turmzimmer', 108, -83, 80]];

// who uses which service: name, kind, gigabyte a day, part sent, from, to
const SERVICES = {
	[P[0].mac]: [['Instagram', 'social', 3.1, 0.06, 16, 23], ['WhatsApp', 'chat', 0.7, 0.45, 7, 23], ['Spotify', 'music', 0.6, 0.02, 7, 20], ['iCloud', 'cloud', 1.9, 0.85, 0, 5], ['*', 'other', 0.5, 0.1, 6, 23]],
	[P[1].mac]: [['YouTube', 'video', 4.2, 0.02, 18, 23], ['WhatsApp', 'chat', 0.4, 0.4, 7, 23], ['ChatGPT', 'ai', 0.1, 0.2, 8, 18], ['Google Play', 'updates', 1.1, 0.01, 2, 4]]
};

if (P[2]) SERVICES[P[2].mac] = [['TikTok', 'social', 4.6, 0.04, 14, 21], ['Snapchat', 'social', 0.8, 0.4, 14, 20], ['YouTube', 'video', 2.4, 0.02, 14, 20]];
if (P[3]) SERVICES[P[3].mac] = [['Netflix', 'video', 5.4, 0.01, 17, 20], ['ARD', 'video', 1.2, 0.01, 17, 19]];
if (P[4]) SERVICES[P[4].mac] = [['Teams', 'chat', 5.8, 0.42, 7, 17], ['Microsoft 365', 'cloud', 2.2, 0.5, 7, 17], ['GitHub', 'cloud', 1.4, 0.1, 8, 17], ['Claude', 'ai', 0.2, 0.2, 8, 17], ['*', 'other', 1.2, 0.2, 7, 17]];
if (P[8]) SERVICES[P[8].mac] = [['Nintendo', 'games', 6.5, 0.02, 17, 20]];
if (P[12]) SERVICES[P[12].mac] = [['Tuya', 'home', 14, 0.98, 0, 24]];
SERVICES['04:5d:4b:00:00:03'] = [['Netflix', 'video', 14, 0.01, 19, 23], ['ZDF', 'video', 5, 0.01, 19, 22], ['Werbung und Messung', 'ads', 0.2, 0.3, 19, 23]];
SERVICES['2c:f0:5d:00:00:02'] = [['Steam', 'games', 38, 0.01, 20, 22], ['Discord', 'chat', 0.9, 0.4, 18, 23], ['Windows-Updates', 'updates', 4.8, 0.01, 3, 5], ['Wikipedia', 'web', 0.3, 0.02, 15, 22]];
SERVICES['00:11:32:00:00:01'] = [['Backblaze', 'cloud', 41, 0.99, 2, 4], ['Docker', 'cloud', 1.6, 0.01, 4, 5]];

// one access point is ahead of the others, so there is something to update
const NEXT = K === 'voll' ? WH.version.replace(/\d+$/, (x) => +x + 1) : WH.version;

// services on the router, and breaks from the internet
const SVC = { router: { adblock: { boot: true, run: null, state: 'enabled', blocked: 118432, feeds: ['adguard', 'certpl', 'hagezi'], last: '2026-12-27 04:10:07', wanted: true }, banip: { boot: true, run: true, state: 'active', blocked: 41207, feeds: ['turris', 'debl'], last: '2026-12-27 04:12:31', wanted: true }, sqm: { boot: true, run: null, wanted: true, lines: [{ dev: 'eth1', down: 900000, up: 450000 }] }, ddns: { boot: true, run: true, wanted: true, hosts: [{ name: 'zuhause.example.org', ago: 5400, bad: false }] }, nlbwmon: { boot: true, run: true }, netifyd: { boot: true, run: true }, miniupnpd: { boot: false, run: null } } };
const BREAK = K === 'voll' && P[8] ? { [WH.idOf(P[8].mac)]: { pause: '', bed: '20:30-07:00' } } : {};
const asleep = (bed) => { const m = /(\d+):(\d+)-(\d+):(\d+)/.exec(bed); if (!m) return false; const t = new Date(), now = t.getHours() * 60 + t.getMinutes(), a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4]; return a <= b ? now >= a && now < b : now >= a || now < b; };
const accessOf = (d) => ({ can: K === 'voll' && !!d.router && !(d.off || []).includes('access'), now: d.router ? Object.keys(BREAK).filter((k) => BREAK[k].pause || asleep(BREAK[k].bed)) : [], list: d.router ? BREAK : {} });

// rules of the router. A change is only for this visit, and a real one would
// come back by itself, so this one does as well.
const FW = (() => {
	let k = 0;

	const s = (type, v) => ({ id: 'cfg' + ++k, type, v }), iot = named('iot'), gast = named('gast'), at = (n) => (WIRED.find((w) => w[0] === n) || [])[4], who = (n) => P.find((p) => p.name === named(n)) || {};
	const base = (name, v) => s('rule', Object.assign({ name, src: 'wan', target: 'ACCEPT' }, v));

	return K !== 'voll' ? null : {
		rev: 1, pending: null, back: null,
		fw: [
			s('defaults', { input: 'REJECT', output: 'ACCEPT', forward: 'REJECT', synflood_protect: '1' }),
			s('zone', { name: 'lan', network: ['lan'], input: 'ACCEPT', output: 'ACCEPT', forward: 'ACCEPT' }), s('zone', { name: 'wan', network: ['wan', 'wwan'], input: 'REJECT', output: 'ACCEPT', forward: 'DROP', masq: '1', mtu_fix: '1' }),
			s('zone', { name: iot, network: [iot], input: 'REJECT', output: 'ACCEPT', forward: 'REJECT' }), s('zone', { name: gast, network: [gast], input: 'REJECT', output: 'ACCEPT', forward: 'REJECT' }),
			s('forwarding', { src: 'lan', dest: 'wan' }), s('forwarding', { src: 'lan', dest: iot }), s('forwarding', { src: gast, dest: 'wan' }), s('forwarding', { src: iot, dest: 'wan' }),
			base('Allow-DHCP-Renew', { proto: 'udp', dest_port: '68', family: 'ipv4' }), base('Allow-Ping', { proto: 'icmp', icmp_type: 'echo-request', family: 'ipv4' }), base('Allow-DHCPv6', { proto: 'udp', dest_port: '546', family: 'ipv6' }), base('Allow-ICMPv6-Input', { proto: 'icmp', family: 'ipv6', limit: '1000/sec' }),
			s('rule', { name: named('Smart Home zu Home Assistant'), src: iot, dest: 'lan', dest_ip: [at('Home-Assistant')], dest_port: ['8123'], proto: ['tcp'], target: 'ACCEPT' }),
			s('rule', { name: named('Einfahrt ohne Internet'), src: 'lan', src_mac: [(who('Kamera-Einfahrt').mac || '').toUpperCase()], dest: 'wan', proto: ['all'], target: 'REJECT' }),
			s('rule', { name: 'DHCP + DNS ' + iot, src: iot, proto: ['tcp', 'udp'], dest_port: ['53', '67'], target: 'ACCEPT' }), s('rule', { name: 'DHCP + DNS ' + gast, src: gast, proto: ['tcp', 'udp'], dest_port: ['53', '67'], target: 'ACCEPT' }),
			s('rule', { name: 'WireGuard', src: 'wan', proto: ['udp'], dest_port: ['51820'], target: 'ACCEPT' }),
			s('redirect', { name: 'Nextcloud', src: 'wan', dest: 'lan', src_dport: '443', dest_ip: at('NAS'), dest_port: '443', proto: ['tcp'], target: 'DNAT' })
		],
		net: [s('route', { interface: 'lan', target: '10.8.0.0/24', gateway: at('NAS') })],
		hosts: { [WIRED[0][1]]: { id: 'h1', ip: at('NAS'), name: 'NAS' }, [WIRED[1][1]]: { id: 'h2', ip: at('Home-Assistant'), name: 'homeassistant' } },
		way: {}
	};
})();

const back = () => { Object.assign(FW, FW.back, { back: null, pending: null, rev: FW.rev + 1 }); };
const settle = () => { if (FW.pending && FW.pending.until < Date.now() / 1000) back(); };

const DOC = { night: '02:30', nodes: {} };

const without = [];
let wiped = 0;

// ------------------------------------------------------------ the answers

const bssid = (d, r) => d.mac + WIFI[r][2], freq = (r) => r[0] === 2 ? 2407 + r[1] * 5 : 5000 + r[1] * 5;
const rate = (p) => ({ rate: Math.round([72.2, 433.3, 960.8, 1441][p.std - 4] * 1000 * Math.max(0.12, Math.min(1, (p.s + 92) / 38))), ht: p.std === 4, vht: p.std === 5, he: p.std === 6, eht: p.std === 7, mhz: p.band === 5 ? 80 : 20 });
const own = (d) => [d.mac + '01'].concat(Object.keys(d.radios).map((r) => bssid(d, r)));
const S = { ubus_rpc_session: 'string' };
let scanUntil = 0, extra = false;

// what the login may do; in the first example everything is allowed
const allowed = (d) => d.rights || (d.rights = { config: K === 'voll', update: K === 'voll', firewall: K === 'voll' && !!d.router, backup: K === 'voll' });

function offers(d) {
	const o = { system: { board: S, info: S }, 'network.interface': { dump: S }, 'network.device': { status: S }, session: { login: S, destroy: S, access: S } };

	if (d.col !== undefined) {
		o.iwinfo = { devices: S, info: S, assoclist: S, survey: S, freqlist: S, txpowerlist: S };
		Object.keys(d.radios).forEach((r) => { o['hostapd.' + r] = { get_clients: S, get_status: S, del_client: S }; });
		if (allowed(d).config) { o.uci = { set: S, delete: S, revert: S, apply: S, confirm: S }; o['network.wireless'] = { status: S }; o.system.reboot = S; o.iwinfo.scan = S; }
	}
	if (d.router || K !== 'voll') o['luci-rpc'] = { getHostHints: S, getDHCPLeases: S };
	if (K === 'voll' && d.col !== undefined) o.usteer = { get_clients: S, remote_info: S, remote_hosts: S };
	if (K === 'voll' && d.router) o.umdns = { browse: S, update: S };
	if (K === 'aps') o.dawn = { get_network: S, get_hearing_map: S };
	if (helper) o.wrthog = { info: S, nodes: S, history: S, links: S, networks: S, traffic: S, content: S, services: S, release: S, trace: S, check: S, firewall: S, routing: S, refused: S, path: S, channels: S, backups: S, relay: S, label: S, scan: S, probe: S, forget: S, rights: S, ...(allowed(d).config ? { service: S, access: S, doctor: S, part: { ubus_rpc_session: 'string', id: 'string', on: 'boolean' } } : {}), ...(allowed(d).update ? { update: S } : {}), ...(allowed(d).firewall ? { change: S, confirm: S, takeback: S, way: S } : {}), ...(allowed(d).backup ? { backup: S } : {}) };
	return o;
}

const memory = (d) => { const total = 254504960, free = total * (1 - d.ram / 100); return { total, free: free * 0.9, available: free }; };

// what suits the example devices: the one in the garden has no room for the interface
const partsOf = (d) => {
	const off = d.off || [], r = !!d.router && K === 'voll', is = (k) => r ? { state: off.includes(k) ? 'off' : 'on' } : null;

	return { role: d.router ? 'router' : 'ap', chosen: true, routes: !!d.router, ram: Math.round(memory(d).available / 1048576), flash: d.key === 'garten' ? 410 : 16384, list: { backup: { state: off.includes('backup') ? 'off' : 'on' }, traffic: is('traffic') || { state: 'package', lack: ['nlbwmon'] }, access: is('access') || { state: 'role' }, firewall: is('firewall') || { state: 'role' }, content: is('content') || { state: 'role' }, ui: { state: d.key === 'garten' ? 'installer' : 'on', need: 700 } } };
};

const standsOf = (d) => {
	if (d.stands) return d.stands;
	const t = Math.floor(Date.now() / 1000);
	d.stands = [
		{ id: t - 34560, at: t - 34560, by: 'night', size: 19000, release: d.version, fits: true, change: [], stay: [], on: [], off: [] },
		{ id: t - 293760, at: t - 293760, by: 'hand', size: 18500, release: d.version, fits: true, change: ['etc/config/wireless'], stay: [], on: [], off: [] },
		{ id: t - 812160, at: t - 812160, by: 'night', size: 20200, release: d.version, fits: true, change: ['etc/config/firewall', 'etc/config/wireless'], stay: [], on: [], off: [] },
		{ id: t - 1762560, at: t - 1762560, by: 'night', size: 19500, release: '25.12.5', fits: true, change: ['etc/config/dhcp', 'etc/config/network', 'etc/config/wireless', 'etc/crontabs/root'], stay: [], on: ['sqm'], off: [] }
	];
	return d.stands;
};

const A = {
	'system.board': (d) => ({ kernel: d.version === '25.12.6' ? '6.12.112' : '6.6.110', hostname: d.host, model: d.model, release: { distribution: 'OpenWrt', version: d.version } }),
	'system.info': (d) => ({ uptime: 1.6e6 + d.addr.length * 9e4, load: [loadOf(d, Date.now() / MIN) / 100 * 4 * 65536, 0, 0], memory: memory(d), root: { total: 17920, used: 1229 + d.load * 40 } }),
	'network.interface.dump': (d) => {
		const lan = { interface: 'lan', up: true, uptime: 1.6e6, l3_device: K === 'voll' ? 'br-lan.1' : 'br-lan', proto: 'static', 'ipv4-address': [{ address: d.addr, mask: 24 }], route: d.router ? [] : [{ target: '0.0.0.0', mask: 0, nexthop: '192.168.1.1' }] };

		if (!d.router) return { interface: [lan] };
		return { interface: [lan, ...['iot', 'gast'].map((x) => ({ interface: named(x), up: true, uptime: 1.6e6, l3_device: 'br-lan.' + VLAN[x][0], proto: 'static', 'ipv4-address': [{ address: VLAN[x][1] + '1', mask: 24 }], route: [] })),
			{ interface: 'wan', up: wan.p === 0, uptime: Math.round((Date.now() - (down + 15) * MIN) / 1000), l3_device: 'eth1', proto: 'dhcp', metric: 10, 'ipv4-address': [{ address: '100.72.3.4', mask: 10 }], 'dns-server': ['1.1.1.1'], route: [{ target: '0.0.0.0', mask: 0, nexthop: '100.64.0.1' }] },
			{ interface: 'wwan', up: true, uptime: 5.2e5, l3_device: 'usb0', proto: 'dhcp', metric: 20, 'ipv4-address': [{ address: '192.168.42.17', mask: 24 }], route: [{ target: '0.0.0.0', mask: 0, nexthop: '192.168.42.129' }] }] };
	},
	'network.device.status': (d, a) => {
		if (a.name) return { carrier: true, statistics: { rx_bytes: Math.round(count.rx), tx_bytes: Math.round(count.tx) } };

		const o = {};

		Object.keys(d.ports).forEach((p) => { o[p] = { present: true, carrier: d.ports[p] > 0, speed: (d.ports[p] || -1) + 'F' }; });
		return o;
	},
	'iwinfo.devices': (d) => ({ devices: Object.keys(d.radios).concat(d.uplink ? ['phy1-sta0'] : []) }),
	'iwinfo.info': (d, a) => {
		if (a.device === 'phy1-sta0') return { mode: 'Client', bssid: bssid(byKey(d.uplink), 'phy1-ap0'), frequency: 5500, signal: -61 };

		const r = d.radios[a.device];

		return { mode: 'Master', ssid: ssidOf(a.device), bssid: bssid(d, a.device), channel: r[1], center_chan1: r[2] === 40 ? r[1] - 2 : r[1] + (r[2] === 80 ? 6 : 0), frequency: freq(r), txpower: r[4], noise: -93, htmode: r[3], htmodes: r[0] === 2 ? ['HT20', 'HT40', 'HE20', 'HE40'] : ['VHT20', 'VHT40', 'VHT80', 'HE20', 'HE40', 'HE80', 'HE160'], encryption: { enabled: true } };
	},
	'iwinfo.assoclist': (d, a) => ({ results: P.filter((p) => p.ap === d && radioFor(p) === a.device).map((p) => ({ mac: p.mac.toUpperCase(), signal: p.s + Math.round((wave(p.n + 20, Date.now() / 6000) - 0.5) * 3), noise: -93, inactive: 40, connected_time: Math.round((Date.now() - p.since) / 1000) + 40, tx: Object.assign({ bytes: Math.round(p.tx), packets: Math.round(p.sent), retries: Math.round(p.again) }, rate(p)), rx: Object.assign({ bytes: Math.round(p.rx), packets: 1 }, rate(p)) })) }),
	'iwinfo.survey': (d, a) => { const s = survey[d.key + a.device] || { a: 1, b: 0 }; return { results: [{ mhz: freq(d.radios[a.device]), noise: 163, active_time: Math.round(s.a), busy_time: Math.round(s.b) }] }; },
	'usteer.get_clients': (d) => {
		const o = {};

		for (const p of P) if (p.ap) { o[p.mac] = {}; for (const x of aps) for (const s of [Math.round(hears(p, x.col, p.room, Date.now() / MIN))]) if (s > -89) o[p.mac][(x === d ? '' : x.addr + '#') + 'hostapd.' + radioFor(p)] = { connected: p.ap === x, signal: p.ap === x ? p.s : s }; }
		return o;
	},
	'usteer.remote_info': (d) => { const o = {}; for (const x of aps) if (x !== d) for (const r of Object.keys(x.radios)) o[`${x.addr}#hostapd.${r}`] = { bssid: bssid(x, r), ssid: ssidOf(r), freq: freq(x.radios[r]), noise: -93, load: Math.round(busyOf(x, r, Date.now() / MIN)) }; return o; },
	'dawn.get_network': () => { const o = {}; for (const x of aps) for (const r of Object.keys(x.radios)) { const e = o[bssid(x, r).toUpperCase()] = { channel: x.radios[r][1], freq: freq(x.radios[r]), hostname: x.host, iface: r }; P.forEach((p) => { if (p.ap === x && (p.band === 2) === (r === 'phy0-ap0')) e[p.mac.toUpperCase()] = { signal: p.s }; }); } return { [named('Zuhause')]: o }; },
	'dawn.get_hearing_map': () => { const o = {}; P.forEach((p) => { if (p.ap) { const e = o[p.mac.toUpperCase()] = {}; aps.forEach((x) => { e[bssid(x, p.band === 2 ? 'phy0-ap0' : 'phy1-ap0').toUpperCase()] = { signal: p.ap === x ? p.s : Math.round(hears(p, x.col, p.room, Date.now() / MIN)) }; }); } }); return { [named('Zuhause')]: o }; },
	'luci-rpc.getHostHints': () => { const o = {}; P.forEach((p) => { o[p.mac.toUpperCase()] = { ipaddrs: [p.ip], name: p.name }; }); if (K !== 'solo') WIRED.forEach((w) => { o[w[1].toUpperCase()] = { ipaddrs: [w[4]], name: named(w[0]) }; }); devs.forEach((d) => { o[(d.mac + '01').toUpperCase()] = { ipaddrs: [d.addr], name: d.host }; }); return o; },
	'wrthog.info': (d) => ({ api: 1, version: WH.version, id: d.id, time: Math.floor(Date.now() / 1000), step: 60, host: d.host, cpus: 4, router: !!d.router, keep: d.router ? 1440 : 720, caps: { nlbwmon: partsOf(d).list.traffic.state === 'on', netifyd: K === 'voll' && !!d.router, content: partsOf(d).list.content.state === 'on' }, parts: partsOf(d), rights: Object.assign({}, allowed(d)), labels: LABELS, addr: [d.addr] }),
	'wrthog.nodes': () => {
		const left = Math.max(0, Math.round((scanUntil - Date.now()) / 6000 * 254)), l = devs.filter((d) => d !== entry).map((d) => ({ addr: d.addr, ok: !d.silent, wrt: !d.foreign, id: d.silent ? null : d.id, version: d.silent ? null : WH.version, name: d.host, via: d.foreign || (d.router && K === 'voll') ? ['gateway'] : d.silent ? ['usteer'] : ['usteer', 'mdns'] }));

		if (extra && !left) l.push({ addr: '192.168.1.6', ok: false, wrt: true, name: null, via: ['scan'] });
		return { scanning: left, nodes: l };
	},
	'wrthog.history': (d, a) => {
		const n = a.since ? Math.max(0, Math.min(H.n, slotNow - a.since)) : H.n, cut = (s) => s.slice(s.length - n), c = {}, r = {};

		if (!n) return { api: 1, step: 60, t: slotNow, n: 0 };
		if (d.col !== undefined) P.forEach((p) => { const x = p.hist[d.key]; if (cut(x.s).trim()) c[p.mac] = { r: cut(x.r), s: cut(x.s), d: cut(x.d), u: cut(x.u) }; });
		Object.keys(d.radios).forEach((k) => { r[k] = cut(H.r[d.key + k]); });
		return { api: 1, step: 60, t: slotNow, n, names: Object.keys(WIFI), wans: d.router ? ['wan', 'wwan'] : [], c, r, w: d.router ? { p: cut(H.w.p), d: cut(H.w.d), u: cut(H.w.u), l: cut(H.w.l), x: cut(H.w.x) } : {}, l: cut(H.l[d.key]), m: cut(H.l[d.key]).replace(/[^ ]/g, enc(d.ram * 0.9)) };
	},
	'wrthog.links': (d) => {
		const ports = {}, below = (x) => d.key === 'router' ? (x.key === 'oben' ? 'lan1' : 'lan2') : d.key === 'unten' && x.key === 'garten' ? 'phy1-ap0.sta1' : d.ports.wan ? 'wan' : 'phy1-sta0';

		for (const x of devs) if (x !== d) own(x).forEach((m) => { ports[m] = below(x); });
		WIRED.forEach((w) => { const x = byKey(w[2]); if (x) ports[w[1]] = x === d ? w[3] : below(x); });
		P.forEach((p) => { if (p.ap) ports[p.mac] = p.ap === d ? radioFor(p) : below(p.ap); });
		return { ports, own: own(d), lldp: [] };
	},
	'wrthog.networks': (d) => {
		const ap = d.col !== undefined, all = Object.keys(VLAN);

		if (K !== 'voll') return { nets: [{ name: 'lan', dev: 'br-lan', vlan: null, up: true, addr: d.addr, mask: 24, wan: true }], ssids: Object.fromEntries(Object.keys(d.radios).map((r) => [r, { ssid: ssidOf(r), net: 'lan' }])), vlans: [] };

		// cables to other devices carry everything, sockets for things only one VLAN
		const trunk = d.router ? ['lan1', 'lan2'] : d.uplink ? [] : ['wan'], single = { router: { lan3: 'lan' }, oben: { lan1: 'lan', lan2: 'lan', lan3: 'lan' }, unten: { lan1: 'lan', lan2: 'iot', lan3: 'lan' } }[d.key] || {};

		return {
			nets: all.map((x) => ({ name: named(x), dev: 'br-lan.' + VLAN[x][0], vlan: VLAN[x][0], up: true, addr: d.router ? VLAN[x][1] + '1' : x === 'lan' ? d.addr : undefined, mask: d.router || x === 'lan' ? 24 : undefined, wan: !d.router && x === 'lan' })).concat(d.router ? [{ name: 'wan', dev: 'eth1', vlan: null, up: true, addr: '100.72.3.4', mask: 10, wan: true }, { name: 'wwan', dev: 'usb0', vlan: null, up: true, addr: '192.168.42.17', mask: 24, wan: true }] : []),
			ssids: ap ? Object.fromEntries(Object.keys(WIFI).map((r) => [r, { ssid: ssidOf(r), net: named(WIFI[r][1]), isolate: r === 'phy1-ap1' }])) : {},
			vlans: d.uplink ? [] : all.map((x) => ({ id: VLAN[x][0], dev: 'br-lan', ports: Object.assign(Object.fromEntries(trunk.map((p) => [p, x === 'lan' ? 'u' : 't'])), Object.fromEntries(Object.keys(single).filter((p) => single[p] === x).map((p) => [p, 'u']))) }))
		};
	},
	'umdns.browse': () => {
		const at = (n) => (WIRED.find((w) => w[0] === n) || [])[4] || (P.find((p) => p.name === named(n)) || {}).ip, e = (n, txt) => ({ [n]: { iface: 'br-lan', port: 80, txt, ipv4: [at(n)] } });

		return {
			'_googlecast._tcp': e('Fernseher', ['md=BRAVIA 4K', 'fn=' + named('Fernseher Wohnzimmer')]), '_ipp._tcp': e('Drucker-HP', ['ty=HP OfficeJet Pro 9010', 'usb_MFG=HP']), '_hue._tcp': e('Hue-Bridge', ['modelid=BSB002']), '_home-assistant._tcp': e('Home-Assistant', ['version=2026.12.3']), '_wled._tcp': e('WLED-Regal', []),
			'_sonos._tcp': Object.assign(e('Sonos-Wohnzimmer', []), e('Sonos-Kueche', [])), '_smb._tcp': e('NAS', []), '_shelly._tcp': Object.assign(e('Shelly-Flur', ['app=Plus1PM', 'gen=2']), e('Shelly-Heizraum', ['app=Pro4PM', 'gen=2']))
		};
	},
	'umdns.update': () => ({}),
	'wrthog.traffic': (d) => {
		if (partsOf(d).list.traffic.state !== 'on' || !d.router || K !== 'voll') return { available: false };

		const o = {}, part = { phone: { QUIC: 0.55, HTTPS: 0.38, IMAPS: 0.02, DNS: 0.01 }, tablet: { QUIC: 0.7, HTTPS: 0.3 }, work: { HTTPS: 0.6, 'UDP 3478': 0.25, SSH: 0.05, QUIC: 0.1 }, school: { HTTPS: 0.7, QUIC: 0.3 }, games: { HTTPS: 0.9, 'UDP 45000': 0.1 }, music: { HTTPS: 1 }, cam: { HTTPS: 0.6, 'UDP 32100': 0.4 }, iot: { MQTT: 0.5, HTTPS: 0.4, NTP: 0.1 } }, size = { phone: 38, tablet: 52, work: 41, school: 17, games: 63, music: 9, cam: 1.5, iot: 0.05 };
		const add = (mac, gb, x, up) => { o[mac] = {}; Object.keys(x).forEach((k) => { o[mac][k] = [Math.round(gb * x[k] * 1e9 * (1 - up)), Math.round(gb * x[k] * 1e9 * up)]; }); };

		P.forEach((p) => add(p.mac, size[p.use] * (0.6 + 0.8 * rnd(p.n, 9)), part[p.use], 0.08));
		add(WIRED[0][1], 164, { HTTPS: 0.7, 'TCP 22000': 0.28, DNS: 0.02 }, 0.82); add(WIRED[2][1], 312, { HTTPS: 0.86, QUIC: 0.1, 'UDP 27015': 0.04 }, 0.04); add(WIRED[3][1], 231, { QUIC: 0.4, HTTPS: 0.6 }, 0.01);
		return { available: true, hosts: o };
	},
	'wrthog.content': (d, a) => {
		if (partsOf(d).list.content.state !== 'on' || !d.router || K !== 'voll') return { available: false, on: false };

		const n = a.hours || 24, last = Math.floor(Date.now() / 3600e3), use = {}, by = {}, kinds = {};

		for (let hour = last - n + 1; hour <= last; hour++) {
			const at = new Date(hour * 3600e3).getHours(), b = by[hour] = {};

			if (hour <= wiped) continue;
			for (const [mac, l] of Object.entries(SERVICES)) {
				if (without.includes(WH.idOf(mac))) continue;
				l.forEach(([name, kind, gb, up, from, to], k) => {
					if (from < to ? at < from || at >= to : at < from && at >= to) return;

					const v = gb * 1e9 / ((to - from + 24) % 24 || 24) * (0.3 + 1.4 * rnd(hour, k + mac.charCodeAt(16) * 9 + mac.charCodeAt(13))), e = (use[mac] = use[mac] || {})[name] = (use[mac] || {})[name] || [0, 0];

					e[0] += Math.round(v * (1 - up)); e[1] += Math.round(v * up);
					b[name] = Math.round((b[name] || 0) + v);
					kinds[name] = kind;
				});
			}
		}
		return { available: true, wanted: true, on: true, since: Math.floor(Date.now() / 1000) - 5e5, hours: n, mem: 27, brakes: 0, kinds, use, by, skip: without };
	},
	'wrthog.trace': (d) => {
		const t = Math.floor(Date.now() / 1000), beat = d.router && K === 'voll', ev = [], cpu = [], noise = (d.key || 'x').charCodeAt(0);

		// the router of the example has a job that comes back every 35 minutes
		if (beat) for (let k = 14; k > 0; k--) { const a = t - 900 - (k - 1) * 2100 - (k * 37 % 50); ev.push({ at: a, end: a + 180 + k % 3 * 60, peak: 96 + k % 5, load: 1.4, part: { user: 71, sys: 18, net: 4, io: 1, host: 2 }, stuck: [], by: [{ n: 'adblock.sh', p: 74 }, { n: 'dnsmasq', p: 9 }, { n: 'netifyd', p: 5 }, { n: 'wrthogd', p: 1 }] }); }
		for (let k = 600; k > 0; k--) { const s = t - k * 60; cpu.push(ev.some((e) => e.at < s && e.end >= s) ? 97 : 4 + (k * 7 + noise) % 9); }
		return { now: t, t, since: t - 86400, cpus: d.router ? 1 : 4, cpu, ev, top: (beat ? [['adblock.sh', 4100], ['dnsmasq', 1300], ['netifyd', 1150], ['ksoftirqd', 420], ['wrthogd', 95]] : [['hostapd', 600], ['kworker', 380], ['ksoftirqd', 240], ['wrthogd', 130]]).map(([n, s]) => ({ n, s })) };
	},
	'wrthog.check': (d) => ({ at: Math.floor(Date.now() / 1000), router: !!d.router, list: [['route', 1, { dev: 'eth1' }], ['gateway', 1, { loss: 0, ms: 4.8 }], ['internet', 1, { loss: 0, ms: 9.6 }], ['dns', 1, null], ['dnsout', 1, null], ...(d.router ? [['ads', 1, { name: 'adblock', hit: 2 }]] : []), ['table', 1, { n: 1840, max: 65536 }], ['space', 1, { free: 48000 }]].map(([id, ok, v]) => ({ id, ok: !!ok, v })) }),
	// a pretended update: 8 seconds per device
	'wrthog.firewall': (d) => {
		if (!d.router || !FW || (d.off || []).includes('firewall')) return { can: false };
		settle();

		const age = Math.floor((Date.now() - now0) / 1000) + 4e4, hits = {};

		FW.fw.filter((s) => s.type === 'rule' || s.type === 'redirect').forEach((s, i) => { hits[s.v.name] = [Math.round(age * rnd(i, 41) / (i % 3 ? 400 : 20)), 0]; });
		return { can: true, fw4: true, rev: String(FW.rev), now: Math.floor(Date.now() / 1000), pending: FW.pending, sections: FW.fw, hosts: FW.hosts, hits, skipped: [], lines: ['wan', 'wwan'], files: [] };
	},
	'wrthog.routing': (d) => {
		if (!d.router || !FW || (d.off || []).includes('firewall')) return { can: false, routes: [], rules: [], sections: [] };

		const own = Object.keys(VLAN).map((x) => ({ to: VLAN[x][1] + '0/24', dev: 'br-lan.' + VLAN[x][0], proto: 'kernel', src: VLAN[x][1] + '1', v6: false }));

		return { can: true, rev: String(FW.rev), pending: FW.pending, sections: FW.net, rules: [], routes: [{ to: 'default', via: '100.64.0.1', dev: 'eth1', proto: 'static', metric: '10', v6: false }, { to: 'default', via: '192.168.42.129', dev: 'usb0', proto: 'static', metric: '20', v6: false }, ...own, ...FW.net.filter((s) => s.v.disabled !== '1').map((s) => ({ to: s.v.target, via: s.v.gateway, dev: 'br-lan.1', proto: 'static', type: s.v.type, metric: s.v.metric, v6: s.type === 'route6' }))], way: { can: true, rival: null, lines: [{ name: 'wan', dev: 'eth1', vpn: false }, { name: 'wwan', dev: 'usb0', vpn: false }], list: FW.way } };
	},
	'wrthog.refused': (d) => {
		if (!d.router || !FW || (d.off || []).includes('firewall')) return { on: false };

		const t = Math.floor(Date.now() / 1000), last = Math.floor(t / 3600), hours = {}, src = {}, ports = {}, add = (ip, l) => { src[ip] = { n: 0, p: {}, at: t - 60 * ip.length * 7 }; l.forEach(([p, n]) => { src[ip].n += n; src[ip].p[p] = n; }); };
		const a = P.find((p) => p.net === 'gast'), b = P.find((p) => p.name === named('Drucker-HP')), c = P.find((p) => p.net === 'iot');

		for (let i = 0; i < 24; i++) hours[last - i] = [Math.round(14 + 40 * rnd(last - i, 71) + (i === 9 ? 120 : 0)), Math.round(2 * rnd(last - i, 72)), 0];
		// addresses that are reserved for examples
		add('203.0.113.77', [['tcp/23', 184], ['tcp/2323', 61]]); add('198.51.100.14', [['tcp/445', 143]]); add('192.0.2.200', [['tcp/22', 88], ['tcp/3389', 41], ['tcp/5900', 12]]); add('203.0.113.9', [['udp/5060', 57]]); add('198.51.100.201', [['tcp/8080', 33], ['tcp/80', 21]]);
		Object.values(src).forEach((x) => Object.keys(x.p).forEach((p) => { ports[p] = { n: ((ports[p] || {}).n || 0) + x.p[p] }; }));
		return { on: true, since: t - 90000, now: t, hours, sources: src, ports, inner: a && b && c ? { [`${a.ip} ${b.ip} tcp 631`]: { n: 9, at: t - 900 }, [`${c.ip} 192.168.1.10 tcp 445`]: { n: 31, at: t - 300 } } : {} };
	},
	'wrthog.path': (d, a) => { const x = Object.keys(VLAN).find((v) => a.dst.startsWith(VLAN[v][1])), p = P.find((y) => y.ip === a.src), w = p && FW.way[WH.idOf(p.mac)]; return { ok: true, dev: x ? 'br-lan.' + VLAN[x][0] : w && w.line === 'wwan' ? 'usb0' : 'eth1' }; },
	'wrthog.change': (d, a) => {
		if (a.rev !== String(FW.rev)) return { error: 'changed' };

		const t = Math.floor(Date.now() / 1000), l = a.ops.map((o) => Object.assign({}, o, { id: o.id.replace(/^new/, `x${FW.rev}_`) }, o.before ? { before: o.before.replace(/^new/, `x${FW.rev}_`) } : {})), hosts = Object.assign({}, FW.hosts);

		l.filter((o) => o.type === 'host' && o.op === 'add').forEach((o) => { hosts[o.v.mac.toLowerCase()] = { id: o.id, ip: o.v.ip, name: o.v.name }; });
		FW.back = { fw: FW.fw, net: FW.net, hosts: FW.hosts };
		Object.assign(FW, { fw: WH.withOps(FW.fw, l, ['zone', 'forwarding', 'rule', 'redirect']), net: WH.withOps(FW.net, l, ['route', 'route6']), hosts, rev: FW.rev + 1, pending: { at: t, until: t + a.seconds } });
		[FW.fw, FW.net].forEach((x) => x.forEach((s) => { delete s.fresh; }));
		return { ok: true, pending: FW.pending };
	},
	'wrthog.confirm': () => { settle(); if (!FW.pending) return { error: 'late' }; FW.pending = FW.back = null; return { ok: true }; },
	'wrthog.takeback': () => { if (!FW.pending) return { error: 'late' }; back(); return { ok: true }; },
	'wrthog.way': (d, a) => { a.mac.split(',').forEach((m) => { if (a.line) FW.way[WH.idOf(m)] = { line: a.line, strict: !!a.strict }; else delete FW.way[WH.idOf(m)]; }); return { ok: true, way: A['wrthog.routing'](d).way }; },
	'wrthog.channels': (d) => {
		if (d.col === undefined) return { mode: 'none', radios: {}, log: [] };

		const t = Math.floor(Date.now() / 1000), radios = {}, votes = {}, log = [], q = DOC.nodes[d.key] = DOC.nodes[d.key] || { mode: 'suggest', at: t - 50400, until: 0 };

		['phy0-ap0', 'phy1-ap0'].forEach((k) => {
			const [band, ch, w] = d.radios[k], link = band === 5 && (d.uplink || aps.some((x) => x.uplink === d.key)), skip = q.mode === 'off' ? 'off' : link ? 'link' : band === 2 && w > 20 ? 'wide' : null, to = !skip && d.key === 'garten' && band === 2 ? 1 : ch;

			radios[k] = { ch, band, w, skip, to, now: 2.9, best: 1.7, radios: aps.length, blind: 0, looked: q.at, others: band === 2 ? 3 : 1 };
			if (to !== ch) votes[k] = { ch: to, n: 1 };
		});
		if (K === 'voll' && d.key === 'oben') log.push({ at: t - 3 * 86400, dev: 'phy0-ap0', band: 2, a: 11, b: 1, why: 'plan', ok: true, before: 61, after: 38 });
		if (K === 'voll' && d.key === 'garten') log.push({ at: t - 9 * 86400, dev: 'phy0-ap0', band: 2, a: 6, b: 11, why: 'plan', ok: true, before: 44, after: 63 }, { at: t - 8 * 86400, dev: 'phy0-ap0', band: 2, a: 11, b: 6, why: 'back', ok: true, before: 44, after: 63 });
		return { mode: q.mode, night: DOC.night, looking: q.until > Date.now(), radios, votes, lock: {}, log, open: {}, nights: 2, peers: aps.length - 1, now: t };
	},
	'wrthog.backups': (d, a) => { if ((d.off || []).includes('backup')) return { can: false, stands: [] }; if (d.saving && Date.now() > d.saving) { d.saving = 0; const t = Math.floor(Date.now() / 1000); const st = standsOf(d); st.unshift({ id: t, at: t, by: 'hand', size: 19400, release: d.version, fits: true, change: [], stay: [], on: [], off: [] }); while (st.length > 5) st.pop(); } if (d.restore && Date.now() > d.restore.until) { const t = Math.floor(Date.now() / 1000); d.result = { what: 'kept', at: t }; const x = standsOf(d).find((s) => s.id === d.restore.id); if (x) { x.change = []; x.on = []; x.off = []; } d.restore = null; } const st = standsOf(d), x = a.id ? st.find((s) => s.id === a.id) : null; return { can: true, now: Math.floor(Date.now() / 1000), checked: st[0] ? st[0].id : null, busy: d.saving ? 'make' : d.restore ? 'restore' : null, free: 14800, error: null, result: d.result || null, wait: null, restoring: !!d.restore, lack: a.id ? (x && x.on.indexOf('sqm') >= 0 ? ['sqm-scripts'] : []) : null, stands: st }; },
	'wrthog.backup': (d, a) => { if ((d.saving || d.restore) && (a.act === 'now' || a.act === 'open' || a.act === 'restore')) return { error: 'busy' }; if (a.act === 'now') { d.saving = Date.now() + 2500; return { ok: true }; } if (a.act === 'keep' || a.act === 'undo') return { error: 'late' }; if ((a.act === 'open' || a.act === 'restore') && (!a.password || a.password === 'falsch')) return { error: 'password' }; if (a.act === 'open') { d.file = a.kind === 'put' ? '' : btoa('example ' + d.host); return { ok: true, ticket: 'demo', piece: 49152 }; } if (a.act === 'piece') return a.at > 0 ? { size: atob(d.file).length, data: '' } : { size: atob(d.file).length, data: d.file }; if (a.act === 'put') return { ok: true, at: a.at + atob(a.data).length }; if (a.act === 'take') { const t = Math.floor(Date.now() / 1000), st = standsOf(d); st.unshift({ id: t, at: t - 40 * 86400, by: 'file', size: 18800, release: d.version, fits: true, change: ['etc/config/wireless'], stay: [], on: [], off: [] }); while (st.length > 5) st.pop(); return { ok: true, id: t }; } if (a.act === 'restore') { if (!standsOf(d).find((s) => s.id === a.id)) return { error: 'gone' }; d.result = null; d.away = Date.now() + 9000; d.restore = { id: a.id, until: Date.now() + 9000 }; return { ok: true, patience: 600 }; } return { error: 'invalid' }; },
	'wrthog.rights': (d, a) => {
		const r = allowed(d);

		if (!a.password || a.password === 'falsch') return { error: 'password', rights: r };
		if (a.firewall && !d.router) return { error: 'role', rights: r };
		['config', 'update', 'firewall', 'backup'].forEach((k) => { if (typeof a[k] === 'boolean') r[k] = a[k]; });
		return { ok: true, rights: Object.assign({}, r) };
	},
	'wrthog.doctor': (d, a) => {
		const was = A['wrthog.channels'](d), q = DOC.nodes[d.key];

		if (was.mode === 'none') return { error: 'no wifi' };
		if (a.mode) q.mode = a.mode;
		if (a.night) DOC.night = a.night;
		if (a.look) { q.until = Date.now() + 2500; q.at = Math.floor(Date.now() / 1000); }
		return Object.assign({ ok: true }, A['wrthog.channels'](d));
	},
	'wrthog.release': (d) => {
		const done = d.upAt && Date.now() - d.upAt > 8000;

		if (d.upAt && !done && Date.now() - d.upAt > 4000) return { error: 'missing' };
		return { installed: done || d.key === 'oben' ? NEXT : WH.version, newest: NEXT, checked: Math.floor(now0 / 1000) - 5400, bad: false, may: allowed(d).update, progress: d.upAt ? { state: done ? 'done' : 'busy' } : null };
	},
	'wrthog.update': (d) => { d.upAt = Date.now(); return { ok: true, newest: NEXT }; },
	'wrthog.services': (d) => ({ list: SVC[d.key] && K === 'voll' ? SVC[d.key] : d.col !== undefined ? { usteer: { boot: true, run: true } } : {}, resume: d.resume || {}, wg: null,
		faults: K === 'voll' && d.key === 'garten' ? [{ id: 'cable', n: 14, last: 'Sun Dec 27 18:02:11', what: ['lan1'] }] : K === 'voll' && d.key === 'unten' ? [{ id: 'password', n: 23, last: 'Sun Dec 27 19:31:40', what: ['9c:7b:ef:05:06:07'] }] : [],
		access: accessOf(d) }),
	'wrthog.service': (d, a) => {
		const x = (SVC[d.key] || {})[a.name];

		if (!x) return { error: 'refused' };
		if (a.act === 'suspend' || a.act === 'stop') { x.state = 'paused'; d.resume = a.minutes ? { [a.name]: { at: Math.floor(Date.now() / 1000) + a.minutes * 60, act: 'resume' } } : {}; }
		else if (x.state) { x.state = 'enabled'; d.resume = {}; }
		return { ok: true, code: 0 };
	},
	'wrthog.access': (d, a) => {
		(a.mac || '').split(',').filter(Boolean).forEach((m) => {
			const id = WH.idOf(m), e = BREAK[id] = BREAK[id] || { pause: '', bed: '' };

			if (a.pause) e.pause = a.pause === 'off' ? '' : a.pause === 'on' ? '1' : String(Math.floor(Date.now() / 1000) + a.pause * 60);
			if (a.bed) e.bed = a.bed === 'off' ? '' : a.bed;
			if (!e.pause && !e.bed) delete BREAK[id];
		});
		return Object.assign({ ok: true }, accessOf(d));
	},
	'wrthog.part': (d, a) => { if (a.id === 'firewall' && !a.on && FW && FW.pending) return { error: 'pending' }; d.off = (d.off || []).filter((x) => x !== a.id).concat(a.on ? [] : a.id); if (a.id === 'content' && !a.on) wiped = Math.floor(Date.now() / 3600e3); return Object.assign({ ok: true }, partsOf(d)); },
	'wrthog.forget': (d, a) => { if (!a.mac) wiped = Math.floor(Date.now() / 3600e3); else { const id = WH.idOf(a.mac), i = without.indexOf(id); if (a.skip && i < 0) without.push(id); if (!a.skip && i >= 0) without.splice(i, 1); } return { ok: true }; },
	'iwinfo.scan': (d, a) => ({ results: aps.filter((x) => x !== d).map((x) => ({ ssid: ssidOf(a.device), bssid: bssid(x, a.device).toUpperCase(), channel: x.radios[a.device][1], signal: -66 })).concat(NEIGHBOURS.filter((x) => (d.radios[a.device][0] === 2) === (x[1] < 15)).map(([ssid, channel, signal, width], k) => ({ ssid, bssid: 'E8:DF:70:00:0' + k + ':01', channel, signal: signal + d.col * 3, ht_operation: { channel_width: width } }))) }),
	'wrthog.scan': () => { scanUntil = Date.now() + 6000; extra = true; return { scanning: 254 }; },
	'wrthog.probe': () => ({ ok: true }),
	'wrthog.label': (d, a) => { if (a.name || a.icon || a.tags) LABELS[a.key] = { name: a.name, icon: a.icon, tags: a.tags }; else delete LABELS[a.key]; return { labels: LABELS }; },
	'network.wireless.status': (d) => { const o = {}; ['phy0', 'phy1'].forEach((k, i) => { const r = d.radios[k + '-ap0']; if (r) o['radio' + i] = { up: true, config: { channel: r[1], htmode: r[3], txpower: r[4] }, interfaces: Object.keys(d.radios).filter((x) => x.startsWith(k)).map((ifname) => ({ ifname })) }; }); return o; },
	'iwinfo.freqlist': (d, a) => ({ results: (d.radios[a.device][0] === 2 ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] : [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140]).map((c) => ({ channel: c, mhz: c < 15 ? 2407 + c * 5 : 5000 + c * 5 })) }),
	'iwinfo.txpowerlist': (d, a) => ({ results: Array.from({ length: d.radios[a.device][0] === 2 ? 21 : 24 }, (x, k) => ({ dbm: k })) }),
	'uci.set': (d, a) => { (d.plan = d.plan || {})[a.section] = Object.assign({}, a.values); return {}; },
	'uci.delete': () => ({}),
	'uci.revert': (d) => { d.plan = null; return {}; },
	'uci.apply': (d) => {
		Object.keys(d.plan || {}).forEach((s) => { const r = d.radios['phy' + s.slice(5) + '-ap0'], v = d.plan[s]; if (v.channel !== 'auto') r[1] = +v.channel; r[3] = v.htmode; r[2] = +/\d+$/.exec(v.htmode)[0]; if (v.txpower) r[4] = +v.txpower; });
		d.plan = null;
		d.back = Date.now() + 9000;
		return {};
	},
	'uci.confirm': () => ({}),
	'system.reboot': (d) => { d.away = Date.now() + 40000; return {}; },
	'session.access': () => ({}),
	'session.login': () => ({ ubus_rpc_session: 'demo' }),
	'session.destroy': () => ({})
};

WH.demo = {
	kind: K, answers: A, offers, devs,
	here: () => ({ app: 'wrthog', version: WH.version, id: entry.id }),
	async post(addr, batch) {
		const d = addr ? devs.find((x) => x.addr === addr) : entry;

		await WH.sleep(20 + Math.random() * 40);
		if (!d || d.silent || d.away > Date.now()) throw new Error('unreachable');
		advance();
		return batch.map((q) => {
			if (q.method === 'list') return { id: q.id, result: offers(d) };

			const [, o, m, a] = q.params, f = A[o + '.' + m];

			if (/^hostapd\./.test(o)) return { id: q.id, result: [0, m === 'get_status' ? { status: d.back > Date.now() ? 'DFS' : 'ENABLED', dfs: { cac_active: d.back > Date.now(), cac_seconds_left: Math.round((d.back - Date.now()) / 1000) } } : {}] };

			return f && (offers(d)[o] || {})[m] ? { id: q.id, result: [0, f(d, a || {})] } : { id: q.id, error: { code: -32002 } };
		});
	}
};

// ------------------------------------------------ choose another example

const KINDS = [['voll', () => _('Ganzes Netz')], ['aps', () => _('Fremder Router')], ['solo', () => _('Ein Gerät')]];
const TEXT = {
	voll: () => _('Router und drei Access Points mit OpenWrt, usteer und nlbwmon. Alle Module sind aktiv.'),
	aps: () => _('Zwei Access Points hinter einem Anbieter-Router, DAWN statt usteer. Ohne Messwerte der Internetleitung.'),
	solo: () => _('Ein einzelner Access Point nur mit LuCI, ohne Zusatzdienst. Der Verlauf beginnt erst beim Öffnen.')
};

WH.does.example = (k) => {
	WH.keep('demo', k);
	if (!known(asked)) return location.reload();

	const q = new URLSearchParams(location.search);

	q.set('demo', k);
	location.search = q;
};

WH.card({
	page: 'home', id: 'example', order: 1, wide: true,
	html: () => h`${WH.segments(KINDS.map(([k, t]) => [k, t()]), K, 'example')}<p class="note">${TEXT[K]()}</p>`
});

advance();

})();
