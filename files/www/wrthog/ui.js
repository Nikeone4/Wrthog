// SPDX-License-Identifier: Apache-2.0
//
// Wrthog shell in the manner of an iPhone app: navigation, tabs, cards, lists,
// charts, time bar, sheets. Pages are put together from whatever cards the
// modules offer, so a page or a tab without cards does not show up at all.
// There are three levels and never more: page, tab, sheet.

'use strict';

(() => {

const { h, raw, esc, _, net, clamp, num } = WH;
const $ = WH.$ = (s, root) => (root || document).querySelector(s);

// -------------------------------------------------------------------- state

const S = WH.view = { page: 'home', tab: {}, t: null, range: 24, sheet: null, filter: 'all', sort: 'score', q: '' };

WH.isLive = () => S.t === null;
// index of the sample that is on screen
WH.i = () => net.store.index(S.t === null ? net.readyAt : S.t);

const two = (n) => String(n).padStart(2, '0');
WH.clock = (t) => { const d = new Date(t); return two(d.getHours()) + ':' + two(d.getMinutes()); };
WH.when = (t) => (new Date(t).toDateString() === new Date().toDateString() ? '' : _('gestern') + ' ') + WH.clock(t);
WH.span = (s) => s == null ? '–' : (s < 5400 ? _('{n} min', { n: Math.max(1, Math.round(s / 60)) }) : s < 172800 ? _('{n} h', { n: num(s / 3600) }) : _('{n} Tage', { n: num(s / 86400) })).replace(' ', '\u00a0');
// numbers and units stay together on one line
const unit = (v, u) => v + '\u00a0' + u;

WH.rate = (m) => m == null ? '–' : m >= 1000 ? unit(num(m / 1000, 1), 'Gbit/s') : m >= 10 ? unit(num(m), 'Mbit/s') : m >= 0.1 ? unit(num(m, 1), 'Mbit/s') : unit(num(m * 1000), 'kbit/s');
// speed of a cable: 1 Gbit/s, 2.5 Gbit/s, 100 Mbit/s
WH.speed = (m) => m >= 1000 ? unit(num(m / 1000, m % 1000 ? 1 : 0), 'Gbit/s') : unit(num(m), 'Mbit/s');
WH.volume = (b) => b >= 1e12 ? unit(num(b / 1e12, 1), 'TB') : b >= 1e9 ? unit(num(b / 1e9, b < 1e11 ? 1 : 0), 'GB') : b >= 1e6 ? unit(num(b / 1e6), 'MB') : unit(num(b / 1e3), 'kB');
WH.dbm = (v) => v == null ? '–' : unit('−' + num(Math.abs(Math.round(v))), 'dBm');
WH.ms = (v) => v == null ? '–' : unit(num(v, v < 10 ? 1 : 0), 'ms');
WH.pct = (v) => v == null ? '–' : unit(num(v), '%');

// --------------------------------------------------------------- components

const icon = WH.icon = (name, cls) => raw(`<svg class="i ${cls || ''}" viewBox="0 -960 960 960" aria-hidden="true"><path d="${WH.icons[name] || WH.icons.devices_other}"/></svg>`);

// what a symbol stands for has the same colour everywhere
const TINT = {};
const tint = (c, names) => names.split(' ').forEach((n) => { TINT[n] = `var(--t-${c})`; });

tint('green', 'mobile tablet_mac watch stadia_controller call group shield lock');
tint('gray', 'laptop_mac desktop_windows router dns memory devices_other print deployed_code hub');
tint('purple', 'tv cast movie videocam');
tint('red', 'speaker music_note');
tint('orange', 'power lightbulb thermostat local_laundry_service kitchen oven_gen vacuum home_iot_device bolt solar_power ev_station mode_fan');
tint('teal', 'yard pets toys directions_car forum');

const act = (o) => o.act ? h` data-do="${o.act}"` : '';

// one entry of a list: { icon, tone, color, title, sub, end, act, wrap }
WH.row = (o) => {
	const tag = raw(o.act ? 'button' : 'div');

	return h`<${tag} class="row ${o.act ? 'tap' : ''} ${o.wrap ? 'wrap' : ''}"${act(o)}>
		${o.icon ? h`<span class="lead ${o.tone || ''}"${o.color || ((!o.tone || o.tone === 'primary') && TINT[o.icon]) ? h` style="background:${o.color || TINT[o.icon]}"` : ''}>${icon(o.icon)}</span>` : ''}
		<span class="mid"><span class="t">${o.title}</span>${o.sub ? h`<span class="s">${o.sub}</span>` : ''}${o.bar != null ? h`<span class="meter"><i style="width:${clamp(o.bar, 1, 100)}%;${o.barColor ? raw('background:' + o.barColor) : ''}"></i></span>` : ''}</span>
		${o.end ? h`<span class="end">${o.end}</span>` : ''}${o.more ? icon('chevron_right', 'more') : ''}</${tag}>`;
};

WH.list = (rows, empty) => rows.length ? h`<div class="list">${rows}</div>` : h`<div class="list"><p class="none">${empty || _('Nichts vorhanden.')}</p></div>`;
WH.head = (title, action) => h`<div class="head"><h2>${title}</h2>${action || ''}</div>`;
WH.button = (label, o) => h`<button class="btn ${o.kind || 'tonal'} tap" data-do="${o.act}"${o.off ? raw(' disabled') : ''}>${o.icon ? icon(o.icon) : ''}<span>${label}</span></button>`;
WH.chips = (items, current, name) => h`<div class="chips" role="group">${items.map(([k, l]) => h`<button class="chip tap" data-do="${name}|${k}" aria-pressed="${String(k === current)}">${k === current ? icon('check') : ''}${l}</button>`)}</div>`;
WH.segments = (items, current, name) => h`<div class="segs" role="group">${items.map(([k, l]) => h`<button class="tap" data-do="${name}|${k}" aria-pressed="${String(k === current)}">${l}</button>`)}</div>`;
WH.facts = (list) => h`<dl class="facts">${list.filter(Boolean).map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;

WH.tone = (v) => v >= 75 ? 'good' : v >= 50 ? 'warn' : 'bad';
WH.word = (v) => v >= 88 ? _('sehr gut') : v >= 75 ? _('gut') : v >= 50 ? _('mäßig') : _('schwach');
WH.badge = (v) => v == null ? '' : h`<span class="score ${WH.tone(v)}">${WH.pct(v)}</span>`;

// round gauge with the number inside
WH.ring = (v, label) => {
	const r = 42, c = 2 * Math.PI * r, on = clamp(v, 0, 100) / 100 * c, gap = v > 3 && v < 97 ? 7 : 0;

	return h`<div class="ring ${WH.tone(v)}" role="img" aria-label="${label || num(v) + ' %'}"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="${r}" stroke-dasharray="${Math.max(0, c - on - 2 * gap)} ${c}" transform="rotate(${-90 + (on + gap) / c * 360} 50 50)"/><circle class="on" cx="50" cy="50" r="${r}" stroke-dasharray="${Math.max(0.1, on)} ${c}" transform="rotate(-90 50 50)"/></svg><b>${num(v)}<small>%</small></b></div>`;
};

WH.steps = (list) => h`<div class="list steps">${list.map((s) => h`<div class="row wrap"><span class="lead small ${s.tone}">${icon(s.tone === 'good' ? 'check' : s.tone === 'wait' ? 'hourglass_empty' : 'priority_high')}</span><span class="mid"><span class="t">${s.title}</span><span class="s">${s.text}</span>${s.bar == null ? '' : h`<span class="meter"><i style="width:${clamp(s.bar, 2, 100)}%;background:var(--${s.tone === 'bad' ? 'error' : s.tone})"></i></span>`}</span></div>`)}</div>`;

// ------------------------------------------------------------------- charts

const charts = new Map();

// { h, series: [{ name, key or data, color, fill }], min, max, ticks, unit, digits, limit, limitText, label }
WH.chart = (id, o) => {
	charts.set(id, o);
	return h`<div class="chart" data-chart="${id}" style="height:${o.h || 140}px"></div>`;
};

const span = WH.window = () => {
	const T = net.store.T, to = net.readyAt || Date.now();

	return [Math.max(T.length ? T[0] : to, to - S.range * 3600e3), to];
};

function draw(el) {
	const o = charts.get(el.dataset.chart), w = el.clientWidth, H = o && (o.h || 140), st = net.store, [t0, t1] = span();

	if (!o || !w) return;

	const a = Math.max(0, st.index(t0)), b = st.index(t1), T = st.T;

	if (b - a < 2) { el.innerHTML = `<p class="none">${esc(_('Die Messung läuft an …'))}</p>`; return; }

	const right = 42, bottom = 20, X = (t) => (t - t0) / (t1 - t0) * (w - right), rows = o.series.map((s) => (s.data || (s.key && st.get(s.key)) || []).map ? s.data || st.get(s.key) || [] : []);
	let top = -Infinity;

	rows.forEach((d) => { for (let i = a; i <= b; i++) if (d[i] != null && d[i] > top) top = d[i]; });

	const lo = o.min == null ? 0 : o.min, hi = o.max == null ? Math.max(top * 1.12, o.floor || 0.5) : o.max, Y = (y) => 6 + (1 - (clamp(y, lo, hi) - lo) / (hi - lo)) * (H - bottom - 10);
	const digits = o.digits == null ? (hi < 5 && lo === 0 ? 1 : 0) : o.digits;
	let g = '';

	for (const y of o.ticks || [lo, (lo + hi) / 2, hi]) g += `<line class="grid" x1="0" x2="${w - right}" y1="${Y(y).toFixed(1)}" y2="${Y(y).toFixed(1)}"/><text x="${w - right + 8}" y="${(Y(y) + 4).toFixed(1)}">${num(y, digits)}</text>`;

	const hours = (t1 - t0) / 3600e3;

	if (hours < 1.5) g += `<text x="0" y="${H - 3}">${WH.clock(t0)}</text><text x="${w - right}" y="${H - 3}" text-anchor="end">${WH.clock(t1)}</text>`;
	else {
		const every = hours > 12 ? 6 : hours > 4 ? 2 : 1, d = new Date(t0);

		d.setMinutes(0, 0, 0);
		for (let t = d.getTime(); t <= t1; t += 3600e3) if (t > t0 && new Date(t).getHours() % every === 0 && X(t) > 20 && X(t) < w - right - 20) g += `<text x="${X(t).toFixed(1)}" y="${H - 3}" text-anchor="middle">${new Date(t).getHours()}:00</text>`;
	}

	for (const z of o.bands ? o.bands(t0, t1) : []) g += `<rect class="band" x="${X(z[0]).toFixed(1)}" y="4" width="${Math.max(3, X(z[1]) - X(z[0])).toFixed(1)}" height="${H - bottom - 6}"/>`;
	if (o.limit != null) g += `<line class="limit" x1="0" x2="${w - right}" y1="${Y(o.limit)}" y2="${Y(o.limit)}"/><text class="limit" x="2" y="${Y(o.limit) - 5}">${esc(o.limitText || '')}</text>`;

	rows.forEach((d, k) => {
		const s = o.series[k];
		let p = '', area = '', from = null, last = 0;

		const close = () => { if (from !== null) area += `L${X(last).toFixed(1)} ${Y(lo)}L${from.toFixed(1)} ${Y(lo)}Z`; };

		for (let i = a; i <= b; i++) {
			if (d[i] == null) continue;

			const x = X(Math.max(t0, T[i])), pt = x.toFixed(1) + ' ' + Y(d[i]).toFixed(1);

			if (!last || T[i] - last > 200e3) { close(); p += 'M' + pt; area += 'M' + pt; from = x; } else { p += 'L' + pt; area += 'L' + pt; }
			last = T[i];
		}
		close();
		if (s.fill && area) g += `<path d="${area}" fill="${s.color}" opacity=".18"/>`;
		if (p) g += `<path d="${p}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
	});

	const at = WH.i(), cx = clamp(X(T[at] || t1), 0, w - right);

	if (T[at] >= t0) {
		g += `<line class="cursor" x1="${cx}" x2="${cx}" y1="2" y2="${H - bottom}"/>`;
		rows.forEach((d, k) => { if (d[at] != null) g += `<circle cx="${cx}" cy="${Y(d[at])}" r="4.500" fill="${o.series[k].color}" class="dot"/>`; });
	}

	el.innerHTML = `<svg width="${w}" height="${H}" role="img" aria-label="${esc(o.label || '')}">${g}</svg>`;

	const find = (e) => st.index(t0 + clamp((e.clientX - el.getBoundingClientRect().left) / (w - right), 0, 1) * (t1 - t0));

	el.onclick = (e) => { const i = find(e); WH.setTime(i >= b - 1 ? null : T[Math.max(a, i)]); };
	el.onpointermove = (e) => {
		if (e.pointerType !== 'mouse') return;

		const i = Math.max(a, find(e));
		let tip = $('.tip', el);

		if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; el.append(tip); }
		tip.style.left = clamp(X(T[i]), 84, w - 84) + 'px';
		tip.textContent = WH.when(T[i]) + ' · ' + rows.map((d, k) => (rows.length > 1 ? o.series[k].name + ' ' : '') + (d[i] == null ? '–' : num(d[i], Math.abs(d[i]) < 10 ? 1 : 0) + ' ' + o.unit)).join(' · ');
	};
	el.onpointerleave = () => { const tip = $('.tip', el); if (tip) tip.remove(); };
}

