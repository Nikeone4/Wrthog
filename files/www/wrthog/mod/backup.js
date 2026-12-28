// SPDX-License-Identifier: Apache-2.0
//
// Module "backup": the copies of its settings that every device keeps, one
// locked file with all of them to take along, and the way back. wrthogd does
// the work and goes back by itself if nobody reports after a restart. This page
// reports as soon as it reaches the device again.

'use strict';

(() => {

const { h, _, net, num } = WH;

// uhttpd takes no more than 64 kB at once, and base64 makes a third more of it
const PIECE = 30720, LARGEST = 32e6, SHORTEST = 10;

const nodes = () => WH.sortedNodes().filter((n) => n.online && n.has('wrthog.backups') && n.bak);
const ready = () => nodes().filter((n) => n.bak.can);
const may = (n) => n.has('wrthog.backup');
const clock = (n, at) => {
	const t = (at + (n.offset || 0)) * 1000, d = new Date(t), now = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), ago = Math.round((day(now) - day(d)) / 864e5);

	return (ago === 0 ? _('heute') : ago === 1 ? _('gestern') : d.toLocaleDateString(WH.locale, Object.assign({ day: 'numeric', month: 'long' }, d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }))) + ' ' + WH.clock(t);
};

const BY = { night: () => _('von selbst'), hand: () => _('von Hand'), restore: () => _('vor dem Zurückspielen'), file: () => _('aus einer Datei') };

const WHY = {
	password: () => _('Das Passwort von root stimmt nicht.'),
	open: () => _('Dieses Gerät hat noch kein Passwort für root. Vergib zuerst eins, etwa in LuCI.'),
	wait: () => _('Zu viele falsche Versuche. Warte eine Minute.'),
	pending: () => _('Auf dem Gerät wartet noch eine Änderung der Firewall auf dein Ja. Bestätige sie zuerst oder nimm sie zurück.'),
	busy: () => _('Das Gerät sichert gerade oder spielt etwas zurück. Versuche es gleich noch einmal.'),
	space: () => _('Auf dem Gerät ist zu wenig Platz für eine weitere Sicherung.'),
	big: () => _('Die Einstellungen sind größer als 1 MB. So viel hebt Wrthog auf dem Gerät nicht auf.'),
	gone: () => _('Diese Sicherung gibt es nicht mehr.'),
	model: () => _('Die Sicherung stammt von einem anderen Gerätemodell und passt hier nicht.'),
	format: () => _('Das ist keine Sicherung von Wrthog, oder sie ist beschädigt.'),
	late: () => _('Das hat zu lange gedauert. Versuche es noch einmal.'),
	silent: () => _('Das Gerät antwortet nicht.')
};
const why = (e) => (WHY[e] || (() => _('Das hat nicht geklappt.')))();

// what happened to the last copy that was put back
const RESULT = {
	kept: () => ['good', _('Zurückgespielt'), _('Die Einstellungen aus der Sicherung gelten.')],
	back: (r) => ['warn', _('Wieder wie vorher'), r.why === 'silent' ? _('Nach dem Neustart hat sich niemand gemeldet. Das Gerät hat deshalb alles zurückgestellt.') : r.why === 'hand' ? _('Das Zurückspielen wurde rückgängig gemacht.') : _('Mit der Sicherung lief das Gerät nicht richtig. Es hat deshalb alles zurückgestellt.')],
	not: (r) => ['warn', _('Nicht zurückgespielt'), r.why === 'space' ? _('Es wurde nichts geändert. Dafür ist zu wenig Platz auf dem Gerät.') : _('Es wurde nichts geändert.') + ' ' + why(r.why)],
	failed: () => ['bad', _('Zurückstellen hat nicht geklappt'), _('Sieh auf dem Gerät nach, ob alle Einstellungen stimmen.')]
};

