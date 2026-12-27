// SPDX-License-Identifier: Apache-2.0
//
// Module "rights": what may Wrthog change on a device? The installer asks that
// once, here it can be looked at and changed later. A new version may bring
// something new to allow, and nobody has to sign in over SSH for that. The
// device wants to see the password of root for it.

'use strict';

(() => {

const { h, _, raw } = WH;

// name -> [symbol, title, short, what it means]
const RIGHT = {
	config: ['tune', () => _('Einstellungen ändern'), () => _('Einstellungen'), () => _('Funk einstellen, Dienste und Internet pausieren, Funktionen von Wrthog schalten, neu starten')],
	update: ['sync', () => _('Updates per Knopf'), () => _('Updates'), () => _('Das Gerät sieht täglich auf GitHub nach, installiert aber nur auf Knopfdruck.')],
	firewall: ['shield', () => _('Firewall und Routing ändern'), () => _('Firewall und Routing'), () => _('Wer das Wrthog-Passwort hat, kann dann auch Ports ins Internet öffnen.')],
	backup: ['history', () => _('Sichern und zurückspielen'), () => _('Sicherung'), () => _('Einstellungen sichern. Zum Herunterladen und Zurückspielen fragt das Gerät trotzdem jedes Mal nach dem Passwort von root.')]
};

const can = (n) => !!n && n.online && n.has('wrthog.rights') && !!n.helper && !!n.helper.rights;
const nodes = () => WH.sortedNodes().filter(can);
// a device with an older version does not know every right yet
const fits = (n, k) => k in n.helper.rights && (k !== 'firewall' || n.helper.rights.firewall || (n.helper.parts && ['on', 'off'].includes((n.helper.parts.list.firewall || {}).state)));

// for the places where something is missing: a button if it can be allowed
// here, otherwise the way over the installer
WH.canAllow = (n, k) => can(n) && fits(n, k) && !n.helper.rights[k];
WH.allow = (l, k, text) => {
	const open = l.filter((n) => WH.canAllow(n, k));

	return open.length ? h`<div class="panel"><p>${text}</p><div class="btns">${open.map((n) => WH.button(open.length === 1 ? _('Erlauben …') : _('{name}: Erlauben …', { name: n.label }), { act: `open|rights|${n.id}/${k}`, icon: 'lock', kind: 'tonal' }))}</div></div>` : '';
};

WH.card({
	page: 'setup', tab: 'access', id: 'rights', order: 15,
	when: () => nodes().length > 0,
	html: () => h`${WH.head(_('Rechte'))}${WH.list(nodes().map((n) => {
		const on = Object.keys(RIGHT).filter((k) => n.helper.rights[k]);

		return WH.row({ icon: 'lock', tone: 'primary', title: n.label, sub: on.length ? _('darf ändern: {l}', { l: on.map((k) => RIGHT[k][2]()).join(', ') }) : _('nur ansehen'), wrap: true, more: true, act: 'open|rights|' + n.id });
	}))}`
});

let form = null, busy = false;      // form: { arg, want: { config, update, firewall } }

WH.sheets.rights = (arg) => {
	const [id, first] = arg.split('/'), n = WH.node(id);

	if (!can(n)) return null;
	if (!form || form.arg !== arg) { form = { arg, want: Object.assign({}, n.helper.rights) }; if (RIGHT[first]) form.want[first] = true; }

	const list = Object.keys(RIGHT).filter((k) => fits(n, k)), changed = list.some((k) => form.want[k] !== n.helper.rights[k]);

	return { title: n.label, parts: [
		{ key: 'list', html: h`<h3>${_('Was darf Wrthog hier?')}</h3><div class="panel">${list.map((k) => h`<label class="check"><input type="checkbox" data-change="right" data-id="${k}"${raw(form.want[k] ? ' checked' : '')}><span><b>${RIGHT[k][1]()}</b><br>${RIGHT[k][3]()}</span></label>`)}</div>` },
		{ key: 'do', html: h`<div class="panel"><p>${_('Zum Ändern braucht {name} einmal sein eigenes Passwort, das von root, mit dem du auch LuCI öffnest. Wrthog merkt es sich nicht.', { name: n.label })}</p><label class="field">${_('Passwort von root')}<input id="root-password" type="password" autocomplete="off"></label><div class="btns">${WH.button(busy ? _('Einen Moment …') : _('Übernehmen'), { act: 'rights|' + id, icon: busy ? 'hourglass_empty' : 'check', kind: 'filled', off: busy || !changed })}</div>${WH.transport === WH.live ? '' : h`<p class="note">${_('Im Beispielnetz geht jedes Passwort.')}</p>`}</div>` }
	] };
};

WH.inputs.right = (v, el) => { if (!form) return; form.want[el.dataset.id] = v; el.blur(); WH.render(); };

const WHY = {
	password: () => _('Das Passwort von root stimmt nicht.'),
	open: () => _('Dieses Gerät hat noch kein Passwort für root. Vergib zuerst eins, etwa in LuCI.'),
	wait: () => _('Zu viele falsche Versuche. Warte eine Minute.'),
	pending: () => _('Auf dem Gerät hat jemand eine Änderung an den Anmeldungen begonnen. Speichere oder verwirf sie dort zuerst.'),
	role: () => _('nur auf einem Router')
};

WH.does.rights = async (id) => {
	const n = WH.node(id), field = WH.$('#root-password'), password = field ? field.value : '';

	if (!can(n) || !form || busy) return;
	if (!password) return field && field.focus();
	busy = true;
	WH.render();
	try {
		const ask = { password };

		Object.keys(RIGHT).forEach((k) => { if (form.want[k] !== n.helper.rights[k]) ask[k] = form.want[k]; });

		const [r] = await n.call([['wrthog', 'rights', ask]]);

		if (r.rights) n.helper.rights = r.rights;
		if (r.ok) {
			// look again at what this login may do now
			await n.connect();
			if (n.has('wrthog.release')) { const [x] = await n.call([['wrthog', 'release']]); if (!x.error) n.rel = x; }
			field.value = '';
			form = null;
			WH.close();
		}
		WH.say(r.ok ? _('Gespeichert') : WHY[r.error] ? WHY[r.error]() : _('Das Gerät hat das abgelehnt.'));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	busy = false;
	WH.render();
};

document.addEventListener('keydown', (e) => {
	if (e.key !== 'Enter' || e.target.id !== 'root-password') return;
	e.preventDefault();

	const b = e.target.closest('.panel').querySelector('[data-do^="rights|"]');

	if (b && !b.disabled) b.click();
});

// Something to allow that is of use here. Once hidden, it stays away for a month.
WH.advice.push(() => {
	const n = WH.gate && WH.gate();

	if (!n || !WH.canAllow(n, 'firewall') || n.fw.old) return [];
	return [{ id: 'allow/firewall', rank: 5, icon: 'shield', title: _('Firewall und Routing in Wrthog ändern'), text: _('{name} lässt Wrthog bisher nur zusehen', { name: n.label }), why: [{ tone: 'warn', title: n.label, text: _('Das Recht dafür ist noch nicht vergeben.') }], effect: _('Regeln, Freigaben und Routen änderst du dann hier. Kommt Wrthog danach nicht mehr an den Router, stellt der alles wieder her.'), care: RIGHT.firewall[3](), act: { text: _('Erlauben …'), icon: 'lock', do: `open|rights|${n.id}/firewall` } }];
});

})();
