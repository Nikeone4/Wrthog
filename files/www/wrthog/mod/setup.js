// SPDX-License-Identifier: Apache-2.0
//
// The settings page: devices, search for more of them, what every device
// offers and what is missing, language, licences. And the search field.

'use strict';

(() => {

const { h, raw, _, net } = WH;

WH.page({ id: 'setup', order: 99, hidden: true, icon: 'settings', title: () => _('System') });

// ------------------------------------------------------------------ devices

const about = (n) => n.state === 'ok'
	? [n.board.release && 'OpenWrt ' + n.board.release.version, n.helper ? 'Wrthog ' + n.helper.version : _('ohne Zusatzdienst')].filter(Boolean).join(', ')
	: n.state === 'login' ? n.wrong ? _('gefunden, Passwort nötig') : _('Anmeldung abgelaufen') : n.state === 'found' ? _('bereit zum Verbinden') : n.state === 'down' ? _('antwortet nicht') : _('erkannt über {via}', { via: WH.viaText(n) });

WH.card({
	page: 'setup', id: 'devices', order: 10,
	html: () => h`${WH.head(_('Netzwerkgeräte'))}${WH.list(WH.sortedNodes().filter((n) => !n.foreign).map((n) => WH.row({
		icon: n.state === 'ok' ? 'check' : n.state === 'login' ? 'key' : n.state === 'down' ? 'cloud_off' : 'add_circle', tone: n.state === 'ok' ? 'good' : n.state === 'login' ? 'warn' : n.state === 'down' ? 'bad' : 'primary',
		title: n.label, sub: about(n), more: true, act: 'open|node|' + n.id
	})))}<div class="btns">${WH.button(net.scanning ? _('Suche läuft, noch {n} Adressen', { n: net.scanning }) : _('Netz durchsuchen'), { act: 'scan', icon: 'radar', off: net.scanning > 0 || !net.entry.helper })}</div><p class="note">${net.entry.helper ? _('Neue Geräte melden sich von selbst. Die Suche fragt zusätzlich jede Adresse im eigenen Netz einmal.') : _('Weitere Geräte findet erst der Zusatzdienst wrthogd.')}</p>`
});

WH.does.scan = async () => {
	try { await WH.scan(); } catch (e) { return WH.say(_('Das Gerät antwortet nicht.')); }

	const from = net.nodes.size;

	do { await WH.sleep(2500); await WH.discover(); WH.emit('change'); } while (net.scanning > 0);
	WH.say(net.nodes.size === from + 1 ? _('1 neues Gerät gefunden') : net.nodes.size > from ? _('{n} neue Geräte gefunden', { n: net.nodes.size - from }) : _('Keine weiteren OpenWrt-Geräte gefunden'));
};

WH.card({
	page: 'setup', id: 'add', order: 20,
	html: () => h`${WH.head(_('Gerät hinzufügen'))}<div class="panel"><p>${_('Jedes Gerät mit Wrthog gibt die Software an das nächste weiter. Melde dich per SSH auf dem neuen Gerät an und füge diese Zeile ein:')}</p><code class="cmd" id="cmd-add">${WH.command()}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd-add', icon: 'content_copy' })}</div></div>`
});

// ------------------------------------------------------------------ modules

const need = (m) => m.pkg || null, askable = () => WH.sortedNodes().filter((n) => n.online);
const state = (m, n) => n.active.includes(m) ? 'on' : 'off';

WH.card({
	page: 'setup', tab: 'services', id: 'modules', order: 30,
	html: () => {
		const l = askable();

		return h`${WH.head(_('Module'))}${WH.list(WH.modules.map((m) => {
			const on = l.filter((n) => state(m, n) === 'on').length;

			return WH.row({ icon: m.icon, tone: on ? 'good' : 'off', title: m.title(), sub: on ? m.about() : (m.missing ? m.missing() : _('auf keinem Gerät vorhanden')), wrap: true, end: `${on}/${l.length}`, more: true, act: 'open|module|' + m.id });
		}))}<p class="note">${_('Jedes Modul schaltet sich selbst ein, sobald ein Gerät liefert, was es braucht.')}</p>`;
	}
});

// newer OpenWrt versions have another package manager
WH.packageCommand = (n, pkg) => +((n.board.release && n.board.release.version) || '0').split('.')[0] >= 25 ? `apk update && apk add ${pkg}` : `opkg update && opkg install ${pkg}`;

WH.sheets.module = (id) => {
	const m = WH.modules.find((x) => x.id === id);

	if (!m) return null;

	const l = askable(), off = l.filter((n) => state(m, n) === 'off' && (!m.suits || m.suits(n))), pkg = need(m), helper = pkg === 'wrthogd';

	return {
		title: m.title(),
		parts: [
			{ key: 'about', html: h`<div class="panel"><p>${m.about()}</p></div>` },
			{ key: 'nodes', html: WH.list(l.map((n) => WH.row({ icon: state(m, n) === 'on' ? 'check' : 'block', tone: state(m, n) === 'on' ? 'good' : 'off', title: n.label, sub: state(m, n) === 'on' ? _('aktiv') : m.missing ? m.missing() : _('nicht vorhanden') }))) },
			m.right && off.length && off.every((n) => WH.canAllow(n, m.right)) ? { key: 'how', html: WH.allow(off, m.right, _('Hier darf Wrthog bisher nur zusehen. Zum Ändern braucht es dein Ja.')) } : off.length && pkg ? { key: 'how', html: h`<div class="panel"><h3>${_('So geht es')}</h3><p>${m.how ? m.how() : helper ? _('Dieses Modul braucht den Zusatzdienst. Führe die Installation auf dem Gerät noch einmal aus:') : _('Per SSH auf dem Gerät eingeben. Danach erkennt Wrthog das Modul von selbst.')}</p><code class="cmd" id="cmd-pkg">${helper ? WH.command() : WH.packageCommand(off[0], pkg)}</code><div class="btns">${WH.button(_('Kopieren'), { act: 'copy|cmd-pkg', icon: 'content_copy' })}</div></div>` } : null
		]
	};
};

// --------------------------------------------------------- language and more

const LANGS = [['', () => _('automatisch')], ['de', () => 'Deutsch'], ['en', () => 'English']];

WH.card({
	page: 'setup', id: 'view', order: 40,
	html: () => h`${WH.head(_('Anzeige'))}<div class="panel"><label class="field" style="margin-top:0">${_('Sprache')}<select data-change="lang">${LANGS.map(([k, t]) => h`<option value="${k}"${raw((WH.keep('lang') || '') === k ? ' selected' : '')}>${t()}</option>`)}</select></label><label class="field" style="margin-top:12px">${_('Reiter auf dem Handy')}<select data-change="strip"><option value="">${_('Wischen')}</option><option value="alle"${raw(WH.keep('strip') === 'alle' ? ' selected' : '')}>${_('Alle zeigen')}</option></select></label><p style="margin-top:12px">${_('Hell oder dunkel richtet sich nach deinem Gerät.')}</p>${WH.transport === WH.live ? h`<div class="btns">${WH.button(_('Abmelden'), { act: 'leave', icon: 'logout' })}</div>` : ''}</div>`
});

WH.inputs.lang = (v) => { WH.keep('lang', v || null); location.reload(); };
// the tabs of a page fit by swiping, or all at once when that is chosen
WH.tight = () => document.body.classList.toggle('tight', WH.keep('strip') === 'alle');
WH.tight();
WH.inputs.strip = (v) => { WH.keep('strip', v || null); WH.tight(); };

WH.card({
	page: 'setup', tab: 'updates', id: 'about', order: 50,
	html: () => h`${WH.head(_('Über Wrthog'))}<div class="panel"><p>${_('Version {v}. Alle Messwerte bleiben in deinem Netz. Der Verlauf liegt nur im Arbeitsspeicher der Geräte und wird nie in den Flash geschrieben.', { v: WH.version })}</p><p style="margin-top:8px">${_('Wrthog steht unter der Apache-Lizenz 2.0. Symbole: Material Symbols (Apache 2.0).')}</p><p style="margin-top:8px">${_('Kein Produkt von OpenWrt oder Ubiquiti.')}</p></div>`
});

WH.does.leave = () => WH.leave();

// ------------------------------------------------------------------- search

// what people call a thing -> where it is
const WORDS = [
	[() => _('Kanal, Kanalbreite, Frequenz, Funkzeit'), 'wifi', 'channels'], [() => _('Channel Doctor, Kanäle nachts automatisch'), 'wifi', 'channels'], [() => _('SSID, WLAN-Name, Gäste, WPA'), 'wifi', 'ssids'], [() => _('Wechsel, 802.11r, usteer, DAWN'), 'wifi', 'roaming'],
	[() => _('VLAN, Adressbereich, Anschlüsse'), 'net', 'nets'], [() => _('Topologie, Aufbau, Verkabelung'), 'net', 'plan'], [() => _('Glasfaser, Antwortzeit, Ausfall, Leitung'), 'net', 'line'],
	[() => _('Access Points, Router, Vergleich'), 'devices', 'infra'], [() => _('Datenmenge, Streaming, Spiele'), 'traffic', 'use'], [() => _('Schlafenszeit, Internet-Pause, Kinder'), 'traffic', 'rules'], [() => _('Firewall, Portfreigabe, Regel, Zone, sperren'), 'traffic', 'rules'], [() => _('Route, Weg, Ersatzleitung, VPN'), 'net', 'line'], [() => _('Angriffe, abgewiesen, Portscan'), 'traffic', 'filter'], [() => _('Werbung, Adblock, banIP, Schutz'), 'traffic', 'filter'],
	[() => _('Anmelden, Passwort, Gerät hinzufügen, Sprache'), 'setup', 'access'], [() => _('Rechte, erlauben, root'), 'setup', 'access'], [() => _('Version, Lizenz, aktualisieren'), 'setup', 'updates'], [() => _('Backup, Einstellungen sichern, zurückspielen, wiederherstellen'), 'setup', 'backup'], [() => _('Profil, Funktionen, Module, Pakete, Tailscale, SQM'), 'setup', 'services'], [() => _('Fehler, Auslastung, Bericht, prüfen'), 'setup', 'diagnose']
];

let text = '';

WH.does.find = () => {
	text = '';
	WH.open('find');

	const f = WH.$('#find');

	if (f) f.focus();
};

WH.inputs.find = (v) => { text = v; WH.render(); };

WH.sheets.find = () => {
	const q = text.trim().toLowerCase(), i = WH.i(), hit = (...x) => x.filter(Boolean).join(' ').toLowerCase().includes(q), rows = [];

	if (q) {
		WH.pages.forEach((p) => {
			const tabs = WH.tabsOf(p.id);

			if (!tabs.length && hit(p.title())) rows.push(WH.row({ icon: p.icon, tone: 'primary', title: p.title(), sub: _('Seite'), more: true, act: 'go|' + p.id }));
			for (const [t, title] of tabs) { const w = (WORDS.find((x) => x[1] === p.id && x[2] === t) || [() => ''])[0](); if (hit(p.title(), title(), w)) rows.push(WH.row({ icon: p.icon, tone: 'primary', wrap: true, title: title(), sub: [p.title(), w].filter(Boolean).join(': '), more: true, act: `go|${p.id}|${t}` })); }
		});
		WH.sortedNodes().forEach((n) => { if (hit(n.label, n.name, n.addr, n.board.model)) rows.push(WH.nodeRow(n, i)); });
		Array.from(net.clients.values()).filter((c) => { const x = WH.identify(c); return hit(WH.clientName(c), c.hint, c.ip, c.mac, x.vendor, x.model, WH.tagsOf(c).map(WH.tagName).join(' ')); }).sort((a, b) => (WH.where(b, i) ? 1 : 0) - (WH.where(a, i) ? 1 : 0)).slice(0, 30).forEach((c) => rows.push(WH.clientRow(c, i)));
		WH.modules.forEach((m) => { if (hit(m.title())) rows.push(WH.row({ icon: m.icon, title: m.title(), sub: _('Modul'), more: true, act: 'open|module|' + m.id })); });
	}
	return {
		title: _('Suchen'),
		parts: [
			{ key: 'q', html: h`<label class="search">${WH.icon('search')}<input id="find" type="search" data-input="find" placeholder="${_('Gerät oder Einstellung suchen')}" aria-label="${_('Suchen')}" autocomplete="off"></label>` },
			{ key: 'r', html: q ? WH.list(rows, _('Nichts gefunden.')) : h`<p class="note">${_('Suche nach Namen, IP- oder MAC-Adresse, nach Kanal, VLAN oder Werbung.')}</p>` }
		]
	};
};

})();
