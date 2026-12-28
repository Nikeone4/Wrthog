// SPDX-License-Identifier: Apache-2.0
//
// Locks files with a password, in the browser. Browsers only offer their own
// cryptography over https and Wrthog mostly runs over http, so the well-known
// pieces are here: SHA-256, HMAC, PBKDF2 and AES-256-CBC (FIPS 180-4, RFC 2104,
// RFC 8018, FIPS 197). The result can be opened without Wrthog as well:
//
//   tar -xf file.tar
//   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in backup.enc | tar -x

'use strict';

(() => {

const ROUNDS = 600000, K = new Uint32Array(64), START = new Uint32Array(8), utf = (s) => new TextEncoder().encode(s);

// the constants are the fractions of roots of primes
for (let n = 2, i = 0; i < 64; n++) {
	let prime = true;

	for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
	if (!prime) continue;
	if (i < 8) START[i] = (Math.sqrt(n) % 1) * 4294967296;
	K[i++] = (Math.cbrt(n) % 1) * 4294967296;
}

const W = new Int32Array(64);

function block(H, M, at) {
	for (let i = 0; i < 16; i++) W[i] = M[at + i];
	for (let i = 16; i < 64; i++) {
		const x = W[i - 15], y = W[i - 2];

		W[i] = (((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + W[i - 7] + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10) + W[i - 16]) | 0;
	}

	let a = H[0] | 0, b = H[1] | 0, c = H[2] | 0, d = H[3] | 0, e = H[4] | 0, f = H[5] | 0, g = H[6] | 0, h = H[7] | 0;

	for (let i = 0; i < 64; i++) {
		const t = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + W[i]) | 0, u = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;

		h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
	}
	H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
}

// bytes to words with the padding; "before" are bytes that were hashed already
function words(bytes, before) {
	const n = bytes.length, len = ((n + 8 >> 6) + 1) * 16, M = new Uint32Array(len), bits = (n + (before || 0)) * 8;

	for (let i = 0; i < n; i++) M[i >> 2] |= bytes[i] << 24 - (i & 3) * 8;
	M[n >> 2] |= 128 << 24 - (n & 3) * 8;
	M[len - 1] = bits;
	M[len - 2] = bits / 4294967296;
	return M;
}

const out = (H) => { const r = new Uint8Array(32); for (let i = 0; i < 32; i++) r[i] = H[i >> 2] >>> 24 - (i & 3) * 8; return r; };
const run = (H, M) => { for (let i = 0; i < M.length; i += 16) block(H, M, i); return H; };
const sha = (bytes) => out(run(START.slice(), words(bytes)));

// the two halves of a key, ready to go on from
function keys(key) {
	const k = new Uint8Array(64), pad = (x) => { const M = new Uint32Array(16); for (let i = 0; i < 64; i++) M[i >> 2] |= (k[i] ^ x) << 24 - (i & 3) * 8; const H = START.slice(); block(H, M, 0); return H; };

	k.set(key.length > 64 ? sha(key) : key);
	return [pad(0x36), pad(0x5c)];
}

const hmac = (key, bytes) => { const [i, o] = keys(key); return out(run(o, words(out(run(i, words(bytes, 64))), 64))); };

async function pbkdf2(password, salt, size, rounds, step) {
	const [inner, outer] = keys(password), all = new Uint8Array(size), parts = Math.ceil(size / 32), M = new Uint32Array(16), H = new Uint32Array(8);

	M[8] = 0x80000000;
	M[15] = 96 * 8;
	for (let p = 0; p < parts; p++) {
		const first = new Uint8Array(salt.length + 4);

		first.set(salt);
		first[salt.length + 3] = p + 1;

		const u = run(inner.slice(), words(first, 64)), t = new Uint32Array(8);

		for (let r = 0; r < rounds; r++) {
			if (r) { M.set(u); H.set(inner); block(H, M, 0); u.set(H); }
			M.set(u); H.set(outer); block(H, M, 0); u.set(H);
			for (let i = 0; i < 8; i++) t[i] ^= u[i];
			// let the page breathe
			if (r % 20000 === 19999) { if (step) step((p + r / rounds) / parts); await new Promise((f) => setTimeout(f)); }
		}
		all.set(out(t).subarray(0, size - p * 32), p * 32);
	}
	return all;
}

// ---------------------------------------------------------------- AES-256

const SB = new Uint8Array(256), INV = new Uint8Array(256), twice = (x) => (x << 1 ^ (x >> 7) * 283) & 255;
const M9 = new Uint8Array(256), M11 = new Uint8Array(256), M13 = new Uint8Array(256), M14 = new Uint8Array(256);

for (let p = 1, q = 1, first = true; first || p !== 1; first = false) {
	p = p ^ twice(p);
	q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 128) q ^= 9;
	SB[p] = (q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4) ^ 99) & 255;
}
SB[0] = 99;
for (let i = 0; i < 256; i++) {
	const b = twice(i), d = twice(b), h = twice(d);

	INV[SB[i]] = i; M9[i] = h ^ i; M11[i] = h ^ b ^ i; M13[i] = h ^ d ^ i; M14[i] = h ^ d ^ b;
}