const resize = new ResizeObserver((list) => list.forEach((e) => paintSpecial(e.target)));
const special = WH.special = {};   // name -> function(element), for pictures drawn by modules

function paintSpecial(el) {
	if (el.dataset.chart) draw(el);
	else if (el.dataset.draw && special[el.dataset.draw]) special[el.dataset.draw](el);
}

function drawAll(root) {
	root.querySelectorAll('[data-chart],[data-draw]').forEach((el) => {
		if (!el._seen) { el._seen = true; resize.observe(el); }
		paintSpecial(el);
	});
}

// ------------------------------------------------------- pages out of cards

const pages = WH.pages = [], cards = [], sheets = WH.sheets = {}, does = WH.does = {};

// several modules may ask for the same page
WH.page = (p) => { if (pages.some((x) => x.id === p.id)) return; pages.push(p); pages.sort((a, b) => a.order - b.order); };
// { page, tab, id, order, when(), html(), wide }
WH.card = (c) => { cards.push(c); cards.sort((a, b) => a.order - b.order); };

// the tabs of a page. A card that names none belongs to the first one.
const TABS = WH.tabs = {
	devices: [['clients', () => _('Clients')], ['infra', () => _('Infrastruktur')]],
	wifi: [['ssids', () => _('Funknetze')], ['channels', () => _('Kanäle')], ['roaming', () => _('Roaming')]],
	net: [['plan', () => _('Plan')], ['nets', () => _('Netze')], ['line', () => _('Internet')]],
	traffic: [['use', () => _('Nutzung')], ['rules', () => _('Regeln')], ['filter', () => _('Filter')]],
	setup: [['access', () => _('Zugang')], ['updates', () => _('Updates')], ['backup', () => _('Sicherung')], ['services', () => _('Dienste')], ['diagnose', () => _('Diagnose')]]
};
const tabOf = (c) => c.tab || (TABS[c.page] ? TABS[c.page][0][0] : null);
const cardsOf = (id, tab) => cards.filter((c) => c.page === id && (!tab || tabOf(c) === tab) && (!c.when || c.when()));
const visible = () => pages.filter((p) => !p.hidden && cardsOf(p.id).length);

