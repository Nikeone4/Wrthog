// SPDX-License-Identifier: Apache-2.0
//
// Module "protect": the ad blocker and other well-known services of OpenWrt,
// what the log complains about, and breaks from the internet for a device.
// wrthogd finds out which of them are there; settings stay in LuCI.

'use strict';

(() => {

const { h, raw, _, net, num } = WH, st = net.store;

// name -> [title, what it is for, symbol, group]
const S = {
	adblock: ['Adblock', () => _('Werbung und Schadseiten für alle Geräte sperren'), 'shield', 'block'], 'adblock-fast': ['AdBlock Fast', () => _('Werbung und Schadseiten für alle Geräte sperren'), 'shield', 'block'], 'adblock-lean': ['adblock-lean', () => _('Werbung und Schadseiten für alle Geräte sperren'), 'shield', 'block'], adguardhome: ['AdGuard Home', () => _('Werbung und Schadseiten für alle Geräte sperren'), 'shield', 'block'],
	banip: ['banIP', () => _('Bekannte Angreifer an der Firewall sperren'), 'block', 'guard'], crowdsec: ['CrowdSec', () => _('Bekannte Angreifer an der Firewall sperren'), 'block', 'guard'], snort: ['Snort', () => _('Angriffe im Datenverkehr erkennen'), 'radar', 'guard'],
	'https-dns-proxy': ['HTTPS DNS Proxy', () => _('Namensanfragen verschlüsseln'), 'lock', 'dns'], stubby: ['Stubby', () => _('Namensanfragen verschlüsseln'), 'lock', 'dns'], unbound: ['Unbound', () => _('Eigener Namensdienst'), 'lock', 'dns'],
	sqm: ['SQM', () => _('Kurze Antwortzeiten auch bei voller Leitung'), 'speed', 'net'], qosify: ['qosify', () => _('Kurze Antwortzeiten auch bei voller Leitung'), 'speed', 'net'], mwan3: ['mwan3', () => _('Mehrere Internetleitungen'), 'account_tree', 'net'], pbr: ['PBR', () => _('Verkehr gezielt über Leitungen und VPN schicken'), 'account_tree', 'net'], ddns: ['DDNS', () => _('Fester Name für die wechselnde Adresse'), 'public', 'net'], miniupnpd: ['UPnP', () => _('Geräte öffnen Ports selbst'), 'extension', 'net'],
	tailscale: ['Tailscale', () => _('VPN von unterwegs'), 'lock', 'vpn'], zerotier: ['ZeroTier', () => _('VPN von unterwegs'), 'lock', 'vpn'], openvpn: ['OpenVPN', () => _('VPN'), 'lock', 'vpn'],
	travelmate: ['Travelmate', () => _('Sich in fremde WLANs einbuchen'), 'wifi_find', 'more'], watchcat: ['Watchcat', () => _('Neustart, wenn das Internet weg ist'), 'restart_alt', 'more'], nlbwmon: ['nlbwmon', () => _('Datenmengen zählen'), 'speed', 'more'], netifyd: ['netifyd', () => _('Dienste im Datenverkehr erkennen'), 'travel_explore', 'more'],
	usteer: ['usteer', () => _('Geräte zum besten Access Point lenken'), 'wifi_tethering', 'more'], dawn: ['DAWN', () => _('Geräte zum besten Access Point lenken'), 'wifi_tethering', 'more'], umdns: ['umdns', () => _('Geräte im Netz finden'), 'hub', 'more'], lldpd: ['lldpd', () => _('Verkabelung erkennen'), 'cable', 'more'],
	samba4: ['Samba', () => _('Dateien im Netz freigeben'), 'dns', 'more'], ksmbd: ['ksmbd', () => _('Dateien im Netz freigeben'), 'dns', 'more'], minidlna: ['MiniDLNA', () => _('Filme und Musik im Netz freigeben'), 'movie', 'more'], mosquitto: ['Mosquitto', () => _('MQTT für das Smart Home'), 'hub', 'more']
};
// pages of LuCI, where the settings are
const PAGE = { adblock: 'services/adblock', 'adblock-fast': 'services/adblock-fast', adguardhome: 'services/adguardhome', banip: 'services/banip', 'https-dns-proxy': 'services/https-dns-proxy', sqm: 'network/sqm', mwan3: 'network/mwan3', pbr: 'services/pbr', ddns: 'services/ddns', miniupnpd: 'services/upnp', travelmate: 'services/travelmate', nlbwmon: 'services/nlbw', samba4: 'services/samba4', unbound: 'services/unbound' };

WH.module({
	id: 'protect',
	icon: 'shield',
	title: () => _('Schutz und Dienste'),
	about: () => _('Werbeblocker, VPN und andere Dienste, Fehler im Systemprotokoll, Internet-Pausen'),
	needs: ['wrthog.services'],
	pkg: 'wrthogd',
	missing: () => _('Zusatzdienst fehlt oder ist zu alt'),
	every: 6,
	ask: () => [['wrthog', 'services']],
	read(n, [r]) { if (!r.error) n.svc = r; }
});

const nodes = () => WH.sortedNodes().filter((n) => n.online && n.svc);
const able = (n, m) => n.has('wrthog.' + m);
const every = (group) => { const l = []; for (const n of nodes()) for (const k of Object.keys(n.svc.list || {})) if (S[k] && (!group || S[k][3] === group)) l.push({ n, k, x: n.svc.list[k] }); return l; };
const inUse = (x) => x.wanted == null ? x.boot || x.run : x.wanted && (x.boot || x.run);

// several lists, but hardly any names: they were not loaded properly
const few = (e) => S[e.k][3] === 'block' && e.x.blocked > 0 && e.x.blocked < 5000 && (e.x.feeds || []).length > 2;
const age = (e) => { const t = Date.parse(String(e.x.last || '').replace(' ', 'T')); return t ? (Date.now() - t) / 864e5 : 0; };

// [tone, word]
function state(e) {
	const { n, k, x } = e, back = (n.svc.resume || {})[k];

	if (back) return ['warn', _('Pause bis {t}', { t: WH.when(back.at * 1000 + (n.offset || 0) * 1000) })];
	if (x.state === 'paused') return ['warn', _('Pause')];
	if (!inUse(x)) return ['off', _('ausgeschaltet')];
	// adblock and others do their work and end, that is not a crash
	if (x.state === 'error' || (x.run === false && (x.code || !x.state))) return ['bad', _('Fehler')];
	if (x.state === 'processing' || x.state === 'running') return ['wait', _('lädt Listen')];
	if (x.state === 'disabled' || x.state === 'stopped') return ['bad', _('läuft nicht')];
	if (x.blocked === 0 && S[k][3] === 'block' && x.state) return ['warn', _('sperrt noch nichts')];
	if (few(e)) return ['warn', _('sperrt auffällig wenig')];
	return ['good', _('aktiv')];
}

const count = (e) => e.x.blocked ? S[e.k][3] === 'guard' ? _('{n} Adressen gesperrt', { n: num(e.x.blocked) }) : _('{n} Domains gesperrt', { n: num(e.x.blocked) }) : '';
const row = (e, where) => { const [tone, word] = state(e); return WH.row({ icon: S[e.k][2], tone: tone === 'wait' ? 'primary' : tone, title: S[e.k][0], sub: [word, count(e) || (where ? null : S[e.k][1]()), where ? e.n.label : null].filter(Boolean).join(', '), wrap: true, more: true, act: `open|svc|${e.n.id}/${e.k}` }); };

// ---------------------------------------------------------------- services

const guards = () => ['block', 'guard', 'dns'].flatMap((g) => every(g)).filter((e) => inUse(e.x));

WH.card({
	page: 'traffic', tab: 'filter', id: 'protect', order: 10, wide: true,
	when: () => guards().length > 0,
	html: () => h`${WH.head(_('Schutz'))}${WH.list(guards().map((e) => row(e, nodes().length > 1)))}`
});

const blocked = () => every('block').filter((e) => inUse(e.x) && e.x.blocked).reduce((a, e) => a + e.x.blocked, 0);

WH.tile({ id: 'blocked', order: 30, icon: 'shield', when: () => blocked() > 0, value: () => num(blocked()), text: () => _('Domains gesperrt'), act: () => 'go|traffic|filter' });

// nobody should have to wonder why a device has no internet
WH.card({
	page: 'home', id: 'paused', order: 34,
	when: () => WH.isLive() && pausedNow().length > 0,
	html: () => { const p = pausedNow(); return WH.list([WH.row({ icon: 'schedule', tone: 'warn', title: p.length === 1 ? _('1 Gerät ohne Internet') : _('{n} Geräte ohne Internet', { n: p.length }), sub: p.slice(0, 4).map(nameOf).join(', '), wrap: true, more: true, act: 'go|traffic|rules' })]); }
});

// who has a break or a bedtime, all in one place
WH.card({
	page: 'traffic', tab: 'rules', id: 'breaks', order: 10, wide: true,
	when: () => !!gate(),
	html: () => h`${WH.head(_('Internet-Pausen und Schlafenszeiten'))}${WH.list(Object.keys(gate().svc.access.list).map(deviceRow), _('Gerade hat kein Gerät eine Pause.'))}<p class="note">${_('Neue Pausen und Schlafenszeiten legst du beim Gerät an, oder für alle mit einem eigenen Tag.')}</p>`
});

WH.card({
	page: 'setup', tab: 'services', id: 'services', order: 25,
	when: () => every().length > 0,
	html: () => h`${WH.head(_('Dienste'))}${nodes().filter((n) => every().some((e) => e.n === n)).map((n) => h`${nodes().length > 1 ? h`<h3 class="sub">${n.label}</h3>` : ''}${WH.list(every().filter((e) => e.n === n).sort((a, b) => (inUse(b.x) ? 1 : 0) - (inUse(a.x) ? 1 : 0) || S[a.k][0].localeCompare(S[b.k][0])).map((e) => row(e)))}`)}`
});

const working = new Set();

WH.sheets.svc = (arg) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), k = arg.slice(i + 1), x = n && n.svc && (n.svc.list || {})[k];

	if (!x || !S[k]) return null;

	const e = { n, k, x }, [tone, word] = state(e), on = inUse(x) && x.state !== 'paused', busy = working.has(arg), b = (text, act, icon, kind, min) => WH.button(text, { act: `svc|${arg}|${act}|${min || 0}`, icon, kind: kind || 'outlined', off: busy }), quick = S[k][3] === 'block';
	const page = PAGE[k], base = n === net.entry ? '' : `http://${n.addr}`;

	return {
		title: S[k][0],
		parts: [
			{ key: 'state', html: h`<div class="status"><span class="lead ${tone === 'wait' ? 'primary' : tone}" style="width:64px;height:64px">${WH.icon(S[k][2])}</span><div><h3>${word}</h3><p>${S[k][1]()}</p></div></div>` },
			{ key: 'facts', html: WH.facts([[_('Gerät'), n.label], x.blocked && [S[k][3] === 'guard' ? _('Gesperrte Adressen') : _('Gesperrte Domains'), num(x.blocked)], x.last && [_('Listen vom'), x.last.slice(0, 16)], [_('Startet mit dem Gerät'), x.boot ? _('ja') : _('nein')]]) },
			x.feeds && x.feeds.length ? { key: 'feeds', html: h`<h3>${_('Listen')}</h3><div class="panel"><div class="tags">${x.feeds.slice(0, 30).map((f) => h`<span class="chip on">${f}</span>`)}</div></div>` } : null,
			x.lines && x.lines.length ? { key: 'lines', html: WH.list(x.lines.map((q) => WH.row({ icon: 'speed', title: q.dev || '–', sub: `${_('Download')} ${q.down ? WH.rate(q.down) : _('ohne Grenze')}, ${_('Upload')} ${q.up ? WH.rate(q.up) : _('ohne Grenze')}` }))) } : null,
			x.hosts && x.hosts.length ? { key: 'hosts', html: WH.list(x.hosts.map((q) => WH.row({ icon: q.bad ? 'warning' : 'public', tone: q.bad ? 'warn' : 'good', title: q.name || '–', sub: q.ago == null ? _('noch nie aktualisiert') : _('vor {t} aktualisiert', { t: WH.span(q.ago) }) }))) } : null,
			able(n, 'service') ? { key: 'do', html: h`<div class="btns">${busy ? WH.button(_('Einen Moment …'), { act: 'none', icon: 'hourglass_empty', off: true })
				: !on ? b(x.state === 'paused' ? _('Weiter') : _('Starten'), x.state === 'paused' && k === 'adblock' ? 'resume' : 'start', 'check', 'filled')
					: h`${quick ? h`${b(_('10 Minuten Pause'), k === 'adblock' ? 'suspend' : 'stop', 'hourglass_empty', 'filled', 10)}${b(_('1 Stunde Pause'), k === 'adblock' ? 'suspend' : 'stop', 'schedule', 'tonal', 60)}` : ''}${k === 'adblock' || k === 'banip' ? b(_('Listen neu laden'), 'reload', 'sync') : k === 'adblock-fast' ? b(_('Listen neu laden'), 'dl', 'sync') : ''}${b(_('Neu starten'), 'restart', 'restart_alt')}`}</div>${quick && on ? h`<p class="note">${_('Eine Pause hilft, wenn eine Seite nicht richtig lädt. Danach geht der Schutz von selbst wieder an.')}</p>` : ''}` } : { key: 'may', html: h`<p class="note">${_('Steuern kann Wrthog das nur mit dem Recht, Einstellungen zu ändern. Das vergibst du bei der Installation auf {name}.', { name: n.label })}</p>` },
			page ? { key: 'luci', html: h`<div class="btns"><a class="btn text tap" target="_blank" rel="noopener" href="${base}/cgi-bin/luci/admin/${page}">${WH.icon('tune')}<span>${_('Einstellungen in LuCI')}</span></a></div>` } : null
		]
	};
};