function expand(key) {
	const w = new Uint8Array(240);

	w.set(key);
	for (let i = 32, c = 1; i < 240; i += 4) {
		let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];

		if (i % 32 === 0) { t = [SB[t[1]] ^ c, SB[t[2]], SB[t[3]], SB[t[0]]]; c = twice(c); } else if (i % 32 === 16) t = t.map((x) => SB[x]);
		for (let k = 0; k < 4; k++) w[i + k] = w[i - 32 + k] ^ t[k];
	}
	return w;
}

const s = new Uint8Array(16), z = new Uint8Array(16);

function encrypt(w, d, at) {
	for (let i = 0; i < 16; i++) s[i] = d[at + i] ^ w[i];
	for (let r = 1; r < 15; r++) {
		for (let i = 0; i < 16; i++) z[i] = SB[s[i + (i & 3) * 4 & 15]];
		for (let c = 0; c < 16; c += 4) {
			const a = z[c], b = z[c + 1], e = z[c + 2], f = z[c + 3], x = r < 14 ? a ^ b ^ e ^ f : 0, k = r * 16 + c;

			s[c] = (r < 14 ? a ^ x ^ twice(a ^ b) : a) ^ w[k]; s[c + 1] = (r < 14 ? b ^ x ^ twice(b ^ e) : b) ^ w[k + 1];
			s[c + 2] = (r < 14 ? e ^ x ^ twice(e ^ f) : e) ^ w[k + 2]; s[c + 3] = (r < 14 ? f ^ x ^ twice(f ^ a) : f) ^ w[k + 3];
		}
	}
	d.set(s, at);
}

function decrypt(w, d, at) {
	for (let i = 0; i < 16; i++) s[i] = d[at + i] ^ w[224 + i];
	for (let r = 13; r >= 0; r--) {
		for (let i = 0; i < 16; i++) z[i] = INV[s[i - (i & 3) * 4 & 15]] ^ w[r * 16 + i];
		if (!r) { s.set(z); break; }
		for (let c = 0; c < 16; c += 4) {
			const a = z[c], b = z[c + 1], e = z[c + 2], f = z[c + 3];

			s[c] = M14[a] ^ M11[b] ^ M13[e] ^ M9[f]; s[c + 1] = M9[a] ^ M14[b] ^ M11[e] ^ M13[f]; s[c + 2] = M13[a] ^ M9[b] ^ M14[e] ^ M11[f]; s[c + 3] = M11[a] ^ M13[b] ^ M9[e] ^ M14[f];
		}
	}
	d.set(s, at);
}