// path -> [symbol, what people call it]
const AREA = [
	[/^etc\/config\/wireless$/, 'wifi', () => _('WLAN')],
	[/^etc\/config\/network$/, 'lan', () => _('Netzwerk und Adressen')],
	[/^etc\/(config\/firewall$|nftables\.d\/|firewall\.user$)/, 'shield', () => _('Firewall')],
	[/^etc\/(config\/dhcp$|dnsmasq\.conf$|hosts$|ethers$)/, 'dns', () => _('DHCP und DNS')],
	[/^etc\/(config\/(adblock|adblock-fast|banip|https-dns-proxy)|adblock\/|banip\/)/, 'block', () => _('Werbe- und Angriffsschutz')],
	[/^etc\/(passwd|shadow|group|dropbear\/|config\/dropbear$|config\/rpcd$)/, 'key', () => _('Passwörter und SSH-Zugang')],
	[/^etc\/(crontabs\/|rc\.local$)/, 'schedule', () => _('Zeitpläne')],
	[/^(etc\/config\/wrthog$|www\/wrthog\/extra\/)/, 'sell', () => _('Namen und Symbole in Wrthog')],
	[/^etc\/(config\/system$|sysctl)/, 'settings', () => _('Gerätename und Uhrzeit')]
];

function areas(paths) {
	const all = new Map();

	for (const p of paths || []) {
		const a = AREA.find(([x]) => x.test(p)), m = /^etc\/config\/([^/]+)$/.exec(p), name = a ? a[2]() : m ? m[1] : _('Weitere Dateien'), e = all.get(name) || { name, icon: a ? a[1] : 'tune', files: [] };

		e.files.push('/' + p);
		all.set(name, e);
	}
	return Array.from(all.values());
}

// ------------------------------------------------------------- asking a device

const runs = new Map();        // id of a device -> { phase, until, over }
const saving = new Set(), keeping = new Set(), details = new Map();

async function ask(n, id) {
	const [r] = await n.call([['wrthog', 'backups', id ? { id } : {}]]);

	if (r.error && !r.stands) return r;
	took(n, r);
	if (id) details.set(`${n.id}/${id}`, r.lack || []);
	return r;
}

function took(n, r) {
	if (!Array.isArray(r.stands)) return;
	n.bak = r;
	if (r.wait) keep(n);
}

// Reaching the device after the restart is the sign that it can be reached.
async function keep(n) {
	if (keeping.has(n.id) || !may(n)) return;
	keeping.add(n.id);
	try {
		const [r] = await n.call([['wrthog', 'backup', { act: 'keep' }]]);

		if (r.ok) { WH.say(_('{name}: zurückgespielt und wieder erreichbar', { name: n.label })); await ask(n); }
	} catch (e) { /* the next look tries again */ }
	keeping.delete(n.id);
	WH.render();
}

WH.module({
	id: 'backup',
	icon: 'history',
	title: () => _('Sicherung'),
	about: () => _('Hebt die Einstellungen der Geräte auf und spielt sie zurück'),
	needs: ['wrthog.backups'],
	pkg: 'wrthogd',
	missing: () => _('Zusatzdienst fehlt oder ist zu alt'),
	every: 60,
	ask: () => [['wrthog', 'backups']],
	read(n, [r]) { took(n, r); },
	// right after the connection, a device may wait for a word. Nobody waits for the answer.
	open(n) { ask(n).then(() => WH.render()).catch(() => 0); }
});

// ------------------------------------------------------------------- overview

const PHASE = { save: () => _('sichert den jetzigen Stand …'), boot: () => _('startet neu …'), back: () => _('ist wieder da, wird bestätigt …') };

function state(n) {
	const b = n.bak, r = runs.get(n.id), last = (b.stands || [])[0];

	if (r && !r.over) return ['hourglass_empty', 'primary', PHASE[r.phase]()];
	if (!b.can) return ['block', 'off', _('ausgeschaltet')];
	if (b.wait) return ['priority_high', 'warn', _('wartet nach dem Zurückspielen auf Bestätigung')];
	if (b.restoring) return ['hourglass_empty', 'primary', _('spielt eine Sicherung zurück …')];
	if (saving.has(n.id) || b.busy === 'make') return ['hourglass_empty', 'primary', _('sichert …')];
	if (b.error) return ['priority_high', 'warn', why(b.error)];
	if (!last) return ['schedule', 'off', _('noch keine Sicherung')];
	return ['check', 'good', b.stands.length === 1 ? _('{t}, 1 Stand', { t: clock(n, last.at) }) : _('{t}, {n} Stände', { t: clock(n, last.at), n: b.stands.length })];
}