WH.does.svc = async (arg, act, minutes) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), name = arg.slice(i + 1);

	if (!n || working.has(arg)) return;
	working.add(arg);
	WH.render();
	try {
		const [r] = await n.call([['wrthog', 'service', { name, act, minutes: +minutes || 0 }]]);

		WH.say(r.error ? _('Das Gerät hat das abgelehnt.') : r.ok ? act === 'suspend' || act === 'stop' ? _('{name} macht Pause', { name: S[name][0] }) : _('Erledigt') : _('{name} meldet einen Fehler', { name: S[name][0] }));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	try { const [r] = await n.call([['wrthog', 'services']]); if (!r.error) n.svc = r; } catch (e) { /* the next round will tell */ }
	working.delete(arg);
	WH.render();
};

// --------------------------------------------- a break from the internet

const gate = () => nodes().find((n) => n.svc.access && n.svc.access.can) || null;
const entry = (id) => { const n = gate(); return (n && n.svc.access.list[id]) || null; };
const pausedNow = () => { const n = gate(); return n ? n.svc.access.now || [] : []; };
const nameOf = (id) => { const c = net.clients.get(id), k = WH.known && WH.known.get(id); return c ? WH.clientName(c) : WH.labelOf(id).name || (k && k.name) || WH.macOf(id); };
const until = (n, p) => +p > 1 ? _('ohne Internet bis {t}', { t: WH.when((+p + (n.offset || 0)) * 1000) }) : _('ohne Internet, bis du es wieder erlaubst');

