// SPDX-License-Identifier: Apache-2.0
//
// Module "diagnose": who keeps a device busy, is there a rhythm in it, does
// the way into the internet work, and a report to pass on. wrthogd writes down
// what happened, here it is put into words. Nobody needs SSH for it.

'use strict';

(() => {

const { h, _, net, num } = WH, st = net.store;

WH.module({
	id: 'trace',
	icon: 'speed',
	title: () => _('Diagnose'),
	about: () => _('Wer ein Gerät auslastet, Netzprüfung und Bericht'),
	needs: ['wrthog.trace'],
	pkg: 'wrthogd',
	missing: () => _('Zusatzdienst fehlt oder ist zu alt'),
	every: 12,
	ask: () => [['wrthog', 'trace']],
	read(n, [r]) { if (!r.error) n.trace = r; }
});

// what is behind the names, and what helps
const P = {
	'adblock.sh': [() => _('Adblock lädt oder sortiert Sperrlisten'), () => _('Weniger oder kleinere Listen helfen. Lass sie nachts laden.')],
	'adblock-fast': [() => _('AdBlock Fast lädt Sperrlisten'), () => _('Weniger oder kleinere Listen helfen. Lass sie nachts laden.')],
	'banip-service.sh': [() => _('banIP lädt Sperrlisten'), () => _('Weniger Listen helfen.')],
	netifyd: [() => _('Die Inhaltsanalyse untersucht Verbindungen'), () => _('Bei viel Verkehr kostet das Leistung. Du kannst sie bei der Installation wieder ausschalten.')],
	wrthogd: [() => _('Wrthog selbst'), () => _('Das sollte nicht so viel sein. Bitte melde es mit dem Bericht auf GitHub.')],
	uhttpd: [() => _('Eine Weboberfläche ist geöffnet'), () => _('Schließe Fenster von LuCI oder Wrthog, die du nicht brauchst.')],
	rpcd: [() => _('Eine Weboberfläche fragt Werte ab'), () => _('Schließe Fenster von LuCI oder Wrthog, die du nicht brauchst.')],
	dnsmasq: [() => _('Namensanfragen und IP-Adressen'), () => _('Oft fragt ein einzelnes Gerät ständig nach. Auch sehr lange Sperrlisten bremsen.')],
	hostapd: [() => _('Anmeldungen im WLAN'), () => _('Ein Gerät, das sich ständig neu verbindet, kann das auslösen.')],
	ksoftirqd: [() => _('Sehr viel Datenverkehr'), () => _('Flow Offloading in den Firewall-Einstellungen von LuCI kann entlasten. Es verträgt sich nicht mit SQM.')],
	napi: [() => _('Sehr viel Datenverkehr'), () => _('Flow Offloading in den Firewall-Einstellungen von LuCI kann entlasten. Es verträgt sich nicht mit SQM.')],
	nlbwmon: [() => _('Zählung der Datenmengen'), () => _('Ein längerer Abstand in den Einstellungen von nlbwmon entlastet.')],
	apk: [() => _('Pakete werden installiert'), () => _('Das geht von selbst vorbei.')],
	opkg: [() => _('Pakete werden installiert'), () => _('Das geht von selbst vorbei.')],
	'wrthog-update.sh': [() => _('Wrthog wurde aktualisiert'), () => _('Das geht von selbst vorbei.')],
	'wrthog.sh': [() => _('Wrthog wurde aktualisiert'), () => _('Das geht von selbst vorbei.')],
	tailscaled: [() => _('VPN-Verkehr über Tailscale'), () => _('Verschlüsseln kostet Leistung. Große Übertragungen besser ohne VPN.')],
	tcpdump: [() => _('Mitschnitt des Datenverkehrs'), () => _('Oft gehört er zum Bericht von Adblock. Schalte ihn dort aus, wenn du ihn nicht brauchst.')]
};

const at = (n, t) => WH.when((t + (n.offset || 0)) * 1000);
const recent = (n, hours) => n.trace ? n.trace.ev.filter((e) => e.end > n.trace.now - hours * 3600) : [];
const middle = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];

// Do the peaks come in a rhythm? A missing beat is allowed.
function rhythm(l) {
	if (l.length < 4) return null;

	const gaps = l.slice(1).map((e, i) => (e.at - l[i].at) / 60).filter((x) => x > 4), m = gaps.length > 2 ? middle(gaps) : 0;

	if (!m) return null;

	const fit = gaps.filter((x) => { const k = Math.round(x / m); return k >= 1 && k <= 3 && Math.abs(x - k * m) <= Math.max(2, m * 0.12); });

	if (fit.length < 3 || fit.length < gaps.length * 0.7) return null;

	const each = fit.reduce((a, x) => a + x / Math.round(x / m), 0) / fit.length;

	return { min: Math.round(each), next: l[l.length - 1].at + each * 60 };
}

// other devices that are busy at the same moments
const partners = (n, l) => l.length < 3 ? [] : WH.sortedNodes().filter((m) => m !== n && m.trace && l.filter((e) => m.trace.ev.some((x) => x.at - 60 < e.end && x.end + 60 > e.at)).length >= l.length * 0.6);

// who it was, over several peaks
function blame(l) {
	const by = {}, part = {}, stuck = new Set();

	for (const e of l) {
		for (const x of e.by) by[x.n] = (by[x.n] || 0) + x.p / l.length;
		for (const k of Object.keys(e.part)) part[k] = (part[k] || 0) + e.part[k] / l.length;
		(e.stuck || []).forEach((x) => stuck.add(x));
	}

	const top = Object.keys(by).map((k) => ({ n: k, p: Math.round(by[k]) })).sort((a, b) => b.p - a.p);

	return { top, part, stuck: Array.from(stuck) };
}

// [tone, title, text] in the order of how much they explain
function explain(n, l) {
	const r = [], b = blame(l), t = b.top[0], beat = rhythm(l), also = partners(n, l), k = t && (P[t.n] || P[t.n.replace(/[^a-z].*$/, '')]);

	if ((b.part.host || 0) >= 20) r.push(['bad', _('Der Host gibt zu wenig Rechenzeit'), _('In den Spitzen fehlten {p}, weil der Rechner darunter anderes zu tun hatte. Gib der virtuellen Maschine mehr Vorrang oder einen zweiten Kern.', { p: WH.pct(b.part.host) })]);
	if ((b.part.io || 0) >= 25) r.push(['warn', _('Warten auf den Speicher'), _('{p} der Zeit wartete das Gerät auf Lesen und Schreiben.', { p: WH.pct(b.part.io) })]);
	if ((b.part.net || 0) >= 35) r.push(['warn', _('Sehr viel Datenverkehr'), _('{p} der Zeit ging an die Netzwerkkarten. Flow Offloading in der Firewall kann entlasten.', { p: WH.pct(b.part.net) })]);
	if (t && t.p >= 15) r.push(['warn', _('Meist {name}, im Schnitt {p}', { name: t.n, p: WH.pct(t.p) }), k ? `${k[0]()}. ${k[1]()}` : _('Dieses Programm kennt Wrthog nicht. Der Name hilft bei der Suche im OpenWrt-Forum.')]);
	else if (b.stuck.length) r.push(['warn', _('Programme warten'), _('Der Prozessor hatte Luft, aber diese Programme hingen fest: {l}', { l: b.stuck.join(', ') })]);
	if (beat) r.push(['good', _('Kommt etwa alle {n} Minuten', { n: beat.min }), _('Also etwas mit festem Takt, kein Zufall. Das nächste Mal gegen {t}.', { t: at(n, beat.next) })]);
	if (also.length) r.push(['good', _('Gleichzeitig auch {names}', { names: also.map((x) => x.label).join(', ') }), _('Dann liegt der Auslöser oft bei einem Gerät im Netz, das beide beschäftigt.')]);

	const D = st.get('w/d');

	if (WH.isRouter(n) && D && l.length > 2) {
		const now = WH.i(), hot = new Set(); let a = 0, x = 0, c = 0, y = 0;

		for (const e of l) for (let s = e.at; s <= e.end; s += 60) hot.add(now - Math.round((n.trace.now - s) / 60));
		for (let i = Math.max(0, now - 720); i <= now; i++) if (D[i] != null && !isNaN(D[i])) { if (hot.has(i)) { a += D[i]; x++; } else { c += D[i]; y++; } }
		if (x > 3 && y > 30) r.push(a / x > 3 * (c / y) && a / x > 5 ? ['warn', _('Dabei läuft viel über die Leitung'), _('{a} statt sonst {b}', { a: WH.rate(a / x), b: WH.rate(c / y) })] : ['good', _('Am Internetverkehr liegt es nicht'), _('Er ist in den Spitzen kaum höher als sonst.')]);
	}
	return r;
}

const minutes = (e) => Math.max(1, Math.round((e.end - e.at) / 60));
const first = (e) => (e.by[0] && e.by[0].p >= 10 ? e.by[0].n : e.part.host >= 20 ? _('Host') : (e.stuck || [])[0]) || _('unklar');

WH.sheets.busy = (id) => {
	const n = WH.node(id), t = n && n.trace;

	if (!t) return null;

	const l = recent(n, 24), cpu = t.cpu.filter((x) => x != null), all = t.top.reduce((a, x) => a + x.s, 0), why = l.length ? explain(n, l) : [];

	return { title: _('Auslastung'), parts: [
		{ key: 'f', html: WH.facts([[_('Gerät'), n.label], [_('Prozessor zuletzt'), cpu.length ? WH.pct(cpu[cpu.length - 1]) : '–'], [_('Im Mittel'), cpu.length ? WH.pct(cpu.reduce((a, x) => a + x, 0) / cpu.length) : '–'], [_('Kerne'), num(t.cpus)]]) },
		why.length ? { key: 'w', html: h`<h3>${_('Was dahintersteckt')}</h3>${WH.steps(why.map(([tone, title, text]) => ({ tone, title, text })))}` } : null,
		{ key: 'e', html: h`<h3>${_('Lastspitzen in 24 Stunden')}</h3>${WH.list(l.slice().reverse().slice(0, 15).map((e) => WH.row({ icon: 'speed', tone: e.peak >= 90 ? 'warn' : 'primary', title: `${at(n, e.at)}, ${_('{n} min', { n: minutes(e) })}`, sub: _('bis {p}, meist {name}', { p: WH.pct(e.peak), name: first(e) }), more: true, act: `open|peak|${id}/${e.at}` })), cpu.length < 60 ? _('Noch keine. Der Flugschreiber läuft erst seit {t}.', { t: WH.span(t.now - t.since) }) : _('Keine. Das Gerät hat genug Luft.'))}` },
		t.top.length ? { key: 't', html: h`<h3>${_('Wer braucht am meisten?')}</h3>${WH.list(t.top.slice(0, 6).map((x) => WH.row({ icon: 'memory', title: x.n, sub: P[x.n] ? P[x.n][0]() : null, bar: x.s / Math.max(1, all) * 100, end: WH.pct(x.s / Math.max(1, all) * 100) })))}<p class="note">${_('Anteil an der Rechenzeit seit {t}', { t: at(n, t.since) })}</p>` } : null
	] };
};

const PART = { user: () => _('Programme'), sys: () => _('System'), net: () => _('Netzwerk'), io: () => _('Warten auf Speicher'), host: () => _('Vom Host genommen') };

WH.sheets.peak = (arg) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), e = n && n.trace && n.trace.ev.find((x) => String(x.at) === arg.slice(i + 1));

	if (!e) return null;
	return { title: _('Lastspitze'), parts: [
		{ key: 'f', html: WH.facts([[_('Gerät'), n.label], [_('Beginn'), at(n, e.at)], [_('Dauer'), _('{n} min', { n: minutes(e) })], [_('Höchstwert'), WH.pct(e.peak)]]) },
		{ key: 'w', html: WH.steps(explain(n, [e]).map(([tone, title, text]) => ({ tone, title, text }))) },
		{ key: 'b', html: h`<h3>${_('Programme')}</h3>${WH.list(e.by.filter((x) => x.p > 0).map((x) => WH.row({ icon: 'memory', title: x.n, sub: P[x.n] ? P[x.n][0]() : null, bar: x.p, end: WH.pct(x.p) })))}` },
		{ key: 'p', html: WH.facts(Object.keys(PART).filter((k) => e.part[k] > 0).map((k) => [PART[k](), WH.pct(e.part[k])])) }
	] };
};

