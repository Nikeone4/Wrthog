#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
#
# Installs, updates or removes Wrthog on an OpenWrt device. It looks at the
# device first, tells what it is going to do and asks before it changes
# anything.
#
#   sh wrthog.sh http://192.168.1.2/wrthog [de|en]   from a device that has it
#   sh wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package [de|en]
#   sh wrthog.sh /tmp/wrthog [de|en]                 from a folder
#   sh /www/wrthog/install.sh remove             take everything away again

VERSION=0.7.7
WWW=/www/wrthog
ACL=/usr/share/rpcd/acl.d
KEEP=/lib/upgrade/keep.d/wrthog
LIB=/usr/share/wrthog
LEAN=
SRC="${1%/}"

L="${2:-$(uci -q get luci.main.lang)}"
case "$L" in de*) L=de ;; *) L=en ;; esac

say() { if [ $L = de ]; then printf '%s\n' "$1"; else printf '%s\n' "$2"; fi; }
ask() { if [ $L = de ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
# started by the button in the web interface: nobody answers, so every question
# gets the answer that keeps things as they are
AUTO="$WRTHOG_AUTO"
PROGRESS=/tmp/wrthog-update.json
mark() { [ -n "$AUTO" ] && printf '{"state":"%s","from":"%s","to":"%s","why":"%s","at":%s}' "$1" "$OLD" "$NEW" "$(printf '%s' "$2" | tr -d '"\\\n')" "$(date +%s)" > "$PROGRESS.new" && mv "$PROGRESS.new" "$PROGRESS"; return 0; }
die() { mark failed "$(say "$1" "$2")"; say "Abbruch: $1" "Stopped: $2" >&2; exit 1; }
yes() { if [ -n "$AUTO" ]; then a=; else ask "$1" "$2"; read -r a || a=; fi; case "${a:-$3}" in [JjYy]*) return 0 ;; esac; return 1; }
have() { command -v "$1" >/dev/null 2>&1; }

[ "$(id -u)" = 0 ] || die "bitte als root ausführen." "please run this as root."
[ -f /etc/openwrt_release ] && have ubus || die "das ist kein OpenWrt." "this is not OpenWrt."

# ------------------------------------------------------------------- remove

if [ "$1" = remove ] || [ "$1" = entfernen ]; then
	[ -x /etc/init.d/wrthog ] && { /etc/init.d/wrthog stop; /etc/init.d/wrthog disable; } 2>/dev/null
	uci -q delete rpcd.wrthog && uci commit rpcd
	yes "Auch deine Namen, Symbole und die Sicherungen auf diesem Gerät löschen? [j/N] " "Delete your names, icons and the backups on this device as well? [y/N] " n && rm -rf /etc/config/wrthog /etc/wrthog-backup
	rm -rf "$WWW" "$LIB" /tmp/wrthog
	rm -f /usr/sbin/wrthogd /etc/init.d/wrthog "$ACL/wrthog.json" "$ACL/wrthog-config.json" "$ACL/wrthog-update.json" "$ACL/wrthog-firewall.json" "$ACL/wrthog-backup.json" /etc/wrthog-undo.json /etc/wrthog-restore.json "$KEEP"
	# its own tables: breaks, lines for single devices, the counter
	for t in wrthog wrthog_way wrthog_watch; do nft delete table inet $t; done 2>/dev/null
	for f in -4 -6; do for p in 7009 7011 7012 7013 7014 7015 7016 7017; do while ip $f rule del pref $p; do :; done; done; done 2>/dev/null
	say "Wrthog ist entfernt." "Wrthog is removed."
	exit 0
fi

case "$SRC" in
	http://*|https://*|/*) ;;
	*) die "Quelle fehlt, zum Beispiel: sh $0 http://192.168.1.2/wrthog" "source is missing, for example: sh $0 http://192.168.1.2/wrthog" ;;
esac

# ------------------------------------------------------ what is this device?

. /etc/openwrt_release
MAJOR="${DISTRIB_RELEASE%%.*}"
case "$MAJOR" in ''|*[!0-9]*) MAJOR=99 ;; esac       # a snapshot is newer than any release

