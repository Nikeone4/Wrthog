// SPDX-License-Identifier: Apache-2.0
//
// Module "parts": which profile does a device have, what does it do and what
// can it not do, with the reason. wrthogd decides that, here it is put into
// words, and a tap switches a part on or off.

'use strict';

(() => {

const { h, _, net, num } = WH;

const ROLE = { router: ['router', () => _('Router')], ap: ['wifi_tethering', () => _('Access Point oder Switch')], server: ['dns', () => _('Server')] };

// name -> [symbol, title, what it does, what happens when it goes off]
const PART = {
	ui: ['devices', () => _('Oberfläche'), () => _('Wrthog lässt sich direkt auf diesem Gerät öffnen')],
	access: ['schedule', () => _('Internet-Pausen'), () => _('Geräten das Internet für eine Weile oder nachts abschalten'), () => _('Laufende Pausen und Schlafenszeiten enden sofort. Beim Einschalten gelten sie wieder.')],
	firewall: ['shield', () => _('Firewall und Routing'), () => _('Wer darf wohin, Freigaben von außen, Routen, abgewiesene Zugriffe'), () => _('Deine Regeln und Routen gelten weiter, nur Wrthog zeigt sie nicht mehr. Eigene Wege einzelner Geräte und das Zählen enden.')],
	content: ['travel_explore', () => _('Inhaltsanalyse'), () => _('Wofür das Internet genutzt wird, nach Art, Dienst und Gerät'), () => _('Die Zählung wird gelöscht und netifyd angehalten. Das gibt Arbeitsspeicher frei.')],
	traffic: ['monitoring', () => _('Dienste je Gerät'), () => _('Welches Gerät wofür wie viel überträgt, mit nlbwmon'), () => _('Wrthog zeigt die Zahlen nicht mehr. nlbwmon zählt weiter.')],
	backup: ['history', () => _('Sicherung'), () => _('Hebt nachts die Einstellungen auf und spielt sie zurück'), () => _('Es kommen keine neuen Sicherungen dazu. Die vorhandenen bleiben auf dem Gerät.')]
};

const all = (n) => n.helper && n.helper.parts;
const nodes = () => WH.sortedNodes().filter((n) => n.online && all(n));
const may = (n) => n.has('wrthog.part') && n.may('wrthog', 'part');

// [tone, words]
function state(x) {
	switch (x.state) {
	case 'on': return ['good', _('an')];
	case 'off': return ['off', _('aus, hier möglich')];
	case 'role': return ['off', _('nur auf einem Router')];
	case 'memory': return ['warn', _('zu wenig Arbeitsspeicher: {a} MB nötig, {b} MB frei', { a: num(x.need), b: num(x.have) })];
	case 'release': return ['off', _('braucht OpenWrt {v} oder neuer', { v: x.need })];
	case 'package': return ['off', _('es fehlt: {p}', { p: (x.lack || []).join(', ') })];
	case 'installer': return ['off', _('hier nicht installiert')];
	}
	return ['bad', _('startet nicht, Näheres steht im Systemprotokoll')];
}

WH.module({
	id: 'parts',
	icon: 'extension',
	title: () => _('Profile und Funktionen'),
	about: () => _('Jedes Gerät lädt nur, was zu seiner Aufgabe und seinem Speicher passt'),
	needs: ['wrthog.info'],
	when: (n) => !!all(n),
	pkg: 'wrthogd',
	missing: () => _('Zusatzdienst fehlt oder ist zu alt')
});

WH.card({
	page: 'setup', tab: 'services', id: 'parts', order: 12,
	when: () => nodes().length > 0,
	html: () => h`${WH.head(_('Profile und Funktionen'))}${WH.list(nodes().map((n) => {
		const p = all(n), on = Object.keys(PART).filter((k) => p.list[k] && p.list[k].state === 'on');

		return WH.row({ icon: ROLE[p.role][0], tone: 'primary', title: n.label, sub: [ROLE[p.role][1]()].concat(on.length ? on.map((k) => PART[k][1]()) : _('nur die Grundfunktionen')).join(', '), wrap: true, more: true, act: 'open|parts|' + n.id });
	}))}`
});

WH.sheets.parts = (id) => {
	const n = WH.node(id), p = n && all(n);

	if (!p) return null;

	const odd = p.chosen && p.routes && p.role !== 'router';

	return { title: n.label, parts: [
		{ key: 'facts', html: WH.facts([[_('Profil'), ROLE[p.role][1]()], [_('Festgelegt'), p.chosen ? _('bei der Installation') : _('von selbst erkannt')], [_('Freier Arbeitsspeicher'), `${num(p.ram)} MB`], p.flash != null && [_('Freier Flash'), p.flash < 10240 ? `${num(p.flash)} kB` : `${num(p.flash / 1024)} MB`], [_('Verlauf'), _('{n} Stunden', { n: num(n.helper.keep / 60) })]]) },
		odd ? { key: 'odd', html: WH.list([WH.row({ icon: 'warning', tone: 'warn', title: _('Sieht nach einem Router aus'), sub: _('Dieses Gerät verbindet ein Netz mit dem Internet, hat aber ein anderes Profil. Ändern kannst du es mit der Installationszeile und der Antwort „p“.'), wrap: true })]) } : null,
		{ key: 'base', html: h`<h3>${_('Immer dabei')}</h3>${WH.list([WH.row({ icon: 'check', tone: 'good', title: _('Grundfunktionen'), sub: _('Messwerte, WLAN, Gerätesuche, Verlauf und Diagnose'), wrap: true })])}` },
		{ key: 'list', html: h`<h3>${_('Je nach Gerät')}</h3>${WH.list(Object.keys(PART).filter((k) => p.list[k]).map((k) => { const [tone, text] = state(p.list[k]); return WH.row({ icon: PART[k][0], tone, title: PART[k][1](), sub: text, wrap: true, more: true, act: `open|part|${n.id}/${k}` }); }))}` }
	] };
};

const working = new Set();

WH.sheets.part = (arg) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), k = arg.slice(i + 1), p = n && all(n), x = p && PART[k] && p.list[k];

	if (!x) return null;

	const [tone, text] = state(x), on = x.state === 'on', busy = working.has(arg), can = (on || x.state === 'off') && k !== 'ui';

	return { title: PART[k][1](), parts: [
		{ key: 'state', html: h`<div class="status"><span class="lead ${tone}" style="width:64px;height:64px">${WH.icon(PART[k][0])}</span><div><h3>${text}</h3><p>${n.label}: ${PART[k][2]()}</p></div></div>` },
		can && may(n) ? { key: 'do', html: h`${!on && k === 'content' ? h`<div class="panel"><p>${_('Wrthog sieht dabei Dienste, aber keine Inhalte. Sag allen Bescheid, die dein Netz nutzen.')}</p></div>` : ''}<div class="btns">${WH.button(busy ? _('Einen Moment …') : on ? _('Ausschalten') : _('Einschalten'), { act: `part|${arg}|${on ? '' : 1}`, icon: busy ? 'hourglass_empty' : 'power', kind: on ? 'outlined' : 'filled', off: busy })}</div>${on ? h`<p class="note">${PART[k][3]()}</p>` : ''}` } : null,
		can && !may(n) ? { key: 'may', html: WH.canAllow(n, 'config') ? WH.allow([n], 'config', _('Schalten darf Wrthog hier noch nicht. Dazu braucht es dein Ja.')) : h`<p class="note">${_('Steuern kann Wrthog das nur mit dem Recht, Einstellungen zu ändern. Das vergibst du bei der Installation auf {name}.', { name: n.label })}</p>` } : null,
		k === 'ui' && !on ? { key: 'ui', html: h`<p class="note">${_('Dieses Gerät bedienst du über ein anderes mit Wrthog. Die Oberfläche braucht {n} kB Flash. Führe die Installation dort noch einmal aus, wenn du sie doch haben willst.', { n: num(x.need || 700) })}</p>` } : null,
		k === 'ui' && on ? { key: 'ui', html: h`<p class="note">${_('Sie ist auch eine Reserve, falls das Gerät ausfällt, das du sonst öffnest. Weglassen kannst du sie auf einem Access Point bei der Installation.')}</p>` } : null,
		x.state === 'package' ? { key: 'pkg', html: k === 'traffic' ? h`<div class="panel"><h3>${_('So geht es')}</h3><p>${_('Per SSH auf dem Gerät eingeben. Danach erkennt Wrthog das Modul von selbst.')}</p><code class="cmd" id="cmd-part">${WH.packageCommand(n, 'nlbwmon')}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd-part', icon: 'content_copy' })}</div></div>` : h`<div class="panel"><h3>${_('So geht es')}</h3><p>${_('Neue Pakete installiert nur der Installer. Führe ihn auf dem Gerät noch einmal aus:')}</p><code class="cmd" id="cmd-part">${WH.command()}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd-part', icon: 'content_copy' })}</div></div>` } : null,
		{ key: 'back', html: h`<div class="btns">${WH.button(_('Alle Funktionen von {name}', { name: n.label }), { act: 'open|parts|' + n.id, icon: 'arrow_back', kind: 'text' })}</div>` }
	] };
};

