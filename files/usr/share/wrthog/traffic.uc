// SPDX-License-Identifier: Apache-2.0
//
// wrthogd loads this part only where nlbwmon counts the traffic.

'use strict';

return (w) => {

const run = w.run, parse = w.parse;

let traffic = null, trafficAt = 0;

function trafficTable(s) {
	let j = parse(s || ''), col = {}, r = {}, n = 0;

	if (!j?.data)
		return null;

	for (let c in j.columns)
		col[c] = n++;

	for (let row in j.data) {
		let mac = lc(row[col.mac]), app = row[col.layer7] || (row[col.port] ? `${row[col.proto]} ${row[col.port]}` : row[col.proto]), m = r[mac] ??= {}, e = m[app] ??= [ 0, 0 ];

		e[0] += row[col.rx_bytes];
		e[1] += row[col.tx_bytes];
	}

	// the biggest dozen per device is enough for a picture
	for (let mac, m in r) {
		let names = sort(keys(m), (a, b) => m[b][0] + m[b][1] - m[a][0] - m[a][1]);

		for (let i = 12; i < length(names); i++) {
			let rest = m['*'] ??= [ 0, 0 ];

			rest[0] += m[names[i]][0];
			rest[1] += m[names[i]][1];
			delete m[names[i]];
		}
	}

	return r;
}

return {
	table: (req) => {
		if (traffic && time() - trafficAt < 60)
			return req.reply({ available: true, hosts: traffic });

		w.later(req);
		run([ 'nlbw', '-c', 'json', '-g', 'mac,layer7' ], (code, s) => {
			traffic = trafficTable(s) || traffic || {};
			trafficAt = time();
			req.reply({ available: true, hosts: traffic });
		});
	}
};

};
