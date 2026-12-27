// SPDX-License-Identifier: Apache-2.0
//
// wrthogd loads this part only on a router.

'use strict';

return (w) => {

const fs = w.fs, cursor = w.cursor, run = w.run, which = w.which, uplinks = w.uplinks, TMP = w.TMP;

// A device without internet: an own nftables table drops what it sends to the
// uplinks. Everything at home keeps working, the firewall of OpenWrt is not
// touched, and the table is gone when nobody is paused.

const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;
let applied = '', paused = [];

const canBlock = () => which('nft') != null && uplinks().router;

function atNight(bed) {
	let m = match(bed || '', /^([0-9]+):([0-9]+)-([0-9]+):([0-9]+)$/);

	if (!m)
		return false;

	let t = localtime(), now = t.hour * 60 + t.min, start = +m[1] * 60 + +m[2], to = +m[3] * 60 + +m[4];

	return start <= to ? now >= start && now < to : now >= start || now < to;
}

function accessApply(done) {
	let macs = [], old = [], end = (ok) => { if (done) done(ok); };

	for (let key, l in w.conf().labels) {
		if (!match(key, /^[0-9a-f]{12}$/) || (!l.pause && !l.bed))
			continue;

		if (+l.pause > 1 && +l.pause <= time())
			push(old, key);
		else if (l.pause) {
			push(macs, key);
			continue;
		}

		if (atNight(l.bed))
			push(macs, key);
	}

	// a pause that is over
	if (length(old)) {
		let c = cursor();

		c.load('wrthog');

		for (let key in old) {
			c.delete('wrthog', key, 'pause');
			w.conf().labels[key].pause = '';
		}

		w.commit(c, 'wrthog');
	}

	if (!which('nft') || (!length(macs) && applied == ''))
		return end(true);

	let up = uplinks(), devs = up.router ? uniq(map(up.wan, w => w.dev)) : [], rules = 'table inet wrthog\ndelete table inet wrthog\n';

	if (length(macs) && length(devs))
		rules += `table inet wrthog {
	set stop { type ether_addr; elements = { ${join(', ', map(macs, k => replace(k, /(..)(..)(..)(..)(..)(..)/, '$1:$2:$3:$4:$5:$6')))} } }
	chain forward {
		type filter hook forward priority filter - 5; policy accept;
		oifname { ${join(', ', map(devs, d => `"${d}"`))} } ether saddr @stop counter reject with icmpx admin-prohibited
	}
}
`;

	let load = () => {
		fs.writefile(`${TMP}/access.nft`, rules);
		run([ 'nft', '-f', `${TMP}/access.nft` ], (code) => {
			if (code == 0) {
				applied = length(macs) ? rules : '';
				paused = macs;
			}
			else
				warn('wrthogd: nftables refused the table for paused devices\n');

			end(code == 0);
		}, true);
	};

	if (applied != rules)
		return load();

	// somebody may have emptied the whole firewall
	run([ 'nft', 'list', 'table', 'inet', 'wrthog' ], (code) => code == 0 ? end(true) : load());
}

function accessTable() {
	let list = {};

	for (let key, l in w.conf().labels)
		if (l.pause || l.bed)
			list[key] = { pause: l.pause, bed: l.bed };

	return { can: canBlock(), now: paused, list };
}

return {
	apply: accessApply,
	table: accessTable,

	// switched off: everybody is online again
	stop: () => {
		applied = '';
		paused = [];
		run([ 'nft', 'delete', 'table', 'inet', 'wrthog' ], () => 0, true);
	},

	set: (req) => {
		let list = split(lc(req.args.mac || ''), ','), pause = req.args.pause, bed = req.args.bed, c = cursor();

		if (!canBlock())
			return req.reply({ error: 'no router' });

		if (list[0] == '')
			return req.reply(accessTable());

		if (length(filter(list, m => !match(m, MAC))) || length(list) > 100 || (pause != null && !match(pause, /^(on|off|[0-9]{1,4})$/)) || (bed != null && !match(bed, /^(off|[0-2][0-9]:[0-5][0-9]-[0-2][0-9]:[0-5][0-9])$/)))
			return req.reply({ error: 'invalid' });

		c.load('wrthog');

		for (let mac in list) {
			let key = replace(mac, /:/g, '');

			if (!c.get('wrthog', key))
				c.set('wrthog', key, 'label');

			if (pause == 'off')
				c.delete('wrthog', key, 'pause');
			else if (pause != null)
				c.set('wrthog', key, 'pause', pause == 'on' ? '1' : `${time() + +pause * 60}`);

			if (bed == 'off')
				c.delete('wrthog', key, 'bed');
			else if (bed != null)
				c.set('wrthog', key, 'bed', bed);
		}

		w.commit(c, 'wrthog');
		w.loadConfig();
		w.later(req);
		accessApply((ok) => req.reply({ ok, ...accessTable() }));
	}
};

};
