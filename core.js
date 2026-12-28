// SPDX-License-Identifier: Apache-2.0
//
// Wrthog core: language, safe html, time series, device connections,
// discovery and the module registry. It knows nothing about Wi-Fi or routers;
// that is what the files in mod/ are for.

'use strict';

window.WH = { version: '0.7.7', home: 'https://raw.githubusercontent.com/Nikeone4/Wrthog/package', icons: {}, lang: {}, modules: [], rules: [] };

(() => {

// ---------------------------------------------------------------- language
// German is the source language, every other one is a dictionary in lang/.

let words = null;

WH.setLang = (code) => {
	const c = String(code || 'de').slice(0, 2).toLowerCase();

	WH.code = c === 'de' ? 'de' : WH.lang[c] ? c : 'en';
	WH.locale = WH.code === 'de' ? 'de-DE' : WH.code === 'en' ? 'en-GB' : WH.code;
	words = WH.lang[WH.code] || null;
	document.documentElement.lang = WH.code;
};

const _ = WH._ = (text, vars) => {
	const s = (words && words[text]) || text;

	return vars ? s.replace(/\{(\w+)\}/g, (m, k) => vars[k] == null ? '' : vars[k]) : s;
};

WH.num = (v, digits = 0) => v.toLocaleString(WH.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace('-', '−');

// -------------------------------------------------------------- safe html
// Everything that is put into h`...` is escaped, except other h`...` pieces.

class Html {
	constructor(s) { this.s = s; }
	toString() { return this.s; }
}

const esc = WH.esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const put = (v) => v == null || v === false || v === true ? '' : v instanceof Html ? v.s : Array.isArray(v) ? v.map(put).join('') : esc(v);

WH.h = (parts, ...values) => new Html(parts.reduce((all, p, i) => all + p + (i < values.length ? put(values[i]) : ''), ''));
WH.raw = (s) => new Html(s);

// ------------------------------------------------------------ small things

WH.clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
WH.sleep = (ms) => new Promise((done) => setTimeout(done, ms));
WH.keep = (key, value) => {
	try {
		if (value === undefined) return JSON.parse(localStorage.getItem('wh.' + key));
		if (value === null) localStorage.removeItem('wh.' + key);
		else localStorage.setItem('wh.' + key, JSON.stringify(value));
	} catch (e) { /* private mode: go on without */ }
	return null;
};

const listeners = {};

WH.on = (name, fn) => (listeners[name] = listeners[name] || []).push(fn);
WH.emit = (name, arg) => (listeners[name] || []).forEach((fn) => fn(arg));

// ------------------------------------------------------------- time series
// All series share one list of times. Recent samples are close together,
// older ones about a minute apart, just like the history of the helper.

const FINE = 10 * 60e3, DAY = 24 * 3600e3;

class Store {
	constructor() { this.T = []; this.S = new Map(); }

	get last() { return this.T.length - 1; }

	row(key) {
		let a = this.S.get(key);

		if (!a) this.S.set(key, a = new Array(this.T.length).fill(null));
		return a;
	}

	get(key) { return this.S.get(key) || null; }

	at(key, i) {
		const a = this.S.get(key), v = a ? a[i] : null;

		return v === undefined ? null : v;
	}

	// index of the newest sample that is not later than t
	index(t) {
		let lo = 0, hi = this.T.length - 1, r = -1;

		while (lo <= hi) {
			const m = (lo + hi) >> 1;

			if (this.T[m] <= t) { r = m; lo = m + 1; } else hi = m - 1;
		}
		return r;
	}

	push(t) {
		this.T.push(t);
		this.S.forEach((a) => a.push(null));

		const i = this.index(t - FINE);

		if (i > 0 && this.T[i] - this.T[i - 1] < 50e3) this.cut(i);
		while (this.T.length && this.T[0] < t - DAY - 300e3) this.cut(0);
	}

	cut(i) {
		this.T.splice(i, 1);
		this.S.forEach((a) => a.splice(i, 1));
	}

	set(key, value, t) {
		const i = this.index(t);

		if (i >= 0) this.row(key)[i] = value;
	}

	// add older times, for the history that a device sends
	merge(times) {
		const all = Array.from(new Set(this.T.concat(times))).sort((a, b) => a - b);

		if (all.length === this.T.length) return;

		const old = new Map(this.T.map((t, i) => [t, i])), from = all.map((t) => old.get(t));

		this.T = all;
		this.S.forEach((a, k) => this.S.set(k, from.map((i) => i === undefined ? null : a[i])));
	}
}

const loaded = {};
const script = WH.script = (src) => loaded[src] = loaded[src] || new Promise((done, fail) => {
	const s = document.createElement('script');

	s.src = src + (WH.stamp ? '?v=' + WH.stamp : '');
	s.onload = done;
	s.onerror = fail;
	document.head.append(s);
});

// -------------------------------------------------------------- connections

const ZERO = '0'.repeat(32), DENIED = -32002;

const net = WH.net = {
	nodes: new Map(),      // id -> Node
	clients: new Map(),    // id -> { id, mac, name, ... }
	store: new Store(),
	labels: {},            // names, symbols and tags chosen by people
	entry: null,           // the device this page was loaded from
	tick: 5000,
	readyAt: 0,            // time of the newest complete sample
	round: 0
};

// The live transport: the entry device directly, all others through its relay.
WH.live = {
	async post(addr, batch) {
		if (addr) {
			const [r] = await net.entry.call([['wrthog', 'relay', { addr, body: JSON.stringify(batch) }]]);

			if (r.error) throw new Error(r.error);
			return JSON.parse(r.body);
		}

		const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 12000);

		try {
			const r = await fetch('/ubus', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch), signal: stop.signal });

			if (!r.ok) throw new Error('HTTP ' + r.status);
			return await r.json();
		} finally { clearTimeout(timer); }
	}
};