RAM=$(awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo)
TOTAL=$(awk '/^MemTotal/ { print int($2 / 1024) }' /proc/meminfo)
FLASH=$(df -k /overlay 2>/dev/null | awk 'END { print $(NF - 2) }')
case "$FLASH" in ''|*[!0-9]*) FLASH=$(df -k / | awk 'END { print $(NF - 2) }') ;; esac
# what is there already makes room for the new version
[ -f "$WWW/core.js" ] && FLASH=$((${FLASH:-0} + $(du -sk "$WWW" | awk '{ print $1 }')))

if have apk; then UPDATE="apk update"; ADD="apk add"; else UPDATE="opkg update"; ADD="opkg install"; fi

# --------------------------------------------------------- download and check

TMP=$(mktemp -d /tmp/wrthog.XXXXXX) || die "kein Platz in /tmp." "no space in /tmp."
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' INT TERM

get() {
	case "$1" in */*) mkdir -p "$TMP/${1%/*}" ;; esac

	case "$SRC" in
		/*) cp "$SRC/$1" "$TMP/$1" 2>/dev/null; return ;;
	esac

	wget -q -O "$TMP/$1" "$SRC/$1" 2>/dev/null && return 0

	# devices in the own network have certificates that nobody signed
	case "${SRC#*://}" in
		10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) wget -q --no-check-certificate -O "$TMP/$1" "$SRC/$1" 2>/dev/null ;;
		*) return 1 ;;
	esac
}

say "Lade Wrthog von $SRC" "Loading Wrthog from $SRC"
get SHA256SUMS || die "$SRC ist nicht erreichbar." "$SRC cannot be reached."
while read -r sum f; do
	case "$f" in ''|/*|*..*) die "die Dateiliste ist beschädigt." "the list of files is damaged." ;; esac
	get "$f" || die "$f lässt sich nicht laden." "$f cannot be loaded."
	printf .
done < "$TMP/SHA256SUMS"
echo
(cd "$TMP" && sha256sum -c SHA256SUMS >/dev/null 2>&1) || die "die Prüfsummen stimmen nicht, es wurde nichts geändert." "the checksums do not match, nothing was changed."
NEW=$(sed -n 's/^VERSION=//p' "$TMP/install.sh" | head -n 1)

# ------------------------------------------------------- what suits it?
#
# setup/parts says what every part needs. wrthogd reads the same list later.

rule() { awk -v i="$1" -v c="$2" '$1 == i { print $c }' "$TMP/setup/parts"; }

# does this part suit the device? If not, NOT tells why. With a second word the
# packages are there already, so there is no need for more room.
fits() {
	NOT=
	n=$(rule "$1" 2); [ "$n" = any ] || [ "$n" = "$ROLE" ] || { NOT=$(say "nur auf einem Router" "only on a router"); return 1; }
	n=$(rule "$1" 5); [ "$MAJOR" -ge "$n" ] || { NOT=$(say "braucht OpenWrt $n oder neuer" "needs OpenWrt $n or newer"); return 1; }
	n=$(rule "$1" 3); [ "${RAM:-0}" -ge "$n" ] || { NOT=$(say "braucht $n MB freien Arbeitsspeicher" "needs $n MB of free memory"); return 1; }
	n=$(rule "$1" 4); [ -n "$2" ] || [ "${FLASH:-0}" -ge "$n" ] || { NOT=$(say "braucht $n kB freien Flash" "needs $n kB of free flash"); return 1; }
	return 0
}

# Memory says what a device could do, not what it is there for. The way to the
# internet tells that: does it leave through another door than the home network?
detect() {
	out=$(ip route show default 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -n 1)
	lan=$(ubus call network.interface.lan status 2>/dev/null | sed -n 's/.*"l3_device": "\([^"]*\)".*/\1/p')
	if ubus call network.interface.wan status 2>/dev/null | grep -q '"up": true'; then
		ROLE=router; REASON=$(say "das Internet kommt über wan" "the internet comes in through wan")
	elif [ -n "$out" ] && [ -n "$lan" ] && [ "$out" != "$lan" ]; then
		ROLE=router; REASON=$(say "das Internet kommt über $out" "the internet comes in through $out")
	elif [ -n "$(ls /sys/class/ieee80211 2>/dev/null)" ]; then
		ROLE=ap; REASON=$(say "hat WLAN und ist kein Router" "has Wi-Fi and is not a router")
	elif [ "${TOTAL:-0}" -ge 256 ]; then
		ROLE=server; REASON=$(say "kein WLAN, kein Router, viel Arbeitsspeicher" "no Wi-Fi, not a router, a lot of memory")
	else
		ROLE=ap; REASON=$(say "kein Router" "not a router")
	fi
}

