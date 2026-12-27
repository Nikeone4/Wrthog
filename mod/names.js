// SPDX-License-Identifier: Apache-2.0
//
// Module "names": names and addresses that the devices themselves know, and a
// guess at a fitting symbol. Your own names always win.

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

const TABLE = [
	['stadia_controller', /xbox|playstation|\bps[345]\b|nintendo|steam.?deck/],
	['tablet_mac', /ipad|tablet|galaxy.?tab|\btab\b/],
	['mobile', /iphone|phone|handy|android|galaxy|pixel|oneplus|redmi|xiaomi-1|huawei-p|smartphone/],
	['watch', /watch|garmin/],
	['laptop_mac', /macbook|laptop|notebook|thinkpad|surface|\bmbp\b/],
	['deployed_code', /bambu|prusa|ender|octo(print|pi)|klipper|voron|3d-?dr/],
	['print', /print|drucker|epson|brother|canon|officejet|laserjet|^hp[0-9a-f]{6}/],
	['videocam', /cam|kamera|reolink|hikvision|dahua|doorbell|klingel|eufy|ring-/],
	['speaker', /sonos|speaker|homepod|echo|alexa|google-?home|nest-?(audio|mini|hub)|denon|heos|bose|lautsprecher/],
	['tv', /tv|bravia|chromecast|shield|roku|webos|tizen|fernseh|kodi/],
	['solar_power', /solar|inverter|wechselrichter|opendtu|hoymiles|deye|growatt|fronius|\bsma\b|balkon/],
	['vacuum', /vacuum|robo?rock|roomba|dreame|saug|deebot/],
	['yard', /mower|landroid|worx|gardena|garten(?!.*cam)|m.her/],
	['pets', /litter|petkit|katze|cat-|hund/],
	['toys', /tonie/],
	['local_laundry_service', /trockner|dryer|wasch|washer|laundry/],
	['kitchen', /k.hl|fridge|oven|backofen|herd|dish|sp.l|kitchen|thermomix|kaffee|coffee/],
	['thermostat', /thermo|tado|heiz|heat|homematic|raspberrymatic|\bccu|netatmo|w.rmepumpe/],
	['lightbulb', /lamp|light|\bhue|wled|bulb|licht|tradfri|yeelight/],
	['power', /plug|shelly|tasmota|steckdose|sonoff|socket|powerstrip/],
	['dns', /nas\b|synology|diskstation|qnap|server|proxmox|docker|home-?assistant|raspberry|\bpi\b|ubuntu|debian/],
	['desktop_windows', /\bpc\b|-pc|desktop|imac|workstation|gaming|^win-/],
	['memory', /esp|tuya|iot|sensor|zigbee|gateway|smart|bridge|modbus|mqtt/]
];

WH.guessIcon = (c) => {
	const name = [WH.labelOf(c.id).name, c.hint].filter(Boolean).join(' ').toLowerCase(), hit = name && TABLE.find((x) => x[1].test(name));

	return hit ? hit[0] : null;
};

})();