WH.nodePart({
	id: 'busy', order: 11,
	html(n) {
		if (!n.online || !n.trace) return null;

		const l = recent(n, 24), b = l.length ? blame(l).top[0] : null;

		return WH.list([WH.row({ icon: 'speed', tone: l.length > 3 ? 'warn' : 'good', title: _('Auslastung'), sub: !l.length ? _('keine Lastspitzen') : `${l.length === 1 ? _('1 Lastspitze in 24 Stunden') : _('{n} Lastspitzen in 24 Stunden', { n: l.length })}${b && b.p >= 15 ? ', ' + _('meist {name}', { name: b.n }) : ''}`, wrap: true, more: true, act: 'open|busy|' + n.id })]);
	}
});

WH.rules.push(() => {
	const r = [];

	for (const n of WH.sortedNodes()) {
		if (!n.online || !n.trace) continue;

		const l = recent(n, 12).filter((e) => e.peak >= 80 || e.load > n.trace.cpus * 1.5), b = rhythm(l), t = l.length ? blame(l) : null;

		if (l.length < 4) continue;
		r.push({ tone: 'warn', icon: 'speed', title: b ? _('{name}: alle {n} Minuten stark ausgelastet', { name: n.label, n: b.min }) : _('{name}: immer wieder stark ausgelastet', { name: n.label }), text: (t.part.host || 0) >= 20 ? _('Der Host gibt zu wenig Rechenzeit') : t.top[0] && t.top[0].p >= 15 ? _('meist {name}', { name: t.top[0].n }) : _('Antippen für die Ursache'), act: 'open|busy|' + n.id });
	}
	return r;
});

