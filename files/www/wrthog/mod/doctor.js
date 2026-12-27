// SPDX-License-Identifier: Apache-2.0
//
// Module "doctor": the best channels for all own access points together. The
// devices look around at night and work out the plan by themselves (see
// /usr/share/wrthog/channels.uc), here a person reads it and decides how much
// they may do alone.

'use strict';

(() => {

const { h, _, net, num } = WH;

WH.module({
	id: 'doctor',
	icon: 'wifi_channel',
	title: () => 'Channel Doctor',
	about: () => _('Sucht nachts die besten Kanäle für alle Access Points zusammen'),
	needs: ['wrthog.channels'],
	suits: (n) => WH.isAp(n),
	pkg: 'wrthogd',
	missing: () => _('Zusatzdienst fehlt oder ist zu alt'),
	every: 20,
	ask: () => [['wrthog', 'channels']],
	read(n, [r]) { if (!r.error && r.mode !== 'none') n.doc = r; }
});

const nodes = () => WH.sortedNodes().filter((n) => n.online && n.doc);
const may = (n) => n.has('wrthog.doctor') && n.may('wrthog', 'doctor');
const same = (f) => { const l = nodes().map(f); return l.every((x) => x === l[0]) ? l[0] : null; };
const mode = () => same((n) => n.doc.mode);
const all = () => [].concat(...nodes().map((n) => Object.keys(n.doc.radios).map((dev) => Object.assign({ n, dev }, n.doc.radios[dev]))));
const plans = () => all().filter((r) => !r.skip && r.to !== r.ch);
const log = () => [].concat(...nodes().map((n) => n.doc.log.map((e) => Object.assign({ n }, e)))).sort((a, b) => b.at - a.at);
const day = (n, at) => { const d = new Date((at + (n.offset || 0)) * 1000); return `${d.toLocaleDateString(WH.code, { weekday: 'short', day: 'numeric', month: 'numeric' })} ${WH.clock(d)}`; };
const title = (r) => `${r.n.label}, ${WH.bandName(r.band)}`;

const MODES = [['off', () => _('Aus')], ['suggest', () => _('Vorschlagen')], ['night', () => _('Nachts selbst')]];
const TEXT = {
	off: () => _('Niemand sucht nach besseren Kanälen.'),
	suggest: () => _('Die Access Points hören sich nachts um. Umgestellt wird nur, was du antippst.'),
	night: () => _('Die Access Points hören sich nachts um und stellen selbst um, wenn es sich zwei Nächte lang deutlich lohnt. Wird es dadurch voller, kommt der alte Kanal zurück.')
};
const WHY = {
	off: () => _('ausgeschaltet'),
	link: () => _('trägt die Funkverbindung zu einem anderen Gerät und bleibt deshalb, wie er ist'),
	wide: () => _('zu breit eingestellt. Bei 2,4 GHz geht es nur mit 20 MHz, bei 5 GHz bis 80 MHz'),
	'new': () => _('Wi-Fi 7 kann der Channel Doctor noch nicht umstellen'),
	blind: () => _('dieses Gerät lässt sich nicht umstellen')
};

let busy = false;

function verdict() {
	const p = plans(), looked = all().some((r) => r.looked), wait = nodes().some((n) => n.doc.looking) || busy;

	if (wait) return ['primary', 'hourglass_empty', _('Hört sich um …'), _('Das dauert je Access Point einige Sekunden.')];
	if (mode() === 'off') return ['off', 'wifi_channel', _('Ausgeschaltet'), TEXT.off()];
	if (!looked) return ['primary', 'radar', _('Noch nicht umgehört'), _('Heute Nacht ab {t}, oder jetzt gleich.', { t: same((n) => n.doc.night) || nodes()[0].doc.night })];
	if (!p.length) return ['good', 'check', _('Die Kanäle passen'), _('Gerade gibt es keine deutlich bessere Verteilung.')];
	return ['warn', 'wifi_channel', p.length === 1 ? _('1 Kanal ginge besser') : _('{n} Kanäle gingen besser', { n: num(p.length) }), mode() === 'night' ? _('Wrthog stellt nachts um, wenn es dabei bleibt.') : _('Tippe auf einen Vorschlag, um ihn anzusehen.')];
}

const planRow = (r) => WH.row({ icon: 'wifi_channel', tone: 'primary', title: title(r), sub: _('Kanal {a} → {b}', { a: r.ch, b: r.to }), more: true, act: `open|doctorradio|${r.n.id}/${r.dev}` });

WH.card({
	page: 'wifi', tab: 'channels', id: 'doctor', order: 5, wide: true,
	when: () => nodes().length > 0,
	html() {
		const [tone, icon, head, sub] = verdict(), m = mode(), able = nodes().some(may);

		return h`${WH.head('Channel Doctor')}${WH.list([WH.row({ icon, tone, title: head, sub, wrap: true, more: true, act: 'open|doctor' })].concat(m === 'off' ? [] : plans().map(planRow)))}${able ? h`<div style="margin-top:12px">${WH.segments(MODES.map(([k, t]) => [k, t()]), m, 'doctormode')}</div><p class="note">${m ? TEXT[m]() : _('Die Geräte sind verschieden eingestellt. Wähle, was für alle gelten soll.')}</p>` : nodes().some((n) => WH.canAllow(n, 'config')) ? WH.allow(nodes(), 'config', _('Umstellen darf Wrthog noch nicht. Dazu braucht es dein Ja.')) : h`<p class="note">${_('Umstellen kann Wrthog nur mit dem Recht, Einstellungen zu ändern. Das vergibst du bei der Installation auf {name}.', { name: nodes().map((n) => n.label).join(', ') })}</p>`}`;
	}
});

const logRow = (e) => WH.row({
	icon: e.why === 'back' ? 'history' : e.ok ? 'check' : 'error', tone: !e.ok ? 'bad' : e.why === 'back' ? 'warn' : 'good', wrap: true, title: `${e.n.label}, ${WH.bandName(e.band)}: ${_('Kanal {a} → {b}', { a: e.a, b: e.b })}`,
	sub: [day(e.n, e.at), !e.ok ? _('hat nicht geklappt, nächster Versuch frühestens nach einer Woche') : e.why === 'back' ? _('zurück, weil es voller wurde ({a} statt {b} der Funkzeit belegt)', { a: WH.pct(e.after), b: WH.pct(e.before) }) : e.after != null && e.before != null ? _('Funkzeit belegt: vorher {a}, danach {b}', { a: WH.pct(e.before), b: WH.pct(e.after) }) : _('ob es geholfen hat, zeigt sich nach einem Tag')].join(', ')
});

WH.sheets.doctor = () => {
	const l = all(), m = mode(), night = same((n) => n.doc.night), changes = log().slice(0, 12), able = nodes().some(may), wait = nodes().some((n) => n.doc.looking) || busy, [, , head, sub] = verdict();

	return { title: 'Channel Doctor', parts: [
		{ key: 'now', html: h`<p class="lead-text"><b>${head}</b><br>${sub}</p>` },
		{ key: 'radios', html: WH.list(l.map((r) => WH.row({ icon: r.skip ? 'block' : r.to !== r.ch ? 'wifi_channel' : r.looked ? 'check' : 'radar', tone: r.skip ? 'off' : r.to !== r.ch ? 'warn' : r.looked ? 'good' : 'primary', wrap: true, title: title(r), sub: r.skip ? `${_('Kanal {ch}', { ch: r.ch })}, ${(WHY[r.skip] || WHY.blind)()}` : r.to !== r.ch ? _('Kanal {a} → {b}', { a: r.ch, b: r.to }) : `${_('Kanal {ch}', { ch: r.ch })}, ${r.looked ? _('passt') : _('noch nicht umgehört')}`, more: !r.skip, act: r.skip ? null : `open|doctorradio|${r.n.id}/${r.dev}` }))) },
		able && m !== 'off' ? { key: 'look', html: h`<div class="btns">${WH.button(wait ? _('Hört sich um …') : _('Jetzt umhören'), { act: 'doctorlook', icon: wait ? 'hourglass_empty' : 'radar', kind: 'outlined', off: wait })}</div><p class="note">${_('Beim Umhören stockt das WLAN eines Access Points für einige Sekunden. Es kommt immer nur einer dran.')}</p>` } : null,
		able && m !== 'off' ? { key: 'time', html: h`<div class="panel"><label class="field">${_('Nachts ab')}<input type="time" data-change="doctornight" value="${night || '02:30'}"></label></div>` } : null,
		changes.length ? { key: 'log', html: h`<h3>${_('Verlauf')}</h3>${WH.list(changes.map(logRow))}` } : null,
		{ key: 'note', html: h`<p class="note">${_('Kanäle mit Radarprüfung nimmt der Channel Doctor nie von selbst, dort wäre der Funk für mindestens eine Minute still. Bei 5 GHz gibt es deshalb in Europa kaum Auswahl. Der Verlauf beginnt nach einem Neustart des Geräts von vorn.')}</p>` }
	] };
};

WH.sheets.doctorradio = (arg) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), dev = arg.slice(i + 1), r = n && n.doc && n.doc.radios[dev];

	if (!r) return null;

	const v = n.doc.votes[dev], move = r.to !== r.ch, better = r.now > 0 ? Math.round((1 - r.best / r.now) * 100) : 0;

	return { title: `${n.label}, ${WH.bandName(r.band)}`, parts: [
		{ key: 'facts', html: WH.facts([[_('Kanal jetzt'), r.ch], move && [_('Besser wäre'), r.to], [_('WLANs in der Nähe auf diesem Kanal'), num(r.others)], r.looked && [_('Umgehört'), day(n, r.looked)], [_('Geplant zusammen mit'), r.radios === 1 ? _('keinem anderen Gerät') : r.radios === 2 ? _('1 weiteren Access Point') : _('{n} weiteren Access Points', { n: num(r.radios - 1) })]]) },
		move ? { key: 'why', html: h`<p class="note">${_('In diesem Plan stören sich alle Access Points und Nachbarn zusammen rechnerisch um {p} weniger.', { p: WH.pct(better) })}${n.doc.mode === 'night' && v ? ' ' + (v.n >= n.doc.nights ? _('Der Vorschlag steht fest.') : _('Umgestellt wird, wenn die nächste Nacht dasselbe ergibt.')) : ''}</p>` } : { key: 'ok', html: h`<p class="note">${r.looked ? _('Dieser Kanal passt im gemeinsamen Plan am besten.') : _('Dieses Gerät hat sich noch nicht umgehört.')}</p>` },
		move && n.active.some((m) => m.id === 'config') ? { key: 'do', html: h`<div class="btns">${WH.button(_('Kanal {ch} einstellen …', { ch: r.to }), { act: `doctorapply|${n.id}|${dev}|${r.to}`, icon: 'tune', kind: 'filled' })}</div>` } : null,
		{ key: 'back', html: h`<div class="btns">${WH.button(_('Alle Access Points'), { act: 'open|doctor', icon: 'arrow_back', kind: 'text' })}</div>` }
	] };
};