function cbc(key, iv, data) {
	const pad = 16 - data.length % 16, d = new Uint8Array(data.length + pad).fill(pad), w = expand(key);

	d.set(data);
	for (let i = 0; i < d.length; i += 16) {
		for (let k = 0; k < 16; k++) d[i + k] ^= i ? d[i - 16 + k] : iv[k];
		encrypt(w, d, i);
	}
	return d;
}

function uncbc(key, iv, data) {
	const d = data.slice(), w = expand(key);

	for (let i = 0; i < d.length; i += 16) {
		decrypt(w, d, i);
		for (let k = 0; k < 16; k++) d[i + k] ^= i ? data[i - 16 + k] : iv[k];
	}
	return d.subarray(0, d.length - d[d.length - 1]);
}

// -------------------------------------------------------------------- tar

const join = (l) => { const r = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let at = 0; l.forEach((x) => { r.set(x, at); at += x.length; }); return r; };

function tar(files) {
	const l = [], oct = (n, w) => n.toString(8).padStart(w, '0') + '\0', now = Math.floor(Date.now() / 1000);

	for (const f of files) {
		const b = new Uint8Array(512), put = (at, t) => b.set(utf(t), at);

		put(0, f.name); put(100, oct(0o600, 7)); put(108, oct(0, 7)); put(116, oct(0, 7)); put(124, oct(f.data.length, 11)); put(136, oct(now, 11)); put(148, '        '); put(156, '0'); put(257, 'ustar\0' + '00');
		put(148, b.reduce((x, y) => x + y, 0).toString(8).padStart(6, '0') + '\0 ');
		l.push(b, f.data, new Uint8Array((512 - f.data.length % 512) % 512));
	}
	return join(l.concat(new Uint8Array(1024)));
}

function untar(d) {
	const r = [], text = (at, n) => new TextDecoder().decode(d.subarray(at, at + n)).replace(/\0.*$/s, '');

	for (let at = 0; at + 512 <= d.length && d[at];) {
		const size = parseInt(text(at + 124, 12), 8);

		if (!(size >= 0) || at + 512 + size > d.length) return [];
		r.push({ name: text(at, 100), data: d.slice(at + 512, at + 512 + size) });
		at += 512 + Math.ceil(size / 512) * 512;
	}
	return r;
}

// ------------------------------------------------------------------- vault

const SALTED = utf('Salted__');
// The check covers everything and has a key of its own.
const seal = (k, enc) => hmac(hmac(k, utf('wrthog backup')), enc);

WH.vault = {
	// files: [{ name, data }], gives the bytes of the locked file
	async lock(files, password, note, step) {
		const salt = crypto.getRandomValues(new Uint8Array(8)), k = await pbkdf2(utf(password), salt, 48, ROUNDS, step), enc = join([SALTED, salt, cbc(k.subarray(0, 32), k.subarray(32), tar(files))]);

		return tar([{ name: 'README.txt', data: utf(note) }, { name: 'backup.enc', data: enc }, { name: 'backup.mac', data: seal(k, enc) }]);
	},
	// gives the files, or a word that says what is wrong
	async unlock(bytes, password, step) {
		const l = untar(bytes), enc = (l.find((f) => f.name === 'backup.enc') || {}).data, mac = (l.find((f) => f.name === 'backup.mac') || {}).data;

		if (!enc || !mac || mac.length !== 32 || enc.length < 32 || enc.length % 16 || SALTED.some((x, i) => enc[i] !== x)) return 'format';

		const k = await pbkdf2(utf(password), enc.subarray(8, 16), 48, ROUNDS, step), good = seal(k, enc);

		if (good.reduce((n, x, i) => n | x ^ mac[i], 0)) return 'password';
		return untar(uncbc(k.subarray(0, 32), k.subarray(32), enc.subarray(16)));
	},
	utf, text: (d) => new TextDecoder().decode(d),
	base64: (d) => { let t = ''; for (let i = 0; i < d.length; i += 8192) t += String.fromCharCode(...d.subarray(i, i + 8192)); return btoa(t); },
	bytes: (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0)),
	join, sha
};

})();