// ----------------------------------------------------------- network check
// id -> [title, if fine, what it means and what helps]

const C = {
	route: [() => _('Internetleitung verbunden'), (v) => v ? v.dev : '', () => _('Das Gerät hat keinen Weg ins Internet. Prüfe Kabel und Modem.')],
	gateway: [() => _('Gegenstelle antwortet'), (v) => v.ms != null ? WH.ms(v.ms) : '', () => _('Das erste Gerät hinter dem Router schweigt. Manche Anbieter beantworten das nie. Zählt nur, wenn auch das Internet fehlt.')],
	internet: [() => _('Internet antwortet'), (v) => v.ms != null ? WH.ms(v.ms) : '', () => _('Die Leitung steht, aber Pakete kommen nicht zurück. Starte das Modem neu oder frag beim Anbieter nach.')],
	dns: [() => _('Namen werden gefunden'), () => _('über den eigenen DNS'), () => _('Internetseiten öffnen sich dann nicht. Starte dnsmasq neu oder trage in LuCI einen anderen DNS-Server ein.')],
	dnsout: [() => _('Fremder DNS erreichbar'), () => '9.9.9.9', () => _('Anfragen nach außen werden geblockt. Das ist in Ordnung, wenn du es so eingestellt hast.')],
	ads: [() => _('Werbeblocker sperrt'), () => _('beide Testadressen gesperrt'), (v) => v.hit ? _('Nur eine von zwei bekannten Werbeadressen wird gesperrt. Lade die Listen neu.') : _('Bekannte Werbeadressen kommen durch. Lade die Listen neu und prüfe, ob der Blocker läuft.')],
	table: [() => _('Verbindungen'), (v) => _('{a} von {b}', { a: num(v.n), b: num(v.max) }), () => _('Die Tabelle ist fast voll. Suche das Gerät mit den meisten Verbindungen.')],
	space: [() => _('Speicherplatz'), (v) => _('{n} MB frei', { n: num(v.free / 1024, v.free < 10240 ? 1 : 0) }), () => _('Fast kein Platz mehr. Entferne Pakete, die du nicht brauchst.')]
};
const ORDER = ['route', 'gateway', 'internet', 'dns', 'dnsout', 'ads', 'table', 'space'], SOFT = ['gateway', 'dnsout'];