WH.does.doctorapply = (id, dev, ch) => WH.tune(id, dev, { channel: +ch });

async function tell(args, said) {
	let good = 0, bad = [];

	for (const n of nodes().filter(may)) {
		try {
			const [r] = await n.call([['wrthog', 'doctor', args]]);

			if (r.ok) { n.doc = r; good++; } else bad.push(n.label);
		} catch (e) { bad.push(n.label); }
	}
	WH.say(bad.length ? _('{names} hat nicht geantwortet.', { names: bad.join(', ') }) : said);
	WH.render();
	return good;
}

WH.does.doctormode = (m) => { if (m !== mode()) return tell({ mode: m }, _('Gespeichert')); };
WH.inputs.doctornight = (v) => { if (/^\d\d:\d\d$/.test(v)) tell({ night: v }, _('Gespeichert')); };

// one after the other, so that there is always a Wi-Fi to change to
WH.does.doctorlook = async () => {
	if (busy) return;
	busy = true;
	WH.render();
	for (const n of nodes().filter(may)) {
		try {
			let [r] = await n.call([['wrthog', 'doctor', { look: true }]]);

			for (let k = 0; k < 40 && r.looking; k++) {
				await WH.sleep(WH.doctorPause || 2000);
				try { [r] = await n.call([['wrthog', 'channels']]); } catch (e) { /* this very Wi-Fi may stall for a moment */ }
			}
			if (r.radios) n.doc = r;
		} catch (e) { /* the next one */ }
		WH.render();
	}
	// with the news of all, everybody plans once more
	for (const n of nodes().filter(may)) try { const [r] = await n.call([['wrthog', 'doctor', { mode: n.doc.mode }]]); if (r.ok) n.doc = r; } catch (e) { /* later */ }
	busy = false;
	WH.render();
};

})();