role_name() { case "$ROLE" in router) echo Router ;; server) echo Server ;; *) say "Access Point oder Switch" "access point or switch" ;; esac; }

SURE=1
ROLE=$(uci -q get wrthog.main.role); REASON=$(say "so gewählt" "chosen by you")
case "$ROLE" in
	router|ap|server)
		# has it become something else since then?
		OWN=$ROLE; WAS=$REASON; detect
		if [ "$ROLE" = router ] && [ "$OWN" != router ]; then WAS="$WAS, $(say "sieht jetzt aber nach einem Router aus" "but now it looks like a router"): $REASON"; fi
		ROLE=$OWN; REASON=$WAS ;;
	*) SURE=; detect ;;
esac

# Another device with the interface, so that this one can do without. Only
# addresses at home, and never this device itself.
ID=$(sed -n 's/.*"id": *"\([0-9a-f]*\)".*/\1/p' "$WWW/node.json" 2>/dev/null)
other() {
	case "${1#*://}" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ;; *) return 1 ;; esac
	case "${1#*://}" in *[!0-9A-Za-z.:/_-]*) return 1 ;; esac
	card=$(wget -q -T 3 -O - "$1/node.json" 2>/dev/null | tr -d ' \n')
	# a renamed device writes its card again, with blanks in it
	case "$card" in *'"app":"wrthog"'*) ;; *) return 1 ;; esac
	[ -z "$ID" ] || case "$card" in *"\"id\":\"$ID\""*) return 1 ;; esac
	wget -q -T 3 -O /dev/null "$1/core.js" 2>/dev/null || return 1
	CENTRAL="$1/"
}
CENTRAL=
if [ -z "$AUTO" ]; then
	other "$SRC" || other "http://$(ip route show default 2>/dev/null | sed -n 's/.* via \([0-9.]*\).*/\1/p' | head -n 1)/wrthog"
fi
[ -n "$CENTRAL" ] || CENTRAL=$(uci -q get wrthog.main.central)

# The interface is nine tenths of Wrthog. Where there is no room for it, the
# device is used through another one.
UI=$(uci -q get wrthog.main.ui); [ "$UI" = 0 ] || UI=1
if [ $UI = 1 ] && ! fits ui; then
	[ -z "$AUTO" ] || die "zu wenig Speicher frei (${FLASH:-0} kB, nötig sind $(rule ui 4))." "not enough storage left (${FLASH:-0} kB, $(rule ui 4) needed)."
	UI=0
fi
[ "${FLASH:-0}" -ge "$(rule helper 4)" ] || die "zu wenig Speicher frei (${FLASH:-0} kB, nötig sind $(rule helper 4))." "not enough storage left (${FLASH:-0} kB, $(rule helper 4) needed)."

MISSING=
want() { [ -e "$1" ] || MISSING="$MISSING $2"; }

want /sbin/rpcd rpcd
if ! pidof nginx >/dev/null 2>&1; then
	want /usr/sbin/uhttpd uhttpd
	want /usr/lib/uhttpd_ubus.so uhttpd-mod-ubus
fi
[ -n "$(ls /sys/class/ieee80211 2>/dev/null)" ] && want /usr/lib/rpcd/iwinfo.so rpcd-mod-iwinfo

# The helper keeps the history and finds other devices. Without it Wrthog
# still works, it just starts empty.
HELPER=1; WHY=
if fits helper; then
	want /usr/bin/ucode ucode
	for m in fs ubus uci uloop; do want "/usr/lib/ucode/$m.so" "ucode-mod-$m"; done
else
	HELPER=0; WHY=$NOT
	[ $UI = 1 ] || die "ohne Oberfläche und ohne Dienst bleibt nichts übrig. Der Dienst $WHY." "without interface and service nothing is left. The service $WHY."
