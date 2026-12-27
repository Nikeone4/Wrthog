// SPDX-License-Identifier: Apache-2.0
//
// Module "identify": what kind of device is this, and who made it? The clues,
// best first: what a device tells about itself over mDNS, its name, the maker
// behind its MAC address. A symbol that you choose yourself always wins.
//
// Tags: every kind of device belongs to a group, and you can add your own.

'use strict';

(() => {

const { h, _, net } = WH;

// ------------------------------------------------------------------- makers

let maker = null, names = [];

// one line per maker: name=steps from one prefix to the next, 5 bits a letter
WH.vendorData = (text) => {
	const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', value = {};

	for (let i = 0; i < 64; i++) value[A[i]] = i;
	maker = new Map();
	names = text.split('\n').map((line, k) => {
		const cut = line.indexOf('=');

		for (let i = cut + 1, at = 0; i < line.length;) {
			let v, shift = 0, step = 0;

			do { v = value[line[i++]]; step += (v & 31) * 2 ** shift; shift += 5; } while (v & 32);
			maker.set(at += step, k);
		}
		return line.slice(0, cut);
	});
};

const hidden = (id) => (parseInt(id.slice(0, 2), 16) & 2) > 0;   // a made-up address, as phones use it

WH.vendor = (id) => { const k = maker && !hidden(id) ? maker.get(parseInt(id.slice(0, 6), 16)) : undefined; return k === undefined ? null : names[k]; };

WH.on('boot', () => { WH.script('vendors.js').then(() => { memo.clear(); WH.emit('change'); }).catch(() => 0); });

// --------------------------------------------------------------------- mDNS

const said = new Map();   // ip -> { t, list: service -> { name, host, txt } }

WH.module({
	id: 'mdns',
	icon: 'sell',
	title: () => _('Geräteerkennung'),
	about: () => _('Genaue Gerätetypen aus dem, was Geräte über mDNS mitteilen'),
	needs: ['umdns.browse'],
	missing: () => _('umdns fehlt, erkannt wird nur an Name und Hersteller'),
	pkg: 'umdns',
	every: 24,

	ask: (n) => [['umdns', 'browse', { array: true }], ...(n.has('umdns.update') ? [['umdns', 'update']] : [])],

	read(n, [r], { t }) {
		if (r.error) return;

		for (const type of Object.keys(r)) for (const name of Object.keys(r[type] || {})) {
			const e = r[type][name] || {}, txt = {};

			[].concat(e.txt || []).forEach((x) => { const i = String(x).indexOf('='); if (i > 0) txt[x.slice(0, i).toLowerCase()] = x.slice(i + 1); });
			[].concat(e.ipv4 || []).forEach((ip) => {
				const s = said.get(ip) || { list: {} };

				s.t = t;
				s.list[type.replace(/^_|\._(tcp|udp).*$/g, '')] = { name, txt };
				s.stamp = Object.keys(s.list).length + JSON.stringify(txt).length;
				said.set(ip, s);
			});
		}
	}
});

// HomeKit accessories tell their category as a number
const HAP = { 2: 'hub', 3: 'mode_fan', 5: 'lightbulb', 7: 'power', 8: 'power', 9: 'thermostat', 10: 'sensors', 17: 'videocam', 18: 'videocam', 21: 'thermostat', 26: 'speaker', 31: 'tv', 35: 'cast' };
const APPLE = [[/^appletv/i, 'cast', 'Apple TV'], [/^audioaccessory/i, 'speaker', 'HomePod'], [/^macbook/i, 'laptop_mac', 'MacBook'], [/^i?mac/i, 'desktop_windows', 'Mac'], [/^ipad/i, 'tablet_mac', 'iPad'], [/^iphone/i, 'mobile', 'iPhone']];

function listen(l) {
	const x = (k) => l[k] && l[k].txt, cast = x('googlecast'), air = x('airplay') || x('raop'), info = x('device-info') || {}, amazon = x('amzn-wplay'), esp = x('esphomelib'), print = x('ipp') || x('ipps') || x('printer') || x('pdl-datastream') || x('uscan'), hap = x('hap'), shelly = x('shelly');
	const id = (air && (air.model || air.am)) || info.model || '', apple = APPLE.find(([re]) => re.test(id));

	if (cast) return { icon: /home|nest|mini|audio|speaker/i.test(cast.md) ? 'speaker' : /chromecast|streamer|shield/i.test(cast.md) ? 'cast' : 'tv', model: cast.md, name: cast.fn };
	if (l.sonos) return { icon: 'speaker', vendor: 'Sonos', name: (air && l.airplay && l.airplay.name) || null };
	if (amazon) return { icon: 'cast', vendor: 'Amazon', model: 'Fire TV', name: amazon.n };
	if (apple) return { icon: apple[1], vendor: 'Apple', model: apple[2], name: l.airplay ? l.airplay.name : null };
	if (l.androidtvremote2) return { icon: 'tv', model: 'Android TV', name: l.androidtvremote2.name };
	if (print) return { icon: 'print', model: print.ty || (print.product || '').replace(/[()]/g, ''), vendor: print.usb_mfg };
	if (shelly) return { icon: 'power', vendor: 'Shelly', model: shelly.app };
	if (esp) return { icon: 'memory', vendor: 'ESPHome', model: esp.project_name || esp.board, name: esp.friendly_name };
	if (l.wled) return { icon: 'lightbulb', vendor: 'WLED' };
	if (l.hue) return { icon: 'hub', vendor: 'Philips Hue', model: 'Bridge' };
	if (l['home-assistant']) return { icon: 'dns', vendor: 'Home Assistant' };
	if (l.octoprint) return { icon: 'deployed_code', model: 'OctoPrint' };
	if (hap) return { icon: HAP[hap.ci] || 'memory', model: hap.md };
	if (l.nvstream) return { icon: 'desktop_windows' };
	if (l['apple-mobdev2']) return { icon: 'mobile', vendor: 'Apple' };
	if (l.miio) return { icon: 'memory', vendor: 'Xiaomi' };
	if (air) return { icon: /tv/i.test(air.model + air.manufacturer) ? 'tv' : 'speaker', vendor: air.manufacturer, model: air.model, name: l.airplay ? l.airplay.name : null };
	if (l['spotify-connect']) return { icon: 'speaker' };
	if (l.matter || l.matterc) return { icon: 'memory', model: 'Matter' };
	if (l.adisk || l.afpovertcp || l.smb) return { icon: 'dns', model: info.model };
	return null;
}

// -------------------------------------------------------------------- names

const TABLE = [
	['cast', /chromecast|fire-?tv|firestick|apple-?tv|shield|roku|streamer|google-?tv/],
	['stadia_controller', /xbox|playstation|\bps[345]\b|nintendo|steam.?deck|quest/],
	['tablet_mac', /ipad|tablet|galaxy.?tab|\btab\b/],
	['watch', /watch|garmin|fitbit/],
	['call', /gigaset|snom|yealink|voip|telefon|dect/],
	['videocam', /cam(?!p)|kamera|reolink|hikvision|dahua|doorbell|klingel|eufy|ring-/],
	['mobile', /iphone|phone|handy|android|galaxy|pixel|oneplus|redmi|xiaomi-1|huawei-p|smartphone/],
	['laptop_mac', /macbook|laptop|notebook|thinkpad|surface|\bmbp\b/],
	['deployed_code', /bambu|prusa|ender|octo(print|pi)|klipper|voron|3d-?dr/],
	['print', /print|drucker|epson|brother|canon|officejet|laserjet|^hp[0-9a-f]{6}/],
	['speaker', /sonos|speaker|homepod|echo|alexa|google-?home|nest-?(audio|mini|hub)|denon|heos|bose|lautsprecher|soundbar/],
	['tv', /tv|bravia|webos|tizen|fernseh|kodi/],
	['ev_station', /wallbox|go-e|easee|keba|charger|ladestation|\bevcc\b/],
	['directions_car', /tesla|model-?[3sxy]\b|\bcar\b/],
	['solar_power', /solar|inverter|wechselrichter|opendtu|hoymiles|deye|growatt|fronius|\bsma\b|balkon|\bpv\b/],
	['vacuum', /vacuum|robo?rock|roomba|dreame|saug|deebot/],
	['yard', /mower|landroid|worx|gardena|garten(?!.*cam)|m.her/],
	['pets', /litter|petkit|katze|\bcat-|hund/],
	['toys', /tonie/],
	['local_laundry_service', /trockner|dryer|wasch|washer|laundry/],
	['kitchen', /k.hl|fridge|oven|backofen|herd|dish|sp.l|kitchen|thermomix|kaffee|coffee/],
	['mode_fan', /klima|air-?con|\bfan\b|l.fter|ventilator|comfee|midea|entfeucht|purifier/],
	['thermostat', /thermo|tado|heiz|heat|homematic|raspberrymatic|\bccu|netatmo|w.rmepumpe|wetter/],
	['lightbulb', /lamp|light|\bhue|wled|bulb|licht|tradfri|yeelight/],
	['power', /plug|shelly|tasmota|steckdose|sonoff|socket|powerstrip/],
	['dns', /nas\b|synology|diskstation|qnap|server|proxmox|docker|home-?assistant|raspberry|\bpi\b|ubuntu|debian/],
	['desktop_windows', /pc\b|desktop|imac|workstation|gaming|^win-/],
	['router', /router|fritz|openwrt|\bap-|access-?point|repeater/],
	['memory', /esp|tuya|iot|sensor|zigbee|gateway|smart|bridge|modbus|mqtt/]
];

const BRAND = [['Shelly', /shelly/], ['Sonos', /sonos/], ['WLED', /wled/], ['Tasmota', /tasmota/], ['Apple', /iphone|ipad|macbook|imac|apple-?tv|homepod/], ['Samsung', /samsung|galaxy/], ['Google', /pixel|chromecast|google|\bnest\b/], ['Amazon', /\becho\b|alexa|fire-?tv|firestick|amazon/], ['Philips Hue', /\bhue\b/], ['Bambu Lab', /bambu/], ['OpenDTU', /opendtu/], ['Hoymiles', /hoymiles/], ['Deye', /deye/], ['Roborock', /roborock/], ['Dreame', /dreame/], ['Reolink', /reolink/], ['AVM FRITZ!', /fritz/], ['PlayStation', /playstation|\bps[345]\b/], ['Nintendo', /nintendo/], ['Xbox', /xbox/], ['tado', /\btado/], ['Netatmo', /netatmo/], ['LG', /\blg|webos/], ['Sony', /bravia/], ['Synology', /synology|diskstation/], ['Raspberry Pi', /raspberry/], ['Garmin', /garmin/], ['tonies', /tonie/], ['HP', /^hp[0-9a-f]{6}|officejet|laserjet/], ['Epson', /epson/], ['Brother', /brother/], ['Canon', /canon/]];

// names that say nothing about the device
WH.dull = (s) => /^(\*|\?|unknown|localhost|lwip\d*|espressif|esp-?32|esp-?8266|linux|wlan\d*|prod|android|host|device|none|null)$/i.test(s || '');

// ------------------------------------------------------ what a maker makes

const MAKES = {
	speaker: 'Sonos,Bose,Denon,Yamaha,Bang & Olufsen,Harman,JBL,Onkyo,Libratone,Edifier,Teufel,Amazon',
	videocam: 'Ring,Reolink,Hikvision,Dahua,Axis,Eufy,Arlo,Wyze,Abus,Doorbird,GoPro,DJI',
	stadia_controller: 'PlayStation,Nintendo,Valve,Meta',
	vacuum: 'Roborock,Dreame,Ecovacs,iRobot',
	tv: 'TCL,Vestel,Vizio,Skyworth,Grundig,Loewe,Philips TV,Hisense,Sharp,Toshiba,Panasonic,Sony,LG,Technisat,Humax,Sky',
	cast: 'Roku,Google,Nvidia',
	print: 'Canon,Epson,Brother,Kyocera,Lexmark,Xerox,Ricoh',
	deployed_code: 'Bambu Lab,Prusa,Creality',
	power: 'Shelly',
	memory: 'Espressif,Tuya,Beken,Silicon Labs,Texas Instruments,Nordic,Telink,Realtek IoT,AltoBeam,Winner Micro,Aqara,Loxone,Microchip,NXP',
	lightbulb: 'Philips Hue,IKEA,Osram,Yeelight,Nanoleaf,WiZ,Govee',
	thermostat: 'Homematic,tado,Netatmo,Eve,Vaillant,Viessmann,Daikin,Honeywell',
	mode_fan: 'Midea,Dyson',
	kitchen: 'BSH Hausgeräte,Miele,Haier,Whirlpool,Electrolux',
	solar_power: 'Hoymiles,Deye,Solarman,SMA,Fronius,Growatt,Goodwe,Sungrow,SolarEdge,Enphase,Victron,APsystems',
	ev_station: 'go-e,KEBA,Wallbox',
	directions_car: 'Tesla,BMW,Mercedes,Volkswagen',
	dns: 'Synology,QNAP,Western Digital,Seagate,Super Micro,VMware,Proxmox,Raspberry Pi',
	desktop_windows: 'MSI,ASRock,Gigabyte,Realtek',
	laptop_mac: 'Dell,Lenovo,Acer,Framework,Intel,Liteon,AzureWave,Compal,Quanta',
	call: 'Yealink,Snom,Gigaset',
	watch: 'Garmin,Fitbit,Withings',
	toys: 'tonies',
	yard: 'Husqvarna',
	mobile: 'Xiaomi,Huawei,Honor,OPPO,OnePlus,Realme,vivo,Motorola,Nokia,HTC,Fairphone,Nothing',
	router: 'AVM FRITZ!,TP-Link,Ubiquiti,Netgear,D-Link,Zyxel,Linksys,Cisco,MikroTik,Ruckus,eero,GL.iNet,Tenda,Mercusys,Edimax,Buffalo,DrayTek,Fortinet,Arcadyan,Sagemcom,Technicolor,Askey,Sercomm,ZTE,Speedport,Starlink,Teltonika'
}, made = {};

Object.keys(MAKES).forEach((k) => MAKES[k].split(',').forEach((v) => { made[v] = k; }));

const usually = (vendor, c) => {
	const k = made[vendor], simple = c.std === 4 && c.band === 2;

	// makers of phones and routers also sell plugs and lamps, those only speak
	// the old Wi-Fi; and a computer with a cable is rarely a laptop
	if (simple && k === 'mobile') return 'memory';
	if (simple && vendor === 'TP-Link') return 'power';
	if (c.ssid && k === 'router') return null;
	return !c.ssid && k === 'laptop_mac' ? 'desktop_windows' : k || null;
};

// ------------------------------------------------------------------ verdict

const memo = new Map();

// { icon, vendor, chip, model, name, by }
WH.identify = (c) => {
	const own = WH.labelOf(c.id), s = c.ip && said.get(c.ip), key = [own.name, own.icon, c.hint, c.ip, s && s.stamp, c.std, c.band, c.ssid].join('|'), old = memo.get(c.id);

	if (old && old.key === key) return old;

	const text = [own.name, WH.dull(c.hint) ? '' : c.hint].filter(Boolean).join(' ').toLowerCase(), chip = WH.vendor(c.id), told = (s && listen(s.list)) || {}, hit = text && TABLE.find((x) => x[1].test(text)), brand = text && BRAND.find((x) => x[1].test(text));
	const vendor = told.vendor || (brand && brand[0]) || chip, usual = usually(vendor, c) || usually(chip, c);
	const [by, icon] = own.icon ? ['own', own.icon] : told.icon ? ['mdns', told.icon] : hit ? ['name', hit[0]] : usual ? ['vendor', usual] : hidden(c.id) && c.ssid ? ['private', 'mobile'] : [null, null];
	const r = { key, by, icon, vendor, chip: chip !== vendor ? chip : null, model: told.model || null, name: told.name || null };

	memo.set(c.id, r);
	return r;
};

WH.guessIcon = (c) => WH.identify(c).icon;

// --------------------------------------------------------------------- tags

const GROUPS = [
	['mobile', () => _('Mobilgeräte'), 'mobile', 'mobile,tablet_mac,watch'],
	['computer', () => _('Computer'), 'laptop_mac', 'laptop_mac,desktop_windows'],
	['media', () => _('Medien'), 'tv', 'tv,cast,speaker,stadia_controller,toys'],
	['home', () => _('Smart Home'), 'memory', 'power,lightbulb,thermostat,memory,sensors,mode_fan,hub'],
	['camera', () => _('Kameras'), 'videocam', 'videocam'],
	['house', () => _('Haushalt'), 'local_laundry_service', 'local_laundry_service,kitchen,vacuum,yard,pets'],
	['energy', () => _('Energie'), 'solar_power', 'solar_power,ev_station,directions_car'],
	['print', () => _('Drucker'), 'print', 'print,deployed_code'],
	['server', () => _('Server'), 'dns', 'dns'],
	['network', () => _('Netzwerk'), 'router', 'router,lan,call']
], groupOf = {};

GROUPS.forEach((g) => g[3].split(',').forEach((k) => { groupOf[k] = g[0]; }));

WH.groupOf = (c) => groupOf[WH.clientIcon(c)] || null;
WH.ownTags = (c) => WH.labelOf(c.id).tags || [];
WH.tagsOf = (c) => { const g = WH.groupOf(c); return (g ? ['a:' + g] : []).concat(WH.ownTags(c).map((t) => 'u:' + t)); };
WH.tagName = (t) => { const g = t.startsWith('a:') && GROUPS.find((x) => 'a:' + x[0] === t); return g ? g[1]() : t.slice(2); };
WH.tagIcon = (t) => { const g = t.startsWith('a:') && GROUPS.find((x) => 'a:' + x[0] === t); return g ? g[2] : 'sell'; };

// all tags in use, your own first: [tag, how many]
WH.allTags = (list) => {
	const n = new Map();

	list.forEach((c) => WH.tagsOf(c).forEach((t) => n.set(t, (n.get(t) || 0) + 1)));
	return Array.from(n).sort((a, b) => (b[0][0] === 'u' ? 1 : 0) - (a[0][0] === 'u' ? 1 : 0) || b[1] - a[1] || WH.tagName(a[0]).localeCompare(WH.tagName(b[0])));
};

const tidy = (s) => s.replace(/[,|"\s]+/g, ' ').trim().slice(0, 24);
const setTags = (c, l) => WH.setLabel(c.id, WH.labelOf(c.id).name || '', WH.labelOf(c.id).icon || '', Array.from(new Set(l)).slice(0, 8));

WH.does.untag = (id, tag) => { const c = net.clients.get(id); if (c) setTags(c, WH.ownTags(c).filter((t) => t !== tag)); };
WH.does.addtag = (id, tag) => {
	const c = net.clients.get(id), field = WH.$('#newtag'), t = tidy(tag || (field && field.value) || '');

	if (!t) return WH.say(_('Bitte einen Tag angeben.'));
	if (field && !tag) { field.value = ''; field.blur(); }
	if (c) setTags(c, WH.ownTags(c).concat(t));
};

WH.clientPart({
	id: 'tags', order: 8.7,
	html(c) {
		const own = WH.ownTags(c), g = WH.groupOf(c), more = WH.allTags(Array.from(net.clients.values())).map((x) => x[0]).filter((t) => t[0] === 'u' && !own.includes(t.slice(2))).slice(0, 8);

		return h`<h3>${_('Tags')}</h3><div class="panel"><div class="tags">${g ? h`<span class="chip on">${WH.icon(WH.tagIcon('a:' + g))}${WH.tagName('a:' + g)}</span>` : ''}${own.map((t) => h`<button class="chip on tap" data-do="untag|${c.id}|${t}" aria-label="${_('{tag} entfernen', { tag: t })}">${WH.icon('sell')}${t}${WH.icon('close')}</button>`)}${more.map((t) => h`<button class="chip tap" data-do="addtag|${c.id}|${t.slice(2)}">${WH.icon('add')}${t.slice(2)}</button>`)}</div>
			<label class="field">${_('Neuer Tag')}<input id="newtag" maxlength="24" placeholder="${_('zum Beispiel Kinder oder Arbeit')}"></label><div class="btns">${WH.button(_('Hinzufügen'), { act: 'addtag|' + c.id, icon: 'add' })}</div></div>`;
	}
});

// how sure is that?
const HOW = { own: () => _('von dir gewählt'), mdns: () => _('vom Gerät selbst mitgeteilt'), name: () => _('am Namen erkannt'), vendor: () => _('nach dem Hersteller vermutet'), private: () => _('vermutet, weil es eine private Adresse nutzt') };

WH.howKnown = (c) => { const r = WH.identify(c); return r.by ? HOW[r.by]() : ''; };

})();
