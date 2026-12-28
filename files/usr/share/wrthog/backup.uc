// SPDX-License-Identifier: Apache-2.0
//
// The settings of this device: kept at night when something has changed, handed
// out for a file to take along, and put back with a way back in case nobody
// reports afterwards.

'use strict';

return (w) => {

const fs = w.fs, uloop = w.uloop, run = w.run, cursor = w.cursor, TMP = w.TMP;

const DIR = '/etc/wrthog-backup', STATE = '/etc/wrthog-restore.json', STAGE = `${TMP}/backup`;
const INFO = 'etc/backup/wrthog.json', PACKAGES = 'etc/backup/wrthog-packages.txt', LABELS = 'etc/config/wrthog';
const COUNT = 5, LARGEST = 1048576, RESERVE = 524288, PIECE = 49152;

// Wrthog itself does not belong into it: an old copy would come back as well.
// Neither do the copies, nor what lives only until the next start.
const OWN = /^(www\/wrthog\/|usr\/share\/wrthog\/|usr\/sbin\/wrthogd$|etc\/init\.d\/wrthog$|etc\/rc\.d\/|usr\/share\/rpcd\/acl\.d\/wrthog|lib\/upgrade\/keep\.d\/wrthog$|etc\/wrthog-|etc\/backup\/|etc\/uci-defaults\/)/;

// sysupgrade only names what differs from the package. A file that is still
// untouched today may be changed tomorrow, so these are always kept.
const ALWAYS = [ '/etc/config/*', '/etc/crontabs/*', '/etc/dropbear/*', '/etc/nftables.d/*', '/etc/firewall.user', '/etc/dnsmasq.conf', '/etc/rc.local', '/etc/passwd', '/etc/shadow', '/etc/group', '/www/wrthog/extra/*' ];

let busy = null, last = {}, checked = 0, ticket = null, waiting = null, compared = null, comparedAt = 0;

const safe = (p) => length(p) > 0 && length(p) < 400 && !match(p, /^[\/-]|(^|\/)\.\.(\/|$)|[[:cntrl:]]/);
const mine = (p) => match(p, OWN) != null && !match(p, /^www\/wrthog\/extra\/[^\/]+$/);
const sh = (script, args, cb) => run([ '/bin/sh', '-c', script, 'wrthog', ...args ], cb, true);
const there = (p) => fs.lstat('/' + p)?.type in { file: 1, link: 1 };
const names = (l) => filter(type(l) == 'array' ? l : [], x => type(x) == 'string' && match(x, /^[A-Za-z0-9._+-]{1,64}$/));
const soon = (f) => uloop.timer(100, f);
const boot = () => trim(fs.readfile('/proc/sys/kernel/random/boot_id') || '');
const archive = (id) => `${DIR}/${id}.tgz`;

function board() {
	let b = w.call('system', 'board') || {};

	return { host: b.hostname, model: b.model, board: b.board_name, release: b.release?.version };
}

function room() {
	let s = fs.statvfs ? fs.statvfs('/overlay') || fs.statvfs('/') : null;

	if (s?.blocks)
		return s.bavail * (s.frsize || s.bsize);

	// OpenWrt 23.05 and older cannot ask for it directly
	let p = fs.popen('df -k /overlay 2>/dev/null || df -k /'), l = p ? split(trim(p.read('all') || ''), '\n') : [], m = length(l) ? match(l[length(l) - 1], / ([0-9]+) +[0-9]+% /) : null;

	if (p)
		p.close();

	return m ? +m[1] * 1024 : null;
}

// which services start with the device
function services() {
	let on = {}, all = [];

	for (let f in fs.glob('/etc/rc.d/S[0-9][0-9]*') || [])
		on[replace(f, /^.*\/S[0-9][0-9]/, '')] = true;

	for (let f in fs.glob('/etc/init.d/*') || [])
		push(all, replace(f, /^.*\//, ''));

	all = sort(filter(names(all), n => n != 'wrthog'));

	return { on: filter(all, n => on[n]), off: filter(all, n => !on[n]) };
}

// newest first
function stands() {
	let r = [];

	for (let f in fs.glob(`${DIR}/[0-9]*.json`) || []) {
		let m = w.parse(fs.readfile(f));

		if (type(m) == 'object' && type(m.id) == 'int' && type(m.files) == 'object' && fs.access(archive(m.id)))
			push(r, m);
	}

	return sort(r, (a, b) => b.id - a.id);
}

const standOf = (id) => filter(stands(), s => s.id == id)[0];

function drop(id) {
	fs.unlink(`${DIR}/${id}.json`);
	fs.unlink(archive(id));
}

// path -> checksum. A break of the internet is written into Wrthog's own
// settings and comes and goes, that alone is no reason for a new copy.
function sums(root, paths, cb) {
	let r = {}, plain = [];

	for (let p in paths) {
		let s = fs.lstat(root + p);

		if (s?.type == 'link')
			r[p] = '>' + (fs.readlink(root + p) || '');
		else if (s?.type == 'file')
			push(plain, p);
	}

	if (!length(plain))
		return cb(r);

	sh('cd "$1" || exit 1; shift; sha256sum "$@"; [ ! -f ' + LABELS + ' ] || grep -v "option pause" ' + LABELS + ' | sha256sum', [ root, ...plain ], (code, s) => {
		for (let l in split(s || '', '\n')) {
			let m = match(l, /^([0-9a-f]{64})  (.+)$/);

			if (m)
				r[m[2] == '-' ? LABELS : m[2]] = substr(m[1], 0, 20);
		}

		cb(r);
	});
}

function packages(cb) {
	run(w.which('apk') ? [ 'apk', 'info' ] : [ 'opkg', 'list-installed' ], (code, s) => cb(sort(names(map(split(s || '', '\n'), l => split(l, ' ')[0])))), true);
}

// Packs the settings as they are now into RAM. "extra" are files that have to
// be in it although nobody would miss them otherwise.
function collect(extra, cb) {
	run([ '/sbin/sysupgrade', '-l' ], (code, s) => {
		let want = {}, more = {};

		for (let p in [ ...split(s || '', '\n'), ...map(ALWAYS, g => fs.glob(g) || []) ])
			for (let q in type(p) == 'array' ? p : [ p ]) {
				q = replace(q, /^\/+/, '');

				if (safe(q) && !mine(q) && there(q))
					want[q] = true;
			}

		for (let p in extra)
			if (!want[p] && safe(p) && !mine(p) && there(p))
				more[p] = true;

		let list = sort([ ...keys(want), ...keys(more) ]);

		sh('umask 077; rm -rf "$1"; mkdir -p "$1/r/etc/backup" && cd / || exit 1; s="$1"; shift; tar -cf "$s/a" "$@" && tar -xf "$s/a" -C "$s/r" && rm "$s/a"', [ STAGE, ...list ], (code) => {
			if (code != 0 || !length(list))
				return cb({ error: 'failed' });

			packages((have) => sums(`${STAGE}/r/`, list, (files) => {
				let sv = services(), b = board(), us = 0;

				// what unpacking will write, so that a restore can ask for the room
				for (let p in list)
					us += fs.lstat(`${STAGE}/r/${p}`)?.size || 0;

				let m = { v: 1, at: time(), ...b, on: sv.on, off: sv.off, usize: us };

				fs.writefile(`${STAGE}/r/${INFO}`, sprintf('%J\n', m));
				fs.writefile(`${STAGE}/r/${PACKAGES}`, join('\n', have) + '\n');
				sh('umask 077; cd "$1/r" || exit 1; shift; tar -czf ../out.tgz "$@" && cd .. && rm -rf r', [ STAGE, ...list, INFO, PACKAGES ], (code) => {
					let size = fs.stat(`${STAGE}/out.tgz`)?.size || 0;

					if (code != 0 || !size)
						return cb({ error: 'failed' });

					cb({ ...m, files, extra: keys(more), have, size, file: `${STAGE}/out.tgz` });
				});
			}));
		});
	}, true);
}

const equal = (a, b) => sprintf('%J', a) == sprintf('%J', b);

// would a new copy say the same as this one?
function same(old, m) {
	if (!old || !equal(old.on, m.on))
		return false;

	for (let p, s in m.files)
		if (old.files[p] != s)
			return false;

	for (let p in old.files)
		if (!m.files[p] && index(old.extra || [], p) < 0)
			return false;

	return true;
}

// Into flash, with the oldest making room. Nothing is thrown away if there
// would not be enough room anyway.
function store(m, by, keep, cb) {
	if (m.size > LARGEST)
		return cb({ error: 'big' });

	let l = stands(), id = max(time(), length(l) ? l[0].id + 1 : 0), meta = { ...m, id, by }, out = [], need, free = room();

	delete meta.file;

	let s = sprintf('%J\n', meta);

	need = m.size + length(s) + RESERVE;

	for (let i = length(l) - 1; i >= 0; i--)
		if (index(keep, l[i].id) < 0 && (length(l) - length(out) >= COUNT || (free != null && free < need))) {
			push(out, l[i].id);
			free = free == null ? null : free + l[i].size;
		}

	if (free != null && free < need)
		return cb({ error: 'space' });

	for (let o in out)
		drop(o);

	// the description comes last: without it a copy does not count
	sh('umask 077; mkdir -p "$1" && chmod 700 "$1" && cp "$2" "$1/new" && cmp -s "$2" "$1/new" && mv "$1/new" "$3" && sync || { rm -f "$1/new"; exit 1; }', [ DIR, m.file, archive(id) ], (code) => {
		if (code != 0)
			return cb({ error: 'space' });

		fs.writefile(`${DIR}/${id}.json`, s);

		if (fs.stat(`${DIR}/${id}.json`)?.size != length(s)) {
			drop(id);

			return cb({ error: 'space' });
		}

		fs.chmod(`${DIR}/${id}.json`, 0600);
		cb({ id });
	});
}

const clean = () => sh('rm -rf "$1"', [ STAGE ], () => 0);

function make(by, extra, keep, cb) {
	busy = 'make';
	collect(extra, (m) => {
		let done = (r) => {
			busy = null;
			checked = time();
			compared = null;
			last = { ...last, error: r.error || '' };
			cb(r, m);
		};

		if (m.error)
			return done(m);

		let l = stands();

		if (same(l[0], m))
			return done({ id: l[0].id, same: true });

		store(m, by, keep, done);
	});
}

// ---------------------------------------------------------------- compare

// what is different today: { stand: { change, stay, on, off } }
function compare(cb) {
	if (compared && time() - comparedAt < 20)
		return cb(compared);

	let l = stands(), all = {}, now = [];

	for (let f in fs.glob('/etc/config/*') || [])
		push(now, substr(f, 1));

	for (let p in now)
		all[p] = true;

	for (let s in l)
		for (let p in s.files)
			all[p] = true;

	sums('/', sort(keys(all)), (files) => {
		let sv = services();

		compared = {};
		comparedAt = time();

		for (let s in l)
			compared[s.id] = {
				change: filter(sort(keys(s.files)), p => files[p] != s.files[p]),
				stay: filter(now, p => !s.files[p]),
				on: filter(s.on || [], n => index(sv.off, n) >= 0),
				off: filter(s.off || [], n => index(sv.on, n) >= 0)
			};

		cb(compared);
	});
}

function table(req) {
	let id = req.args.id || 0;

	w.later(req);

	let answer = (lack) => compare((d) => {
		let b = board();

		req.reply({
			can: true, now: time(), checked, busy, free: int((room() || 0) / 1024), error: last.error || null, result: last.result || null,
			wait: waiting ? { left: max(0, waiting.until - w.up()) } : null, restoring: fs.access(STATE) == true,
			lack,
			stands: map(stands(), s => ({ id: s.id, at: s.at, by: s.by, size: s.size, release: s.release, fits: s.board == b.board, ...(d[s.id] || { change: [], stay: [], on: [], off: [] }) }))
		});
	});

	let s = id ? standOf(id) : null;

	if (!s)
		return answer(null);

	packages((have) => answer(filter(s.have || [], p => index(have, p) < 0)));
}

// ----------------------------------------------------------------- put back

// The note only counts once it is really in place: written to the side, read
// back, compared, and renamed over. Otherwise a full flash could pretend to
// have been written, and the device would not know the way back.
function note(o) {
	let s = sprintf('%J\n', o), tmp = STATE + '.wrthog';

	fs.writefile(tmp, '');
	fs.chmod(tmp, 0600);

	if (fs.writefile(tmp, s) != length(s) || (fs.readfile(tmp) || '') != s) {
		fs.unlink(tmp);
		return false;
	}

	return fs.rename(tmp, STATE);
}

const restart = () => sh('sync; sleep 2; reboot', [], () => 0);

// Turns services on and off the way they were. Wrthog itself is not in the
// lists and stays on, or nobody could take anything back.
function arrange(on, off, cb) {
	let now = services(), a = filter(names(on), n => index(now.off, n) >= 0), b = filter(names(off), n => index(now.on, n) >= 0);

	sh('m=enable; for s in "$@"; do [ "$s" = -- ] && { m=disable; continue; }; "/etc/init.d/$s" $m; done; exit 0', [ ...a, '--', ...b ], cb);
}

const unpack = (id, cb) => sh('gzip -t "$1" && cd / && tar -xzf "$1" && rm -f "$2" "$3" && { rmdir etc/backup; sync; }', [ archive(id), INFO, PACKAGES ], cb);

function goBack(why) {
	let o = w.parse(fs.readfile(STATE)) || {}, s = standOf(o.before);

	if (waiting) {
		waiting.timer.cancel();
		waiting = null;
	}

	busy = 'restore';

	if (!note({ ...o, phase: 'undo', why }))
		warn('wrthogd: the note of the way back is not on flash\n');

	let end = (code) => {
		fs.writefile(`${DIR}/result`, sprintf('%J\n', { what: code == 0 ? 'back' : 'failed', why, at: time() }));
		fs.unlink(STATE);

		// a note that will not go away would send the device into a start
		// loop: it stays up, and the next start will deal with it
		if (fs.access(STATE)) {
			warn('wrthogd: the note of the way back stays, the device stays up\n');
			return (busy = null);
		}

		restart();
	};

	if (!s)
		return end(1);

	// what only came with the other copy goes away before unpacking, so that
	// a full flash has the room of those files
	for (let p in type(o.created) == 'array' ? o.created : [])
		if (type(p) == 'string' && safe(p) && !mine(p))
			fs.unlink('/' + p);

	unpack(s.id, (code) => arrange(s.on, s.off, () => end(code)));
}

// The login of Wrthog and what it may do stay as they are now. Otherwise an old
// copy would give rights back that somebody has taken away.
function keepLogin(own) {
	let c = cursor();

	fs.unlink('/tmp/.uci/rpcd');
	fs.unlink('/tmp/.uci/wrthog');
	c.load('rpcd');
	c.delete('rpcd', 'wrthog');
	c.set('rpcd', 'wrthog', 'login');

	for (let k, v in own)
		if (substr(k, 0, 1) != '.')
			c.set('rpcd', 'wrthog', k, v);

	w.commit(c, 'rpcd');
	c = cursor();
	c.load('wrthog');

	if (c.get('wrthog', 'main', 'enabled') == '0') {
		c.set('wrthog', 'main', 'enabled', '1');
		w.commit(c, 'wrthog');
	}
}

function putBack(id) {
	let s = standOf(id), own = cursor().get_all('rpcd', 'wrthog');

	make('restore', keys(s.files), [ id ], (r) => {
		if (r.error || !own) {
			last = { ...last, result: { what: 'not', why: r.error || 'failed', at: time() } };
			clean();

			return;
		}

		// unpacking writes every file of the copy, so the room is asked for
		// before anything changes: store(), which checks as well, is skipped
		// when the stand is the same as now. An older copy without usize has
		// none: four times the packed size is a rough room.
		let need = (s.usize || s.size * 4) + RESERVE, free = room();

		if (free != null && free < need) {
			last = { ...last, result: { what: 'not', why: 'space', at: time() } };
			clean();

			return;
		}

		busy = 'restore';

		let o = { phase: 'write', id, before: r.id, created: filter(keys(s.files), p => !there(p)), boot: boot(), boots: 0 };

		// without the note on flash a break now would not find the way back
		if (!note(o)) {
			last = { ...last, result: { what: 'not', why: 'space', at: time() } };
			busy = null;
			clean();

			return;
		}

		clean();
		sh('sync', [], () => unpack(id, (code) => {
			if (code != 0)
				return goBack('damaged');

			keepLogin(own);
			arrange(s.on, s.off, () => {
				// if the note does not make it, the restart undoes the copy:
				// a start that finds "write" goes back
				if (!note({ ...o, phase: 'boot' }))
					warn('wrthogd: the note of the restored settings is not on flash\n');

				restart();
			});
		}));
	});
}

function settle(what) {
	if (waiting)
		waiting.timer.cancel();

	waiting = null;
	fs.unlink(STATE);
	last = { ...last, result: { what, at: time() } };
}

// ------------------------------------------------------ files in and out

const LIFE = 300;

function endTicket() {
	if (ticket)
		fs.unlink(ticket.path);

	ticket = null;
}

function token() {
	let f = fs.open('/dev/urandom', 'r'), s = f.read(16), r = '';

	f.close();

	for (let i = 0; i < 16; i++)
		r += sprintf('%02x', ord(s, i));

	return r;
}

// Everything is asked for with the password of root once, the pieces after that
// with a ticket that is good for a few minutes.
function open(a) {
	let id = a.id || 0, out = a.kind != 'put', s = id ? standOf(id) : null;

	if (id && !s)
		return { error: 'gone' };

	endTicket();
	ticket = { id: token(), out, path: `${TMP}/backup.file`, until: w.up() + LIFE, ready: false, error: null };

	let t = ticket, take = (path) => sh('umask 077; cp "$1" "$2"', [ path, t.path ], (code) => {
		t.ready = code == 0;
		t.error = code == 0 ? null : 'failed';
		clean();
	});

	if (!out) {
		fs.unlink(t.path);
		t.ready = true;
	}
	else if (s)
		take(archive(id));
	else
		// a full flash is no reason not to hand it out
		make('hand', [], [], (r, m) => {
			if (m.file)
				take(m.file);
			else
				t.error = 'failed';
		});

	return { ok: true, ticket: t.id, piece: PIECE };
}

function piece(a) {
	let t = ticket;

	if (t.error)
		return { error: t.error };

	if (!t.ready)
		return { wait: true };

	let size = fs.stat(t.path)?.size || 0, f = fs.open(t.path, 'r');

	if (!f)
		return { error: 'late' };

	f.seek(w.clamp(int(a.at) || 0, 0, size));

	let s = f.read(PIECE);

	f.close();

	return { size, data: b64enc(s || '') };
}

function put(a) {
	let size = fs.stat(ticket.path)?.size || 0, s = type(a.data) == 'string' ? b64dec(a.data) : null;

	if (s == null || !length(s))
		return { error: 'invalid' };

	if (a.at != size)
		return { error: 'order', at: size };

	if (size + length(s) > LARGEST)
		return { error: 'big' };

	let f = fs.open(ticket.path, 'a', 0600);

	if (!f)
		return { error: 'space' };

	f.write(s);
	f.close();

	return { ok: true, at: size + length(s) };
}

// a file that somebody has kept becomes a copy like the others
function take(cb) {
	let path = ticket.path, end = (r) => { busy = null; compared = null; endTicket(); clean(); cb(r); };

	busy = 'take';
	sh('gzip -t "$1" && tar -tzf "$1"', [ path ], (code, s) => {
		let l = filter(split(s || '', '\n'), p => length(p));

		if (code != 0 || index(l, INFO) < 0 || length(filter(l, p => !safe(p) || (mine(p) && p != INFO && p != PACKAGES))))
			return end({ error: 'format' });

		sh('umask 077; rm -rf "$1"; mkdir -p "$1/r" && tar -xzf "$2" -C "$1/r"', [ STAGE, path ], (code) => {
			let i = w.parse(fs.readfile(`${STAGE}/r/${INFO}`));

			if (code != 0 || type(i) != 'object' || i.v != 1 || type(i.at) != 'int')
				return end({ error: 'format' });

			// it can only be put back there, so do not let it push out others
			if (i.board != board().board)
				return end({ error: 'model', model: `${i.model}` });

			let have = names(split(fs.readfile(`${STAGE}/r/${PACKAGES}`) || '', '\n'));
			let paths = filter(l, p => p != INFO && p != PACKAGES), us = 0;

			for (let p in paths)
				us += fs.lstat(`${STAGE}/r/${p}`)?.size || 0;

			sums(`${STAGE}/r/`, paths, (files) =>
				store({ v: 1, at: i.at, host: `${i.host}`, model: `${i.model}`, board: `${i.board}`, release: `${i.release}`, on: names(i.on), off: names(i.off), files, extra: [], have, usize: us, size: fs.stat(path).size, file: path }, 'file', [], end));
		});
	});
}

// ------------------------------------------------------------------ service

function act(req) {
	let a = req.args, what = a.act;

	if (what == 'keep' || what == 'undo') {
		if (!waiting)
			return req.reply({ error: 'late' });

		if (what == 'keep')
			settle('kept');
		else
			goBack('hand');

		return req.reply({ ok: true });
	}

	if (what in { piece: 1, put: 1, take: 1 }) {
		if (!ticket || type(a.ticket) != 'string' || a.ticket != ticket.id || ticket.until < w.up() || ticket.out != (what == 'piece'))
			return req.reply({ error: 'late' });

		ticket.until = w.up() + LIFE;

		if (what == 'piece')
			return req.reply(piece(a));

		if (busy)
			return req.reply({ error: 'busy' });

		if (what == 'put')
			return req.reply(put(a));

		w.later(req);

		return take((r) => req.reply(r.error ? r : { ok: true, id: r.id }));
	}

	if (!(what in { now: 1, open: 1, restore: 1 }))
		return req.reply({ error: 'invalid' });

	if (busy || fs.access(STATE))
		return req.reply({ error: 'busy' });

	if (what == 'now') {
		// takes a few seconds, the answer does not wait for it
		soon(() => make('hand', [], [], () => clean()));
		busy = 'make';

		return req.reply({ ok: true });
	}

	let no = w.gate(a.password);

	if (no)
		return req.reply({ error: no });

	if (what == 'open')
		return req.reply(open(a));

	let s = standOf(a.id);

	if (!s)
		return req.reply({ error: 'gone' });

	if (s.board != board().board)
		return req.reply({ error: 'model' });

	// first the answer to the change of the firewall that waits
	if (fs.access('/etc/wrthog-undo.json'))
		return req.reply({ error: 'pending' });

	last = { ...last, result: null };
	busy = 'restore';
	soon(() => putBack(s.id));

	return req.reply({ ok: true, patience: w.conf().patience });
}

return {
	table, act,

	// once a minute: at four in the morning, or as soon as the device has been
	// up for ten minutes, if it is off at night
	tick: () => {
		if (ticket && ticket.until < w.up() && !busy)
			endTicket();

		if (busy || fs.access(STATE))
			return;

		let t = localtime();

		if (checked ? (t.hour == 4 && time() - checked > 7200) || time() - checked > 93600 : w.up() > 600)
			make('night', [], [], () => clean());
	},

	// after a start: is there something that nobody has confirmed yet?
	recover: () => {
		let r = w.parse(fs.readfile(`${DIR}/result`));

		if (r) {
			last = { ...last, result: r };
			fs.unlink(`${DIR}/result`);
		}

		if (!fs.access(STATE))
			return;

		let o = w.parse(fs.readfile(STATE));

		if (type(o) != 'object')
			return fs.unlink(STATE);

		if (o.phase != 'boot') {
			warn('wrthogd: putting the settings back was interrupted, going back\n');

			return goBack(o.phase == 'undo' ? o.why : 'interrupted');
		}

		// only this service was started again, not the device
		if (o.boot == boot()) {
			busy = 'restore';

			return restart();
		}

		// one that keeps starting again does not get a third chance
		if (o.boots >= 2)
			return goBack('boots');

		// a start that cannot be counted would never reach the limit above
		if (!note({ ...o, boots: o.boots + 1 }))
			return goBack('boots');

		waiting = { until: w.up() + w.conf().patience, timer: uloop.timer(w.conf().patience * 1000, () => {
			warn('wrthogd: nobody confirmed the settings, going back\n');
			goBack('silent');
		}) };
	}
};

};