WH.tabsOf = (id) => (TABS[id] || []).filter(([t]) => cardsOf(id, t).length);

// { id, order, when(), icon, value(), text(), act }: the small squares of the
// first page, never more than four
const tiles = [];

WH.tile = (t) => { tiles.push(t); tiles.sort((a, b) => a.order - b.order); };

const tilesNow = () => tiles.filter((t) => !t.when || t.when()).slice(0, 4);

WH.card({
	page: 'home', id: 'tiles', order: 15,
	when: () => tilesNow().length > 1,
	html: () => h`<div class="tiles">${tilesNow().map((t) => h`<button class="tile tap" data-do="${t.act()}">${icon(t.icon)}<span><b>${t.value()}</b><span>${t.text()}</span></span></button>`)}</div>`
});

// an empty place for the time bar, right below the picture of the line
WH.card({ page: 'home', id: 'time', order: 11, when: () => long(), html: () => '' });

let pressed = false, pressedAt = 0, release = 0, late = false;

// Areas stay in the bar once they were there. Values may be missing for a round,
// and a bar that grows or shrinks moves the buttons away under the finger.
const known = new Set(), real = new Set(), since = Date.now();

function areas() {
	const live = WH.transport === WH.live;

	if (!known.size && live) (WH.keep('areas') || []).forEach((id) => known.add(id));
	visible().forEach((p) => { known.add(p.id); real.add(p.id); });
	if (live && net.readyAt && Date.now() - since > 60e3) {
		const now = Array.from(real);

		if (String(now) !== String(WH.keep('areas') || [])) WH.keep('areas', now);
	}
	return pages.filter((p) => !p.hidden && (known.has(p.id) || p.id === S.page));
}

