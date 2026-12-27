// SPDX-License-Identifier: Apache-2.0
//
// Module "traffic": who moves how much data. The Wi-Fi counters are always
// there; with nlbwmon on the router the services are shown as well.

'use strict';

(() => {

const { h, _, net, num } = WH, st = net.store;

WH.page({ id: 'traffic', order: 5, icon: 'monitoring', title: () => _('Verkehr') });

WH.module({
	id: 'traffic',
	icon: 'monitoring',
	title: () => _('Dienste je Gerät'),
	about: () => _('Welches Gerät wofür wie viel überträgt, mit nlbwmon'),
	needs: ['wrthog.traffic'],
	when: (n) => !!(n.helper && n.helper.caps && n.helper.caps.nlbwmon),
	missing: () => _('nlbwmon fehlt'),
	pkg: 'nlbwmon',
	every: 24,

	ask: () => [['wrthog', 'traffic']],

	read(n, [r]) {
		if (r.error || !r.available) return;
		n.apps = {};
		Object.keys(r.hosts || {}).forEach((mac) => { n.apps[WH.idOf(mac)] = r.hosts[mac]; });
		WH.appsBy = n.id;
	}
});

WH.on('parts', (n) => { if (!n.helper.caps.nlbwmon) { n.apps = null; if (WH.appsBy === n.id) WH.appsBy = null; } });

const apps = () => { const n = WH.appsBy && WH.node(WH.appsBy); return n ? n.apps : null; };
const nice = (k) => k === '*' ? _('Übriges') : k;

// -------------------------------------------------------------- how much is it

let cache = {};

// megabit per second times seconds, summed up over the visible time
function volumes() {
	const [t0, t1] = WH.window(), key = net.readyAt + '/' + WH.view.range;

	if (cache.key === key) return cache;

	const a = Math.max(1, st.index(t0)), b = st.index(t1), T = st.T, by = [], hours = new Map();
	let all = 0;

	for (const c of net.clients.values()) {
		const d = st.get(`c/${c.id}/d`), u = st.get(`c/${c.id}/u`);
		let x = 0, y = 0, last = T[a - 1];

		if (!d) continue;
		for (let i = a; i <= b; i++) {
			if (d[i] == null && u[i] == null) continue;

			const s = Math.min(90, (T[i] - last) / 1000) * 125000, p = (d[i] || 0) * s, q = (u[i] || 0) * s, k = Math.floor(T[i] / 3600e3), e = hours.get(k) || [0, 0];

			last = T[i];
			x += p; y += q;
			e[0] += p; e[1] += q;
			hours.set(k, e);
		}
		if (x + y > 1e5) by.push({ c, d: x, u: y, sum: x + y });
		all += x + y;
	}
	by.sort((p, q) => q.sum - p.sum);
	return (cache = { key, by, all, hours, t0, t1 });
}

WH.special.hours = (el) => {
	const w = el.clientWidth, H = 150, v = volumes(), n = Math.max(1, Math.ceil(WH.view.range)), last = Math.floor(v.t1 / 3600e3), max = Math.max(1, ...Array.from(v.hours.values(), (x) => x[0] + x[1])), step = (w - 60) / n, bar = Math.min(28, step - 2), Y = (x) => x / max * (H - 34);
	let g = '';

	if (!w) return;
	for (const f of [0, 0.5, 1]) g += `<line class="grid" x1="0" x2="${w - 60}" y1="${H - 20 - Y(max * f)}" y2="${H - 20 - Y(max * f)}"/><text x="${w - 54}" y="${H - 16 - Y(max * f)}">${f ? WH.esc(WH.volume(max * f)) : '0'}</text>`;
	for (let k = 0; k < n; k++) {
		const hour = last - n + 1 + k, x = hour && v.hours.get(hour), px = k * step + (step - bar) / 2, at = new Date(hour * 3600e3).getHours();

		if (x) {
			const a = Y(x[0]), b = Y(x[1]), r = Math.min(4, bar / 2), top = H - 20 - a - b - (b > 1 ? 2 : 0);

			g += `<path d="M${px} ${H - 20}V${H - 20 - a}h${bar}V${H - 20}Z" fill="var(--down)"/>`;
			if (b > 1) g += `<path d="M${px} ${H - 22 - a}V${top + r}q0 -${r} ${r} -${r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${H - 22 - a}Z" fill="var(--up)"/>`;
			g += `<rect x="${k * step}" y="0" width="${step}" height="${H - 20}" fill="transparent" data-do="at|${Math.min(v.t1, (hour + 0.98) * 3600e3)}"><title>${WH.esc(`${at}:00, ${_('Download')} ${WH.volume(x[0])}, ${_('Upload')} ${WH.volume(x[1])}`)}</title></rect>`;
		}
		if (n > 12 ? at % 6 === 0 : n > 3 ? at % 2 === 0 : true) g += `<text x="${k * step + step / 2}" y="${H - 3}" text-anchor="middle">${at}:00</text>`;
	}
	el.innerHTML = `<svg width="${w}" height="${H}" role="img" aria-label="${WH.esc(_('Datenmenge je Stunde'))}">${g}</svg>`;
};

const period = () => { const [a, b] = WH.window(), s = (b - a) / 1000; return s < 120 ? _('letzte Minute') : s < 5400 ? _('letzte {n} Minuten', { n: Math.round(s / 60) }) : _('letzte {n} Stunden', { n: num(s / 3600) }); };

WH.card({
	page: 'traffic', id: 'hours', order: 10, wide: true,
	when: () => volumes().by.length > 0,
	html: () => { const v = volumes(); return h`${WH.head(_('Datenmenge im WLAN'))}<div class="panel"><h3>${WH.volume(v.all)}</h3><p>${period()}</p><div class="chart" data-draw="hours" data-rev="${v.key}" style="height:150px;margin-top:12px"></div><div class="legend"><span><i style="background:var(--down)"></i>${_('zu den Geräten')}</span><span><i style="background:var(--up)"></i>${_('von den Geräten')}</span></div></div>`; }
});

WH.card({
	page: 'traffic', id: 'who', order: 20,
	when: () => volumes().by.length > 0,
	html: () => { const v = volumes(); return h`${WH.head(_('Wer überträgt am meisten?'))}${WH.list(v.by.slice(0, 10).map((x) => WH.row({ icon: WH.clientIcon(x.c), title: WH.clientName(x.c), bar: x.sum / v.by[0].sum * 100, end: h`${WH.volume(x.sum)}<span>${WH.pct(x.sum / v.all * 100)}</span>`, act: 'open|client|' + x.c.id })))}`; }
});

// the same volume by kind of device and by your own tags
WH.card({
	page: 'traffic', id: 'kinds', order: 25,
	when: () => volumes().by.length > 2 && WH.allTags(volumes().by.map((x) => x.c)).length > 1,
	html: () => {
		const v = volumes(), sum = new Map();

		v.by.forEach((x) => WH.tagsOf(x.c).forEach((t) => sum.set(t, (sum.get(t) || 0) + x.sum)));

		const l = Array.from(sum).sort((a, b) => b[1] - a[1]).slice(0, 10);

		return h`${WH.head(_('Nach Art und Tag'))}${WH.list(l.map(([t, x]) => WH.row({ icon: WH.tagIcon(t), title: WH.tagName(t), bar: x / l[0][1] * 100, end: h`${WH.volume(x)}<span>${WH.pct(x / v.all * 100)}</span>`, act: 'showtag|' + t })))}`;
	}
});

WH.card({
	page: 'traffic', id: 'apps', order: 30,
	when: () => !!apps() && Object.keys(apps()).length > 0 && !WH.contentOf(),
	html() {
		const sum = {}, a = apps();

		for (const id of Object.keys(a)) for (const k of Object.keys(a[id])) sum[k] = (sum[k] || 0) + a[id][k][0] + a[id][k][1];

		const l = Object.keys(sum).sort((x, y) => (x === '*') - (y === '*') || sum[y] - sum[x]).slice(0, 10), top = Math.max(1, ...l.map((k) => sum[k]));

		return h`${WH.head(_('Wofür?'))}${WH.list(l.map((k) => WH.row({ title: nice(k), bar: sum[k] / top * 100, end: WH.volume(sum[k]) })))}<p class="note">${_('Gezählt von nlbwmon auf {name} seit Beginn des laufenden Zeitraums. Die Dienste werden am Port erkannt, verschlüsselte Inhalte bleiben verborgen.', { name: WH.nodeName(WH.appsBy) })}</p>`;
	}
});

WH.card({
	page: 'traffic', id: 'more', order: 40,
	when: () => !WH.contentOf() && volumes().by.length > 0,
	html: () => h`${WH.head(_('Mehr sehen'))}${WH.list([WH.row({ icon: 'travel_explore', tone: 'primary', title: _('Wofür wird das Internet genutzt?'), sub: _('Video, Spiele, Cloud oder Updates, je Gerät. Dafür läuft auf dem Router die Inhaltsanalyse.'), wrap: true, more: true, act: 'open|module|content' })])}`
});

WH.clientPart({
	id: 'apps', order: 7,
	html(c) {
		const a = apps() && apps()[c.id];

		if (!a || WH.contentOf()) return null;

		const size = (k) => a[k][0] + a[k][1], l = Object.keys(a).sort((x, y) => (x === '*') - (y === '*') || size(y) - size(x)).slice(0, 6), top = Math.max(1, ...l.map(size));

		return h`<h3>${_('Was das Gerät macht')}</h3>${WH.list(l.map((k) => WH.row({ title: nice(k), bar: size(k) / top * 100, end: WH.volume(size(k)) })))}`;
	}
});

})();