WH.transport = WH.live;

class Node {
	constructor(addr, init) {
		Object.assign(this, {
			addr, id: null, state: 'new', name: '', via: [], caps: {}, active: [], sid: '',
			fail: 0, at: 0, rounds: 0, board: {}, helper: null, sys: {}, radios: {}, ports: {}, took: 0
		}, init);
	}

	get label() {
		const l = net.labels['n_' + String(this.id).replace(/[^a-z0-9]/g, '_')];

		return (l && l.name) || this.name || this.addr || _('Dieses Gerät');
	}

	get online() { return this.state === 'ok'; }

	// a router of another make or a switch: known, but nothing to install there
	get foreign() { return this.state === 'seen' && !this.wrt; }

	// what does this device offer to this login? "iwinfo.assoclist" or the
	// prefix "hostapd."
	has(what) {
		const cut = what.lastIndexOf('.');

		if (cut === what.length - 1) return Object.keys(this.caps).some((o) => o.startsWith(what));

		const o = what.slice(0, cut), m = what.slice(cut + 1);

		return o in this.caps && m in this.caps[o] && this.may(o, m);
	}

	may(object, method) {
		return !this.rights || Object.keys(this.rights).some((p) => (p === object || (p.endsWith('*') && object.startsWith(p.slice(0, -1)))) && this.rights[p].some((f) => f === '*' || f === method));
	}

	objects(prefix) { return Object.keys(this.caps).filter((o) => o.startsWith(prefix)); }

	async raw(batch) {
		const from = performance.now(), r = await WH.transport.post(this.addr, batch);

		this.took = this.took * 0.7 + (performance.now() - from) * 0.3;
		return Array.isArray(r) ? r : [r];
	}

	// list of [object, method, arguments]; every answer is an object, maybe with .error
	async call(list) {
		if (!list.length) return [];

		const got = await this.raw(list.map(([o, m, p], i) => ({ jsonrpc: '2.0', id: i + 1, method: 'call', params: [this.sid || ZERO, o, m, p || {}] })));
		const r = list.map(() => ({ error: 'missing' }));

		for (const x of got)
			r[x.id - 1] = x.error ? { error: x.error.code } : x.result && x.result[0] === 0 ? x.result[1] || {} : { error: x.result ? x.result[0] : -1 };
		return r;
	}