WH.does.part = async (arg, on) => {
	const i = arg.lastIndexOf('/'), n = WH.node(arg.slice(0, i)), id = arg.slice(i + 1);

	if (!n || working.has(arg)) return;
	working.add(arg);
	WH.render();
	try {
		const [r] = await n.call([['wrthog', 'part', { id, on: !!on }]]);

		if (r.list) n.helper.parts = { role: r.role, chosen: r.chosen, routes: r.routes, list: r.list, ram: r.ram, flash: r.flash };
		if (r.ok) {
			// what the device offers has changed, so look at it again
			await n.connect();
			WH.emit('parts', n);
			// what is shown of the firewall goes or comes at once
			if (id === 'firewall' && n.has('wrthog.firewall')) [n.fw, n.routing, n.refused] = await n.call([['wrthog', 'firewall'], ['wrthog', 'routing'], ['wrthog', 'refused']]);
			if (n.has('wrthog.services')) { const [s] = await n.call([['wrthog', 'services']]); if (!s.error) n.svc = s; }
		}
		WH.say(r.ok ? on ? _('{name}: eingeschaltet', { name: PART[id][1]() }) : _('{name}: ausgeschaltet', { name: PART[id][1]() })
			: r.error === 'pending' ? _('Eine Änderung wartet auf dein Ja')
				: r.error === 'sink' ? _('netifyd würde Daten nach außen geben. Der Installer stellt das ab.')
				: r.error === 'memory' ? _('Dafür ist gerade zu wenig Arbeitsspeicher frei.') : _('Das Gerät hat das abgelehnt.'));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	working.delete(arg);
	WH.render();
};

})();
