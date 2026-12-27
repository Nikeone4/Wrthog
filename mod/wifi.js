// SPDX-License-Identifier: Apache-2.0
//
// Module "wifi": access points, radios and everything about the people's
// devices. Reads iwinfo; where that is missing, hostapd alone will do.

'use strict';

(() => {

const { h, raw, _, net, clamp, num } = WH, st = net.store;

WH.page({ id: 'devices', order: 2, icon: 'devices', title: () => _('Geräte') });
WH.page({ id: 'wifi', order: 3, icon: 'wifi', title: () => _('WLAN') });

const bandOf = WH.bandOf = (f) => f < 3000 ? 2 : f < 5945 ? 5 : f < 7200 ? 6 : 60;
WH.bandName = (b) => b === 2 ? '2,4 GHz'.replace(',', WH.code === 'de' ? ',' : '.') : b + ' GHz';
WH.channelOf = (f) => f === 2484 ? 14 : f < 3000 ? (f - 2407) / 5 : f < 5945 ? (f - 5000) / 5 : (f - 5950) / 5;

const MINUTE = 60e3;
const s8 = (v) => v > 127 && v < 256 ? v - 256 : v;
const idOf = WH.idOf = (mac) => mac.toLowerCase().replace(/[^0-9a-f]/g, '');

WH.macOf = (id) => (id.match(/../g) || []).join(':');

WH.client = (mac) => {
	const id = idOf(mac);
	let c = net.clients.get(id);

	if (!c) net.clients.set(id, c = { id, mac: id.replace(/(..)(?=.)/g, '$1:'), hear: {}, radio: null });
	return c;
};

// where a device was at sample i: "node/interface", or "node/#port" for a cable
WH.where = (c, i) => st.at(`c/${c.id}/w`, i);
WH.whereNode = (c, i) => { const w = WH.where(c, i); return w == null ? null : w.slice(0, w.indexOf('/')); };
WH.wired = (c, i) => { const w = WH.where(c, i); return w != null && w.includes('/#'); };
WH.online = (i) => Array.from(net.clients.values()).filter((c) => WH.where(c, i) != null);

// ------------------------------------------------------------------- module

// hostapd only tells the operating class, which says how wide the channel is
const WIDE = { 83: 40, 84: 40, 116: 40, 117: 40, 119: 40, 120: 40, 122: 40, 123: 40, 126: 40, 127: 40, 132: 40, 128: 80, 130: 80, 133: 80, 129: 160, 134: 160, 137: 320 };

const radioOf = (n, d) => {
	const i = d.info, f = i.frequency || i.freq;

	if (!f) return null;

	const r = n.radios[d.name] = n.radios[d.name] || { key: n.id + '/' + d.name, name: d.name };

	Object.assign(r, { band: bandOf(f), ch: i.channel || WH.channelOf(f), center: i.center_chan1 || null, mode: i.htmode || '', width: +((/(\d+)$/.exec(i.htmode || '') || [])[1] || 0) || (i.op_class ? WIDE[i.op_class] || 20 : null), power: i.txpower == null ? null : i.txpower, ssid: i.ssid, bssid: (i.bssid || '').toLowerCase(), open: i.encryption ? i.encryption.enabled === false : null });
	return r;
};

function heard(n, d, m, t, dt) {
	const c = WH.client(m.mac), r = n.radios[d.name], old = d.prev && d.prev[c.id], k = `c/${c.id}/`;

	// right after a change two access points list the same device: the one that
	// heard it last is right
	if (c.seenAt === t && c.node !== n.id && c.idle != null && m.idle != null && m.idle > c.idle) return;

	(d.next = d.next || {})[c.id] = m;

	let down = null, up = null;

	if (old && dt > 0 && m.tx >= old.tx && m.rx >= old.rx) { down = (m.tx - old.tx) * 8 / 1e6 / dt; up = (m.rx - old.rx) * 8 / 1e6 / dt; }
	// a single second says little about lost packets, the last minute does
	m.past = (old ? old.past : []).filter((x) => t - x.t < MINUTE && m.sent >= x.sent && m.again >= x.again);
	if (m.past.length && m.sent - m.past[0].sent > 40) c.retry = clamp((m.again - m.past[0].again) / (m.sent - m.past[0].sent + m.again - m.past[0].again) * 100, 0, 100);
	else if (!old) c.retry = null;
	m.past.push({ t, sent: m.sent, again: m.again });

	Object.assign(c, { node: n.id, radio: r ? r.key : n.id + '/' + d.name, ssid: r && r.ssid, band: r && r.band, std: m.std || c.std, since: m.since, idle: m.idle, linkDown: m.linkDown, linkUp: m.linkUp, total: m.rx + m.tx, seenAt: t });
	st.set(k + 'w', c.radio, t);
	st.set(k + 's', m.signal, t);
	st.set(k + 'd', down, t);
	st.set(k + 'u', up, t);
	st.set(k + 'x', c.retry == null ? null : c.retry, t);
}

// how much of the last minute the channel was in use
const airtime = (d, s, t) => {
	const l = d.survey = (d.survey || []).filter((x) => t - x.t < MINUTE && s.active_time >= x.active_time), o = l[0];

	l.push({ t, active_time: s.active_time, busy_time: s.busy_time });
	return o && s.active_time > o.active_time ? clamp((s.busy_time - o.busy_time) / (s.active_time - o.active_time) * 100, 0, 100) : null;
};

const generation = (a, b) => a.eht || b.eht ? 7 : a.he || b.he ? 6 : a.vht || b.vht ? 5 : 4;

WH.module({
	id: 'wifi',
	icon: 'wifi',
	title: () => _('WLAN'),
	about: () => _('Funkmodule, verbundene Geräte, Signal und Kanäle'),
	needs: ['iwinfo.assoclist', 'hostapd.'],
	missing: () => _('kein WLAN auf diesem Gerät'),

	async open(n) {
		const devs = [];

		n.radios = {};
		n.uplink = null;

		if (n.has('iwinfo.devices')) {
			const [d] = await n.call([['iwinfo', 'devices']]), names = d.devices || [], info = await n.call(names.map((x) => ['iwinfo', 'info', { device: x }]));

			names.forEach((name, k) => { if (!info[k].error) devs.push({ name, info: info[k] }); });
		}

		// no iwinfo here: hostapd knows its own networks
		if (!devs.some((d) => d.info.mode === 'Master')) {
			const names = n.objects('hostapd.').map((o) => o.slice(8)), info = await n.call(names.map((x) => ['hostapd.' + x, 'get_status']));

			names.forEach((name, k) => devs.push({ name, hostapd: true, info: Object.assign({ mode: 'Master' }, info[k].error ? {} : info[k]) }));
		}

		n.wifi = devs;
		devs.forEach((d) => {
			if (d.info.mode === 'Master') radioOf(n, d);
			else if (d.info.mode === 'Client' && d.info.bssid) n.uplink = { bssid: d.info.bssid.toLowerCase(), signal: d.info.signal, band: bandOf(d.info.frequency || 5180) };
		});
	},

	ask(n) {
		const list = [];

		n.plan = [];
		for (const d of n.wifi || []) {
			if (d.hostapd) { list.push(['hostapd.' + d.name, 'get_clients'], ['hostapd.' + d.name, 'get_status']); n.plan.push([d, 2]); continue; }

			const more = n.rounds % 12 === 0 && n.rounds > 0;

			if (d.info.mode === 'Master') { list.push(['iwinfo', 'assoclist', { device: d.name }], ['iwinfo', 'survey', { device: d.name }]); n.plan.push([d, more ? 3 : 2]); } else if (more) n.plan.push([d, 1]);
			if (more) list.push(['iwinfo', 'info', { device: d.name }]);
		}
		return list;
	},

	read(n, a, { t, dt }) {
		let k = 0;

		for (const [d, c] of n.plan) {
			const x = a.slice(k, k + c);

			k += c;
			d.next = {};

			if (d.hostapd) {
				if (!x[1].error) { Object.assign(d.info, x[1]); radioOf(n, d); }

				const u = x[1].airtime && x[1].airtime.utilization, r = n.radios[d.name];

				if (r && u) st.set('r/' + r.key, d.busy = d.busy == null ? u / 2.55 : d.busy * 0.8 + u / 2.55 * 0.2, t);
				Object.keys(x[0].clients || {}).forEach((mac) => {
					const m = x[0].clients[mac], b = m.bytes || {};

					if (m.assoc === false) return;
					heard(n, d, { mac, signal: m.signal, tx: b.tx || 0, rx: b.rx || 0, sent: 0, again: 0, std: generation(m, m), linkDown: m.rate && m.rate.tx, linkUp: m.rate && m.rate.rx }, t, dt);
				});
				d.prev = d.next;
				continue;
			}

			const info = c === 3 ? x[2] : c === 1 ? x[0] : null;

			if (info && !info.error) {
				d.info = info;
				if (info.mode === 'Master') radioOf(n, d);
				else if (info.mode === 'Client' && info.bssid) n.uplink = { bssid: info.bssid.toLowerCase(), signal: info.signal, band: bandOf(info.frequency || 5180) };
			}
			if (c === 1) continue;

			const r = n.radios[d.name], s = (x[1].results || []).find((q) => q.mhz === d.info.frequency && q.active_time > 0);

			if (r && s) {
				const busy = airtime(d, s, t);

				if (busy != null) st.set('r/' + r.key, busy, t);
				r.noise = s.noise ? s8(s.noise) : r.noise;
			}

			(x[0].results || []).forEach((m) => {
				const rx = m.rx || {}, tx = m.tx || {};

				heard(n, d, { mac: m.mac, signal: m.signal, tx: tx.bytes || 0, rx: rx.bytes || 0, sent: tx.packets || 0, again: tx.retries || 0, std: generation(rx, tx), since: m.connected_time, idle: m.inactive, linkDown: tx.rate, linkUp: rx.rate }, t, dt);
			});
			d.prev = d.next;
		}
	},

	settle(t) {
		const i = st.index(t);
		let d = null, u = null;

		for (const c of net.clients.values()) {
			// a device that did not answer in time keeps its last picture for a moment
			if (WH.where(c, i) == null && i > 0) {
				const w = WH.where(c, i - 1), n = w && WH.node(w.slice(0, w.indexOf('/')));

				if (n && n.online && n.at < t && t - st.T[i - 1] < 60e3) for (const k of ['w', 's']) st.set(`c/${c.id}/${k}`, st.at(`c/${c.id}/${k}`, i - 1), t);
			}

			const a = st.at(`c/${c.id}/d`, i), b = st.at(`c/${c.id}/u`, i);

			if (a != null) d = (d || 0) + a;
			if (b != null) u = (u || 0) + b;
		}
		st.set('a/d', d, t);
		st.set('a/u', u, t);
	}
});

// ------------------------------------------------------------------ quality
// The weakest part counts most, so the number points to the cause.

const line = (x, pts) => {
	for (let k = 1; k < pts.length; k++) if (x >= pts[k][0]) { const [a, b] = pts[k - 1], [c, d] = pts[k]; return d + (x - c) / (a - c) * (b - d); }
	return pts[pts.length - 1][1];
};

WH.quality = (c, i) => {
	const w = WH.where(c, i), s = st.at(`c/${c.id}/s`, i);

	if (w == null) return null;
	if (w.includes('/#')) return { v: 100, parts: [], why: _('Kabelverbindung') };
	if (s == null) return null;

	const busy = st.at('r/' + w, i), again = st.at(`c/${c.id}/x`, i), p = [{ id: 's', v: clamp(line(s, [[-55, 100], [-67, 82], [-72, 62], [-80, 28], [-90, 0]]), 0, 100), why: _('Signal schwach') }];

	if (busy != null) p.push({ id: 'b', v: busy <= 45 ? 100 : clamp(100 - (busy - 45) * 1.5, 0, 100), why: _('Kanal voll') });
	// every fifth packet twice is normal, Wi-Fi picks its speed that way
	if (again != null) p.push({ id: 'x', v: clamp(100 - Math.max(0, again - 20) * 1.9, 0, 100), why: _('viele Wiederholungen') });

	const low = p.reduce((a, b) => b.v < a.v ? b : a), v = Math.round(low.v * 0.7 + p.reduce((a, b) => a + b.v, 0) / p.length * 0.3);

	return { v, id: low.id, parts: p, why: v >= 75 ? _('Verbindung in Ordnung') : low.why };
};

WH.nodeQuality = (id, i) => {
	const q = WH.online(i).filter((c) => WH.whereNode(c, i) === id && !WH.wired(c, i)).map((c) => WH.quality(c, i)).filter(Boolean);

	return q.length ? Math.round(q.reduce((a, x) => a + x.v, 0) / q.length) : null;
};

const signalWord = (s) => s >= -60 ? _('sehr gut') : s >= -70 ? _('gut') : s >= -76 ? _('mäßig') : _('schwach');
const signalTone = (s) => s >= -70 ? 'good' : s >= -76 ? 'warn' : 'bad';

// ---------------------------------------------------------------- roaming log

WH.roams = (c) => {
	if (c.roamsAt === net.readyAt) return c.roamList;

	const a = st.get(`c/${c.id}/w`) || [], s = st.get(`c/${c.id}/s`) || [], r = [];
	let p = -1;

	for (let i = 0; i < a.length; i++) {
		if (a[i] == null) continue;
		if (p >= 0 && a[i] !== a[p] && !a[i].includes('/#') && !a[p].includes('/#')) r.push({ t: st.T[i], from: a[p], to: a[i], s0: s[p], s1: s[i] });
		p = i;
	}
	c.roamsAt = net.readyAt;
	return (c.roamList = r);
};

// one radio can carry several networks: every channel of a device only once
const channelsOf = (n) => Object.keys(n.radios).map((k) => n.radios[k]).filter((r, i, l) => l.findIndex((x) => x.band === r.band && x.ch === r.ch) === i);

WH.radio = (key) => { const k = key.indexOf('/'), n = WH.node(key.slice(0, k)); return (n && n.radios[key.slice(k + 1)]) || null; };
WH.radioText = (key) => { const r = WH.radio(key), n = WH.nodeName(key.slice(0, key.indexOf('/'))); return r ? `${n}, ${WH.bandName(r.band)}` : n; };

const late = (r) => r.s0 <= -73, sameNode = (r) => r.from.split('/')[0] === r.to.split('/')[0];

// ------------------------------------------------------------------ devices

WH.clientName = (c) => {
	const l = WH.labelOf(c.id), x = WH.identify ? WH.identify(c) : {}, hint = WH.dull && WH.dull(c.hint) ? null : c.hint;

	return l.name || hint || x.name || (x.vendor || (parseInt(c.id.slice(0, 2), 16) & 2 ? _('Gerät mit privater Adresse') : _('Gerät'))) + ' ' + c.mac.slice(-5);
};
WH.clientIcon = (c) => WH.labelOf(c.id).icon || (WH.guessIcon && WH.guessIcon(c)) || 'devices_other';

const flow = (c, i) => (st.at(`c/${c.id}/d`, i) || 0) + (st.at(`c/${c.id}/u`, i) || 0);

WH.clientRow = (c, i) => {
	const q = WH.quality(c, i), d = st.at(`c/${c.id}/d`, i), w = WH.where(c, i), wire = WH.wired(c, i), r = w && WH.radio(w);

	return WH.row({
		icon: WH.clientIcon(c), tone: w ? '' : 'off', title: WH.clientName(c), act: 'open|client|' + c.id,
		sub: !w ? _('nicht verbunden') : wire ? _('Kabel an {name}', { name: WH.nodeName(WH.whereNode(c, i)) }) : [WH.nodeName(WH.whereNode(c, i)), r && WH.bandName(r.band), WH.dbm(st.at(`c/${c.id}/s`, i))].filter(Boolean).join(', '),
		end: q && !wire ? h`${WH.badge(q.v)}${d == null ? '' : WH.rate(d)}` : null
	});
};

// One row of filters. Those with many values open a list to choose from.
const V = WH.view;
const places = (i) => WH.sortedNodes().map((n) => [n.id, n.label, WH.nodeIcon(n), WH.online(i).filter((c) => WH.whereNode(c, i) === n.id).length]).filter((x) => x[3]);
const PICK = {
	place: { title: () => _('Verbunden mit'), icon: 'wifi_tethering', list: places, get: () => (WH.node(V.filter) ? V.filter : null), set: (k) => { V.filter = k || 'all'; } },
	tag: { title: () => _('Tag'), icon: 'sell', list: (i) => WH.allTags(WH.online(i)).map(([t, n]) => [t, WH.tagName(t), WH.tagIcon(t), n]), get: () => V.tag, set: (k) => { V.tag = k; } },
	net: { title: () => _('Netz'), icon: 'lan', list: (i) => (WH.nets && WH.nets().length > 1 ? WH.nets() : []).map((x) => [x.id, WH.netText(x), 'lan', WH.online(i).filter((c) => WH.netOf(c, i) === x).length]), get: () => V.net, set: (k) => { V.net = k; } }
};

const picker = (k, i) => {
	const p = PICK[k], l = p.list(i), now = p.get(), on = l.find((x) => x[0] === now);

	if (now && !on) p.set(null);
	return l.length < 2 ? '' : h`<button class="chip tap" data-do="open|pick|${k}" aria-haspopup="dialog" aria-pressed="${String(!!on)}">${WH.icon(on ? 'check' : p.icon)}${on ? on[1] : p.title()}${WH.icon('arrow_drop_down')}</button>`;
};

WH.sheets.pick = (k) => {
	const p = PICK[k], i = WH.i();

	return p && {
		title: p.title(),
		parts: [{ key: 'list', html: WH.list([['', _('Alle'), 'devices_other', WH.online(i).length], ...p.list(i)].map(([id, t, icon, n]) => { const on = (p.get() || '') === id; return WH.row({ icon: on ? 'check' : icon, tone: on ? 'good' : 'primary', title: t, end: n, act: `pick|${k}|${id}` }); })) }]
	};
};
WH.does.pick = (k, id) => { PICK[k].set(id || null); WH.close(); WH.render(); };
WH.does.showtag = (t) => { V.tag = t; V.net = null; V.filter = 'all'; WH.does.go('devices'); };

WH.card({
	page: 'devices', id: 'search', order: 1, wide: true,
	when: () => net.clients.size > 0,
	html: () => {
		const i = WH.i(), on = (k) => V.filter === k && (k !== 'all' || !(V.tag || V.net)), chip = (k, t) => h`<button class="chip tap" data-do="filter|${k}" aria-pressed="${String(on(k))}">${on(k) ? WH.icon('check') : ''}${t}</button>`;

		return h`<label class="search">${WH.icon('search')}<input type="search" data-input="q" value="${V.q}" placeholder="${_('Name, IP- oder MAC-Adresse')}" aria-label="${_('Geräte suchen')}"></label>
			<div class="chips" role="group">${chip('all', _('Alle'))}${chip('odd', _('Auffällig'))}${picker('tag', i)}${picker('net', i)}${picker('place', i)}${WH.online(i).some((c) => WH.wired(c, i)) ? chip('wire', _('Kabel')) : ''}${chip('off', _('Offline'))}</div>
			${WH.segments([['score', _('Schwächste')], ['flow', _('Aktivste')], ['name', _('Name')]], V.sort, 'sort')}`;
	}
});

WH.inputs.q = (v) => { WH.view.q = v; WH.render(); };

WH.card({
	page: 'devices', id: 'list', order: 2, wide: true,
	when: () => net.clients.size > 0,
	html: () => {
		const i = WH.i(), q = V.q.trim().toLowerCase(), all = Array.from(net.clients.values()).map((c) => ({ c, q: WH.quality(c, i), w: WH.whereNode(c, i), name: WH.clientName(c) }));
		const l = all.filter((x) => (!q || [x.name, x.c.hint, x.c.ip, x.c.mac, x.c.ssid].join(' ').toLowerCase().includes(q)) && (V.filter === 'all' ? x.w != null || q : V.filter === 'off' ? x.w == null : V.filter === 'odd' ? x.q && x.q.v < 75 : V.filter === 'wire' ? WH.wired(x.c, i) : x.w === V.filter) && (!V.tag || WH.tagsOf(x.c).includes(V.tag)) && (!V.net || WH.netOf(x.c, i) === WH.netById(V.net)));

		l.sort((a, b) => (b.w ? 1 : 0) - (a.w ? 1 : 0) || (V.sort === 'name' ? 0 : V.sort === 'flow' ? flow(b.c, i) - flow(a.c, i) : (a.q ? a.q.v : 101) - (b.q ? b.q.v : 101)) || a.name.localeCompare(b.name));
		return h`${WH.head(l.length === 1 ? _('1 Gerät') : _('{n} Geräte', { n: l.length }))}${WH.list(l.slice(0, 200).map((x) => WH.clientRow(x.c, i)), _('Kein Gerät passt zu dieser Auswahl.'))}`;
	}
});

// ---------------------------------------------------------------- first page

const throughput = (id) => h`<div class="panel">${WH.chart(id, { h: 150, unit: 'Mbit/s', label: _('Durchsatz im WLAN'), series: [{ name: _('zu den Geräten'), key: 'a/d', color: 'var(--down)', fill: true }, { name: _('von den Geräten'), key: 'a/u', color: 'var(--up)' }] })}<div class="legend"><span><i style="background:var(--down)"></i>${_('zu den Geräten')}</span><span><i style="background:var(--up)"></i>${_('von den Geräten')}</span><span>Mbit/s</span></div></div>`;

WH.card({
	page: 'home', id: 'hero-wifi', order: 10, wide: true,
	when: () => !WH.wan && net.store.get('a/d'),
	html: () => {
		const i = WH.i(), on = WH.online(i).filter((c) => !WH.wired(c, i)), q = on.map((c) => WH.quality(c, i)).filter(Boolean), aps = WH.sortedNodes().filter(WH.isAp).length;

		return h`<div class="hero"><h1>${on.length === 1 ? _('1 Gerät im WLAN') : _('{n} Geräte im WLAN', { n: on.length })}</h1><p>${WH.isLive() ? _('Gerade eben') : WH.when(WH.view.t)}, ${aps === 1 ? _('1 Access Point') : _('{n} Access Points', { n: aps })}</p>
			<div class="figures"><div><b>${WH.rate(WH.recent('a/d', i))}</b><span>${_('zu den Geräten')}</span></div><div><b>${WH.rate(WH.recent('a/u', i))}</b><span>${_('von den Geräten')}</span></div><div><b>${q.length ? WH.pct(Math.round(q.reduce((a, x) => a + x.v, 0) / q.length)) : '–'}</b><span>${_('Erlebnis')}</span></div><div><b>${num(q.filter((x) => x.v < 75).length)}</b><span>${_('Auffällig')}</span></div></div>${throughput('home-wifi')}</div>`;
	}
});

WH.card({
	page: 'home', id: 'top', order: 50,
	when: () => WH.online(WH.i()).some((c) => flow(c, WH.i()) > 0),
	html: () => { const i = WH.i(); return h`${WH.head(_('Aktivste Geräte'), WH.button(_('Alle'), { act: 'go|devices', kind: 'text' }))}${WH.list(WH.online(i).sort((a, b) => flow(b, i) - flow(a, i)).slice(0, 5).map((c) => WH.clientRow(c, i)))}`; }
});

// ------------------------------------------------------------------- events

WH.events = () => {
	if (WH.events.at === net.readyAt) return WH.events.list;

	const l = [];

	for (const c of net.clients.values()) {
		const r = WH.roams(c), name = WH.clientName(c);

		r.forEach((x, k) => {
			if (sameNode(x)) return;
			if (late(x)) l.push({ t: x.t, tone: 'warn', icon: 'schedule', title: _('{name} hing zu lange an {ap}', { name, ap: WH.nodeName(x.from.split('/')[0]) }), act: 'open|client|' + c.id });
			else if (k >= 3 && x.t - r[k - 3].t < 6e6) l.push({ t: x.t, tone: 'warn', icon: 'sync', title: _('{name} springt zwischen Access Points', { name }), act: 'open|client|' + c.id });
			else l.push({ t: x.t, tone: 'off', icon: 'swap_vert', title: _('{name} wechselt zu {ap}', { name, ap: WH.nodeName(x.to.split('/')[0]) }), act: 'open|client|' + c.id });
		});
	}
	if (WH.wanEvents) l.push(...WH.wanEvents());
	l.sort((a, b) => b.t - a.t);
	WH.events.at = net.readyAt;
	return (WH.events.list = l);
};

WH.card({
	page: 'home', id: 'events', order: 60,
	html: () => {
		const until = WH.view.t === null ? Infinity : WH.view.t, l = WH.events().filter((e) => e.t <= until).slice(0, 6);

		return h`${WH.head(_('Ereignisse'))}${WH.list(l.map((e) => WH.row({ icon: e.icon, tone: e.tone, title: e.title, sub: WH.when(e.t), act: e.act || 'at|' + e.t, wrap: true })), _('Bis jetzt ist nichts passiert.'))}`;
	}
});

// -------------------------------------------------------------------- rules

const nearest = (c, i) => {
	const me = WH.whereNode(c, i), all = Object.keys(c.hear).filter((k) => k.split('/')[0] !== me).sort((a, b) => c.hear[b] - c.hear[a]);

	return all.length ? { key: all[0], s: c.hear[all[0]] } : null;
};

// the mean of the last minutes, so that a single download is no alarm
const lately = WH.lately = (key, i, ms) => {
	const a = st.get(key) || [], from = st.T[i] - ms;
	let sum = 0, n = 0;

	for (let k = i; k >= 0 && st.T[k] >= from; k--) if (a[k] != null) { sum += a[k]; n++; }
	return n ? sum / n : null;
};

WH.rules.push((i) => {
	// a full channel is a matter of the access point, not of each device
	const r = WH.online(i).map((c) => ({ c, q: WH.quality(c, i) })).filter((x) => x.q && x.q.v < 50 && x.q.id !== 'b').sort((a, b) => a.q.v - b.q.v).slice(0, 4).map(({ c, q }) => {
		const s = st.at(`c/${c.id}/s`, i), n = WH.isLive() && nearest(c, i);

		return { tone: 'bad', icon: WH.clientIcon(c), title: `${WH.clientName(c)}: ${q.why}`, text: `${WH.nodeName(WH.whereNode(c, i))}, ${WH.dbm(s)}` + (n && n.s - s >= 8 ? '. ' + _('{ap} hört es besser', { ap: WH.nodeName(n.key.split('/')[0]) }) : ''), act: 'open|client|' + c.id };
	});
	// full or shared channels are up to the recommendations (advise.js)
	for (const n of net.nodes.values())
		for (const k of Object.keys(n.radios))
			if (n.radios[k].open) r.push({ tone: 'bad', icon: 'lock', title: _('{name}: WLAN ohne Passwort', { name: n.label }), text: n.radios[k].ssid || '', act: 'open|node|' + n.id });
	return r;
});

// ------------------------------------------------------------- device sheet

const parts = [];

WH.clientPart = (p) => { parts.push(p); parts.sort((a, b) => a.order - b.order); };

WH.sheets.client = (id) => {
	const c = net.clients.get(id), i = WH.i();

	return c ? { title: WH.clientName(c), parts: parts.map((p) => { const html = p.html(c, i); return html && { key: p.id, html }; }) } : null;
};

WH.clientPart({
	id: 'state', order: 1,
	html(c, i) {
		const q = WH.quality(c, i), off = WH.where(c, i) == null;

		if (off) return h`<div class="status"><span class="lead off" style="width:64px;height:64px">${WH.icon(WH.clientIcon(c))}</span><div><h3>${WH.isLive() ? _('Gerade nicht verbunden') : _('Zu diesem Zeitpunkt nicht verbunden')}</h3><p>${c.seenAt ? _('Zuletzt gesehen {t}', { t: WH.when(c.seenAt) }) : ''}</p></div></div>`;
		if (!q || !q.parts.length) return h`<div class="status"><span class="lead good" style="width:64px;height:64px">${WH.icon(q ? 'cable' : WH.clientIcon(c))}</span><div><h3>${q ? q.why : _('Verbunden')}</h3><p>${[WH.nodeName(WH.whereNode(c, i)), WH.where(c, i).split('/#')[1]].filter(Boolean).join(', ')}</p></div></div>`;
		return h`<div class="status">${WH.ring(q.v)}<div><h3>${_('Erlebnis {word}', { word: WH.word(q.v) })}</h3><p>${q.why}</p></div></div>`;
	}
});

WH.clientPart({
	id: 'now', order: 2,
	html(c, i) {
		const w = WH.where(c, i), r = w && WH.radio(w);

		if (!w || w.includes('/#')) return null;
		return WH.facts([[_('Verbunden mit'), WH.radioText(w)], [_('WLAN'), (r && r.ssid) || c.ssid || '–'], [_('zum Gerät'), WH.rate(st.at(`c/${c.id}/d`, i))], [_('vom Gerät'), WH.rate(st.at(`c/${c.id}/u`, i))],
			WH.isLive() && c.linkDown && [_('Funkrate hin / zurück'), c.linkDown > 1e6 && c.linkUp > 1e6 ? `${num(c.linkDown / 1e6, 1)} / ${num(c.linkUp / 1e6, 1)} Gbit/s` : `${num(c.linkDown / 1000)} / ${num(c.linkUp / 1000)} Mbit/s`], WH.isLive() && c.since && [_('Verbunden seit'), WH.span(c.since)]]);
	}
});

WH.clientPart({
	id: 'why', order: 3,
	html(c, i) {
		const w = WH.where(c, i);

		if (!w || w.includes('/#')) return null;

		const s = st.at(`c/${c.id}/s`, i), busy = st.at('r/' + w, i), again = st.at(`c/${c.id}/x`, i), n = WH.node(w.split('/')[0]), load = st.at(`n/${n && n.id}/l`, i), l = [], q = WH.quality(c, i), bar = (k) => { const p = q && q.parts.find((x) => x.id === k); return p ? p.v : null; };

		if (c.std) l.push({ tone: 'good', title: _('Gerät'), text: _('WLAN {n}', { n: c.std }) + (WH.isLive() && c.linkDown ? ', ' + _('Funkrate {r}', { r: WH.rate(c.linkDown / 1000) }) : '') });
		if (s != null) l.push({ tone: signalTone(s), title: _('Signal'), text: `${signalWord(s)}, ${WH.dbm(s)}`, bar: bar('s') });
		if (busy != null) l.push({ tone: busy < 55 ? 'good' : busy < 75 ? 'warn' : 'bad', title: _('Kanal'), text: _('{p} der Funkzeit belegt', { p: WH.pct(busy) }), bar: bar('b') });
		if (again != null) l.push({ tone: again < 32 ? 'good' : again < 46 ? 'warn' : 'bad', title: _('Wiederholungen'), text: _('{p} der Pakete mussten neu gesendet werden', { p: WH.pct(again) }), bar: bar('x') });
		if (load != null) l.push({ tone: load < 70 ? 'good' : load < 90 ? 'warn' : 'bad', title: n.label, text: _('Last {p}', { p: WH.pct(load) }) });
		if (WH.wanCheck) { const x = WH.wanCheck(i); if (x) l.push(x); }

		const worst = l.find((x) => x.tone === 'bad') || l.find((x) => x.tone === 'warn');

		return h`<h3>${_('Warum ist es langsam?')}</h3>${WH.steps(l.concat({ tone: worst ? worst.tone : 'good', title: worst ? _('Engstelle: {name}', { name: worst.title }) : _('Keine Engstelle gefunden'), text: worst ? worst.text : _('Alle Stationen vom Gerät bis hierher sind in Ordnung.') }))}`;
	}
});

WH.clientPart({
	id: 'hear', order: 4,
	html(c, i) {
		const all = Object.keys(c.hear).sort((a, b) => c.hear[b] - c.hear[a]);

		if (!WH.isLive() || all.length < 2) return null;
		return h`<h3>${_('So gut hören dich die Access Points')}</h3>${WH.list(all.map((k) => WH.row({ title: WH.radioText(k), sub: k === WH.where(c, i) ? _('verbunden') : null, bar: (c.hear[k] + 95) / 60 * 100, barColor: WH.color(k.split('/')[0]), end: WH.dbm(c.hear[k]) })))}<p class="note">${_('Gemessen von {name}. Einzelne Werte können ein paar Minuten alt sein.', { name: WH.roamingBy || 'usteer' })}</p>`;
	}
});

WH.clientPart({
	id: 'past', order: 5,
	html(c) {
		const [t0, t1] = WH.window(), a = Math.max(0, st.index(t0)), b = st.index(t1), w = st.get(`c/${c.id}/w`), seg = [];

		if (!w || b - a < 3 || !st.get(`c/${c.id}/s`)) return null;
		for (let k = a; k <= b; k++) {
			const id = w[k] == null ? null : w[k].slice(0, w[k].indexOf('/')), last = seg[seg.length - 1], len = k > a ? st.T[k] - st.T[k - 1] : 0;

			if (last && last.id === id) last.len += len; else seg.push({ id, len: len || 1 });
		}

		const sum = seg.reduce((x, y) => x + y.len, 0), apple = c.icon === 'mobile' && /iphone|ipad/i.test(WH.clientName(c) + ' ' + (c.hint || ''));

		return h`<h3>${_('Verlauf')}</h3><div class="panel"><div class="strip">${seg.map((x) => h`<span style="flex:${Math.max(x.len / sum * 1000, 1)};background:${raw(x.id ? WH.color(x.id) : 'var(--surface-container-highest)')}">${x.id && x.len / sum > 0.18 ? WH.nodeName(x.id) : ''}</span>`)}</div>${WH.chart('c-' + c.id, { h: 140, min: -90, max: -30, ticks: [-50, -70, -90], unit: 'dBm', label: _('Signalverlauf'), series: [{ name: _('Signal'), key: `c/${c.id}/s`, color: 'var(--down)' }], ...(apple ? { limit: -70, limitText: _('ab hier sucht ein iPhone einen anderen AP') } : {}) })}</div><p class="note">${_('Signal in dBm. Tippe ins Bild, um zu diesem Zeitpunkt zu springen.')}</p>`;
	}
});

WH.clientPart({
	id: 'roams', order: 6,
	html(c) {
		const r = WH.roams(c);

		if (!r.length) return null;
		return h`<h3>${r.length === 1 ? _('1 Wechsel') : _('{n} Wechsel', { n: r.length })}</h3>${WH.list(r.slice(-8).reverse().map((x) => {
			const gain = x.s1 - x.s0;

			return WH.row({ icon: late(x) ? 'schedule' : 'swap_vert', tone: late(x) ? 'warn' : gain >= 8 ? 'good' : 'off', title: `${WH.nodeName(x.from.split('/')[0])} → ${sameNode(x) ? WH.radioText(x.to) : WH.nodeName(x.to.split('/')[0])}`, sub: `${WH.dbm(x.s0)} → ${WH.dbm(x.s1)}, ${late(x) ? _('zu spät') : gain >= 8 ? _('guter Wechsel') : _('kaum Gewinn')}`, end: WH.when(x.t), act: 'at|' + x.t, wrap: true });
		}))}`;
	}
});

WH.clientPart({
	id: 'walk', order: 8,
	html: (c, i) => !WH.where(c, i) || WH.wired(c, i) || !WH.isLive() ? null : h`<h3>${_('Rundgang')}</h3><div class="panel"><p>${_('Geh mit dem Gerät durch die Wohnung und halte den Empfang je Raum fest. Gemessen wird am Access Point.')}</p><div class="btns">${WH.button(_('Rundgang starten'), { act: 'open|walk|' + c.id, icon: 'directions_walk' })}</div></div>`
});

const ICONS = ['mobile', 'tablet_mac', 'laptop_mac', 'desktop_windows', 'tv', 'cast', 'speaker', 'videocam', 'print', 'deployed_code', 'stadia_controller', 'watch', 'power', 'lightbulb', 'thermostat', 'local_laundry_service', 'kitchen', 'vacuum', 'solar_power', 'ev_station', 'directions_car', 'mode_fan', 'yard', 'pets', 'toys', 'dns', 'memory', 'call', 'router', 'devices_other'];
const iconName = (k) => ({ mobile: _('Handy'), tablet_mac: _('Tablet'), laptop_mac: _('Laptop'), desktop_windows: _('Computer'), tv: _('Fernseher'), cast: _('Streaming-Gerät'), speaker: _('Lautsprecher'), videocam: _('Kamera'), print: _('Drucker'), deployed_code: _('3D-Drucker'), stadia_controller: _('Spielkonsole'), watch: _('Uhr'), power: _('Steckdose'), lightbulb: _('Licht'), thermostat: _('Heizung'), local_laundry_service: _('Waschen und Trocknen'), kitchen: _('Küchengerät'), vacuum: _('Saugroboter'), solar_power: _('Solaranlage'), ev_station: _('Wallbox'), directions_car: _('Auto'), mode_fan: _('Klima und Lüftung'), sensors: _('Sensor'), hub: _('Bridge'), call: _('Telefon'), router: _('Router'), yard: _('Garten'), pets: _('Haustier'), toys: _('Spielzeug'), dns: _('Server'), memory: _('Smart Home'), devices_other: _('Sonstiges') })[k];

WH.clientPart({
	id: 'about', order: 9,
	html: (c) => { const x = WH.identify(c), z = WH.netOf && WH.netOf(c, WH.i()); return h`<h3>${_('Steckbrief')}</h3>${WH.facts([x.icon && [_('Art'), iconName(x.icon)], x.vendor && [_('Hersteller'), x.vendor + (x.chip ? ` (${_('Chip von {name}', { name: x.chip })})` : '')], x.model && [_('Modell'), x.model], x.by && [_('Erkannt'), WH.howKnown(c)], z && [_('Netz'), WH.netText(z)], [_('MAC-Adresse'), c.mac], [_('IP-Adresse'), c.ip || _('unbekannt')], c.std && [_('Standard'), _('WLAN {n}', { n: c.std })], c.total && [_('Übertragen'), WH.volume(c.total)]])}
		<label class="field">${_('Eigener Name')}<input data-change="clientName" data-id="${c.id}" value="${WH.labelOf(c.id).name || ''}" placeholder="${WH.clientName(c)}" maxlength="40"></label>
		<label class="field">${_('Symbol')}<select data-change="clientIcon" data-id="${c.id}"><option value="">${_('automatisch')}</option>${ICONS.map((k) => h`<option value="${k}"${raw(WH.labelOf(c.id).icon === k ? ' selected' : '')}>${iconName(k)}</option>`)}</select></label>`; }
});

WH.inputs.clientName = (v, el) => WH.setLabel(el.dataset.id, v.trim(), WH.labelOf(el.dataset.id).icon || '');
WH.inputs.clientIcon = (v, el) => WH.setLabel(el.dataset.id, WH.labelOf(el.dataset.id).name || '', v);

// --------------------------------------------------------------------- walk

let walk = [];

WH.sheets.walk = (id) => {
	const c = net.clients.get(id), i = st.index(net.readyAt), s = c && st.at(`c/${id}/s`, i), w = c && WH.where(c, i);

	WH.fast = true;
	return {
		title: _('Rundgang'),
		parts: [
			{ key: 'now', html: h`<div class="status"><div class="ring ${s == null ? '' : signalTone(s)}"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="42"/></svg><b style="font-size:22px">${s == null ? '–' : '−' + num(-s)}<small>dBm</small></b></div><div><h3>${s == null ? _('nicht verbunden') : signalWord(s)}</h3><p>${w ? WH.radioText(w) : ''}</p></div></div>` },
			{ key: 'room', html: h`<div class="panel"><h3>${_('Wo bist du gerade?')}</h3><div class="chips" style="margin:0 -16px">${[_('Wohnzimmer'), _('Küche'), _('Schlafzimmer'), _('Kinderzimmer'), _('Bad'), _('Flur'), _('Keller'), _('Garten')].map((r) => h`<button class="chip tap" data-do="mark|${id}|${r}">${r}</button>`)}</div><label class="field">${_('Anderer Raum')}<input id="room" maxlength="30"></label><div class="btns">${WH.button(_('Festhalten'), { act: 'mark|' + id, kind: 'filled' })}</div></div>` },
			walk.length ? { key: 'log', html: h`<h3>${_('Festgehalten')}</h3>${WH.list(walk.map((m) => WH.row({ title: m.room, sub: `${signalWord(m.s)}, ${m.where}`, bar: (m.s + 95) / 60 * 100, barColor: `var(--${signalTone(m.s) === 'bad' ? 'error' : signalTone(m.s)})`, end: WH.dbm(m.s) })))}${walk.some((m) => m.s < -76) ? h`<p class="note">${_('Unter −76 dBm brechen viele Verbindungen ein. Dort hilft ein weiterer Access Point oder mehr Sendeleistung.')}</p>` : ''}` } : null
		]
	};
};
WH.sheets.leave = () => { WH.fast = false; };
WH.does.mark = (id, room) => {
	const i = st.index(net.readyAt), c = net.clients.get(id), s = st.at(`c/${id}/s`, i), name = (room || WH.$('#room').value).trim();

	if (s == null) return WH.say(_('Das Gerät ist gerade nicht verbunden.'));
	if (!name) return WH.say(_('Bitte einen Raum angeben.'));
	walk = walk.filter((m) => m.room !== name).concat({ room: name, s, where: WH.radioText(WH.where(c, i)) }).sort((a, b) => b.s - a.s);
	if (!room) { WH.$('#room').value = ''; WH.$('#room').blur(); }
	WH.render();
};

// ---------------------------------------------------------------- radio page

// every network by its name, however many radios send it
const ssids = () => {
	const m = new Map();

	for (const n of WH.sortedNodes()) for (const k of Object.keys(n.radios)) {
		const r = n.radios[k];

		if (!r.ssid) continue;
		if (!m.has(r.ssid)) m.set(r.ssid, []);
		m.get(r.ssid).push({ n, r });
	}
	return Array.from(m, ([name, on]) => ({ name, on, net: (WH.nets ? WH.nets() : []).find((x) => x.ssids.has(name)) || null, open: on.some((x) => x.r.open) })).sort((a, b) => b.on.length - a.on.length || a.name.localeCompare(b.name));
};
const onSsid = (s, i) => WH.online(i).filter((c) => { const w = WH.where(c, i); return s.on.some((x) => x.r.key === w); });
const bandsOf = (s) => Array.from(new Set(s.on.map((x) => x.r.band))).sort((a, b) => a - b).map((b) => WH.bandName(b).replace(' ', '\u00a0')).join(', ');
const people = (n) => n === 1 ? _('1 Gerät') : _('{n} Geräte', { n });

WH.card({
	page: 'wifi', tab: 'ssids', id: 'ssids', order: 5, wide: true,
	when: () => ssids().length > 0,
	html: () => {
		const i = WH.i();

		return h`${WH.head(_('Funknetze'))}${WH.list(ssids().map((s) => WH.row({ icon: s.open ? 'warning' : s.net && s.net.alone ? 'group' : 'wifi', tone: s.open ? 'bad' : 'primary', title: s.name, sub: [s.net && _('Netz {name}', { name: WH.netText(s.net) }), bandsOf(s), s.open && _('ohne Passwort')].filter(Boolean).join(', '), wrap: true, end: people(onSsid(s, i).length), more: true, act: 'open|ssid|' + s.name })))}`;
	}
});

WH.sheets.ssid = (name) => {
	const s = ssids().find((x) => x.name === name), i = WH.i();

	if (!s) return null;

	const who = onSsid(s, i).sort((a, b) => WH.clientName(a).localeCompare(WH.clientName(b)));

	return { title: s.name, parts: [
		{ key: 'f', html: WH.facts([s.net && [_('Netz'), WH.netText(s.net)], [_('Bänder'), bandsOf(s)], [_('Passwort'), s.open ? _('keines') : _('gesetzt')], s.net && s.net.alone && [_('Geräte untereinander'), _('getrennt')], [_('Geräte'), who.length]]) },
		{ key: 'r', html: h`<h3>${_('Wird gesendet von')}</h3>${WH.list(Array.from(new Set(s.on.map((x) => x.n))).map((n) => WH.row({ icon: WH.nodeIcon(n), color: WH.color(n.id), title: n.label, sub: s.on.filter((x) => x.n === n).map(({ r }) => `${WH.bandName(r.band)}: ${_('Kanal {ch}', { ch: r.ch })}`).join(', '), more: true, act: 'open|node|' + n.id })))}` },
		who.length ? { key: 'w', html: h`<h3>${_('Verbundene Geräte')}</h3>${WH.list(who.slice(0, 100).map((c) => WH.clientRow(c, i)))}` } : null
	] };
};

// all changes of the last hours, not only those that went wrong
WH.card({
	page: 'wifi', tab: 'roaming', id: 'roams', order: 10, wide: true,
	when: () => aps().length > 1,
	html: () => {
		const until = WH.view.t === null ? Infinity : WH.view.t, l = [];

		for (const c of net.clients.values()) for (const x of WH.roams(c)) if (!sameNode(x) && x.t <= until) l.push({ c, x });
		l.sort((a, b) => b.x.t - a.x.t);

		const bad = l.filter((e) => late(e.x)).length;

		return h`${WH.head(_('Wechsel zwischen Access Points'))}${l.length ? WH.facts([[_('Wechsel'), num(l.length)], [_('davon zu spät'), num(bad)], [_('Lenkung'), WH.roamingBy === 'dawn' ? 'DAWN' : WH.roamingBy || _('keine')]]) : ''}<div style="height:12px"></div>${WH.list(l.slice(0, 20).map(({ c, x }) => WH.row({ icon: WH.clientIcon(c), title: WH.clientName(c), sub: `${WH.nodeName(x.from.split('/')[0])} → ${WH.nodeName(x.to.split('/')[0])}, ${WH.dbm(x.s0)} → ${WH.dbm(x.s1)}`, end: h`${late(x) ? h`<span class="score warn">${_('zu spät')}</span>` : ''}${WH.when(x.t)}`, wrap: true, act: 'open|client|' + c.id })), _('In den letzten Stunden hat kein Gerät gewechselt.'))}`;
	}
});

WH.tile({ id: 'online', order: 10, icon: 'devices', when: () => WH.online(WH.i()).length > 0, value: () => num(WH.online(WH.i()).length), text: () => _('Geräte online'), act: () => 'go|devices' });

const fullest = () => { const i = WH.i(); let m = null; for (const n of aps()) for (const r of channelsOf(n)) { const v = st.at('r/' + r.key, i); if (v != null && (!m || v > m.v)) m = { v, r, n }; } return m; };

WH.tile({ id: 'busy', order: 20, icon: 'wifi', when: () => !!fullest(), value: () => WH.pct(Math.round(fullest().v)), text: () => _('Kanal {ch} belegt', { ch: fullest().r.ch }), act: () => 'go|wifi|channels' });

const hop = () => WH.sortedNodes().find((n) => n.online && n.uplink && n.uplink.signal < 0) || null;

WH.tile({ id: 'hop', order: 40, icon: 'cell_tower', when: () => !!hop(), value: () => num(hop().uplink.signal).replace('-', '−'), text: () => _('dBm zu {name}', { name: hop().label }), act: () => 'open|node|' + hop().id });
WH.tile({ id: 'nodes', order: 50, icon: 'router', when: () => aps().length > 0, value: () => num(aps().length), text: () => aps().length === 1 ? _('Access Point') : _('Access Points'), act: () => 'go|devices|infra' });

const aps = () => WH.sortedNodes().filter(WH.isAp);
const bands = () => [2, 5, 6].filter((b) => aps().some((n) => Object.keys(n.radios).some((k) => n.radios[k].band === b)));
const LIST = { 2: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 5: [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165], 6: Array.from({ length: 24 }, (x, k) => 1 + k * 4) };

WH.special.channels = (el) => {
	const w = el.clientWidth, b = +el.dataset.band, H = 176, base = H - 26, all = [];

	if (!w) return;
	for (const n of aps()) for (const k of Object.keys(n.radios)) if (n.radios[k].band === b && !all.some((x) => x.n === n && x.r.ch === n.radios[k].ch)) all.push({ n, r: n.radios[k] });

	const L = LIST[b].filter((c) => b !== 5 || c < 145 || all.some((x) => x.r.ch > 144)), N = b === 2 ? 17 : L.length, u = w / N, X = (c) => b === 2 ? (c + 1) * u : (L.indexOf(c) + 0.5) * u;
	let g = '', row = 0;

	for (const { n, r } of all) {
		let x0, wd;

		if (b === 2) { const wide = r.width >= 40, c = wide ? r.center || r.ch : r.ch; x0 = X(c) - (wide ? 4 : 2) * u; wd = (wide ? 8 : 4) * u; } else { const i = L.indexOf(r.ch), m = Math.max(1, (r.width || 20) / 20); if (i < 0) continue; x0 = Math.floor(i / m) * m * u; wd = m * u; }

		const y = 26 + (row++ % 4) * 24, s = Math.min(8, wd * 0.2), col = WH.color(n.id), tx = clamp(x0 + wd / 2, 48, w - 48);

		g += `<path d="M${x0} ${base}L${x0 + s} ${y}H${x0 + wd - s}L${x0 + wd} ${base}Z" style="fill:${col};stroke:${col}" fill-opacity=".22" stroke-width="2" stroke-linejoin="round"/><text x="${tx}" y="${y - 6}" text-anchor="middle" style="font-weight:500;fill:var(--on-surface)" class="halo">${WH.esc(n.label.slice(0, 16))}</text>`;
	}
	L.forEach((c, i) => { if (b === 2 ? w > 320 || c % 2 : i % (w < 420 ? 4 : 2) === 0) g += `<text x="${X(c)}" y="${H - 7}" text-anchor="middle">${c}</text>`; });
	el.innerHTML = `<svg width="${w}" height="${H}" role="img" aria-label="${WH.esc(_('Belegte Kanäle bei {band}', { band: WH.bandName(b) }))}"><line class="grid" x1="0" x2="${w}" y1="${base}" y2="${base}"/>${g}</svg>`;
};

[2, 5, 6].forEach((b, k) => WH.card({
	page: 'wifi', tab: 'channels', id: 'band' + b, order: 10 + k,
	when: () => bands().includes(b),
	html: () => h`${WH.head(_('Kanäle bei {band}', { band: WH.bandName(b) }))}<div class="panel"><div class="chart" data-draw="channels" data-band="${b}" data-rev="${aps().map((n) => Object.keys(n.radios).map((x) => n.radios[x].ch + '.' + n.radios[x].width)).join()}" style="height:176px"></div></div>`
}));

WH.card({
	page: 'wifi', tab: 'channels', id: 'heat', order: 20, wide: true,
	when: () => { const [a, b] = WH.window(); return b - a > 3 * 3600e3; },
	html: () => {
		const t1 = net.readyAt, hour = Math.floor(t1 / 3600e3) * 3600e3, rows = [];

		for (const n of aps()) for (const r of channelsOf(n)) {
			const a = st.get('r/' + r.key);

			if (!a || !a.some((x) => x != null)) continue;
			rows.push(h`<span title="${n.label}">${n.label} ${r.band === 2 ? (WH.code === 'de' ? '2,4' : '2.4') : r.band}</span>${Array.from({ length: 24 }, (x, j) => {
				const from = hour - (23 - j) * 3600e3, i0 = st.index(from - 1) + 1, i1 = st.index(from + 3600e3);
				let sum = 0, c = 0;

				for (let i = i0; i <= i1; i++) if (a[i] != null) { sum += a[i]; c++; }

				const m = c ? sum / c : null, text = `${n.label}, ${WH.when(from)}: ${WH.pct(m)}`;

				return h`<button data-do="at|${from + 3500e3 > t1 ? t1 : from + 1800e3}" title="${text}" aria-label="${text}">${m == null ? '' : h`<i style="opacity:${clamp(m * 1.2 / 100, 0.06, 1).toFixed(2)}"></i>`}</button>`;
			})}`);
		}
		return rows.length ? h`${WH.head(_('Funkzeit in den letzten 24 Stunden'))}<div class="panel"><div class="heat">${rows}</div><div class="legend"><span>${_('blass: frei')}</span><span>${_('kräftig: belegt')}</span><span>${WH.when(hour - 23 * 3600e3)} – ${WH.when(t1)}</span></div></div>` : '';
	}
});

WH.card({
	page: 'devices', tab: 'infra', id: 'compare', order: 30, wide: true,
	when: () => aps().length > 0,
	html: () => {
		const l = aps(), i = WH.i(), of = (n, b) => Object.keys(n.radios).map((k) => n.radios[k]).filter((r) => r.band === b)[0], line = (t, f) => h`<tr><td>${t}</td>${l.map((n) => h`<td>${f(n)}</td>`)}</tr>`;

		return h`${WH.head(l.length > 1 ? _('Vergleich der Access Points') : _('Dein Access Point'))}<div class="panel table"><table><tr><th></th>${l.map((n) => h`<th><button data-do="open|node|${n.id}">${n.label}</button></th>`)}</tr>
			${line(_('Geräte'), (n) => WH.online(i).filter((c) => WH.whereNode(c, i) === n.id && !WH.wired(c, i)).length)}${line(_('Erlebnis'), (n) => { const v = WH.nodeQuality(n.id, i); return v == null ? '–' : WH.badge(v); })}
			${bands().map((b) => h`${line(_('Kanal {band}', { band: WH.bandName(b) }), (n) => { const r = of(n, b); return r ? `${r.ch}${r.width ? ' / ' + r.width : ''}` : '–'; })}${line(_('belegt {band}', { band: WH.bandName(b) }), (n) => { const r = of(n, b); return r ? WH.pct(st.at('r/' + r.key, i)) : '–'; })}`)}
			${line(_('Last'), (n) => WH.pct(st.at(`n/${n.id}/l`, i)))}</table></div><p class="note">${_('Kanal und Breite in MHz')}</p>`;
	}
});

WH.nodePart({
	id: 'radios', order: 20,
	html(n, i) {
		const groups = [];

		// several networks (SSIDs) on one radio share channel and airtime
		Object.keys(n.radios).forEach((k) => { const r = n.radios[k], g = groups.find((x) => x[0].band === r.band && x[0].ch === r.ch); if (g) g.push(r); else groups.push([r]); });
		if (!groups.length) return null;

		const enough = (k) => { const a = st.get(k); let m = 0; for (let j = a ? a.length - 1 : -1; j >= 0 && m < 3; j--) if (a[j] != null) m++; return m > 2; };
		const netOf = (r) => { const s = n.nw && n.nw.ssids && n.nw.ssids[r.name]; return s ? n.nw.at[s.net] : null; }, on = (r) => WH.online(i).filter((c) => WH.where(c, i) === r.key).length;

		return h`<div class="stack">${groups.map((g) => {
			const r = g[0], many = g.length > 1 || (WH.nets && WH.nets().length > 1);

			return h`<div><h3>${WH.bandName(r.band)}</h3>${WH.facts([[_('Kanal'), r.ch], r.width && [_('Breite'), `${r.width} MHz${r.mode ? ` (${r.mode})` : ''}`], r.power != null && [_('Sendeleistung'), num(r.power) + ' dBm'], r.noise && [_('Rauschen'), WH.dbm(r.noise)], !many && ['SSID', r.ssid || '–']])}${many ? h`<div style="margin-top:8px">${WH.list(g.map((x) => { const z = netOf(x), c = on(x); return WH.row({ icon: 'wifi', tone: 'primary', title: x.ssid || '–', sub: z ? WH.netText(z) : null, end: c === 1 ? _('1 Gerät') : _('{n} Geräte', { n: c }), more: !!z, act: z && 'open|network|' + z.id }); }))}</div>` : ''}${enough('r/' + r.key) ? h`<div class="panel" style="margin-top:8px">${WH.chart('r-' + r.key, { h: 110, min: 0, max: 100, ticks: [0, 50, 100], unit: '%', label: _('Belegte Funkzeit'), series: [{ name: _('belegt'), key: 'r/' + r.key, color: raw(WH.color(n.id)), fill: true }] })}<div class="legend"><span>${_('Belegte Funkzeit in Prozent')}</span></div></div>` : ''}</div>`;
		})}</div>`;
	}
});

WH.nodePart({
	id: 'clients', order: 30,
	html(n, i) {
		const l = WH.online(i).filter((c) => WH.whereNode(c, i) === n.id);

		if (!WH.isAp(n) && !l.length) return null;
		return h`<h3>${_('Verbundene Geräte')}</h3>${WH.list(l.sort((a, b) => ((WH.quality(a, i) || {}).v || 0) - ((WH.quality(b, i) || {}).v || 0)).map((c) => WH.clientRow(c, i)), _('Gerade keine.'))}`;
	}
});

})();
