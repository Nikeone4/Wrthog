// SPDX-License-Identifier: Apache-2.0
//
// Module "update": one button brings Wrthog up to date on all devices, one
// after the other, or on a single one that you choose. Every device loads and checks the new version by itself and
// returns to the old one if the new one does not start. The device that shows
// this page comes last.

'use strict';

(() => {

const { h, _, net } = WH;

WH.module({
	id: 'update',
	icon: 'sync',
	title: () => _('Updates'),
	about: () => _('Wrthog auf allen Geräten per Knopf aktualisieren'),
	needs: ['wrthog.release'],
	pkg: 'wrthogd',
	missing: () => _('Zusatzdienst fehlt oder ist zu alt'),
	every: 120,
	ask: () => [['wrthog', 'release']],
	read(n, [r]) { if (!r.error) n.rel = r; }
});

const newer = (a, b) => { const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const nodes = () => WH.sortedNodes().filter((n) => n.online && n.helper);
const has = (n) => (n.rel && n.rel.installed) || n.helper.version;
// the newest that anybody knows of, here or at the source
const newest = () => nodes().reduce((v, n) => [n.rel && n.rel.newest, has(n)].reduce((a, b) => b && newer(b, a) ? b : a, v), '0');
const old = () => { const v = newest(); return nodes().filter((n) => newer(v, has(n))); };
const able = (n) => n.has('wrthog.update') && !!n.rel && n.rel.may && n.may('wrthog', 'update');

let run = null, looking = false;     // run: { to, list: [{ id, name, tone, text }], over }

const LINE = 'https://raw.githubusercontent.com/Nikeone4/Wrthog/package', line = () => `wget -O /tmp/wrthog.sh ${LINE}/install.sh && sh /tmp/wrthog.sh ${LINE} ${WH.code === 'de' ? 'de' : 'en'}`;
const byHand = (l) => h`<div class="panel"><h3>${_('Einmal von Hand')}</h3><p>${_('{names}: Hier ist der Update-Knopf noch nicht erlaubt. Melde dich per SSH an, füge diese Zeile ein und sage bei der Frage nach Updates Ja.', { names: l.map((n) => n.label).join(', ') })}</p><code class="cmd" id="cmd-up">${line()}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd-up', icon: 'content_copy' })}</div></div>`;

WH.card({
	page: 'setup', tab: 'updates', id: 'updates', order: 15,
	when: () => nodes().length > 0,
	html() {
		const v = newest(), o = old(), l = nodes(), checked = Math.max(0, ...l.map((n) => (n.rel && n.rel.checked) || 0)), at = net.entry.offset || 0;

		return h`${WH.head(_('Updates'))}${WH.list([WH.row({ icon: 'sync', tone: run && !run.over ? 'primary' : o.length ? 'warn' : 'good', wrap: true, more: true, act: 'open|updates',
			title: run && !run.over ? _('Update läuft …') : o.length ? _('Wrthog {v} ist da', { v }) : _('Alle Geräte haben Wrthog {v}', { v }),
			sub: o.length ? _('für {names}', { names: o.map((n) => n.label).join(', ') }) : checked ? _('zuletzt nachgesehen {t}', { t: WH.when((checked + at) * 1000) }) : _('noch nicht nachgesehen') })])}`;
	}
});

WH.sheets.updates = () => {
	const v = newest(), o = old(), ready = o.filter(able), hand = nodes().filter((n) => !able(n)), busy = run && !run.over, bad = nodes().some((n) => n.rel && n.rel.bad);

	return { title: _('Updates'), parts: [
		run ? { key: 'run', html: h`<h3>${run.over ? _('Ergebnis') : _('Update auf {v}', { v: run.to })}</h3>${WH.steps(run.list.map((x) => ({ tone: x.tone, title: x.name, text: x.text })))}${busy ? h`<p class="note">${_('Lass diese Seite offen, bis alle fertig sind. Das WLAN läuft dabei weiter.')}</p>` : ''}` }
			: null,
		busy ? null : { key: 'list', html: h`${run ? h`<h3>${_('Alle Geräte')}</h3>` : ''}${WH.list(nodes().map((n) => WH.row({ icon: newer(v, has(n)) ? 'sync' : 'check', tone: newer(v, has(n)) ? 'warn' : 'good', title: n.label, sub: newer(v, has(n)) ? _('{a}, neu ist {b}', { a: has(n), b: v }) : _('{v}, aktuell', { v: has(n) }), more: ready.includes(n), act: ready.includes(n) ? 'open|update|' + n.id : null })))}${ready.length > 1 ? h`<p class="note">${_('Tippe auf ein Gerät, um nur dieses zu aktualisieren.')}</p>` : ''}` },
		busy ? null : { key: 'do', html: h`<div class="btns">${ready.length ? WH.button(ready.length === 1 ? _('{name} aktualisieren', { name: ready[0].label }) : _('Alle {n} aktualisieren', { n: ready.length }), { act: 'updateall', icon: 'sync', kind: 'filled' }) : ''}${WH.button(looking ? _('Einen Moment …') : _('Nach Updates suchen'), { act: 'lookup', icon: 'travel_explore', off: looking || !net.entry.has('wrthog.release'), kind: ready.length ? 'outlined' : 'filled' })}</div>${bad ? h`<p class="note">${_('GitHub war beim letzten Versuch nicht erreichbar.')}</p>` : ''}` },
		busy || !hand.some((n) => WH.canAllow(n, 'update')) ? null : { key: 'allow', html: WH.allow(hand, 'update', _('Auf diesen Geräten ist der Update-Knopf noch nicht erlaubt.')) },
		busy || hand.every((n) => WH.canAllow(n, 'update')) ? null : { key: 'hand', html: byHand(hand.filter((n) => !WH.canAllow(n, 'update'))) },
		{ key: 'note', html: h`<p class="note">${_('Neue Versionen kommen von GitHub. Jedes Gerät prüft sie und kehrt zur alten zurück, falls die neue nicht startet. Namen, Tags und Passwort bleiben.')}</p>` }
	] };
};

// a single device, for example to try a new version on one access point first
WH.sheets.update = (id) => {
	const n = WH.node(id), v = newest();

	if (!n || !n.helper) return null;

	const can = newer(v, has(n)) && able(n) && !(run && !run.over), router = n.helper.router;

	return { title: n.label, parts: [
		{ key: 'facts', html: WH.facts([[_('Installiert'), has(n)], [_('Neu'), v]]) },
		can ? { key: 'do', html: h`${router && old().length > 1 ? h`<div class="panel"><p>${_('Das ist der Router. Aktualisiere ihn am besten zuletzt, wenn die anderen Geräte gut laufen.')}</p></div>` : ''}<div class="btns">${WH.button(_('{name} aktualisieren', { name: n.label }), { act: 'updateone|' + n.id, icon: 'sync', kind: 'filled' })}</div><p class="note">${_('Die anderen Geräte behalten ihre Version. Verschiedene Versionen arbeiten zusammen, Neues gibt es aber nur auf aktualisierten Geräten.')}</p>` } : { key: 'ok', html: h`<p class="note">${newer(v, has(n)) ? _('Hier ist der Update-Knopf nicht erlaubt.') : _('Dieses Gerät ist aktuell.')}</p>` },
		{ key: 'back', html: h`<div class="btns">${WH.button(_('Alle Geräte'), { act: 'open|updates', icon: 'arrow_back', kind: 'text' })}</div>` }
	] };
};

WH.does.lookup = async () => {
	if (looking) return;
	looking = true;
	WH.render();
	try {
		const [r] = await net.entry.call([['wrthog', 'release', { fresh: true }]]);

		if (!r.error) net.entry.rel = r;
		WH.say(r.error || r.bad ? _('GitHub ist gerade nicht erreichbar.') : old().length ? _('Wrthog {v} ist da', { v: newest() }) : _('Alles aktuell'));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	looking = false;
	WH.render();
};

// one device: start it, then ask until it says that it is done
async function one(n, x) {
	const set = (tone, text) => { x.tone = tone; x.text = text; WH.render(); }, [r] = await n.call([['wrthog', 'update', { lang: WH.code }]]);

	if (r.error === 'current') { n.rel = r; set('good', _('war schon aktuell')); return true; }
	if (!r.ok) { set('bad', r.error === 'unreachable' ? _('GitHub ist von hier nicht erreichbar.') : _('Das Gerät hat das abgelehnt.')); return false; }
	set('wait', _('lädt und prüft …'));

	const target = r.newest, end = Date.now() + 300000;

	while (Date.now() < end) {
		await WH.sleep(WH.updatePause || 3000);

		let q;

		// silence is normal while the helper starts again
		try { [q] = await n.call([['wrthog', 'release']]); } catch (e) { q = { error: 1 }; }
		if (q.error) { set('wait', _('startet neu …')); continue; }

		const p = q.progress || {};

		if (p.state === 'failed') { n.rel = q; set('bad', p.why === 'timeout' ? _('Das Update ist hängen geblieben.') : p.why || _('Das hat nicht geklappt.')); return false; }
		if (p.state === 'done' && !newer(target, q.installed)) {
			n.rel = q;
			if (n !== net.entry) { try { if (!await n.connect()) await WH.join(n); } catch (e) { /* the next round will tell */ } }
			set('good', _('{v} läuft', { v: q.installed }));
			return true;
		}
	}
	set('bad', _('Das Gerät hat sich nicht zurückgemeldet. Sieh dort im Systemprotokoll nach.'));
	return false;
}

WH.does.updateall = () => start(old().filter(able));
WH.does.updateone = (id) => { const l = old().filter((n) => n.id === id && able(n)); if (l.length) WH.open('updates'); return start(l); };

async function start(nodes) {
	if (run && !run.over) return;

	const l = nodes.slice().sort((a, b) => (a === net.entry ? 1 : 0) - (b === net.entry ? 1 : 0));

	if (!l.length) return;
	run = { to: newest(), over: false, list: l.map((n) => ({ id: n.id, name: n.label, tone: 'wait', text: _('wartet') })) };
	WH.render();

	let good = true;

	for (let i = 0; i < l.length; i++) {
		if (!good) { run.list[i].tone = 'warn'; run.list[i].text = _('nicht begonnen, weil das Gerät davor nicht geklappt hat'); continue; }
		try { good = await one(l[i], run.list[i]); } catch (e) { good = false; run.list[i].tone = 'bad'; run.list[i].text = _('Das Gerät antwortet nicht.'); }
	}
	run.over = true;
	WH.render();
	if (good && l.includes(net.entry) && WH.transport === WH.live) { await WH.sleep(2500); location.replace(location.pathname + '?v=' + net.entry.rel.installed + '#setup'); }
}

WH.advice.push(() => {
	const o = old(), v = newest();

	if (!o.length || (run && !run.over)) return [];
	return [{ id: 'update/' + v, rank: 4, icon: 'sync', title: _('Wrthog {v} ist da', { v }), text: _('für {names}', { names: o.map((n) => n.label).join(', ') }), why: o.map((n) => ({ tone: 'warn', title: n.label, text: _('hat noch {v}', { v: has(n) }) })), effect: _('Neue Funktionen und behobene Fehler auf allen Geräten.'), care: _('Je Gerät dauert es etwa eine Minute. Das WLAN läuft weiter.'), act: { text: _('Zum Update'), icon: 'sync', do: 'open|updates' } }];
});

})();
