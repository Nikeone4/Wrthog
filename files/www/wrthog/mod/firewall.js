// SPDX-License-Identifier: Apache-2.0
//
// Module "firewall": the rules of the router. One and the same configuration
// is shown twice: as sentences that say who may reach whom, and as the full
// table for experts. Changes are collected first, then checked against a model
// of fw4 ("who reaches whom afterwards"), applied together, and the router
// takes them back by itself unless Wrthog reaches it again.

'use strict';

(() => {

const { h, raw, _, net, num } = WH, V = WH.view;

const many = (v) => Array.isArray(v) ? v : v == null || v === '' ? [] : String(v).split(/\s+/);
const one = (v) => Array.isArray(v) ? v[0] : v;

// ------------------------------------------------------------------- module

WH.module({
	id: 'firewall',
	icon: 'shield',
	title: () => _('Firewall und Routing'),
	about: () => _('Wer darf wohin, Freigaben von außen, Routen, abgewiesene Zugriffe'),
	needs: ['wrthog.firewall'],
	when: (n) => !!(n.helper && n.helper.router),
	suits: (n) => WH.isRouter(n),
	missing: () => _('Zusatzdienst fehlt oder ist zu alt'),
	pkg: 'wrthogd',
	every: 6,
	ask: () => [['wrthog', 'firewall'], ['wrthog', 'routing'], ['wrthog', 'refused']],
	read(n, a) { take(n, a); }
});

function take(n, [f, r, x]) {
	if (f && !f.error) n.fw = f;
	if (r && !r.error) n.routing = r;
	if (x && !x.error) n.refused = x;
	n.fwAt = Date.now();
}

const gate = WH.gate = () => WH.sortedNodes().find((n) => n.online && n.fw && n.fw.can) || null;
const may = WH.mayRules = () => { const n = gate(); return !!n && n.has('wrthog.change') && !n.fw.old; };
const reload = WH.reloadRules = async () => { const n = gate(); if (n) try { take(n, await n.call([['wrthog', 'firewall'], ['wrthog', 'routing'], ['wrthog', 'refused']])); } catch (e) { /* the next round will tell */ } WH.render(); };

// ------------------------------------------------------- changes in waiting
// A step is what a person did, with a sentence and one or more operations.

const plan = WH.plan = { steps: [], rev: null, n: 0 };
const ops = () => [].concat(...plan.steps.map((s) => s.ops));

let job = null;      // the change that is on its way to the router
const busy = () => !!job && job.state === 'wait';

WH.newId = () => 'new' + (++plan.n);
WH.step = (text, list) => {
	const n = gate();

	if (!n || !list.length) return;
	// what is on its way to the router must not change underneath
	if (busy()) return WH.say(_('Warte kurz, die letzte Änderung wird noch geprüft.'));
	if (!plan.steps.length) plan.rev = n.fw.rev;

	const s = { text, ops: list };

	plan.steps.push(s);
	WH.say(_('Vorgemerkt: {text}', { text }), () => { if (plan.steps[plan.steps.length - 1] === s) WH.does.unstep(); });
	WH.render();
};

// the sections as they would be with the changes
const withOps = WH.withOps = (list, todo, types) => {
	const l = list.map((s) => ({ id: s.id, type: s.type, v: Object.assign({}, s.v) }));

	for (const o of todo) {
		if (!types.includes(o.type)) continue;

		let i = l.findIndex((s) => s.id === o.id);

		if (o.op === 'del') { if (i >= 0) l.splice(i, 1); continue; }
		if (o.op === 'add') { l.push({ id: o.id, type: o.type, v: {}, fresh: true }); i = l.length - 1; }
		if (i < 0) continue;
		for (const k of Object.keys(o.v || {})) if (o.v[k] === '' || (Array.isArray(o.v[k]) && !o.v[k].length)) delete l[i].v[k]; else l[i].v[k] = o.v[k];
		if (o.before != null) {
			const [me] = l.splice(i, 1), to = o.before === '' ? -1 : l.findIndex((s) => s.id === o.before);

			if (to >= 0) l.splice(to, 0, me);
			else l.splice(l.reduce((a, s, k) => s.type === me.type ? k + 1 : a, l.length), 0, me);
		}
	}
	return l;
};

const FW = ['defaults', 'zone', 'forwarding', 'rule', 'redirect', 'nat', 'include', 'ipset'], cache = {};

const build = (list) => {
	const d = (list.find((s) => s.type === 'defaults') || { v: {} }).v, up = (x, or) => String(x || or || 'DROP').toUpperCase(), on = (s) => s.v.enabled !== '0';

	return {
		all: list,
		forward: up(d.forward), input: up(d.input),
		zones: list.filter((s) => s.type === 'zone' && on(s) && s.v.name).map((s) => ({ id: s.id, v: s.v, name: s.v.name, nets: many(s.v.network), devs: many(s.v.device), input: up(s.v.input, d.input), output: up(s.v.output, d.output), forward: up(s.v.forward, d.forward), masq: s.v.masq === '1' })),
		ways: list.filter((s) => s.type === 'forwarding' && on(s)),
		rules: list.filter((s) => s.type === 'rule'),
		redirects: list.filter((s) => s.type === 'redirect')
	};
};

const model = WH.rulesModel = (now) => {
	const n = gate();

	if (!n) return null;

	const key = now ? 'now' : 'plan', mark = n.fwAt + '/' + (now ? 0 : ops().length + '/' + plan.n + '/' + plan.steps.length);

	if (!cache[key] || cache[key].mark !== mark) cache[key] = { mark, m: build(withOps(n.fw.sections, now ? [] : ops(), FW)) };
	return cache[key].m;
};

WH.routeSections = (now) => { const n = gate(); return n && n.routing ? withOps(n.routing.sections, now ? [] : ops(), ['route', 'route6']) : []; };

// ------------------------------------------------------------ who is where

const int = WH.ipInt = (ip) => ip.split('.').reduce((a, x) => a * 256 + +x, 0);
const isIp = WH.isIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split('.').every((x) => +x < 256);
const inside = WH.inNet = (ip, cidr) => { const [a, m] = cidr.split('/'), size = 2 ** (32 - (m == null ? 32 : +m)); return isIp(ip) && isIp(a) && Math.floor(int(ip) / size) === Math.floor(int(a) / size); };
const routerNets = WH.routerNets = () => { const n = gate(); return ((n && n.nw && n.nw.nets) || []).filter((x) => x.addr && x.mask); };
const netAt = (ip) => ip && isIp(ip) ? routerNets().find((x) => inside(ip, x.addr + '/' + x.mask)) || null : null;

const outside = (m, z) => { const n = gate(); return z.nets.some((x) => (n.fw.lines || []).includes(x)) || (z.masq && z.input !== 'ACCEPT') || /^wan\d*$/.test(z.name); };
const zone = (m, name) => m.zones.find((z) => z.name === name) || null;
const inner = (m) => m.zones.filter((z) => !outside(m, z));
const outer = (m) => m.zones.filter((z) => outside(m, z));
const zoneOfNet = (m, name) => m.zones.find((z) => z.nets.includes(name)) || null;

const ipOf = (c) => c.ip || (WH.known && WH.known.get(c.id) || {}).ip || null;
const zoneOf = (m, c) => { const x = netAt(ipOf(c)); return x ? zoneOfNet(m, x.name) : null; };
const byIp = (ip) => Array.from(net.clients.values()).find((c) => ipOf(c) === ip) || null;
const hostName = WH.hostName = (ip) => { const c = byIp(ip), n = c ? null : WH.byAddr(ip); return c ? WH.clientName(c) : n ? n.label : ip; };
const macName = (mac) => { const id = WH.idOf(mac), c = net.clients.get(id); return c ? WH.clientName(c) : WH.labelOf(id).name || mac; };

const netTitle = (name) => { const e = gate().nw && gate().nw.at && gate().nw.at[name], own = e && WH.labelOf('v_' + e.id).name; return own || (name === 'lan' ? _('Heimnetz') : name); };
const zoneTitle = (m, name) => {
	if (name === '*') return _('Alle Netze');

	const z = zone(m, name);

	if (!z) return name;
	if (outside(m, z)) return outer(m).length > 1 ? `Internet (${name})` : 'Internet';
	return z.nets.length ? z.nets.map(netTitle).join(', ') : name === 'lan' ? _('Heimnetz') : name;
};
const zoneIcon = (m, z) => outside(m, z) ? 'public' : z.nets.some((x) => /^(wg|tun|vpn|tailscale)/.test(x)) || z.devs.some((x) => /^(wg|tun|tailscale|zt)/.test(x)) ? 'lock' : 'lan';

// ------------------------------------------------- what fw4 would decide
// Rules for all zones first, then those of the zone in their order, then the
// allowed directions, then what the zone does with the rest.

const protos = (v) => { const l = many(v.proto).map((x) => String(x).toLowerCase()); return !l.length || l.includes('tcpudp') ? ['tcp', 'udp'] : l.map((x) => x === '6' ? 'tcp' : x === '17' ? 'udp' : x === '*' || x === 'any' ? 'all' : x); };
const LIMITS = ['src_port', 'start_time', 'stop_time', 'start_date', 'stop_date', 'weekdays', 'monthdays', 'limit', 'mark', 'dscp', 'ipset', 'helper', 'extra', 'device', 'icmp_type'];
const bare = (v) => protos(v).includes('all') && !['src_ip', 'src_mac', 'dest_ip', 'dest_port'].concat(LIMITS).some((k) => many(v[k]).length) && !/^ipv/.test(v.family || '');

const hit = (list, test) => { const no = list.filter((x) => x[0] === '!'), yes = list.filter((x) => x[0] !== '!'); return (!yes.length || yes.some(test)) && !no.some((x) => test(x.replace(/^! ?/, ''))); };
const portIn = (p, r) => { const [a, b] = String(r).split(/[-:]/); return p >= +a && p <= +(b || a); };

// q: { src, mac, ip, dest (null = the router), dip, proto, port }; without a protocol it asks for "everything"
function matches(v, q) {
	if (!q.proto) return bare(v);
	if ((v.family || '') === 'ipv6') return false;

	const p = protos(v);

	if (!p.includes('all') && !p.includes(q.proto)) return false;
	if (many(v.src_mac).length && !(q.mac && hit(many(v.src_mac).map((x) => x.toLowerCase()), (x) => x === q.mac))) return false;
	if (many(v.src_ip).length && !(q.ip && hit(many(v.src_ip), (x) => inside(q.ip, x)))) return false;
	if (many(v.dest_ip).length && !(q.dip && hit(many(v.dest_ip), (x) => inside(q.dip, x)))) return false;
	if (many(v.dest_port).length && !(q.port && hit(many(v.dest_port).map(String), (x) => portIn(q.port, x)))) return false;
	if (many(v.icmp_type).length && q.proto === 'icmp' && !many(v.icmp_type).some((x) => /echo-request|^8$/.test(x))) return false;
	return true;
}

const chain = (v, q) => (v.src === '*' || v.src === q.src) && (q.dest == null ? !v.dest : v.dest === '*' || v.dest === q.dest);

function decide(m, q) {
	const l = m.rules.filter((r) => r.v.enabled !== '0' && r.v.src && chain(r.v, q)), some = [];

	for (const r of l.filter((x) => x.v.src === '*').concat(l.filter((x) => x.v.src !== '*'))) {
		const t = String(r.v.target || '').toUpperCase();

		if (!['ACCEPT', 'REJECT', 'DROP'].includes(t) || !matches(r.v, q)) continue;
		// only now and then: note it and look further
		if (q.proto && LIMITS.some((k) => k !== 'icmp_type' && many(r.v[k]).length)) { some.push(r); continue; }
		return { ok: t === 'ACCEPT', quiet: t === 'DROP', rule: r, some };
	}

	const z = zone(m, q.src);

	if (q.dest == null) return { ok: !!z && z.input === 'ACCEPT', quiet: !!z && z.input === 'DROP', policy: true, some };

	const w = m.ways.find((f) => (f.v.src === '*' || f.v.src === q.src) && (f.v.dest === '*' || f.v.dest === q.dest) && !(q.proto && f.v.family === 'ipv6'));

	if (w) return { ok: true, way: w, some };
	return { ok: q.src === q.dest && !!z && z.forward === 'ACCEPT', policy: true, some };
}

WH.decide = decide;

// OpenWrt brings these along
const BASE = /^(Allow-(DHCP-Renew|Ping|IGMP|DHCPv6|MLD|ICMPv6-Input|ICMPv6-Forward|IPSec-ESP|ISAKMP)|Support-UDP-Traceroute)$/;
const isBase = (r) => BASE.test(r.v.name || '');
const exceptions = (m, src, dest) => m.rules.filter((r) => r.v.enabled !== '0' && r.v.src && !isBase(r) && chain(r.v, { src, dest }) && !bare(r.v));

// ------------------------------------------------------------------ words

const SERVICES = [
	['all', () => _('Alles'), ['all'], []],
	['web', () => _('Webseiten'), ['tcp', 'udp'], ['80', '443']],
	['dns', () => _('Namen auflösen (DNS)'), ['tcp', 'udp'], ['53']],
	['dhcp', () => _('Adresse holen (DHCP)'), ['udp'], ['67']],
	['ping', () => 'Ping', ['icmp'], []],
	['print', () => _('Drucken'), ['tcp'], ['515', '631', '9100']],
	['files', () => _('Dateifreigaben'), ['tcp'], ['139', '445']],
	['ha', () => 'Home Assistant', ['tcp'], ['8123']],
	['mqtt', () => 'MQTT', ['tcp'], ['1883', '8883']],
	['sonos', () => 'Sonos', ['tcp'], ['1400', '1443', '3400', '3401', '3500']],
	['cast', () => 'Chromecast', ['tcp'], ['8008', '8009', '8443']],
	['ssh', () => 'SSH', ['tcp'], ['22']],
	['rdp', () => _('Windows-Fernzugriff (RDP)'), ['tcp', 'udp'], ['3389']],
	['wg', () => 'WireGuard', ['udp'], ['51820']]
];
const same = (a, b) => a.length === b.length && a.slice().sort().join() === b.slice().sort().join();
const serviceOf = (v) => SERVICES.find((s) => same(protos(v), s[2]) && same(many(v.dest_port).map(String), s[3])) || null;
const portText = (p, l) => (p.includes('all') ? _('Alles') : p.map((x) => x.toUpperCase()).join('+')) + (l.length ? ' ' + l.join(', ') : '');
const whatText = (v) => { const s = serviceOf(v); return s ? s[1]() : portText(protos(v), many(v.dest_port)); };
const DAYS = [['Mon', () => _('Mo')], ['Tue', () => _('Di')], ['Wed', () => _('Mi')], ['Thu', () => _('Do')], ['Fri', () => _('Fr')], ['Sat', () => _('Sa')], ['Sun', () => _('So')]];
const whenText = (v) => { const d = many(v.weekdays), t = v.start_time || v.stop_time; return !d.length && !t ? '' : [d.length ? DAYS.filter(([k]) => d.includes(k)).map(([, f]) => f()).join(', ') : _('täglich'), t ? `${(v.start_time || '00:00').slice(0, 5)}–${(v.stop_time || '24:00').slice(0, 5)}` : ''].filter(Boolean).join(' '); };

const short = (l) => l.length > 3 ? l.slice(0, 2).concat(_('{n} weitere', { n: l.length - 2 })).join(', ') : l.join(', ');
const fromText = (m, v) => many(v.src_mac).length ? short(many(v.src_mac).map(macName)) : many(v.src_ip).length ? short(many(v.src_ip).map(hostName)) : v.src === '*' ? _('Jedes Netz') : zone(m, v.src) && outside(m, zone(m, v.src)) ? _('Das Internet') : _('Netz {name}', { name: zoneTitle(m, v.src) });
const toText = (m, v) => many(v.dest_ip).length ? short(many(v.dest_ip).map(hostName)) : !v.dest ? _('den Router') : v.dest === '*' ? _('alle anderen Netze') : zone(m, v.dest) && outside(m, zone(m, v.dest)) ? _('das Internet') : _('das Netz {name}', { name: zoneTitle(m, v.dest) });

const sentence = WH.ruleText = (m, r) => {
	const v = r.v, t = String(v.target || '').toUpperCase(), o = { a: fromText(m, v), b: toText(m, v) };

	return t === 'ACCEPT' ? _('{a} darf {b} erreichen', o) : t === 'REJECT' || t === 'DROP' ? _('{a} darf {b} nicht erreichen', o) : v.name || t;
};
const detail = (r) => [r.v.enabled === '0' ? _('ausgeschaltet') : '', whatText(r.v), whenText(r.v), LIMITS.some((k) => ['limit', 'mark', 'ipset', 'dscp', 'helper'].includes(k) && many(r.v[k]).length) ? _('mit weiteren Bedingungen') : ''].filter(Boolean).join(', ');
const hits = (r, i) => { const n = gate(), x = n && n.fw.hits && n.fw.hits[r.v.name || `@${r.type}[${i}]`]; return x ? x[0] : 0; };
const outText = (m, r) => { const v = r.v, p = many(v.src_dport).join(', '); return _('{port} führt zu {name}', { port: portText(protos(v), many(v.src_dport)), name: hostName(one(v.dest_ip) || '?') + (v.dest_port && v.dest_port !== p ? `:${v.dest_port}` : '') }); };

// -------------------------------------------------- what is wrong with them

const RISK = { 22: 'SSH', 23: 'Telnet', 139: 'Windows (SMB)', 445: 'Windows (SMB)', 1883: 'MQTT', 3306: 'MySQL', 3389: 'Windows (RDP)', 5432: 'PostgreSQL', 5900: 'VNC', 6379: 'Redis' };
const wanAddr = WH.wanAddr = () => { const n = gate(), w = (WH.wan && WH.wan.active) || (n.fw.lines || [])[0], x = routerNets().find((y) => y.name === w); return x ? x.addr : null; };
const shared = WH.sharedAddr = () => { const a = wanAddr(); return !!a && ['100.64.0.0/10', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some((c) => inside(a, c)); };

// a rule further up that catches all of it already
const covers = (a, b) => {
	if (!['ACCEPT', 'REJECT', 'DROP'].includes(String(a.target).toUpperCase()) || LIMITS.some((k) => many(a[k]).length) || a.src !== b.src || (a.dest || '') !== (b.dest || '') || /^ipv/.test(a.family || '')) return false;
	if (!protos(a).includes('all') && !protos(b).every((p) => protos(a).includes(p))) return false;
	return ['src_ip', 'src_mac', 'dest_ip', 'dest_port'].every((k) => !many(a[k]).length || (many(b[k]).length && many(b[k]).every((x) => many(a[k]).includes(x))));
};

function check(m) {
	const r = [], n = gate(), add = (tone, title, text, act) => r.push({ tone, icon: 'shield', title, text, act }), reserved = Object.values(n.fw.hosts || {}).map((x) => x.ip).concat(ops().filter((o) => o.type === 'host' && o.v).map((o) => o.v.ip));

	for (const z of outer(m)) {
		if (z.input === 'ACCEPT') add('bad', _('Der Router ist aus dem Internet offen'), _('Die Zone {name} nimmt alles an. Stelle „zum Router“ auf Ablehnen.', { name: z.name }), 'open|fwzone|' + z.id);
		for (const i of inner(m)) if (decide(m, { src: z.name, dest: i.name }).ok) add('bad', _('Das Internet darf in {name}', { name: zoneTitle(m, i.name) }), _('Alle Geräte dort sind von außen erreichbar.'), `open|pair|${z.name}|${i.name}`);
	}
	for (const f of m.rules) {
		const z = zone(m, f.v.src);

		if (f.v.enabled === '0' || !z || !outside(m, z) || String(f.v.target).toUpperCase() !== 'ACCEPT' || f.v.dest || many(f.v.src_ip).length || !protos(f.v).some((p) => p === 'tcp' || p === 'all')) continue;

		const p = many(f.v.dest_port), open = !p.length ? _('alle Ports') : ['22', '80', '443'].filter((x) => p.some((y) => portIn(+x, y))).join(', ');

		if (open) add('bad', _('Router-Anmeldung aus dem Internet erreichbar'), _('„{name}“ erlaubt {ports}. Nimm lieber ein VPN.', { name: f.v.name || _('Regel ohne Namen'), ports: open }), 'open|fwrule|' + f.id);
	}
	for (const f of m.redirects) {
		if (f.v.enabled === '0' || String(f.v.target || 'DNAT').toUpperCase() !== 'DNAT' || !zone(m, f.v.src) || !outside(m, zone(m, f.v.src))) continue;

		const risky = Object.keys(RISK).find((p) => (many(f.v.dest_port)[0] || many(f.v.src_dport)[0]) === p), ip = one(f.v.dest_ip);

		if (risky && !many(f.v.src_ip).length) add('warn', _('{name} ist aus dem Internet erreichbar', { name: RISK[risky] }), _('{host} ist damit ein beliebtes Ziel. Ein VPN ist sicherer.', { host: hostName(ip) }), 'open|opening|' + f.id);
		if (ip && isIp(ip) && netAt(ip) && !reserved.includes(ip) && !WH.byAddr(ip)) add('warn', _('Freigabe kann ins Leere laufen'), _('{host} hat keine feste Adresse. Bekommt es eine andere, zeigt die Freigabe auf das falsche Gerät.', { host: hostName(ip) }), 'open|opening|' + f.id);
	}
	m.rules.forEach((b, i) => {
		if (b.v.enabled === '0' || isBase(b)) return;

		const a = m.rules.slice(0, i).find((x) => x.v.enabled !== '0' && covers(x.v, b.v));

		if (a) add('warn', _('Eine Regel wirkt nie'), _('„{b}“ kommt nie dran, weil „{a}“ weiter oben schon alles davon entscheidet.', { a: a.v.name || sentence(m, a), b: b.v.name || sentence(m, b) }), 'open|fwrule|' + b.id);
	});
	for (const x of routerNets()) if (!x.wan && !(n.fw.lines || []).includes(x.name) && x.name !== 'loopback' && !zoneOfNet(m, x.name) && !m.zones.some((z) => z.devs.includes(x.dev))) add('warn', _('Netz {name} gehört zu keiner Zone', { name: netTitle(x.name) }), _('Für Geräte dort gilt nur die Grundeinstellung, meist kommen sie nirgends hin.'), 'open|fwzone|new/' + x.name);
	if ((n.fw.skipped || []).length) add('warn', _('OpenWrt überspringt Regeln'), n.fw.skipped[0].slice(0, 160), 'expert');
	return r;
}

WH.rules.push(() => { const m = model(true); return m ? check(m) : []; });

// ------------------------------------------------------------------- cards

const style = () => WH.keep('rules') === 'x' ? 'x' : 's';

WH.does.style = (k) => { WH.keep('rules', k); WH.render(); };
WH.does.expert = () => { WH.keep('rules', 'x'); WH.does.go('traffic', 'rules'); };

const card = (o) => WH.card(Object.assign({ page: 'traffic', tab: 'rules' }, o, { when: () => !!gate() && (!o.style || o.style === style()) && (!o.when || o.when()) }));
const note = WH.mayNote = () => may() ? '' : !gate().fw.old && WH.canAllow(gate(), 'firewall') ? WH.allow([gate()], 'firewall', _('Wrthog zeigt die Firewall hier nur an. Zum Ändern braucht es dein Ja.')) : h`<p class="note">${gate().fw.old ? _('Zum Ändern braucht der Router OpenWrt 23.05 oder neuer.') : _('Ändern geht erst mit dem Recht für Firewall und Routing. Das vergibst du bei der Installation auf {name}.', { name: gate().label })}</p>`;

card({ id: 'fwstyle', order: 1, wide: true, html: () => WH.segments([['s', _('Einfach')], ['x', _('Experte')]], style(), 'style') });

const left = (p) => Math.max(0, Math.round(p.until - gate().fw.now - (Date.now() - gate().fwAt) / 1000));

// what waits: shown above everything, also on the page of the routes
const waiting = {
	order: 2, wide: true,
	when: () => !!gate() && (plan.steps.length > 0 || !!job || !!gate().fw.pending),
	html() {
		if (job) return h`${progress()}`;

		const p = gate().fw.pending;

		if (p && !plan.steps.length) return h`<div class="panel"><h3>${_('Eine Änderung wartet auf dein Ja')}</h3><p>${_('Ohne Bestätigung nimmt der Router sie in {n} s zurück.', { n: left(p) })}</p>${may() ? h`<div class="btns">${WH.button(_('Behalten'), { act: 'keepnow', kind: 'filled' })}${WH.button(_('Zurücknehmen'), { act: 'takeback', kind: 'text' })}</div>` : ''}</div>`;
		return WH.list([WH.row({ icon: 'edit', tone: 'primary', title: plan.steps.length === 1 ? _('1 Änderung vorgemerkt') : _('{n} Änderungen vorgemerkt', { n: plan.steps.length }), sub: _('Ansehen und anwenden'), more: true, act: 'open|plan' })]);
	}
};

WH.card(Object.assign({ page: 'traffic', tab: 'rules', id: 'fwplan' }, waiting));
WH.card(Object.assign({ page: 'net', tab: 'line', id: 'netplan' }, waiting));

// ---- simple: who may reach whom

const cells = (m) => { const l = inner(m).concat(outer(m)); return { from: l, to: l }; };
const SIGN = { yes: ['check', 'good', () => _('erlaubt')], no: ['block', 'off', () => _('gesperrt')], some: ['tune', 'warn', () => _('teilweise')] };
const cell = (m, a, b) => { const d = decide(m, { src: a, dest: b }), e = exceptions(m, a, b); return !e.length ? d.ok ? 'yes' : 'no' : 'some'; };

card({
	id: 'fwmatrix', order: 4, style: 's', wide: true,
	html() {
		const m = model(), { from, to } = cells(m), head = (z) => h`<span class="zone">${WH.icon(zoneIcon(m, z))}<span>${zoneTitle(m, z.name)}</span></span>`;

		return h`${WH.head(_('Wer darf wohin?'))}<div class="panel"><div class="table matrix"><table><thead><tr><th>${_('von')} ↓ ${_('nach')} →</th>${to.map((z) => h`<th>${head(z)}</th>`)}<th><span class="zone">${WH.icon('router')}<span>Router</span></span></th></tr></thead><tbody>${from.map((a) => h`<tr><td>${head(a)}</td>${to.concat(null).map((b) => {
			if (b && b === a && (outside(m, a) || a.nets.length < 2)) return h`<td></td>`;

			const s = SIGN[cell(m, a.name, b ? b.name : null)];

			return h`<td><button class="cell tap ${s[1]}" data-do="open|pair|${a.name}|${b ? b.name : ''}" aria-label="${zoneTitle(m, a.name)} → ${b ? zoneTitle(m, b.name) : 'Router'}: ${s[2]()}">${WH.icon(s[0])}</button></td>`;
		})}</tr>`)}</tbody></table></div><div class="legend">${Object.values(SIGN).map((s) => h`<span>${WH.icon(s[0], 'tiny')} ${s[2]()}</span>`)}</div></div><p class="note">${_('Tippe auf ein Feld, um es zu ändern. Antworten auf eigene Anfragen kommen immer durch.')}</p>${note()}`;
	}
});

const ruleRow = (m, r) => { const t = String(r.v.target).toUpperCase(), off = r.v.enabled === '0'; return WH.row({ icon: off ? 'visibility_off' : t === 'ACCEPT' ? 'check' : t === 'REJECT' || t === 'DROP' ? 'block' : 'tune', tone: off ? 'off' : t === 'ACCEPT' ? 'good' : 'bad', title: sentence(m, r), sub: detail(r), wrap: true, more: true, act: 'open|fwrule|' + r.id }); };
const ownRules = (m) => m.rules.filter((r) => !isBase(r));

card({
	id: 'fwown', order: 5, style: 's',
	html() {
		const m = model(), l = ownRules(m);

		return h`${WH.head(_('Eigene Regeln'), may() ? WH.button(_('Neue Regel'), { act: 'newrule', icon: 'add' }) : '')}${WH.list(l.map((r) => ruleRow(m, r)), _('Noch keine. Damit sperrst oder erlaubst du einzelne Geräte und Dienste.'))}${l.length > 1 ? h`<p class="note">${_('Passen mehrere Regeln, gilt die oberste.')}</p>` : ''}`;
	}
});

const openRow = (m, r) => { const off = r.v.enabled === '0', snat = String(r.v.target || 'DNAT').toUpperCase() !== 'DNAT'; return WH.row({ icon: off ? 'visibility_off' : 'public', tone: off ? 'off' : 'warn', title: snat ? r.v.name || 'SNAT' : outText(m, r), sub: [off ? _('ausgeschaltet') : '', r.v.name, many(r.v.src_ip).length ? _('nur von {ip}', { ip: many(r.v.src_ip).join(', ') }) : ''].filter(Boolean).join(', '), wrap: true, more: true, act: 'open|opening|' + r.id }); };

card({
	id: 'fwopen', order: 8,
	html() {
		const m = model();

		return h`${WH.head(_('Freigaben von außen'), may() ? WH.button(_('Freigeben'), { act: 'newopening', icon: 'add' }) : '')}${WH.list(m.redirects.map((r) => openRow(m, r)), _('Keine. Aus dem Internet kommt niemand zu deinen Geräten.'))}${shared() ? h`<p class="note">${_('Deine Internetleitung hat keine eigene IPv4-Adresse. Freigaben sind von außen erst erreichbar, wenn dein Anbieter dir eine gibt.')}</p>` : ''}`;
	}
});

card({
	id: 'fwcheck', order: 9,
	html() {
		const m = model(), bad = check(m);

		return h`${WH.head(_('Prüfen'))}${WH.list([WH.row({ icon: 'network_check', tone: 'primary', title: _('Kommt das durch?'), sub: _('Zwei Geräte wählen und sehen, welche Regel entscheidet'), wrap: true, more: true, act: 'open|probe' })].concat(bad.length ? bad.map((x) => WH.row({ icon: 'warning', tone: x.tone, title: x.title, sub: x.text, wrap: true, more: true, act: x.act })) : [WH.row({ icon: 'shield', tone: 'good', title: _('Nichts Auffälliges'), sub: _('Router, Freigaben und Reihenfolge der Regeln geprüft'), wrap: true })]))}`;
	}
});

card({
	id: 'fwbase', order: 50, style: 's', when: () => model().rules.some(isBase),
	html() { const l = model().rules.filter(isBase); return WH.list([WH.row({ icon: 'settings', title: _('{n} Grundregeln von OpenWrt', { n: l.length }), sub: _('Halten die Internetleitung am Laufen, zum Beispiel für IPv6'), wrap: true, more: true, act: 'open|fwbase' })]); }
});

WH.sheets.fwbase = () => ({ title: _('Grundregeln von OpenWrt'), parts: [{ key: 'l', html: WH.list(model().rules.filter(isBase).map((r) => WH.row({ icon: r.v.enabled === '0' ? 'visibility_off' : 'check', tone: r.v.enabled === '0' ? 'off' : 'good', title: r.v.name, sub: `${portText(protos(r.v), many(r.v.dest_port))}${r.v.family ? ', ' + r.v.family.replace('ipv', 'IPv') : ''}`, more: true, act: 'open|fwrule|' + r.id }))) }] });

// ---- expert: everything

const POL = { ACCEPT: () => _('annehmen'), REJECT: () => _('ablehnen'), DROP: () => _('verwerfen') };
const pol = (p) => h`<span class="score ${p === 'ACCEPT' ? 'good' : p === 'DROP' || p === 'REJECT' ? 'bad' : 'warn'}">${POL[p] ? POL[p]() : p}</span>`;

card({
	id: 'fwzones', order: 4, style: 'x', wide: true,
	html() {
		const m = model();

		return h`${WH.head(_('Zonen'), may() ? WH.button(_('Neue Zone'), { act: 'open|fwzone|new/', icon: 'add' }) : '')}<div class="panel"><div class="table wide"><table><thead><tr><th>${_('Zone')}</th><th>${_('Netze')}</th><th>${_('zum Router')}</th><th>${_('vom Router')}</th><th>${_('innerhalb')}</th><th>NAT</th><th>${_('darf nach')}</th></tr></thead><tbody>${m.zones.map((z) => h`<tr class="tap" data-do="open|fwzone|${z.id}"><td><b>${z.name}</b></td><td>${z.nets.concat(z.devs).join(', ') || '–'}</td><td>${pol(z.input)}</td><td>${pol(z.output)}</td><td>${pol(z.forward)}</td><td>${z.masq ? _('ja') : '–'}</td><td>${m.ways.filter((w) => w.v.src === z.name || w.v.src === '*').map((w) => w.v.dest).join(', ') || '–'}</td></tr>`)}</tbody></table></div><p class="note">${_('Alles ohne Zone und ohne Regel: {p}.', { p: POL[m.forward] ? POL[m.forward]() : m.forward })}</p></div>`;
	}
});

card({
	id: 'fwtable', order: 5, style: 'x', wide: true,
	html() {
		const m = model(), dash = (v) => many(v).join(', ') || '–';

		return h`${WH.head(_('Regeln in ihrer Reihenfolge'), may() ? WH.button(_('Neue Regel'), { act: 'open|fwexpert|new', icon: 'add' }) : '')}<div class="panel"><div class="table wide"><table><thead><tr><th>#</th><th>${_('Name')}</th><th>${_('von')}</th><th>${_('nach')}</th><th>${_('Protokoll')}</th><th>${_('Absender')}</th><th>${_('Empfänger')}</th><th>Port</th><th>${_('Aktion')}</th><th>${_('Treffer')}</th></tr></thead><tbody>${m.rules.map((r, i) => h`<tr class="tap ${r.v.enabled === '0' ? 'dim' : ''}" data-do="open|fwexpert|${r.id}"><td>${i + 1}</td><td><b>${r.v.name || '–'}</b></td><td>${r.v.src || _('Router')}</td><td>${r.v.dest || _('Router')}</td><td>${protos(r.v).join(', ')}${r.v.family && r.v.family !== 'any' ? ` (${r.v.family.slice(2)})` : ''}</td><td>${dash(many(r.v.src_mac).map(macName).concat(many(r.v.src_ip)))}</td><td>${dash(r.v.dest_ip)}</td><td>${dash(r.v.dest_port)}</td><td>${pol(String(r.v.target || '–').toUpperCase())}</td><td>${num(hits(r, i))}</td></tr>`)}</tbody></table></div></div><p class="note">${_('Treffer zählen seit dem letzten Laden der Firewall. Erst Regeln, dann die erlaubten Richtungen der Zonen.')}</p>${note()}`;
	}
});

card({
	id: 'fwmore', order: 60, style: 'x', when: () => gate().fw.sections.some((s) => ['include', 'ipset', 'nat'].includes(s.type)) || (gate().fw.files || []).length > 0,
	html() {
		const l = gate().fw.sections.filter((s) => ['include', 'ipset', 'nat'].includes(s.type));

		return h`${WH.head(_('Weiteres'))}${WH.list(l.map((s) => WH.row({ icon: s.type === 'include' ? 'extension' : s.type === 'nat' ? 'swap_vert' : 'hub', title: s.v.name || s.v.path || s.id, sub: s.type === 'include' ? _('eigene Datei, wird mitgeladen') : s.type === 'nat' ? _('NAT-Regel') : _('Liste mit {n} Einträgen', { n: s.v.entry || 0 }), wrap: true })).concat((gate().fw.files || []).map((f) => WH.row({ icon: 'extension', title: f, sub: _('eigene Datei, wird mitgeladen') }))))}<p class="note">${_('Das zeigt Wrthog nur an und lässt es unverändert. Die Prüfung „Kommt das durch?“ kennt es nicht.')}</p>`;
	}
});

// ------------------------------------------------------------------- forms

let F = null;       // the form on screen: { kind, id, ... }

const field = WH.field = (id, label, o = {}) => h`<label class="field">${label}<input data-change="fw" data-id="${id}" value="${F[id] == null ? '' : F[id]}" ${o.type ? raw(`type="${o.type}"`) : ''} placeholder="${o.hint || ''}" maxlength="${o.max || 200}" autocapitalize="none" autocomplete="off" spellcheck="false"></label>`;
const pick = WH.pick = (id, label, list) => h`<label class="field">${label}<select data-change="fw" data-id="${id}">${list.map((x) => x.group ? h`<optgroup label="${x.group}">${x.list.map(opt(id))}</optgroup>` : opt(id)(x))}</select></label>`;
const opt = (id) => ([v, t]) => h`<option value="${v}"${raw(String(F[id]) === String(v) ? ' selected' : '')}>${t}</option>`;
const tick = WH.tick2 = (id, label) => h`<label class="check"><input type="checkbox" data-change="fw" data-id="${id}"${raw(F[id] ? ' checked' : '')}><span>${label}</span></label>`;
const form = WH.form = (x) => { if (x !== undefined) F = x; return F; };

WH.inputs.fw = (v, el) => { if (!F) return; F[el.dataset.id] = typeof v === 'string' ? v.trim() : v; F.touched = true; el.blur(); WH.render(); };
WH.does.day = (d) => { F.days = F.days.includes(d) ? F.days.filter((x) => x !== d) : F.days.concat(d); WH.render(); };

const devices = (m) => Array.from(net.clients.values()).filter((c) => zoneOf(m, c)).sort((a, b) => WH.clientName(a).localeCompare(WH.clientName(b)));
const say = (tone, title, text) => WH.list([WH.row({ icon: tone === 'good' ? 'check' : 'warning', tone, title, sub: text, wrap: true })]);

// a device keeps its address: rules and openings point to it
const reserve = (c) => {
	const ip = c && ipOf(c), x = ip && netAt(ip), f = gate().fw.hosts || {};

	if (!x || x.wan || f[c.mac] || Object.values(f).some((y) => y.ip === ip) || ops().some((o) => o.type === 'host' && o.v && o.v.ip === ip)) return null;
	return { op: 'add', type: 'host', id: WH.newId(), v: { name: (WH.clientName(c).normalize('NFKD').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)) || 'geraet', mac: c.mac.toUpperCase(), ip } };
};

// ---- a rule as a sentence

const simple = (m, r) => {
	const v = r.v, mac = many(v.src_mac), dip = many(v.dest_ip), s = serviceOf(v), t = String(v.target).toUpperCase(), c = dip.length ? byIp(dip[0]) : null;

	if (!['ACCEPT', 'REJECT', 'DROP'].includes(t) || mac.length > 1 || dip.length > 1 || (dip.length && !c) || many(v.src_ip).length || !v.src || v.dest === '*' || ['src_port', 'start_date', 'stop_date', 'limit', 'mark', 'dscp', 'ipset', 'helper', 'extra', 'utc_time', 'device'].some((k) => many(v[k]).length) || (many(v.icmp_type).length && !(s && s[0] === 'ping')) || /^ipv/.test(v.family || '')) return null;
	if (mac.length && (mac[0][0] === '!' || !net.clients.get(WH.idOf(mac[0])))) return null;
	return { who: mac.length ? 'c:' + WH.idOf(mac[0]) : v.src === '*' ? '*' : 'z:' + v.src, act: t === 'ACCEPT' ? 'ACCEPT' : 'REJECT', to: c ? 'c:' + c.id : v.dest ? 'z:' + v.dest : 'r', svc: s ? s[0] : 'own', proto: protos(v).join(' '), port: many(v.dest_port).join(', '), timed: !!(v.start_time || v.stop_time || many(v.weekdays).length), a: (v.start_time || '20:00').slice(0, 5), b: (v.stop_time || '06:00').slice(0, 5), days: many(v.weekdays) };
};

const fresh = (o) => Object.assign({ kind: 'rule', id: null, who: '', act: 'REJECT', to: '', svc: 'all', proto: 'tcp', port: '', timed: false, a: '20:00', b: '06:00', days: [], fix: true }, o);

WH.does.newrule = (who, to, act, svc) => { form(fresh({ who: who || '', to: to || '', act: act || 'REJECT', svc: svc || 'all' })); WH.open('fwrule', 'new'); };

// what the form means for fw4, or what is missing
function meaning(m) {
	const c = F.who.startsWith('c:') ? net.clients.get(F.who.slice(2)) : null, d = F.to.startsWith('c:') ? net.clients.get(F.to.slice(2)) : null;
	const src = c ? (zoneOf(m, c) || {}).name : F.who === '*' ? '*' : F.who.slice(2), dest = d ? (zoneOf(m, d) || {}).name : F.to === 'r' ? '' : F.to.slice(2), s = SERVICES.find((x) => x[0] === F.svc), port = F.svc === 'own' ? F.port.split(/[\s,;]+/).filter(Boolean) : s[3], proto = F.svc === 'own' ? F.proto.split(' ') : s[2];

	if (!F.who || !F.to) return { wait: true };
	if (!src || dest == null) return { bad: _('Von diesem Gerät kennt der Router gerade keine Adresse. Schalte es ein und versuche es dann noch einmal.') };
	if (c && d && c === d) return { bad: _('Das ist zweimal dasselbe Gerät.') };
	if (c && d && netAt(ipOf(c)) === netAt(ipOf(d))) return { bad: _('Beide hängen im selben Netz. Ihr Verkehr läuft gar nicht über den Router, eine Regel hätte keine Wirkung. Dafür müsste eines von beiden in ein anderes Netz.') };
	if (F.svc === 'own' && (!port.length || port.some((x) => !/^\d{1,5}(-\d{1,5})?$/.test(x) || x.split('-').some((y) => +y > 65535)))) return { bad: _('Bitte einen Port angeben, zum Beispiel 8080 oder 5000-5010.') };

	const v = { src, dest, src_mac: c ? [c.mac.toUpperCase()] : '', dest_ip: d ? [ipOf(d)] : '', proto, dest_port: port, target: F.act, start_time: F.timed ? F.a : '', stop_time: F.timed ? F.b : '', weekdays: F.timed ? F.days : '', icmp_type: F.svc === 'ping' ? ['echo-request'] : '' };

	return { v, c, d, q: { src: src === '*' ? inner(m)[0].name : src, dest: dest || null, mac: c ? c.mac : null, ip: c ? ipOf(c) : null, dip: d ? ipOf(d) : null, proto: proto[0] === 'all' ? null : proto[0], port: port.length ? +port[0].split('-')[0] : null } };
}

const askAll = (q) => q.proto || (!q.mac && !q.dip) ? q : Object.assign({}, q, { proto: 'tcp', port: 1 });

WH.sheets.fwrule = (id) => {
	const m = model(), r = m && m.rules.find((x) => x.id === id);

	if (!m || (id !== 'new' && !r)) return null;
	if (r && (!F || F.kind !== 'rule' || F.id !== id)) { const s = simple(m, r); form(s && !isBase(r) ? fresh(Object.assign(s, { id })) : { kind: 'show', id }); }
	if (r && F.kind === 'show') return WH.sheets.fwexpert(id);
	if (!F || F.kind !== 'rule') form(fresh());

	const x = meaning(m), nets = inner(m).map((z) => ['z:' + z.name, zoneTitle(m, z.name)]), devs = devices(m).map((c) => ['c:' + c.id, WH.clientName(c)]), edit = may(), was = x.v ? decide(m, askAll(x.q)) : null;
	const now = x.v && !F.id && !F.timed && was.ok === (F.act === 'ACCEPT'), fix = x.d && F.fix ? reserve(x.d) : null;

	return {
		title: r ? _('Regel') : _('Neue Regel'),
		parts: [
			x.v ? { key: 'say', html: h`<div class="status"><span class="lead ${F.act === 'ACCEPT' ? 'good' : 'bad'}" style="width:56px;height:56px">${WH.icon(F.act === 'ACCEPT' ? 'check' : 'block')}</span><div><h3>${sentence(m, { v: x.v })}</h3><p>${detail({ v: Object.assign({}, x.v, r && r.v.enabled === '0' ? { enabled: '0' } : {}) })}</p></div></div>` } : null,
			edit ? { key: 'form', html: h`<div class="panel">${pick('who', _('Wer'), [['', _('Bitte wählen')], { group: _('Netze'), list: nets.concat([['*', _('Jedes Netz')]]) }, { group: _('Geräte'), list: devs }])}<div class="gap">${WH.segments([['ACCEPT', _('darf')], ['REJECT', _('darf nicht')]], F.act, 'fwact')}</div>${pick('to', _('Wohin'), [['', _('Bitte wählen')], ...outer(m).map((z) => ['z:' + z.name, zoneTitle(m, z.name)]), ['r', _('Router')], { group: _('Netze'), list: nets }, { group: _('Geräte'), list: devs }])}${pick('svc', _('Was'), SERVICES.map((s) => [s[0], s[1]()]).concat([['own', _('Eigener Port')]]))}${F.svc === 'own' ? h`<div class="pair">${pick('proto', _('Protokoll'), [['tcp', 'TCP'], ['udp', 'UDP'], ['tcp udp', 'TCP + UDP']])}${field('port', 'Port', { hint: '8080' })}</div>` : ''}${tick('timed', _('Nur zu bestimmten Zeiten'))}${F.timed ? h`<div class="pair">${field('a', _('von'), { type: 'time' })}${field('b', _('bis'), { type: 'time' })}</div><div class="tags gap">${DAYS.map(([k, f]) => h`<button class="chip tap" data-do="day|${k}" aria-pressed="${String(F.days.includes(k))}">${f()}</button>`)}</div><p class="note">${_('Ohne Auswahl gilt es jeden Tag.')}</p>` : ''}${x.d && reserve(x.d) ? tick('fix', _('{name} bekommt immer dieselbe Adresse, damit die Regel weiter passt', { name: WH.clientName(x.d) })) : ''}</div>` } : null,
			x.bad ? { key: 'bad', html: say('warn', _('So geht es nicht'), x.bad) } : now ? { key: 'now', html: say('good', _('Das ist schon so'), was.ok ? _('Der Weg ist heute offen. Du brauchst die Regel nur, wenn du das Netz später sperrst.') : _('Der Weg ist heute schon gesperrt.')) } : null,
			x.v && F.act === 'REJECT' && x.v.src_mac ? { key: 'mac', html: h`<p class="note">${_('Die Regel erkennt das Gerät an seiner MAC-Adresse. Handys wechseln sie auf Wunsch, schalte dort „private WLAN-Adresse“ für dein Netz aus.')}</p>` } : null,
			edit && x.v && (F.touched || !r) ? { key: 'do', html: h`<div class="btns">${WH.button(_('Vormerken'), { act: 'saverule' + (fix ? '|fix' : ''), kind: 'filled', icon: 'check' })}</div>` } : null,
			r ? { key: 'more', html: more(m, r) } : null
		]
	};
};

WH.does.fwact = (k) => { F.act = k; F.touched = true; WH.render(); };
WH.does.saverule = () => {
	const m = model(), x = meaning(m), l = [];

	if (!x.v) return;

	const text = sentence(m, { v: x.v }) + (F.svc === 'all' ? '' : `: ${whatText(x.v)}`), name = text.replace(/["\\]/g, '').slice(0, 70), old = F.id && m.rules.find((r) => r.id === F.id), first = m.rules.find((r) => !isBase(r)) || m.rules[0];
	const v = Object.assign({}, x.v, old && old.v.target && F.act === 'REJECT' && old.v.target.toUpperCase() === 'DROP' ? { target: 'DROP' } : {}, { name }), fix = x.d && F.fix ? reserve(x.d) : null;

	if (fix) l.push(fix);
	l.push(old ? { op: 'set', type: 'rule', id: F.id, v } : Object.assign({ op: 'add', type: 'rule', id: WH.newId(), v: clean(v) }, first ? { before: first.id } : {}));
	WH.step(text, l);
	form(null);
	WH.close();
};

const clean = WH.clean = (v) => { const o = {}; Object.keys(v).forEach((k) => { if (v[k] !== '' && v[k] != null && !(Array.isArray(v[k]) && !v[k].length)) o[k] = v[k]; }); return o; };

// switch, order, delete: the same for every rule
const more = (m, r) => {
	if (!may()) return note();

	const l = r.type === 'rule' ? m.rules : m.redirects, i = l.indexOf(r), b = (t, act, icon, kind) => WH.button(t, { act: `fwdo|${act}|${r.type}|${r.id}`, icon, kind: kind || 'outlined' });

	return h`<div class="btns" style="margin:0">${r.v.enabled === '0' ? b(_('Einschalten'), 'on', 'check') : b(_('Ausschalten'), 'off', 'visibility_off')}${i > 0 ? b(_('Nach oben'), 'up', 'arrow_upward') : ''}${i < l.length - 1 ? b(_('Nach unten'), 'down', 'arrow_downward') : ''}${b(_('Löschen'), 'del', 'delete', 'text')}</div>${r.type === 'rule' ? h`<p class="note">${_('Platz {n} von {m}. Passen mehrere Regeln, gilt die oberste.', { n: i + 1, m: l.length })} ${_('Bisher {n} Treffer.', { n: num(hits(r, i)) })}${V.sheet && V.sheet.id === 'fwrule' && F && F.kind === 'rule' ? h` <button class="link" data-do="open|fwexpert|${r.id}">${_('Alle Angaben')}</button>` : ''}</p>` : ''}`;
};

WH.does.fwdo = (what, type, id) => {
	const m = model(), l = type === 'rule' ? m.rules : m.redirects, i = l.findIndex((x) => x.id === id), r = l[i], name = r && (r.v.name || (type === 'rule' ? sentence(m, r) : outText(m, r)));

	if (!r) return;
	if (what === 'del') WH.step(_('„{name}“ löschen', { name }), [{ op: 'del', type, id }]);
	else if (what === 'on' || what === 'off') WH.step(what === 'on' ? _('„{name}“ einschalten', { name }) : _('„{name}“ ausschalten', { name }), [{ op: 'set', type, id, v: { enabled: what === 'on' ? '' : '0' } }]);
	else {
		const to = what === 'up' ? l[i - 1] : l[i + 2];

		WH.step(what === 'up' ? _('„{name}“ nach oben', { name }) : _('„{name}“ nach unten', { name }), [{ op: 'move', type, id, before: to ? to.id : '' }]);
		return;
	}
	if (what === 'del') WH.close();
};

// ---- a rule with everything fw4 knows

const LISTS = ['src_ip', 'src_mac', 'src_port', 'dest_ip', 'dest_port', 'icmp_type', 'weekdays'], PLAIN = ['name', 'src', 'dest', 'family', 'target', 'start_time', 'stop_time', 'start_date', 'stop_date', 'limit', 'limit_burst'];

WH.sheets.fwexpert = (id) => {
	const m = model(), r = m && m.rules.find((x) => x.id === id);

	if (!m || (id !== 'new' && !r)) return null;
	if (!F || F.kind !== 'expert' || F.id !== id) {
		const v = r ? r.v : { target: 'ACCEPT', proto: ['tcp'] };

		form(Object.assign({ kind: 'expert', id, proto: protos(v).join(' '), log: v.log === '1' }, Object.fromEntries(PLAIN.map((k) => [k, v[k] || ''])), Object.fromEntries(LISTS.map((k) => [k, many(v[k]).join(' ')]))));
		F.target = String(F.target).toUpperCase();
	}

	const zones = m.zones.map((z) => [z.name, z.name]), rest = r ? Object.keys(r.v).filter((k) => !PLAIN.concat(LISTS, 'proto', 'enabled', 'log').includes(k)) : [], known = ['ACCEPT', 'REJECT', 'DROP'].includes(F.target);

	return {
		title: r ? r.v.name || _('Regel ohne Namen') : _('Neue Regel'),
		parts: [
			r ? { key: 'say', html: h`<p class="note">${sentence(m, r)}: ${detail(r)}</p>` } : null,
			may() ? { key: 'form', html: h`<div class="panel">${field('name', _('Name'), { max: 80 })}<div class="pair">${pick('src', _('von Zone'), [['', _('Router')], ['*', _('jede')], ...zones])}${pick('dest', _('nach Zone'), [['', _('Router')], ['*', _('jede')], ...zones])}</div><div class="pair">${pick('target', _('Aktion'), [['ACCEPT', _('annehmen')], ['REJECT', _('ablehnen')], ['DROP', _('verwerfen')], ...(known ? [] : [[F.target, F.target]])])}${pick('family', 'IP', [['', 'IPv4 + IPv6'], ['ipv4', 'IPv4'], ['ipv6', 'IPv6']])}</div>${field('proto', _('Protokoll'), { hint: 'tcp udp icmp esp all' })}<div class="pair">${field('src_ip', _('Absender IP'), { hint: '192.168.1.0/24' })}${field('src_port', _('Absender Port'))}</div>${field('src_mac', _('Absender MAC'))}<div class="pair">${field('dest_ip', _('Empfänger IP'))}${field('dest_port', _('Empfänger Port'), { hint: '80 443 5000-5010' })}</div>${field('icmp_type', _('ICMP-Art'), { hint: 'echo-request' })}<div class="pair">${field('start_time', _('ab Uhrzeit'), { hint: '08:00' })}${field('stop_time', _('bis Uhrzeit'), { hint: '20:00' })}</div><div class="pair">${field('start_date', _('ab Datum'), { hint: '2027-01-31' })}${field('stop_date', _('bis Datum'))}</div>${field('weekdays', _('Wochentage'), { hint: 'Mon Tue Wed Thu Fri Sat Sun' })}<div class="pair">${field('limit', _('Grenze'), { hint: '10/minute' })}${field('limit_burst', _('Anlauf'))}</div>${tick('log', _('Treffer ins Systemprotokoll schreiben'))}</div><p class="note">${_('Mehrere Werte mit Leerzeichen trennen, ein ! davor heißt „alles außer“.')}</p>` } : { key: 'facts', html: WH.facts(Object.keys(r.v).map((k) => [k, many(r.v[k]).join(', ')])) },
			rest.length ? { key: 'rest', html: h`<p class="note">${_('Bleibt unverändert: {list}', { list: rest.map((k) => `${k} ${many(r.v[k]).join(' ')}`).join(', ') })}</p>` } : null,
			may() && F.touched ? { key: 'do', html: h`<div class="btns">${WH.button(_('Vormerken'), { act: 'saveexpert', kind: 'filled', icon: 'check' })}</div>` } : null,
			r ? { key: 'more', html: more(m, r) } : null
		]
	};
};

WH.does.saveexpert = () => {
	const m = model(), old = m.rules.find((r) => r.id === F.id), v = {}, cut = (s) => String(s).split(/[\s,;]+/).filter(Boolean).reduce((l, x) => { if (l[l.length - 1] === '!') l[l.length - 1] = '!' + x; else l.push(x); return l; }, []), first = m.rules.find((r) => !isBase(r)) || m.rules[0];

	PLAIN.forEach((k) => { v[k] = F[k]; });
	LISTS.forEach((k) => { v[k] = cut(F[k]); });
	v.proto = cut(F.proto.toLowerCase());
	v.log = F.log ? '1' : '';
	v.name = F.name.replace(/["\\]/g, '');
	if (!['ACCEPT', 'REJECT', 'DROP'].includes(F.target)) delete v.target;
	if (!v.src && !v.dest) return WH.say(_('Bitte mindestens eine Zone wählen.'));
	if (!v.proto.length) v.proto = ['all'];
	if (v.dest_port.length && !v.proto.some((p) => /^(tcp|udp|tcpudp|sctp)$/.test(p))) return WH.say(_('Ports gibt es nur bei TCP und UDP.'));

	if (old) {
		// only what is different: everything else stays exactly as it was
		Object.keys(v).forEach((k) => { const a = k === 'proto' ? protos(old.v) : many(old.v[k]); if (same(a.map(String), many(v[k]))) delete v[k]; });
		if (!Object.keys(v).length) return WH.close();
		WH.step(_('„{name}“ ändern', { name: old.v.name || F.name || '–' }), [{ op: 'set', type: 'rule', id: F.id, v }]);
	} else WH.step(_('Neue Regel „{name}“', { name: v.name || '–' }), [Object.assign({ op: 'add', type: 'rule', id: WH.newId(), v: clean(v) }, first ? { before: first.id } : {})]);
	form(null);
	WH.close();
};

// ---- between two zones

WH.sheets.pair = (arg) => {
	const [from, dest] = arg.split('|'), m = model(), a = m && zone(m, from), b = dest ? m && zone(m, dest) : null;

	if (!a || (dest && !b)) return null;

	const d = decide(m, { src: a.name, dest: b ? b.name : null }), l = m.rules.filter((r) => r.v.src && !isBase(r) && chain(r.v, { src: a.name, dest: b ? b.name : null })), out = outside(m, a), to = b ? zoneTitle(m, b.name) : 'Router';

	return {
		title: `${zoneTitle(m, a.name)} → ${to}`,
		parts: [
			{ key: 's', html: h`<div class="status"><span class="lead ${d.ok ? 'good' : 'off'}" style="width:56px;height:56px">${WH.icon(d.ok ? 'check' : 'block')}</span><div><h3>${d.ok ? _('Grundsätzlich erlaubt') : _('Grundsätzlich gesperrt')}</h3><p>${out ? _('Von außen begonnene Verbindungen. Antworten auf eigene Anfragen kommen immer durch.') : b ? _('Gilt für Verbindungen, die in {name} beginnen. Die andere Richtung hat ihr eigenes Feld.', { name: zoneTitle(m, a.name) }) : _('Oberfläche, SSH und andere Dienste auf dem Router selbst.')}</p></div></div>` },
			d.rule ? { key: 'r', html: WH.list([ruleRow(m, d.rule)]) } : may() && (!out || d.ok) && (!b || b !== a || a.nets.length > 1) ? { key: 'do', html: h`<div class="btns" style="margin:0">${WH.button(d.ok ? _('Sperren') : _('Erlauben'), { act: `pairset|${a.name}|${b ? b.name : ''}|${d.ok ? 0 : 1}`, kind: 'filled', icon: d.ok ? 'block' : 'check' })}</div>` } : null,
			!b && !out && d.ok ? { key: 'dns', html: h`<p class="note">${_('Beim Sperren bleiben Adresse holen (DHCP) und Namen auflösen (DNS) erlaubt, sonst ginge dort nichts mehr.')}</p>` } : null,
			!b && out && !d.ok ? { key: 'out', html: h`<p class="note">${_('So soll es sein. Für den Zugriff von unterwegs nimm ein VPN.')}</p>` } : null,
			{ key: 'e', html: h`<h3>${d.ok ? _('Ausnahmen und Regeln') : _('Trotzdem erlaubt')}</h3>${WH.list(l.map((r) => ruleRow(m, r)), _('Keine.'))}${may() && !out ? h`<div class="btns">${WH.button(_('Ausnahme hinzufügen'), { act: `newrule|z:${a.name}|${b ? 'z:' + b.name : 'r'}|${d.ok ? 'REJECT' : 'ACCEPT'}|web`, icon: 'add' })}</div>` : ''}${out && b ? h`<div class="btns">${WH.button(_('Freigabe von außen'), { act: 'newopening', icon: 'add' })}</div>` : ''}` },
			{ key: 'n', html: note() }
		]
	};
};

WH.does.pairset = (from, to, on) => {
	const m = model(), a = zone(m, from), allow = on === '1', o = { a: zoneTitle(m, from), b: to ? zoneTitle(m, to) : 'Router' }, l = [], text = allow ? _('{a} → {b} erlauben', o) : _('{a} → {b} sperren', o);

	if (!to) {
		l.push({ op: 'set', type: 'zone', id: a.id, v: { input: allow ? 'ACCEPT' : 'REJECT' } });
		// without these two nobody there would get an address or find a name
		if (!allow) for (const [k, p, port] of [['DHCP', ['udp'], 67], ['DNS', ['tcp', 'udp'], 53]]) if (!decide(build(m.all.map((s) => s.id === a.id ? { id: s.id, type: s.type, v: Object.assign({}, s.v, { input: 'REJECT' }) } : s)), { src: from, dest: null, proto: p[0], port }).ok) l.push({ op: 'add', type: 'rule', id: WH.newId(), v: { name: `${k} ${from}`, src: from, proto: p, dest_port: [String(port)], target: 'ACCEPT' } });
	}
	else if (from === to) l.push({ op: 'set', type: 'zone', id: a.id, v: { forward: allow ? 'ACCEPT' : 'REJECT' } });
	else if (allow) l.push({ op: 'add', type: 'forwarding', id: WH.newId(), v: { src: from, dest: to } });
	else m.ways.filter((w) => w.v.src === from && w.v.dest === to).forEach((w) => l.push({ op: 'del', type: 'forwarding', id: w.id }));

	if (!l.length) return WH.say(_('Das kommt von einer Regel für alle Zonen. Ändere sie in der Expertenansicht.'));
	WH.step(text, l);
};

// ---- a zone

WH.sheets.fwzone = (id) => {
	const m = model(), z = m && m.zones.find((x) => x.id === id), isNew = id.startsWith('new/');

	if (!m || (!z && !isNew)) return null;
	if (!F || F.kind !== 'zone' || F.id !== id) form(z ? { kind: 'zone', id, name: z.name, network: z.nets.join(' '), input: z.input, output: z.output, forward: z.forward, masq: z.masq, mtu_fix: z.v.mtu_fix === '1', log: z.v.log === '1', to: m.ways.filter((w) => w.v.src === z.name).map((w) => w.v.dest) } : { kind: 'zone', id, name: id.slice(4).replace(/\W/g, '').slice(0, 11), network: id.slice(4), input: 'REJECT', output: 'ACCEPT', forward: 'REJECT', masq: false, mtu_fix: false, log: false, to: [], touched: true });

	const P = [['ACCEPT', _('annehmen')], ['REJECT', _('ablehnen')], ['DROP', _('verwerfen')]], used = z ? m.rules.concat(m.redirects, m.ways).filter((s) => s.v.src === z.name || s.v.dest === z.name) : [];

	return {
		title: z ? _('Zone {name}', { name: z.name }) : _('Neue Zone'),
		parts: [
			{ key: 'form', html: may() ? h`<div class="panel">${z ? '' : field('name', _('Name'), { max: 11 })}${field('network', _('Netze'), { hint: routerNets().map((x) => x.name).join(' ') })}${pick('input', _('Verkehr zum Router'), P)}${pick('output', _('Verkehr vom Router'), P)}${pick('forward', _('zwischen Netzen dieser Zone'), P)}${tick('masq', _('Adressen übersetzen (NAT), nötig ins Internet und oft ins VPN'))}${tick('mtu_fix', _('Paketgröße anpassen (MSS)'))}${tick('log', _('Abgelehntes ins Systemprotokoll schreiben'))}</div><h3>${_('darf nach')}</h3><div class="tags">${m.zones.filter((x) => !z || x.name !== z.name).map((x) => h`<button class="chip tap" data-do="zoneto|${x.name}" aria-pressed="${String(F.to.includes(x.name))}">${x.name}</button>`)}</div>` : WH.facts([[_('Netze'), z.nets.join(', ') || '–'], [_('zum Router'), z.input], [_('vom Router'), z.output], [_('innerhalb'), z.forward]]) },
			may() ? { key: 'do', html: h`<div class="btns" style="margin:0">${F.touched ? WH.button(_('Vormerken'), { act: 'savezone', kind: 'filled', icon: 'check' }) : ''}${z ? WH.button(_('Löschen'), { act: 'delzone|' + z.id, kind: 'text', icon: 'delete' }) : ''}</div>${used.length ? h`<p class="note">${_('Beim Löschen gehen {n} Regeln und Richtungen mit.', { n: used.length })}</p>` : ''}` } : null
		]
	};
};

WH.does.zoneto = (name) => { F.to = F.to.includes(name) ? F.to.filter((x) => x !== name) : F.to.concat(name); F.touched = true; WH.render(); };
WH.does.savezone = () => {
	const m = model(), z = m.zones.find((x) => x.id === F.id), nets = F.network.split(/[\s,;]+/).filter(Boolean), name = z ? z.name : F.name, l = [], yes = (x) => x ? '1' : '';

	if (!/^\w{1,11}$/.test(name) || (!z && zone(m, name))) return WH.say(_('Der Name darf höchstens 11 Buchstaben und Ziffern haben und noch nicht vergeben sein.'));

	const v = { network: nets, input: F.input, output: F.output, forward: F.forward, masq: yes(F.masq), mtu_fix: yes(F.mtu_fix), log: yes(F.log) };

	// a network belongs to one zone only
	for (const o of m.zones) if (o !== z && o.nets.some((x) => nets.includes(x))) l.push({ op: 'set', type: 'zone', id: o.id, v: { network: o.nets.filter((x) => !nets.includes(x)) } });
	l.push(z ? { op: 'set', type: 'zone', id: z.id, v } : { op: 'add', type: 'zone', id: WH.newId(), v: clean(Object.assign({ name }, v)) });
	for (const w of m.ways) if (w.v.src === name && !F.to.includes(w.v.dest)) l.push({ op: 'del', type: 'forwarding', id: w.id });
	for (const t of F.to) if (!m.ways.some((w) => w.v.src === name && w.v.dest === t)) l.push({ op: 'add', type: 'forwarding', id: WH.newId(), v: { src: name, dest: t } });
	WH.step(z ? _('Zone {name} ändern', { name }) : _('Neue Zone {name}', { name }), l);
	form(null);
	WH.close();
};
WH.does.delzone = (id) => { const m = model(), z = m.zones.find((x) => x.id === id); WH.step(_('Zone {name} löschen', { name: z.name }), m.rules.concat(m.redirects, m.ways).filter((s) => s.v.src === z.name || s.v.dest === z.name).map((s) => ({ op: 'del', type: s.type, id: s.id })).concat([{ op: 'del', type: 'zone', id }])); WH.close(); };

// ---- an opening from outside

WH.does.newopening = (id) => { form({ kind: 'open', id: null, dev: id || '', ip: '', proto: 'tcp', outer: '', port: '', name: '', only: '', zone: '', fix: true }); WH.open('opening', 'new'); };

WH.sheets.opening = (id) => {
	const m = model(), r = m && m.redirects.find((x) => x.id === id), out = m ? outer(m) : [];

	if (!m || (id !== 'new' && !r) || !out.length) return null;
	if (r && (!F || F.kind !== 'open' || F.id !== id)) { const c = byIp(one(r.v.dest_ip) || ''); form({ kind: 'open', id, dev: c ? c.id : 'ip', ip: one(r.v.dest_ip) || '', proto: protos(r.v).join(' '), outer: many(r.v.src_dport).join(' '), port: many(r.v.dest_port).join(' '), name: r.v.name || '', only: many(r.v.src_ip).join(' '), zone: r.v.src, fix: true }); }
	if (!F || F.kind !== 'open') form({ kind: 'open', id: null, dev: '', ip: '', proto: 'tcp', outer: '', port: '', name: '', only: '', zone: '', fix: true });

	const c = net.clients.get(F.dev), port = (F.port || F.outer).split('-')[0], taken = F.outer && m.redirects.find((x) => x.id !== id && x.v.enabled !== '0' && many(x.v.src_dport).some((p) => portIn(+F.outer.split('-')[0], p)) && protos(x.v).some((p) => F.proto.split(' ').includes(p))), ready = F.outer && (c || isIp(F.ip));

	return {
		title: r ? _('Freigabe') : _('Neue Freigabe'),
		parts: [
			{ key: 'say', html: h`<p class="note">${_('Eine Freigabe lässt jeden im Internet bis zu diesem Gerät. Nur für Dienste, die dafür gemacht sind und ein gutes Passwort haben. Für dich selbst ist ein VPN sicherer.')}</p>` },
			may() ? { key: 'form', html: h`<div class="panel">${pick('dev', _('Gerät'), [['', _('Bitte wählen')], ...devices(m).filter((x) => !outside(m, zoneOf(m, x))).map((x) => [x.id, WH.clientName(x)]), ['ip', _('Andere Adresse')]])}${F.dev === 'ip' ? field('ip', _('IP-Adresse'), { hint: '192.168.1.10' }) : ''}<div class="pair">${field('outer', _('Port von außen'), { hint: '443' })}${field('port', _('Port am Gerät'), { hint: F.outer || _('gleich') })}</div>${pick('proto', _('Protokoll'), [['tcp', 'TCP'], ['udp', 'UDP'], ['tcp udp', 'TCP + UDP']])}${field('name', _('Name'), { max: 60, hint: _('zum Beispiel Nextcloud') })}${field('only', _('Nur von dieser Adresse'), { hint: _('leer: von überall') })}${out.length > 1 ? pick('zone', _('Leitung'), out.map((z) => [z.name, z.name])) : ''}${c && reserve(c) ? tick('fix', _('{name} bekommt immer dieselbe Adresse, damit die Freigabe weiter passt', { name: WH.clientName(c) })) : ''}</div>` } : null,
			shared() ? { key: 'cg', html: say('warn', _('Von außen gerade nicht erreichbar'), _('Dein Anbieter teilt eine Adresse unter vielen Kunden auf (CGNAT), der Router hat nur {ip}. Die Freigabe wirkt erst mit eigener IPv4-Adresse.', { ip: wanAddr() })) } : null,
			taken ? { key: 'tk', html: say('warn', _('Port ist schon vergeben'), taken.v.name || outText(m, taken)) } : RISK[port] ? { key: 'rk', html: say('bad', _('{name} gehört nicht ins Internet', { name: RISK[port] }), _('Solche Ports werden ständig durchprobiert. Nimm lieber ein VPN.')) } : null,
			may() && ready && (!r || F.touched) ? { key: 'do', html: h`<div class="btns" style="margin:0">${WH.button(_('Vormerken'), { act: 'saveopening', kind: 'filled', icon: 'check' })}</div>` } : null,
			r ? { key: 'more', html: more(m, r) } : null
		]
	};
};

WH.does.saveopening = () => {
	const m = model(), old = m.redirects.find((r) => r.id === F.id), c = net.clients.get(F.dev), ip = c ? ipOf(c) : F.ip, z = c ? zoneOf(m, c) : (netAt(ip) && zoneOfNet(m, netAt(ip).name)), P = /^\d{1,5}(-\d{1,5})?$/, only = F.only.split(/[\s,]+/).filter(Boolean);

	if (!P.test(F.outer) || (F.port && !P.test(F.port)) || [F.outer, F.port].some((x) => x.split('-').some((y) => +y > 65535))) return WH.say(_('Bitte einen Port angeben, zum Beispiel 8080 oder 5000-5010.'));
	if (!z) return WH.say(_('Diese Adresse liegt in keinem deiner Netze.'));
	if (only.length > 1) return WH.say(_('Hier geht nur eine Adresse oder ein Bereich wie 203.0.113.0/24.'));

	const v = { name: (F.name || `${hostName(ip)} ${F.outer}`).replace(/["\\]/g, '').slice(0, 70), src: F.zone || outer(m)[0].name, dest: z.name, src_dport: F.outer, dest_ip: ip, dest_port: F.port, proto: F.proto.split(' '), src_ip: only[0] || '', target: 'DNAT' }, fix = c && F.fix ? reserve(c) : null, l = fix ? [fix] : [];

	l.push(old ? { op: 'set', type: 'redirect', id: old.id, v } : { op: 'add', type: 'redirect', id: WH.newId(), v: clean(v) });
	WH.step(_('Freigabe: {text}', { text: outText(m, { v }) }), l);
	form(null);
	WH.close();
};

// ------------------------------------------------- does it get through?

WH.does.probe = (who, to, svc) => { form({ kind: 'probe', who: who || '', to: to || '', svc: svc || 'web', port: '', proto: 'tcp', act: 'ACCEPT', days: [] }); WH.open('probe'); };

const paths = new Map();

WH.sheets.probe = () => {
	const m = model(true);

	if (!m) return null;
	if (!F || F.kind !== 'probe') form({ kind: 'probe', who: '', to: '', svc: 'web', port: '', proto: 'tcp', act: 'ACCEPT', days: [] });

	const nets = inner(m).map((z) => ['z:' + z.name, zoneTitle(m, z.name)]), devs = devices(m).map((c) => ['c:' + c.id, WH.clientName(c)]), outs = outer(m).map((z) => ['z:' + z.name, zoneTitle(m, z.name)]), x = meaning(m), steps = [];
	let head = null;

	if (x.bad) steps.push({ tone: 'warn', title: _('Kein Fall für die Firewall'), text: x.bad });
	else if (x.v) {
		const d = decide(m, askAll(x.q)), n = gate(), pause = x.c && x.v.dest && outside(m, zone(m, x.v.dest)) && n.svc && n.svc.access && (n.svc.access.now || []).includes(x.c.id), src = x.q.ip, dst = x.q.dip || (x.v.dest && outside(m, zone(m, x.v.dest)) ? '1.1.1.1' : null), key = src + '>' + dst;

		if (src && dst && n.has('wrthog.path') && !paths.has(key)) { paths.set(key, null); n.call([['wrthog', 'path', { src, dst }]]).then(([r]) => { paths.set(key, r); setTimeout(() => paths.delete(key), 60e3); WH.render(); }).catch(() => paths.delete(key)); }

		const p = paths.get(key), way = n.routing && n.routing.way && n.routing.way.list[x.c ? x.c.id : ''], line = p && p.dev && (n.nw.nets.find((y) => y.dev === p.dev) || {}).name;

		head = d.ok && !pause ? 'good' : 'bad';
		if (p) steps.push(p.ok ? { tone: 'good', title: _('Weg gefunden'), text: way && outside(m, zone(m, x.v.dest)) ? _('über {name}, eigens für dieses Gerät eingestellt', { name: WH.lineName(way.line) }) : p.here ? _('direkt zum Router') : _('über {name}', { name: line ? (n.fw.lines || []).includes(line) ? WH.lineName(line) : netTitle(line) : p.dev }) } : { tone: 'bad', title: _('Kein Weg dorthin'), text: _('Der Router hat keine Route zu dieser Adresse.') });
		steps.push(d.rule ? { tone: d.ok ? 'good' : 'bad', title: d.ok ? _('Eine Regel erlaubt es') : _('Eine Regel sperrt es'), text: `${m.rules.indexOf(d.rule) + 1}. ${d.rule.v.name || sentence(m, d.rule)}` } : d.way ? { tone: 'good', title: _('Die Richtung ist erlaubt'), text: `${zoneTitle(m, x.q.src)} → ${zoneTitle(m, x.q.dest)}` } : { tone: d.ok ? 'good' : 'bad', title: d.ok ? _('Erlaubt, weil keine Regel es sperrt') : _('Gesperrt, weil keine Regel es erlaubt'), text: _('Grundeinstellung der Zone {name}', { name: x.q.src }) });
		d.some.forEach((r) => steps.push({ tone: 'warn', title: _('Eine Regel gilt nur manchmal'), text: `${r.v.name || sentence(m, r)}, ${detail(r)}` }));
		if (pause) steps.push({ tone: 'bad', title: _('Das Gerät hat gerade Internet-Pause'), text: _('Das hat Vorrang vor allen Regeln.') });
		if (d.ok && x.d) steps.push({ tone: 'wait', title: _('Das Gerät selbst'), text: _('Klappt es trotzdem nicht, blockt oft {name} selbst, etwa die Windows-Firewall, oder der Dienst läuft nicht.', { name: WH.clientName(x.d) }) });
		if (d.quiet && !d.ok) steps.push({ tone: 'wait', title: _('Ohne Antwort verworfen'), text: _('Das Gerät wartet, bis es aufgibt. Mit „ablehnen“ merkt es das sofort.') });
	}

	return {
		title: _('Kommt das durch?'),
		parts: [
			{ key: 'form', html: h`<div class="panel">${pick('who', _('Wer'), [['', _('Bitte wählen')], { group: _('Geräte'), list: devs }, { group: _('Netze'), list: nets.concat(outs) }])}${pick('to', _('Wohin'), [['', _('Bitte wählen')], ...outs, ['r', _('Router')], { group: _('Geräte'), list: devs }, { group: _('Netze'), list: nets }])}${pick('svc', _('Was'), SERVICES.map((s) => [s[0], s[1]()]).concat([['own', _('Eigener Port')]]))}${F.svc === 'own' ? h`<div class="pair">${pick('proto', _('Protokoll'), [['tcp', 'TCP'], ['udp', 'UDP']])}${field('port', 'Port', { hint: '8080' })}</div>` : ''}</div>` },
			head ? { key: 'head', html: h`<div class="status"><span class="lead ${head}" style="width:56px;height:56px">${WH.icon(head === 'good' ? 'check' : 'block')}</span><div><h3>${head === 'good' ? _('Kommt durch') : _('Kommt nicht durch')}</h3><p>${fromText(m, x.v)} → ${x.d ? WH.clientName(x.d) : x.v.dest ? zoneTitle(m, x.v.dest) : 'Router'}, ${whatText(x.v)}</p></div></div>` } : null,
			steps.length ? { key: 'steps', html: WH.steps(steps) } : null,
			head && may() && F.who !== '*' && !(x.v.src && outside(m, zone(m, x.v.src))) ? { key: 'do', html: h`<div class="btns" style="margin:0">${WH.button(head === 'good' ? _('Regel zum Sperren') : _('Regel zum Erlauben'), { act: `newrule|${F.who}|${F.to}|${head === 'good' ? 'REJECT' : 'ACCEPT'}|${F.svc === 'own' ? 'all' : F.svc}`, icon: 'add' })}</div>` } : null,
			{ key: 'n', html: h`<p class="note">${_('Gerechnet für IPv4 mit den Regeln, die jetzt gelten, ohne Vorgemerktes. Eigene Zusatzdateien und banIP kennt die Rechnung nicht.')}</p>` }
		]
	};
};

// ----------------------------------------------------------- look and apply

const progress = () => WH.list([WH.row({ icon: { wait: 'hourglass_empty', ok: 'check', back: 'history', bad: 'error' }[job.state], tone: { wait: 'primary', ok: 'good', back: 'warn', bad: 'bad' }[job.state], title: job.title, sub: job.text, wrap: true, bar: job.bar })]);
const pairs = (m) => { const o = {}; m.zones.forEach((a) => m.zones.concat(null).forEach((b) => { if (b !== a || a.nets.length > 1) o[`${zoneTitle(m, a.name)} → ${b ? zoneTitle(m, b.name) : 'Router'}`] = decide(m, { src: a.name, dest: b ? b.name : null }).ok; })); return o; };

// can the browser still reach the router afterwards?
const lockedOut = (m) => { const port = +location.port || (location.protocol === 'https:' ? 443 : 80), l = inner(m).filter((z) => z.nets.length); return l.length > 0 && !l.some((z) => decide(m, { src: z.name, dest: null, proto: 'tcp', port }).ok); };

const uci = (o) => { const w = o.type === 'host' ? 'dhcp' : /^route/.test(o.type) ? 'network' : 'firewall', q = (x) => `'${x}'`; return o.op === 'del' ? `del ${w}.${o.id}` : o.op === 'move' ? `reorder ${w}.${o.id} ${o.before ? '< ' + o.before : '= last'}` : [o.op === 'add' ? `${w}.${o.id}=${o.type}` : null].concat(Object.keys(o.v).map((k) => o.v[k] === '' || (Array.isArray(o.v[k]) && !o.v[k].length) ? `del ${w}.${o.id}.${k}` : Array.isArray(o.v[k]) ? `${w}.${o.id}.${k}=${o.v[k].map(q).join(' ')}` : `${w}.${o.id}.${k}=${q(o.v[k])}`)).filter(Boolean).join('\n'); };

WH.sheets.plan = () => {
	const n = gate();

	if (!n || (!plan.steps.length && !job)) return null;
	if (job && !plan.steps.length) return { title: _('Änderungen'), parts: [{ key: 'j', html: progress() }] };

	const a = model(true), b = model(), pa = pairs(a), pb = pairs(b), diff = Object.keys(pb).filter((k) => pa[k] !== undefined ? pa[k] !== pb[k] : pb[k]), old = check(a).map((x) => x.title + x.text), bad = check(b).filter((x) => !old.includes(x.title + x.text)), lost = lockedOut(b), stale = plan.rev !== n.fw.rev, wait = job && job.state === 'wait';

	return {
		title: _('Änderungen'),
		parts: [
			job ? { key: 'j', html: progress() } : null,
			{ key: 's', html: h`<h3>${_('Vorgemerkt')}</h3>${WH.list(plan.steps.map((s, i) => WH.row({ icon: 'edit', title: s.text, sub: s.ops.some((o) => o.type === 'host' && s.ops.length > 1) ? _('dazu eine feste Adresse im DHCP') : null, wrap: true, end: i === plan.steps.length - 1 && !wait ? h`<button class="icon tap" data-do="unstep" aria-label="${_('Letzte zurücknehmen')}">${WH.icon('undo')}</button>` : null })))}` },
			{ key: 'e', html: h`<h3>${_('Wer erreicht danach wen?')}</h3>${WH.list(diff.map((k) => WH.row({ icon: pb[k] ? 'check' : 'block', tone: pb[k] ? 'good' : 'bad', title: k, sub: pb[k] ? _('gesperrt → erlaubt') : _('erlaubt → gesperrt') })), _('Zwischen den Netzen insgesamt ändert sich nichts, nur die einzelnen Regeln oben.'))}` },
			lost ? { key: 'l', html: say('bad', _('Danach sperrst du dich aus'), _('Aus keinem deiner Netze wäre der Router noch erreichbar. Er nimmt die Änderung dann nach {n} s zurück.', { n: 90 })) } : null,
			bad.length ? { key: 'b', html: h`<h3>${_('Neu und bedenklich')}</h3>${WH.list(bad.map((x) => WH.row({ icon: 'warning', tone: x.tone, title: x.title, sub: x.text, wrap: true })))}` } : null,
			style() === 'x' ? { key: 'u', html: h`<h3>${_('So steht es in der Konfiguration')}</h3><pre class="cmd">${ops().map(uci).join('\n')}</pre>` } : null,
			stale ? { key: 'st', html: h`${say('warn', _('Die Regeln haben sich inzwischen geändert'), _('Jemand anders war schneller, etwa in LuCI. Bitte verwerfen und neu eintragen.'))}<div class="btns">${WH.button(_('Verwerfen'), { act: 'dropplan', kind: 'filled' })}</div>` }
				: !wait ? { key: 'd', html: h`<p class="note">${_('Danach prüft Wrthog, ob der Router noch antwortet, und bestätigt. Klappt das nicht, stellt der Router nach 90 s alles wieder her, auch nach einem Stromausfall.')}</p><div class="btns">${WH.button(lost ? _('Trotzdem anwenden') : _('Anwenden'), { act: 'applyplan', kind: lost ? 'outlined' : 'filled', icon: 'check' })}${WH.button(_('Verwerfen'), { act: 'dropplan', kind: 'text' })}</div>` } : null
		]
	};
};

WH.does.unstep = () => { if (busy()) return; plan.steps.pop(); form(null); if (job && job.state !== 'wait') job = null; WH.render(); };
WH.does.dropplan = () => { if (busy()) return; plan.steps = []; form(null); job = null; WH.close(); };

const WHY = {
	changed: () => _('Die Regeln haben sich inzwischen geändert. Bitte neu eintragen.'),
	pending: () => _('Eine andere Änderung wartet noch auf ihre Bestätigung.'),
	loose: () => _('Eine Regel zeigt auf eine Zone oder ein Netz, das es nicht gibt.'),
	space: () => _('Kein Platz für die Sicherung.'),
	reload: () => _('Die Firewall ließ sich nicht neu laden. Der alte Stand ist wieder da.'),
	old: () => _('Zum Ändern braucht der Router OpenWrt 23.05 oder neuer.'),
	'no router': () => _('Dieses Gerät ist gerade nicht der Router.')
};

async function apply() {
	const n = gate(), list = ops(), secs = 90, end = (state, title, text) => { job = { state, title, text }; WH.quiet = 0; WH.render(); }, m = model();

	if (!n || !list.length || (job && job.state === 'wait')) return;
	// open connections of whoever gets blocked have to end as well
	const cut = Array.from(new Set([].concat(...list.filter((o) => o.type === 'rule' && o.op !== 'del').map((o) => m.rules.find((r) => r.id === o.id)).filter((r) => r && /REJECT|DROP/i.test(r.v.target)).map((r) => many(r.v.src_ip).concat(many(r.v.src_mac).map((x) => { const c = net.clients.get(WH.idOf(x)); return c && ipOf(c); })))).filter((x) => x && isIp(x))));

	job = { state: 'wait', title: _('Wird geprüft und geladen …'), text: n.label };
	WH.render();

	let r;

	try { [r] = await n.call([['wrthog', 'change', { ops: list, rev: plan.rev, seconds: secs, cut }]]); } catch (e) { r = null; /* the answer can get lost: ask for the state below */ }

	if (r && r.error) {
		await reload();
		return end('bad', _('Nicht übernommen'), r.error === 'invalid' ? _('Der Router nimmt eine Angabe nicht an: {what}. Es bleibt alles, wie es war.', { what: r.what || '?' }) : r.error === 'check' ? `${_('OpenWrt lehnt die Regel ab. Es bleibt alles, wie es war.')} ${(r.text || '').slice(0, 200)}` : WHY[r.error] ? WHY[r.error]() : _('Das Gerät hat die Änderung abgelehnt. Es bleibt alles, wie es war.'));
	}

	// The connection this page already has would get through in any case. Stay
	// quiet until the router has closed it, then try with a new one.
	const pause = WH.transport === WH.live && n === net.entry ? 24 : 3, t0 = Date.now(), until = t0 + (secs - 6) * 1000;

	WH.quiet = t0 + pause * 1000;
	while (Date.now() < t0 + pause * 1000) {
		job = { state: 'wait', title: _('Komme ich noch heran?'), text: _('Ich warte kurz und melde mich dann neu beim Router'), bar: (Date.now() - t0) / pause / 10 };
		WH.render();
		await WH.sleep(1000);
	}

	while (Date.now() < until) {
		try {
			const [c] = await n.call([['wrthog', 'confirm']]);

			if (c.ok) {
				plan.steps = [];
				await reload();
				end('ok', _('Übernommen und bestätigt'), _('Die neuen Regeln gelten.'));
				WH.say(_('Übernommen'));
				return setTimeout(() => { if (job && job.state === 'ok') { job = null; if (V.sheet && V.sheet.id === 'plan') WH.close(); WH.render(); } }, 4000);
			}
			if (c.error === 'late') { await reload(); return end('back', _('Nicht übernommen'), _('Der Router hat die Änderung nicht bekommen oder schon zurückgenommen.')); }
		} catch (e) { /* not back yet */ }
		await WH.sleep(3000);
	}
	end('back', _('Nicht bestätigt'), _('Der Router war danach nicht erreichbar und stellt den alten Stand gerade selbst wieder her.'));
}

WH.does.applyplan = apply;
WH.does.keepnow = async () => { try { await gate().call([['wrthog', 'confirm']]); } catch (e) { WH.say(_('Das Gerät antwortet nicht.')); } reload(); };
WH.does.takeback = async () => { try { await gate().call([['wrthog', 'takeback']]); WH.say(_('Zurückgenommen')); } catch (e) { WH.say(_('Das Gerät antwortet nicht.')); } reload(); };

// ---------------------------------------------------------- for one device

WH.clientPart({
	id: 'rules', order: 7.8,
	html(c) {
		const m = model();

		if (!m || !WH.isLive() || !zoneOf(m, c) || outside(m, zoneOf(m, c))) return null;

		const ip = ipOf(c), l = m.rules.filter((r) => many(r.v.src_mac).some((x) => WH.idOf(x) === c.id) || many(r.v.src_ip).includes(ip) || many(r.v.dest_ip).includes(ip)), o = m.redirects.filter((r) => one(r.v.dest_ip) === ip);

		if (!may() && !l.length && !o.length) return null;
		return h`<h3>${_('Regeln')}</h3>${l.length || o.length ? WH.list(l.map((r) => ruleRow(m, r)).concat(o.map((r) => openRow(m, r)))) : ''}${may() ? h`<div class="btns" ${raw(l.length || o.length ? '' : 'style="margin:0"')}>${WH.button(_('Neue Regel'), { act: 'newrule|c:' + c.id, icon: 'add', kind: 'outlined' })}${WH.button(_('Kommt das durch?'), { act: 'probe|c:' + c.id, icon: 'network_check', kind: 'outlined' })}</div>` : ''}`;
	}
});

// for the other two files of this topic
WH.fw = { many, one, zone, zoneOfNet, zoneTitle, netTitle, netAt, outside, inner, outer, ipOf, byIp, say, card, devices, model, portText };

})();
