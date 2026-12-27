// SPDX-License-Identifier: Apache-2.0
//
// Module "advise": what could be better, why, and the values for it. Nothing
// is changed here: a recommendation opens the normal settings with the values
// filled in. Afterwards the airtime before and after is compared.
//
// Own recommendations: WH.advice.push((i) => [{ id, icon, title, text,
//   why: [{ tone, title, text }], change: [[what, old, new]], effect, care,
//   act: { text, do, icon } }])

'use strict';

(() => {

const { h, _, net, num } = WH, st = net.store, MINUTE = 60e3, HOUR = 60 * MINUTE;

WH.advice = [];

// ----------------------------------------------------- the other networks

const around = new Map(Object.entries(WH.keep('around') || {}));     // radio -> { t, list: [{ b, s, ch, w, n }] }
let looking = null;

const able = (n) => n && n.online && n.active.some((m) => m.id === 'config');
const canLook = (n) => able(n) && n.has('iwinfo.scan');
const seen = (key) => { const x = around.get(key); return x && Date.now() - x.t < 7 * 24 * HOUR ? x : null; };

const widthOf = (x) => {
	const v = x.vht_operation && x.vht_operation.channel_width, t = x.ht_operation && x.ht_operation.channel_width;

	return v >= 80 ? 80 : t > 20 || t === 2040 ? 40 : 20;
};

WH.does.around = async (id, dev) => {
	const n = WH.node(id), r = n && n.radios[dev];

	if (!r || looking) return;
	looking = r.key;
	WH.render();
	try {
		const [x] = await n.call([['iwinfo', 'scan', { device: dev }]]), own = new Set(), heard = {};

		if (x.error || !Array.isArray(x.results)) throw new Error('scan');
		for (const m of net.nodes.values()) for (const k of Object.keys(m.radios)) own.add(WH.idOf(m.radios[k].bssid || ''));

		const list = x.results.filter((y) => y.channel && !own.has(WH.idOf(y.bssid || '')) && (r.band === 2) === (y.channel < 15)).map((y) => ({ b: WH.idOf(y.bssid || ''), s: y.signal, ch: y.channel, w: widthOf(y), n: y.ssid || '' }));

		// how loud the other own access points are here
		for (const m of net.nodes.values()) for (const k of Object.keys(m.radios)) { const y = x.results.find((z) => WH.idOf(z.bssid || '') === WH.idOf(m.radios[k].bssid || '-')); if (y) heard[m.id] = Math.max(heard[m.id] || -99, y.signal); }
		around.set(r.key, { t: Date.now(), list, heard, total: x.results.length });
		WH.keep('around', Object.fromEntries(around));
		WH.say(!x.results.length ? _('Dieser Funk hat nichts gehört. Vielleicht kann er im Betrieb nicht suchen.') : list.length === 1 ? _('1 fremdes WLAN gefunden') : _('{n} fremde WLANs gefunden', { n: list.length }));
	} catch (e) { WH.say(_('Die Prüfung hat nicht geklappt.')); }
	looking = null;
	WH.render();
};

// ------------------------------------------------------- how busy will it be
// The part of a channel that others cover, weighted with how loud they are.

const block = (band, ch, w) => {
	if (band === 2) return w >= 40 ? (ch <= 7 ? [ch * 5 - 10, ch * 5 + 30] : [ch * 5 - 30, ch * 5 + 10]) : [ch * 5 - 10, ch * 5 + 10];

	const base = ch >= 149 ? 149 : ch >= 100 ? 100 : 36, step = w / 5, lo = (base + Math.floor((ch - base) / step) * step) * 5 - 10;

	return [lo, lo + w];
};
const cover = (a, b) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) / Math.min(a[1] - a[0], b[1] - b[0]);
const loud = (s) => Math.max(0.05, Math.min(1, (s + 95) / 45));

const mine = (n, r) => { const l = []; for (const m of net.nodes.values()) if (m !== n && !(n.uplink || m.uplink)) for (const k of Object.keys(m.radios)) { const x = m.radios[k]; if (x.band === r.band && !l.some((y) => y.m === m && y.x.ch === x.ch)) l.push({ m, x }); } return l; };

// not heard at all while others were: far away
const near = (x, m) => !x || !x.total ? 0.8 : x.heard && x.heard[m.id] ? loud(x.heard[m.id]) : 0.1;

function cost(n, r, ch, w) {
	const me = block(r.band, ch, w), x = seen(r.key);
	let c = 0;

	for (const o of mine(n, r)) c += near(x, o.m) * cover(me, block(r.band, o.x.ch, o.x.width || 20));
	for (const o of (x && x.list) || []) c += loud(o.s) * cover(me, block(r.band, o.ch, o.w));
	return c;
}

// the usual choices: without overlap at 2.4 GHz, without the long radar check
// of the weather channels at 5 GHz
const choices = (r) => r.band === 2 ? [1, 6, 11] : r.band === 5 ? [36, 52, 100] : [];
const best = (n, r, w) => choices(r).filter((c) => cover(block(r.band, c, w), block(r.band, r.ch, w)) < 1 || c === r.ch).map((ch) => ({ ch, c: cost(n, r, ch, w) + (r.band === 5 && ch > 48 ? 0.3 : 0) })).sort((a, b) => a.c - b.c)[0];

const first = (n) => { const l = []; for (const k of Object.keys(n.radios)) { const r = n.radios[k]; if (!l.some((x) => x.r.band === r.band && x.r.ch === r.ch)) l.push({ dev: k, r }); } return l; };
const users = (n, band, i) => WH.online(i).filter((c) => { const w = WH.where(c, i), r = w && !w.includes('/#') && WH.radio(w); return r && r.band === band && w.startsWith(n.id + '/'); });
const others = (n, r, ch) => { const x = seen(r.key), l = ((x && x.list) || []).filter((o) => cover(block(r.band, ch, 20), block(r.band, o.ch, o.w)) > 0.3); return { n: l.length, top: l.length ? Math.max(...l.map((o) => o.s)) : null }; };
const sharing = (n, r, ch) => mine(n, r).filter((o) => cover(block(r.band, ch, 20), block(r.band, o.x.ch, o.x.width || 20)) > 0.3).map((o) => o.m.label);
const othersText = (o) => !o.n ? _('kein fremdes WLAN') : (o.n === 1 ? _('1 fremdes WLAN') : _('{n} fremde WLANs', { n: o.n })) + ', ' + _('das lauteste mit {s}', { s: WH.dbm(o.top) });

// the mean of the last hour; a few minutes are not enough for advice
const steady = (key, i) => {
	const a = st.get(key) || [], from = st.T[i] - HOUR, k = a.findIndex((x, j) => x != null && st.T[j] >= from);

	return k >= 0 && st.T[i] - st.T[k] >= 10 * MINUTE ? WH.lately(key, i, HOUR) : null;
};

// channel and width
WH.advice.push((i) => {
	const l = [];

	for (const n of WH.sortedNodes()) {
		if (!n.online || n.uplink) continue;
		for (const { dev, r } of first(n)) {
			if (!r.ch || !choices(r).length) continue;

			const w = r.width || 20, wide = r.band === 2 && w >= 40, busy = steady('r/' + r.key, i), who = users(n, r.band, i).length, twin = mine(n, r).filter((o) => cover(block(r.band, r.ch, w), block(r.band, o.x.ch, o.x.width || 20)) > 0.5).map((o) => o.m.label);
			const x = seen(r.key), b = best(n, r, wide ? 20 : w), now = cost(n, r, r.ch, w), id = `${n.id}/${dev}`, band = WH.bandName(r.band), why = [];

			if (busy != null) why.push({ tone: busy > 70 ? 'bad' : busy > 50 ? 'warn' : 'good', title: _('Kanal {ch}, letzte Stunde', { ch: r.ch }), text: _('{p} der Funkzeit belegt', { p: WH.pct(busy) }) + (who > 1 && busy > 50 ? ', ' + _('das bremst {n} Geräte', { n: who }) : '') });
			if (twin.length) why.push({ tone: 'warn', title: _('Geteilter Kanal'), text: _('{name} sendet auf demselben Kanal, beide müssen sich abwechseln', { name: twin.join(', ') }) });
			if (wide) why.push({ tone: 'warn', title: _('40 MHz im 2,4-GHz-Band'), text: _('Das belegt zwei Drittel des Bandes und fängt mehr Störungen ein') });

			const move = b && b.ch !== r.ch && now - b.c > 0.35 && b.c < now * 0.7, want = {}, change = [];

			if (move) { want.channel = b.ch; change.push([_('Kanal'), r.ch, b.ch]); }
			if (wide) { want.width = 20; change.push([_('Breite'), w + ' MHz', '20 MHz']); }

			// moving only makes sense if it hurts, or if two own devices collide
			const reason = busy > 55 || twin.length > 0 && (busy == null || busy > 35);

			if (x && (wide || move && reason)) {
				choices(r).forEach((ch) => { const o = others(n, r, ch), s = sharing(n, r, ch); if (ch === r.ch || move && ch === b.ch) why.push({ tone: ch === r.ch ? 'warn' : 'good', title: _('Kanal {ch}', { ch }), text: othersText(o) + (s.length ? '. ' + _('Auch {name}', { name: s.join(', ') }) + (ch !== r.ch ? ', ' + _('unterm Strich trotzdem leerer') : '') : '') }); });
				l.push({ id: 'radio/' + id, rank: 1, icon: 'wifi_channel', title: move ? _('{name}: Kanal {ch} bei {band} nehmen', { name: n.label, ch: b.ch, band }) : _('{name}: 2,4 GHz auf 20 MHz stellen', { name: n.label }), text: busy != null ? _('{p} der Funkzeit belegt', { p: WH.pct(busy) }) + (twin.length ? ', ' + _('geteilt mit {name}', { name: twin.join(', ') }) : '') : _('weniger Störungen, meist stabiler'), why, change, effect: _('Geräte warten seltener aufeinander. Wrthog misst danach nach, ob es geholfen hat.'), node: n, dev, want });
			} else if (!x && wide && !reason) {
				l.push({ id: 'radio/' + id, rank: 3, icon: 'wifi_channel', title: _('{name}: 2,4 GHz auf 20 MHz stellen', { name: n.label }), text: _('weniger Störungen, meist stabiler'), why, change, effect: _('Geräte warten seltener aufeinander. Wrthog misst danach nach, ob es geholfen hat.'), node: n, dev, want });
			} else if (!x && reason) {
				const free = r.band === 2 ? choices(r).filter((ch) => !mine(n, r).some((o) => cover(block(2, ch, 20), block(2, o.x.ch, o.x.width || 20)) > 0) && cover(block(2, ch, 20), block(2, r.ch, w)) === 0) : [];

				if (free.length) why.push({ tone: 'good', title: _('Kanal {ch}', { ch: free[0] }), text: _('nutzt keiner deiner Access Points') });
				if (canLook(n)) l.push({ id: 'look/' + id, rank: 2, icon: 'radar', title: _('{name}: Umgebung bei {band} prüfen', { name: n.label, band }), text: busy != null ? _('{p} der Funkzeit belegt', { p: WH.pct(busy) }) + (free.length ? '. ' + _('Kanal {ch} nutzt keiner deiner Access Points', { ch: free[0] }) : '') : why.length ? why[0].text : '', why, effect: _('Wrthog sieht dann, welche fremden WLANs stören, und nennt dir den besten Kanal.'), care: _('Der Funk hört dafür kurz auf andere Kanäle. Geräte an diesem Band können ein paar Sekunden stocken.'), act: { text: _('Umgebung prüfen'), icon: 'radar', do: `around|${n.id}|${dev}` } });
				else if (wide || free.length) { if (free.length && reason) { want.channel = free[0]; change.unshift([_('Kanal'), r.ch, free[0]]); } l.push({ id: 'radio/' + id, rank: 2, icon: 'wifi_channel', title: want.channel ? _('{name}: Kanal {ch} bei {band} ausprobieren', { name: n.label, ch: want.channel, band }) : _('{name}: 2,4 GHz auf 20 MHz stellen', { name: n.label }), text: busy != null ? _('{p} der Funkzeit belegt', { p: WH.pct(busy) }) : _('weniger Störungen, meist stabiler'), why, change, effect: _('Geräte warten seltener aufeinander. Wrthog misst danach nach, ob es geholfen hat.'), care: want.channel ? _('Ob dort fremde WLANs stören, ist nicht geprüft.') : null, node: n, dev, want }); }
			}
		}
	}
	return l;
});

// devices that could use 5 GHz but stay at 2.4 GHz, because it is louder
WH.advice.push((i) => {
	const l = [];

	for (const n of WH.sortedNodes()) {
		if (!n.online) continue;

		const r = first(n), two = r.find((x) => x.r.band === 2), five = r.find((x) => x.r.band === 5);

		if (!two || !five || two.r.power == null || five.r.power == null || two.r.power < five.r.power - 6 || two.r.power < 12) continue;

		const stuck = users(n, 2, i).filter((c) => Object.keys(c.hear).some((k) => c.hear[k] >= -67 && k.startsWith(n.id + '/') && (WH.radio(k) || {}).band === 5));

		if (stuck.length < 3) continue;

		const to = Math.max(8, Math.min(two.r.power - 3, five.r.power - 7));

		l.push({ id: 'power/' + n.id, rank: 3, icon: 'signal_cellular_alt', title: _('{name}: 2,4 GHz leiser stellen', { name: n.label }), text: _('{n} Geräte bleiben dort, obwohl 5 GHz gut ankommt', { n: stuck.length }), why: [{ tone: 'warn', title: _('Hängen bei 2,4 GHz'), text: stuck.slice(0, 5).map(WH.clientName).join(', ') }, { tone: 'warn', title: _('Sendeleistung'), text: _('2,4 GHz mit {a}, 5 GHz mit {b}', { a: num(two.r.power) + ' dBm', b: num(five.r.power) + ' dBm' }) }], change: [[_('Sendeleistung'), num(two.r.power) + ' dBm', num(to) + ' dBm']], effect: _('5 GHz sieht für Geräte attraktiver aus. Dort ist meist mehr Platz und mehr Tempo.'), care: _('Am Rand der Wohnung reicht 2,4 GHz danach etwas weniger weit.'), node: n, dev: two.dev, want: { power: to } });
	}
	return l;
});

// a camera or a plug that sends a lot to the internet
WH.advice.push(() => {
	const l = [];

	if (!WH.sentBy || !WH.contentOf()) return l;
	for (const c of net.clients.values()) {
		const g = WH.groupOf(c), x = ['camera', 'home', 'house', 'energy'].includes(g) && WH.sentBy(c.id);

		if (!x || x.hours < 6 || x.u / x.hours * 24 < 2e9) continue;
		l.push({ id: 'sends/' + c.id, rank: 4, icon: WH.clientIcon(c), title: _('{name} sendet viel ins Internet', { name: WH.clientName(c) }), text: _('{v} in {n} Stunden, vor allem an {to}', { v: WH.volume(x.u), n: x.hours, to: x.top }), why: [{ tone: 'warn', title: _('Gesendet'), text: _('{v} in {n} Stunden', { v: WH.volume(x.u), n: x.hours }) }, { tone: 'warn', title: _('Wohin'), text: x.top }], effect: _('Weniger Last auf der Leitung und mehr Privatsphäre, falls das nicht so gedacht ist.'), care: _('Eine Cloud-Aufnahme braucht das. Schau in der App des Geräts nach, ob du sie nutzt.'), act: { text: _('Gerät ansehen'), icon: WH.clientIcon(c), do: 'open|client|' + c.id } });
	}
	return l;
});

// everything in one network
WH.advice.push((i) => {
	const nets = WH.nets ? WH.nets() : [], on = WH.online(i), things = on.filter((c) => ['camera', 'home', 'house', 'energy'].includes(WH.groupOf(c)));

	if (nets.length !== 1 || things.length < 6) return [];
	return [{ id: 'split', rank: 6, icon: 'lan', title: _('Smart Home vom Heimnetz trennen'), text: _('{n} Geräte teilen sich ein Netz mit euren Handys und Computern', { n: things.length }), why: [{ tone: 'warn', title: _('Alles in einem Netz'), text: _('Eine unsichere Steckdose oder Kamera erreicht dort auch Computer und Datenspeicher') }, { tone: 'good', title: _('Üblich'), text: _('ein eigenes WLAN mit eigenem VLAN für solche Geräte') }], effect: _('Ein geknacktes Gerät kommt nicht mehr an den Rest.'), care: _('Das ist ein Umbau: Die Geräte müssen einmal neu ins WLAN. Home Assistant braucht eine Firewall-Regel, um sie zu erreichen. Wrthog kann Netze bisher nur anzeigen, einrichten musst du sie in LuCI.') }];
});

// ------------------------------------------------------------------- lists

const hushed = () => { const l = WH.keep('hush') || {}; return (id) => l[id] > Date.now(); };

WH.advised = (all) => {
	const i = WH.i(), hush = hushed(), l = [];

	for (const f of WH.advice) try { l.push(...(f(i) || [])); } catch (e) { console.warn('wrthog advice', e); }
	return l.filter((x) => all || !hush(x.id)).sort((a, b) => (a.rank || 5) - (b.rank || 5));
};

const row = (x) => WH.row({ icon: x.icon, tone: 'primary', title: x.title, sub: x.text, wrap: true, more: true, act: 'open|advice|' + x.id });

// for the list on the first page
WH.better = () => {
	if (!WH.isLive()) return { rows: [] };

	const l = WH.advised();

	return { rows: results().map(resultRow).concat(l.slice(0, 3).map(row)), button: l.length > 3 ? WH.button(_('Alle {n} Empfehlungen', { n: l.length }), { act: 'open|advices', kind: 'text' }) : '' };
};

WH.sheets.advices = () => {
	const l = WH.advised(), away = WH.advised(true).length - l.length;

	return { title: _('Empfehlungen'), parts: [{ key: 'l', html: WH.list(l.map(row), _('Gerade gibt es nichts zu verbessern.')) }, away ? { key: 'a', html: h`<div class="btns">${WH.button(_('{n} ausgeblendete wieder zeigen', { n: away }), { act: 'unhush', kind: 'text' })}</div>` } : null] };
};

WH.sheets.advice = (id) => {
	const x = WH.advised(true).find((y) => y.id === id);

	if (!x) {
		// after a look around, the same radio may have a better recommendation
		const next = id.startsWith('look/') && WH.advised(true).find((y) => y.id === id.replace('look/', 'radio/')), done = seen(id.slice(5));

		if (next) return WH.sheets.advice(next.id);
		return { title: _('Empfehlung'), parts: [{ key: 'ok', html: WH.list([WH.row({ icon: 'check', tone: 'good', title: id.startsWith('look/') ? _('Der jetzige Kanal ist schon die beste Wahl') : _('Erledigt'), sub: id.startsWith('look/') ? _('Die anderen Kanäle wären nicht spürbar leerer.') : _('Hier gibt es nichts mehr zu verbessern.'), wrap: true })]) }, id.startsWith('look/') && done ? { key: 'map', html: channelMap(id.slice(5)) } : null] };
	}

	const may = x.node ? able(x.node) : true, busy = looking && x.id === 'look/' + looking;

	return {
		title: _('Empfehlung'),
		parts: [
			{ key: 'head', html: WH.list([WH.row({ icon: x.icon, tone: 'primary', title: x.title, sub: x.text, wrap: true })]) },
			x.change && x.change.length ? { key: 'change', html: h`<div class="panel"><h3>${_('Vorschlag')}</h3><p>${x.change.map(([k, a, b]) => h`${k}: ${a} → <b>${b}</b><br>`)}</p></div>` } : null,
			{ key: 'why', html: h`<h3>${_('Warum?')}</h3>${WH.steps(x.why)}` },
			{ key: 'gain', html: WH.list([WH.row({ icon: 'check', tone: 'good', title: _('Was es bringt'), sub: x.effect, wrap: true }), x.care ? WH.row({ icon: 'info', tone: 'warn', title: _('Zu beachten'), sub: x.care, wrap: true }) : ''].filter(Boolean)) },
			{ key: 'do', html: h`<div class="btns">${busy ? WH.button(_('Prüfung läuft …'), { act: 'none', icon: 'hourglass_empty', off: true }) : x.act ? WH.button(x.act.text, { act: x.act.do, icon: x.act.icon, kind: 'filled' }) : x.node && may ? WH.button(_('Werte ansehen und übernehmen'), { act: 'advised|' + x.id, icon: 'tune', kind: 'filled' }) : ''}${WH.button(_('Einen Monat ausblenden'), { act: 'hush|' + x.id, kind: 'text' })}</div>${x.node && !may ? WH.canAllow(x.node, 'config') ? WH.allow([x.node], 'config', _('Übernehmen darf Wrthog das noch nicht. Dazu braucht es dein Ja.')) : h`<p class="note">${_('Übernehmen kann Wrthog das nur mit dem Recht, Funkeinstellungen zu ändern. Das vergibst du bei der Installation auf {name}.', { name: x.node.label })}</p>` : ''}` },
			x.dev && seen(`${x.node.id}/${x.dev}`) ? { key: 'map', html: channelMap(`${x.node.id}/${x.dev}`) } : null
		]
	};
};

WH.does.advised = (id) => { const x = WH.advised(true).find((y) => y.id === id); if (x) WH.tune(x.node.id, x.dev, x.want); };
WH.does.hush = (id) => {
	const l = WH.keep('hush') || {};

	l[id] = Date.now() + 30 * 24 * HOUR;
	WH.keep('hush', l);
	WH.close();
	WH.say(_('Ausgeblendet'), () => { delete l[id]; WH.keep('hush', l); WH.render(); });
};
WH.does.unhush = () => { WH.keep('hush', null); WH.render(); };

// what is on the air, channel by channel
function channelMap(key) {
	const r = WH.radio(key), x = seen(key), n = WH.node(key.split('/')[0]);

	if (!r || !x) return '';

	const l = choices(r).concat(choices(r).includes(r.ch) ? [] : [r.ch]).sort((a, b) => a - b).map((ch) => ({ ch, c: cost(n, r, ch, r.band === 2 ? 20 : r.width || 80), o: others(n, r, ch), own: sharing(n, r, ch) })), top = Math.max(1, ...l.map((y) => y.c));

	return h`<h3>${_('So voll ist es rundherum')}</h3>${WH.list(l.map((y) => WH.row({ title: _('Kanal {ch}', { ch: y.ch }) + (y.ch === r.ch ? ', ' + _('jetzt') : ''), sub: othersText(y.o) + (y.own.length ? '. ' + _('Auch {name}', { name: y.own.join(', ') }) : ''), bar: y.c / top * 100, barColor: y.ch === r.ch ? 'var(--up)' : 'var(--down)', wrap: true })))}<p class="note">${_('Geprüft {t}. Länger heißt voller.', { t: WH.when(x.t) })}</p>`;
}

WH.nodePart({
	id: 'around', order: 26,
	html(n) {
		if (!canLook(n)) return null;

		const l = first(n).filter((x) => choices(x.r).length);

		return l.length ? h`<div><h3>${_('Fremde WLANs')}</h3>${WH.list(l.map(({ dev, r }) => { const x = seen(r.key); return WH.row({ icon: 'radar', tone: x ? 'primary' : 'off', title: WH.bandName(r.band), sub: looking === r.key ? _('Prüfung läuft …') : x ? (x.list.length === 1 ? _('1 fremdes WLAN gefunden') : _('{n} fremde WLANs gefunden', { n: x.list.length })) + ', ' + WH.when(x.t) : _('noch nicht geprüft'), more: true, act: `open|around|${n.id}/${dev}` }); }))}</div>` : null;
	}
});

WH.sheets.around = (key) => {
	const r = WH.radio(key), n = WH.node(key.split('/')[0]), x = seen(key);

	if (!r) return null;
	return {
		title: `${n.label}, ${WH.bandName(r.band)}`,
		parts: [
			x ? { key: 'map', html: channelMap(key) } : null,
			{ key: 'do', html: h`<p class="note">${_('Der Funk hört dafür kurz auf andere Kanäle. Geräte an diesem Band können ein paar Sekunden stocken.')}</p><div class="btns">${WH.button(looking === key ? _('Prüfung läuft …') : x ? _('Noch einmal prüfen') : _('Umgebung prüfen'), { act: `around|${key.split('/').join('|')}`, icon: 'radar', off: !!looking, kind: x ? 'tonal' : 'filled' })}</div>` },
			x && x.list.length ? { key: 'l', html: h`<h3>${_('Gefunden')}</h3>${WH.list(x.list.slice().sort((a, b) => b.s - a.s).slice(0, 20).map((o) => WH.row({ title: o.n || _('ohne Namen'), sub: _('Kanal {ch}', { ch: o.ch }) + `, ${o.w} MHz`, bar: loud(o.s) * 100, end: WH.dbm(o.s) })))}` } : null
		]
	};
};

// ------------------------------------------------------------ did it help?

const trials = () => (WH.keep('trials') || []).filter((x) => Date.now() - x.t < 48 * HOUR);
const mean = (key, a, b) => { const l = st.get(key) || []; let s = 0, n = 0; for (let i = Math.max(0, st.index(a)); i <= st.index(b); i++) if (l[i] != null && st.T[i] >= a) { s += l[i]; n++; } return n > 4 ? s / n : null; };

// called by the settings after a change was confirmed
WH.tried = (t) => { WH.keep('trials', trials().filter((x) => x.key !== t.key).concat(Object.assign({ t: Date.now(), before: mean('r/' + t.key, Date.now() - 2 * HOUR, Date.now() - MINUTE) }, t)).slice(-6)); };

function results() {
	return trials().map((x) => ({ x, r: WH.radio(x.key), after: mean('r/' + x.key, x.t + 3 * MINUTE, Date.now()) })).filter((y) => y.r && y.x.before != null && !y.x.old_gone);
}

const waited = (x) => Date.now() - x.t > 30 * MINUTE;
const resultRow = ({ x, r, after }) => {
	const n = WH.node(x.key.split('/')[0]), d = after == null ? 0 : after - x.before, done = after != null && waited(x);

	return WH.row({ icon: done ? 'science' : 'hourglass_empty', tone: !done ? 'primary' : d < -5 ? 'good' : d > 5 ? 'warn' : 'off', title: !done ? _('Änderung an {name} wird gemessen', { name: n.label }) : d < -5 ? _('Änderung an {name} hat geholfen', { name: n.label }) : d > 5 ? _('Änderung an {name} hat es verschlechtert', { name: n.label }) : _('Änderung an {name} macht kaum einen Unterschied', { name: n.label }), sub: `${WH.bandName(r.band)}: ` + (done ? _('Funkzeit vorher {a}, nachher {b}', { a: WH.pct(x.before), b: WH.pct(after) }) : _('Vergleich nach 30 Minuten')), wrap: true, more: true, act: 'open|trial|' + x.key });
};

WH.sheets.trial = (key) => {
	const y = results().find((z) => z.x.key === key);

	if (!y) return null;

	const n = WH.node(key.split('/')[0]), dev = key.slice(key.indexOf('/') + 1);

	return {
		title: _('Hat es geholfen?'),
		parts: [
			{ key: 'r', html: WH.list([resultRow(y)]) },
			{ key: 'f', html: WH.facts([[_('Vorher'), WH.pct(y.x.before)], [_('Nachher'), y.after == null ? '–' : WH.pct(y.after)], [_('Geändert'), WH.when(y.x.t)], [_('Was'), y.x.what]]) },
			{ key: 'c', html: h`<div class="panel">${WH.chart('trial', { h: 120, min: 0, max: 100, ticks: [0, 50, 100], unit: '%', label: _('Belegte Funkzeit'), series: [{ name: _('belegt'), key: 'r/' + key, color: 'var(--down)', fill: true }], bands: () => [[y.x.t - 3e4, y.x.t + 3e4]] })}<div class="legend"><span>${_('Belegte Funkzeit in Prozent')}</span></div></div><p class="note">${_('Verglichen werden die zwei Stunden davor mit der Zeit danach. Abends ist es oft voller als nachts, urteile deshalb erst nach einem Tag.')}</p>` },
			{ key: 'b', html: h`<div class="btns">${WH.button(_('Behalten'), { act: 'keeptrial|' + key, icon: 'check', kind: 'filled' })}${able(n) ? WH.button(_('Alte Werte ansehen'), { act: `untrial|${n.id}|${dev}`, icon: 'undo', kind: 'outlined' }) : ''}</div>` }
		]
	};
};

WH.does.keeptrial = (key) => { WH.keep('trials', trials().filter((x) => x.key !== key)); WH.close(); };
WH.does.untrial = (id, dev) => { const x = trials().find((y) => y.key === `${id}/${dev}`); if (x) WH.tune(id, dev, x.from); };
WH.does.none = () => 0;

WH.module({
	id: 'advise',
	icon: 'radar',
	title: () => _('Umgebung prüfen'),
	about: () => _('Fremde WLANs suchen, damit Empfehlungen den besten Kanal kennen'),
	needs: ['iwinfo.scan'],
	suits: (n) => WH.isAp(n),
	right: 'config',
	missing: () => _('nur Lesen erlaubt'),
	pkg: 'wrthogd',
	how: () => _('Führe die Installation auf dem Gerät noch einmal aus und erlaube dabei Änderungen:')
});

})();