async function access(ids, args) {
	const n = gate();

	if (!n) return;
	try {
		const [r] = await n.call([['wrthog', 'access', Object.assign({ mac: ids.map(WH.macOf).join(',') }, args)]]);

		if (r.error || !r.ok) WH.say(_('Das Gerät hat das abgelehnt.'));
		else { n.svc.access = { can: r.can, now: r.now, list: r.list }; WH.say(args.pause === 'off' ? _('Internet ist wieder an') : args.pause ? _('Internet ist aus') : args.bed === 'off' ? _('Schlafenszeit entfernt') : _('Schlafenszeit gespeichert')); }
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	WH.render();
}

const who = (id) => id.startsWith('u:') ? Array.from(net.clients.values()).filter((c) => WH.tagsOf(c).includes(id)).map((c) => c.id) : [id];

WH.does.pause = (id, how) => access(who(id), { pause: how });
WH.does.bed = (id) => {
	const a = WH.$('#bed-from').value, b = WH.$('#bed-to').value;

	if (!/^\d\d:\d\d$/.test(a) || !/^\d\d:\d\d$/.test(b) || a === b) return WH.say(_('Bitte zwei verschiedene Uhrzeiten angeben.'));
	access(who(id), { bed: `${a}-${b}` });
};
WH.does.nobed = (id) => access(who(id), { bed: 'off' });

const controls = (id, x, off) => {
	const [a, b] = ((x && x.bed) || '21:00-06:30').split('-');

	return h`<div class="btns">${off ? WH.button(_('Internet wieder erlauben'), { act: `pause|${id}|off`, icon: 'check', kind: 'filled' }) : h`${WH.button(_('30 Minuten Pause'), { act: `pause|${id}|30`, icon: 'hourglass_empty' })}${WH.button(_('2 Stunden Pause'), { act: `pause|${id}|120`, icon: 'schedule' })}${WH.button(_('Ausschalten'), { act: `pause|${id}|on`, icon: 'block', kind: 'outlined' })}`}</div>
		<h3 style="margin-top:16px">${_('Schlafenszeit')}</h3><p>${x && x.bed ? _('Jede Nacht von {a} bis {b} ohne Internet', { a, b }) : _('Jede Nacht ohne Internet, zum Beispiel für die Geräte der Kinder')}</p><div class="pair"><label class="field">${_('von')}<input id="bed-from" type="time" value="${a}"></label><label class="field">${_('bis')}<input id="bed-to" type="time" value="${b}"></label></div><div class="btns">${WH.button(_('Speichern'), { act: 'bed|' + id, icon: 'check' })}${x && x.bed ? WH.button(_('Entfernen'), { act: 'nobed|' + id, kind: 'text' }) : ''}</div>`;
};

WH.clientPart({
	id: 'access', order: 7.6,
	html(c) {
		const n = gate(), x = entry(c.id), off = pausedNow().includes(c.id);

		if (!n || !WH.isLive() || (!able(n, 'access') && !x)) return null;
		return h`<h3>${_('Internet')}</h3><div class="panel"><p>${off ? x && x.pause ? until(n, x.pause) : _('Gerade ist Schlafenszeit') : _('Internet ist an. Das Heimnetz bleibt bei einer Pause erreichbar.')}</p>${able(n, 'access') ? controls(c.id, x, off && x && x.pause) : ''}</div>`;
	}
});

// all devices with one of your own tags at once
WH.card({
	page: 'devices', id: 'tagbreak', order: 1.5,
	when: () => { const t = WH.view.tag; return !!(t && t.startsWith('u:') && gate() && able(gate(), 'access') && who(t).length); },
	html: () => { const t = WH.view.tag, l = who(t), off = l.filter((id) => pausedNow().includes(id)); return WH.list([WH.row({ icon: 'schedule', tone: off.length ? 'warn' : 'primary', title: _('Internet für {tag}', { tag: WH.tagName(t) }), sub: !off.length ? _('Pause und Schlafenszeit für alle zusammen') : off.length === 1 ? _('1 Gerät ohne Internet') : _('{n} Geräte ohne Internet', { n: off.length }), more: true, act: 'open|tagbreak|' + t })]); }
});

WH.sheets.tagbreak = (t) => {
	const l = who(t), x = l.map(entry).find((y) => y && y.bed) || null, off = l.some((id) => (entry(id) || {}).pause);

	return { title: _('Internet für {tag}', { tag: WH.tagName(t) }), parts: [{ key: 'c', html: h`<div class="panel">${controls(t, x, off)}</div>` }, { key: 'l', html: h`<h3>${_('Geräte')}</h3>${WH.list(l.map(deviceRow))}` }] };
};

const deviceRow = (id) => {
	const n = gate(), x = entry(id), off = pausedNow().includes(id), c = net.clients.get(id);

	return WH.row({ icon: c ? WH.clientIcon(c) : 'devices_other', tone: off ? 'warn' : null, title: nameOf(id), sub: x && x.pause ? until(n, x.pause) : x && x.bed ? _('Schlafenszeit {t}', { t: x.bed.replace('-', ' – ') }) : _('Internet ist an'), more: !!c, act: c ? 'open|client|' + id : null });
};

WH.sheets.breaks = () => { const n = gate(), l = n ? Object.keys(n.svc.access.list) : []; return { title: _('Internet-Pausen'), parts: [{ key: 'l', html: WH.list(l.map(deviceRow), _('Gerade hat kein Gerät eine Pause.')) }] }; };

// --------------------------------------------------- what goes wrong
// fault -> [how bad, title, what it means, what helps]

const F = {
	memory: ['bad', () => _('Arbeitsspeicher war voll'), () => _('Das System musste ein Programm beenden, um weiterzulaufen.'), () => _('Weniger Dienste oder kürzere Sperrlisten auf diesem Gerät helfen.')],
	loop: ['bad', () => _('Ein Dienst stürzt immer wieder ab'), () => _('OpenWrt hat aufgegeben, ihn neu zu starten.'), () => _('Prüfe seine Einstellungen in LuCI und starte ihn dann neu.')],
	crash: ['warn', () => _('Ein Programm ist abgestürzt'), () => _('Meist startet es von selbst neu.'), () => _('Passiert es öfter, hilft ein Update von OpenWrt oder des Pakets.')],
	kernel: ['bad', () => _('Fehler im Betriebssystem'), () => _('Der Kernel meldet eine schwere Störung.'), () => _('Starte das Gerät neu. Kommt es wieder, melde es mit dem Protokoll im OpenWrt-Forum.')],
	radio: ['warn', () => _('Der WLAN-Chip antwortet zeitweise nicht'), () => _('Das kann kurze Aussetzer im WLAN erklären.'), () => _('Ein Neustart hilft oft. Danach nach einem Update von OpenWrt schauen.')],
	radar: ['warn', () => _('Radar erkannt, Kanal gewechselt'), () => _('Auf diesem 5-GHz-Kanal haben Wetter- und Flugradar Vorrang.'), () => _('Passiert es öfter, nimm Kanal 36 bis 48. Dort gibt es kein Radar.')],
	password: ['warn', () => _('Ein Gerät versucht es mit falschem WLAN-Passwort'), () => _('Oft ist es ein altes Gerät mit einem früheren Passwort.'), () => _('Gib dort das neue Passwort ein oder lösche das WLAN auf dem Gerät.')],
	dhcp: ['bad', () => _('Keine IP-Adressen mehr frei'), () => _('Neue Geräte kommen nicht ins Netz.'), () => _('Vergrößere in LuCI unter DHCP den Bereich oder verkürze die Laufzeit.')],
	dns: ['warn', () => _('Zu viele Namensanfragen auf einmal'), () => _('Internetseiten laden dann verzögert.'), () => _('Oft fragt ein einzelnes Gerät ständig nach. Auch der DNS-Server des Anbieters kann zu langsam sein.')],
	table: ['bad', () => _('Zu viele Verbindungen auf einmal'), () => _('Neue Verbindungen werden abgewiesen.'), () => _('Suche das Gerät mit den meisten Verbindungen, oft ein Tauschprogramm.')],
	space: ['bad', () => _('Kein Speicherplatz mehr frei'), () => _('Einstellungen lassen sich dann nicht mehr sichern.'), () => _('Entferne Pakete, die du nicht brauchst.')],
	flash: ['bad', () => _('Der Flash-Speicher meldet Fehler'), () => _('Der Speicher des Geräts könnte kaputtgehen.'), () => _('Sichere jetzt die Einstellungen in LuCI unter System, Sicherung.')],
	cable: ['warn', () => _('Ein Kabel verliert immer wieder die Verbindung'), () => _('Stecker, Kabel oder das Gerät am anderen Ende sind wackelig.'), () => _('Tausche zuerst das Kabel. Bei Geräten, die sich schlafen legen, ist es normal.')],
	lists: ['warn', () => _('Sperrlisten ließen sich nicht laden'), () => _('Diese Listen fehlen, oder es gilt noch eine ältere Fassung davon.'), () => _('Lade die Listen neu. Scheitert dieselbe immer wieder, gibt es sie wohl nicht mehr: Nimm sie dann in LuCI heraus.')],
	login: ['warn', () => _('Jemand rät das SSH-Passwort'), () => _('Es gab mehrere falsche Anmeldungen.'), () => _('Ist die Adresse aus dem Internet, sperre SSH dort in der Firewall. Ist sie von dir, war es nur ein Tippfehler.')]
};

// a MAC address says nothing, the name does
const about = (w) => /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(w) ? nameOf(WH.idOf(w)) : w;

WH.sheets.fault = (arg) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), f = n && n.svc && (n.svc.faults || []).find((x) => x.id === arg.slice(i + 1)), t = f && F[f.id];

	if (!t) return null;

	const what = (f.what || []).map(about);

	return { title: _('Störung'), parts: [
		{ key: 'h', html: WH.list([WH.row({ icon: 'warning', tone: t[0], title: t[1](), sub: n.label, wrap: true })]) },
		{ key: 's', html: WH.steps([{ tone: t[0], title: _('Was es bedeutet'), text: t[2]() }, { tone: 'good', title: _('Was hilft'), text: t[3]() }]) },
		{ key: 'f', html: WH.facts([[_('Wie oft'), _('{n}-mal im Protokoll', { n: num(f.n) })], f.last && [_('Zuletzt'), Date.parse(f.last) ? WH.when(Date.parse(f.last)) : f.last], what.length && [_('Betrifft'), what.join(', ')]]) },
		{ key: 'n', html: h`<p class="note">${_('Das Protokoll reicht nur bis zum letzten Neustart des Geräts zurück, oft kürzer.')}</p>` }
	] };
};