fi

# ------------------------------------------------------------------- summary

OLD=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$WWW/node.json" 2>/dev/null)
HASH=$(uci -q get rpcd.wrthog.password)
RIGHTS=n; uci -q get rpcd.wrthog.write 2>/dev/null | grep -q wrthog-config && RIGHTS=y
UPDATES=n; uci -q get rpcd.wrthog.write 2>/dev/null | grep -q wrthog-update && UPDATES=y
RULES=n; uci -q get rpcd.wrthog.write 2>/dev/null | grep -q wrthog-firewall && RULES=y
# not asked here: it is given in the interface, with the password of root
BACKUPS=n; uci -q get rpcd.wrthog.write 2>/dev/null | grep -q wrthog-backup && BACKUPS=y

if [ -n "$AUTO" ]; then
	[ -n "$HASH" ] && [ $UPDATES = y ] || die "Updates per Knopf sind auf diesem Gerät nicht erlaubt." "updates by button are not allowed on this device."
	[ "$OLD" != "$NEW" ] || { mark done; exit 0; }
	mark busy
fi

room() { if [ "${FLASH:-0}" -lt 10240 ]; then echo "${FLASH:-0} kB"; else echo "$((FLASH / 1024)) MB"; fi; }
echo
say "Gerät:      $(cat /tmp/sysinfo/model 2>/dev/null), OpenWrt $DISTRIB_RELEASE" "Device:     $(cat /tmp/sysinfo/model 2>/dev/null), OpenWrt $DISTRIB_RELEASE"
say "Frei:       ${RAM:-?} MB Arbeitsspeicher, $(room) Flash" "Free:       ${RAM:-?} MB memory, $(room) flash"
[ -n "$OLD" ] && say "Version:    $OLD wird zu $NEW" "Version:    $OLD becomes $NEW" || say "Version:    $NEW" "Version:    $NEW"
[ -n "$MISSING" ] && say "Pakete:    $MISSING" "Packages:  $MISSING"

# what this profile means here
plan() {
	echo
	say "Profil:     $(role_name) ($REASON)" "Profile:    $(role_name) ($REASON)"
	if [ $HELPER = 1 ]; then say "  ja    Dienst für Verlauf, Diagnose und Gerätesuche" "  yes   service for history, diagnosis and discovery"; else say "  nein  Dienst für Verlauf und Gerätesuche: $WHY" "  no    service for history and discovery: $WHY"; fi
	if [ $UI = 1 ]; then say "  ja    Oberfläche" "  yes   interface"; elif fits ui; then say "  nein  Oberfläche: so gewählt" "  no    interface: chosen by you"; else say "  nein  Oberfläche: $NOT. Du bedienst dieses Gerät über ein anderes mit Wrthog." "  no    interface: $NOT. You use this device through another one with Wrthog."; fi
	[ $HELPER = 1 ] || return 0
	if fits access; then say "  ja    Internet-Pausen" "  yes   internet breaks"; else say "  nein  Internet-Pausen: $NOT" "  no    internet breaks: $NOT"; fi
	if [ "$(uci -q get wrthog.main.content)" = 1 ]; then say "  ja    Inhaltsanalyse" "  yes   content analysis"; elif fits content "$(command -v netifyd)"; then say "  frei  Inhaltsanalyse: möglich, gleich folgt eine Frage dazu" "  free  content analysis: possible, a question follows"; else say "  nein  Inhaltsanalyse: $NOT" "  no    content analysis: $NOT"; fi
}

while :; do
	plan
	echo
	[ -z "$AUTO" ] || break
	ask "Jetzt einrichten? [J/n, p = anderes Profil] " "Set it up now? [Y/n, p = other profile] "
	read -r a || a=n
	case "$a" in
		''|[JjYy]*) SURE=1; break ;;
		[Pp]*)
			ask "1 Access Point oder Switch, 2 Router, 3 Server: " "1 access point or switch, 2 router, 3 server: "
			read -r a || a=
			case "$a" in 1) ROLE=ap ;; 2) ROLE=router ;; 3) ROLE=server ;; *) continue ;; esac
			REASON=$(say "so gewählt" "chosen by you") ;;
		*) say "Es wurde nichts geändert." "Nothing was changed."; exit 0 ;;
	esac