const router = () => WH.sortedNodes().find((n) => n.online && n.has('wrthog.check') && WH.isRouter(n)) || (net.entry && net.entry.online && net.entry.has('wrthog.check') ? net.entry : null);
let check = null, busy = false;

WH.does.check = async () => {
	const n = router();

	if (!n || busy) return;
	busy = true;
	WH.open('check');
	try { const [r] = await n.call([['wrthog', 'check']]); if (r.error) WH.say(_('Das hat nicht geklappt.')); else check = Object.assign({ node: n.id, clock: n.offset || 0 }, r); } catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	busy = false;
	WH.render();
};

const results = () => {
	const l = check.list.slice().sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id)).filter((x) => C[x.id]).map((x) => ({ tone: x.ok ? 'good' : SOFT.includes(x.id) ? 'warn' : 'bad', title: C[x.id][0](), text: x.ok ? C[x.id][1](x.v) || _('in Ordnung') : C[x.id][2](x.v) }));

	l.push(Math.abs(check.clock) < 120 ? { tone: 'good', title: _('Uhrzeit'), text: _('stimmt') } : { tone: 'warn', title: _('Uhrzeit'), text: _('weicht {t} ab. Prüfe den Zeitserver in LuCI unter System.', { t: WH.span(Math.abs(check.clock)) }) });
	return l;
};