WH.rules.push(() => {
	const r = [];

	for (const n of nodes()) {
		for (const f of n.svc.faults || []) if (F[f.id]) r.push({ tone: F[f.id][0], icon: 'warning', title: `${n.label}: ${F[f.id][1]()}`, text: [(f.what || []).map(about).slice(0, 3).join(', '), f.n > 1 ? _('{n}-mal', { n: num(f.n) }) : ''].filter(Boolean).join(', ') || F[f.id][2](), act: `open|fault|${n.id}/${f.id}` });
		for (const e of every()) {
			if (e.n !== n || !inUse(e.x) || (n.svc.resume || {})[e.k]) continue;
			if (state(e)[0] === 'bad') r.push({ tone: 'bad', icon: S[e.k][2], title: _('{name} läuft nicht', { name: S[e.k][0] }), text: S[e.k][1](), act: `open|svc|${n.id}/${e.k}` });
			else if (few(e)) r.push({ tone: 'warn', icon: 'shield', title: _('{name} sperrt auffällig wenig', { name: S[e.k][0] }), text: _('Nur {n} Domains aus {m} Listen. Lade sie neu.', { n: num(e.x.blocked), m: e.x.feeds.length }), act: `open|svc|${n.id}/${e.k}` });
			else if (S[e.k][3] === 'block' && age(e) > 14) r.push({ tone: 'warn', icon: 'shield', title: _('Sperrlisten sind {n} Tage alt', { n: Math.round(age(e)) }), text: S[e.k][0], act: `open|svc|${n.id}/${e.k}` });
			else if ((e.x.hosts || []).some((q) => q.bad)) r.push({ tone: 'warn', icon: 'public', title: _('{name} meldet einen Fehler', { name: S[e.k][0] }), text: e.x.hosts.filter((q) => q.bad).map((q) => q.name).join(', '), act: `open|svc|${n.id}/${e.k}` });
		}
	}
	return r;
});