done

# ------------------------------------------------------------------ password

P1=
if [ -z "$HASH" ] || yes "Neues Passwort vergeben? [j/N] " "Choose a new password? [y/N] " n; then
	say "Passwort für Wrthog (nicht das root-Passwort, mindestens 10 Zeichen)" "Password for Wrthog (not the root password, at least 10 characters)"
	ask "Passwort: " "Password: "; read -r -s P1; echo
	ask "Noch einmal: " "Once more: "; read -r -s P2; echo
	[ "$P1" = "$P2" ] || die "die Passwörter sind verschieden, es wurde nichts geändert." "the passwords differ, nothing was changed."
	[ "${#P1}" -ge 10 ] || die "das Passwort ist zu kurz, es wurde nichts geändert." "the password is too short, nothing was changed."
fi

if [ $RIGHTS = y ]; then
	yes "Darf Wrthog weiterhin etwas ändern? Neu: auch eigene Funktionen ein- und ausschalten, etwa die Inhaltsanalyse, und nachts bessere WLAN-Kanäle wählen. [J/n] " "Keep allowing Wrthog to make changes? New: also switch its own parts on and off, such as the content analysis, and choose better Wi-Fi channels at night. [Y/n] " y || RIGHTS=n
else
	yes "Darf Wrthog auch Funkeinstellungen ändern, Dienste pausieren, Geräten das Internet sperren und eigene Funktionen schalten? [j/N] " "Allow Wrthog to change radio settings, pause services, block the internet for devices and switch its own parts as well? [y/N] " n && RIGHTS=y
fi

# rules only make sense where the traffic of all networks passes. Somebody who
# has chosen another profile does not need the right any more.
[ "$ROLE" = router ] || [ -z "$SURE" ] || RULES=n
if [ $RULES = y ]; then
	yes "Darf Wrthog weiterhin Firewall und Routing ändern? [J/n] " "Keep allowing Wrthog to change firewall and routing? [Y/n] " y || RULES=n
elif [ $HELPER = 1 ] && [ "$ROLE" = router ]; then
	yes "Darf Wrthog auch Firewall und Routing ändern? Wer das Wrthog-Passwort hat, kann dann Ports ins Internet öffnen. Jede Änderung nimmt sich zurück, wenn der Router danach nicht erreichbar ist. [j/N] " "Allow Wrthog to change firewall and routing as well? Whoever has the Wrthog password can then open ports to the internet. Every change takes itself back if the router cannot be reached afterwards. [y/N] " n && RULES=y
fi

if [ $UPDATES = y ]; then
	yes "Updates weiterhin per Knopf in Wrthog erlauben? [J/n] " "Keep allowing updates by a button in Wrthog? [Y/n] " y || UPDATES=n
else
	yes "Updates per Knopf in Wrthog erlauben? Das Gerät sieht dann täglich auf GitHub nach, installiert aber nur, wenn du drückst. [j/N] " "Allow updates by a button in Wrthog? The device then looks at GitHub every day, but only installs when you press it. [y/N] " n && UPDATES=y
fi

# An access point can do without the interface, if there is another one. It is
# a reserve for the day when the other one fails, so keeping it is the default.
if [ -z "$AUTO" ] && [ "$ROLE" = ap ] && [ $HELPER = 1 ] && [ -n "$CENTRAL" ] && fits ui; then
	if [ $UI = 1 ]; then
		yes "Eigene Oberfläche auf diesem Gerät? Sie ist eine Reserve, falls $CENTRAL ausfällt. Ohne sie sparst du etwa $(rule ui 4) kB. [J/n] " "An interface of its own on this device? It is a reserve in case $CENTRAL fails. Leaving it out saves about $(rule ui 4) kB. [Y/n] " y || UI=0
	else
		yes "Doch eine eigene Oberfläche auf diesem Gerät? [j/N] " "An interface of its own on this device after all? [y/N] " n && UI=1
	fi
fi

