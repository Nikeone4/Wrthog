// SPDX-License-Identifier: Apache-2.0
//
// Module "refused": what the firewall turned away in the last 24 hours, from
// the internet and between the networks at home, in words that do not make a
// port scan look like an attack.

'use strict';

(() => {

const { h, _, net, num } = WH, T = () => WH.fw;

const ready = () => { const n = WH.gate(); return n && n.refused && n.refused.on ? n : null; };
const sum = (x, i) => Object.values(x.hours || {}).reduce((a, v) => a + (v[i] || 0), 0);

// what somebody wants who knocks at this port
const WANT = {
	22: ['SSH', () => _('Fernzugriff auf Linux-Geräte')], 23: ['Telnet', () => _('Kameras und alte Router mit Standardpasswort')], 2323: ['Telnet', () => _('Kameras und alte Router mit Standardpasswort')], 25: ['SMTP', () => _('Mailserver zum Versenden von Spam')], 53: ['DNS', () => _('offene Namensserver')],
	80: ['HTTP', () => _('Weboberflächen')], 443: ['HTTPS', () => _('Weboberflächen')], 8080: ['HTTP', () => _('Weboberflächen')], 8443: ['HTTPS', () => _('Weboberflächen')], 81: ['HTTP', () => _('Kameras und Rekorder')], 123: ['NTP', () => _('Zeitserver')], 137: ['NetBIOS', () => _('Windows-Freigaben')], 139: ['SMB', () => _('Windows-Freigaben')], 445: ['SMB', () => _('Windows-Freigaben')], 1433: ['MSSQL', () => _('Datenbanken')], 3306: ['MySQL', () => _('Datenbanken')], 5432: ['PostgreSQL', () => _('Datenbanken')], 6379: ['Redis', () => _('Datenbanken')], 27017: ['MongoDB', () => _('Datenbanken')],
	1900: ['UPnP', () => _('Router, die sich fernsteuern lassen')], 3389: ['RDP', () => _('Windows-Fernzugriff')], 5060: ['SIP', () => _('Telefonanlagen')], 5555: ['ADB', () => _('Fernseher und Handys im Entwicklermodus')], 5900: ['VNC', () => _('Bildschirm-Fernzugriff')], 7547: ['TR-069', () => _('Fernwartung von Routern')], 8291: ['Winbox', () => _('MikroTik-Router')], 8728: ['MikroTik', () => _('MikroTik-Router')], 51820: ['WireGuard', () => _('VPN')]
};
const port = (k) => { const [p, n] = k.split('/'); return { name: WANT[n] ? `${WANT[n][0]} (${p.toUpperCase()} ${n})` : `${p.toUpperCase()} ${n}`, want: WANT[n] ? WANT[n][1]() : '' }; };
const times = (n) => n === 1 ? _('1-mal') : _('{n}-mal', { n: num(n) });

const card = (o) => WH.card(Object.assign({ page: 'traffic', tab: 'filter' }, o, { when: () => !!ready() && (!o.when || o.when(ready().refused)) }));

card({
	id: 'refused', order: 20, wide: true,
	html() {
		const n = ready(), x = n.refused, v4 = sum(x, 0), v6 = sum(x, 1), last = Math.floor(x.now / 3600), l = Array.from({ length: 24 }, (y, i) => ({ t: (last - 23 + i) * 3600e3, n: ((x.hours[last - 23 + i] || [])[0] || 0) + ((x.hours[last - 23 + i] || [])[1] || 0) })), top = Math.max(1, ...l.map((y) => y.n)), who = Object.keys(x.sources).length, since = x.now - x.since, ban = n.svc && n.svc.list && n.svc.list.banip;

		return h`${WH.head(_('Von außen abgewiesen'))}<div class="panel"><h3>${times(v4 + v6)}</h3><p>${since < 82800 ? _('seit {t}', { t: WH.when((x.since + (n.offset || 0)) * 1000) }) : _('in den letzten 24 Stunden')}${v6 ? `, IPv4 ${num(v4)}, IPv6 ${num(v6)}` : ''}</p><div class="bars" role="img" aria-label="${_('Abgewiesene Zugriffe je Stunde, höchstens {n}', { n: num(top) })}">${l.map((y) => h`<i style="height:${y.n / top * 100}%" title="${new Date(y.t).getHours()}:00  ${num(y.n)}"></i>`)}</div><div class="axis"><span>${WH.clock(l[0].t)}</span><span>${_('höchstens {n} je Stunde', { n: num(top) })}</span><span>${_('jetzt')}</span></div></div><p class="note">${v4 + v6 === 0 ? WH.sharedAddr() ? _('Der Router hat keine eigene öffentliche IPv4-Adresse. Von außen klopft deshalb fast niemand an.') : _('Bisher hat niemand angeklopft.') : _('Das ist fast immer Rauschen: Programme probieren wahllos alle Adressen im Internet durch. Abgewiesen heißt, die Firewall hat ihre Arbeit getan. Wiederholte Versuche zählen mit.')}${ban && ban.blocked ? ' ' + _('banIP hält zusätzlich {n} bekannte Adressen schon davor auf, die hier nicht mitzählen.', { n: num(ban.blocked) }) : ''}${who > 59 ? ' ' + _('Gezeigt werden die häufigsten.') : ''}</p>`;
	}
});

const rank = (o, n) => Object.keys(o).sort((a, b) => o[b].n - o[a].n).slice(0, n);

card({
	id: 'refusedports', order: 40, when: (x) => Object.keys(x.ports).length > 0,
	html() { const x = ready().refused, l = rank(x.ports, 8); return h`${WH.head(_('Was gesucht wurde'))}${WH.list(l.map((k) => WH.row({ title: port(k).name, sub: port(k).want || null, bar: x.ports[k].n / x.ports[l[0]].n * 100, end: num(x.ports[k].n) })))}`; }
});

const place = (ip) => WH.isIp(ip) && ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'].some((c) => WH.inNet(ip, c)) ? _('Netz deines Anbieters oder ein vorgeschalteter Router') : '';

card({
	id: 'refusedfrom', order: 50, when: (x) => Object.keys(x.sources).length > 0,
	html() { const x = ready().refused, l = rank(x.sources, 8); return h`${WH.head(_('Woher'))}${WH.list(l.map((ip) => WH.row({ icon: 'public', title: ip, sub: place(ip) || Object.keys(x.sources[ip].p).length > 9 ? place(ip) || _('probiert viele Ports durch') : rank(Object.fromEntries(Object.entries(x.sources[ip].p).map(([k, n]) => [k, { n }])), 3).map((k) => port(k).name).join(', '), wrap: true, end: num(x.sources[ip].n), more: true, act: 'open|refusedfrom|' + ip })))}`; }
});

WH.sheets.refusedfrom = (ip) => {
	const n = ready(), e = n && n.refused.sources[ip];

	if (!e) return null;
	return { title: ip, parts: [
		{ key: 'f', html: WH.facts([[_('Abgewiesen'), times(e.n)], [_('Zuletzt'), WH.when((e.at + (n.offset || 0)) * 1000)], place(ip) && [_('Herkunft'), place(ip)]]) },
		{ key: 'p', html: h`<h3>${_('Was gesucht wurde')}</h3>${WH.list(Object.keys(e.p).sort((a, b) => e.p[b] - e.p[a]).map((k) => WH.row({ title: port(k).name, sub: port(k).want || null, end: num(e.p[k]) })))}` },
		{ key: 'n', html: h`<p class="note">${_('Die Firewall weist diese Adresse schon ab, du musst nichts tun. Wrthog fragt keinen Dienst im Internet, wem sie gehört.')}</p>` }
	] };
};

// ---------------------------------------------------- between the networks

const parts = (k) => { const [src, dst, proto, p] = k.split(' '); return { src, dst, proto, p }; };

card({
	id: 'refusedinner', order: 30,
	html() {
		const x = ready().refused, l = rank(x.inner, 10);

		return h`${WH.head(_('Zwischen deinen Netzen'))}${WH.list(l.map((k) => { const q = parts(k); return WH.row({ icon: 'block', tone: 'warn', title: `${WH.hostName(q.src)} → ${WH.hostName(q.dst)}`, sub: `${port(q.proto + '/' + q.p).name}, ${times(x.inner[k].n)}`, wrap: true, more: true, act: 'open|refusedinner|' + k }); }), _('Hier steht, was die Firewall zwischen deinen Netzen aufhält. Praktisch, wenn etwas nicht geht.'))}`;
	}
});

WH.sheets.refusedinner = (k) => {
	const n = ready(), e = n && n.refused.inner[k], q = parts(k), t = T();

	if (!e) return null;

	const a = t.byIp(q.src), b = t.byIp(q.dst), m = t.model(), sa = t.netAt(q.src), sb = t.netAt(q.dst), za = sa && t.zoneOfNet(m, sa.name), zb = sb && t.zoneOfNet(m, sb.name), open = za && zb && WH.decide(m, { src: za.name, dest: zb.name, mac: a ? a.mac : null, ip: q.src, dip: q.dst, proto: q.proto, port: +q.p }).ok;

	return { title: _('Abgewiesen'), parts: [
		{ key: 'f', html: WH.facts([[_('Von'), WH.hostName(q.src)], [_('Zu'), WH.hostName(q.dst)], [_('Was'), port(q.proto + '/' + q.p).name], [_('Wie oft'), times(e.n)], [_('Zuletzt'), WH.when((e.at + (n.offset || 0)) * 1000)]]) },
		{ key: 'd', html: open ? t.say('good', _('Inzwischen erlaubt'), _('Mit den jetzigen oder vorgemerkten Regeln kommt es durch.')) : WH.mayRules() && a && b && za && zb ? h`<div class="btns" style="margin:0">${WH.button(_('Genau das erlauben'), { act: 'allow|' + k, kind: 'filled', icon: 'check' })}</div>` : h`<p class="note">${_('Zum Erlauben müssen beide Geräte bekannt sein.')}</p>` },
		{ key: 'n', html: h`<p class="note">${_('Erlaube nur, was du vermisst. Viele Geräte klopfen einfach überall an.')}</p>` }
	] };
};

WH.does.allow = (k) => { const q = parts(k), t = T(), a = t.byIp(q.src), b = t.byIp(q.dst); WH.does.newrule('c:' + a.id, 'c:' + b.id, 'ACCEPT', 'own'); Object.assign(WH.form(), { proto: q.proto, port: q.p }); WH.render(); };

})();
