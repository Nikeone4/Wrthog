// SPDX-License-Identifier: Apache-2.0
//
// Module "content": what the internet is used for, by kind, service and
// device. The router's netifyd recognises the services, wrthogd adds them up.
// Off until somebody switches it on during the installation.

'use strict';

(() => {

const { h, raw, _, net, num } = WH;

let data = null, from = null, asked = 0;

// kind -> [name, symbol, colour]. The colour stays with the kind. What has
// none is drawn in grey, all together.
const KINDS = {
	video: [() => _('Video'), 'movie', 1], social: [() => _('Soziale Medien'), 'group', 2], chat: [() => _('Nachrichten und Anrufe'), 'forum', 3], games: [() => _('Spiele'), 'stadia_controller', 4],
	music: [() => _('Musik'), 'music_note', 5], cloud: [() => _('Cloud'), 'cloud', 6], updates: [() => _('Updates und Apps'), 'system_update_alt', 7], web: [() => _('Internetseiten'), 'language', 8],
	ai: [() => _('KI'), 'smart_toy', 0], home: [() => _('Smart Home'), 'home_iot_device', 0], ads: [() => _('Werbung und Messung'), 'campaign', 0], net: [() => _('Technik'), 'lan', 0], other: [() => _('Nicht erkannt'), 'more_horiz', 0]
};

// netifyd has its own words for services that our list does not know
const WORDS = [[/stream|video|tv|movie/, 'video'], [/music|audio|radio/, 'music'], [/social|forum/, 'social'], [/messag|voip|mail|communic|confer/, 'chat'], [/gam/, 'games'], [/advert|track|analyt|market/, 'ads'], [/update|software|app-store|os-/, 'updates'], [/cloud|storage|backup|file|business|develop|remote/, 'cloud'], [/iot|smart|device/, 'home'], [/cdn|hosting|infra|network|vpn|proxy|dns/, 'net']];
const kindOf = (name) => { const k = name === '*' ? 'other' : (data.kinds || {})[name] || 'web'; return KINDS[k] ? k : (WORDS.find((x) => x[0].test(k)) || [0, 'web'])[1]; };
const colorOf = (k) => KINDS[k][2] ? `var(--n${KINDS[k][2]})` : 'var(--n0)';
const nice = (name) => name === '*' ? _('Nicht erkannt') : name;
const hours = () => Math.max(1, Math.min(24, Math.ceil(WH.view.range)));

WH.contentOf = () => data && data.on ? data : null;

// switched off: what is on the screen would never change again
WH.on('parts', (n) => { if (from === n && !n.helper.caps.content) data = null; });

const take = (n, r) => { if (!r.error) { data = Object.assign(r, { stamp: Date.now() }); from = n; } };

WH.module({
	id: 'content',
	icon: 'travel_explore',
	title: () => _('Inhaltsanalyse'),
	about: () => _('Wofür das Internet genutzt wird, nach Art, Dienst und Gerät'),
	needs: ['wrthog.content'],
	when: (n) => !!(n.helper && n.helper.caps && n.helper.caps.netifyd && n.helper.caps.content),
	suits: (n) => WH.isRouter(n),
	missing: () => _('nicht eingeschaltet'),
	pkg: 'wrthogd',
	how: () => _('Führe die Installation auf dem Router noch einmal aus und sage bei der Frage nach der Inhaltsanalyse Ja. Ist netifyd schon da, geht es auch hier in Wrthog unter „Profile und Funktionen“.'),
	every: 12,

	ask: () => [['wrthog', 'content', { hours: hours() }]],
	read(n, [r]) { take(n, r); }
});

// another time range is asked for at once, not with the next round
function fresh() {
	if (!data || !from || data.hours === hours() || Date.now() - asked < 4000) return;
	asked = Date.now();
	from.call([['wrthog', 'content', { hours: hours() }]]).then(([r]) => { take(from, r); WH.render(); }).catch(() => 0);
}

// ------------------------------------------------------------------- sums

let memo = {};

function sums() {
	fresh();
	if (memo.stamp === data.stamp) return memo;

	const names = new Map(), kinds = new Map(), devices = new Map();
	let all = 0;

	for (const mac of Object.keys(data.use || {})) {
		const id = WH.idOf(mac);

		for (const name of Object.keys(data.use[mac])) {
			const [d, u] = data.use[mac][name], k = kindOf(name), e = names.get(name) || { name, kind: k, d: 0, u: 0, by: [] };

			e.d += d; e.u += u; e.by.push({ id, d, u, sum: d + u });
			names.set(name, e);
			kinds.set(k, (kinds.get(k) || 0) + d + u);
			devices.set(id, (devices.get(id) || 0) + d + u);
			all += d + u;
		}
	}

	const list = Array.from(names.values());

	list.forEach((e) => { e.sum = e.d + e.u; e.by.sort((a, b) => b.sum - a.sum); });
	list.sort((a, b) => (a.name === '*') - (b.name === '*') || b.sum - a.sum);
	return (memo = { stamp: data.stamp, all, list, devices, kinds: Array.from(kinds).sort((a, b) => (a[0] === 'other') - (b[0] === 'other') || b[1] - a[1]) });
}

const person = (id) => { const c = net.clients.get(id), k = WH.known && WH.known.get(id); return c ? WH.clientName(c) : WH.labelOf(id).name || (k && k.name) || WH.macOf(id); };
const personRow = (x, top) => { const c = net.clients.get(x.id); return WH.row({ icon: c ? WH.clientIcon(c) : 'devices_other', title: person(x.id), sub: `${_('geladen')} ${WH.volume(x.d)}, ${_('gesendet')} ${WH.volume(x.u)}`, bar: x.sum / top * 100, end: WH.volume(x.sum), act: c ? 'open|client|' + x.id : null }); };
const serviceRow = (e, top, sum) => WH.row({ icon: KINDS[e.kind][1], title: nice(e.name), bar: (sum == null ? e.sum : sum) / top * 100, end: WH.volume(sum == null ? e.sum : sum), act: e.name === '*' ? null : 'open|service|' + e.name });

// ---------------------------------------------------------------- pictures

// bars per hour, stacked by kind in a fixed order; or a single service
WH.special.contenthours = (el) => {
	const only = el.dataset.only, w = el.clientWidth, H = 150, n = data ? data.hours : 0, off = net.nodes.size && from ? from.offset || 0 : 0;

	if (!w || !n) return;

	const last = Math.floor((Date.now() / 1000 - off) / 3600), order = Object.keys(KINDS).filter((k) => KINDS[k][2]).concat('rest'), rows = [];
	let max = 1;

	for (let i = 0; i < n; i++) {
		const hour = last - n + 1 + i, x = (data.by || {})[hour] || {}, p = {};
		let sum = 0;

		for (const name of Object.keys(x)) {
			if (only && name !== only) continue;

			const k = kindOf(name), key = KINDS[k][2] && !only ? k : only ? kindOf(only) : 'rest';

			p[key] = (p[key] || 0) + x[name];
			sum += x[name];
		}
		rows.push({ hour, p, sum });
		max = Math.max(max, sum);
	}

	const step = (w - 60) / n, bar = Math.min(28, step - 2), base = H - 20, Y = (v) => v / max * (H - 34);
	let g = '';

	for (const f of [0, 0.5, 1]) g += `<line class="grid" x1="0" x2="${w - 60}" y1="${base - Y(max * f)}" y2="${base - Y(max * f)}"/><text x="${w - 54}" y="${H - 16 - Y(max * f)}">${f ? WH.esc(WH.volume(max * f)) : '0'}</text>`;
	rows.forEach((r, i) => {
		const px = i * step + (step - bar) / 2, at = new Date(r.hour * 3600e3).getHours(), keys = only ? Object.keys(r.p) : order.filter((k) => r.p[k]);
		let y = base;

		keys.forEach((k, j) => {
			const t = Y(r.p[k]), up = j === keys.length - 1, gap = j && t > 3 ? 1.5 : 0, q = up ? Math.min(4, bar / 2, t) : 0, fill = k === 'rest' ? 'var(--n0)' : colorOf(k);

			if (t < 0.4) return;
			g += `<path d="M${px} ${y - gap}V${y - t + q}q0 -${q} ${q} -${q}h${bar - 2 * q}q${q} 0 ${q} ${q}V${y - gap}Z" fill="${fill}"/>`;
			y -= t;
		});
		g += `<rect x="${i * step}" y="0" width="${step}" height="${base}" fill="transparent"><title>${WH.esc(`${at}:00, ${WH.volume(r.sum)}` + (only ? '' : '\n' + keys.slice().sort((a, b) => r.p[b] - r.p[a]).slice(0, 4).map((k) => `${k === 'rest' ? _('Übriges') : KINDS[k][0]()} ${WH.volume(r.p[k])}`).join('\n')))}</title></rect>`;
		if (n > 12 ? at % 6 === 0 : n > 3 ? at % 2 === 0 : true) g += `<text x="${i * step + step / 2}" y="${H - 3}" text-anchor="middle">${at}:00</text>`;
	});
	el.innerHTML = `<svg width="${w}" height="${H}" role="img" aria-label="${WH.esc(_('Datenmenge je Stunde'))}">${g}</svg>`;
};

const picture = (only) => h`<div class="chart" data-draw="contenthours" data-only="${only || ''}" data-rev="${data.stamp}" style="height:150px;margin-top:12px"></div>`;
const period = () => data.hours === 1 ? _('letzte Stunde') : _('letzte {n} Stunden', { n: data.hours });

// ------------------------------------------------------------------- cards

const ready = () => !!WH.contentOf() && sums().all > 0;

WH.card({
	page: 'traffic', id: 'content', order: 12, wide: true,
	when: ready,
	html() {
		const s = sums(), shown = s.kinds.filter((x) => KINDS[x[0]][2]), rest = s.kinds.some((x) => !KINDS[x[0]][2]);

		return h`${WH.head(_('Wofür wird das Internet genutzt?'), WH.button(_('Datenschutz'), { act: 'open|privacy', kind: 'text' }))}<div class="panel"><h3>${WH.volume(s.all)}</h3><p>${period()}</p>${picture()}<div class="legend">${Object.keys(KINDS).filter((k) => shown.some((x) => x[0] === k)).map((k) => h`<span><i style="background:${raw(colorOf(k))}"></i>${KINDS[k][0]()}</span>`)}${rest ? h`<span><i style="background:var(--n0)"></i>${_('Übriges')}</span>` : ''}</div></div>`;
	}
});

WH.card({
	page: 'traffic', id: 'contentkinds', order: 13,
	when: ready,
	html: () => { const s = sums(), top = Math.max(...s.kinds.map((x) => x[1])); return h`${WH.head(_('Nach Art'))}${WH.list(s.kinds.map(([k, v]) => WH.row({ icon: KINDS[k][1], title: KINDS[k][0](), bar: v / top * 100, barColor: colorOf(k), end: h`${WH.volume(v)}<span>${v / s.all < 0.01 ? _('unter 1 %') : WH.pct(v / s.all * 100)}</span>`, act: k === 'other' ? null : 'open|kind|' + k })))}`; }
});

WH.card({
	page: 'traffic', id: 'services', order: 14,
	when: ready,
	html: () => { const l = sums().list.filter((e) => e.name !== '*').slice(0, 10); return l.length ? h`${WH.head(_('Dienste'))}${WH.list(l.map((e) => serviceRow(e, l[0].sum)))}` : ''; }
});

// switched on, but nothing there yet or netifyd is gone
WH.card({
	page: 'traffic', id: 'contentwait', order: 12,
	when: () => !!data && (!data.on || !sums().all),
	html: () => h`${WH.head(_('Inhaltsanalyse'))}${WH.list([data.on
		? WH.row({ icon: 'hourglass_empty', tone: 'primary', title: _('Die Messung läuft an …'), sub: _('Gezählt werden nur Verbindungen, die seit dem Einschalten begonnen haben.'), wrap: true })
		: WH.row({ icon: 'warning', tone: 'warn', title: _('netifyd antwortet nicht'), sub: data.brakes > 3 ? _('Der Arbeitsspeicher wurde mehrmals knapp. Wrthog hat es deshalb angehalten.') : _('Starte es auf dem Router neu: {cmd}', { cmd: '/etc/init.d/netifyd restart' }), wrap: true })])}`
});

// ------------------------------------------------------------------ sheets

WH.sheets.kind = (k) => {
	if (!WH.contentOf() || !KINDS[k]) return null;

	const l = sums().list.filter((e) => e.kind === k), by = new Map();

	l.forEach((e) => e.by.forEach((x) => { const y = by.get(x.id) || { id: x.id, d: 0, u: 0, sum: 0 }; y.d += x.d; y.u += x.u; y.sum += x.sum; by.set(x.id, y); }));

	const who = Array.from(by.values()).sort((a, b) => b.sum - a.sum);

	return {
		title: KINDS[k][0](),
		parts: [
			{ key: 'sum', html: WH.facts([[_('Datenmenge'), WH.volume(l.reduce((a, e) => a + e.sum, 0))], [_('Zeitraum'), period()]]) },
			{ key: 'what', html: h`<h3>${_('Dienste')}</h3>${WH.list(l.slice(0, 15).map((e) => serviceRow(e, l[0].sum)))}` },
			{ key: 'who', html: h`<h3>${_('Geräte')}</h3>${WH.list(who.slice(0, 15).map((x) => personRow(x, who[0].sum)))}` }
		]
	};
};

WH.sheets.service = (name) => {
	const e = WH.contentOf() && sums().list.find((x) => x.name === name);

	if (!e) return WH.contentOf() ? { title: nice(name), parts: [{ key: 'none', html: WH.list([], _('In diesem Zeitraum nicht genutzt.')) }] } : null;
	return {
		title: nice(e.name),
		parts: [
			{ key: 'sum', html: WH.facts([[_('Art'), KINDS[e.kind][0]()], [_('Zeitraum'), period()], [_('geladen'), WH.volume(e.d)], [_('gesendet'), WH.volume(e.u)]]) },
			{ key: 'when', html: h`<div class="panel">${picture(e.name)}</div>` },
			{ key: 'who', html: h`<h3>${_('Geräte')}</h3>${WH.list(e.by.slice(0, 20).map((x) => personRow(x, e.by[0].sum)))}` }
		]
	};
};

WH.clientPart({
	id: 'content', order: 6.9,
	html(c) {
		if (!WH.contentOf()) return null;
		if ((data.skip || []).includes(c.id)) return h`<h3>${_('Was das Gerät macht')}</h3><div class="panel"><p>${_('Dieses Gerät wird nicht ausgewertet.')}</p><div class="btns">${WH.button(_('Wieder auswerten'), { act: `lookaway|${c.id}|0`, icon: 'visibility' })}</div></div>`;

		const l = sums().list.map((e) => ({ e, x: e.by.find((y) => y.id === c.id) })).filter((y) => y.x).sort((a, b) => (a.e.name === '*') - (b.e.name === '*') || b.x.sum - a.x.sum);

		if (!l.length) return null;

		const top = Math.max(...l.map((y) => y.x.sum));

		return h`<h3>${_('Was das Gerät macht')}</h3>${WH.list(l.slice(0, 8).map((y) => serviceRow(y.e, top, y.x.sum)))}<div class="btns">${WH.button(_('Nicht mehr auswerten'), { act: `lookaway|${c.id}|1`, icon: 'visibility_off', kind: 'outlined' })}</div>`;
	}
});

WH.sheets.privacy = () => ({
	title: _('Datenschutz'),
	parts: [
		{ key: 'what', html: WH.steps([
			{ tone: 'good', title: _('Nur Dienste, keine Inhalte'), text: _('Wrthog sieht „YouTube“, aber nicht das Video. Die Verschlüsselung bleibt unberührt.') },
			{ tone: 'good', title: _('Nur im Arbeitsspeicher'), text: _('Nach 24 Stunden wird gelöscht. Adressen einzelner Seiten werden nie gespeichert.') },
			{ tone: 'good', title: _('Heikles bleibt unbenannt'), text: _('Gesundheit, Partnersuche, Erotik, Religion und Politik zählen nur als „nicht erkannt“, soweit netifyd sie einordnet.') },
			{ tone: 'good', title: _('Gäste bleiben außen vor'), text: _('Netze mit „Gast“ oder „Guest“ im Namen werden nicht ausgewertet.') },
			{ tone: 'warn', title: _('Sag allen Bescheid'), text: _('Wer dein Netz mitbenutzt, sollte davon wissen. Einzelne Geräte nimmst du auf ihrer Seite aus.') }
		]) },
		data && data.mem ? { key: 'mem', html: WH.facts([[_('Speicher von netifyd'), `${num(data.mem)} MB`], [_('Neustarts wegen Speichermangel'), num(data.brakes || 0)]]) } : null,
		{ key: 'wipe', html: h`<div class="btns">${WH.button(_('Alles löschen'), { act: 'forgetall', icon: 'delete', kind: 'outlined' })}</div>` },
		{ key: 'limits', html: h`<p class="note">${_('Erkannt wird am Servernamen und am Muster der Verbindung. Ein VPN, verschlüsselte Servernamen oder gemeinsam genutzte Server lassen Dienste als „nicht erkannt“ erscheinen.')}</p>` }
	]
});

const again = async () => { const [r] = await from.call([['wrthog', 'content', { hours: hours() }]]); take(from, r); WH.render(); };

WH.does.forgetall = async () => {
	try { const [r] = await from.call([['wrthog', 'forget']]); await again(); WH.say(r.error ? _('Das Gerät hat das abgelehnt.') : _('Alles gelöscht')); } catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
};
WH.does.lookaway = async (id, on) => {
	try { const [r] = await from.call([['wrthog', 'forget', { mac: WH.macOf(id), skip: on === '1' }]]); await again(); WH.say(r.error ? _('Das Gerät hat das abgelehnt.') : on === '1' ? _('Wird nicht mehr ausgewertet, bisherige Daten sind gelöscht') : _('Wird wieder ausgewertet')); } catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
};

// what one device sent to the internet: for the recommendations
WH.sentBy = (id) => {
	if (!WH.contentOf()) return null;

	const l = sums().list.map((e) => ({ name: e.name, x: e.by.find((y) => y.id === id) })).filter((y) => y.x).sort((a, b) => b.x.u - a.x.u);

	return l.length ? { u: l.reduce((a, y) => a + y.x.u, 0), top: nice(l[0].name), hours: data.hours } : null;
};

})();