# Devices tell over mDNS what they are. umdns listens, 30 kB are well spent.
EXTRA=
if [ -z "$AUTO" ] && [ $HELPER = 1 ] && [ "${FLASH:-0}" -ge 1500 ] && [ ! -e /usr/sbin/umdns ] && ! pidof avahi-daemon >/dev/null 2>&1; then
	yes "Auch das kleine Paket umdns installieren? Damit erkennt Wrthog Fernseher, Lautsprecher und Drucker genauer. [J/n] " "Install the small package umdns as well? It lets Wrthog recognise televisions, speakers and printers better. [Y/n] " y && EXTRA=umdns
fi

# Content analysis: only where the traffic of all devices passes, and only if
# somebody says yes. netifyd does the recognition.
CONTENT=$(uci -q get wrthog.main.content)
if [ $HELPER = 1 ] && [ "$CONTENT" = 1 ]; then
	yes "Inhaltsanalyse eingeschaltet lassen? [J/n] " "Keep the content analysis switched on? [Y/n] " y || CONTENT=0
elif [ $HELPER = 1 ] && fits content "$(command -v netifyd)"; then
	echo
	say "Inhaltsanalyse: zeigt, wofür das Internet genutzt wird, etwa Video, Spiele oder Updates." "Content analysis: shows what the internet is used for, such as video, games or updates."
	say "Sie sieht Dienste, aber keine Inhalte, und merkt sich 24 Stunden im Arbeitsspeicher." "It sees services but no contents, and remembers 24 hours in memory."
	say "Dafür läuft netifyd mit, etwa 20 bis 30 MB. Sag allen Bescheid, die dein Netz nutzen." "It needs netifyd, about 20 to 30 MB. Tell everybody who uses your network."
	CONTENT=0; yes "Einschalten? [j/N] " "Switch it on? [y/N] " n && CONTENT=1
fi
if [ "$CONTENT" = 1 ]; then
	have netifyd || EXTRA="$EXTRA netifyd"
	[ -f /usr/lib/ucode/socket.so ] || EXTRA="$EXTRA ucode-mod-socket"
fi

# ------------------------------------------------------------------- set up

if [ -n "$MISSING" ]; then
	say "Installiere$MISSING" "Installing$MISSING"
	$UPDATE >/dev/null 2>&1
	$ADD $MISSING || die "die Pakete ließen sich nicht installieren." "the packages could not be installed."
fi

if [ -n "$EXTRA" ]; then
	[ -n "$MISSING" ] || $UPDATE >/dev/null 2>&1
	say "Installiere $EXTRA" "Installing $EXTRA"
	for p in $EXTRA; do
		$ADD $p >/dev/null 2>&1 || say "$p ließ sich nicht installieren, Wrthog läuft auch ohne." "$p could not be installed, Wrthog works without it."
	done
fi

if [ -n "$P1" ]; then
	if have uhttpd; then HASH=$(uhttpd -m "$P1"); elif have openssl; then HASH=$(openssl passwd -1 "$P1"); else HASH=; fi
	# an empty entry would let everybody in
	case "$HASH" in '$'[1-9]*'$'*'$'?*) ;; *) die "das Passwort ließ sich nicht verschlüsseln." "the password could not be hashed." ;; esac
fi

[ -n "$ID" ] || ID=$(head -c 8 /dev/urandom | hexdump -v -e '1/1 "%02x"')

# without anybody watching there has to be a way back
BACK=
if [ -n "$AUTO" ]; then
	BACK="$TMP.back"
	mkdir -p "$BACK/www" && cp -r "$WWW/." "$BACK/www/" && cp -p /usr/sbin/wrthogd /etc/init.d/wrthog "$ACL"/wrthog*.json "$BACK/" && { [ ! -d "$LIB" ] || cp -r "$LIB" "$BACK/lib"; } || { rm -rf "$BACK"; die "kein Platz in /tmp für die Sicherung, es wurde nichts geändert." "no space in /tmp for the backup, nothing was changed."; }
	trap 'rm -rf "$TMP" "$BACK"' EXIT
fi

back() {
	/etc/init.d/wrthog stop >/dev/null 2>&1
	for f in "$WWW"/*; do case "$f" in */extra) ;; *) rm -rf "$f" ;; esac; done
	cp -r "$BACK/www/." "$WWW/"
	cp -p "$BACK/wrthogd" /usr/sbin/wrthogd
	rm -rf "$LIB"
	[ ! -d "$BACK/lib" ] || cp -r "$BACK/lib" "$LIB"
	cp -p "$BACK/wrthog" /etc/init.d/wrthog
	rm -f "$ACL"/wrthog*.json
	cp -p "$BACK"/wrthog*.json "$ACL/"
	/etc/init.d/wrthog start
}

