// SPDX-License-Identifier: Apache-2.0
//
// wrthogd loads this part where there is Wi-Fi: the best channels for all own
// access points together.
//
// Every device tells the others at home what it hears: /wrthog/channels.json,
// in RAM, with channels, the addresses that every radio sends into the air
// anyway and how loud they are, no names. From the same numbers every device
// works out the same plan and then changes nobody but itself. So no device
// needs a password of another one.

'use strict';

return (w) => {

const fs = w.fs, run = w.run, call = w.call, bus = w.bus, parse = w.parse, list = w.list, TMP = w.TMP, uloop = w.uloop, now = w.now, has = w.has;
const FILE = `${TMP}/channels.json`, STATE = `${TMP}/doctor.json`, LINK = '/www/wrthog/channels.json';
const DAY = 86400, BSSID = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

// how much better a plan has to be, how often it has to come out the same, and
// how much busier a new channel may be before the old one comes back
const GAIN = 0.35, SHARE = 0.75, NIGHTS = 2, WORSE = 10;

let st = parse(fs.readfile(STATE) || '');

if (type(st) != 'object' || type(st.log) != 'array' || type(st.heard) != 'object')
	st = { heard: {}, votes: {}, lock: {}, log: [], open: {}, did: {} };

let looking = false, switching = false, peers = [], result = {};

const keep = () => fs.writefile(STATE, sprintf('%J', st));
const mode = () => w.conf().channels;

// ------------------------------------------------------------- arithmetic

// the part of the band in MHz that a channel covers
function block(band, ch, width) {
	if (band == 2)
		return width >= 40 ? (ch <= 7 ? [ ch * 5 - 10, ch * 5 + 30 ] : [ ch * 5 - 30, ch * 5 + 10 ]) : [ ch * 5 - 10, ch * 5 + 10 ];

	let base = ch >= 149 ? 149 : ch >= 100 ? 100 : 36, step = int(width / 5), lo = (base + int((ch - base) / step) * step) * 5 - 10;

	return [ lo, lo + width ];
}

function cover(band, ch, width, ch2, width2) {
	let a = block(band, ch, width), b = block(band, ch2, width2), both = min(a[1], b[1]) - max(a[0], b[0]);

	return both > 0 ? both * 1.0 / min(a[1] - a[0], b[1] - b[0]) : 0;
}

const loud = (s) => max(0.05, min(1, (s + 95) / 45.0));

// two own radios: how loud do they hear each other?
function near(a, b) {
	let s = null;

	for (let p in [ [ a, b ], [ b, a ] ])
		for (let h in p[0].heard)
			if (index(p[1].own, h[0]) >= 0 && (s == null || h[3] > s))
				s = h[3];

	return s != null ? loud(s) : a.looked && b.looked ? 0.1 : 0.8;
}

// what a plan costs. "at" has one channel for every radio.
function price(radios, at, pairs) {
	let sum = 0;

	for (let i = 0; i < length(radios); i++) {
		let r = radios[i];

		sum += r.cost[`${at[i]}`];

		for (let j = i + 1; j < length(radios); j++)
			sum += 2 * pairs[i][j] * cover(r.band, at[i], r.w, at[j], radios[j].w);
	}

	return sum;
}

// All radios of one band, own and others. Every device gets the same order
// and with it the same answer.
function plan(radios) {
	let own = [], pairs = [], at = [], n = 1;

	radios = sort([ ...radios ], (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

	for (let r in radios)
		own = [ ...own, ...r.own ];

	for (let i = 0; i < length(radios); i++) {
		let r = radios[i], all = r.skip ? [ r.ch ] : uniq([ r.ch, ...r.opts ]), known = length(filter(all, c => r.air[`${c}`] == null)) == 0;

		r.cost = {};
		r.all = all;

		for (let c in all) {
			// staying is worth a little
			let x = c == r.ch ? 0 : 0.02;

			for (let h in r.heard)
				if (index(own, h[0]) < 0)
					x += loud(h[3]) * cover(r.band, c, r.w, h[1], h[2]);

			if (known)
				x += r.air[`${c}`] / 100.0;

			r.cost[`${c}`] = x;
		}

		pairs[i] = [];

		for (let j = i + 1; j < length(radios); j++)
			pairs[i][j] = near(r, radios[j]);

		push(at, r.ch);
		n *= length(all);
	}

	let first = price(radios, at, pairs), best = first, pick = [ ...at ];

	if (n <= 3000) {
		// every combination
		for (let k = 1; k < n; k++) {
			let x = k, t = [];

			for (let r in radios) {
				push(t, r.all[x % length(r.all)]);
				x = int(x / length(r.all));
			}

			let c = price(radios, t, pairs);

			if (c < best - 0.0001) {
				best = c;
				pick = t;
			}
		}
	}
	else {
		// too many: one after the other until nothing gets better
		for (let round = 0; round < 6; round++) {
			let moved = false;

			for (let i = 0; i < length(radios); i++)
				for (let c in radios[i].all) {
					let t = [ ...pick ], x;

					t[i] = c;
					x = price(radios, t, pairs);

					if (x < best - 0.0001) {
						best = x;
						pick = t;
						moved = true;
					}
				}

			if (!moved)
				break;
		}
	}

	let r = {}, good = first - best > GAIN && best < first * SHARE;

	for (let i = 0; i < length(radios); i++)
		r[radios[i].key] = good ? pick[i] : radios[i].ch;

	return { to: r, now: first, best: good ? best : first };
}

// ---------------------------------------------------------- the own radios

const bandOf = (mhz) => mhz < 3000 ? 2 : mhz < 5900 ? 5 : 6;
const widthOf = (m) => +(match(m || '', /([0-9]+)$/)?.[1] || 20);

function clients(dev) {
	return call(`hostapd.${dev}`, 'get_clients')?.clients || {};
}

function radios() {
	let by = {}, up = [], sta = {}, r = [];

	for (let dev in call('iwinfo', 'devices')?.devices || []) {
		let i = call('iwinfo', 'info', { device: dev });

		if (!i?.phy)
			continue;

		// this radio has a second job: it holds the link to another device
		if (i.mode != 'Master') {
			sta[i.phy] = true;

			if (i.mode == 'Client' && match(lc(i.bssid || ''), BSSID))
				push(up, lc(i.bssid));

			continue;
		}

		push(by[i.phy] ??= [], { dev, i });
	}

	for (let phy in sort(keys(by))) {
		let dev = by[phy][0].dev, i = by[phy][0].i, band = bandOf(i.frequency || 0), width = widthOf(i.htmode), own = map(by[phy], x => lc(x.i.bssid || '')), heard = st.heard[dev] || {}, skip = null, opts = [];

		if (band == 6 || !i.channel)
			continue;

		for (let f in call('iwinfo', 'freqlist', { device: dev })?.results || [])
			// without the channels that need a radar check: the radio would be silent for a minute
			if (!f.restricted && index(band == 2 ? [ 1, 6, 11 ] : [ 36, 149 ], +f.channel) >= 0 && bandOf(f.mhz) == band)
				push(opts, +f.channel);

		if (mode() == 'off')
			skip = 'off';
		else if (sta[phy])
			skip = 'link';
		else if (band == 2 && width > 20 || width > 80)
			skip = 'wide';
		else if (match(i.htmode || '', /^EHT/))
			skip = 'new';
		else if (!has(`hostapd.${dev}`))
			skip = 'blind';
		else
			for (let x in by[phy])
				for (let mac, c in clients(x.dev))
					if (c.wds)
						skip = 'link';

		for (let p in peers)
			for (let b in p.up)
				if (index(own, b) >= 0)
					skip = 'link';

		push(r, { key: `${w.id()}/${dev}`, dev, band, ch: +i.channel, w: width, own, skip, opts, heard: heard.list || [], air: heard.air || {}, looked: heard.at || 0 });
	}

	return { radios: r, up };
}

let told = '';

function publish() {
	let me = radios(), s = sprintf('%J', { api: 1, id: w.id(), up: me.up, radios: map(me.radios, r => ({ dev: r.dev, band: r.band, ch: r.ch, w: r.w, own: r.own, skip: r.skip, opts: r.opts, heard: r.heard, air: r.air, looked: r.looked })) });

	if (s != told || !fs.access(FILE)) {
		fs.writefile(FILE, s);
		told = s;
	}

	if (fs.readlink(LINK) != FILE) {
		fs.unlink(LINK);
		fs.symlink(FILE, LINK);
	}

	return me;
}

// Whatever answers at home could say anything. Only what fits gets in.
function clean(j, id) {
	let num = (v, lo, hi) => (type(v) == 'int' || type(v) == 'double') && v >= lo && v <= hi, macs = (l) => slice(filter(list(l), b => type(b) == 'string' && match(b, BSSID)), 0, 16), r = [];

	if (type(j) != 'object' || j.api != 1 || j.id != id || type(j.radios) != 'array')
		return null;

	for (let x in slice(j.radios, 0, 6)) {
		if (type(x) != 'object' || !match(`${x.dev}`, /^[A-Za-z0-9._-]{1,20}$/) || (x.band != 2 && x.band != 5) || !num(x.ch, 1, 177) || !(`${x.w}` in { '20': 1, '40': 1, '80': 1, '160': 1, '320': 1 }))
			continue;

		let air = {};

		for (let c, v in type(x.air) == 'object' ? x.air : {})
			if (match(c, /^[0-9]{1,3}$/) && num(v, 0, 100))
				air[c] = v;

		push(r, {
			key: `${id}/${x.dev}`, dev: x.dev, band: x.band, ch: x.ch, w: x.w, own: macs(x.own), skip: x.skip ? 'theirs' : null, air, looked: num(x.looked, 1, 0x7fffffff) ? x.looked : 0,
			opts: slice(filter(list(x.opts), c => index(x.band == 2 ? [ 1, 6, 11 ] : [ 36, 149 ], c) >= 0), 0, 4),
			heard: slice(filter(list(x.heard), h => type(h) == 'array' && match(`${h[0]}`, BSSID) && num(h[1], 1, 177) && num(h[2], 20, 320) && num(h[3], -110, 0)), 0, 60)
		});
	}

	return { id, up: macs(j.up), radios: r };
}

function ask(done) {
	let all = w.peers(), left = 1, got = [], end = () => {
		if (--left)
			return;

		peers = got;
		done();
	};

	// a function of its own: older ucode shares the variable of a loop
	let one = (addr, id) => {
		left++;
		w.get(addr, '/wrthog/channels.json', (s) => {
			let j = length(s) < 60000 ? clean(parse(s || ''), id) : null;

			if (j && !length(filter(got, x => x.id == id)))
				push(got, j);

			end();
		});
	};

	for (let p in slice(all, 0, 40))
		one(p.addr, p.id);

	end();
}

// the plan of everybody, and what it means here
function think() {
	let me = publish(), r = {};

	for (let band in [ 2, 5 ]) {
		let all = filter(me.radios, x => x.band == band);

		if (!length(all))
			continue;

		for (let p in peers)
			all = [ ...all, ...filter(p.radios, x => x.band == band) ];

		// a radio without a look around would only guess
		let p = plan(all), blind = length(filter(all, x => !x.looked && !x.skip));

		for (let x in me.radios)
			if (x.band == band)
				r[x.dev] = { ch: x.ch, band, w: x.w, skip: x.skip, to: x.looked ? p.to[x.key] : x.ch, now: p.now, best: p.best, radios: length(all), blind, looked: x.looked, others: length(filter(x.heard, h => cover(band, x.ch, x.w, h[1], h[2]) > 0.3)) };
	}

	result = r;

	return me;
}

// -------------------------------------------------------- a look around

// the survey also has the channels that the radio only visited for a moment
function survey(dev) {
	let r = {};

	for (let s in call('iwinfo', 'survey', { device: dev })?.results || [])
		if (s.active_time > 0)
			r[`${s.mhz}`] = [ s.active_time, s.busy_time ];

	return r;
}

function look(done) {
	if (looking || mode() == 'off')
		return done(false);

	looking = true;

	let todo = filter(radios().radios, r => r.skip != 'blind'), next;

	next = () => {
		let r = shift(todo);

		if (!r) {
			looking = false;
			keep();

			return ask(() => { think(); done(true); });
		}

		let before = survey(r.dev);

		run([ 'ubus', '-t', '40', 'call', 'iwinfo', 'scan', sprintf('%J', { device: r.dev }) ], (code, s) => {
			let l = parse(s || '')?.results, old = st.heard[r.dev]?.air || {}, air = {};

			if (code == 0 && type(l) == 'array') {
				let heard = [];

				for (let x in l) {
					let v = x.vht_operation?.channel_width, t = x.ht_operation?.channel_width;

					if (match(lc(x.bssid || ''), BSSID) && x.channel && bandOf(x.mhz || (x.channel < 15 ? 2400 : 5200)) == r.band)
						push(heard, [ lc(x.bssid), +x.channel, v >= 80 ? 80 : t > 20 || t == 2040 ? 40 : 20, +x.signal ]);
				}

				for (let mhz, a in survey(r.dev)) {
					let b = before[mhz] || [ 0, 0 ], ch = `${r.band == 2 ? int((+mhz - 2407) / 5) : int((+mhz - 5000) / 5)}`, t = a[0] - b[0];

					// several nights count more than one
					if (t >= 20 && a[1] >= b[1]) {
						let p = min(100, int((a[1] - b[1]) * 100.0 / t));

						air[ch] = old[ch] != null ? int((old[ch] * 2 + p) / 3) : p;
					}
				}

				st.heard[r.dev] = { at: now(), list: slice(sort(heard, (a, b) => b[3] - a[3]), 0, 60), air: { ...old, ...air } };
			}

			next();
		}, true);
	};

	next();
}

// -------------------------------------------------------- another channel

// OpenWrt names the section of /etc/config/wireless after the interface
function section(dev) {
	for (let s, x in call('network.wireless', 'status') || {})
		for (let i in x.interfaces || [])
			if (i.ifname == dev)
				return s;
}

function announce(r, ch) {
	let base = r.band == 2 ? 2407 : 5000, a = { freq: base + ch * 5, bcn_count: 10, bandwidth: r.w, sec_channel_offset: 0 };

	if (r.w > 20) {
		let b = block(r.band, ch, r.w), forty = block(r.band, ch, 40);

		a.center_freq1 = base + int((b[0] + b[1]) / 2);
		a.sec_channel_offset = ch * 5 < (forty[0] + forty[1]) / 2 ? 1 : -1;
	}

	bus.error();
	call(`hostapd.${r.dev}`, 'switch_chan', a);

	return !bus.error();
}

const arrived = (dev, ch) => { let s = call(`hostapd.${dev}`, 'get_status'); return s?.status == 'ENABLED' && +s.channel == ch; };

// The clients are told and come along. The configuration only learns about it
// when the radio is really there.
function move(r, ch, done) {
	let old = r.ch, sec = section(r.dev), end = (ok) => { switching = false; done(ok); };

	if (switching || !sec)
		return done(false);

	switching = true;

	if (!announce(r, ch))
		return end(false);

	uloop.timer(w.pause, () => {
		if (arrived(r.dev, ch)) {
			fs.mkdir(`${TMP}/uci`, 0700);

			let c = w.cursor('/etc/config', `${TMP}/uci`);

			c.load('wireless');
			c.set('wireless', sec, 'channel', `${ch}`);
			w.commit(c, 'wireless');

			return end(true);
		}

		// back, and if that does not help either, start the radio as it is configured
		announce(r, old);
		uloop.timer(w.pause, () => {
			if (!arrived(r.dev, old))
				run([ 'wifi', 'up', sec ], () => 0, true);

			end(false);
		});
	});
}

function note(e) {
	push(st.log, e);
	st.log = slice(st.log, -12);
	keep();
}

// Did it help? A day later the airtime tells.
function judge(r, done) {
	let o = st.open[r.dev];

	if (!o || now() - o.at < DAY - 4 * 3600)
		return done(false);

	delete st.open[r.dev];

	let after = w.busy(r.dev, int((now() - o.at) / 60)), e = filter(st.log, x => x.at == o.at && x.dev == r.dev)[0];

	if (e)
		e.after = after;

	// somebody has changed it by hand in the meantime
	if (r.ch != o.to || after == null || o.before == null || after <= o.before + WORSE) {
		keep();

		return done(false);
	}

	st.lock[r.dev] = now() + 7 * DAY;
	move(r, o.from_, (ok) => {
		note({ at: now(), dev: r.dev, band: r.band, a: r.ch, b: o.from_, why: 'back', ok, before: o.before, after });
		done(true);
	});
}

// one's own turn at night
function act(done) {
	ask(() => {
		let todo = think().radios, next;

		next = () => {
			let r = shift(todo);

			if (!r)
				return done();

			judge(r, (went) => {
				let p = result[r.dev], v = st.votes[r.dev];

				if (went || !p || r.skip || p.to == r.ch) {
					delete st.votes[r.dev];

					return next();
				}

				// the same answer several nights in a row
				v = st.votes[r.dev] = v?.ch == p.to ? { ch: p.to, n: v.n + 1 } : { ch: p.to, n: 1 };
				keep();

				let last = pop(filter(st.log, x => x.dev == r.dev));

				// somebody is in the middle of changing the Wi-Fi by hand: not tonight
				let hand = fs.stat('/tmp/.uci/wireless')?.size > 0;

				if (hand || mode() != 'night' || v.n < NIGHTS || p.blind || st.lock[r.dev] > now() || (last && now() - last.at < DAY - 4 * 3600))
					return next();

				let before = w.busy(r.dev, 1440), old = r.ch, to = p.to;

				move(r, to, (ok) => {
					let at = now();

					delete st.votes[r.dev];

					if (ok)
						st.open[r.dev] = { at, from_: old, to, before };
					else
						st.lock[r.dev] = at + 7 * DAY;

					note({ at, dev: r.dev, band: r.band, a: old, b: to, why: 'plan', ok, before });
					publish();
					next();
				});
			});
		};

		next();
	});
}

// --------------------------------------------------------------- the night

// Everybody has a turn of its own, sorted by the name that it has in
// Wrthog: first all look around, one after the other, then all act.
function tick() {
	publish();

	if (mode() == 'off')
		return;

	let m = match(w.conf().night, /^([0-9]+):([0-9]+)$/), t = localtime(now()), min_ = (t.hour * 60 + t.min - (+m[1] * 60 + +m[2]) + 1440) % 1440, ids = sort(uniq([ w.id(), ...map(w.peers(), p => p.id) ])), i = index(ids, w.id()), n = length(ids);
	// the night belongs to the day on which it began
	let day = int((now() - min_ * 60) / 3600);

	let turn = (what, at, f) => {
		if (min_ < at || min_ > at + 40 || (day - (st.did[what] || 0) < 12 && (st.did[what] || 0) - day < 12))
			return;

		st.did[what] = day;
		keep();
		f();
	};

	turn('look', i * 3, () => look(() => 0));
	turn('act', n * 3 + 10 + i * 5, () => act(() => 0));
}

function table() {
	return { mode: mode(), night: w.conf().night, looking, radios: result, votes: st.votes, lock: st.lock, log: st.log, open: st.open, nights: NIGHTS, peers: length(peers), now: now() };
}

return {
	tick, table, look, act, plan, clean, block, cover,
	think: () => ask(think),
	state: () => st,
	save: keep
};

};
