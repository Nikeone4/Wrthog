// SPDX-License-Identifier: Apache-2.0
//
// Module "internet": the lines to the outside world. It looks for the device
// that is really the router, whatever its interfaces are called, and shows
// nothing at all in a network of plain access points.

'use strict';

(() => {

const { h, _, net, num } = WH, st = net.store;

// { node, lines: [{ name, dev, ip, gw, dns, metric, up, since, mobile, cgnat, nat }], active }
WH.wan = null;

WH.page({ id: 'net', order: 4, icon: 'account_tree', title: () => _('Netzwerk') });

const isDefault = (r) => r.target === '0.0.0.0' && !r.mask;
const between = (ip, a, bits) => { const n = (x) => x.split('.').reduce((s, p) => s * 256 + +p, 0), d = 2 ** (32 - bits); return Math.floor(n(ip) / d) === Math.floor(n(a) / d); };

function lines(all, state) {
	const out = [];
	let inside = 0;

	for (const i of all) {
		if (i.interface === 'loopback') continue;

		const a = (i['ipv4-address'] || [])[0], r = (i.route || []).find(isDefault), ip = a ? a.address : null;

		if (!r) {
			if (i.up && a) inside++;
			// a line that is down has no route any more, but it was one before
			if (i.up || !(state || []).some((l) => l.name === i.interface)) continue;
		}

		out.push({
			name: i.interface, dev: i.l3_device || i.device, up: !!i.up, ip, since: i.uptime,
			gw: r && r.nexthop !== '0.0.0.0' ? r.nexthop : null, dns: (i['dns-server'] || [])[0],
			metric: r ? r.metric || i.metric || 0 : Infinity,
			mobile: /^(qmi|mbim|ncm|3g|modemmanager|directip)$/.test(i.proto) || /^(usb|wwan)\d/.test(i.l3_device || '') || /lte|5g|4g|mobil/i.test(i.interface),
			cgnat: !!ip && between(ip, '100.64.0.0', 10),
			nat: !!ip && (between(ip, '192.168.0.0', 16) || between(ip, '10.0.0.0', 8) || between(ip, '172.16.0.0', 12))
		});
	}

	out.sort((a, b) => a.metric - b.metric);
	return { out, inside };
}

WH.module({
	id: 'internet',
	icon: 'public',
	title: () => _('Internet'),
	about: () => _('Leitungen, Durchsatz, Antwortzeit und Ausfälle'),
	needs: ['network.interface.dump'],

	ask(n) {
		const list = [];

		n.askLines = n.rounds % 6 === 0;
		n.askDevs = n.lines && WH.wan && WH.wan.node === n.id ? n.lines.filter((l) => l.up && l.dev).slice(0, 4) : [];
		if (n.askLines) list.push(['network.interface', 'dump']);
		if (n.askLines && n.has('mwan3.status')) list.push(['mwan3', 'status']);
		n.askDevs.forEach((l) => list.push(['network.device', 'status', { name: l.dev }]));
		return list;
	},

	read(n, a, { t, dt }) {
		if (n.askLines) {
			const dump = a.shift(), mwan = n.has('mwan3.status') ? a.shift() : null;

			if (dump.interface) {
				const { out, inside } = lines(dump.interface, n.lines), first = out.find((l) => l.up);

				n.gateway = first ? first.gw : null;
				// an access point has its default route on the network it serves
				n.lines = first && inside && first.name !== 'lan' ? out : null;
				n.nets = dump.interface.filter((i) => i.up && i['ipv4-address'] && i['ipv4-address'][0] && i.interface !== 'loopback').map((i) => ({ name: i.interface, ip: i['ipv4-address'][0].address, mask: i['ipv4-address'][0].mask, line: !!(i.route || []).find(isDefault) }));

				if (n.lines && mwan && mwan.interfaces)
					n.lines.forEach((l) => { const x = mwan.interfaces[l.name]; if (x && x.status === 'offline') l.lost = true; });
			}
		}

		n.askDevs.forEach((l, k) => {
			const s = a[k] && a[k].statistics;

			if (!s) return;

			const p = (n.lineCount = n.lineCount || {})[l.name], ok = p && dt > 0 && s.rx_bytes >= p.rx && s.tx_bytes >= p.tx;

			n.lineCount[l.name] = { rx: s.rx_bytes, tx: s.tx_bytes };
			if (WH.wan && WH.wan.active === l.name && ok) {
				st.set('w/d', (s.rx_bytes - p.rx) * 8 / 1e6 / dt, t);
				st.set('w/u', (s.tx_bytes - p.tx) * 8 / 1e6 / dt, t);
			}
		});
	},

	settle(t) {
		const on = Array.from(net.nodes.values()).filter((n) => n.lines);
		// if another device is the gateway of this one, that one is the router
		const real = on.filter((n) => !on.some((o) => o !== n && n.gateway && o.nets.some((x) => x.ip === n.gateway)) && !Array.from(net.nodes.values()).some((o) => o !== n && !o.lines && o.gateway && o.gateway === n.gateway));
		const n = real.find((x) => x.online) || real[0];

		if (!n) { WH.wan = null; return; }

		const first = n.lines.find((l) => l.up && !l.lost);

		WH.wan = { node: n.id, lines: n.lines, active: first ? first.name : null };
		if (n.online && n.at >= t) st.set('w/p', WH.wan.active, t);
	}
});

WH.lineName = (name) => WH.labelOf('w_' + name).name || name;
WH.line = (name) => WH.wan && WH.wan.lines.find((l) => l.name === name);

const lineIcon = (l) => l.mobile ? 'signal_cellular_alt' : 'public';

// ------------------------------------------------------------ interruptions

let cache = { at: 0, list: [] };

// the router was awake, but no line worked or not one packet came back
WH.outages = (t0, t1) => {
	if (cache.at !== net.readyAt) {
		const p = st.get('w/p') || [], x = st.get('w/x') || [], l = WH.wan ? st.get(`n/${WH.wan.node}/l`) || st.get(`n/${WH.wan.node}/m`) || [] : [], out = [];
		let from = null;

		for (let i = 0; i < st.T.length; i++) {
			if (p[i] == null && x[i] == null && l[i] == null) continue;

			const gone = x[i] >= 99 || (p[i] == null && l[i] != null);

			if (gone && from === null) from = st.T[i];
			if (!gone && from !== null) { out.push([from, st.T[i]]); from = null; }
		}
		if (from !== null) out.push([from, st.T[st.last]]);
		cache = { at: net.readyAt, list: out.filter((z) => z[1] - z[0] > 20e3) };
	}
	return cache.list.filter((z) => z[1] >= t0 && z[0] <= t1).map((z) => [Math.max(z[0], t0), Math.min(z[1], t1)]);
};

WH.wanEvents = () => {
	const r = WH.outages(0, Infinity).map((z) => ({ t: z[0], tone: 'bad', icon: 'cloud_off', title: z[1] >= net.readyAt ? _('Internet ist weg') : _('Internet war {span} weg', { span: WH.span((z[1] - z[0]) / 1000) }) })), p = st.get('w/p') || [];
	let last = null;

	for (let i = 0; i < p.length; i++) {
		if (p[i] == null) continue;
		if (last !== null && p[i] !== last) r.push({ t: st.T[i], tone: 'warn', icon: 'swap_vert', title: _('Internet läuft jetzt über {name}', { name: WH.lineName(p[i]) }) });
		last = p[i];
	}
	return r;
};

// value that is measured once a minute, also between two measurements
const recent = WH.recent = (key, i) => {
	for (let k = i; k >= 0 && st.T[i] - st.T[k] < 130e3; k--) { const v = st.at(key, k); if (v != null) return v; }
	return null;
};

const state = (i) => {
	const gone = WH.outages(st.T[i] - 1, st.T[i] + 1).length > 0 || (WH.isLive() && !WH.wan.active), x = recent('w/x', i), l = recent('w/l', i);

	return { gone, x, l, p: recent('w/p', i), tone: gone ? 'bad' : x > 5 || l > 150 ? 'warn' : 'good' };
};

WH.wanCheck = (i) => {
	if (!WH.wan) return null;

	const s = state(i);

	return { tone: s.tone, title: _('Internet'), text: s.gone ? _('keine Verbindung') : s.l == null ? _('verbunden über {name}', { name: WH.lineName(s.p || '–') }) : _('{ms} bis zum Anbieter', { ms: WH.ms(s.l) }) + (s.x > 0 ? ', ' + _('{p} Verlust', { p: WH.pct(s.x) }) : '') };
};

// ------------------------------------------------------------------- cards

WH.card({
	page: 'home', id: 'hero', order: 10, wide: true,
	when: () => !!WH.wan,
	html() {
		const i = WH.i(), s = state(i), l = WH.line(s.p), router = WH.node(WH.wan.node), on = WH.online ? WH.online(i).length : 0;

		return h`<div class="hero ${s.gone ? 'bad' : ''}"><h1>${s.gone ? _('Kein Internet') : s.tone === 'warn' ? _('Internet ist gestört') : _('Internet läuft')}</h1><p>${[WH.isLive() ? null : WH.when(WH.view.t), s.p && _('über {name}', { name: WH.lineName(s.p) }), WH.isLive() && l && l.since && !s.gone && _('seit {span}', { span: WH.span(l.since) }), _('{n} Geräte im Netz', { n: on })].filter(Boolean).join(', ')}</p>
			<div class="figures"><div><b>${WH.rate(recent('w/d', i))}</b><span>${_('Download')}</span></div><div><b>${WH.rate(recent('w/u', i))}</b><span>${_('Upload')}</span></div>${s.l != null ? h`<div><b>${WH.ms(s.l)}</b><span>${_('Antwortzeit')}</span></div>` : ''}${s.x != null ? h`<div><b>${WH.pct(s.x)}</b><span>${_('Verlust')}</span></div>` : ''}</div>
			<div class="panel">${WH.chart('wan', { h: 150, unit: 'Mbit/s', label: _('Durchsatz der Internetleitung'), bands: WH.outages, series: [{ name: _('Download'), key: 'w/d', color: 'var(--down)', fill: true }, { name: _('Upload'), key: 'w/u', color: 'var(--up)' }] })}<div class="legend"><span><i style="background:var(--down)"></i>${_('Download')}</span><span><i style="background:var(--up)"></i>${_('Upload')}</span><span>Mbit/s</span>${WH.outages(...WH.window()).length ? h`<span><i style="background:var(--error);opacity:.4"></i>${_('Ausfall')}</span>` : ''}</div></div></div>`;
	}
});

WH.lineRows = () => WH.wan.lines.map((l) => WH.row({
	icon: lineIcon(l), tone: !l.up || l.lost ? 'bad' : l.name === WH.wan.active ? 'good' : 'off', title: WH.lineName(l.name), more: true, act: 'open|line|' + l.name,
	sub: !l.up || l.lost ? _('getrennt') : [l.name === WH.wan.active ? _('aktiv') : _('bereit als Ersatz'), l.ip].filter(Boolean).join(', ')
}));

WH.card({
	page: 'net', tab: 'line', id: 'lines', order: 20,
	when: () => !!WH.wan,
	html: () => h`${WH.head(_('Internetzugang'))}${WH.list(WH.lineRows())}`
});

WH.card({
	page: 'net', tab: 'line', id: 'latency', order: 30,
	when: () => !!WH.wan && (st.get('w/l') || []).some((x) => x != null),
	html: () => h`${WH.head(_('Antwortzeit'))}<div class="panel">${WH.chart('lat', { h: 130, unit: 'ms', floor: 20, label: _('Antwortzeit bis zum Anbieter'), bands: WH.outages, series: [{ name: _('Antwortzeit'), key: 'w/l', color: 'var(--down)' }] })}<div class="legend"><span>${_('Millisekunden bis zum Anbieter, ein Wert je Minute')}</span></div></div>`
});

WH.sheets.line = (name) => {
	const l = WH.line(name);

	if (!l) return null;
	return {
		title: WH.lineName(name),
		parts: [
			{ key: 'state', html: h`<div class="status"><span class="lead ${l.up && !l.lost ? 'good' : 'bad'}" style="width:64px;height:64px">${WH.icon(lineIcon(l))}</span><div><h3>${!l.up || l.lost ? _('Getrennt') : name === WH.wan.active ? _('Aktiv') : _('Bereit als Ersatz')}</h3><p>${l.since && l.up ? _('verbunden seit {span}', { span: WH.span(l.since) }) : ''}</p></div></div>` },
			{ key: 'facts', html: WH.facts([[_('Schnittstelle'), `${name} (${l.dev || '–'})`], [_('IP-Adresse'), l.ip || '–'], [_('Gateway'), l.gw || '–'], [_('Vorrang'), isFinite(l.metric) ? num(l.metric) : '–']]) },
			l.cgnat || l.nat ? { key: 'nat', html: h`<div class="panel"><h3>${l.cgnat ? _('Geteilte Adresse (CGNAT)') : _('Hinter einem weiteren Router')}</h3><p>${l.cgnat ? _('Dein Anbieter teilt diese IPv4-Adresse mit anderen Kunden. Portfreigaben funktionieren hier nicht, von unterwegs hilft ein Tunnel.') : _('Diese Leitung hat eine private Adresse. Portfreigaben müssen auch auf dem vorgelagerten Router eingerichtet sein.')}</p></div>` } : null,
			{ key: 'name', html: h`<h3>${_('Bezeichnung')}</h3><label class="field">${_('Eigener Name')}<input data-change="lineName" data-id="${name}" value="${WH.labelOf('w_' + name).name || ''}" placeholder="${name}" maxlength="40"></label>` }
		]
	};
};

WH.inputs.lineName = (v, el) => WH.setLabel('w_' + el.dataset.id, v.trim(), '');

WH.rules.push((i) => {
	if (!WH.wan) return [];

	const s = state(i), r = [], act = 'go|net|line';

	if (s.gone) r.push({ tone: 'bad', icon: 'cloud_off', title: _('Kein Internet'), text: _('Keine Leitung antwortet'), act });
	else if (s.x > 5) r.push({ tone: 'warn', icon: 'network_check', title: _('Die Internetleitung verliert Pakete'), text: _('{p} Verlust', { p: WH.pct(s.x) }), act });
	else if (s.l > 150) r.push({ tone: 'warn', icon: 'network_check', title: _('Die Internetleitung antwortet langsam'), text: WH.ms(s.l), act });
	if (WH.isLive()) WH.wan.lines.forEach((l) => { if ((!l.up || l.lost) && !s.gone) r.push({ tone: 'warn', icon: lineIcon(l), title: _('{name} ist getrennt', { name: WH.lineName(l.name) }), text: _('Das Internet läuft über {name}', { name: WH.lineName(WH.wan.active) }), act: 'open|line|' + l.name }); });
	return r;
});

WH.nodePart({
	id: 'nets', order: 40,
	html: (n) => !n.online || !n.nets || !n.nets.length ? null : h`<div><h3>${_('Netze')}</h3>${WH.facts(n.nets.map((x) => [x.name, `${x.ip}/${x.mask}`]))}</div>`
});

})();
