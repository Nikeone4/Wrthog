// Test only: is the locked file what openssl and tar expect, and is every
// change to it noticed?   node test/vault.mjs
import fs from 'fs'; import vm from 'vm'; import { createHash, randomBytes, webcrypto } from 'crypto'; import { execFileSync } from 'child_process';
let bad = 0; const ok = (n, x) => { console.log((x ? 'ok   ' : 'FEHLER ') + n); bad += !x; }, same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
globalThis.WH = {}; if (!globalThis.crypto) globalThis.crypto = webcrypto; vm.runInThisContext(fs.readFileSync(new URL('../files/www/wrthog/vault.js', import.meta.url), 'utf8')); const V = WH.vault;
ok('SHA-256', [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000].every((n) => { const b = randomBytes(n); return same(V.sha(b), createHash('sha256').update(b).digest()); }));
const pw = 'Schlüssel "x" $1 ß', files = [0, 15, 16, 511, 512, 513, 70000].map((n, i) => ({ name: `Gerät-${i}.tar.gz`, data: new Uint8Array(randomBytes(n)) })), t = Date.now(), f = await V.lock(files, pw, 'Hinweis'); console.log('    ', Date.now() - t, 'ms');
const d = fs.mkdtempSync('/tmp/vault'); fs.writeFileSync(d + '/f.tar', f); execFileSync('tar', ['-xf', 'f.tar'], { cwd: d });
execFileSync('sh', ['-c', 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in backup.enc -pass env:PW | tar -x'], { cwd: d, env: { ...process.env, PW: pw } });
ok('openssl und tar öffnen es', files.every((x) => same(fs.readFileSync(`${d}/${x.name}`), x.data)));
const r = await V.unlock(f, pw); ok('Wrthog öffnet es', r.length === files.length && files.every((x, i) => r[i].name === x.name && same(r[i].data, x.data)));
ok('falsches Passwort', await V.unlock(f, 'falsch') === 'password');
const g = f.slice(); g[f.length - 4000] ^= 1; ok('verändert', await V.unlock(g, pw) === 'password'); ok('abgeschnitten', await V.unlock(f.slice(0, 9000), pw) === 'format'); ok('etwas anderes', await V.unlock(new Uint8Array(randomBytes(3000)), pw) === 'format' && await V.unlock(new Uint8Array(0), pw) === 'format');
ok('jedes Mal anders', !same(await V.lock(files, pw, ''), f)); fs.rmSync(d, { recursive: true }); console.log('Tresor:', bad, 'Fehler');
