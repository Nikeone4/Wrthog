// SPDX-License-Identifier: Apache-2.0
//
// wrthogd loads this part only on a router, and only if somebody has switched it on.

'use strict';

return (w) => {

const fs = w.fs, uloop = w.uloop, cursor = w.cursor, run = w.run, which = w.which, parse = w.parse, meminfo = w.meminfo, interfaces = w.interfaces, TMP = w.TMP;

// netifyd (a package of OpenWrt) recognises the service behind a connection
// and tells it on a socket. This adds up bytes per device, service and hour.
// Server names are only used to find the service and never kept. Networks for
// guests and devices that you excluded are not looked at.

const SOCK = '/var/run/netifyd/netifyd.sock';
const HOURS = 24;

// nobody else's business: such traffic only counts as "something else"
const PRIVATE = /adult|porn|dating|health|medic|gambl|relig|politic|sexual/;

let usage = {}, kinds = {}, flows = {}, flowCount = 0, sock, sockFd, rest = '', netify = {}, names = null, contentSince = 0, guest = {};

function loadNames() {
	let list = parse(fs.readfile('/www/wrthog/services.json') || '') || {};

	names = {};

	for (let name, s in list) {
		kinds[name] = s[0];

		for (let d in s[1])
			names[d] = name;

		for (let a in s[2])
			names['netify.' + a] = name;
	}

	// netifyd's own list of kinds: number -> word
	netify = {};

	for (let word, id in parse(fs.readfile('/etc/netify.d/netify-categories.json') || '')?.application_tag_index || {})
		netify[id] = word;
}

function byHost(host) {
	let p = split(lc(host || ''), '.');

	for (let i = 0; i < length(p) - 1; i++) {
		let name = names[join('.', slice(p, i))];

		if (name)
			return name;
	}

	return null;
}

function serviceOf(f) {
	let app = f.detected_application_name || '', word = netify[f.category?.application] || '', name;

	if (match(word, PRIVATE))
		return '*';

	name = byHost(f.host_server_name || f.dns_host_name) || names[app];

	if (name)
		return name;

	// known to netifyd only: "netify.some-service" becomes "Some Service"
	if (substr(app, 0, 7) == 'netify.') {
		name = join(' ', map(split(substr(app, 7), '-'), w => uc(substr(w, 0, 1)) + substr(w, 1)));
		kinds[name] ??= word || 'web';

		return name;
	}

	let p = f.detected_protocol_name || '';

	if (p == '' || match(p, /^(Unknown|HTTP|HTTP\/S|TLS|QUIC|SSL|TODO)$/i))
		return '*';

	kinds[p] ??= 'net';

	return p;
}

function isGuest(dev) {
	if (!(dev in guest)) {
		guest[dev] = !!match(dev, /guest|gast/i);

		for (let i in interfaces())
			if ((i.l3_device == dev || i.device == dev) && match(i.interface, /guest|gast/i))
				guest[dev] = true;
	}

	return guest[dev];
}

function count(e, down, up) {
	let hour = int(time() / 3600), h = usage[hour];

	if (!h) {
		h = usage[hour] = {};
		guest = {};

		for (let k in keys(usage))
			if (+k <= hour - HOURS || +k > hour)
				delete usage[k];
	}

	if (!h[e.mac] && length(h) >= 250)
		return;

	let m = h[e.mac] ??= {}, x = m[e.name] || length(m) < 40 ? (m[e.name] ??= [ 0, 0 ]) : (m['*'] ??= [ 0, 0 ]);

	x[0] += down;
	x[1] += up;
}

function flowEvent(j) {
	let f = j.flow, id = f?.digest, e;

	if (!id || !j.internal)
		return;

	if (j.type == 'flow') {
		let mac = lc(f.local_mac || '');

		if (f.other_type != 'remote' || !match(mac, /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/) || isGuest(j.interface) || w.conf().labels[replace(mac, /:/g, '')]?.skip) {
			if (flows[id]) {
				delete flows[id];
				flowCount--;
			}

			return;
		}

		e = flows[id];

		if (e)
			e.name = serviceOf(f);
		else if (flowCount < 20000) {
			flows[id] = { mac, name: serviceOf(f), down: 0, up: 0, sum: 0 };
			flowCount++;
		}

		return;
	}

	e = flows[id];

	if (!e || (j.type != 'flow_stats' && j.type != 'flow_purge'))
		return;

	// "local" and "other" are what was sent since the last message, "total" is
	// everything so far. The total decides, the other two give the direction.
	let up = +(f.local_bytes || 0), down = +(f.other_bytes || 0), sum = +(f.total_bytes || 0), grow = sum > 0 ? sum - e.sum : up + down;

	if (grow > 0) {
		if (up + down <= 0) {
			up = e.up;
			down = e.up + e.down > 0 ? e.down : 1;
		}

		let k = grow * 1.0 / (up + down);

		up = int(up * k);
		down = int(down * k);
		e.up += up;
		e.down += down;
		e.sum = sum > 0 ? sum : e.sum + grow;
		count(e, down, up);
	}

	if (j.type == 'flow_purge') {
		delete flows[id];
		flowCount--;
	}
}

function contentStop() {
	if (sockFd)
		sockFd.delete();

	if (sock)
		sock.close();

	sock = sockFd = null;
	rest = '';
	flows = {};
	flowCount = 0;
}

function contentStart() {
	if (sock || !fs.stat(SOCK))
		return;

	let mod;

	try { mod = require('socket'); } catch (e) { return; }

	sock = mod.connect(SOCK);

	if (!sock)
		return;

	loadNames();
	contentSince ||= time();

	sockFd = uloop.handle(sock, () => {
		// a few pieces at a time, so that a busy line cannot block the rest
		for (let i = 0; i < 32; i++) {
			let s = sock.recv(16384, mod.MSG_DONTWAIT);

			if (s == null)
				return;

			if (s == '')
				return contentStop();

			let lines = split(rest + s, '\n');

			rest = pop(lines);

			if (length(rest) > 1048576)
				rest = '';

			for (let l in lines)
				if (index(l, '"flow') > 0) {
					let j = parse(l);

					if (type(j) == 'object')
						flowEvent(j);
				}
		}
	}, uloop.ULOOP_READ);
}

// netifyd needs more memory the more connections there are. The router comes
// first: before it runs out of memory, netifyd starts over.
let contentMem = null, contentBrake = 0, brakes = 0;

function contentWatch() {
	if (!which('netifyd'))
		return;

	run([ 'pidof', 'netifyd' ], (code, s) => {
		// switched off in the meantime
		if (!w.conf().content)
			return;

		let pid = match(s || '', /[0-9]+/)?.[0], m = pid ? match(fs.readfile(`/proc/${pid}/status`) || '', /VmRSS:[^0-9]*([0-9]+)/) : null;

		contentMem = m ? int(+m[1] / 1024) : null;

		let info = meminfo(), total = (info.MemTotal || 0) / 1024, free = (info.MemAvailable || 0) / 1024;

		if (contentMem > 48 && (free < 32 || free < total * 0.1) && time() - contentBrake > 900) {
			contentBrake = time();
			brakes++;
			warn(`wrthogd: ${int(free)} MB of memory left, netifyd uses ${contentMem} MB and is restarted\n`);
			run([ '/etc/init.d/netifyd', brakes < 4 ? 'restart' : 'stop' ], () => 0, true);
		}
	});
}

// the last hours added up, and every hour by service for a picture
function contentTable(hours) {
	let start = int(time() / 3600) - hours, use = {}, by = {}, all = {}, used = {};

	for (let hour, h in usage) {
		if (+hour <= start)
			continue;

		let b = by[hour] = {};

		for (let mac, m in h)
			for (let name, x in m) {
				let e = (use[mac] ??= {})[name] ??= [ 0, 0 ];

				e[0] += x[0];
				e[1] += x[1];
				b[name] = (b[name] || 0) + x[0] + x[1];
				used[name] = true;
			}
	}

	for (let name in used)
		all[name] = kinds[name] || 'web';

	return { available: which('netifyd') != null, wanted: w.conf().content, on: sock != null, since: contentSince, hours, mem: contentMem, brakes, kinds: all, use, by, skip: filter(keys(w.conf().labels), k => w.conf().labels[k].skip) };
}

{
	let old = parse(fs.readfile(`${TMP}/content.json`) || '');

	fs.unlink(`${TMP}/content.json`);

	if (old?.usage) {
		usage = old.usage;
		kinds = old.kinds || {};
		contentSince = old.since || 0;
	}
}

return {
	start: contentStart,
	watch: contentWatch,
	table: contentTable,

	// switched off: nothing of it stays behind
	stop: () => {
		contentStop();
		usage = {};
		contentSince = 0;
	},

	// a restart: hand over what was counted, through RAM
	save: () => {
		if (length(usage))
			fs.writefile(`${TMP}/content.json`, sprintf('%J', { since: contentSince, kinds, usage }));

		contentStop();
	},

	// forget everything that was counted, or stop looking at one device
	forget: (req) => {
		let mac = lc(req.args.mac || '');

		if (mac == '') {
			usage = {};
			contentSince = time();

			return req.reply({ ok: true });
		}

		if (!match(mac, /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/))
			return req.reply({ error: 'invalid' });

		let c = cursor(), key = replace(mac, /:/g, '');

		c.load('wrthog');

		if (req.args.skip) {
			if (!c.get('wrthog', key))
				c.set('wrthog', key, 'label');

			c.set('wrthog', key, 'skip', '1');
		}
		else {
			c.delete('wrthog', key, 'skip');
		}

		w.commit(c, 'wrthog');
		w.loadConfig();

		if (req.args.skip) {
			for (let hour, h in usage)
				delete h[mac];

			for (let id in keys(flows))
				if (flows[id].mac == mac) {
					delete flows[id];
					flowCount--;
				}
		}

		return req.reply({ ok: true, labels: w.conf().labels });
	}
};

};
