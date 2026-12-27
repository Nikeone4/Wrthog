# Wrthog auf Deutsch

Wrthog zeigt dein ganzes OpenWrt-Netz auf einer Oberfläche: Geräte, Access
Points, Roaming, Kanäle, Internetleitungen und Verkehr. Es läuft auf den
Geräten selbst, ohne Controller und ohne Cloud.

Der Name spricht sich wie „Warthog“, also Warzenschwein. Nur mit WRT drin.

## Installieren

Per SSH auf dem Access Point oder Router anmelden und diese Zeile einfügen:

    wget -O /tmp/wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package/install.sh && sh /tmp/wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package de

Weitere Geräte holen es sich vom ersten, auch ohne Internet:

    wget -O /tmp/wrthog.sh http://192.168.1.2/wrthog/install.sh && sh /tmp/wrthog.sh http://192.168.1.2/wrthog de

Das Skript sieht sich das Gerät an, sagt, was es tun wird, und fragt vor jeder
Änderung. Danach `http://<Gerät>/wrthog/` öffnen. Nimm auf allen Geräten
dasselbe Passwort, dann verbindest du sie mit einem Fingertipp.

Wieder entfernen: `sh /www/wrthog/install.sh remove de`

## Gut zu wissen

* Ohne deine Zustimmung bei der Installation kann Wrthog nur lesen. Erlaubst du
  Änderungen, stellt das Gerät die alten Funkeinstellungen von selbst wieder
  her, falls etwas schiefgeht.
* Der Verlauf liegt nur im Arbeitsspeicher und wird nie in den Flash
  geschrieben.
* Gib den Port nie im Router frei, denn dahinter liegt auch LuCI. Von unterwegs
  hilft ein VPN oder ein Tunnel mit eigener Anmeldung davor.

Alles Weitere steht in der [englischen README](README.md).