WH.sheets.check = () => {
	const n = router(), bad = check && !busy ? results().filter((x) => x.tone === 'bad').length : 0;

	return { title: _('Netzprüfung'), parts: [
		busy || !check ? { key: 'w', html: h`<div class="panel"><p>${busy ? _('Prüft Leitung, DNS, Werbeblocker und Speicher. Das dauert ein paar Sekunden …') : _('Prüft Leitung, DNS, Werbeblocker und Speicher.')}</p></div>` } : { key: 'r', html: h`<h3>${bad ? _('Hier klemmt es') : _('Alles Wichtige funktioniert')}</h3>${WH.steps(results())}<p class="note">${_('geprüft auf {name}', { name: (WH.node(check.node) || n).label })}</p>` },
		{ key: 'b', html: h`<div class="btns">${WH.button(busy ? _('Einen Moment …') : check ? _('Noch einmal prüfen') : _('Jetzt prüfen'), { act: 'check', icon: 'radar', kind: 'filled', off: busy || !n })}${check && !busy ? WH.button(_('Bericht erstellen'), { act: 'open|report', icon: 'content_copy' }) : ''}</div>` }
	] };
};

// ------------------------------------------------------------------ report
// For the forum or for somebody who helps. No names of clients, no
// addresses, no network names.

const clock = (s) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

