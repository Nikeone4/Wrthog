// SPDX-License-Identifier: Apache-2.0
//
// wrthogd loads this part only on a router, or to take back a change that
// nobody confirmed.

'use strict';

return (world) => {

const fs = world.fs, uloop = world.uloop, cursor = world.cursor, run = world.run, which = world.which, parse = world.parse, interfaces = world.interfaces, uplinks = world.uplinks, TMP = world.TMP;
const bus = world.bus, call = world.call, has = world.has, clamp = world.clamp, later = world.later, commit = world.commit, list = world.list, ownAddresses = world.ownAddresses, toInt = world.toInt, loadConfig = world.loadConfig;
const MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/;

// Reads /etc/config/firewall, network and dhcp as they are and changes only
// what it is asked to, option by option, so everything made in LuCI stays.
// No option that could start a program can be written from here. A change is
// checked by fw4 first and takes itself back unless somebody confirms it. The
// way back is on flash: it also works after pulling the plug.

const UNDO = '/etc/wrthog-undo.json', CONFIGS = [ 'firewall', 'network', 'dhcp' ];
let pending = null, undoTimer = null, busyRules = false, hits = null, hitsAt = 0, skipped = [];

const isV4 = (a) => match(a, /^[0-9]{1,3}(\.[0-9]{1,3}){3}$/) != null && !!iptoarr(a);
const isV6 = (a) => index(a, ':') >= 0 && match(a, /^[0-9a-fA-F:.]+$/) != null && !!iptoarr(a);

function isNet(v, v6) {
	let p = split(v, '/'), six = isV6(p[0]);

	return length(p) <= 2 && (six || isV4(p[0])) && (v6 == null || v6 == six) && (length(p) == 1 || (match(p[1], /^[0-9]{1,3}$/) != null && +p[1] <= (six ? 128 : 32)));
}

const plain = (v) => replace(v, /^! ?/, '');
const like = (re) => (v) => match(v, re) != null;
const bool = like(/^[01]$/);
const ports = (v) => { let m = match(plain(v), /^([0-9]{1,5})([-:]([0-9]{1,5}))?$/); return m != null && +m[1] <= 65535 && (!m[3] || (+m[3] <= 65535 && +m[3] >= +m[1])); };
const named = (v) => length(v) <= 90 && match(v, /[[:cntrl:]"\\]/) == null;
const nets = (v) => isNet(plain(v));
const clock = like(/^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/);
const word = like(/^[A-Za-z0-9_]{1,15}$/);
const policy = like(/^(ACCEPT|REJECT|DROP)$/);
const small = like(/^[0-9]{1,9}$/);
const zoneRef = like(/^(\*|[A-Za-z0-9_]{1,15})$/);

const MATCHES = {
	enabled: bool, name: named, family: like(/^(any|ipv4|ipv6)$/), src: zoneRef, dest: zoneRef,
	proto: like(/^(all|tcp|udp|tcpudp|udplite|icmp|ipv6-icmp|igmp|esp|ah|gre|sctp|[0-9]{1,3})$/),
	src_ip: nets, src_mac: (v) => match(lc(plain(v)), MAC) != null, src_port: ports, dest_ip: nets, dest_port: ports,
	start_time: clock, stop_time: clock, start_date: like(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/), stop_date: like(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
	weekdays: like(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/), utc_time: bool, limit: like(/^[0-9]{1,6}\/(second|minute|hour|day)$/), limit_burst: small, log: bool, counter: bool
};

// what may be written: configuration, then option by option. "need" has to be there.
const WRITES = {
	rule: { file: 'firewall', need: [ 'target' ], v: { ...MATCHES, target: policy, icmp_type: like(/^[a-z0-9\/-]{1,40}$/) } },
	redirect: { file: 'firewall', need: [ 'src' ], v: { ...MATCHES, target: like(/^(DNAT|SNAT)$/), src_dip: nets, src_dport: ports, reflection: bool, reflection_src: like(/^(internal|external)$/) } },
	forwarding: { file: 'firewall', need: [ 'src', 'dest' ], v: { enabled: bool, name: named, family: MATCHES.family, src: zoneRef, dest: zoneRef } },
	zone: { file: 'firewall', need: [ 'name' ], v: { name: like(/^[A-Za-z0-9_]{1,11}$/), network: word, input: policy, output: policy, forward: policy, masq: bool, masq6: bool, mtu_fix: bool, log: bool, family: MATCHES.family } },
	route: { file: 'network', need: [ 'target', 'interface' ], v: { disabled: bool, interface: word, target: (v) => isNet(v, false), netmask: isV4, gateway: isV4, metric: small, mtu: small, table: like(/^([0-9]{1,5}|main|local|default)$/), source: isV4, onlink: bool, type: like(/^(unicast|blackhole|unreachable|prohibit)$/) } },
	route6: { file: 'network', need: [ 'target', 'interface' ], v: { disabled: bool, interface: word, target: (v) => isNet(v, true), gateway: isV6, metric: small, mtu: small, table: like(/^([0-9]{1,5}|main|local|default)$/), source: (v) => isNet(v, true), onlink: bool, type: like(/^(unicast|blackhole|unreachable|prohibit)$/) } },
	host: { file: 'dhcp', need: [ 'mac', 'ip' ], v: { name: like(/^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/), mac: like(/^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/), ip: isV4 } }
};

// Changes that somebody prepared elsewhere, but did not save, stay out.
const ownCursor = () => { fs.mkdir(`${TMP}/uci`, 0700); return cursor('/etc/config', `${TMP}/uci`); };
const configRev = () => join('.', map(CONFIGS, f => { let s = fs.stat(`/etc/config/${f}`); return s ? `${s.inode}-${s.mtime}-${s.size}` : '0'; }));
const canRules = () => which('fw4') != null && which('nft') != null && uplinks().router;

function reloadFor(files, done) {
	let bad = false, left = 1, end = (code) => {
		bad = bad || code != 0;

		if (--left == 0)
			done(!bad);
	};

	if (index(files, 'network') >= 0) {
		bus.error();
		call('network', 'reload');
		bad = !!bus.error();
	}

	if (index(files, 'dhcp') >= 0 && fs.access('/etc/init.d/dnsmasq', 'x')) {
		left++;
		run([ '/etc/init.d/dnsmasq', 'reload' ], end, true);
	}

	if (index(files, 'firewall') >= 0) {
		left++;
		run([ '/etc/init.d/firewall', 'reload' ], end, true);
	}

	hitsAt = 0;
	end(0);
}

function writeSafely(path, s) {
	let tmp = path + '.wrthog', mode = fs.stat(path)?.mode;

	fs.writefile(tmp, '');
	fs.chmod(tmp, mode == null ? 0600 : mode & 0777);

	if (fs.writefile(tmp, s) != length(s)) {
		fs.unlink(tmp);

		return false;
	}

	return fs.rename(tmp, path);
}

function takeBack(done) {
	let u = parse(fs.readfile(UNDO) || ''), files = [], ok = true;

	if (undoTimer) undoTimer.cancel();
	undoTimer = null;
	pending = null;

	for (let f in CONFIGS)
		if (type(u?.files?.[f]) == 'string') {
			ok = writeSafely(`/etc/config/${f}`, u.files[f]) && ok;
			push(files, f);
		}

	// without the old files in place the way back must not be lost
	if (ok)
		fs.unlink(UNDO);

	reloadFor(files, (good) => done ? done(ok && good) : 0);
}

// One change: { op: add|set|del|move, type, id, before, v }. "id" is the name of
// the section, or for something new a name of its own that later ones can use.
function changeOne(c, o, fresh, touched) {
	let real = (id) => fresh[id] || id, w, id = o.id;

	if (type(o) != 'object' || type(id) != 'string' || !(o.op in { add: 1, set: 1, del: 1, move: 1 }))
		return 'op';

	w = WRITES[o.type];

	if (!w)
		return 'type';

	touched[w.file] = true;

	if (o.op == 'add') {
		if (!match(id, /^new[0-9]{1,6}$/) || fresh[id])
			return 'id';

		fresh[id] = c.add(w.file, o.type);
	}
	else if (c.get(w.file, real(id)) != o.type)
		return 'id';

	id = real(id);

	if (o.op == 'del')
		return c.delete(w.file, id) ? null : 'id';

	if (o.v != null && type(o.v) != 'object')
		return 'v';

	for (let k, v in o.v || {}) {
		if (!w.v[k])
			return k;

		if (v == null || v === '' || (type(v) == 'array' && !length(v))) {
			if (c.get(w.file, id, k) != null)
				c.delete(w.file, id, k);

			continue;
		}

		let l = type(v) == 'array' ? v : [ v ];

		if (length(l) > 100 || length(filter(l, x => type(x) != 'string' || !w.v[k](x))))
			return k;

		// a list stays a list, a single value a single value
		c.set(w.file, id, k, v);
	}

	for (let k in w.need)
		if (c.get(w.file, id, k) == null)
			return k;

	if (o.before != null) {
		let to = o.before == '' ? null : real(o.before), all = c.get_all(w.file), me = all[id]['.index'], at = 0;

		if (to != null) {
			if (all[to]?.['.type'] != o.type)
				return 'before';

			at = all[to]['.index'];
		}
		else {
			// the last of its kind
			for (let k, s in all)
				if (s['.type'] == o.type && s['.index'] >= at)
					at = s['.index'] + 1;
		}

		c.reorder(w.file, id, at > me ? at - 1 : at);
	}

	return null;
}

// names that point to nothing would switch a rule off without a word
function loose(c) {
	let zones = { '*': 1 }, ifs = {}, bad = null;

	c.foreach('firewall', 'zone', s => { if (zones[s.name]) bad = 'name'; zones[s.name] = 1; });
	c.foreach('network', 'interface', s => { ifs[s['.name']] = 1; });

	for (let t in [ 'rule', 'redirect', 'forwarding' ])
		c.foreach('firewall', t, s => {
			if (s.enabled == '0')
				return;

			for (let k in [ 'src', 'dest' ])
				if (s[k] != null && !zones[plain(s[k])])
					bad = k;
		});

	for (let t in [ 'route', 'route6' ])
		c.foreach('network', t, s => { if (s.disabled != '1' && s.interface != null && !ifs[s.interface]) bad = 'interface'; });

	return bad;
}

function applyRules(args, reply) {
	let c = ownCursor(), fresh = {}, touched = {}, before = {}, files, i = 0;

	if (!canRules())
		return reply({ error: 'no router' });

	if (pending || busyRules)
		return reply({ error: 'pending', pending });

	if (type(args.ops) != 'array' || !length(args.ops) || length(args.ops) > 200)
		return reply({ error: 'invalid' });

	if (args.rev != configRev())
		return reply({ error: 'changed' });

	for (let f in CONFIGS)
		c.load(f);

	let was = loose(c), names = {};

	for (let o in args.ops) {
		let what = changeOne(c, o, fresh, touched);

		if (what) {
			for (let f in CONFIGS)
				c.revert(f);

			return reply({ error: 'invalid', at: i, what });
		}

		if (type(o.v?.name) == 'string')
			names[o.v.name] = true;

		i++;
	}

	let now = loose(c);

	if (now && now != was) {
		for (let f in CONFIGS)
			c.revert(f);

		return reply({ error: 'loose', what: now });
	}

	files = keys(touched);

	for (let f in files)
		before[f] = fs.readfile(`/etc/config/${f}`) || '';

	busyRules = true;

	if (!writeSafely(UNDO, sprintf('%J', { at: time(), files: before }))) {
		for (let f in CONFIGS)
			c.revert(f);

		busyRules = false;

		return reply({ error: 'space' });
	}

	system('sync');

	for (let f in files)
		commit(c, f);

	let back = (error, more) => takeBack(() => { busyRules = false; reply({ error, text: more }); });

	run([ '/bin/sh', '-c', 'fw4 check 2>&1' ], (code, s) => {
		let lines = filter(split(replace(s || '', /\x1b\[[0-9;]*m/g, ''), '\n'), l => l != '');

		if (code != 0)
			return back('check', join('\n', slice(lines, -4)));

		// fw4 leaves out what it does not understand: fine for old rules, not for this one
		skipped = filter(lines, l => match(l, /skip|ignoring/) && !match(l, /is disabled/));

		for (let l in skipped)
			for (let name in names)
				if (name != '' && index(l, `(${name})`) >= 0)
					return back('check', l);

		reloadFor(files, (ok) => {
			if (!ok)
				return back('reload');

			// a connection that is open already would simply go on
			for (let a in slice(filter(list(args.cut), x => type(x) == 'string' && (isV4(x) || isV6(x))), 0, 20))
				fs.writefile('/proc/net/nf_conntrack', a + '\n');

			let wait = clamp(+args.seconds || 90, 30, 300);

			busyRules = false;
			pending = { at: time(), until: time() + wait };
			undoTimer = uloop.timer(wait * 1000, () => { warn('wrthogd: nobody confirmed the new rules, going back\n'); takeBack(); });
			reply({ ok: true, pending });
		});
	}, true);
}

// Counters of fw4. They start again whenever the firewall is loaded.
function readHits(s) {
	let r = {};

	for (let x in parse(s || '')?.nftables || []) {
		let name = x.rule?.comment, n;

		if (type(name) != 'string' || substr(name, 0, 6) != '!fw4: ')
			continue;

		for (let e in x.rule.expr || [])
			if (type(e?.counter) == 'object')
				n = e.counter;

		if (!n)
			continue;

		let e = r[substr(name, 6)] ??= [ 0, 0 ];

		e[0] += n.packets;
		e[1] += n.bytes;
	}

	return r;
}

function rulesTable(done) {
	let c = ownCursor(), r = [], hosts = {}, up = uplinks(), can = canRules();

	c.load('firewall');

	for (let s in sort(values(c.get_all('firewall') || {}), (a, b) => a['.index'] - b['.index'])) {
		let v = {};

		for (let k, x in s)
			if (substr(k, 0, 1) != '.')
				v[k] = s['.type'] == 'ipset' && k == 'entry' ? length(list(x)) : x;

		push(r, { id: s['.name'], type: s['.type'], v });
	}

	c.load('dhcp');
	c.foreach('dhcp', 'host', s => { for (let m in list(s.mac)) for (let x in split(m, ' ')) if (s.ip && match(lc(x), MAC)) hosts[lc(x)] = { id: s['.name'], ip: s.ip, name: s.name }; });

	let end = () => done({ can, fw4: which('fw4') != null, rev: configRev(), now: time(), pending, sections: r, hosts, hits: hits || {}, skipped, lines: map(up.wan, w => w.name), files: map(fs.glob('/etc/nftables.d/*.nft'), f => fs.basename(f)) });

	if (!can || time() - hitsAt < 15)
		return end();

	hitsAt = time();
	run([ 'nft', '-j', '-t', 'list', 'table', 'inet', 'fw4' ], (code, s) => {
		hits = code == 0 ? readHits(s) : null;
		end();
	});
}

// ------------------------------------------------------- a line per device
//
// A device or everything of a person over another line or a VPN: a mark on its
// packets and a table with one route per line. Nothing of it is stored in the
// network configuration, and without such a device none of it exists.

const WAYS = 'wrthog_way', MASK = 0x7000000, TABLE = 231, PREF = 7010;
let wayNow = '', wayBad = null;

const wayRival = () => filter([ 'mwan3', 'pbr' ], n => length(values(call('service', 'list', { name: n })?.[n]?.instances || {})) || (n == 'pbr' && has('pbr')))[0] || null;

function wayLines() {
	let r = [], up = uplinks();

	for (let w in up.wan)
		push(r, { name: w.name, dev: w.dev, gw: w.gw, vpn: false });

	for (let i in interfaces())
		if (i.up && i.proto == 'wireguard' && !length(filter(r, x => x.name == i.interface)))
			push(r, { name: i.interface, dev: i.l3_device || i.device, gw: null, vpn: true });

	return r;
}

// "off": nobody has a line of his own any more
function wayApply(done, off) {
	let want = {}, lines = wayLines(), end = (ok) => { if (done) done(ok); };

	for (let key, l in world.conf().labels)
		if (!off && l.way && match(key, /^[0-9a-f]{12}$/))
			push(want[l.way] ??= [], { mac: replace(key, /(..)(..)(..)(..)(..)(..)/, '$1:$2:$3:$4:$5:$6'), strict: l.strict });

	let names = slice(sort(keys(want)), 0, 7), rival = length(names) ? wayRival() : null;

	if ((!length(names) && wayNow == '') || !which('nft'))
		return end(!length(names));

	wayBad = rival;

	// first everything away, then what is needed now
	let sh = `for f in -4 -6; do while ip $f rule del pref ${PREF - 1}; do :; done; for i in 1 2 3 4 5 6 7; do while ip $f rule del pref $((${PREF} + i)); do :; done; ip $f route flush table $((${TABLE} + i)); done; done\n`,
	    nft = `table inet ${WAYS}\ndelete table inet ${WAYS}\n`, marks = '', keep = '', i = 0, out = uniq(map(lines, l => l.dev));

	if (length(names) && !rival && uplinks().router) {
		sh += `for f in -4 -6; do ip $f rule add pref ${PREF - 1} lookup main suppress_prefixlength 0; done\n`;

		for (let name in names) {
			let l = filter(lines, x => x.name == name)[0], macs = join(', ', map(want[name], x => x.mac)), strict = join(', ', map(filter(want[name], x => x.strict), x => x.mac)), mark = sprintf('0x%x', ++i << 24);
			let others = join(', ', map(filter(out, d => d != l?.dev), d => `"${d}"`));

			marks += `		ether saddr { ${macs} } iifname != { ${join(', ', map(out, d => `"${d}"`))} } meta mark set meta mark & 0xf8ffffff | ${mark}\n`;

			if (l && match(l.dev, /^[A-Za-z0-9._@-]+$/) && (!l.gw || isV4(l.gw))) {
				sh += `ip -4 route add default ${l.gw ? 'via ' + l.gw : ''} dev ${l.dev} table ${TABLE + i}\nip -4 rule add pref ${PREF + i} fwmark ${mark}/${sprintf('0x%x', MASK)} lookup ${TABLE + i}\n`;

				// IPv6 would leave through the usual line
				if (others)
					keep += `		ether saddr { ${macs} } meta nfproto ipv6 oifname { ${others} } counter reject with icmpx admin-prohibited\n`;
			}

			if (strict && others)
				keep += `		ether saddr { ${strict} } oifname { ${others} } counter reject with icmpx admin-prohibited\n`;
		}

		nft += `table inet ${WAYS} {
	chain sort {
		type filter hook prerouting priority mangle + 1; policy accept;
${marks}	}
	chain keep {
		type filter hook forward priority filter - 4; policy accept;
${keep}	}
}
`;
	}

	let all = sh + nft, load = () => {
		fs.writefile(`${TMP}/way.nft`, nft);
		fs.writefile(`${TMP}/way.sh`, sh);
		run([ '/bin/sh', '-c', 'nft -f "$1" && sh "$2"; nft list table inet "$3" >/dev/null 2>&1 || [ "$4" = 0 ]', 'way', `${TMP}/way.nft`, `${TMP}/way.sh`, WAYS, `${i}` ], (code) => {
			wayNow = code == 0 && i ? all : '';

			if (code != 0)
				warn('wrthogd: the lines for single devices could not be set\n');

			end(code == 0 && !rival);
		}, true);
	};

	if (wayNow != all)
		return load();

	run([ 'nft', 'list', 'table', 'inet', WAYS ], (code) => code == 0 ? end(!rival) : load());
}

function wayTable() {
	let l = {};

	for (let key, x in world.conf().labels)
		if (x.way)
			l[key] = { line: x.way, strict: !!x.strict };

	return { can: which('nft') != null && uplinks().router, rival: wayBad, lines: map(wayLines(), x => ({ name: x.name, dev: x.dev, vpn: x.vpn })), list: l };
}

// ------------------------------------------------------------- the routes

const KINDS = { unreachable: 1, blackhole: 1, prohibit: 1, throw: 1 };

// "default via 10.0.0.1 dev eth1 proto static metric 10"
function readRoutes(s, v6) {
	let r = [];

	for (let l in split(s || '', '\n')) {
		let f = filter(split(trim(l), / +/), x => x != ''), e = { v6 };

		if (!length(f) || match(f[0], /^(local|broadcast|anycast|multicast|ff)/) || (v6 && match(f[0], /^fe80/)))
			continue;

		if (f[0] in KINDS)
			e.type = shift(f);

		e.to = shift(f);

		for (let i = 0; i < length(f) - 1; i++)
			if (f[i] in { via: 1, dev: 1, metric: 1, table: 1, src: 1, proto: 1 })
				e[f[i]] = f[++i];

		if (e.table == 'local' || (e.dev == 'lo' && !e.type))
			continue;

		if (length(r) < 150)
			push(r, e);
	}

	return r;
}

function routesTable(done) {
	let c = ownCursor(), own = [], routes = [], rules = [], left = 4, end = () => {
		if (--left == 0)
			done({ can: canRules(), rev: configRev(), now: time(), pending, sections: own, routes, rules, way: wayTable() });
	};

	c.load('network');

	for (let t in [ 'route', 'route6', 'rule', 'rule6' ])
		c.foreach('network', t, s => {
			let v = {};

			for (let k, x in s)
				if (substr(k, 0, 1) != '.')
					v[k] = x;

			push(own, { id: s['.name'], type: t, v });
		});

	// a function of its own: older ucode shares the variable of a loop
	let ask = (f, v6) => {
		run([ 'ip', f, 'route', 'show', 'table', 'all' ], (code, s) => { routes = [ ...routes, ...readRoutes(code == 0 ? s : '', v6) ]; end(); });
		run([ 'ip', f, 'rule', 'show' ], (code, s) => {
			for (let l in split(s || '', '\n')) {
				let m = match(l, /^([0-9]+):[ \t]*(.*)$/);

				if (m && !match(m[1], /^(0|32766|32767)$/))
					push(rules, { v6, pref: +m[1], text: trim(m[2]) });
			}

			end();
		});
	};

	ask('-4', false);
	ask('-6', true);
}

// the way of a packet, as the kernel would send it
function pathOf(src, dst, done) {
	let n = isV4(src) ? toInt(src) : null, dev;

	for (let a in ownAddresses())
		if (n != null && !a.wan && a.mask) {
			let m = ~((1 << (32 - a.mask)) - 1) & 0xffffffff;

			if ((toInt(a.addr) & m) == (n & m))
				dev = a.dev;
		}

	run([ 'ip', 'route', 'get', dst, ...(dev ? [ 'from', src, 'iif', dev ] : []) ], (code, s) => {
		let e = { ok: code == 0 }, f = split(split(trim(s || ''), '\n')[0], / +/);

		for (let i = 0; i < length(f) - 1; i++)
			if (f[i] in { via: 1, dev: 1, table: 1 })
				e[f[i]] ??= f[i + 1];

		e.here = f[0] == 'local' || (e.dev == 'lo');
		done(e);
	});
}

// ---------------------------------------------------------- what was refused
//
// An own table that only counts. Every new connection from outside is written
// down before the firewall and again after it; what is missing the second time
// was refused. The same between the networks at home. Nothing is ever dropped
// here, and the firewall itself does not know about it.

const WATCH = 'wrthog_watch', SEEN = 300;
let watching = '', seenBefore = {}, refused = parse(fs.readfile(`${TMP}/refused.json`) || '');

if (type(refused?.hours) != 'object')
	refused = { since: time(), hours: {}, from_: {}, ports: {}, inner: {} };

function watchText(devs) {
	let w = `{ ${join(', ', map(devs, d => `"${d}"`))} }`, key = (f) => `${f} saddr . meta l4proto . th dport counter`, side = (n) => `
	set ${n}4 { type ipv4_addr . inet_proto . inet_service; size 1024; flags dynamic, timeout; timeout 10m; }
	set ${n}6 { type ipv6_addr . inet_proto . inet_service; size 1024; flags dynamic, timeout; timeout 10m; }
	set ${n}h { type ipv4_addr . ipv4_addr . inet_proto . inet_service; size 1024; flags dynamic, timeout; timeout 10m; }
	counter ${n}_v4 { }
	counter ${n}_v6 { }
	counter ${n}_in { }
	chain ${n}_out {
		meta nfproto ipv4 counter name ${n}_v4 meta l4proto { tcp, udp } update @${n}4 { ${key('ip')} }
		meta nfproto ipv6 counter name ${n}_v6 meta l4proto { tcp, udp } update @${n}6 { ${key('ip6')} }
	}
	chain ${n}_home {
		counter name ${n}_in meta nfproto ipv4 meta l4proto { tcp, udp } update @${n}h { ip saddr . ip daddr . meta l4proto . th dport counter }
	}`, hook = (n, prio) => `
	chain ${n}_a { type filter hook input priority filter ${prio}; policy accept; iifname ${w} ct state new meta pkttype host jump ${n}_out; }
	chain ${n}_b { type filter hook forward priority filter ${prio}; policy accept;
		iifname ${w} ct state new jump ${n}_out
		iifname != ${w} oifname != ${w} ct state new jump ${n}_home
	}`;

	return `table inet ${WATCH}\ndelete table inet ${WATCH}\ntable inet ${WATCH} {${side('try')}${side('got')}${hook('try', '- 3')}${hook('got', '+ 3')}\n}\n`;
}

// keep the busiest ones only
function trimTo(o, n) {
	if (length(o) <= n * 1.2)
		return;

	for (let k in slice(sort(keys(o), (a, b) => o[b].n - o[a].n), n))
		delete o[k];
}

function readWatch(s) {
	let now = {}, n = {}, hour = int(time() / 3600), h = refused.hours[`${hour}`] ??= [ 0, 0, 0 ];

	for (let x in parse(s || '')?.nftables || []) {
		if (x.counter)
			now[x.counter.name] = x.counter.packets;

		for (let e in x.set?.elem || []) {
			let v = e?.elem?.val?.concat, c = e?.elem?.counter?.packets;

			if (v && c)
				now[`${x.set.name} ${join(' ', v)}`] = c;
		}
	}

	// an element that was gone in between starts at zero again
	for (let k, v in now)
		n[k] = v - (seenBefore[k] != null && seenBefore[k] <= v ? seenBefore[k] : 0);

	seenBefore = now;

	let less = (k) => max(0, (n['try' + k] || 0) - (n['got' + k] || 0));

	h[0] += less('_v4');
	h[1] += less('_v6');
	h[2] += less('_in');

	for (let k, v in n) {
		let m = match(k, /^try([46h]) (.*)$/), d = m ? less(m[1] + ' ' + m[2]) : 0, f;

		if (d < 1)
			continue;

		f = split(m[2], ' ');

		if (m[1] == 'h') {
			let e = refused.inner[m[2]] ??= { n: 0 };

			e.n += d;
			e.at = time();
			continue;
		}

		let e = refused.from_[f[0]] ??= { n: 0, p: {} }, p = `${f[1]}/${f[2]}`, q = refused.ports[p] ??= { n: 0 };

		e.n += d;
		e.at = time();
		q.n += d;

		if (length(e.p) < 20 || e.p[p])
			e.p[p] = (e.p[p] || 0) + d;
	}

	for (let k in keys(refused.hours))
		if (+k <= hour - 24)
			delete refused.hours[k];

	// names and numbers of yesterday go as well
	for (let o in [ refused.from_, refused.inner ])
		for (let k in keys(o))
			if (o[k].at < time() - 86400)
				delete o[k];

	trimTo(refused.from_, SEEN);
	trimTo(refused.ports, SEEN);
	trimTo(refused.inner, SEEN);
}

function watch(done) {
	let up = uplinks(), devs = up.router && world.conf().watch && which('nft') ? sort(uniq(map(up.wan, w => w.dev))) : [], id = join(' ', devs), end = () => { if (done) done(); };

	if (id == '' && watching == '')
		return end();

	let load = () => {
		// no line right now is not a reason to forget the table
		if (id == '' && world.conf().watch)
			return end();

		fs.writefile(`${TMP}/watch.nft`, id == '' ? `table inet ${WATCH}\ndelete table inet ${WATCH}\n` : watchText(devs));
		seenBefore = {};
		run([ 'nft', '-f', `${TMP}/watch.nft` ], (code) => {
			watching = code == 0 ? id : '';

			if (code != 0)
				warn('wrthogd: nftables cannot count what the firewall refuses\n');

			end();
		});
	};

	if (watching == '')
		return load();

	run([ 'nft', '-j', 'list', 'table', 'inet', WATCH ], (code, s) => {
		if (code == 0)
			readWatch(s);

		if (code != 0 || watching != id)
			return load();

		end();
	});
}

function refusedTable() {
	let top = (o, n) => { let r = {}; for (let k in slice(sort(keys(o), (a, b) => o[b].n - o[a].n), 0, n)) r[k] = o[k]; return r; };

	return { on: watching != '', since: refused.since, now: time(), hours: refused.hours, sources: top(refused.from_, 60), ports: top(refused.ports, 40), inner: top(refused.inner, 60) };
}

// Hours in rules are turned into UTC when the firewall is loaded, so they are
// wrong after the clocks change until it is loaded once more.
const utcOffset = () => { let t = time(), a = localtime(t), b = gmtime(t); return ((a.hour * 60 + a.min) - (b.hour * 60 + b.min) + 2160) % 1440; };
let offset = utcOffset();

function clocksChanged() {
	let o = utcOffset(), timed = false;

	if (o == offset || pending || busyRules)
		return;

	offset = o;
	cursor().foreach('firewall', 'rule', s => { timed = timed || (s.enabled != '0' && !!(s.start_time || s.stop_time)); });

	if (timed && which('fw4'))
		run([ '/etc/init.d/firewall', 'reload' ], () => 0);
}

return {
	waits: () => pending != null || busyRules,
	refused: refusedTable,
	lines: () => wayApply(),
	save: () => fs.writefile(`${TMP}/refused.json`, sprintf('%J', refused)),

	tick: () => {
		wayApply();
		watch();
		clocksChanged();
	},

	recover: () => {
		warn('wrthogd: found rules that nobody confirmed, going back\n');
		takeBack();
	},

	// switched off: every device takes the usual line and nothing is counted.
	// The rules belong to the router and stay.
	stop: () => {
		wayNow = 'unknown';
		wayApply(null, true);
		watching = '';
		seenBefore = {};
		run([ 'nft', 'delete', 'table', 'inet', WATCH ], () => 0, true);
	},

	rules: (req) => {
		later(req);
		rulesTable((r) => req.reply({ ...r, old: world.direct() }));
	},

	routes: (req) => {
		later(req);
		routesTable((r) => req.reply(r));
	},

	path: (req) => {
		let src = req.args.src || '', dst = req.args.dst || '';

		if (!isV4(dst) || (src != '' && !isV4(src)))
			return req.reply({ error: 'invalid' });

		later(req);
		pathOf(src, dst, (r) => req.reply(r));
	},

	change: (req) => {
		// it has to answer and to load the firewall at the same time
		if (type(req.defer) != 'function')
			return req.reply({ error: 'old' });

		later(req);
		applyRules(req.args, (r) => req.reply(r));
	},

	// the web interface got here through a new connection: it works
	confirm: (req) => {
		if (!pending)
			return req.reply({ error: 'late' });

		if (undoTimer) undoTimer.cancel();
		undoTimer = null;
		pending = null;
		fs.unlink(UNDO);

		return req.reply({ ok: true });
	},

	takeback: (req) => {
		if (!pending)
			return req.reply({ error: 'late' });

		later(req);
		takeBack((ok) => req.reply({ ok }));
	},

	way: (req) => {
		let macs = split(lc(req.args.mac || ''), ','), line = req.args.line || '', c = cursor();

		if (!wayTable().can)
			return req.reply({ error: 'no router' });

		if (length(macs) > 100 || length(filter(macs, m => !match(m, MAC))) || (line != '' && !length(filter(wayLines(), l => l.name == line))))
			return req.reply({ error: 'invalid' });

		if (line != '' && wayRival())
			return req.reply({ error: 'rival', what: wayRival() });

		c.load('wrthog');

		for (let mac in macs) {
			let key = replace(mac, /:/g, '');

			if (!c.get('wrthog', key))
				c.set('wrthog', key, 'label');

			for (let k, v in { way: line, strict: line != '' && req.args.strict ? '1' : '' })
				if (v != '')
					c.set('wrthog', key, k, v);
				else if (c.get('wrthog', key, k) != null)
					c.delete('wrthog', key, k);
		}

		commit(c, 'wrthog');
		loadConfig();
		later(req);
		wayApply((ok) => req.reply({ ok, way: wayTable() }));
	}
};

};