mkdir -p "$WWW" "$ACL" "${KEEP%/*}" || die "die Ordner lassen sich nicht anlegen." "the folders cannot be created."
for f in "$WWW"/*; do case "$f" in */node.json|*/extra) ;; *) rm -rf "$f" ;; esac; done
if [ $UI = 0 ]; then
	# only what the device needs itself: the way out, its card and a signpost
	LEAN="$TMP/lean"; mkdir -p "$LEAN"
	cp "$TMP/install.sh" "$TMP/LICENSE.txt" "$TMP/NOTICE.txt" "$TMP/services.json" "$LEAN/"
	T=$(say "Dieses Gerät hat keine eigene Oberfläche." "This device has no interface of its own.")
	if [ -n "$CENTRAL" ]; then T="$T <a href=\"$CENTRAL\">$(say "Wrthog öffnen" "Open Wrthog")</a>"; else T="$T $(say "Öffne Wrthog auf einem anderen Gerät." "Open Wrthog on another device.")"; fi
	printf '<!DOCTYPE html><html lang="%s"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>Wrthog</title><body style="font:16px/1.5 sans-serif;max-width:30em;margin:15vh auto;padding:0 1em"><h1>Wrthog</h1><p>%s</p></body></html>\n' $L "$T" > "$LEAN/index.html"
fi
cp -r "${LEAN:-$TMP}/." "$WWW/" || { [ -z "$BACK" ] || back; false; } || die "Kopieren fehlgeschlagen." "copying failed."
HOST=$(uci -q get system.@system[0].hostname | tr -cd '0-9A-Za-z._-')
printf '{"app":"wrthog","api":1,"version":"%s","id":"%s","name":"%s"}\n' "$NEW" "$ID" "$HOST" > "$WWW/node.json"
find "$WWW" -type d -exec chmod 755 {} +
find "$WWW" -type f -exec chmod 644 {} +

cp "$TMP/setup/wrthog.json" "$TMP/setup/wrthog-config.json" "$TMP/setup/wrthog-update.json" "$TMP/setup/wrthog-firewall.json" "$TMP/setup/wrthog-backup.json" "$ACL/"
[ -f /etc/config/wrthog ] || cp "$TMP/setup/wrthog.conf" /etc/config/wrthog
uci -q get wrthog.main >/dev/null || uci set wrthog.main=wrthog
# only what a person has confirmed, a guess stays a guess
[ -z "$SURE" ] || uci set wrthog.main.role="$ROLE"
uci set wrthog.main.ui="$UI"
if [ $UI = 0 ] && [ -n "$CENTRAL" ]; then uci set wrthog.main.central="$CENTRAL"; else uci -q delete wrthog.main.central; fi
uci commit wrthog
if [ -n "$CONTENT" ]; then
	uci -q set wrthog.main.content="$CONTENT"
	uci commit wrthog
	# nothing may leave the house: netifyd's own upload stays off
	[ "$CONTENT" = 1 ] && [ -f /etc/netifyd.conf ] && grep -q '^ *enable_sink *= *yes' /etc/netifyd.conf && sed -i 's/^ *enable_sink *=.*/enable_sink = no/' /etc/netifyd.conf && /etc/init.d/netifyd restart >/dev/null 2>&1
	[ "$CONTENT" = 1 ] && [ -x /etc/init.d/netifyd ] && { /etc/init.d/netifyd enable; /etc/init.d/netifyd start; } >/dev/null 2>&1
fi

uci -q delete rpcd.wrthog
uci set rpcd.wrthog=login
uci set rpcd.wrthog.username=wrthog
uci set rpcd.wrthog.password="$HASH"
uci add_list rpcd.wrthog.read=wrthog
uci add_list rpcd.wrthog.write=wrthog
[ $RIGHTS = y ] && { uci add_list rpcd.wrthog.read=wrthog-config; uci add_list rpcd.wrthog.write=wrthog-config; }
[ $UPDATES = y ] && uci add_list rpcd.wrthog.write=wrthog-update
[ $RULES = y ] && uci add_list rpcd.wrthog.write=wrthog-firewall
[ $BACKUPS = y ] && uci add_list rpcd.wrthog.write=wrthog-backup
uci commit rpcd

