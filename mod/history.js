// SPDX-License-Identifier: Apache-2.0
//
// Module "history": the last hours from the memory of the devices, so that
// charts are filled right after opening the page.

'use strict';

(() => {

const { _, net } = WH, st = net.store;

// inverse of the encoding in wrthogd: one printable character per minute
const code = (s, i) => { const v = s.charCodeAt(i) - 35; return v >= 0 ? v : null; };
const unlog = (v, scale) => { const w = v / scale, e = Math.floor(w); return 2 ** e * (1 + w - e) - 1; };
const rate = (v) => unlog(v, 4.5) / 1000, ms = (v) => unlog(v, 6) / 10, pct = (v) => Math.min(100, v / 0.9);

WH.unpack = { code, rate, ms, pct };

const DAY = 24 * 3600e3;

function take(n, r) {
	if (r.error || !r.n || r.step !== 60) return;

	const first = r.t - r.n + 1, shift = (n.offset || 0) * 1000, now = Date.now(), times = [];

	for (let j = 0; j < r.n; j++) times.push((first + j) * 60e3 + shift);

	const from = Math.max(0, times.findIndex((t) => t > now - DAY)), used = times.slice(from).filter((t) => t <= now);

	if (!used.length) return;
	st.merge(used);

	const at = used.map((t) => st.index(t));
	const fill = (key, s, f) => {
		if (!s) return;

		const row = st.row(key), skip = from + s.length - r.n;

		at.forEach((i, j) => { const v = code(s, j + skip); if (v !== null && row[i] == null) row[i] = f(v); });
	};

	for (const mac of Object.keys(r.c || {})) {
		const x = r.c[mac], c = WH.client(mac), k = `c/${c.id}/`, w = st.row(k + 'w'), s = st.row(k + 's'), d = st.row(k + 'd'), u = st.row(k + 'u'), skip = from + x.r.length - r.n;

		at.forEach((i, j) => {
			const v = code(x.r, j + skip), q = code(x.s, j + skip);

			// two devices can report the same minute: the stronger signal is the newer one
			if (v === null || q === null || (w[i] != null && s[i] != null && s[i] >= -(q + 20))) return;

			const a = code(x.d, j + skip), b = code(x.u, j + skip);

			w[i] = n.id + '/' + r.names[v];
			s[i] = -(q + 20);
			d[i] = a === null ? null : rate(a);
			u[i] = b === null ? null : rate(b);
			if (!(c.seenAt > st.T[i])) c.seenAt = st.T[i];
		});
	}

	for (const dev of Object.keys(r.r || {})) fill(`r/${n.id}/${dev}`, r.r[dev], pct);
	fill(`n/${n.id}/l`, r.l, pct);
	fill(`n/${n.id}/m`, r.m, pct);

	if (r.w && r.w.p) {
		fill('w/p', r.w.p, (v) => r.wans[v]);
		fill('w/d', r.w.d, rate);
		fill('w/u', r.w.u, rate);
		fill('w/l', r.w.l, ms);
		fill('w/x', r.w.x, pct);
	}

	n.slot = r.t;
	return at;
}

const busy = new Set();

async function load(n) {
	if (!n.online || !n.has('wrthog.history') || busy.has(n.id)) return;
	busy.add(n.id);
	try {
		const [r] = await n.call([['wrthog', 'history', { since: n.slot || 0 }]]);

		take(n, r);
	} catch (e) { console.warn('wrthog history', e); }
	busy.delete(n.id);
}

// sums over all devices for the times that came from the devices' memory
function sums() {
	const all = Array.from(net.clients.keys()), D = all.map((id) => st.get(`c/${id}/d`)).filter(Boolean), U = all.map((id) => st.get(`c/${id}/u`)).filter(Boolean), d = st.row('a/d'), u = st.row('a/u');

	for (let i = 0; i < st.T.length; i++) {
		if (d[i] != null) continue;

		let x = null, y = null;

		for (const a of D) if (a[i] != null) x = (x || 0) + a[i];
		for (const a of U) if (a[i] != null) y = (y || 0) + a[i];
		d[i] = x;
		u[i] = y;
	}
}

WH.on('gap', async () => {
	await Promise.all(Array.from(net.nodes.values()).map(load));
	sums();
	if (!net.readyAt && st.T.length) net.readyAt = st.T[st.last];
	WH.emit('change');
});

WH.module({
	id: 'history',
	icon: 'history',
	title: () => _('Verlauf'),
	about: () => _('Die letzten Stunden aus dem Arbeitsspeicher der Geräte'),
	needs: ['wrthog.history'],
	pkg: 'wrthogd',

	// answer times and losses are measured by the router once a minute
	ask(n) {
		if (!WH.wan || WH.wan.node !== n.id || Date.now() - (n.askedLine || 0) < 55e3) return [];
		n.askedLine = Date.now();
		return [['wrthog', 'history', { since: Math.max(0, Math.floor((n.askedLine / 1000 - (n.offset || 0)) / 60) - 2) }]];
	},

	read(n, [r], { t }) {
		if (r.error || !r.n || !r.w || !r.w.l) return;

		const l = code(r.w.l, r.w.l.length - 1), x = code(r.w.x, r.w.x.length - 1);

		if (l !== null) st.set('w/l', ms(l), t);
		if (x !== null) st.set('w/x', pct(x), t);
	}
});

})();