WH.card({
	page: 'setup', tab: 'backup', id: 'backup', order: 10,
	when: () => nodes().length > 0,
	html: () => h`${WH.head(_('Sicherungen'))}${WH.list(nodes().map((n) => { const [icon, tone, sub] = state(n); return WH.row({ icon, tone, title: n.label, sub, wrap: true, more: true, act: n.bak.can ? 'open|backups|' + n.id : `open|part|${n.id}/backup` }); }))}${ready().some(may) ? h`<div class="btns">${WH.button(saving.size ? _('Einen Moment …') : _('Jetzt sichern'), { act: 'saveall', icon: saving.size ? 'hourglass_empty' : 'history', off: saving.size > 0 })}</div>` : ''}<p class="note">${_('Jedes Gerät sichert nachts seine Einstellungen, wenn sich etwas geändert hat. Die letzten fünf Stände bleiben auf dem Gerät.')}</p>`
});

WH.card({
	page: 'setup', tab: 'backup', id: 'takeaway', order: 20,
	when: () => ready().length > 0,
	html: () => h`${WH.head(_('Zum Mitnehmen'))}<div class="panel"><p>${_('Geht ein Gerät kaputt, sind auch seine Sicherungen weg. Hebe deshalb ab und zu eine Datei mit allen Geräten woanders auf. Sie ist mit einem Passwort verschlüsselt.')}</p>${ready().some(may) ? h`<div class="btns">${WH.button(_('Alle sichern …'), { act: 'open|takeaway', icon: 'arrow_downward', kind: 'filled' })}</div>` : ''}</div>${WH.allow(ready(), 'backup', _('Zum Herunterladen und Zurückspielen braucht Wrthog auf jedem Gerät einmal dein Ja.'))}<p class="note">${_('Gesichert werden nur die Einstellungen, nicht OpenWrt selbst und keine Programme. Zurückspielen geht nur auf demselben Gerätemodell.')}</p>`
});

// ----------------------------------------------------------- saving right now

// gives null, 'same' or what is wrong
async function save(n) {
	const old = ((n.bak.stands || [])[0] || {}).id, [r] = await n.call([['wrthog', 'backup', { act: 'now' }]]);

	if (!r.ok) return r.error;
	for (let i = 0; i < 40; i++) {
		await WH.sleep(1500);

		const b = await ask(n);

		if (b.stands && !b.busy) return b.error || (((b.stands[0] || {}).id === old) ? 'same' : null);
	}
	return 'late';
}

async function saveThese(l) {
	if (saving.size || !l.length) return;
	l.forEach((n) => saving.add(n.id));
	WH.render();

	const got = await Promise.all(l.map(async (n) => {
		let r;

		try { r = await save(n); } catch (e) { r = 'silent'; }
		saving.delete(n.id);
		WH.render();
		return [n, r];
	})), bad = got.filter(([, r]) => r && r !== 'same');

	WH.say(bad.length ? `${bad[0][0].label}: ${why(bad[0][1])}` : got.every(([, r]) => r === 'same') ? _('Nichts hat sich geändert, die letzte Sicherung gilt noch') : _('Gesichert'));
	WH.render();
}

WH.does.saveall = () => saveThese(ready().filter(may));
WH.does.saveone = (id) => { const n = WH.node(id); return n && n.bak && may(n) ? saveThese([n]) : null; };

// --------------------------------------------------------------- one device

const field = (id, label, enter, o) => h`<label class="field">${label}<input id="${id}" type="password" autocomplete="${(o && o.fresh) ? 'new-password' : 'off'}" data-enter="${enter}"></label>`;
const value = (id) => (WH.$('#' + id) || {}).value || '';
const wipe = (...ids) => ids.forEach((id) => { const e = WH.$('#' + id); if (e) e.value = ''; });
const missing = (n) => WH.canAllow(n, 'backup') ? WH.allow([n], 'backup', _('Sichern und zurückspielen darf Wrthog hier noch nicht. Dazu braucht es dein Ja.')) : h`<p class="note">${_('Dafür fehlt Wrthog hier das Recht.')}</p>`;

function progress(n) {
	const r = runs.get(n.id), order = ['save', 'boot', 'back'], at = order.indexOf(r.phase), say = [_('Jetzigen Stand sichern'), _('Zurückspielen und neu starten'), _('Wieder erreichbar')];

	return h`${WH.steps(order.map((p, i) => ({ tone: i < at ? 'good' : 'wait', title: say[i], text: i < at ? _('erledigt') : i === at ? PHASE[p]() : _('wartet') })))}<p class="note">${_('Lass diese Seite offen. Sie bestätigt von selbst, sobald sie das Gerät wieder erreicht. Fragt Wrthog nach dem Passwort, melde dich wieder an.')}</p>`;
}