// the same for the tabs of a page
const knownTabs = new Set();

function tabsNow(id) {
	WH.tabsOf(id).forEach(([t]) => knownTabs.add(id + '/' + t));
	return (TABS[id] || []).filter(([t]) => knownTabs.has(id + '/' + t) || S.tab[id] === t);
}

// Update only what changed. Text being typed and pressed buttons stay untouched.
function paint(root, parts) {
	const old = new Map(Array.from(root.children, (e) => [e.dataset.key, e])), busy = document.activeElement;
	let next = root.firstElementChild;

	for (const p of parts) {
		let e = old.get(p.key);

		if (!e) { e = document.createElement('section'); e.dataset.key = p.key; e.className = 'card' + (p.wide ? ' wide' : ''); }

		const s = String(p.html), typing = e.contains(busy) && /^(INPUT|SELECT|TEXTAREA)$/.test(busy.tagName) && busy.type !== 'range';

		if (e._html !== s && !typing && !(pressed && e.contains(pressed))) {
			const f = e.contains(busy) && busy.dataset ? busy.dataset.do : null, scrolled = Array.from(e.querySelectorAll('.chips'), (c) => c.scrollLeft);

			e.innerHTML = e._html = s;
			e.querySelectorAll('.chips').forEach((c, i) => { c.scrollLeft = scrolled[i] || 0; });
			if (f) { const b = Array.from(e.querySelectorAll('[data-do]')).find((x) => x.dataset.do === f); if (b) b.focus({ preventScroll: true }); }
		}
		if (next === e) next = next.nextElementSibling; else root.insertBefore(e, next);
		old.delete(p.key);
	}
	old.forEach((e) => e.remove());
	drawAll(root);
}

