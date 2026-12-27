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

VERSION=0.7.1
WWW=/www/wrthog
ACL=/usr/share/rpcd/acl.d
KEEP=/lib/upgrade/keep.d/wrthog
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
	yes "Auch deine Namen und Symbole löschen? [j/N] " "Delete your names and icons as well? [y/N] " n && rm -f /etc/config/wrthog
	rm -rf "$WWW" /tmp/wrthog
	rm -f /usr/sbin/wrthogd /etc/init.d/wrthog "$ACL/wrthog.json" "$ACL/wrthog-config.json" "$ACL/wrthog-update.json" "$KEEP"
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
FLASH=$(df -k /overlay 2>/dev/null | awk 'END { print $(NF - 2) }')
case "$FLASH" in ''|*[!0-9]*) FLASH=$(df -k / | awk 'END { print $(NF - 2) }') ;; esac
[ "${FLASH:-0}" -ge 700 ] || die "zu wenig Speicher frei (${FLASH:-0} kB, nötig sind 700)." "not enough storage left (${FLASH:-0} kB, 700 needed)."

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
if [ "$MAJOR" -lt 22 ]; then
	HELPER=0; WHY=$(say "dafür ist dieses OpenWrt zu alt" "this OpenWrt is too old for it")
elif [ "${RAM:-0}" -lt 20 ]; then
	HELPER=0; WHY=$(say "dafür ist zu wenig Arbeitsspeicher frei" "not enough free memory for it")
else
	want /usr/bin/ucode ucode
	for m in fs ubus uci uloop; do want "/usr/lib/ucode/$m.so" "ucode-mod-$m"; done
fi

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

# ------------------------------------------------------------------- summary

OLD=$(sed -n 's/.*"version":"\([^"]*\)".*/\1/p' "$WWW/node.json" 2>/dev/null)
HASH=$(uci -q get rpcd.wrthog.password)
RIGHTS=n; uci -q get rpcd.wrthog.write 2>/dev/null | grep -q wrthog-config && RIGHTS=y
UPDATES=n; uci -q get rpcd.wrthog.write 2>/dev/null | grep -q wrthog-update && UPDATES=y

if [ -n "$AUTO" ]; then
	[ -n "$HASH" ] && [ $UPDATES = y ] || die "Updates per Knopf sind auf diesem Gerät nicht erlaubt." "updates by button are not allowed on this device."
	[ "$OLD" != "$NEW" ] || { mark done; exit 0; }
	mark busy
fi

echo
say "Gerät:      $(cat /tmp/sysinfo/model 2>/dev/null), OpenWrt $DISTRIB_RELEASE" "Device:     $(cat /tmp/sysinfo/model 2>/dev/null), OpenWrt $DISTRIB_RELEASE"
say "Frei:       ${RAM:-?} MB Arbeitsspeicher, $((${FLASH:-0} / 1024)) MB Flash" "Free:       ${RAM:-?} MB memory, $((${FLASH:-0} / 1024)) MB flash"
[ -n "$OLD" ] && say "Version:    $OLD wird zu $NEW" "Version:    $OLD becomes $NEW" || say "Version:    $NEW" "Version:    $NEW"
say "Oberfläche: $WWW" "Interface:  $WWW"
if [ $HELPER = 1 ]; then say "Dienst:     wrthogd für Verlauf und Gerätesuche" "Service:    wrthogd for history and discovery"; else say "Dienst:     keiner, $WHY" "Service:    none, $WHY"; fi
[ -n "$MISSING" ] && say "Pakete:    $MISSING" "Packages:  $MISSING"
echo
yes "Jetzt einrichten? [J/n] " "Set it up now? [Y/n] " y || { say "Es wurde nichts geändert." "Nothing was changed."; exit 0; }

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
	yes "Darf Wrthog weiterhin etwas ändern? Neu: auch Dienste pausieren und Geräten das Internet sperren. [J/n] " "Keep allowing Wrthog to make changes? New: also pause services and block the internet for devices. [Y/n] " y || RIGHTS=n
else
	yes "Darf Wrthog auch Funkeinstellungen ändern, Dienste pausieren und Geräten das Internet sperren? [j/N] " "Allow Wrthog to change radio settings, pause services and block the internet for devices as well? [y/N] " n && RIGHTS=y
fi

if [ $UPDATES = y ]; then
	yes "Updates weiterhin per Knopf in Wrthog erlauben? [J/n] " "Keep allowing updates by a button in Wrthog? [Y/n] " y || UPDATES=n
else
	yes "Updates per Knopf in Wrthog erlauben? Das Gerät sieht dann täglich auf GitHub nach, installiert aber nur, wenn du drückst. [j/N] " "Allow updates by a button in Wrthog? The device then looks at GitHub every day, but only installs when you press it. [y/N] " n && UPDATES=y
fi

