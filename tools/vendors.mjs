#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
//
// Builds files/www/wrthog/vendors.js: which manufacturer owns which part of
// the MAC addresses. The full IEEE list has 40000 entries. This keeps the
// makers one meets in homes and small offices, under the name people know.
//
//   npm pack oui-data && tar xzf oui-data-*.tgz
//   node tools/vendors.mjs package/index.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// short name = what the registered name starts with or contains
const BRANDS = `
Apple=^apple,
Samsung=^samsung
Google=^google|^nest labs
Amazon=^amazon tech|^amazon\\.com
Ring=^ring llc|^ring solutions
Microsoft=^microsoft
Sony=^sony corp|^sony home|^sony visual|^sony mobile
PlayStation=^sony interactive|^sony computer ent
Nintendo=^nintendo
Valve=^valve corp
Xiaomi=xiaomi|^beijing roborock?$
Roborock=roborock
Dreame=dreame
Ecovacs=ecovacs
iRobot=^irobot
Huawei=^huawei
Honor=^honor device
OPPO=oppo mobile
OnePlus=^oneplus
Realme=^realme
vivo=^vivo mobile
Motorola=^motorola mob|motorola \\(wuhan
Nokia=^hmd global|^nokia corp|^nokia danmark
LG=^lg electronics|^lg innotek
HTC=^htc corp
Fairphone=^fairphone
Nothing=^nothing tech
Lenovo=^lenovo|^lcfc
Dell=^dell inc|^dell tech
HP=^hp inc|^hewlett packard$|^hewlett-packard
Intel=^intel corp
ASUS=^asustek
Acer=^acer
MSI=^micro-star
Gigabyte=^giga-byte
ASRock=^asrock
Framework=^framework comp
AzureWave=^azurewave
Liteon=^lite-?on
Hon Hai=^hon hai|^foxconn|^chongqing fugui
Compal=^compal
Wistron=^wistron|^wnc corp
Quanta=^quanta comp
Pegatron=^pegatron
Realtek=^realtek
MediaTek=^mediatek
Qualcomm=^qualcomm|^wilocity
Broadcom=^broadcom
Murata=^murata
AMPAK=^ampak
FN-Link=fn-link
Bilian=bilian elec
Universal Scientific=^universal global sci
Raspberry Pi=^raspberry pi
Espressif=^espressif
Tuya=^tuya
Shelly=^shelly|^allterco
Beken=^beken|bouffalo|^shenzhen icomm
Silicon Labs=^silicon lab|^ember corp
Texas Instruments=^texas instr
Nordic=^nordic semi
Telink=^telink
Realtek IoT=^shanghai mxchip|^shanghai high-flying
Philips Hue=^signify|^philips lighting
Philips=^philips|^koninklijke philips|^tp vision
IKEA=^ikea
Osram=^osram|^ledvance
Yeelight=^yeelink|yeelight
Nanoleaf=nanoleaf
WiZ=^wiz conn|^wiz$
Govee=govee|intellirocks
Eve=^eve systems|^elgato
Aqara=^lumi united|aqara
Homematic=^eq-3|homematic
tado=^tado
Netatmo=^netatmo
Bosch=^bosch|^robert bosch
Siemens=^siemens
BSH Hausgeräte=^bsh haus
Miele=^miele
Haier=haier
Midea=midea
Hisense=hisense
Whirlpool=^whirlpool
Electrolux=^electrolux|^aeg
Dyson=^dyson
tonies=^boxine|^tonies
Withings=^withings
Garmin=^garmin
Fitbit=^fitbit
GoPro=^gopro
DJI=^sz dji|^dji
Sonos=^sonos
Bose=^bose
Denon=^denon|^d&m holdings|^d and m
Yamaha=^yamaha corp
Teufel=^lautsprecher teufel
Bang & Olufsen=^bang & ol|^bang and ol
Harman=^harman
JBL=^jbl
Onkyo=^onkyo
Libratone=^libratone
Edifier=^edifier
TCL=^tcl |^tct mob|tcl king
Panasonic=^panasonic
Sharp=^sharp
Toshiba=^toshiba
Philips TV=^tpv 
Vestel=^vestel
Vizio=^vizio
Roku=^roku
Skyworth=skyworth
Grundig=^grundig
Loewe=^loewe
Nvidia=^nvidia
Meta=^meta plat|^oculus
Canon=^canon
Epson=^seiko epson
Brother=^brother ind
Kyocera=^kyocera
Lexmark=^lexmark
Xerox=^xerox
Ricoh=^ricoh
Bambu Lab=bambu ?lab
Prusa=^prusa
Creality=creality
Reolink=reolink
Hikvision=hikvision|ezviz
Dahua=dahua|^imou|^lorex
Axis=^axis comm
Eufy=^fantasia trading|^anker inn|eufy
Arlo=^arlo
Wyze=^wyze
Abus=^abus
Doorbird=^bird home
AVM FRITZ!=^avm |^avm$|^fritz!
TP-Link=^tp-link|^tplink
Ubiquiti=^ubiquiti
Netgear=^netgear
D-Link=^d-link
Zyxel=^zyxel
Linksys=^cisco-linksys|^linksys
Cisco=^cisco systems|^cisco meraki
MikroTik=^routerboard|^mikrotik
Ruckus=^ruckus
eero=^eero
GL.iNet=^gl technologies|gl-?inet
Tenda=tenda
Mercusys=mercusys|^shenzhen mercury|^mercury corp|^shenzhen fast
Edimax=^edimax
Buffalo=^buffalo
Belkin=^belkin
DrayTek=^draytek
Fortinet=^fortinet
Arcadyan=^arcadyan
Sagemcom=^sagemcom
Technicolor=^technicolor|^vantiva|^thomson tele
Askey=^askey
Sercomm=^sercomm
ZTE=^zte 
Speedport=^deutsche telekom
Starlink=^spacex|^space exploration
Teltonika=^teltonika
Synology=^synology
QNAP=^qnap
Western Digital=^western digital
Seagate=^seagate
Super Micro=^super micro
VMware=^vmware
Proxmox=^proxmox
Hoymiles=hoymiles
Deye=deye|^ningbo deye
Solarman=solarman|^igen tech
SMA=^sma solar
Fronius=^fronius
Growatt=growatt
Goodwe=goodwe
Sungrow=sungrow
SolarEdge=^solaredge
Enphase=^enphase
Victron=^victron
APsystems=altenergy
EcoFlow=ecoflow
go-e=^go-e
Wallbox=^wallbox
KEBA=^keba
Tesla=^tesla
BMW=^bmw|^bayerische mot
Mercedes=^mercedes|^daimler
Volkswagen=^volkswagen|^cariad
Vaillant=^vaillant
Viessmann=^viessmann
Daikin=^daikin
Mitsubishi=^mitsubishi elec
Busch-Jaeger=^busch-jaeger
Gira=^gira
Jung=^albrecht jung
Loxone=^loxone
KNX=^weinzierl|^knx
Honeywell=^honeywell|^resideo
Worx=^positec|^worx
Husqvarna=^husqvarna
Kärcher=^alfred k|^k.rcher
Logitech=^logitech
Yealink=yealink
Snom=^snom
Gigaset=^gigaset
Jabra=^gn audio|^gn netcom
Plantronics=^plantronics|^poly
Wacom=^wacom
Zebra=^zebra tech
Sky=^sky uk
Humax=^humax
Technisat=^technisat
Zhejiang Tmall=tmall
Goertek=goertek
Sichuan AI-Link=ai-link
Gaoshengda=gaoshengda
Youhua=^shenzhen youhua
SuperElectron=superelectron
Shenzhen Jingxun=jingxun
Chipsea=chipsea
Earda=^earda
Renesas=^renesas
NXP=^nxp
Microchip=^microchip|^atmel
u-blox=^u-blox
Quectel=^quectel
Infineon=^infineon|^cypress
Winner Micro=winner micro|^beijing winner
Nanjing Qinheng=qinheng
AltoBeam=^altobeam
`.trim().split('\n').map((l) => { const i = l.indexOf('='); return [l.slice(0, i), new RegExp(l.slice(i + 1), 'i')]; });