let queued = 0;

const render = WH.render = () => {
	cancelAnimationFrame(queued);
	// new values wait until the finger is up, so nothing moves away under it
	queued = requestAnimationFrame(() => { if (pressed && Date.now() - pressedAt < 5000) late = true; else renderNow(); });
};

// The connection may hiccup: keep the page for a while instead of covering it.
let lost = 0;

function covered() {
	if (net.entry.state !== 'down') { lost = 0; return net.entry.state !== 'ok'; }
	lost = lost || Date.now();
	return !net.readyAt || Date.now() - lost > 20e3;
}

// Safari does not hold the position when something above grows or shrinks.
function hold(root, change) {
	const top = root.scrollTop, edge = root.getBoundingClientRect().top;
	const e = top > 0 && Array.from(root.children).find((x) => x.getBoundingClientRect().bottom > edge), at = e && e.getBoundingClientRect().top;

	change();
	if (!e || !e.isConnected) return;

	const off = e.getBoundingClientRect().top - at;

	if (Math.abs(off) >= 1) root.scrollTop += off;
}

let drawn = '', bar = '', strips = '';

function renderNow() {
	if (!net.entry) return;

	const login = net.entry.state === 'login', cover = covered();

	late = false;

	document.body.classList.toggle('locked', cover);
	$('#gate').hidden = !login;
	if (login && net.entry.stale && !$('#problem').textContent) $('#problem').textContent = _('Nach dem Update bitte einmal neu anmelden.');
	$('#wait').hidden = login || !cover;
	if (net.entry.state === 'down') $('#wait p').textContent = _('Keine Verbindung. Ich versuche es weiter.');
	if (cover) return;

	if (!pages.some((p) => p.id === S.page)) S.page = pages[0].id;

	const page = pages.find((p) => p.id === S.page), gone = net.entry.state === 'down', shown = areas();

	const tabs = tabsNow(page.id), tab = (tabs.find(([t]) => t === S.tab[page.id]) || tabs[0] || [null])[0], strip = $('#tabs');
	const names = tabs.length > 1 ? page.id + tabs.map(([t, title]) => t + title()).join('|') : '';

	document.body.dataset.page = page.id;
	if (strips !== names) {
		strips = names;
		strip.innerHTML = names ? String(h`${tabs.map(([t, title]) => h`<button data-do="go|${page.id}|${t}">${title()}</button>`)}`) : '';
		strip.hidden = !names;
	}
	// only mark the button, do not replace what was just tapped
	if (names) tabs.forEach(([t], i) => { if (t === tab) strip.children[i].setAttribute('aria-current', 'true'); else strip.children[i].removeAttribute('aria-current'); });

	const waiting = Array.from(net.nodes.values()).filter((n) => n.state === 'login' || n.state === 'found' || (n.state === 'seen' && !n.foreign)).length;

	// the settings have their own button at the top of a phone
	const all = shown.concat(pages.filter((p) => p.id === 'setup')), nav = all.map((p) => p.id + p.title()).join('|');

	if (bar !== nav) {
		bar = nav;
		$('#nav').innerHTML = String(h`<div class="brand"><svg class="logo" aria-hidden="true"><use href="#logo"/></svg>Wrthog</div>${all.map((p) => h`<button class="tap ${p.hidden ? 'sys' : ''}" data-do="go|${p.id}"><span class="sign">${icon(p.icon)}</span><span>${p.title()}</span></button>`)}`);
	}
	all.forEach((p, i) => {
		const b = $('#nav').children[i + 1], on = p === page, count = p.hidden && waiting ? waiting : 0;

		if (b._on !== on) {
			b._on = on;
			if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
			b.firstElementChild.innerHTML = String(icon(on ? p.icon + '_fill' : p.icon));
		}
		if ((b._count || 0) !== count) {
			b._count = count;
			if ($('i', b)) $('i', b).remove();
			if (count) b.insertAdjacentHTML('beforeend', `<i>${count}</i>`);
		}
	});

	$('#title').textContent = page.title();
	$('#source').textContent = gone ? _('Keine Verbindung. Ich versuche es weiter.') : WH.demo && WH.transport === WH.demo ? _('Beispielnetz, erfundene Werte') : _('über {name}', { name: net.entry.label });
	const gear = String(h`${icon(S.page === 'setup' ? 'settings_fill' : 'settings')}${waiting ? h`<i>${waiting}</i>` : ''}`);

	if ($('#gear')._html !== gear) $('#gear').innerHTML = $('#gear')._html = gear;

	const time = $('#time');

	// the bar must not vanish together with a card
	if (page.id !== 'home' && time.parentNode !== document.body) document.body.append(time);

	const root = $('#page'), here = page.id + '/' + tab, same = drawn === here;

	// while the connection is gone, the last values stay
	if (!gone || !same) {
		const parts = cardsOf(page.id, tab).map((c) => ({ key: c.id, wide: c.wide, html: c.html() }));

		if (!parts.length) parts.push({ key: 'empty', wide: true, html: h`<div class="panel"><p>${_('Hier fehlen gerade Werte. Sie erscheinen, sobald sie da sind.')}</p></div>` });
		if (same) hold(root, () => paint(root, parts));
		else {
			// a page that is still gliding would carry its speed into the next one
			root.style.overflowY = 'hidden';
			paint(root, parts);
			root.scrollTop = 0;
			root.style.overflowY = '';
			drawn = here;
		}
	}

	const slot = page.id === 'home' && $('#page [data-key=time]');

	if (slot && time.parentNode !== slot) slot.append(time);
	paintSheet();
	paintTime();
}

