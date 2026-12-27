// SPDX-License-Identifier: Apache-2.0
//
// Module "networks": which networks and VLANs exist, which Wi-Fi leads into
// them, which port carries them, and who is in them. The helper reads all of
// it; without the helper the interfaces alone still show VLAN and address.

'use strict';

(() => {

const { h, _, net } = WH;

// ------------------------------------------------------------------- module

const plain = (dump) => ({
	nets: (dump.interface || []).filter((i) => i.interface !== 'loopback').map((i) => {
		const a = (i['ipv4-address'] || [])[0] || {}, dev = i.l3_device || i.device || '';

		return { name: i.interface, dev, vlan: +(/\.(\d+)$/.exec(dev) || [])[1] || null, addr: a.address || null, mask: a.mask || null, up: !!i.up, wan: !!(i.route || []).find((r) => r.target === '0.0.0.0' && !r.mask) };
	}),
	ssids: {}, vlans: []
});

WH.module({
	id: 'networks',
	icon: 'lan',
	title: () => _('Netze und VLANs'),
	about: () => _('Welches WLAN, welcher Anschluss und welches Gerät zu welchem Netz gehört'),
	needs: ['wrthog.networks', 'network.interface.dump'],
	every: 12,

	ask: (n) => [n.has('wrthog.networks') ? ['wrthog', 'networks'] : ['network.interface', 'dump']],
	read(n, [r]) {
		// until all devices have answered, the last assignment stays in use
		if (!r.error) { const at = (n.nw && n.nw.at) || {}; n.nw = r.nets ? r : plain(r); n.nw.at = at; }
	},
	settle() { collect(); }
});

// --------------------------------------------------------- one list for all

const number = (ip) => ip.split('.').reduce((a, x) => a * 256 + +x, 0);
const base = (ip, mask) => Math.floor(number(ip) / 2 ** (32 - mask));
const text = (ip, mask) => { let v = base(ip, mask) * 2 ** (32 - mask); const p = []; for (let i = 0; i < 4; i++) { p.unshift(v % 256); v = Math.floor(v / 256); } return p.join('.') + '/' + mask; };

let list = [];

WH.nets = () => list;
WH.netById = (id) => list.find((x) => x.id === id) || null;
WH.netName = (x) => WH.labelOf('v_' + x.id).name || x.name;
WH.netText = (x) => { const name = WH.netName(x); return x.vlan && name !== 'VLAN ' + x.vlan ? `${name} (VLAN ${x.vlan})` : name; };

function collect() {
	const all = [], nodes = WH.sortedNodes().filter((n) => n.nw), router = nodes.find((n) => WH.isRouter(n));

	for (const n of nodes) {
		// the way to the internet is not one of the networks at home
		const lines = new Set((n.lines || []).map((l) => l.name));

		n.nw.at = {};
		for (const x of n.nw.nets) {
			if (lines.has(x.name) || (n === router && x.wan) || /^(wan|wwan)6?$/.test(x.name)) continue;
			// a VPN or a tunnel has an address, but nobody hangs on it by Wi-Fi or cable
			if (/^(tun|wg|tailscale|zt|ppp)/.test(x.dev)) continue;

			const sub = x.addr && x.mask && x.mask < 31 ? base(x.addr, x.mask) + '/' + x.mask : null;
			let e = all.find((o) => (x.vlan && o.vlan === x.vlan) || (sub && o.sub === sub) || (o.name === x.name && !(x.vlan && o.vlan)));

			if (!e) all.push(e = { name: x.name, vlan: null, sub: null, range: null, gate: null, ssids: new Map(), nodes: [] });
			e.vlan = e.vlan || x.vlan || null;
			if (sub && !e.sub) { e.sub = sub; e.range = text(x.addr, x.mask); }
			if (n === router && x.addr) e.gate = x.addr;
			if (!e.nodes.includes(n)) e.nodes.push(n);
			n.nw.at[x.name] = e;
		}
		for (const dev of Object.keys(n.nw.ssids || {})) {
			const s = n.nw.ssids[dev], e = n.nw.at[s.net];

			if (!e || !s.ssid) continue;
			e.ssids.set(s.ssid, (e.ssids.get(s.ssid) || new Set()).add(n));
			if (s.isolate) e.alone = true;
		}
		// a VLAN that only passes through has a number, but no interface here
		for (const v of n.nw.vlans || []) if (!all.some((o) => o.vlan === v.id)) all.push({ name: v.name || 'VLAN ' + v.id, vlan: v.id, sub: null, range: null, gate: null, ssids: new Map(), nodes: [n], through: true });
	}
	all.forEach((e) => { e.id = (e.vlan ? String(e.vlan) : e.name).toLowerCase().replace(/[^a-z0-9]/g, '_'); });
	list = all.sort((a, b) => (a.vlan || 0) - (b.vlan || 0) || a.name.localeCompare(b.name));
	list.router = router || null;
}

const untagged = (n, port) => { const v = (n.nw.vlans || []).find((x) => x.ports[port] === 'u'); return v ? list.find((o) => o.vlan === v.id) : null; };

// The network of a client: its Wi-Fi knows best, then its address, then the port.
WH.netOf = (c, i) => {
	const w = WH.where(c, i);
	let e = null;

	if (w != null) {
		const cut = w.indexOf('/'), n = WH.node(w.slice(0, cut)), dev = w.slice(cut + 1);

		if (n && n.nw && n.nw.ssids && n.nw.ssids[dev]) e = n.nw.at[n.nw.ssids[dev].net];
		if (!e && c.ip) { const v = number(c.ip); e = list.find((x) => x.sub && Math.floor(v / 2 ** (32 - +x.sub.split('/')[1])) === +x.sub.split('/')[0]); }
		if (!e && !w.includes('/#') && c.ssid) e = list.find((x) => x.ssids.has(c.ssid));
		if (!e && n && n.nw && dev.length > 1 && dev[0] === '#') e = untagged(n, dev.slice(1));
	}
	return e || (list.length === 1 ? list[0] : null);
};

// ------------------------------------------------------------------ picture

const S = WH.view;

WH.does.net = (id) => { S.net = S.net === id ? null : id; WH.render(); };

// chips to look at one network only, as soon as there is more than one
WH.netChips = () => {
	if (S.net && !WH.netById(S.net)) S.net = null;
	return list.length < 2 ? '' : h`<div class="chips" role="group">${list.map((x) => h`<button class="chip tap" data-do="net|${x.id}" aria-pressed="${String(S.net === x.id)}">${WH.icon(S.net === x.id ? 'check' : 'lan')}${WH.netText(x)}</button>`)}</div>`;
};

const members = (x, i) => WH.online(i).filter((c) => WH.netOf(c, i) === x);
const count = (n) => n === 1 ? _('1 Gerät') : _('{n} Geräte', { n });

WH.card({
	page: 'net', tab: 'nets', id: 'nets', order: 15,
	when: () => list.length > 0,
	html() {
		const i = WH.i();

		return h`${WH.head(_('Netze und VLANs'))}${WH.list(list.map((x) => {
			const wifi = Array.from(x.ssids.keys());

			return WH.row({ icon: x.alone ? 'shield' : 'lan', tone: 'primary', title: WH.netName(x), sub: [x.vlan ? (WH.netName(x) !== 'VLAN ' + x.vlan ? 'VLAN ' + x.vlan : '') : _('ohne VLAN'), x.range, wifi.length ? _('WLAN {name}', { name: wifi.join(', ') }) : ''].filter(Boolean).join(', '), wrap: true, end: count(members(x, i).length), more: true, act: 'open|network|' + x.id });
		}))}${list.length === 1 && !list[0].vlan ? h`<p class="note">${_('Weitere Netze und VLANs erscheinen hier von selbst.')}</p>` : ''}`;
	}
});

const carries = (n, id) => { const v = (n.nw.vlans || []).find((x) => x.id === id); return v ? v.ports : null; };
const portText = (ports, kind) => Object.keys(ports).filter((p) => ports[p] === kind && !/^(cpu|eth\d)/.test(p)).sort().join(', ');

WH.sheets.network = (id) => {
	const x = WH.netById(id);

	if (!x) return null;

	const i = WH.i(), who = members(x, i).sort((a, b) => WH.clientName(a).localeCompare(WH.clientName(b))), ports = x.vlan ? x.nodes.concat(WH.sortedNodes().filter((n) => n.nw && !x.nodes.includes(n))).map((n) => [n, carries(n, x.vlan)]).filter(([, p]) => p) : [], bad = trouble().filter((t) => t.net === x);

	return {
		title: WH.netName(x),
		parts: [
			{ key: 'facts', html: WH.facts([['VLAN', x.vlan || _('keins')], [_('Adressbereich'), x.range || _('unbekannt')], [_('Router'), x.gate || '–'], [_('Geräte'), who.length], ...(x.alone ? [[_('Geräte untereinander'), _('getrennt')]] : [])]) },
			bad.length ? { key: 'bad', html: WH.list(bad.map((t) => WH.row({ icon: 'warning', tone: 'warn', title: t.title, sub: t.text, wrap: true }))) } : null,
			x.ssids.size ? { key: 'ssid', html: h`<h3>${_('WLAN')}</h3>${WH.list(Array.from(x.ssids).map(([name, on]) => WH.row({ icon: 'wifi', tone: 'primary', title: name, sub: Array.from(on).map((n) => n.label).sort().join(', '), wrap: true })))}` } : null,
			ports.length ? { key: 'ports', html: h`<h3>${_('Anschlüsse')}</h3>${WH.list(ports.map(([n, p]) => WH.row({ icon: 'settings_ethernet', title: n.label, sub: [portText(p, 'u') ? _('ohne Tag: {ports}', { ports: portText(p, 'u') }) : '', portText(p, 't') ? _('mit Tag: {ports}', { ports: portText(p, 't') }) : ''].filter(Boolean).join(' · ') || _('an keinem Anschluss'), wrap: true, more: true, act: 'open|node|' + n.id })))}<p class="note">${_('Ohne Tag für normale Geräte, mit Tag für Verbindungen zu weiteren Access Points und Switches.')}</p>` } : null,
			{ key: 'who', html: h`<h3>${_('Geräte')}</h3>${WH.list(who.slice(0, 60).map((c) => WH.clientRow(c, i)), _('Gerade keine.'))}` },
			{ key: 'name', html: h`<h3>${_('Bezeichnung')}</h3><label class="field">${_('Eigener Name')}<input data-change="netName" data-id="${x.id}" value="${WH.labelOf('v_' + x.id).name || ''}" placeholder="${x.name}" maxlength="40"></label>` }
		]
	};
};

WH.inputs.netName = (v, el) => WH.setLabel('v_' + el.dataset.id, v.trim(), '');

// what a device knows about VLANs, for its own page
WH.nodePart({
	id: 'vlans', order: 13,
	html(n) {
		const v = (n.nw && n.nw.vlans) || [], port = {};

		if (!n.online || !v.length) return null;
		v.forEach((x) => Object.keys(x.ports).forEach((p) => { if (!/^(cpu|eth\d)/.test(p)) (port[p] = port[p] || { u: [], t: [] })[x.ports[p]].push(x.id); }));
		return h`<div><h3>${_('VLANs an den Anschlüssen')}</h3>${WH.facts(Object.keys(port).sort().map((p) => [p, [port[p].u.length ? _('ohne Tag: {ports}', { ports: port[p].u.join(', ') }) : '', port[p].t.length ? _('mit Tag: {ports}', { ports: port[p].t.join(', ') }) : ''].filter(Boolean).join(' · ')]))}</div>`;
	}
});

// ----------------------------------------------------------- what can break

// A Wi-Fi in a VLAN is a dead end if the cable to the router does not carry it.
function trouble() {
	const r = [], router = list.router;

	for (const n of net.nodes.values()) {
		if (!n.online || !n.nw || n === router) continue;

		const l = WH.linkOf && WH.linkOf(n), seen = new Set();

		for (const dev of Object.keys(n.nw.ssids || {})) {
			const x = n.nw.at[n.nw.ssids[dev].net];

			if (!x || !x.vlan || seen.has(x)) continue;
			seen.add(x);

			const own = carries(n, x.vlan), far = l && l.parent.nw && carries(l.parent, x.vlan), knows = !router || !router.nw || router.nw.nets.some((o) => o.vlan === x.vlan) || carries(router, x.vlan);

			// a repeater without a cable brings its networks along in its own way
			if (l && l.kind === 'wifi') continue;
			if (own && l && l.own && !own[l.own]) r.push({ net: x, title: _('VLAN {id} endet an {name}', { id: x.vlan, name: n.label }), text: _('Anschluss {port} führt dort nicht zu VLAN {id}. Geräte im WLAN {ssid} erreichen den Router nicht.', { port: l.own, id: x.vlan, ssid: n.nw.ssids[dev].ssid }) });
			else if (l && l.port && l.parent.nw && (l.parent.nw.vlans || []).length && (!far || !far[l.port])) r.push({ net: x, title: _('VLAN {id} endet an {name}', { id: x.vlan, name: l.parent.label }), text: _('Anschluss {port} führt dort nicht zu VLAN {id}. Geräte im WLAN {ssid} erreichen den Router nicht.', { port: l.port, id: x.vlan, ssid: n.nw.ssids[dev].ssid }) });
			else if (!knows) r.push({ net: x, title: _('Der Router kennt VLAN {id} nicht', { id: x.vlan }), text: _('{name} nutzt es für das WLAN {ssid}.', { name: n.label, ssid: n.nw.ssids[dev].ssid }) });
		}
	}
	return r;
}

WH.rules.push(() => trouble().map((t) => ({ tone: 'warn', icon: 'lan', title: t.title, text: t.text, act: 'open|network|' + t.net.id })));

})();
