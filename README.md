<p align="center"><img src="docs/logo.svg" width="112" alt=""></p>
<h1 align="center">Wrthog</h1>
<p align="center">See and understand your OpenWrt network.</p>
<p align="center"><img src="docs/screens.png" alt="Overview, devices, network map and traffic on a phone, light and dark"></p>

Clients, access points, roaming, channels, internet lines and traffic of all
your OpenWrt devices, in one interface that feels like an app on your phone. It
runs on the devices themselves: no controller, no cloud. The interface speaks English
and German. ([Kurzfassung auf Deutsch](README.de.md))

**[Try it with an example network](https://nikeone4.github.io/Wrthog/)**, nothing to install.

> **Status:** early version. It runs on Zyxel WSM20 access points with OpenWrt
> 25.12.6 and usteer. Everything else is tested against OpenWrt's own rpcd,
> uhttpd, uci, ucode and umdns (23.05 to 25.12), with simulated answers of
> DAWN, nlbwmon, lldpd and netifyd. mwan3 and VLANs on real switches are untested.
> Reports are very welcome.

## How it is arranged

Five sections and never more than three levels: section, tab, detail. What you
can change is where you see it, there is no separate settings menu.

| Section | Tabs |
|---|---|
| Overview | the internet line, what there is to do, your devices |
| Devices | Clients, Infrastructure |
| Wi-Fi | Networks, Channels, Roaming |
| Network | Map, Networks and VLANs, Internet |
| Traffic | Usage, Rules, Filters |
| System (at the top on a phone) | Access, Updates, Backup, Services, Diagnosis |

A tab shows up as soon as there is something in it, and stays from then on. New
values wait while your finger is down, and a short hiccup of the connection does
not throw you off the page. The search finds devices as
well as settings: type "channel" or "VLAN" and it takes you there. Light or dark
follows your device. If it asks for less transparency, the bars are opaque.

## What you see

* **Clients:** how good the connection is and why it is slow, roaming, signal
  and traffic over 24 hours, which network they are in
* **Recognition:** maker, kind and often the model of a client, from its
  address, its name and what it announces over mDNS
* **Tags:** phones, cameras, smart home and so on by themselves, plus your
  own. Search and filter by them, see the traffic per tag
* **Wi-Fi networks:** every SSID with its bands, network and clients
* **Networks and VLANs:** which SSID leads into which network, tagged and
  untagged ports, and a warning when a VLAN ends on the way
* **Access points:** load, ports, channels, airtime and what to improve
* **Internet:** response time, loss, outages, several lines
* **Recommendations:** the better channel, width or transmit power, with the
  measurements behind it. One tap fills in the values, you confirm them, and
  afterwards Wrthog compares the airtime before and after
* **Content analysis (off by default):** what the internet is used for, by
  kind, service and device, on the router
* **Protection and services:** Adblock, AdBlock Fast, AdGuard Home, banIP, SQM,
  DDNS and about 25 others are found by themselves. See whether they work,
  pause the ad blocker for ten minutes, restart what is stuck
* **Internet breaks:** switch the internet off for a device or for everything
  with a tag, for half an hour or every night. The home network stays reachable
* **Firewall:** who may reach whom as a table to tap on, rules as sentences
  ("the TV may not reach the cameras"), openings from outside, zones. The same
  rules as a full table for experts, with hits and every option
* **Does it get through?** Choose two devices and see which rule decides
* **Routing:** routes of your own, the whole table, and another line or a VPN
  for a single device, on request without a fallback
* **Refused:** what the firewall turned away in 24 hours, by port, sender and
  time, and between your own networks, with a button to allow exactly that
* **Faults:** what the system log complains about, in plain words and with what
  helps: a full memory, crashes, radar, a loose cable, a wrong Wi-Fi password,
  blocklists that could not be loaded

* **Diagnosis without SSH:** a flight recorder writes down which program keeps
  a device busy, finds a rhythm in it and says what helps. A network check for
  line, DNS and ad blocker, and a report without names or addresses to pass on
* **Updates:** one button for all devices, or for a single one, with a way back
* **Channel Doctor:** finds the best channels for all access points together. At
  night they listen around one after the other, then it suggests what is better
  or, if you want, changes it by itself and goes back if that made it worse
* **Profiles:** every device gets what suits its job and its memory, and says
  why something is not possible there

Networks and VLANs are only shown so far. Radio settings, services and internet
breaks can be changed as well, if you allow it. Firewall and routing need a
permission of their own. The installer asks for both, and System, Access, Rights
changes the answer at any time.

## What makes it fit

Wrthog does not expect a certain setup. Every device tells what it offers
(`ubus list` and the rights of the login), and every module turns itself on
where it finds what it needs.

| If this is there | you get |
|---|---|
| only LuCI's packages (OpenWrt 21.02 and newer) | clients, signal, channels, load, names |
| no `iwinfo` | the same from `hostapd` alone |
| `wrthogd` (part of Wrthog, 22.03 and newer) | 24 hours of history, discovery, one address for all devices, topology |
| `usteer` or `DAWN` | how well every access point hears a client, access points without Wrthog |
| `nlbwmon` | services per client |
| `mwan3` | state of several internet lines |
| `netifyd` and OpenWrt 24.10 or newer, on the router | content analysis, if you switch it on |
| `adblock`, `banip`, `sqm-scripts`, `ddns-scripts` and others | their state, and buttons to pause or restart them |
| `nftables` (22.03 and newer), on the router | internet breaks and bedtime, count of refused access |
| `firewall4` (22.03 and newer), on the router | rules, openings and routes; changing them needs 23.05 |
| `umdns` | recognises televisions, speakers and printers better, finds devices |
| `lldpd` | finds devices, shows which port leads where |
| little free flash | no interface on that device, you use it through another one |
| a router of another make | everything but the readings of the internet line |

### Profiles

The installer looks at the device, proposes a profile and asks. Answer `p` for
another one.

| Profile | how it is recognised | what it gets |
|---|---|---|
| access point or switch | does not lead to the internet | readings, Wi-Fi, discovery, history, diagnosis, and the interface as a reserve |
| router | the internet leaves through another door than the home network | the same, plus internet breaks, firewall and routing, and content analysis |
| server | no Wi-Fi, not a router, 256 MB of memory or more | like an access point, meant as the device that you open |

Memory and flash do not say what a device is there for, so they only decide
what of it is possible. `files/usr/share/wrthog/parts` lists what every part
needs:

| Part | role | free memory | free flash | OpenWrt |
|---|---|---|---|---|
| helper `wrthogd` | any | 20 MB | 250 kB | 22.03 |
| interface | any | | 700 kB | 21.02 |
| services per client | any | | | 22.03, `nlbwmon` |
| internet breaks | router | | | 22.03, `nftables` |
| firewall and routing | router | | | 22.03, `nftables`; changes need 23.05 |
| Channel Doctor | any, with Wi-Fi | | | 22.03 |
| content analysis | router | 96 MB | 8 MB, unless netifyd is there | 24.10, `netifyd` |

"Profiles and features" in the interface shows for every device what is on,
what is possible and what is not, with the reason. There you switch parts on
and off, if you allowed changes. New packages only come with the installer.
Switching the content analysis off deletes what it counted and stops netifyd.

An access point can go without its own interface, which is nine tenths of
Wrthog. The installer asks about that if it finds another device with Wrthog,
and does it by itself where flash is short. Keep the interface on at least two
devices, so that one can fail. Updates by button never take anything away.

## Install

Sign in to your OpenWrt device over SSH and paste this line:

    wget -O /tmp/wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package/install.sh && sh /tmp/wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package

Further devices can get it from the first one, without internet access:

    wget -O /tmp/wrthog.sh http://192.168.1.2/wrthog/install.sh && sh /tmp/wrthog.sh http://192.168.1.2/wrthog

The script checks the device, tells what it will do and asks before it changes
anything. Then open `http://<device>/wrthog/`. Use the same password on all
devices, then one tap connects them.

To update, run the same line again. Names, tags and the password stay.

Or say yes when the installer asks about updates, or allow it later under
System, Access, Rights. Then one button in the
settings updates all devices, one after the other, or only the one you choose. Each device looks at this
repository once a day, but only installs when you press the button. It verifies
the checksums, keeps a copy of the old version and returns to it if the new one
does not start. If one device fails, the others are left alone. Anybody who has
the Wrthog password can press the button, but not choose where the files come
from: that is `option source` in `/etc/config/wrthog`.

Remove it again with `sh /www/wrthog/install.sh remove`.

## How it works

    browser ── /ubus ── rpcd ── iwinfo, hostapd, usteer, netifd, ...   (first device)
                          └──── wrthogd ── relay ── /ubus of the other devices

* `files/www/wrthog/` is the interface: plain JavaScript without a build
  step or framework, about 200 kB compressed. The browser does the work.
* `files/usr/sbin/wrthogd` is an optional helper in ucode. It samples once a
  minute into RAM (never to flash), finds other devices and passes requests on
  to them. How much it remembers depends on the free memory.
* `files/usr/share/wrthog/` holds the parts that `wrthogd` only loads where
  they are of use, and the list of what they need.
* `files/usr/share/rpcd/acl.d/` holds the rights. The login `wrthog` can
  read and nothing else. Changing radio settings, services and internet breaks
  is a second group that the installer only grants if you say so. It also covers
  switching parts of Wrthog on and off. Radio changes use the same rollback as
  LuCI. Firewall and routing are a third group, asked for on a router only:
  whoever has the password could open ports with it. Backing up and putting
  back settings is a fourth group: downloading and putting back ask for the
  root password of the device every time.

### Discovery

Neighbours come from usteer, the default gateway, mDNS (`_wrthog._tcp`),
LLDP, other Wrthog devices, addresses in `/etc/config/wrthog` and, on
request, a search of the local network. A device has to answer
`/wrthog/node.json` first. Then it shows up, and you connect it with one tap:
Wrthog never sends your password to a device that you have not confirmed.

### Recommendations

A recommendation needs at least ten minutes of measurements. The best channel
needs a look around: the radio listens to other channels for a moment, only
when you tap on it, and only for logins that may change radio settings. Then
every candidate gets a number for how much others cover it, weighted by how
loud they are here. Your own access points count as well.

### Channel Doctor

Every access point publishes what its radio hears at
`/wrthog/channels.json`, in RAM and readable for everybody at home: channels,
BSSIDs and how loud they are, no names. All of them work out the same plan from
that, and each one changes only itself, so none needs the password of another.
The night starts at 02:30, or when you say so.

It changes a channel only if the same plan clearly wins two nights in a row, at
most once a day per radio, and announces the change so that clients come along.
If the airtime is clearly busier a day later, the old channel comes back and
stays for a week. It never takes channels with a radar check, 40 MHz at 2.4 GHz
or Wi-Fi 7, and leaves radios alone that carry a wireless link. A repeater that
neither runs Wrthog nor uses WDS cannot be recognised.

### Firewall and routing

Wrthog reads `/etc/config/firewall`, `network` and `dhcp` and changes single
options of rules, openings, directions, zones, routes and fixed addresses.
Everything else stays as you made it in LuCI, also what Wrthog does not know.
Options that could start a program cannot be written.

* Changes are collected. Before you apply them you see who reaches whom
  afterwards, and a warning if you would lock yourself out.
* `fw4 check` has to accept the rules, and none of the new ones may be skipped.
* Then the router waits 90 seconds. The page stays silent until its old
  connection is closed, comes back with a new one and confirms. Otherwise the
  router restores everything. The copy is on flash, so pulling the plug helps too.
* Two devices in the same network do not talk through the router. No rule can
  separate them, and Wrthog says so.
* "Does it get through?" is calculated for IPv4. It does not know your own
  nftables files, banIP or rules with marks and sets.

The count of refused access is a table of its own, `inet wrthog_watch`. It
writes down new connections before and after the firewall; what is missing was
refused. It never drops anything, stays in RAM and can be switched off with
`option watch '0'` in `/etc/config/wrthog`. Most of it is noise from port scans.

A line for a single device is a mark in `inet wrthog_way` and a routing table of
its own, made again after a restart. It covers IPv4; IPv6 of that device is
refused on the other lines meanwhile. With `mwan3` or `pbr` running, Wrthog
leaves this to them.

### Internet breaks

`wrthogd` keeps its own nftables table `inet wrthog` with the MAC addresses that
have a break right now. It never touches your firewall, and the table is gone
when nobody has a break. It works on the router only, for traffic that leaves
through an internet line. Phones may use another random MAC address per network;
switch that off on the children's devices, or they show up as new ones.

### Backup

Every device saves its settings at night by itself, but only when something
changed. The last five stands stay on the device. When a device breaks, you
bring one back: first Wrthog shows in words what changes, for example Wi-Fi or
the firewall. The device saves the current stand first and restarts. After
that it does not report by itself: an open Wrthog page with the "Backup"
right must reach it again within ten minutes, or it puts everything back by
itself. A broken device takes its backups with it, so "back them all up"
downloads one file with every device, encrypted with a password of your
choice. Only settings are saved, not OpenWrt itself and no programs, and a
backup only goes back onto the same device model. It has not been checked on
real hardware yet.

### Flight recorder

Once a minute `wrthogd` reads `/proc` and compares: how busy was the processor,
with what (programs, network, storage, or taken away by the host of a virtual
machine), and which programs were it. When it gets busy, that is kept as a load
peak, the last 40 of them. Only names of programs are stored, never their
arguments, and only in RAM. "Load" in the interface means this real use of the
processor. In a test it needed 0.07 seconds of processor time in five minutes.

There is no way to run commands through the web interface, on purpose. The
network check always asks the same questions, and anything else needs SSH.

### Services

Wrthog starts, stops, pauses and restarts services through their init scripts.
Their settings stay in LuCI. A pause ends by itself, even if the page is closed.

### Content analysis

`netifyd` from the OpenWrt feeds recognises the service behind a connection by
its server name and pattern. `wrthogd` reads its local socket and adds up bytes
per device, service and hour.

* It is off until somebody says yes: in the installer, which only asks on a
  router, or later in the interface, if netifyd is installed and changes are
  allowed.
* It sees services, not contents. Server names are never stored or shown.
* Everything stays in RAM for 24 hours and never leaves your network.
* Networks with "guest" or "gast" in their name are left out, and you can
  exclude single devices. Health, dating, adult content, religion and politics
  only count as "not recognised", as far as netifyd sorts them.
* Tell the people who use your network. The law may require it.
* netifyd needs 20 to 30 MB, more with many connections. If the router runs low
  on memory, Wrthog restarts netifyd, and stops it if that keeps happening.
* Limits: a VPN, encrypted server names (ECH) and shared servers hide services.
  With flow offloading, netifyd may miss traffic.

Services that netifyd does not know are in `files/www/wrthog/services.json`.
The way netifyd counts was learned from the notes of
[luci-app-appflow](https://github.com/VolanticSystems/luci-app-appflow).

## What comes next

1. Messages: a webhook, for example to Home Assistant, when something fails or
   a new device shows up
2. WLANs and VLANs in one place: create, assign ports, a guest network with a
   QR code, one password per network on the same SSID, single clients into a
   network. Wrthog then checks by itself whether a VLAN reaches every device
   and says where it gets stuck. DHCP and DNS on the router: ranges, fixed
   addresses, own names
3. Block a device completely, or single services
4. Protection against attacks: blocklists through banIP, port scans, devices of
   your own that behave strangely. It does not look into packets, so it is not
   a full IPS
5. Later: remote access with WireGuard, OpenWrt updates, speed limits, a
   speed test with history, switch ports

Every change will have to take itself back if the device cannot be reached
afterwards, as radio settings, firewall and routes do today.

## Write a module

Put a file into `/www/wrthog/extra/` on the device you open. It is loaded
automatically.

```js
WH.module({
	id: 'leds', icon: 'lightbulb', title: () => 'LEDs', about: () => 'Which LEDs are there',
	needs: ['luci.getLEDs'],            // alternatives, "object.method" or "prefix."
	every: 12,                          // ask in every 12th round
	ask: (node) => [['luci', 'getLEDs']],
	read(node, [leds], { t, dt }) { node.leds = leds; },
	settle(t) { }                       // after all devices have answered
});

WH.card({ page: 'devices', tab: 'infra', id: 'leds', order: 70, when: () => true, html: () => WH.h`...` });

WH.advice.push((i) => [{ id: 'leds', icon: 'lightbulb', title: 'Switch the LEDs off', text: 'They are on all night',
	why: [{ tone: 'warn', title: 'LEDs', text: '3 are on' }], effect: 'A dark bedroom' }]);
```

`WH.h` escapes everything that is put into it. Series go into
`WH.net.store.set(key, value, t)` and are drawn by `WH.chart`. Pages and
tabs without cards do not show up, and a card without `tab` goes to the first
one. `WH.tile` adds a square to the overview, which shows the first four. A login needs rights for new ubus calls: add your own
file in `/usr/share/rpcd/acl.d/` and its name to the login `wrthog` in
`/etc/config/rpcd`.

## Security

* Use it inside your network. For access from outside use a VPN or a tunnel
  with its own login in front. Never forward the port: LuCI is on it as well.
* The password is separate from the root password and is sent like LuCI sends
  it: unencrypted unless you use https.
* What Wrthog may change can be set under System, Access, Rights. That takes the
  root password of the device, the Wrthog password is not enough. Wrthog passes
  it to that device once and keeps it nowhere. Five wrong attempts make it wait
  a minute. A right that is taken away ends at once, also for everybody who is
  signed in.
* The relay only talks to devices that were found and verified, only signs in
  as `wrthog`, and never passes a request through a second relay.

## Development

    python3 tools/release.py          builds dist/ with checksums (branch "package")
    sh tools/package.sh               builds it and updates the branch "package"
    python3 tools/screens.py          makes the pictures for this page
    python3 tools/strings.py          compares the texts with the translations
    bash test/up.sh start             four simulated devices (see the comments)
    bash test/fast.sh                 several tests at a time ("list" shows the names)
    python3 test/ui.py                uses the interface like a person would
    bash test/firewall.sh             real fw4, real packets, lockout and way back

Open `index.html?demo=voll`, `?demo=aps` or `?demo=solo` for an example
network without any device.

## License

Apache-2.0, see `LICENSE` and `NOTICE`.