if [ $HELPER = 1 ]; then
	cp "$TMP/setup/wrthogd" /usr/sbin/wrthogd && chmod 755 /usr/sbin/wrthogd
	rm -rf "$LIB"; mkdir -p "$LIB"; cp "$TMP/setup/parts" "$LIB/"
	for f in "$TMP"/setup/*.uc; do
		p="${f##*/}"; n=$(rule "${p%.uc}" 2)
		if [ "$n" = any ] || [ "$n" = "$ROLE" ] || [ -z "$SURE" ]; then cp "$f" "$LIB/"; fi
	done
	# a change of the rules that still waits for a yes has to find its way back
	[ ! -f /etc/wrthog-undo.json ] || cp "$TMP/setup/firewall.uc" "$LIB/"
	chmod 644 "$LIB"/*
	cp "$TMP/setup/wrthog.init" /etc/init.d/wrthog && chmod 755 /etc/init.d/wrthog
	/etc/init.d/wrthog enable
	# "restart" would complain about a service that has never run before
	/etc/init.d/wrthog stop >/dev/null 2>&1
	/etc/init.d/wrthog start
fi

# survive an update of OpenWrt that keeps the settings
printf '%s\n' "$WWW/" "$LIB/" /usr/sbin/wrthogd /etc/init.d/wrthog /etc/rc.d/S95wrthog /etc/rc.d/K05wrthog "$ACL/wrthog.json" "$ACL/wrthog-config.json" "$ACL/wrthog-update.json" "$ACL/wrthog-firewall.json" "$ACL/wrthog-backup.json" /etc/wrthog-backup/ "$KEEP" > "$KEEP"

# -------------------------------------------------------------------- check

GOOD=1
if [ -n "$P1" ] && [ -f /usr/share/libubox/jshn.sh ]; then
	. /usr/share/libubox/jshn.sh
	json_init
	json_add_string username wrthog
	json_add_string password "$P1"
	ubus call session login "$(json_dump)" >/dev/null 2>&1 || { GOOD=0; say "Die Anmeldung klappt noch nicht. Starte rpcd neu: /etc/init.d/rpcd restart" "Signing in does not work yet. Restart rpcd: /etc/init.d/rpcd restart"; }
fi
if [ $HELPER = 1 ]; then
	n=0
	while ! ubus list wrthog >/dev/null 2>&1 && [ $n -lt 10 ]; do sleep 1; n=$((n + 1)); done
	[ $n -lt 10 ] || { GOOD=0; say "Der Dienst läuft nicht. Meldungen: logread -e wrthog" "The service is not running. Messages: logread -e wrthog"; }
fi

if [ -n "$AUTO" ]; then
	# not only there, but really answering
	sleep 3
	ubus call wrthog info '{}' >/dev/null 2>&1 || GOOD=0
	if [ $GOOD = 1 ] || [ $HELPER = 0 ]; then mark done; else back; mark failed "$(say "Die neue Version ist nicht gestartet, die alte läuft wieder." "The new version did not start, the old one is running again.")"; fi
	logger -t wrthog "update $OLD -> $NEW: $(cat "$PROGRESS")"
	exit 0
fi

IP=$(uci -q get network.lan.ipaddr | cut -d' ' -f1 | cut -d/ -f1)
echo
[ $GOOD = 1 ] && say "Fertig, alles geprüft." "Done, everything checked."
if [ $UI = 0 ]; then
	say "Öffne im Browser: ${CENTRAL:-Wrthog auf einem anderen Gerät}. Dort erscheint dieses Gerät von selbst." "Open in your browser: ${CENTRAL:-Wrthog on another device}. This device shows up there by itself."
	exit 0
fi
say "Öffne im Browser: http://${IP:-$(uci -q get system.@system[0].hostname)}/wrthog/" "Open in your browser: http://${IP:-$(uci -q get system.@system[0].hostname)}/wrthog/"
