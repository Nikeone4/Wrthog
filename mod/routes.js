// SPDX-License-Identifier: Apache-2.0
//
// Module "routes": which way the traffic takes. Routes of your own, the whole
// table of the router for experts, and a line or VPN for a single device.
// Changes go through the same list as those of the firewall.

'use strict';

(() => {

const { h, raw, _, net } = WH, T = () => WH.fw, V = WH.view;

const ready = () => { const n = WH.gate(); return n && n.routing ? n : null; };
const ifName = (name) => { const n = ready(); return (n.fw.lines || []).includes(name) ? WH.lineName(name) : T().netTitle(name); };
const bits = (mask) => mask ? mask.split('.').reduce((a, x) => a + (+x).toString(2).replace(/0/g, '').length, 0) : null;
const target = (v) => { const t = v.target || '?'; return t.includes('/') || t.includes(':') ? t : v.netmask ? `${t}/${bits(v.netmask)}` : t; };
const everything = (t) => t === '0.0.0.0/0' || t === '::/0' || t === 'default';
const stops = (v) => ['blackhole', 'unreachable', 'prohibit'].includes(v.type);
const routeText = (v) => { const o = { net: everything(target(v)) ? _('dem ganzen Internet') : target(v), via: v.gateway ? WH.hostName(v.gateway) : ifName(v.interface) }; return stops(v) ? _('Nichts geht zu {net}', o) : _('Der Weg zu {net} führt über {via}', o); };

// the route that really is there: the kernel may have refused it
const live = (v) => ready().routing.routes.some((r) => (everything(target(v)) ? r.to === 'default' : r.to === target(v) || r.to + '/32' === target(v) || r.to + '/128' === target(v)) && (!v.gateway || r.via === v.gateway));

const row = (s) => { const off = s.v.disabled === '1', on = s.fresh || off || live(s.v); return WH.row({ icon: off ? 'visibility_off' : stops(s.v) ? 'block' : 'account_tree', tone: off ? 'off' : on ? 'primary' : 'warn', title: routeText(s.v), sub: off ? _('ausgeschaltet') : s.fresh ? _('vorgemerkt') : on ? _('aktiv') : _('eingetragen, aber gerade nicht aktiv'), wrap: true, more: true, act: 'open|route|' + s.id }); };

WH.card({
	page: 'net', tab: 'line', id: 'routes', order: 25,
	when: () => !!ready(),
	html() {
		const n = ready(), l = WH.routeSections(), w = n.routing.way || { list: {} }, ids = Object.keys(w.list || {});

		return h`${WH.head(_('Wege'), WH.mayRules() ? WH.button(_('Neue Route'), { act: 'newroute', icon: 'add' }) : '')}${WH.list(l.map(row).concat(ids.map((id) => { const c = net.clients.get(id); return WH.row({ icon: c ? WH.clientIcon(c) : 'devices_other', tone: 'primary', title: _('{name} nutzt {line}', { name: c ? WH.clientName(c) : WH.labelOf(id).name || WH.macOf(id), line: ifName(w.list[id].line) }), sub: w.list[id].strict ? _('nur diese Leitung, sonst kein Internet') : _('fällt sie aus, geht es über die andere'), wrap: true, more: !!c, act: c ? 'open|client|' + id : null }); }), [WH.row({ icon: 'network_check', tone: 'primary', title: _('Welchen Weg nimmt es?'), sub: _('Für ein Gerät und ein Ziel nachsehen'), more: true, act: 'probe' }), WH.row({ icon: 'dns', title: _('Alle Routen'), sub: _('Die ganze Tabelle, wie der Router sie benutzt'), more: true, act: 'open|routes' })]))}${w.rival ? h`<p class="note">${_('{name} regelt auf diesem Router die Leitungen. Wege für einzelne Geräte stellst du dort ein.', { name: w.rival })}</p>` : ''}`;
	}
});

const FROM = { kernel: () => _('eigenes Netz'), static: () => _('eingestellt'), dhcp: 'DHCP', ra: 'IPv6 RA', boot: () => _('von Hand oder Programm') };

WH.sheets.routes = () => {
	const n = ready();

	if (!n) return null;

	const part = (v6) => { const l = n.routing.routes.filter((r) => !!r.v6 === v6); return !l.length ? null : { key: 'r' + v6, html: h`<h3>${v6 ? 'IPv6' : 'IPv4'}</h3>${WH.list(l.map((r) => { const dev = (n.nw.nets.find((x) => x.dev === r.dev) || {}).name, f = FROM[r.proto]; return WH.row({ icon: r.type ? 'block' : r.to === 'default' ? 'public' : r.proto === 'kernel' ? 'lan' : 'account_tree', title: r.to === 'default' ? _('Internet') : r.to, sub: [r.type || '', r.via ? _('über {name}', { name: r.via }) : '', dev ? ifName(dev) : r.dev, r.metric ? _('Rang {n}', { n: r.metric }) : '', r.table && r.table !== 'main' ? _('Tabelle {n}', { n: r.table }) : '', typeof f === 'function' ? f() : f || ''].filter(Boolean).join(', '), wrap: true }); }))}` }; };

	return { title: _('Alle Routen'), parts: [
		{ key: 'h', html: h`<p class="note">${_('Es gilt immer das genaueste Ziel. Passen zwei gleich gut, gewinnt der kleinere Rang.')}</p>` },
		part(false), part(true),
		n.routing.rules.length ? { key: 'u', html: h`<h3>${_('Vorher gefragte Regeln')}</h3>${WH.list(n.routing.rules.map((r) => WH.row({ icon: 'swap_vert', title: r.text, sub: `${r.v6 ? 'IPv6' : 'IPv4'}, ${_('Rang {n}', { n: r.pref })}`, wrap: true })))}` } : null
	] };
};

// -------------------------------------------------------------- one route

const isV6 = (s) => /^[0-9a-f:]+$/i.test(s) && s.includes(':');

WH.does.newroute = () => { WH.form({ kind: 'route', id: 'new', target: '', gateway: '', interface: '', metric: '', type: '', table: '', mtu: '', onlink: false, off: false }); WH.open('route', 'new'); };

const cidr = (s) => { const [a, m] = s.split('/'), six = isV6(a); return (six || WH.isIp(a)) && (m == null || (/^\d{1,3}$/.test(m) && +m <= (six ? 128 : 32))); };

// what is missing, what is doubtful
function judge(f) {
	const six = f.target.includes(':'), t = T(), at = f.gateway && WH.isIp(f.gateway) ? t.netAt(f.gateway) : null, m = t.model();

	if (!f.target) return { wait: true };
	if (!cidr(f.target)) return { bad: _('Das Ziel ist keine Adresse und kein Netz. Beispiel: 10.20.0.0/16') };
	if (f.gateway && (isV6(f.gateway) !== six || !(six || WH.isIp(f.gateway)))) return { bad: _('Ziel und nächster Router müssen beide IPv4 oder beide IPv6 sein.') };

	const face = f.interface || (at && at.name) || '';

	if (!face) return { bad: f.gateway ? _('Der nächste Router liegt in keinem deiner Netze. Wähle die Schnittstelle selbst.') : _('Bitte den nächsten Router oder eine Schnittstelle angeben.'), need: true };
	if (!six && !f.gateway && !f.type && !everything(f.target) && WH.routerNets().some((x) => x.addr + '/' + x.mask === f.target)) return { bad: _('Dieses Netz hängt direkt am Router, dafür braucht es keine Route.') };

	const warn = [], own = WH.routerNets().find((x) => !six && !everything(f.target) && (WH.inNet(x.addr, f.target) || WH.inNet(f.target.split('/')[0], x.addr + '/' + x.mask)));

	if (everything(f.target)) warn.push([_('Das ändert den Weg ins Internet'), _('Alle Geräte gehen dann diesen Weg, wenn der Rang kleiner ist als der deiner Leitung.')]);
	if (own) warn.push([_('Überschneidet sich mit {name}', { name: t.netTitle(own.name) }), _('Geräte in diesem Netz könnten nicht mehr erreichbar sein.')]);
	if (at && f.gateway === at.addr) return { bad: _('Das ist der Router selbst. Gemeint ist das Gerät, das den Weg weiter kennt.') };
	if (at && !f.type && m) {
		const z = t.zoneOfNet(m, at.name);

		if (z && !t.outside(m, z) && !WH.decide(m, { src: z.name, dest: z.name }).ok) warn.push([_('Die Firewall lässt es noch nicht durch'), _('In der Zone {name} dürfen Geräte einander nicht über den Router erreichen.', { name: z.name })]);
	}
	return { face, six, warn };
}

WH.sheets.route = (id) => {
	const n = ready(), s = n && WH.routeSections().find((x) => x.id === id);

	if (!n || (id !== 'new' && !s)) return null;

	let f = WH.form();

	if (!f || f.kind !== 'route' || f.id !== id) f = WH.form(Object.assign({ kind: 'route', id }, Object.fromEntries(['gateway', 'interface', 'metric', 'type', 'table', 'mtu'].map((k) => [k, s ? s.v[k] || '' : ''])), { target: s ? target(s.v) : '', onlink: !!s && s.v.onlink === '1' }));

	const j = judge(f), faces = n.nw.nets.map((x) => [x.name, ifName(x.name)]), edit = WH.mayRules(), xp = WH.keep('rules') === 'x' || f.metric || f.type || f.table || f.mtu || f.onlink;

	return {
		title: s ? _('Route') : _('Neue Route'),
		parts: [
			{ key: 'h', html: h`<p class="note">${s ? routeText(s.v) : _('Nötig, wenn hinter einem anderen Gerät noch ein Netz liegt, etwa hinter einem zweiten Router oder einem VPN-Server. Deine eigenen Netze kennt der Router schon.')}</p>` },
			edit ? { key: 'f', html: h`<div class="panel">${WH.field('target', _('Zielnetz'), { hint: '10.20.0.0/16' })}${WH.field('gateway', _('über dieses Gerät (IP-Adresse)'), { hint: '192.168.1.10' })}${j.need || f.interface || xp ? WH.pick('interface', _('Schnittstelle'), [['', _('von selbst')], ...faces]) : ''}${xp ? h`<div class="pair">${WH.field('metric', _('Rang (Metrik)'), { hint: '0' })}${WH.pick('type', _('Art'), [['', _('normal')], ['unreachable', _('nicht erreichbar melden')], ['blackhole', _('still verwerfen')], ['prohibit', _('verbieten')]])}</div><div class="pair">${WH.field('table', _('Tabelle'), { hint: 'main' })}${WH.field('mtu', 'MTU')}</div>${WH.tick2('onlink', _('Nächster Router ist direkt erreichbar, auch ohne passendes Netz'))}` : ''}</div>${xp ? '' : h`<div class="btns">${WH.button(_('Mehr Angaben'), { act: 'routemore', kind: 'text', icon: 'tune' })}</div>`}` } : null,
			j.bad && (f.touched || s) ? { key: 'b', html: T().say('warn', _('So geht es nicht'), j.bad) } : (j.warn || []).length ? { key: 'w', html: WH.list(j.warn.map(([a, b]) => WH.row({ icon: 'warning', tone: 'warn', title: a, sub: b, wrap: true }))) } : null,
			edit && j.face && (f.touched || !s) ? { key: 'd', html: h`<div class="btns" style="margin:0">${WH.button(_('Vormerken'), { act: 'saveroute', kind: 'filled', icon: 'check' })}</div>` } : null,
			edit && s ? { key: 'm', html: h`<div class="btns" style="margin:0">${WH.button(s.v.disabled === '1' ? _('Einschalten') : _('Ausschalten'), { act: `routedo|${id}|${s.v.disabled === '1' ? 'on' : 'off'}`, kind: 'outlined' })}${WH.button(_('Löschen'), { act: `routedo|${id}|del`, kind: 'text', icon: 'delete' })}</div>` } : !edit ? { key: 'm', html: WH.mayNote() } : null
		]
	};
};

WH.does.routemore = () => { WH.keep('rules', 'x'); WH.render(); };
WH.does.saveroute = () => {
	const f = WH.form(), j = judge(f), s = WH.routeSections().find((x) => x.id === f.id), type = j.six ? 'route6' : 'route';

	if (!j.face) return;
	if ([f.metric, f.mtu].some((x) => x && !/^\d{1,9}$/.test(x))) return WH.say(_('Rang und MTU sind Zahlen.'));

	const v = { target: f.target.includes('/') ? f.target : f.target + (j.six ? '/128' : '/32'), gateway: f.type ? '' : f.gateway, interface: j.face, metric: f.metric, type: f.type, table: f.table, mtu: f.mtu, onlink: f.onlink ? '1' : '' }, text = routeText(v);

	if (s && s.type === type) WH.step(text, [{ op: 'set', type, id: s.id, v: Object.assign(v, type === 'route' ? { netmask: '' } : {}) }]);
	else WH.step(text, (s ? [{ op: 'del', type: s.type, id: s.id }] : []).concat([{ op: 'add', type, id: WH.newId(), v: WH.clean(v) }]));
	WH.form(null);
	WH.close();
};
WH.does.routedo = (id, what) => {
	const s = WH.routeSections().find((x) => x.id === id), name = routeText(s.v);

	WH.step(what === 'del' ? _('„{name}“ löschen', { name }) : what === 'on' ? _('„{name}“ einschalten', { name }) : _('„{name}“ ausschalten', { name }), [what === 'del' ? { op: 'del', type: s.type, id } : { op: 'set', type: s.type, id, v: { disabled: what === 'on' ? '' : '1' } }]);
	if (what === 'del') WH.close();
};

// ---------------------------------------------- a line for a single device

const wayOf = (id) => { const n = ready(); return (n && n.routing.way && n.routing.way.list[id]) || null; };

async function setWay(id, line, strict) {
	const n = ready();

	try {
		const [r] = await n.call([['wrthog', 'way', { mac: WH.macOf(id), line, strict }]]);

		if (r.way) n.routing.way = r.way;
		WH.say(r.error === 'rival' ? _('{name} regelt auf diesem Router die Leitungen.', { name: r.what }) : r.error || !r.ok ? _('Das Gerät hat das abgelehnt.') : line ? _('Neue Verbindungen gehen jetzt über {name}', { name: ifName(line) }) : _('Nutzt wieder den normalen Weg'));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	WH.render();
}

WH.inputs.way = (v, el) => { el.blur(); setWay(el.dataset.id, v, !!(wayOf(el.dataset.id) || {}).strict); };
WH.inputs.strict = (v, el) => { el.blur(); setWay(el.dataset.id, wayOf(el.dataset.id).line, v); };

WH.clientPart({
	id: 'way', order: 7.7,
	html(c) {
		const n = ready(), w = n && n.routing.way, own = wayOf(c.id), t = T();

		if (!w || !w.can || !WH.isLive() || (!own && (w.lines.length < 2 || w.rival)) || !t.ipOf(c)) return null;

		const at = t.netAt(t.ipOf(c)), m = t.model(true), z = at && t.zoneOfNet(m, at.name), l = own && w.lines.find((x) => x.name === own.line), to = l && t.zoneOfNet(m, l.name), shut = z && to && !WH.decide(m, { src: z.name, dest: to.name }).ok, all = w.lines.concat(own && !l ? [{ name: own.line }] : []);

		if (!at || (n.fw.lines || []).includes(at.name)) return null;
		return h`<h3>${_('Weg ins Internet')}</h3><div class="panel">${n.has('wrthog.way') ? h`<label class="field">${_('Leitung')}<select data-change="way" data-id="${c.id}"><option value="">${_('wie alle anderen')}</option>${all.map((x) => h`<option value="${x.name}"${raw(own && own.line === x.name ? ' selected' : '')}>${ifName(x.name)}${x.vpn ? ' (VPN)' : ''}</option>`)}</select></label>${own ? h`<label class="check"><input type="checkbox" data-change="strict" data-id="${c.id}"${raw(own.strict ? ' checked' : '')}><span>${_('Nur diese Leitung. Fällt sie aus, hat das Gerät kein Internet.')}</span></label>` : ''}` : h`<p>${own ? ifName(own.line) : _('wie alle anderen')}</p>`}${own && !l ? h`<p class="note">${own.strict ? _('Die Leitung ist gerade weg, deshalb hat das Gerät kein Internet.') : _('Die Leitung ist gerade weg, es geht über die normale.')}</p>` : ''}${shut ? h`<p class="note">${_('Die Firewall erlaubt {a} → {b} noch nicht.', { a: t.zoneTitle(m, z.name), b: to.name })} <button class="link" data-do="open|pair|${z.name}|${to.name}">${_('Ansehen')}</button></p>` : ''}${own ? h`<p class="note">${_('Gilt für IPv4 und neue Verbindungen. IPv6 bleibt für dieses Gerät aus, solange die Leitung steht. Namen löst weiter der Router auf.')}</p>` : ''}</div>`;
	}
});

})();