WH.sheets.backups = (id) => {
	const n = WH.node(id), b = n && n.bak;

	if (!b) return null;

	const r = runs.get(id), going = r && !r.over, res = b.result && RESULT[b.result.what] && RESULT[b.result.what](b.result), busy = saving.has(id) || !!b.busy;

	return { title: n.label, parts: [
		going ? { key: 'run-' + id, html: progress(n) } : null,
		!going && r && r.lost ? { key: 'lost-' + id, html: WH.list([WH.row({ icon: 'priority_high', tone: 'warn', wrap: true, title: _('Keine Rückmeldung'), sub: _('Das Gerät stellt von selbst alles zurück, wenn es Wrthog nicht erreicht. Hat es jetzt eine andere Adresse, öffne Wrthog dort.') })]) } : null,
		!going && res ? { key: 'result-' + id, html: WH.list([WH.row({ icon: res[0] === 'good' ? 'check' : 'priority_high', tone: res[0], wrap: true, title: res[1], sub: `${clock(n, b.result.at)}: ${res[2]}` })]) } : null,
		{ key: 'list-' + id, html: h`<h3>${_('Gesicherte Stände')}</h3>${WH.list((b.stands || []).map((s) => { const a = areas(s.change).map((x) => x.name).concat((s.on || []).length + (s.off || []).length ? _('Dienste') : []); return WH.row({ icon: 'history', tone: 'primary', wrap: true, title: clock(n, s.at), sub: `${BY[s.by] ? BY[s.by]() : s.by}. ${a.length ? _('Anders als heute: {l}', { l: a.join(', ') }) : _('Wie heute')}`, more: true, act: `open|stand|${id}/${s.id}` }); }), _('Noch keine. Die erste kommt von selbst.'))}` },
		b.error ? { key: 'error-' + id, html: h`<p class="note">${why(b.error)}</p>` } : null,
		may(n) ? { key: 'do-' + id, html: h`<div class="btns">${WH.button(busy ? _('Einen Moment …') : _('Jetzt sichern'), { act: 'saveone|' + id, icon: busy ? 'hourglass_empty' : 'history', off: busy || going })}${WH.button(_('Aus einer Datei …'), { act: 'open|bring|' + id, icon: 'arrow_upward', kind: 'outlined', off: busy || going })}</div>` } : { key: 'may-' + id, html: missing(n) }
	] };
};

// -------------------------------------------------------------- one copy

const cut = (arg) => { const i = arg.lastIndexOf('/'); return [arg.slice(0, i), +arg.slice(i + 1)]; };
const asked = new Set(), sending = new Set();

