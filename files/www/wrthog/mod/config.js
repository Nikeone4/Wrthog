// SPDX-License-Identifier: Apache-2.0
//
// Module "config": change radio settings, restart a device, make a client
// connect again. Only for logins that were given this right (install.sh
// asks). Settings are applied the way LuCI does it: the device returns to the
// old ones by itself unless Wrthog reaches it afterwards, sees the radio
// working and confirms.

'use strict';

(() => {

const { h, raw, _, net, num } = WH;

WH.module({
	id: 'config',
	icon: 'tune',
	title: () => _('Einstellungen ändern'),
	about: () => _('Kanal, Breite und Sendeleistung, mit automatischem Zurück'),
	needs: ['uci.apply'],
	when: (n) => n.has('network.wireless.status') && n.has('uci.set'),
	suits: (n) => WH.isAp(n),
	right: 'config',
	missing: () => _('nur Lesen erlaubt'),
	pkg: 'wrthogd',
	how: () => _('Führe die Installation auf dem Gerät noch einmal aus und erlaube dabei Änderungen:')
});

const able = (n) => n && n.online && n.active.some((m) => m.id === 'config');
const jobs = new Map();       // node id -> { state, text, old, section, ... }

// ------------------------------------------------------------- one radio

let form = null;

const WIDTHS = [20, 40, 80, 160, 320];
const modeFor = (modes, width) => { for (const g of ['EHT', 'HE', 'VHT', 'HT']) if (modes.includes(g + width)) return g + width; return null; };
// a radar check keeps the radio silent for a while before it may send
const radar = (band, ch) => band !== 5 || ch < 52 || ch > 144 ? 0 : ch >= 120 && ch <= 128 ? 600 : 60;

async function load(id, dev, want) {
	const n = WH.node(id), r = n.radios[dev];

	form = { id, dev, band: r.band, busy: true };

	try {
		const [w, i, f, p] = await n.call([['network.wireless', 'status'], ['iwinfo', 'info', { device: dev }], ['iwinfo', 'freqlist', { device: dev }], ['iwinfo', 'txpowerlist', { device: dev }]]);
		const section = Object.keys(w).find((s) => ((w[s] || {}).interfaces || []).some((x) => x.ifname === dev));

		if (!section) throw new Error('no section');

		const c = w[section].config || {}, modes = i.htmodes || [c.htmode].filter(Boolean);
		const now = { channel: String(c.channel == null ? 'auto' : c.channel), width: String((/(\d+)$/.exec(c.htmode || '') || [])[1] || 20), power: c.txpower == null ? '' : String(c.txpower) };

		Object.assign(form, {
			section, htmode: c.htmode, modes, now, want: Object.assign({}, now), busy: false,
			channels: (f.results || []).filter((x) => !x.restricted && WH.bandOf(x.mhz) === r.band).map((x) => x.channel),
			widths: WIDTHS.filter((x) => modeFor(modes, x)),
			powers: Array.from(new Set((p.results || []).map((x) => x.dbm))).filter((x) => x > 0)
		});
		if (want) suggest(want);
	} catch (e) { form.problem = _('Die Einstellungen ließen sich nicht lesen.'); form.busy = false; }
	WH.render();
}

// values of a recommendation, as far as this radio knows them
function suggest(want) {
	const f = form, near = f.powers.filter((x) => x <= +want.power).pop();

	if (want.channel != null && (want.channel === 'auto' || f.channels.includes(+want.channel))) f.want.channel = String(want.channel);
	if (want.width != null && f.widths.includes(+want.width)) f.want.width = String(want.width);
	if (want.power === '') f.want.power = ''; else if (want.power != null && near) f.want.power = String(near);
}

const others = (ch) => WH.sortedNodes().filter((n) => n.id !== form.id && Object.keys(n.radios).some((k) => n.radios[k].band === form.band && n.radios[k].ch === ch)).map((n) => n.label);
const powerText = (v) => v === '' ? _('automatisch') : v + ' dBm';
const channelText = (v) => v === 'auto' ? _('automatisch') : v;
const changes = () => !form || !form.now ? [] : [['channel', _('Kanal'), channelText], ['width', _('Breite'), (v) => v + ' MHz'], ['power', _('Sendeleistung'), powerText]].filter(([k]) => form.now[k] !== form.want[k]).map(([k, t, f]) => ({ k, title: t, text: `${f(form.now[k])} → ${f(form.want[k])}` }));

WH.tune = (id, dev, want) => { form = null; WH.open('tune', id + '/' + dev); load(id, dev, want); };
WH.does.tune = (id, dev) => WH.tune(id, dev);
WH.inputs.tune = (v, el) => { form.want[el.dataset.id] = v; el.blur(); WH.render(); };

const select = (id, title, options, value) => h`<label class="field">${title}<select data-change="tune" data-id="${id}">${options.map(([v, t]) => h`<option value="${v}"${raw(String(v) === value ? ' selected' : '')}>${t}</option>`)}</select></label>`;

const progress = (j) => WH.list([WH.row({ icon: { wait: 'hourglass_empty', ok: 'check', back: 'history', bad: 'error' }[j.state], tone: { wait: 'primary', ok: 'good', back: 'warn', bad: 'bad' }[j.state], title: j.title, sub: j.text, wrap: true })]);

WH.sheets.tune = (arg) => {
	const [id, dev] = arg.split('/'), n = WH.node(id), r = n && n.radios[dev];

	if (!r) return null;

	const f = form && form.id === id && form.dev === dev ? form : null, j = jobs.get(id), wait = j && j.state === 'wait', diff = f ? changes() : [], ch = f && f.want ? +f.want.channel || 0 : 0;

	return {
		title: `${n.label}, ${WH.bandName(r.band)}`,
		parts: [
			j && j.dev === dev ? { key: 'job', html: h`${progress(j)}${j.state === 'ok' && j.old ? h`<div class="btns">${WH.button(_('Alte Werte zurückholen'), { act: 'retune|' + id, icon: 'history' })}</div>` : ''}` } : null,
			!f || f.busy ? { key: 'busy', html: WH.list([], _('Einstellungen werden gelesen …')) }
				: f.problem ? { key: 'problem', html: WH.list([], f.problem) }
					: { key: 'form', html: h`<div class="panel">${select('channel', _('Kanal'), [['auto', _('automatisch')], ...f.channels.map((c) => { const o = others(c), x = radar(r.band, c); return [c, `${c}${o.length ? ', ' + _('auch {name}', { name: o.join(', ') }) : ''}${x ? ', ' + (x > 60 ? _('10 min Radarprüfung') : _('1 min Radarprüfung')) : ''}`]; })], f.want.channel)}${select('width', _('Breite'), f.widths.map((w) => [w, w + ' MHz']), f.want.width)}${f.powers.length ? select('power', _('Sendeleistung'), [['', _('automatisch')], ...f.powers.map((p) => [p, p + ' dBm'])], f.want.power) : ''}</div>` },
			f && f.now && !wait ? { key: 'apply', html: diff.length ? h`<div class="panel"><h3>${_('Das wird geändert')}</h3><p>${diff.map((x) => h`${x.title}: ${x.text}<br>`)}</p><p style="margin-top:8px">${radar(r.band, ch) ? _('Dieses Band ist danach für die Radarprüfung still. Geräte weichen so lange auf andere Bänder und Access Points aus.') : _('Dieses Band ist danach einige Sekunden weg.')} ${_('Klappt es nicht, stellt das Gerät nach {n} die alten Werte selbst wieder her.', { n: WH.span(limit(r.band, ch)) })}</p><div class="btns">${WH.button(_('Anwenden'), { act: 'applytune', kind: 'filled' })}${WH.button(_('Verwerfen'), { act: 'droptune', kind: 'text' })}</div></div>` : h`<p class="note">${_('Wähle neue Werte aus. Geändert wird erst nach dem Anwenden.')}</p>` } : null
		]
	};
};

const limit = (band, ch) => Math.max(120, radar(band, ch) * 1.1 + 90);

WH.does.droptune = () => { form.want = Object.assign({}, form.now); WH.render(); };
WH.does.applytune = () => { if (changes().length) apply(WH.node(form.id), form, form.want); };
WH.does.retune = (id) => { const j = jobs.get(id); apply(WH.node(id), j.form, j.old); };

async function apply(n, f, want) {
	const wait = limit(f.band, +want.channel || 0), j = { dev: f.dev, form: f, state: 'wait', title: _('Wird übernommen …'), text: _('{name} startet den Funk neu', { name: n.label }) };

	if (jobs.has(n.id) && jobs.get(n.id).state === 'wait') return;
	jobs.set(n.id, j);
	WH.render();

	const end = (state, title, text) => { Object.assign(j, { state, title, text }); WH.render(); };
	const said = [['channel', channelText], ['width', (v) => v + ' MHz'], ['power', powerText]].filter(([k]) => f.now[k] !== want[k]).map(([k, t]) => (k === 'channel' ? _('Kanal') + ' ' : '') + `${t(f.now[k])} → ${t(want[k])}`).join(', ');
	const set = { channel: want.channel, htmode: modeFor(f.modes, +want.width) || f.htmode }, list = [];

	if (want.power !== '') set.txpower = want.power;
	list.push(['uci', 'set', { config: 'wireless', section: f.section, values: set }]);
	if (want.power === '' && f.now.power !== '') list.push(['uci', 'delete', { config: 'wireless', section: f.section, option: 'txpower' }]);
	list.push(['uci', 'apply', { rollback: true, timeout: wait }]);

	let sent = false;

	try {
		const r = await n.call(list);

		if (r.some((x) => x.error)) {
			await n.call([['uci', 'revert', { config: 'wireless' }]]);
			return end('bad', _('Nicht übernommen'), _('Das Gerät hat die Änderung abgelehnt. Es bleibt alles, wie es war.'));
		}
		sent = true;
	} catch (e) { /* the answer can get lost when this very radio restarts */ }

	const until = Date.now() + wait * 1000 - 6000;

	await WH.sleep(4000);
	while (Date.now() < until) {
		try {
			const [s] = await n.call([['hostapd.' + f.dev, 'get_status']]);

			if (s.status === 'ENABLED') {
				const [c] = await n.call([['uci', 'confirm']]);

				if (!c.error) {
					const old = f.now;

					f.now = Object.assign({}, want);
					f.want = Object.assign({}, want);
					Object.assign(j, { old });
					if (WH.tried) WH.tried({ key: `${n.id}/${f.dev}`, from: old, what: said });
					await n.connect().catch(() => 0);
					WH.say(_('Übernommen'));
					return end('ok', _('Übernommen und bestätigt'), _('Das Band ist wieder da.'));
				}
			}
			else if (s.dfs && s.dfs.cac_active) { j.text = _('Radarprüfung, noch {n} s', { n: num(s.dfs.cac_seconds_left || 0) }); WH.render(); }
		} catch (e) { /* not back yet */ }
		await WH.sleep(3000);
	}
	end('back', _('Nicht bestätigt'), sent ? _('Das Gerät stellt die alten Werte gerade selbst wieder her.') : _('Das Gerät hat nicht geantwortet.'));
	form = null;
}

WH.nodePart({
	id: 'tune', order: 25,
	html(n) {
		const l = Object.keys(n.radios).filter((k, i, a) => a.findIndex((x) => n.radios[x].band === n.radios[k].band) === i);

		if (!able(n) || !l.length) return null;
		return h`<div><h3>${_('Funk einstellen')}</h3>${WH.list(l.map((k) => WH.row({ icon: 'tune', tone: 'primary', title: WH.bandName(n.radios[k].band), sub: _('Kanal {ch}', { ch: n.radios[k].ch }) + (n.radios[k].width ? `, ${n.radios[k].width} MHz` : ''), more: true, act: `tune|${n.id}|${k}` })))}</div>`;
	}
});

// ----------------------------------------------------------------- restart

let asking = null;

WH.does.restart = (id) => { asking = asking === id ? null : id; WH.render(); };
WH.does.restartnow = async (id) => {
	const n = WH.node(id);

	asking = null;
	try { const [r] = await n.call([['system', 'reboot']]); WH.say(r.error ? _('Das Gerät hat den Neustart abgelehnt.') : _('{name} startet neu', { name: n.label })); } catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
	WH.render();
};

WH.nodePart({
	id: 'restart', order: 95,
	html: (n) => !able(n) || !n.has('system.reboot') ? null : asking === n.id
		? h`<div class="panel"><h3>${_('Wirklich neu starten?')}</h3><p>${_('Alle Geräte an {name} verlieren für etwa zwei Minuten die Verbindung.', { name: n.label })}</p><div class="btns">${WH.button(_('Neu starten'), { act: 'restartnow|' + n.id, kind: 'filled' })}${WH.button(_('Abbrechen'), { act: 'restart|' + n.id, kind: 'text' })}</div></div>`
		: h`<div class="btns" style="margin:0">${WH.button(_('Neu starten'), { act: 'restart|' + n.id, icon: 'restart_alt', kind: 'outlined' })}</div>`
});

// -------------------------------------------------------- connect once more

WH.does.again = async (id) => {
	const c = net.clients.get(id), w = WH.where(c, WH.net.store.index(net.readyAt)), n = w && WH.node(w.split('/')[0]);

	if (!n) return;
	try {
		const [r] = await n.call([['hostapd.' + w.slice(w.indexOf('/') + 1), 'del_client', { addr: c.mac, reason: 5, deauth: true, ban_time: 0 }]]);

		WH.say(r.error ? _('Das Gerät hat das abgelehnt.') : _('{name} verbindet sich neu', { name: WH.clientName(c) }));
	} catch (e) { WH.say(_('Das Gerät antwortet nicht.')); }
};

WH.clientPart({
	id: 'again', order: 8.5,
	html(c, i) {
		const w = WH.where(c, i), n = w && WH.node(w.split('/')[0]);

		if (!WH.isLive() || !n || WH.wired(c, i) || !able(n) || !n.has(`hostapd.${w.slice(w.indexOf('/') + 1)}.del_client`)) return null;
		return h`<div class="btns" style="margin:0">${WH.button(_('Neu verbinden lassen'), { act: 'again|' + c.id, icon: 'sync', kind: 'outlined' })}</div>`;
	}
});

})();
