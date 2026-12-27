// SPDX-License-Identifier: Apache-2.0
//
// Module "links": who hangs on which cable or radio, and the picture of the
// whole network. Uses what is there: the uplink of a repeater, LLDP, and the
// address tables of the switches. Without all that, everything hangs directly
// on the router, which is still a useful picture.

'use strict';

(() => {

const { h, raw, _, net } = WH, st = net.store;

WH.page({ id: 'net', order: 4, icon: 'account_tree', title: () => _('Netzwerk') });

WH.module({
	id: 'links',
	icon: 'settings_ethernet',
	title: () => _('Kabel'),
	about: () => _('Welches Gerät an welchem Anschluss hängt'),
	needs: ['wrthog.links'],
	pkg: 'wrthogd',
	every: 12,

	ask: () => [['wrthog', 'links']],

	read(n, [r], { t }) {
		if (r.error) return;
		n.table = {};
		Object.keys(r.ports || {}).forEach((mac) => { n.table[WH.idOf(mac)] = r.ports[mac]; });
		n.macs = (r.own || []).map(WH.idOf);
		n.lldp = r.lldp || [];
		n.tableAt = t;
	},

	settle(t) {
		plan();
		cables(t);
	}
});

// ----------------------------------------------------------------- the tree

const macsOf = (n) => {
	const l = (n.macs || []).concat(Object.keys(n.radios).map((k) => WH.idOf(n.radios[k].bssid || '')));

	if (WH.known && n.addr) for (const [id, k] of WH.known) if (k.ip === n.addr) l.push(id);
	return l.filter(Boolean);
};

const portTo = (n, macs) => { for (const m of macs) if (n.table && n.table[m]) return n.table[m]; return null; };

let tree = { root: null, links: new Map() };

function plan() {
	const all = Array.from(net.nodes.values()).filter((n) => !n.foreign || n.via.includes('gateway')), macs = new Map(all.map((n) => [n, macsOf(n)])), links = new Map();
	const root = (WH.wan && WH.node(WH.wan.node)) || all.find((n) => n.foreign) || all.find((n) => all.some((o) => o.gateway && o.gateway === n.addr)) || null;
	const up = new Map(all.map((n) => [n, root && n !== root ? portTo(n, macs.get(root)) : null]));
	// everybody who sees n on a port that does not lead to the router is above n
	const above = new Map(all.map((n) => [n, all.filter((p) => p !== n && p !== root && n !== root && p.table && portTo(p, macs.get(n)) && portTo(p, macs.get(n)) !== up.get(p))]));

	for (const n of all) {
		if (n === root) continue;

		let parent = null, kind = 'cable', signal = null;

		if (n.uplink) {
			parent = all.find((p) => p !== n && Object.keys(p.radios).some((k) => p.radios[k].bssid === n.uplink.bssid)) || null;
			kind = 'wifi';
			signal = n.uplink.signal;
		}
		if (!parent) parent = above.get(n).sort((a, b) => above.get(b).length - above.get(a).length)[0] || null;
		if (!parent) {
			const l = (n.lldp || []).map((x) => (x.addr && WH.byAddr(x.addr)) || all.find((o) => o !== n && o.name && o.name === x.name)).find((o) => o && o !== n && (o === root || above.get(n).includes(o)));

			parent = l || root;
		}
		if (!parent) continue;

		const port = parent.table ? portTo(parent, macs.get(n)) : null, own = up.get(n), p = own && n.ports[own];

		if (kind === 'cable' && port && /^(phy|wlan|wl)|sta/.test(port)) kind = 'wifi';
		links.set(n, { parent, kind, port, own, signal, speed: p && p.speed ? p.speed : null, sure: n.uplink || n.table || (parent.table && port) });
	}

	// a circle can only come from outdated answers; then the router is the parent
	for (const n of links.keys()) {
		let o = n, hops = 0;

		while (o && links.has(o) && hops++ < 20) o = links.get(o).parent;
		if (hops >= 20) links.get(n).parent = root;
	}
	tree = { root, links, up, macs };
}

WH.linkOf = (n) => tree.links.get(n) || null;

// ------------------------------------------------------- devices on a cable

const place = new Map();   // client id -> { where, t }

function cables(t) {
	const i = st.index(t), nodes = Array.from(net.nodes.values()).filter((n) => n.table && t - n.tableAt < 300e3), own = new Set();

	Array.from(net.nodes.values()).forEach((n) => macsOf(n).forEach((m) => own.add(m)));

	const depth = (n) => { let d = 0; for (let l = tree.links.get(n); l && d < 20; l = tree.links.get(l.parent)) d++; return d; };

	for (const n of nodes) {
		if (n.tableAt !== t) continue;

		for (const id of Object.keys(n.table)) {
			const c = net.clients.get(id), port = n.table[id];

			// a device that uses Wi-Fi lingers in the tables for a while
			if (own.has(id) || /^(phy|wlan|wl)|sta/.test(port) || (c && c.seenAt && t - c.seenAt < 24 * 3600e3)) continue;

			const far = port === (tree.up && tree.up.get(n)), at = far ? (tree.root || n) : n, old = place.get(id), d = far ? -1 : depth(n);

			if (old && old.t === t && old.d >= d) continue;
			place.set(id, { where: `${at.id}/#${far ? '' : port}`, t, d });
		}
	}

	for (const [id, p] of place) {
		if (t - p.t > 900e3) { place.delete(id); continue; }

		const c = WH.client(id.replace(/(..)(?=.)/g, '$1:'));

		if (WH.where(c, i) == null) st.set(`c/${id}/w`, p.where, t); else if (!WH.wired(c, i)) place.delete(id);
	}
}

// what is connected to a port, for the picture of the sockets
WH.behind = (n, port) => {
	const node = Array.from(tree.links).find(([, l]) => l.parent === n && l.port === port), l = tree.links.get(n);

	if (l && l.own === port) return _('zu {name}', { name: l.parent.label });
	if (node) return node[0].label;

	const i = WH.i(), c = WH.online(i).filter((x) => WH.where(x, i) === `${n.id}/#${port}`);

	return c.length === 1 ? WH.clientName(c[0]) : c.length ? _('{n} Geräte', { n: c.length }) : '';
};

// ------------------------------------------------------------------ picture

// how many VLANs go through this cable, if the device above or below tells
const lanes = (n, l) => { const on = (o, p) => (p && o.nw && o.nw.vlans ? o.nw.vlans.filter((v) => v.ports[p]).length : 0), c = Math.max(on(n, l.own), on(l.parent, l.port)); return c > 1 ? _('{n} VLANs', { n: c }).replace(' ', '\u00a0') : ''; };
const linkText = (l, n) => !l ? '' : l.kind === 'wifi' ? _('Funk') + (l.signal ? ', ' + WH.dbm(l.signal) : '') : [l.speed ? WH.speed(l.speed) : l.sure ? _('Kabel') : '', lanes(n, l)].filter(Boolean).join(', ');
const linkTone = (l) => !l ? 'good' : l.kind === 'wifi' ? (l.signal == null || l.signal > -68 ? 'good' : l.signal > -76 ? 'warn' : 'bad') : l.speed && l.speed < 1000 ? 'warn' : 'good';

let names = WH.keep('names') === true;

WH.does.names = () => { names = !names; WH.keep('names', names); WH.render(); };

const leaf = (c, i) => {
	const q = WH.quality(c, i), name = WH.clientName(c), wire = WH.wired(c, i), dim = WH.view.net && WH.netOf && WH.netOf(c, i) !== WH.netById(WH.view.net);

	return h`<button class="leaf tap ${names ? 'named' : ''} ${dim ? 'dim' : ''} ${wire ? 'wire' : q ? WH.tone(q.v) : ''}" data-do="open|client|${c.id}" title="${name}" aria-label="${name}">${WH.icon(WH.clientIcon(c))}${names ? h`<span>${name}</span>` : ''}</button>`;
};

function branch(n, i, on, deep) {
	const l = tree.links.get(n), down = n.state === 'down', here = on.filter((c) => WH.whereNode(c, i) === n.id).sort((a, b) => (WH.wired(a, i) ? 1 : 0) - (WH.wired(b, i) ? 1 : 0) || WH.clientName(a).localeCompare(WH.clientName(b)));
	const kids = deep > 8 ? [] : WH.sortedNodes().filter((o) => tree.links.has(o) && tree.links.get(o).parent === n), q = n.online && WH.nodeQuality ? WH.nodeQuality(n.id, i) : null;

	return h`<div class="branch ${l && l.kind === 'wifi' ? 'air' : ''} ${down ? 'bad' : linkTone(l)}"><button class="knot tap" data-do="open|node|${n.id}"><span class="lead ${down ? 'bad' : WH.isRouter(n) || WH.isGate(n) ? '' : 'primary'}"${!down && (WH.isAp(n) || (n.state === 'seen' && !n.foreign && !WH.isGate(n))) ? raw(` style="background:${WH.color(n.id)};color:#fff"`) : ''}>${WH.icon(down ? 'cloud_off' : WH.nodeIcon(n))}</span><span class="mid"><span class="t">${n.label}</span><span class="s">${[down ? _('antwortet nicht') : here.length === 1 ? _('1 Gerät') : here.length ? _('{n} Geräte', { n: here.length }) : '', down ? '' : linkText(l, n)].filter(Boolean).join(', ') || (n.foreign ? _('fremdes Gerät') : WH.isRouter(n) || WH.isGate(n) ? n.board.model || _('Router') : '')}</span></span>${q == null ? '' : WH.badge(q)}</button>
		${here.length || kids.length ? h`<div class="twigs">${here.length ? h`<div class="leaves">${here.map((c) => leaf(c, i))}</div>` : ''}${kids.map((k) => branch(k, i, on, deep + 1))}</div>` : ''}</div>`;
}

WH.card({
	page: 'net', id: 'tree', order: 10, wide: true,
	when: () => net.nodes.size > 0,
	html() {
		const i = WH.i(), on = WH.online(i), root = tree.root, loose = WH.sortedNodes().filter((n) => n !== root && !tree.links.has(n) && !n.foreign), w = WH.wan, s = w && WH.wanCheck(i);
		const trunk = h`${root ? branch(root, i, on, 0) : ''}${loose.map((n) => branch(n, i, on, 0))}`;

		return h`${WH.head(_('Aufbau'), WH.button(names ? _('Nur Symbole') : _('Namen zeigen'), { act: 'names', kind: 'text' }))}${WH.netChips ? WH.netChips() : ''}<div class="panel tree">${w ? h`<div class="branch top ${s.tone}"><button class="knot tap" data-do="${w.active ? 'open|line|' + w.active : 'go|net|line'}"><span class="lead ${s.tone}">${WH.icon('public')}</span><span class="mid"><span class="t">Internet</span><span class="s">${s.text}</span></span></button><div class="twigs">${trunk}</div></div>` : trunk}</div>`;
	}
});

})();