// --------------------------------------------------------- what is missing

const blockers = () => every('block');
const install = (n, pkg) => ({ text: _('So geht es'), icon: 'extension', do: `open|install|${n.id}/${pkg}` });

WH.sheets.install = (arg) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), k = arg.slice(i + 1);

	if (!n || !S[k]) return null;
	return { title: S[k][0], parts: [
		{ key: 'a', html: h`<div class="panel"><p>${S[k][1]()}</p></div>` },
		{ key: 'c', html: h`<div class="panel"><p>${_('Per SSH auf {name} anmelden und diese Zeile einfügen:', { name: n.label })}</p><code class="cmd" id="cmd">${WH.packageCommand(n, `${k} luci-app-${k}`)}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd', icon: 'content_copy' })}</div></div>` },
		{ key: 'n', html: h`<p class="note">${k === 'sqm' ? _('Trage danach in LuCI unter Netzwerk, SQM etwa 90 % deiner gemessenen Geschwindigkeit ein und schalte es ein.') : _('Schalte es danach in LuCI unter Dienste ein und wähle eine Liste. Fang klein an, große Listen brauchen viel Arbeitsspeicher.')}</p>` }
	] };
};

WH.advice.push((i) => {
	const l = [], n = nodes().find((x) => WH.isRouter(x));

	if (!n) return l;
	if (!blockers().length) l.push({ id: 'adblock', rank: 5, icon: 'shield', title: _('Werbung im ganzen Netz sperren'), text: _('Ein Werbeblocker auf dem Router schützt auch Fernseher und Handys'), why: [{ tone: 'warn', title: _('Kein Werbeblocker'), text: _('Auf {name} läuft keiner', { name: n.label }) }], effect: _('Weniger Werbung und Schnüffelei auf jedem Gerät, ohne dort etwas einzurichten.'), care: _('Manche Seite lädt dann nicht richtig. Dafür gibt es eine Pause-Taste. Läuft bei dir schon Pi-hole oder AdGuard auf einem anderen Gerät, brauchst du das nicht.'), act: install(n, 'adblock') });

	// does the line answer slowly as soon as it is busy?
	const L = st.get('w/l'), D = st.get('w/d'), U = st.get('w/u');

	if (L && D && U && !every('net').some((e) => (e.k === 'sqm' || e.k === 'qosify') && inUse(e.x))) {
		const from = Math.max(0, i - 1500), max = (a) => { let m = 0; for (let k = from; k <= i; k++) if (a[k] > m) m = a[k]; return m; }, md = max(D), mu = max(U), calm = [], full = [];

		for (let k = from; k <= i; k++) {
			if (L[k] == null) continue;
			if (md > 5 && D[k] > md * 0.7 || mu > 2 && U[k] > mu * 0.7) full.push(L[k]);
			else if (D[k] < md * 0.1 && U[k] < mu * 0.1) calm.push(L[k]);
		}

		const mid = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)], a = calm.length > 20 ? mid(calm) : null, b = full.length > 8 ? mid(full) : null;

		if (a != null && b != null && b > a + 40 && b > a * 2) l.push({ id: 'sqm', rank: 3, icon: 'speed', title: _('Ruckler bei voller Leitung vermeiden'), text: _('Antwortzeit steigt von {a} auf {b}, sobald viel geladen wird', { a: WH.ms(a), b: WH.ms(b) }), why: [{ tone: 'good', title: _('Leitung frei'), text: WH.ms(a) }, { tone: 'bad', title: _('Leitung voll'), text: WH.ms(b) }], effect: _('Videoanrufe und Spiele bleiben flüssig, auch wenn jemand etwas Großes lädt.'), care: _('Das kostet etwa 10 % Tempo und Rechenleistung auf dem Router.'), act: install(n, 'sqm') });
	}
	return l;
});

})();