const data = JSON.parse(readFileSync(process.argv[2], 'utf8')), lists = BRANDS.map(() => []);
let all = 0;

for (const [prefix, text] of Object.entries(data)) {
	if (prefix.length !== 6) continue;

	const b = BRANDS.findIndex(([, re]) => re.test(text.split('\n')[0]));

	all++;
	if (b >= 0) lists[b].push(parseInt(prefix, 16));
}

// Sorted, then the steps from one prefix to the next: five bits per
// character, the sixth says that more follows.
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const step = (n) => { let s = ''; do { const v = n & 31; n >>>= 5; s += A[v | (n ? 32 : 0)]; } while (n); return s; };
const used = BRANDS.map(([name], i) => [name, lists[i].sort((a, b) => a - b)]).filter(([, l]) => l.length);
const out = used.map(([name, l]) => { let p = 0; return name + '=' + l.map((x) => { const s = step(x - p); p = x; return s; }).join(''); }).join('\n');
const to = join(dirname(fileURLToPath(import.meta.url)), '../files/www/wrthog/vendors.js');

writeFileSync(to, `// SPDX-License-Identifier: Apache-2.0
//
// Which manufacturer owns which MAC addresses. Made by tools/vendors.mjs from
// the public IEEE list as packed by oui-data (BSD-2-Clause, silverwind).

WH.vendorData(\`${out}\`);
`);
console.log(`${used.length} brands, ${used.reduce((n, [, l]) => n + l.length, 0)} of ${all} prefixes, ${out.length} characters`);
const none = BRANDS.filter((x, i) => !lists[i].length).map((x) => x[0]);
if (none.length) console.log('without a prefix:', none.join(', '));
if (process.argv[3]) console.log(process.argv.slice(3).map((p) => { const v = parseInt(p, 16), u = used.find(([, l]) => l.includes(v)); return `${p} ${u ? u[0] : '? ' + (data[p.toUpperCase()] || 'unknown').split('\n')[0]}`; }).join('\n'));
