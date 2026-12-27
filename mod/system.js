// SPDX-License-Identifier: Apache-2.0
//
// Module "system": load, memory and ports of every device, the list of
// devices, and the collection of hints on the first page.

'use strict';

(() => {

const { h, _, net, clamp, num } = WH;

WH.page({ id: 'home', order: 1, icon: 'home', title: () => _('Übersicht') });

// ------------------------------------------------------------------- module

WH.module({
	id: 'system',
	icon: 'memory',
	title: () => _('System'),
	about: () => _('Last, Speicher, Laufzeit und Anschlüsse'),
	needs: ['system.info'],
	every: 6,

	ask: (n) => n.has('network.device.status') ? [['network.device', 'status']] : [],

	read(n, [ports]) {
		if (!ports || ports.error) return;

		const names = Object.keys(ports).filter((p) => /^(lan|wan|port|sfp|eth)\d*$/.test(p) && ports[p].present !== false), dsa = names.some((p) => /^(lan|wan|port)/.test(p));

		n.ports = {};
		names.filter((p) => !dsa || !/^eth/.test(p)).sort((a, b) => (/^wan/.test(b) ? 1 : 0) - (/^wan/.test(a) ? 1 : 0) || a.localeCompare(b)).forEach((p) => {
			const s = /^(\d+)/.exec(ports[p].speed || '');

			n.ports[p] = { up: !!ports[p].carrier, speed: s && +s[1] > 0 ? +s[1] : null };
		});
	},

	settle(t) {
		for (const n of net.nodes.values()) {
			const i = n.info;

			if (!n.online || !i || n.at < t) continue;

			const cpus = (n.helper && n.helper.cpus) || 0, m = i.memory || {}, r = i.root || {};

			n.sys = {
				raw: i.load ? i.load[0] / 65536 : null,
				load: n.trace && n.trace.cpu.length && n.trace.cpu[n.trace.cpu.length - 1] != null ? n.trace.cpu[n.trace.cpu.length - 1] : i.load && cpus ? clamp(i.load[0] / 65536 / cpus * 100, 0, 100) : null,
				ram: m.total ? clamp(100 - (m.available || m.free + (m.cached || 0)) / m.total * 100, 0, 100) : null,
				flash: r.total ? r.used / r.total * 100 : null,
				up: i.uptime
			};
			if (n.sys.load != null) net.store.set(`n/${n.id}/l`, n.sys.load, t);
			if (n.sys.ram != null) net.store.set(`n/${n.id}/m`, n.sys.ram, t);
		}
	}
});

// -------------------------------------------------------- devices of the net

// colours belong to a device and stay with it
let colors = null;

WH.color = (id) => {
	colors = colors || WH.keep('colors') || {};
	if (!(id in colors)) {
		colors[id] = Object.keys(colors).length + 1;
		WH.keep('colors', colors);
	}
	return `var(--n${colors[id] <= 8 ? colors[id] : 0})`;
};

WH.node = (id) => net.nodes.get(id) || null;
WH.nodeName = (id) => { const n = WH.node(id); return n ? n.label : id === undefined || id === null ? '–' : String(id).replace(/^ip-/, ''); };
WH.isRouter = (n) => !!(WH.wan && WH.wan.node === n.id);
WH.isAp = (n) => Object.keys(n.radios).length > 0;
// everybody's way to the internet, also when Wrthog does not run there yet
WH.isGate = (n) => !n.online && n.via.includes('gateway');
WH.nodeIcon = (n) => WH.isRouter(n) || WH.isGate(n) ? 'router' : n.uplink ? 'cell_tower' : WH.isAp(n) || (n.state === 'seen' && !n.foreign) ? 'wifi_tethering' : n.foreign ? 'hub' : 'lan';

const VIA = { usteer: 'usteer', dawn: 'DAWN', gateway: () => _('Standard-Gateway'), mdns: 'mDNS', lldp: 'LLDP', config: () => _('Einstellung'), scan: () => _('Netzsuche'), peer: () => _('anderes Gerät') };

WH.viaText = (n) => n.via.map((v) => typeof VIA[v] === 'function' ? VIA[v]() : VIA[v] || v).join(', ');

const stateText = (n, i) => {
	if (n.state === 'login') return n.wrong ? _('gefunden, Passwort nötig') : _('Anmeldung abgelaufen');
	if (n.state === 'found') return _('bereit zum Verbinden');
	if (n.state === 'down') return _('antwortet nicht');
	if (n.state === 'seen') return n.via.length ? _('erkannt über {via}', { via: WH.viaText(n) }) : _('erkannt');
	if (n.state !== 'ok') return _('verbinde …');

	const p = [], c = WH.isAp(n) && WH.online ? WH.online(i).filter((x) => WH.whereNode(x, i) === n.id).length : null;

	if (WH.isRouter(n)) p.push(_('Router'));
	if (c !== null) p.push(c === 1 ? _('1 Gerät') : _('{n} Geräte', { n: c }));
	if (n.sys.load != null) p.push(_('Last {p}', { p: WH.pct(n.sys.load) }));
	else if (n.sys.raw != null) p.push(_('Last {p}', { p: num(n.sys.raw, 2) }));
	return p.join(', ');
};

WH.nodeRow = (n, i) => {
	const v = WH.nodeQuality ? WH.nodeQuality(n.id, i) : null, on = n.online || n.state === 'seen';

	return WH.row({
		icon: n.state === 'down' ? 'cloud_off' : WH.nodeIcon(n), color: on && (WH.isAp(n) || (n.state === 'seen' && !WH.isGate(n))) ? WH.color(n.id) : null, tone: n.state === 'down' ? 'bad' : n.state === 'login' ? 'warn' : 'primary',
		title: n.label, sub: stateText(n, i), end: v == null ? null : h`${WH.badge(v)}`, more: true, act: 'open|node|' + n.id
	});
};

WH.sortedNodes = () => Array.from(net.nodes.values()).sort((a, b) => (WH.isRouter(b) ? 1 : 0) - (WH.isRouter(a) ? 1 : 0) || (b.online ? 1 : 0) - (a.online ? 1 : 0) || a.label.localeCompare(b.label));

// waits for nothing but the password that all devices share
const ready = (n) => n.state === 'found' || (n.state === 'login' && !n.wrong);

const mine = () => WH.sortedNodes().filter((n) => n.state !== 'seen' && n.state !== 'found'), fresh = WH.fresh = () => WH.sortedNodes().filter((n) => n.state === 'login' || n.state === 'found' || (n.state === 'seen' && !n.foreign));

const nodeList = () => { const i = WH.i(); return WH.list(mine().map((n) => WH.nodeRow(n, i))); };

WH.card({ page: 'home', id: 'nodes', order: 40, html: () => h`${WH.head(_('Infrastruktur'))}${nodeList()}` });
WH.card({ page: 'devices', tab: 'infra', id: 'nodes', order: 10, html: () => h`${WH.head(_('Netzwerkgeräte'))}${nodeList()}` });

for (const at of [{ page: 'home', order: 20 }, { page: 'devices', tab: 'infra', order: 20 }]) WH.card({
	...at, id: 'found',
	when: () => fresh().length > 0,
	html: () => {
		const l = fresh();

		return h`${WH.head(_('Neu im Netz erkannt'), l.filter(ready).length > 1 ? WH.button(_('Alle verbinden'), { act: 'adopt', kind: 'text' }) : '')}${WH.list(l.map((n) => WH.row({ icon: 'add_circle', tone: 'primary', title: n.label, sub: stateText(n), more: true, act: 'open|node|' + n.id })))}`;
	}
});

// --------------------------------------------------------- what needs a look

WH.findings = (i) => {
	const all = [];

	for (const r of WH.rules) try { all.push(...(r(i) || [])); } catch (e) { console.warn('wrthog rule', e); }
	return all.sort((a, b) => (a.tone === 'bad' ? 0 : 1) - (b.tone === 'bad' ? 0 : 1));
};

WH.card({
	page: 'home', id: 'look', order: 30,
	html: () => {
		// one list: first what is wrong, then what could be better
		const l = WH.findings(WH.i()), more = WH.better ? WH.better() : { rows: [] };

		return h`${WH.head(l.length + more.rows.length ? _('Zu tun') : _('Zustand'), more.button)}${l.length + more.rows.length
			? WH.list(l.slice(0, 6).map((f) => WH.row({ icon: f.icon || 'priority_high', tone: f.tone, title: f.title, sub: f.text, act: f.act, more: !!f.act, wrap: true })).concat(more.rows))
			: WH.list([WH.row({ icon: 'check', tone: 'good', title: _('Alles in Ordnung'), sub: _('Kein Gerät und kein Access Point fällt auf.'), wrap: true })])}`;
	}
});

// Releases that still get security fixes. OpenWrt keeps only the newest
// stable series alive since December 2026.
const OLDEST = [25, 12];

WH.rules.push((i) => {
	const r = [];

	for (const n of net.nodes.values()) {
		const act = 'open|node|' + n.id;

		if (n.state === 'down') r.push({ tone: 'bad', icon: 'cloud_off', title: _('{name} antwortet nicht', { name: n.label }), text: _('Strom, Kabel oder Neustart prüfen'), act });
		if (!n.online) continue;

		const load = net.store.at(`n/${n.id}/l`, i), v = /^(\d+)\.(\d+)/.exec((n.board.release && n.board.release.version) || '');

		if (load > 85) r.push({ tone: 'warn', icon: 'speed', title: _('{name} ist stark ausgelastet', { name: n.label }), text: _('Last {p}', { p: WH.pct(load) }), act });
		if (n.sys.flash > 92) r.push({ tone: 'warn', icon: 'memory', title: _('Speicher auf {name} fast voll', { name: n.label }), text: _('{p} belegt', { p: WH.pct(n.sys.flash) }), act });
		if (v && (+v[1] < OLDEST[0] || +v[1] === OLDEST[0] && +v[2] < OLDEST[1])) r.push({ tone: 'warn', icon: 'shield', title: _('{name} braucht ein Update', { name: n.label }), text: _('OpenWrt {v} bekommt keine Sicherheitsupdates mehr', { v: v[1] + '.' + v[2] }), act });
	}
	return r;
});

// ------------------------------------------------------------- device sheet

const parts = [];

WH.nodePart = (p) => { parts.push(p); parts.sort((a, b) => a.order - b.order); };

WH.sheets.node = (id) => {
	const n = WH.node(id);

	if (!n) return null;

	const i = WH.i();

	return { title: n.label, parts: parts.map((p) => { const html = p.html(n, i); return html && { key: p.id, html }; }) };
};

WH.nodePart({
	id: 'state', order: 1,
	html(n, i) {
		const v = n.online && WH.nodeQuality ? WH.nodeQuality(n.id, i) : null;

		return h`<div class="status">${v == null ? h`<span class="lead ${n.state === 'down' ? 'bad' : 'primary'}" style="width:64px;height:64px">${WH.icon(n.state === 'down' ? 'cloud_off' : WH.nodeIcon(n))}</span>` : WH.ring(v)}<div><h3>${stateText(n, i)}</h3><p>${[n.board.model, n.addr || (n.helper && n.helper.addr && n.helper.addr[0]) || location.hostname].filter(Boolean).join(', ')}</p></div></div>`;
	}
});

WH.nodePart({
	id: 'adopt', order: 2,
	html: (n) => n.state !== 'found' ? null : h`<div class="panel"><h3>${_('Mit diesem Gerät verbinden?')}</h3><p>${_('Wrthog meldet sich dann mit deinem Passwort bei {addr} an. Bestätige nur Geräte, die dir gehören.', { addr: n.addr })}</p><div class="btns">${WH.button(_('Verbinden'), { act: 'adopt|' + n.id, kind: 'filled' })}</div></div>`
});

const result = (l, done) => WH.say(done.every(Boolean) ? (l.length === 1 ? _('{name} ist verbunden', { name: l[0].label }) : _('{n} Geräte verbunden', { n: l.length })) : _('Ein Gerät braucht ein anderes Passwort oder antwortet nicht.'));

WH.does.adopt = async (id) => {
	const l = WH.sortedNodes().filter((n) => ready(n) && (!id || n.id === id));

	// signed in from an earlier visit: the password is not kept, so ask for it
	// once, for all of them together
	if (!WH.password) return WH.open('signall', id || '');

	result(l, await Promise.all(l.map((n) => WH.adopt(n))));
	WH.emit('gap');
};

// the one that was tapped, and all others that were confirmed before
const waiting = (id) => WH.sortedNodes().filter((n) => ready(n) && (!id || n.id === id || n.state === 'login'));

WH.sheets.signall = (id) => {
	const l = waiting(id);

	return { title: _('Verbinden'), parts: [
		{ key: 'f', html: h`<div class="panel"><p>${_('Gib dein Wrthog-Passwort einmal ein. Es gilt für alle Geräte in der Liste. Wrthog merkt sich nur die Anmeldung, nicht das Passwort.')}</p><label class="field">${_('Passwort')}<input id="all-password" type="password" autocomplete="current-password"></label><div class="btns">${WH.button(_('Verbinden'), { act: 'signall|' + id, kind: 'filled' })}</div></div>` },
		{ key: 'l', html: WH.list(l.map((n) => WH.row({ icon: WH.nodeIcon(n), tone: 'primary', title: n.label, sub: n.addr }))) }
	] };
};

let signing = false;

WH.does.signall = async (id) => {
	const l = waiting(id), field = WH.$('#all-password'), pw = field ? field.value : '';

	if (!pw || !l.length || signing) return;
	signing = true;
	try {
		const done = await Promise.all(l.map((n) => WH.adopt(n, pw).catch(() => false)));

		if (!done.some(Boolean)) return WH.say(_('Das Passwort stimmt nicht.'));
		WH.password = pw;
		l.forEach((n, i) => { if (!done[i]) { n.state = 'login'; n.wrong = true; } });
		field.blur();
		WH.close();
		result(l, done);
		WH.emit('gap');
	} finally { signing = false; WH.render(); }
};

document.addEventListener('keydown', (e) => {
	if (e.key !== 'Enter' || !['all-password', 'node-password'].includes(e.target.id)) return;
	e.preventDefault();

	const b = e.target.closest('.panel').querySelector('[data-do^="sign"]');

	if (b) b.click();
});

WH.nodePart({
	id: 'signin', order: 2,
	html: (n) => n.state !== 'login' ? null : !n.wrong ? h`<div class="panel"><h3>${_('Anmeldung abgelaufen')}</h3><p>${_('Das passiert nach einem Neustart oder Update dieses Geräts. Das Passwort ist noch dasselbe.')}</p><div class="btns">${WH.button(_('Verbinden'), { act: 'adopt|' + n.id, kind: 'filled' })}</div></div>` : h`<div class="panel"><h3>${_('Passwort für dieses Gerät')}</h3><p>${_('Dein Passwort passt hier nicht. Vielleicht wurde bei der Installation ein anderes vergeben.')}</p><label class="field">${_('Passwort')}<input id="node-password" type="password" autocomplete="off"></label><div class="btns">${WH.button(_('Anmelden'), { act: 'signin|' + n.id, kind: 'filled' })}</div></div>`
});

WH.does.signin = async (id) => {
	const n = WH.node(id), field = WH.$('#node-password'), pw = field ? field.value : '';

	try {
		if (await WH.adopt(n, pw)) { field.blur(); WH.say(_('{name} ist verbunden', { name: n.label })); WH.emit('gap'); } else WH.say(_('Das Passwort stimmt nicht.'));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	WH.render();
};

WH.nodePart({
	id: 'install', order: 3,
	html: (n) => n.state !== 'seen' || n.foreign ? null : h`<div class="panel"><h3>${_('Wrthog hier einrichten')}</h3><p>${_('Dann siehst du auch Last, Funkzeit und Durchsatz. Melde dich per SSH auf {addr} an und füge diese Zeile ein:', { addr: n.addr })}</p><code class="cmd" id="cmd">${WH.command()}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd', icon: 'content_copy' })}</div><p style="margin-top:12px">${_('Nimm dasselbe Passwort wie auf dem ersten Gerät, dann reicht danach ein Fingertipp zum Verbinden.')}</p></div>`
});

// Every device can hand the software on to the next one. Through a tunnel the
// page has a public name, but the new device should use the address at home.
WH.command = () => {
	const l = location, home = /^(10|127|192\.168|172\.(1[6-9]|2\d|3[01]))\.|^[^.]+$|\.(lan|local|home|internal|box)$/.test(l.hostname), live = WH.transport === WH.live, own = live && net.entry.helper && (net.entry.helper.addr || [])[0];
	// the example network somewhere on the web has nothing to install from
	const base = !home && own ? `http://${own}/wrthog` : home || live ? l.origin + l.pathname.replace(/\/[^/]*$/, '') : WH.home, open = home && l.protocol === 'https:' ? '--no-check-certificate ' : '';

	return `wget ${open}-O /tmp/wrthog.sh ${base}/install.sh && sh /tmp/wrthog.sh ${base} ${WH.code}`;
};

WH.nodePart({
	id: 'load', order: 10,
	html: (n) => !n.online ? null : h`<div class="stack near"><div class="panel parts">${[[_('Last'), n.sys.load, n.sys.load == null ? (n.sys.raw == null ? '–' : num(n.sys.raw, 2)) : WH.pct(n.sys.load)], [_('Arbeitsspeicher'), n.sys.ram, WH.pct(n.sys.ram)], [_('Flash'), n.sys.flash, WH.pct(n.sys.flash)]].map(([k, v, t]) => h`<div><span>${k}</span><span class="meter"><i style="width:${v == null ? 0 : clamp(v, 1, 100)}%"></i></span><span>${t}</span></div>`)}</div>${WH.facts([[_('Laufzeit'), WH.span(n.sys.up)], ['OpenWrt', (n.board.release && n.board.release.version) || '–'], ...(n.board.kernel ? [['Kernel', n.board.kernel]] : [])])}</div>`
});

WH.nodePart({
	id: 'ports', order: 12,
	html(n) {
		const l = Object.keys(n.ports);

		if (!n.online || !l.length) return null;
		return h`<div><h3>${_('Anschlüsse')}</h3><div class="ports">${l.map((p) => { const x = n.ports[p]; return h`<div class="port ${!x.up ? '' : x.speed && x.speed < 1000 ? 'on slow' : 'on'}"><b>${p}</b><span>${!x.up ? _('frei') : x.speed ? WH.speed(x.speed) : _('verbunden')}</span>${x.up && WH.behind ? h`<span>${WH.behind(n, p)}</span>` : ''}</div>`; })}</div></div>`;
	}
});

WH.nodePart({
	id: 'name', order: 90,
	html: (n) => n.state === 'login' ? null : h`<div><h3>${_('Bezeichnung')}</h3><label class="field">${_('Eigener Name')}<input data-change="nodeName" data-id="${n.id}" value="${WH.labelOf('n_' + n.id).name || ''}" placeholder="${n.name || n.addr}" maxlength="40"></label></div>`
});

WH.inputs.nodeName = (v, el) => WH.setLabel('n_' + el.dataset.id, v.trim(), '');

})();
