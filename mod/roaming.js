// SPDX-License-Identifier: Apache-2.0
//
// Module "roaming": how well every access point hears a device. The answer
// comes from usteer or from DAWN, whichever runs here. Both also tell about
// access points that do not run Wrthog yet.

'use strict';

(() => {

const { _, net } = WH, st = net.store;

const hear = (c, key, signal, t) => {
	c.hear[key] = signal;
	(c.hearAt = c.hearAt || {})[key] = t;
};

// Devices on an access point that cannot be asked itself.
const connected = (c, key, signal, t) => {
	if (c.seenAt === t) return;
	st.set(`c/${c.id}/w`, key, t);
	st.set(`c/${c.id}/s`, signal, t);
	Object.assign(c, { node: key.split('/')[0], radio: key, retry: null, linkDown: null, linkUp: null, since: null });
};

const radio = (n, name, f, ssid, bssid, busy, t) => {
	const r = n.radios[name] = n.radios[name] || { key: n.id + '/' + name, name, width: null, mode: '', power: null };

	Object.assign(r, { band: WH.bandOf(f), ch: WH.channelOf(f), ssid, bssid: (bssid || '').toLowerCase() });
	if (busy != null) st.set('r/' + r.key, busy, t);
};

const own = (n) => n.online && n.active.some((m) => m.id === 'wifi');

WH.module({
	id: 'roaming',
	icon: 'swap_vert',
	title: () => _('Roaming'),
	about: () => _('Wie gut jeder Access Point ein Gerät hört'),
	needs: ['usteer.get_clients', 'dawn.get_network'],
	missing: () => _('usteer oder DAWN fehlt'),
	pkg: 'usteer',
	every: 2,

	when: (n) => WH.fits({ needs: ['iwinfo.assoclist', 'hostapd.'] }, n),

	ask: (n) => n.has('usteer.get_clients')
		? [['usteer', 'get_clients'], ['usteer', 'remote_info']]
		: [['dawn', 'get_network'], ['dawn', 'get_hearing_map']],

	read(n, [a, b], { t }) {
		if (a.error) return;
		if (!n.has('usteer.get_clients')) return dawn(n, a, b, t);

		WH.roamingBy = 'usteer';

		// "192.168.1.3#hostapd.phy1-ap0" is a radio of another access point
		const place = (name) => {
			const cut = name.indexOf('#'), dev = name.slice(cut + 1).replace(/^hostapd\./, '');

			return cut < 0 ? { n, dev } : { n: WH.byAddr(name.slice(0, cut)) || WH.seen(name.slice(0, cut), { via: ['usteer'] }), dev, far: true };
		};

		for (const name of b.error ? [] : Object.keys(b)) {
			const p = place(name), i = b[name];

			if (own(p.n) || !i.freq) continue;
			radio(p.n, p.dev, i.freq, i.ssid, i.bssid, i.load > 0 ? i.load : null, t);
			if (i.noise) p.n.radios[p.dev].noise = i.noise;
		}

		for (const mac of Object.keys(a))
			for (const name of Object.keys(a[mac])) {
				const p = place(name), x = a[mac][name], key = p.n.id + '/' + p.dev;

				// every access point knows best what it hears itself
				if (p.far && own(p.n) && p.n.has('usteer.get_clients')) continue;
				if (!x.connected && !net.clients.has(WH.idOf(mac))) continue;
				if (!(x.signal < 0)) continue;

				const c = WH.client(mac);

				hear(c, key, x.signal, t);
				if (x.connected && !own(p.n)) connected(c, key, x.signal, t);
			}
	},

	settle(t) {
		for (const c of net.clients.values()) {
			for (const k of Object.keys(c.hear)) if (t - c.hearAt[k] > 180e3) delete c.hear[k];

			const i = st.index(t), far = c.radio && WH.node(c.node);

			// asked only every other time: keep the last answer until the next one
			if (far && !far.online && c.hearAt && t - c.hearAt[c.radio] < 45e3 && WH.where(c, i) == null) connected(c, c.radio, c.hear[c.radio], t);

			const w = WH.where(c, i), s = st.at(`c/${c.id}/s`, i);

			if (w && s != null && Object.keys(c.hear).length) hear(c, w, s, t);
		}
	}
});

function dawn(n, a, map, t) {
	WH.roamingBy = 'DAWN';

	const place = {};

	for (const ssid of Object.keys(a))
		for (const bssid of Object.keys(a[ssid])) {
			const x = a[ssid][bssid], b = bssid.toLowerCase();
			let node = null, dev = x.iface || b;

			for (const o of net.nodes.values())
				for (const k of Object.keys(o.radios)) if (o.radios[k].bssid === b) { node = o; dev = k; }

			if (!node && x.hostname) node = Array.from(net.nodes.values()).find((o) => o.name === x.hostname) || WH.seen(x.hostname, { name: x.hostname, via: ['dawn'] });
			if (!node) continue;

			place[b] = node.id + '/' + dev;
			if (own(node)) continue;
			radio(node, dev, x.freq, ssid, b, x.channel_utilization ? x.channel_utilization / 255 * 100 : null, t);

			for (const mac of Object.keys(x))
				if (/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(mac) && x[mac].signal < 0) connected(WH.client(mac), place[b], x[mac].signal, t);
		}

	for (const ssid of map.error ? [] : Object.keys(map))
		for (const mac of Object.keys(map[ssid]))
			for (const bssid of Object.keys(map[ssid][mac])) {
				const s = map[ssid][mac][bssid].signal, key = place[bssid.toLowerCase()], c = net.clients.get(WH.idOf(mac));

				if (c && key && s < 0) hear(c, key, s, t);
			}
}

})();