WH.on('change', render);

// -------------------------------------------------------------------- sheet

function paintSheet(fresh) {
	const el = $('#sheet'), s = S.sheet && sheets[S.sheet.id] && sheets[S.sheet.id](S.sheet.arg);

	document.body.classList.toggle('with-sheet', !!s);
	if (!s) { el.hidden = true; $('#sheet .in').innerHTML = ''; return; }
	el.hidden = false;
	$('#sheet h2').textContent = s.title;
	paint($('#sheet .in'), s.parts.filter(Boolean));
	if (fresh) { $('#sheet .in').scrollTop = 0; $('#close').focus({ preventScroll: true }); }
}

WH.open = (id, arg) => { if (sheets.leave) sheets.leave(); S.sheet = { id, arg }; WH.emit('sheet', id); paintSheet(true); };
WH.close = () => { if (sheets.leave) sheets.leave(); S.sheet = null; WH.emit('sheet', null); render(); };

// ----------------------------------------------------------------- time bar

WH.setTime = (t) => { S.t = t; renderNow(); };

const long = () => { const [a, b] = span(); return b - a > 180e3; };

// On the first page the bar belongs to the picture of the line. Elsewhere it
// only floats in when somebody looks at the past.
function paintTime() {
	const [t0, t1] = span(), live = S.t === null, on = long() && (S.page === 'home' || !live);

	$('#time').hidden = !on;
	document.body.classList.toggle('past', on && S.page !== 'home');
	document.body.classList.toggle('timed', on && S.page === 'home');
	if (!on) return;
	if (!live && S.t < t0) S.t = t0;

	const slider = $('#slider'), at = live ? 1000 : Math.round((S.t - t0) / (t1 - t0) * 1000);

	if (document.activeElement !== slider || !pressed) slider.value = at;
	slider.setAttribute('aria-valuetext', live ? _('jetzt') : WH.when(S.t));
	$('#live').className = 'btn tap ' + (live ? 'filled' : 'tonal');
	$('#live span').textContent = live ? 'Live' : WH.when(S.t);
	$('#range').textContent = S.range + ' h';

	const el = $('#track svg'), st = net.store, d = st.get('w/d') && st.get('w/d').some((x) => x != null) ? st.get('w/d') : st.get('a/d') || [], a = Math.max(0, st.index(t0)), b = st.index(t1), w = 300;
	let top = 0.5, p = 'M0 32';

	for (let i = a; i <= b; i++) if (d[i] > top) top = d[i];
	for (let i = a; i <= b; i++) p += `L${((Math.max(t0, st.T[i]) - t0) / (t1 - t0) * w).toFixed(1)} ${(31 - Math.sqrt((d[i] || 0) / top) * 29).toFixed(1)}`;

	const bad = WH.outages ? WH.outages(t0, t1) : [];

	el.innerHTML = `<path d="${p}L${w} 32Z"/>` + bad.map((z) => `<rect x="${(z[0] - t0) / (t1 - t0) * w}" y="0" width="${Math.max(1.5, (z[1] - z[0]) / (t1 - t0) * w)}" height="32"/>`).join('');
}