WH.sheets.stand = (arg) => {
	const [id, at] = cut(arg), n = WH.node(id), s = n && n.bak && (n.bak.stands || []).find((x) => x.id === at);

	if (!s) return null;

	// which packages are missing is only asked for the copy that somebody looks at
	if (!details.has(arg) && !asked.has(arg)) { asked.add(arg); ask(n, at).catch(() => 0).then(() => { asked.delete(arg); if (!details.has(arg)) details.set(arg, []); WH.render(); }); }

	const lack = details.get(arg) || [], l = areas(s.change), on = s.on || [], off = s.off || [], any = l.length + on.length + off.length > 0, now = (n.board.release || {}).version, r = runs.get(id), going = (r && !r.over) || n.bak.busy || n.bak.restoring;
	const rows = l.map((a) => WH.row({ icon: a.icon, tone: 'primary', wrap: true, title: a.name, sub: a.files.join(', ') }));

	if (on.length) rows.push(WH.row({ icon: 'power', tone: 'good', wrap: true, title: _('Dienste gehen an'), sub: on.join(', ') }));
	if (off.length) rows.push(WH.row({ icon: 'power', tone: 'off', wrap: true, title: _('Dienste gehen aus'), sub: off.join(', ') }));

	return { title: clock(n, s.at), parts: [
		{ key: 'facts-' + arg, html: WH.facts([[_('Gerät'), n.label], [_('Gesichert'), BY[s.by] ? BY[s.by]() : s.by], ['OpenWrt', s.release || '–'], [_('Größe'), WH.volume(s.size)]]) },
		{ key: 'change-' + arg, html: h`<h3>${_('Das ändert sich')}</h3>${WH.list(rows, _('Nichts. Alles ist noch so wie in dieser Sicherung.'))}${(s.stay || []).length ? h`<p class="note">${_('Neuer als die Sicherung und bleibt, wie es ist: {l}', { l: areas(s.stay).map((x) => x.name).join(', ') })}</p>` : ''}` },
		lack.length ? { key: 'lack-' + arg, html: WH.list([WH.row({ icon: 'extension', tone: 'warn', wrap: true, title: _('Diese Pakete fehlen heute'), sub: _('{l}. Ihre Einstellungen kommen zurück, die Programme nicht.', { l: lack.join(', ') }) })]) } : null,
		any && s.fits && s.release && now && s.release !== now ? { key: 'old-' + arg, html: WH.list([WH.row({ icon: 'info', tone: 'warn', wrap: true, title: _('Andere Version von OpenWrt'), sub: _('Die Sicherung stammt von {a}, jetzt läuft {b}. Meist passt das trotzdem.', { a: s.release, b: now }) })]) } : null,
		(s.change || []).includes('etc/config/network') ? { key: 'net-' + arg, html: WH.list([WH.row({ icon: 'lan', tone: 'warn', wrap: true, title: _('Die Adresse kann sich ändern'), sub: _('Öffne Wrthog dann innerhalb von 10 Minuten unter der neuen Adresse, sonst stellt das Gerät alles zurück.') })]) } : null,
		!s.fits ? { key: 'fits-' + arg, html: h`<p class="note">${why('model')}</p>` } : null,
		any && s.fits && !may(n) ? { key: 'may-' + arg, html: missing(n) } : null,
		any && s.fits && may(n) ? { key: 'how-' + arg, html: h`<div class="panel"><p>${_('{name} sichert zuerst den jetzigen Stand und startet dann neu. Solange fehlt, was daran hängt, etwa WLAN oder Internet. Erreicht Wrthog das Gerät danach nicht wieder, stellt es nach 10 Minuten von selbst alles zurück.', { name: n.label })}</p>${field('back-root', _('Passwort von root'), `putback|${arg}`)}${WH.transport === WH.live ? '' : h`<p class="note">${_('Im Beispielnetz geht jedes Passwort.')}</p>`}</div>` } : null,
		any && s.fits && may(n) ? { key: 'go-' + arg, html: h`<div class="btns">${WH.button(sending.has(id) || going ? _('Einen Moment …') : _('Zurückspielen und neu starten'), { act: `putback|${arg}`, icon: 'restart_alt', kind: 'filled', off: sending.has(id) || !!going })}</div>` } : null,
		{ key: 'back-' + arg, html: h`<div class="btns">${WH.button(_('Alle Stände von {name}', { name: n.label }), { act: 'open|backups|' + id, icon: 'arrow_back', kind: 'text' })}</div>` }
	] };
};

WH.does.putback = async (arg) => {
	const [id, at] = cut(arg), n = WH.node(id), password = value('back-root'), old = runs.get(id);

	if (!n || !may(n) || sending.has(id) || (old && !old.over)) return;
	if (!password) { const f = WH.$('#back-root'); return f && f.focus(); }
	sending.add(id);
	WH.render();
	try {
		const [r] = await n.call([['wrthog', 'backup', { act: 'restore', id: at, password }]]);

		wipe('back-root');
		if (r.ok) {
			n.bak.result = null;
			runs.set(id, { phase: 'save', until: Date.now() + (r.patience + 900) * 1000, over: false });
			WH.open('backups', id);
			follow(n);
		} else WH.say(why(r.error));
	} catch (e) { WH.say(why('silent')); }
	sending.delete(id);
	WH.render();
};

async function follow(n) {
	const run = runs.get(n.id), step = (p) => { if (run.phase !== p) { run.phase = p; WH.render(); } };

	while (Date.now() < run.until) {
		await WH.sleep(3000);

		let b = null;

		try {
			// "login" waits for a person, everything else is tried again
			if (n.state === 'down') await WH.join(n);
			if (n.online) b = await ask(n);
			if (b && !b.stands) { b = null; if (run.phase !== 'save') await WH.join(n); }
		} catch (e) { step('boot'); }

		if (!b) { if (!n.online) step('boot'); continue; }
		if (b.wait) { step('back'); continue; }
		if (b.busy || b.restoring || !b.result) continue;
		run.over = true;
		WH.render();
		return;
	}
	run.over = run.lost = true;
	WH.render();
}