	async login(password, stay) {
		const [x] = await this.raw([{ jsonrpc: '2.0', id: 1, method: 'call', params: [ZERO, 'session', 'login', { username: 'wrthog', password, timeout: stay ? 1209600 : 1800 }] }]);

		if (!x.result || x.result[0] !== 0 || !x.result[1]) return false;
		this.sid = x.result[1].ubus_rpc_session;
		this.fresh = true;
		remember(this, stay);
		return true;
	}

	async connect() {
		const [l] = await this.raw([{ jsonrpc: '2.0', id: 1, method: 'list', params: ['*'] }]);

		this.caps = l.result && !Array.isArray(l.result) ? l.result : {};

		const [board, info, rights] = await this.call([['system', 'board'], ['wrthog', 'info'], ['session', 'access']]);

		if (board.error === DENIED) return false;

		// rights are fixed at sign-in: after an update an old session lacks the new ones
		if (rights.ubus && !this.fresh && this.caps.wrthog && this.caps.wrthog.firewall) {
			this.rights = rights.ubus;
			if (!this.may('wrthog', 'firewall') || (this.caps.wrthog.channels && !this.may('wrthog', 'channels')) || (this.caps.wrthog.backups && !this.may('wrthog', 'backups')) || (this.caps.wrthog.rights && !this.may('wrthog', 'rights')) || (this.caps.wrthog.doctor && this.may('wrthog', 'service') && !this.may('wrthog', 'doctor')) || (this.caps.wrthog.part && this.may('wrthog', 'service') && !this.may('wrthog', 'part'))) { this.stale = true; return false; }
		}
		this.stale = false;

		this.board = board;
		this.rights = rights.ubus || null;
		this.helper = info.error ? null : info;
		this.name = board.hostname || this.name;
		this.offset = info.time ? Math.round((Date.now() / 1000 - info.time) / 60) * 60 : 0;

		if (info.labels) Object.keys(info.labels).forEach((k) => { if (!net.labels[k]) net.labels[k] = label(info.labels[k]); });

		// own modules: any file in /www/wrthog/extra/ of the entry device
		if (this === net.entry)
			for (const f of info.extra || []) try { await script('extra/' + f); } catch (e) { console.warn('wrthog extra', f); }

		this.active = WH.modules.filter((m) => fits(m, this));

		for (const m of this.active)
			if (m.open)
				try { await m.open(this); } catch (e) { console.warn('wrthog', m.id, e); }

		this.state = 'ok';
		this.fail = 0;
		return true;
	}
}

WH.Node = Node;

const remember = (node, stay) => {
	const all = WH.keep('sid') || {};

	try { sessionStorage.setItem('wh.sid.' + node.id, node.sid); } catch (e) { /* fine */ }
	if (stay) { all[node.id] = node.sid; WH.keep('sid', all); }
};

const recall = (node) => {
	let s = '';

	try { s = sessionStorage.getItem('wh.sid.' + node.id) || ''; } catch (e) { /* fine */ }
	return s || (WH.keep('sid') || {})[node.id] || '';
};

// ------------------------------------------------------------------ modules
// { id, title, needs: [alternatives], hint, open(node), ask(node), read(node, answers, ctx), every }

WH.module = (m) => { WH.modules.push(m); return m; };

const fits = WH.fits = (m, node) => !m.needs || m.needs.some((n) => node.has(n)) && (!m.when || m.when(node));

// ---------------------------------------------------------------- discovery

const addresses = (n) => [n.addr].concat((n.helper && n.helper.addr) || []).filter(Boolean);

WH.byAddr = (addr) => {
	for (const n of net.nodes.values()) if (addresses(n).includes(addr)) return n;
	return null;
};

// A device that others talk about, but that does not run Wrthog (yet).
WH.seen = (addr, info) => {
	let n = WH.byAddr(addr);

	if (!n) {
		n = new Node(addr, { id: 'ip-' + addr, state: 'seen' });
		net.nodes.set(n.id, n);
	}
	if (n.state === 'seen') {
		if (info.name) n.name = info.name;
		n.via = Array.from(new Set(n.via.concat(info.via || [])));
		n.wrt = n.wrt || !!info.wrt || n.via.includes('usteer') || n.via.includes('dawn');
		n.seenAt = Date.now();
	}
	return n;
};