// ---------------------------------------------------------------- messages

let undo = null, barTimer = 0;

WH.say = (text, back) => {
	undo = back || null;
	$('#snack').innerHTML = String(h`<div role="status"><span>${text}</span>${back ? h`<button class="tap" data-do="undo">${_('Rückgängig')}</button>` : ''}</div>`);
	clearTimeout(barTimer);
	barTimer = setTimeout(() => { $('#snack').innerHTML = ''; }, 5000);
};

does.undo = () => { const f = undo; $('#snack').innerHTML = ''; if (f) f(); };

// ------------------------------------------------------------------ actions

const place = (hash) => { const [id, tab] = hash.replace(/^#/, '').split('/'); if (!pages.some((p) => p.id === id)) return false; S.page = id; S.tab[id] = tab || null; return true; };

does.go = (id, tab) => { place(id + '/' + (tab || '')); S.sheet = null; WH.emit('sheet', null); if (sheets.leave) sheets.leave(); location.hash = id + (tab ? '/' + tab : ''); drawn = ''; renderNow(); };
does.setup = () => does.go(S.page === 'setup' ? 'home' : 'setup');
does.open = (id, ...arg) => WH.open(id, arg.length ? arg.join('|') : undefined);
does.close = () => WH.close();
does.live = () => WH.setTime(null);
does.at = (t) => { const v = +t, st = net.store; if (st.T.length && v < span()[0]) S.range = 24; WH.setTime(v); };
does.range = () => { S.range = S.range === 24 ? 1 : S.range === 1 ? 6 : 24; renderNow(); };
does.filter = (k) => { S.filter = k; if (k === 'all') S.tag = S.net = null; renderNow(); };
does.sort = (k) => { S.sort = k; renderNow(); };
does.copy = async (what) => {
	const el = $('#' + what);

	try { await navigator.clipboard.writeText(el.textContent); WH.say(_('Kopiert')); } catch (e) {
		// plain http has no clipboard access: select the text instead
		const r = document.createRange();

		r.selectNodeContents(el);
		getSelection().removeAllRanges();
		getSelection().addRange(r);
		WH.say(_('Markiert, jetzt kopieren'));
	}
};

document.addEventListener('click', (e) => {
	const b = e.target.closest && e.target.closest('[data-do]');

	if (!b || b.disabled) return;

	const [name, ...args] = b.dataset.do.split('|');

	pressed = false;

	if (does[name]) does[name](...args);
	if (late) render();
});

// ripple and "do not touch what is being pressed"
document.addEventListener('pointerdown', (e) => {
	// the last tap must not end this one
	clearTimeout(release);
	pressed = e.target;
	pressedAt = Date.now();

	const b = e.target.closest && e.target.closest('.tap');

	if (!b || b.disabled || b instanceof SVGElement || matchMedia('(prefers-reduced-motion:reduce)').matches) return;

	const r = b.getBoundingClientRect(), d = Math.hypot(r.width, r.height) * 2, s = document.createElement('span');

	s.className = 'ripple';
	s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
	b.append(s);
	setTimeout(() => s.remove(), 550);
}, true);

for (const n of ['pointerup', 'pointercancel']) document.addEventListener(n, () => {
	clearTimeout(release);
	release = setTimeout(() => { pressed = false; if (late) render(); }, 350);
}, true);

document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && S.sheet) WH.close();
	if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof SVGElement && e.target.closest('[data-do]')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
});