// ------------------------------------------------- one file with all devices

let take = null;        // { got: id -> bytes, tone/text per device, busy, own: ids with a password of their own, url }

const fresh = () => ({ got: {}, line: {}, own: [], busy: false, bar: null, url: null, name: '' });
const plain = (s) => s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'device';
const today = () => { const d = new Date(), two = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const fail = (w) => Object.assign(new Error(w), { word: w });

async function load(n, password) {
	const call = async (o) => (await n.call([['wrthog', 'backup', o]]))[0], o = await call({ act: 'open', kind: 'get', password }), end = Date.now() + 120e3, l = [];

	if (!o.ok) throw fail(o.error);
	for (let at = 0; ;) {
		const r = await call({ act: 'piece', ticket: o.ticket, at });

		if (r.wait && Date.now() < end) { await WH.sleep(700); continue; }
		if (r.error || r.wait) throw fail(r.error || 'late');

		const d = WH.vault.bytes(r.data || '');

		l.push(d);
		at += d.length;
		if (at === r.size && at) return WH.vault.join(l);
		if (!d.length || at > r.size) throw fail('failed');
	}
}

WH.sheets.takeaway = () => {
	const l = ready().filter(may), rest = ready().filter((n) => !may(n));

	if (!l.length) return null;
	take = take || fresh();

	const t = take, some = Object.keys(t.got).length, open = l.filter((n) => !t.got[n.id]);

	if (t.url) return { title: _('Alle sichern'), parts: [
		{ key: 'done', html: h`<div class="status"><span class="lead good" style="width:64px;height:64px">${WH.icon('check')}</span><div><h3>${_('Die Datei ist fertig')}</h3><p>${t.names.join(', ')}</p></div></div>` },
		{ key: 'save', html: h`<div class="btns"><a class="btn filled tap" href="${t.url}" download="${t.name}">${WH.icon('arrow_downward')}<span>${_('Datei speichern')}</span></a></div><p class="note">${_('Hebe sie nicht nur auf dem Gerät auf, das du sicherst. Ohne das Passwort kann sie niemand öffnen, auch du nicht.')}</p>` }
	] };

	return { title: _('Alle sichern'), parts: [
		Object.keys(t.line).length ? { key: 'lines', html: WH.steps(l.map((n) => Object.assign({ title: n.label }, t.line[n.id] || { tone: 'wait', text: _('wartet') })).concat(t.bar == null ? [] : { tone: 'wait', title: _('Verschlüsseln'), text: WH.pct(t.bar * 100), bar: t.bar * 100 })) }
			: { key: 'what', html: WH.list(l.map((n) => WH.row({ icon: 'router', tone: 'primary', title: n.label, sub: n.board.model || '' }))) },
		rest.length ? { key: 'rest', html: WH.allow(rest, 'backup', _('Nicht dabei, weil das Recht fehlt: {names}', { names: rest.map((n) => n.label).join(', ') })) } : null,
		{ key: 'file-password', html: h`<div class="panel"><h3>${_('Passwort für die Datei')}</h3><p>${_('Denk dir eins mit mindestens {n} Zeichen aus und schreib es auf. In der Datei stehen auch deine WLAN-Passwörter.', { n: SHORTEST })}</p>${field('file-a', _('Neues Passwort'), 'takeall', { fresh: true })}${field('file-b', _('Noch einmal'), 'takeall', { fresh: true })}</div>` },
		{ key: 'take-root', html: h`<div class="panel"><h3>${_('Passwort der Geräte')}</h3><p>${_('Das von root, mit dem du auch LuCI öffnest. Wrthog schickt es an alle Geräte oben und merkt es sich nicht. Hat eines ein anderes, fragt Wrthog danach.')}</p>${field('take-root', _('Passwort von root'), 'takeall')}</div>` },
		t.own.length ? { key: 'take-own', html: h`<div class="panel"><h3>${_('Eigenes Passwort')}</h3>${t.own.map((id) => field('own-' + plain(id), WH.node(id) ? WH.node(id).label : id, 'takeall'))}</div>` } : null,
		{ key: 'take-do', html: h`<div class="btns">${WH.button(t.busy ? _('Einen Moment …') : some && open.length ? _('Noch einmal versuchen') : _('Datei erstellen'), { act: 'takeall', icon: t.busy ? 'hourglass_empty' : 'lock', kind: 'filled', off: t.busy })}${some && open.length && !t.busy ? WH.button(_('Ohne {names} erstellen', { names: open.map((n) => n.label).join(', ') }), { act: 'takeall|some', kind: 'outlined' }) : ''}</div>` }
	] };
};

WH.does.takeall = async (some) => {
	const t = take, a = value('file-a'), b = value('file-b'), root = value('take-root'), focus = (id) => { const f = WH.$('#' + id); if (f) f.focus(); };

	if (!t || t.busy) return;
	if (a.length < SHORTEST) { focus('file-a'); return WH.say(_('Das Passwort für die Datei braucht mindestens {n} Zeichen.', { n: SHORTEST })); }
	if (a !== b) { focus('file-b'); return WH.say(_('Die beiden Passwörter für die Datei sind verschieden.')); }

	const l = ready().filter(may), todo = some ? [] : l.filter((n) => !t.got[n.id]), own = {};

	t.own.forEach((id) => { own[id] = value('own-' + plain(id)); });
	if (!root && todo.some((n) => !own[n.id])) return focus('take-root');
	t.busy = true;
	WH.render();
	try {
		await WH.script('vault.js');
		await Promise.all(todo.map(async (n) => {
			t.line[n.id] = { tone: 'wait', text: _('wird geladen …') };
			WH.render();
			try {
				t.got[n.id] = await load(n, own[n.id] || root);
				t.line[n.id] = { tone: 'good', text: WH.volume(t.got[n.id].length) };
			} catch (e) {
				if (e.word === 'password' && !t.own.includes(n.id)) t.own.push(n.id);
				t.line[n.id] = { tone: 'bad', text: why(e.word || 'silent') };
			}
			WH.render();
		}));

		const have = l.filter((n) => t.got[n.id]);

		if (have.length && (some || have.length === l.length)) {
			const used = new Set(), files = have.map((n) => {
				let name = plain(n.label);

				for (let i = 2; used.has(name); i++) name = plain(n.label).slice(0, 36) + '-' + i;
				used.add(name);
				return { name: `${name}_${today()}.tar.gz`, data: t.got[n.id] };
			});
			const note = ['Wrthog, https://github.com/Nikeone4/Wrthog', '', _('Verschlüsselte Sicherung der Einstellungen. Einspielen: Wrthog öffnen, System, Sicherung, Gerät wählen, „Aus einer Datei“.'), _('Ohne Wrthog lässt sie sich so öffnen:'), '', '  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in backup.enc | tar -x', ''].join('\n');

			t.bar = 0;
			WH.render();

			const bytes = await WH.vault.lock(files, a, note, (x) => { t.bar = x; WH.render(); });

			t.name = `wrthog-${today()}.tar`;
			t.names = have.map((n) => n.label);
			t.got = {};
			t.url = URL.createObjectURL(new Blob([bytes], { type: 'application/x-tar' }));
			wipe('file-a', 'file-b', 'take-root', ...t.own.map((id) => 'own-' + plain(id)));
		}
	} catch (e) { WH.say(_('Das hat nicht geklappt.')); }
	t.bar = null;
	t.busy = false;
	WH.render();
};

// ------------------------------------------------------- back out of a file

let bring = null;       // { id, bytes, name, files, busy }

const zipped = (d) => d[0] === 0x1f && d[1] === 0x8b;

WH.sheets.bring = (id) => {
	const n = WH.node(id);

	if (!n || !n.bak || !may(n)) return null;
	if (!bring || bring.id !== id) bring = { id, bytes: null, name: '', files: null, busy: false };

	const x = bring;

	return { title: _('Aus einer Datei'), parts: [
		{ key: 'pick-' + id, html: h`<div class="panel"><p>${_('Wähle die Datei, die du mit „Alle sichern“ gespeichert hast. Danach suchst du die Sicherung von {name} heraus.', { name: n.label })}</p><label class="field">${_('Datei')}<input type="file" data-change="backupfile"></label></div>` },
		x.bytes && !x.files ? { key: 'unlock-' + id, html: h`<div class="panel">${field('open-file', _('Passwort der Datei'), 'unlock')}</div>` } : null,
		x.bytes && !x.files ? { key: 'unlockdo-' + id, html: h`<div class="btns">${WH.button(x.busy ? _('Einen Moment …') : _('Öffnen'), { act: 'unlock', icon: x.busy ? 'hourglass_empty' : 'lock', kind: 'filled', off: x.busy })}</div>` } : null,
		x.files ? { key: 'root-' + id, html: h`<div class="panel"><p>${_('Zum Einspielen braucht {name} sein Passwort von root.', { name: n.label })}</p>${field('bring-root', _('Passwort von root'), x.files.length === 1 ? 'bringone|0' : '')}</div>` } : null,
		x.files ? { key: 'files-' + id, html: h`<h3>${_('Welche gehört zu {name}?', { name: n.label })}</h3>${WH.list(x.files.map((f, i) => WH.row({ icon: x.busy ? 'hourglass_empty' : 'history', tone: 'primary', wrap: true, title: f.name.replace(/\.tar\.gz$/, '').replace(/_(\d{4}-\d\d-\d\d)$/, ', $1'), sub: WH.volume(f.data.length), more: !x.busy, act: x.busy ? null : 'bringone|' + i })))}<p class="note">${_('Damit ändert sich noch nichts. Du siehst danach erst, was anders wird.')}</p>` } : null,
		{ key: 'back-' + id, html: h`<div class="btns">${WH.button(_('Alle Stände von {name}', { name: n.label }), { act: 'open|backups|' + id, icon: 'arrow_back', kind: 'text' })}</div>` }
	] };
};

WH.inputs.backupfile = async (v, el) => {
	const f = el.files && el.files[0], x = bring;

	if (!f || !x || x.busy) return;
	el.blur();
	x.bytes = x.files = null;
	if (f.size > LARGEST) WH.say(why('format'));
	else try {
		const d = new Uint8Array(await f.arrayBuffer());

		x.name = f.name;
		x.bytes = d;
		// one that was already opened by hand
		if (zipped(d)) x.files = [{ name: f.name, data: d }];
	} catch (e) { WH.say(why('format')); }
	WH.render();
};

WH.does.unlock = async () => {
	const x = bring, password = value('open-file');

	if (!x || !x.bytes || x.busy) return;
	if (!password) { const f = WH.$('#open-file'); return f && f.focus(); }
	x.busy = true;
	WH.render();
	try {
		await WH.script('vault.js');

		const r = await WH.vault.unlock(x.bytes, password);

		if (Array.isArray(r) && r.length) { x.files = r; x.bytes = null; wipe('open-file'); }
		else WH.say(r === 'password' ? _('Das Passwort der Datei stimmt nicht, oder sie ist beschädigt.') : why('format'));
	} catch (e) { WH.say(why('format')); }
	x.busy = false;
	WH.render();
};

WH.does.bringone = async (i) => {
	const x = bring, n = x && WH.node(x.id), f = x && x.files && x.files[+i], password = value('bring-root');

	if (!n || !f || x.busy) return;
	if (!password) { const e = WH.$('#bring-root'); return e && e.focus(); }
	x.busy = true;
	WH.render();

	const call = async (o) => { const [r] = await n.call([['wrthog', 'backup', o]]); if (!r.ok) throw fail(r.error); return r; };

	try {
		await WH.script('vault.js');

		const o = await call({ act: 'open', kind: 'put', password });

		for (let at = 0; at < f.data.length;) at = (await call({ act: 'put', ticket: o.ticket, at, data: WH.vault.base64(f.data.subarray(at, at + PIECE)) })).at;

		const r = await call({ act: 'take', ticket: o.ticket });

		await ask(n);
		wipe('bring-root');
		bring = null;
		WH.open('stand', `${n.id}/${r.id}`);
	} catch (e) { WH.say(why(e.word || 'silent')); }
	x.busy = false;
	WH.render();
};

// Files and passwords are not kept longer than their sheet.
WH.on('sheet', (id) => {
	if (id !== 'bring' && bring && !bring.busy) bring = null;
	if (id !== 'takeaway' && take && !take.busy) { if (take.url) { const u = take.url; setTimeout(() => URL.revokeObjectURL(u), 60e3); } take = null; }
});

document.addEventListener('keydown', (e) => {
	const what = e.key === 'Enter' && e.target.dataset && e.target.dataset.enter;

	if (!what) return;
	e.preventDefault();

	const [name, ...args] = what.split('|');

	if (WH.does[name]) WH.does[name](...args);
});

})();
