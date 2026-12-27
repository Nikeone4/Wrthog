// SPDX-License-Identifier: Apache-2.0
//
// Module "names": names and addresses that the devices themselves know. Your
// own names always win.

'use strict';

(() => {

const { _, net } = WH, known = new Map();

WH.known = known;

WH.module({
	id: 'names',
	icon: 'edit',
	title: () => _('Namen'),
	about: () => _('Namen und IP-Adressen aus DHCP und Nachbarschaft'),
	needs: ['luci-rpc.getHostHints'],
	pkg: 'rpcd-mod-luci',
	every: 12,

	ask: (n) => [['luci-rpc', 'getHostHints'], ...(n.has('luci-rpc.getDHCPLeases') ? [['luci-rpc', 'getDHCPLeases']] : [])],

	read(n, [hints, dhcp]) {
		const add = (mac, name, ip) => {
			const id = WH.idOf(mac), k = known.get(id) || {};

			if (name && name !== '*' && name !== '?') k.name = String(name).split('.')[0];
			if (ip) k.ip = ip;
			known.set(id, k);
		};

		if (!hints.error) Object.keys(hints).forEach((mac) => { const x = hints[mac] || {}; add(mac, x.name, (x.ipaddrs || [])[0] || x.ipv4); });
		if (dhcp && !dhcp.error) (dhcp.dhcp_leases || []).forEach((l) => { if (l.macaddr) add(l.macaddr, l.hostname, l.ipaddr); });
	},

	settle() {
		for (const c of net.clients.values()) {
			const k = known.get(c.id);

			if (k) { c.hint = k.name || c.hint; c.ip = k.ip || c.ip; }
		}

		// devices that cannot tell their name themselves (yet)
		for (const n of net.nodes.values())
			if (!n.online && n.addr && (!n.name || n.name === n.addr))
				for (const k of known.values()) if (k.ip === n.addr && k.name) n.name = k.name;
	}
});

})();
