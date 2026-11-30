# T7 Tank – Literanzeige mit ESP32 am Serien-Tankgeber

Bebilderte Fassung: [anleitung.html](anleitung.html).

Ein ESP32 greift die Spannung am verbauten Tankgeber ab, rechnet sie über eine eigene Kalibrierkurve in Liter um und schickt den Wert über den iPhone-Hotspot an T7 Nav. Die Serienanzeige im Cockpit funktioniert weiter wie bisher. Bluetooth braucht es dafür nicht, deshalb geht es auch in Safari.

```
Tankgeber ──┬────────────── Cockpit (unverändert)
 (Signal)   │
          150 kΩ
            ├──────┬──── GPIO3  ESP32-C3
           22 kΩ  100 nF
            │      │
Masse ──────┴──────┴──── GND    ESP32-C3

Zündungsplus ─ Sicherung 1 A ─ Spannungswandler 12→5 V ─ 5V/GND ESP32-C3
```

## Einkaufsliste (ca. 15 €)

| Teil | ca. Preis |
|---|---|
| ESP32-C3 SuperMini | 3–5 € |
| Spannungswandler MP1584 oder Mini-560 (12 V → 5 V) | 1–2 € |
| Widerstände 150 kΩ und 22 kΩ, Kondensator 100 nF | 1 € |
| Fliegende Sicherung 1 A, Abzweigverbinder (Posi-Tap o. ä.) | 4 € |
| Schrumpfschlauch, kleines Gehäuse, Kabelbinder | 3 € |

## Einbau

1. **Signalkabel finden.** Zündung an. Am Stecker des Tankgebers (bzw. der Kraftstoffpumpe mit Geber) mit dem Multimeter gegen Rahmenmasse messen. Das Signalkabel ist das Kabel, dessen Spannung sich mit dem Füllstand ändert: nicht dauerhaft 12 V (Pumpe) und nicht 0 V (Masse). Notiere den Wert bei vollem und bei fast leerem Tank. Er muss unter 19 V bleiben, normalerweise liegt er weit darunter.
2. **Abgreifen.** Den 150-kΩ-Widerstand mit einem Abzweigverbinder an das Signalkabel anschließen, ohne das Kabel zu durchtrennen. Den Teiler wie oben aufbauen und den Mittelpunkt an GPIO3 legen. ESP32-Masse an dieselbe Masse wie den Tankgeber.
3. **Strom.** Den Spannungswandler über eine 1-A-Sicherung an ein geschaltetes Plus hängen (aus bei Zündung aus), z. B. einen Zubehörstecker. Vor dem Anschließen am Wandler 5,0 V einstellen.
4. Alles in Schrumpfschlauch oder ein kleines Gehäuse packen und weg von Krümmer und Lenkkopf verlegen.

Bitte sauber arbeiten: Am Tank sind Benzindämpfe. Löten nur ausgebaut und mit Abstand zum Tank, am Motorrad nur stecken oder klemmen.

## Firmware aufspielen

1. Arduino IDE installieren. Boardpaket **esp32** (Espressif, Version 3.x) und Bibliothek **PubSubClient** (Nick O'Leary) hinzufügen.
2. `tank-esp32.ino` öffnen. Board: *ESP32C3 Dev Module*, *USB CDC On Boot: Enabled*. Hochladen.
3. Der ESP32 öffnet das WLAN **T7-Tank-xxxx** (Passwort `t7tank700`). Mit dem iPhone verbinden und **http://192.168.4.1** öffnen.

## Einrichten (auf der Seite 192.168.4.1)

- **Hotspot:** Am iPhone *Einstellungen → Persönlicher Hotspot* einschalten und **„Maximale Kompatibilität“** aktivieren. Der ESP32 kann nur 2,4 GHz. Name und Passwort auf der Seite eintragen. Danach verbindet er sich bei jedem Start von selbst.
- **Kopplung:** Den 8-stelligen Code von der Seite in T7 Nav unter *Tools → Tankanzeige → Tank-Code eingeben* eintragen. Ab dann steht im Kopf der App „⛽ 9,4 l“. Ab der Reserve wird die Anzeige gelb, unter 2 l rot.

## Kalibrieren (einmal, an der Tankstelle, ca. 10 Minuten)

1. Fahren, bis die Reserve blinkt. Das Motorrad gerade hinstellen.
2. Auf der Seite **„Start“** tippen.
3. In Schritten von etwa 2 Litern tanken. Nach jedem Schritt 20 Sekunden warten, den Literstand der Zapfsäule eintragen (der Zähler läuft einfach weiter) und **„Punkt speichern“** tippen.
4. Bis zur Unterkante des Einfüllstutzens füllen, den Endstand eintragen und **„Tank voll“** tippen.

Der ESP32 rechnet dann zurück: voll = 16 l, und jeder Punkt davor entsprechend weniger. So entsteht eine Kurve mit etwa 7 Punkten. Die Nichtlinearität des Tanks, die die Serienbalken so ungenau macht, ist damit ausgeglichen.

## Was man wissen sollte

- **Nicht getestet am Motorrad.** Firmware und Schaltung sind nach Datenblatt entworfen. Kompiliert und am Motorrad ausprobiert wurde die Firmware noch nicht. Die App-Seite ist im Browser getestet (`node tests/tank.js`).
- **Hotspot muss an sein.** Ohne Hotspot zeigt die App den letzten Stand mit Alter („vor 5 min“). Der Datenverbrauch liegt bei wenigen KB pro Stunde.
- **Öffentliche Server.** Die Werte laufen unverschlüsselt über broker.emqx.io und broker.hivemq.com, dieselben Server wie bei der Gruppenfahrt. Übertragen wird nur der Füllstand unter dem zufälligen Code, kein Standort.
- **Genauigkeit.** Im Stand nach der Kalibrierung etwa ±0,5 l (Schätzung). Beim Fahren schwappt der Sprit, deshalb mittelt der ESP32 über ca. 40 Sekunden. In steilem Gelände kann die Anzeige kurz danebenliegen.
- Die Reichweite in der Tools-Karte rechnet mit dem Verbrauch aus dem Fahrprofil der App. Die km-basierte „Reichweite“ der App selbst ist davon getrennt und läuft wie bisher weiter.
