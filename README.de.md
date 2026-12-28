# Wrthog auf Deutsch

Wrthog zeigt dein ganzes OpenWrt-Netz auf einer Oberfläche: Geräte, Access
Points, Roaming, Kanäle, Internetleitungen und Verkehr. Es läuft auf den
Geräten selbst, ohne Controller und ohne Cloud.

**[Mit einem Beispielnetz ausprobieren](https://nikeone4.github.io/Wrthog/)**,
ganz ohne Installation.

Die Oberfläche fühlt sich an wie eine App auf dem Handy. Es gibt fünf Bereiche
und nie mehr als drei Ebenen: Bereich, Reiter, Detail.

* **Übersicht:** Internetleitung, was zu tun ist, deine Geräte
* **Geräte:** Clients, Infrastruktur
* **WLAN:** Funknetze, Kanäle, Roaming
* **Netzwerk:** Plan, Netze und VLANs, Internet
* **Verkehr:** Nutzung, Regeln, Filter
* **System** (am Handy oben rechts): Zugang, Updates, Sicherung, Dienste, Diagnose

Neue Werte warten, solange ein Finger aufliegt, und ein kurzer Aussetzer der
Verbindung wirft dich nicht von der Seite.

Die Suche findet Geräte und Einstellungen: „Kanal“ oder „VLAN“ eintippen genügt.

Wrthog erkennt Hersteller und Art der Geräte, vergibt passende Tags und nimmt
deine eigenen dazu. Es zeigt, welches WLAN in welches Netz und VLAN führt, und
warnt, wenn ein VLAN unterwegs endet.

Dazu kommen Empfehlungen, etwa für einen besseren Kanal. Wrthog begründet sie,
füllt die Werte aus und misst danach, ob es geholfen hat. Auf Wunsch zeigt der
Router auch, wofür das Internet genutzt wird: nach Art, Dienst und Gerät. Diese
Inhaltsanalyse ist aus, bis du sie bei der Installation oder später in Wrthog
einschaltest. Sie sieht
Dienste, aber keine Inhalte. Sag allen Bescheid, die dein Netz nutzen.

Werbeblocker wie Adblock, AdBlock Fast und AdGuard Home, dazu banIP, SQM, DDNS
und viele andere Dienste erkennt Wrthog selbst. Es zeigt, ob sie laufen, und
kann sie pausieren. Einzelnen Geräten oder allen mit einem Tag gibst du eine
Internet-Pause oder eine Schlafenszeit. Störungen aus dem Systemprotokoll
erklärt Wrthog in einfachen Worten, auch wenn sich Sperrlisten nicht laden
ließen.

Ein Flugschreiber hält fest, welches Programm ein Gerät auslastet, erkennt
einen Takt darin und sagt, was hilft. Dazu gibt es eine Netzprüfung und einen
Bericht zum Weitergeben, ohne Namen und Adressen. SSH brauchst du dafür nicht.

Jedes Gerät bekommt nur, was zu seiner Aufgabe und seinem Speicher passt. Der
Installer erkennt Access Point, Router oder Server, schlägt das Profil vor und
fragt. Unter „Profile und Funktionen“ siehst du je Gerät, was läuft, was
möglich ist und was warum nicht geht. Vorhandene Teile schaltest du dort ein
und aus. Ist der Flash knapp, kommt ein Gerät ohne eigene Oberfläche aus, und
du bedienst es über ein anderes.

Der Channel Doctor sucht die besten Kanäle für alle Access Points zusammen. Sie
hören sich nachts nacheinander um. Dann schlägt Wrthog bessere Kanäle vor oder
stellt sie auf Wunsch selbst um. Wird es dadurch voller, kommt der alte Kanal
zurück. Kanäle mit Radarprüfung nimmt er nie von selbst.

Firewall und Routing bedienst du in einfachen Sätzen: „Der Fernseher darf die
Kameras nicht erreichen.“ Eine Tafel zeigt, welches Netz wohin darf, ein Tipp
ändert es. Dazu kommen Freigaben von außen, eigene Routen und ein eigener Weg
ins Internet für einzelne Geräte, etwa über die Ersatzleitung oder ein VPN. Für
Experten gibt es dieselben Regeln als volle Tabelle.

Änderungen werden erst gesammelt. Vor dem Anwenden siehst du, wer danach wen
erreicht. Kommt Wrthog danach nicht mehr an den Router, stellt der nach 90
Sekunden alles wieder her, auch nach einem Stromausfall. „Kommt das durch?“ sagt
dir, welche Regel entscheidet. Zwei Geräte im selben Netz kann keine Regel
trennen, denn ihr Verkehr läuft nicht über den Router.

Unter Filter steht, was die Firewall in 24 Stunden abgewiesen hat, von außen und
zwischen deinen Netzen. Von außen ist das fast immer Rauschen und kein Angriff.

Jedes Gerät sichert nachts von selbst seine Einstellungen, aber nur, wenn sich
etwas geändert hat. Die letzten fünf Stände bleiben auf dem Gerät. Geht ein
Gerät kaputt, spielst du eine Sicherung zurück: Zuerst zeigt Wrthog in Worten,
was sich ändert, etwa WLAN oder Firewall. Das Gerät sichert dabei den jetzigen
Stand und startet neu. Danach meldet es sich nicht von selbst: Eine offene
Wrthog-Seite mit dem Recht „Sicherung" muss es innerhalb von zehn Minuten
wieder erreichen, sonst stellt es alles von selbst zurück. Ein kaputtes Gerät
nimmt seine Sicherungen mit,
daher lädt „Alle sichern“ eine Datei mit allen Geräten herunter, verschlüsselt
mit einem Passwort nach deiner Wahl. Gesichert werden nur die Einstellungen,
nicht OpenWrt selbst und keine Programme. Zurückspielen geht nur auf demselben
Gerätemodell. Auf echter Hardware ist das noch nicht geprüft.

Als Nächstes kommen: Meldungen, etwa an Home Assistant. Danach
WLANs und VLANs zentral anlegen, mit Gästenetz, dazu DHCP und DNS auf dem
Router. Wrthog prüft dann selbst, ob ein VLAN auf jedem Gerät ankommt, und
sagt, wo es hängt. Dann das völlige Sperren einzelner Geräte oder Dienste und
ein leichter Angriffsschutz. Er prüft keine Paketinhalte, ist also kein
volles IPS.

## Installieren

Per SSH auf dem Access Point oder Router anmelden und diese Zeile einfügen:

    wget -O /tmp/wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package/install.sh && sh /tmp/wrthog.sh https://raw.githubusercontent.com/Nikeone4/Wrthog/package de

Weitere Geräte holen es sich vom ersten, auch ohne Internet:

    wget -O /tmp/wrthog.sh http://192.168.1.2/wrthog/install.sh && sh /tmp/wrthog.sh http://192.168.1.2/wrthog de

Das Skript sieht sich das Gerät an, schlägt ein Profil vor, sagt, was es tun
wird, und fragt vor jeder Änderung. Mit `p` wählst du ein anderes Profil.
Danach `http://<Gerät>/wrthog/` öffnen. Nimm auf allen Geräten dasselbe
Passwort, dann verbindest du sie mit einem Fingertipp.

Wieder entfernen: `sh /www/wrthog/install.sh remove de`

## Aktualisieren

Dieselbe Zeile noch einmal ausführen. Namen, Tags und Passwort bleiben
erhalten.

Oder erlaube Updates per Knopf, bei der Installation oder später unter System,
Zugang, Rechte. SSH brauchst du dafür nicht mehr. Dann aktualisiert ein Knopf
unter System, Updates alle Geräte nacheinander oder nur eins. Jedes sieht einmal
am Tag auf GitHub nach, installiert aber nur auf Knopfdruck. Startet die neue
Version nicht, kehrt das Gerät von selbst zur alten zurück.

## Gut zu wissen

* Ohne deine Zustimmung kann Wrthog nur lesen. Was es darf, änderst du jederzeit
  unter System, Zugang, Rechte, mit dem root-Passwort des Geräts. Erlaubst
  du Änderungen, stellt das Gerät die alten Funkeinstellungen von selbst wieder
  her, falls etwas schiefgeht.
* Firewall und Routing brauchen ein eigenes Ja. Wer das Wrthog-Passwort hat,
  könnte sonst Ports ins Internet öffnen. Ändern geht ab OpenWrt 23.05.
* Sichern und Zurückspielen brauchen ein eigenes Ja. Zum Herunterladen und
  Zurückspielen fragt das Gerät jedes Mal noch nach dem Passwort von root.
* Der Verlauf liegt nur im Arbeitsspeicher und wird nie in den Flash
  geschrieben.
* Gib den Port nie im Router frei, denn dahinter liegt auch LuCI. Von unterwegs
  hilft ein VPN oder ein Tunnel mit eigener Anmeldung davor.

Alles Weitere steht in der [englischen README](README.md).