document.addEventListener('input', (e) => {
	const el = e.target;

	if (el.id === 'slider') {
		const [t0, t1] = span();

		WH.setTime(el.value >= 998 ? null : t0 + el.value / 1000 * (t1 - t0));
	}
	else if (el.dataset.input && WH.inputs[el.dataset.input]) WH.inputs[el.dataset.input](el.value, el);
});

document.addEventListener('change', (e) => {
	const el = e.target;

	if (el.dataset.change && WH.inputs[el.dataset.change]) WH.inputs[el.dataset.change](el.type === 'checkbox' ? el.checked : el.value, el);
});

WH.inputs = {};

addEventListener('hashchange', () => {
	const now = S.page + (S.tab[S.page] ? '/' + S.tab[S.page] : '');

	if (location.hash.slice(1) !== now && place(location.hash)) { S.sheet = null; WH.emit('sheet', null); renderNow(); }
});

// ------------------------------------------------------------------- set up

WH.on('boot', () => {
	document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = _(e.dataset.t); });
	document.querySelectorAll('[data-label]').forEach((e) => e.setAttribute('aria-label', _(e.dataset.label)));
	document.querySelectorAll('[data-icon]').forEach((e) => { e.innerHTML = String(icon(e.dataset.icon)); });
	place(location.hash);

	$('#gate').onsubmit = async (e) => {
		e.preventDefault();

		const button = $('#gate button'), field = $('#password');

		button.disabled = true;
		$('#problem').textContent = '';
		WH.password = field.value;
		WH.stay = $('#stay').checked;

		try {
			if (await WH.enter()) field.value = '';
			else $('#problem').textContent = net.entry.state === 'down' ? _('Das Gerät antwortet nicht.') : _('Das Passwort stimmt nicht.');
		} catch (x) { $('#problem').textContent = _('Das Gerät antwortet nicht.'); }
		button.disabled = false;
	};
	render();
});

})();