# Devices tell over mDNS what they are. umdns listens, 30 kB are well spent.
EXTRA=
if [ -z "$AUTO" ] && [ $HELPER = 1 ] && [ "${FLASH:-0}" -ge 1500 ] && [ ! -e /usr/sbin/umdns ] && ! pidof avahi-daemon >/dev/null 2>&1; then
	yes "Auch das kleine Paket umdns installieren? Damit erkennt Wrthog Fernseher, Lautsprecher und Drucker genauer. [J/n] " "Install the small package umdns as well? It lets Wrthog recognise televisions, speakers and printers better. [Y/n] " y && EXTRA=umdns
fi

# Content analysis: only where the traffic of all devices passes, and only if
# somebody says yes. netifyd does the recognition.
CONTENT=$(uci -q get wrthog.main.content)
ROUTER=0; uci -q get network.wan >/dev/null && [ -n "$(ubus call network.interface.wan status 2>/dev/null | grep '"up": true')" ] && ROUTER=1
if [ $HELPER = 1 ] && [ "$CONTENT" = 1 ]; then
	yes "Inhaltsanalyse eingeschaltet lassen? [J/n] " "Keep the content analysis switched on? [Y/n] " y || CONTENT=0
elif [ $HELPER = 1 ] && [ $ROUTER = 1 ] && [ "${DISTRIB_RELEASE%%.*}" -ge 24 ] 2>/dev/null && [ "${RAM:-0}" -ge 96 ] && { have netifyd || [ "${FLASH:-0}" -ge 8000 ]; }; then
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

ID=$(sed -n 's/.*"id":"\([0-9a-f]*\)".*/\1/p' "$WWW/node.json" 2>/dev/null)
[ -n "$ID" ] || ID=$(head -c 8 /dev/urandom | hexdump -v -e '1/1 "%02x"')

# without anybody watching there has to be a way back
BACK=
if [ -n "$AUTO" ]; then
	BACK="$TMP.back"
	mkdir -p "$BACK/www" && cp -r "$WWW/." "$BACK/www/" && cp -p /usr/sbin/wrthogd /etc/init.d/wrthog "$ACL"/wrthog*.json "$BACK/" || { rm -rf "$BACK"; die "kein Platz in /tmp für die Sicherung, es wurde nichts geändert." "no space in /tmp for the backup, nothing was changed."; }
	trap 'rm -rf "$TMP" "$BACK"' EXIT
fi

back() {
	/etc/init.d/wrthog stop >/dev/null 2>&1
	for f in "$WWW"/*; do case "$f" in */extra) ;; *) rm -rf "$f" ;; esac; done
	cp -r "$BACK/www/." "$WWW/"
	cp -p "$BACK/wrthogd" /usr/sbin/wrthogd
	cp -p "$BACK/wrthog" /etc/init.d/wrthog
	rm -f "$ACL"/wrthog*.json
	cp -p "$BACK"/wrthog*.json "$ACL/"
	/etc/init.d/wrthog start
}

mkdir -p "$WWW" "$ACL" "${KEEP%/*}" || die "die Ordner lassen sich nicht anlegen." "the folders cannot be created."
for f in "$WWW"/*; do case "$f" in */node.json|*/extra) ;; *) rm -rf "$f" ;; esac; done
cp -r "$TMP/." "$WWW/" || { [ -z "$BACK" ] || back; false; } || die "Kopieren fehlgeschlagen." "copying failed."
HOST=$(uci -q get system.@system[0].hostname | tr -cd '0-9A-Za-z._-')
printf '{"app":"wrthog","api":1,"version":"%s","id":"%s","name":"%s"}\n' "$NEW" "$ID" "$HOST" > "$WWW/node.json"
chmod 755 "$WWW" "$WWW"/*/
chmod 644 "$WWW"/*.* "$WWW"/*/*

cp "$WWW/setup/wrthog.json" "$WWW/setup/wrthog-config.json" "$WWW/setup/wrthog-update.json" "$ACL/"
[ -f /etc/config/wrthog ] || cp "$WWW/setup/wrthog.conf" /etc/config/wrthog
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
uci commit rpcd

if [ $HELPER = 1 ]; then
	cp "$WWW/setup/wrthogd" /usr/sbin/wrthogd && chmod 755 /usr/sbin/wrthogd
	cp "$WWW/setup/wrthog.init" /etc/init.d/wrthog && chmod 755 /etc/init.d/wrthog
	/etc/init.d/wrthog enable
	# "restart" would complain about a service that has never run before
	/etc/init.d/wrthog stop >/dev/null 2>&1
	/etc/init.d/wrthog start
fi

# survive an update of OpenWrt that keeps the settings
printf '%s\n' "$WWW/" /usr/sbin/wrthogd /etc/init.d/wrthog /etc/rc.d/S95wrthog /etc/rc.d/K05wrthog "$ACL/wrthog.json" "$ACL/wrthog-config.json" "$ACL/wrthog-update.json" "$KEEP" > "$KEEP"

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
say "Öffne im Browser: http://${IP:-$(uci -q get system.@system[0].hostname)}/wrthog/" "Open in your browser: http://${IP:-$(uci -q get system.@system[0].hostname)}/wrthog/"