WH.report = () => {
	const o = [`Wrthog ${WH.version}, ${clock(Date.now() / 1000)}`];

	WH.sortedNodes().filter((n) => n.online).forEach((n, i) => {
		const t = n.trace, s = n.svc, rel = n.board.release || {};

		o.push('', `== ${i + 1}: ${n.board.model || '?'}, OpenWrt ${rel.version || '?'} (${rel.target || '?'})${WH.isRouter(n) ? ', router' : ''}`, `up ${Math.round((n.sys.up || 0) / 3600)} h, load ${n.sys.raw == null ? '?' : n.sys.raw.toFixed(2)}, ${(n.helper && n.helper.cpus) || '?'} cpu, ram ${Math.round(n.sys.ram || 0)} %, flash ${Math.round(n.sys.flash || 0)} %, wrthogd ${(n.helper && n.helper.version) || '-'}`);
		if (t) {
			const b = rhythm(recent(n, 24));

			o.push(`cpu time since ${clock(t.since)}: ${t.top.map((x) => `${x.n} ${x.s}s`).join(', ') || '-'}`);
			if (b) o.push(`peaks every ${b.min} min`);
			recent(n, 24).slice(-12).forEach((e) => o.push(`peak ${clock(e.at)} ${minutes(e)} min, cpu ${e.peak} %, load ${e.load}: ${e.by.filter((x) => x.p > 0).map((x) => `${x.n} ${x.p}%`).join(', ')} | ${Object.keys(e.part).filter((k) => e.part[k]).map((k) => `${k} ${e.part[k]}%`).join(' ')}${e.stuck && e.stuck.length ? ' | waiting: ' + e.stuck.join(', ') : ''}`));
		}
		if (s) {
			// "what" may be a client, only programs and ports are passed on
			(s.faults || []).forEach((f) => o.push(`log ${f.id} x${f.n}, last ${f.last || '?'}${['memory', 'crash', 'loop', 'cable'].includes(f.id) && f.what.length ? ` (${f.what.join(', ')})` : ''}`));

			const l = Object.keys(s.list || {}).map((k) => { const x = s.list[k]; return `${k}${x.state ? ' ' + x.state : ''}${x.run === false ? ' ended ' + x.code : ''}${x.boot ? '' : ' off'}${x.blocked != null ? ' ' + x.blocked + ' blocked' : ''}`; });

			if (l.length) o.push('services: ' + l.join(', '));
		}
	});
	if (check) o.push('', 'check: ' + check.list.map((x) => `${x.id} ${x.ok ? 'ok' : 'FAILED'}`).join(', '));
	return o.join('\n');
};

WH.sheets.report = () => ({ title: _('Bericht'), parts: [
	{ key: 'i', html: h`<div class="panel"><p>${_('Zum Weitergeben an jemanden, der dir hilft, oder fürs Forum. Namen deiner Geräte, Adressen und WLAN-Namen stehen nicht drin.')}</p><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|report', icon: 'content_copy', kind: 'filled' })}</div></div>` },
	{ key: 't', html: h`<pre class="cmd" id="report">${WH.report()}</pre>` }
] });

WH.card({
	page: 'setup', tab: 'diagnose', id: 'diagnose', order: 27,
	when: () => WH.sortedNodes().some((n) => n.online && n.trace),
	html: () => h`${WH.head(_('Diagnose'))}${WH.list([
		WH.row({ icon: 'radar', tone: 'primary', title: _('Netz prüfen'), sub: check ? results().some((x) => x.tone === 'bad') ? _('zuletzt mit Fehlern') : _('zuletzt alles in Ordnung') : _('Leitung, DNS, Werbeblocker und Speicher'), wrap: true, more: true, act: 'open|check' }),
		...WH.sortedNodes().filter((n) => n.online && n.trace).map((n) => { const l = recent(n, 24); return WH.row({ icon: 'speed', tone: l.length > 3 ? 'warn' : 'good', title: _('Auslastung von {name}', { name: n.label }), sub: !l.length ? _('keine Lastspitzen') : l.length === 1 ? _('1 Lastspitze in 24 Stunden') : _('{n} Lastspitzen in 24 Stunden', { n: l.length }), more: true, act: 'open|busy|' + n.id }); }),
		WH.row({ icon: 'content_copy', tone: 'primary', title: _('Bericht erstellen'), sub: _('Zum Kopieren, ohne Namen und Adressen'), wrap: true, more: true, act: 'open|report' })])}`
});

})();