async function join(n) {
	try {
		n.sid = n.sid || recall(n);
		if (n.sid && await n.connect()) return true;
		if (WH.password && await n.login(WH.password, WH.stay) && await n.connect()) return true;
		// after a reload there is no password any more: that does not make it a different one
		n.wrong = !!WH.password;
		n.sid = '';
		n.state = 'login';
	} catch (e) {
		n.state = 'down';
		n.why = e.message;
	}
	return false;
}

WH.join = join;

// Anything in the network can claim to be a Wrthog device. So a new one gets
// the password only after a person has said yes to it, at this address.
const trusted = (n) => WH.transport !== WH.live || WH.labelOf('t_' + n.id).name === n.addr;

WH.adopt = async (n, password) => {
	if (password !== undefined) { if (!await n.login(password, WH.stay) || !await n.connect()) return false; n.wrong = false; } else if (!await join(n)) return false;

	await WH.setLabel('t_' + n.id, n.addr, '');
	return true;
};

async function discover() {
	const asked = Array.from(net.nodes.values()).filter((n) => n.online && n.helper), fresh = [];

	for (const by of asked) {
		let r;

		try { [r] = await by.call([['wrthog', 'nodes']]); } catch (e) { continue; }
		net.scanning = by === net.entry ? r.scanning || 0 : net.scanning;

		for (const x of r.nodes || []) {
			const old = WH.byAddr(x.addr);

			if (!x.ok) { if (!old || old.state === 'seen') WH.seen(x.addr, { name: x.name, via: x.via, wrt: x.wrt }); continue; }
			if (old && old.state !== 'seen') { old.via = Array.from(new Set(old.via.concat(x.via || []))); continue; }
			if (net.nodes.has(x.id)) continue;

			// only the entry can reach it for us, so it has to know the address too
			if (by !== net.entry) {
				if (net.entry.helper) net.entry.call([['wrthog', 'probe', { addr: x.addr }]]).catch(() => 0);
				continue;
			}

			if (old) net.nodes.delete(old.id);

			const n = new Node(x.addr, { id: x.id, name: x.name || x.addr, via: x.via || [] });

			net.nodes.set(n.id, n);
			if (trusted(n)) fresh.push(join(n)); else { n.state = 'found'; fresh.push(true); }
		}
	}

	await Promise.all(fresh);
	if (fresh.length) WH.emit('change');
	return fresh.length;
}

WH.discover = discover;
WH.scan = async () => {
	if (net.entry && net.entry.helper) await net.entry.call([['wrthog', 'scan']]);
	net.scanning = 1;
	WH.emit('change');
};

// ------------------------------------------------------------------ polling

async function poll(n, t) {
	const list = [['system', 'info']], jobs = [];

	for (const m of n.active) {
		if (!m.ask || n.rounds % (m.every || 1)) continue;

		const q = m.ask(n) || [];

		if (q.length) { jobs.push([m, q.length]); list.push(...q); }
	}

	let a;

	try {
		a = await n.call(list);
	} catch (e) {
		if (++n.fail >= 2) { n.state = 'down'; n.why = e.message; }
		return;
	}

	if (a[0].error === DENIED) {
		// the session is gone, for example after a restart
		n.sid = '';
		await join(n);
		return;
	}

	const ctx = { t, dt: n.at ? (Date.now() - n.at) / 1000 : 0 };

	n.at = Date.now();
	n.rounds++;
	n.fail = 0;
	n.info = a[0];

	let i = 1;

	for (const [m, c] of jobs) {
		try { m.read(n, a.slice(i, i + c), ctx); } catch (e) { console.warn('wrthog', m.id, e); }
		i += c;
	}
}

// Go easy on slow devices and on big networks.
function pace() {
	const on = Array.from(net.nodes.values()).filter((n) => n.online), slow = Math.max(0, ...on.map((n) => n.took)), load = Math.max(0, ...on.map((n) => n.sys.load || 0));

	net.tick = slow > 4000 ? 20000 : slow > 1500 || load > 85 || net.clients.size > 100 ? 10000 : 5000;
}

let running = false, timer = 0;

WH.tick = async () => {
	clearTimeout(timer);

	if (!running && !document.hidden && !(WH.quiet > Date.now()) && net.entry && net.entry.state !== 'login') {
		running = true;

		const t = Date.now(), nodes = Array.from(net.nodes.values());
		const all = [];

		net.store.push(t);

		for (const n of nodes) {
			if (n.online) all.push(poll(n, t));
			else if (n.state === 'down' && net.round % 4 === 0) all.push(join(n));
		}

		const done = Promise.all(all).then(() => {
			WH.modules.forEach((m) => { if (m.settle) m.settle(t); });
			net.readyAt = t;
			WH.emit('change');
		});

		await Promise.race([done, WH.sleep(2500)]);
		await done;

		if (net.round++ % 6 === 0) await discover();
		pace();
		running = false;
	}

	timer = setTimeout(WH.tick, net.tick);
};

document.addEventListener('visibilitychange', () => {
	if (document.hidden) return;
	if (Date.now() - net.readyAt > 90e3) WH.emit('gap');
	WH.tick();
});

// ------------------------------------------------------------------- labels

const label = (l) => ({ name: l.name || '', icon: l.icon || '', tags: Array.isArray(l.tags) ? l.tags : (l.tags || '').split(',').filter(Boolean) });

WH.setLabel = async (key, name, icon, tags) => {
	const k = key.replace(/[^a-z0-9]/g, '_'), l = label({ name, icon, tags: tags || (net.labels[k] || {}).tags });

	if (l.name || l.icon || l.tags.length) net.labels[k] = l; else delete net.labels[k];

	const to = Array.from(net.nodes.values()).filter((n) => n.online && n.has('wrthog.label'));

	// every device keeps a copy, so each of them can be the entry
	await Promise.all(to.map((n) => n.call([['wrthog', 'label', { key: k, name: l.name, icon: l.icon, tags: l.tags.join(',') }]]).catch(() => 0)));
	if (!to.length) WH.keep('labels', net.labels);
	WH.emit('change');
};

WH.labelOf = (key) => net.labels[key.replace(/[^a-z0-9]/g, '_')] || {};

// -------------------------------------------------------------------- start

WH.start = async () => {
	WH.setLang(WH.keep('lang') || navigator.language);
	net.labels = WH.keep('labels') || {};
	// who chose to stay signed in means every device, also those that come later
	WH.stay = !!WH.keep('sid');

	let here = null;

	if (!/[?&]demo/.test(location.search))
		try {
			const r = await fetch('node.json', { cache: 'no-store' });

			if (r.ok) here = await r.json();
		} catch (e) { /* no device around: show the example network */ }

	if (!here || here.app !== 'wrthog') {
		await script('demo.js');
		WH.transport = WH.demo;
		here = WH.demo.here();
		WH.password = 'demo';
	}
	else if (here.version !== WH.version && !/[?&]v=/.test(location.search)) {
		// an update arrived and the browser still has the old page
		location.replace(location.pathname + '?v=' + here.version + location.hash);
		return;
	}

	net.entry = new Node('', { id: here.id });
	net.nodes.set(here.id, net.entry);
	WH.emit('boot');
	await WH.enter();
};

WH.enter = async () => {
	const ok = await join(net.entry);

	WH.emit('change');
	if (!ok) { if (net.entry.state === 'down') setTimeout(WH.enter, 5000); return false; }

	await discover();
	WH.emit('gap');
	WH.tick();
	setTimeout(WH.tick, 1500);
	return true;
};

WH.leave = async () => {
	const end = (n) => n.online ? n.call([['session', 'destroy']]).catch(() => 0) : 0, all = Array.from(net.nodes.values());

	// the first device last, the way to the others leads through it
	await Promise.race([Promise.all(all.filter((n) => n !== net.entry).map(end)).then(() => end(net.entry)), new Promise((r) => setTimeout(r, 4000))]);
	WH.password = null;
	WH.keep('sid', null);
	try { sessionStorage.clear(); } catch (e) { /* fine */ }
	setTimeout(() => location.reload(), 300);
};

})();
