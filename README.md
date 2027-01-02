# Berlin fährt! 🚆

Ein einfaches Spiel für Kinder: Verkehrsmittel aussuchen, Linie wählen und
dann Station für Station mit den Pfeiltasten durch Berlin fahren.

Enthalten sind alle S-Bahn-, U-Bahn-, Straßenbahn- und Buslinien von BVG und
S-Bahn Berlin, alle BVG-Fähren sowie alle Regional- und ICE-Züge, die durch
Berlin fahren (16 S-Bahn-, 9 U-Bahn-, 22 Tram-, 207 Bus-, 24 Regional-,
8 ICE- und 6 Fährlinien). Als eigene Kategorie kommen 786 Buslinien in ganz
Brandenburg dazu.
Dazu kommen 33 Flüge vom Flughafen BER in die ganze Welt und 7 Kreuzfahrten
ab Hamburg, Kiel und Warnemünde. Das Programm läuft komplett **offline**.

## Browser-Version (ohne Installation)

Im Ordner `web/` liegt dasselbe Spiel für den Browser, mit allen Funktionen.
Es braucht kein Python und keinen Server:

- **`web/berlin-faehrt.html`**: alles in einer einzigen Datei (gut 3,5 MB).
  Per Doppelklick öffnen, fertig. Diese Datei kann man auch einfach per Mail
  oder USB-Stick weitergeben.
- **`web/index.html`**: dieselbe Version, aufgeteilt in mehrere Dateien
  (`app.js`, `data.js`, `sounds.js`), falls du am Code etwas ändern
  möchtest.

Getestet mit Chromium; Safari, Firefox und Edge sollten genauso gehen.

Am Tablet oder Handy geht alles per Finger: **Antippen** wählt aus, **Wischen**
scrollt durch die Linien (mit Schwung) und durch die Umsteige-Auswahl. Beim
Fahren fährt man mit Wischen nach oben Station für Station weiter, mit Wischen
nach unten zurück. Ausgewählt wird erst beim Loslassen und nur, wenn der Finger
nicht gewischt hat.

Unterschiede zur Python-Version:
- Die Ansage nutzt die Sprachausgabe des Browsers. Ist keine deutsche
  Stimme installiert, liest der Browser mit einer anderen Stimme vor.
- Startbahnhof und Ankreuzfeld speichert der Browser (localStorage). Sie
  gelten also nur für diesen Browser und gehen verloren, wenn man dort die
  Websitedaten löscht.
- Vollbild gibt es mit der Vollbild-Taste des Browsers (meist `F11`, am Mac
  `Ctrl` + `Cmd` + `F`).

Nach einem Neubau der Daten oder Töne wird die Browser-Version so
aktualisiert:

```sh
python3 tools/build_web.py
```

## So wird gespielt

| Bildschirm | Bedienung |
|---|---|
| **1. Verkehrsmittel** – S-Bahn, U-Bahn, Straßenbahn, Bus, Bus Brandenburg, Regionalbahn, ICE, Fähre, Flugzeug, Kreuzfahrt, Rakete oder U-Boot, darunter „Starte in …“, „Fahrt nach …“, „Nach Hause von …“ und „Suchen“ | Pfeiltasten + Enter, oder anklicken (Tasten 1–9 und 0 gehen für die ersten zehn auch). Einfach einen Buchstaben tippen öffnet die Suche, `?` zeigt die Tastenbelegung |
| **2. Linie** – Linienschild (z. B. U8, M77) mit Start- und Endhaltestelle | Pfeiltasten + Enter, oder anklicken. Liniennummer tippen (z. B. `100`) springt direkt dahin |
| **3. Fahren** – Stationsliste mit allen Umsteigemöglichkeiten und Netzplan | ↓/→ nächste Station, ↑/← zurück, `T` oder Knopf „Türen“: Türgeräusch, `V` oder Knopf „Ansage“: Station ansagen, `U`: umsteigen, `R` oder Knopf: andere Richtung, `F`: Cockpit-Ansicht, `Ö`: Türen auf und zu (Blick in den Innenraum), an der Endhaltestelle `B`: Betriebshof (Bus, Tram) bzw. Bootshaus (Fähre) oder `A`: Abstellgleis (Bahnen), dort `W`: Waschanlage, `E`: Linie endet hier |

**Fahrzeiten:** In der Stationsliste steht zwischen zwei Stationen klein
neben der Strecke, wie viele Minuten die Fahrt laut Fahrplan dauert. Bei
„< 1 Min.“ sind es weniger als eine Minute. Die Fahrzeit zur nächsten
Station steht auch auf der Infotafel bei „Nächster Halt“ und im Cockpit in
der Anzeige oben. Die Zahlen sind die offiziellen Fahrzeiten aus dem
aktuellen Soll-Fahrplan (siehe [Woher kommen die Daten?](#woher-kommen-die-daten)).

**Hilfe:** Der lila Knopf **„?“** oben rechts im Hauptmenü (oder die Taste
`?` bzw. `F1`) zeigt die Tastenbelegung auf einen Blick: Hauptmenü, Fahren,
„Fahrt nach …“, Endstation, Flugzeug und Schiff. `Esc`, Enter oder „Zurück“
schließt sie wieder.

`Esc` oder der Knopf „Zurück“ führt immer einen Schritt zurück. `F11`
schaltet auf Vollbild. Auf der Ringbahn (S41/S42) kann man endlos im Kreis
fahren.

## Türen auf (Taste `Ö`)

Steht das Fahrzeug an einer Station, öffnet `Ö` die Türen (oder der
türkisfarbene Knopf „Ö“, im Cockpit „Türen auf“). Die Sicht dreht sich dann
zur Seite in den **Innenraum**: Sitze, Haltestangen, Griffe an der Decke und
die Türen, die zur Seite gleiten. Draußen sieht man den Bahnsteig mit dem
Stationsschild, im U-Bahnhof die gekachelte Wand, bei Bus und Tram die
Straße mit dem „H“-Schild, bei der Fähre den Anleger aus Holzbohlen, das
Wasser und das andere Ufer.

Dann **steigen Menschen ein und aus**: Einige Fahrgäste stehen auf und
gehen hinaus, neue kommen vom Bahnsteig herein und setzen sich auf einen
freien Platz oder halten sich an der Stange fest. Die Fahrgäste fahren mit:
An der nächsten Station sitzen noch dieselben Leute im Wagen. An belebten
Umsteigebahnhöfen steigen mehr Leute ein, an der Endstation steigen alle
aus. Oben steht, wie viele Fahrgäste gerade an Bord sind.

Ein zweites `Ö` schließt die Türen, mit dem Türsignal des Verkehrsmittels.
Bei der Fähre tutet stattdessen das Schiffshorn. Danach dreht sich die Sicht
zurück und es kann weitergehen. Solange die
Türen offen sind, fährt das Fahrzeug nicht los, und solange noch jemand ein-
oder aussteigt, bleiben sie offen. Auf Tastaturen ohne Ö geht auch `O`.

**Im Flugzeug** gibt es keinen Innenraum. Dort öffnet `Ö` am Boden die Tür
neben der Treppe, die Kamera fährt näher heran, und die Fluggäste steigen
über die Treppe vom Rollfeld ein (am Start) bzw. aus (nach der Landung).
Abfliegen geht erst wieder, wenn die Tür zu ist.

## Betriebshof und Abstellgleis

An einer Endhaltestelle (am Anfang oder Ende der Linie) fahren **Bus und
Straßenbahn mit `B` auf den Betriebshof**, **die Fähre mit `B` ins
Bootshaus**, **S-Bahn, U-Bahn, Regionalbahn und ICE mit `A` aufs
Abstellgleis**. Dafür gibt es auch einen lila Knopf. In der Stationsliste
erscheint hinter der Endstation eine eigene Zeile, im Cockpit sieht man:
- beim Abstellgleis den rot-weißen Prellbock und daneben abgestellte Züge
  (bei der U-Bahn das Tunnelende),
- beim Betriebshof eine Halle mit offenen Toren und wartenden Fahrzeugen,
- beim Bootshaus eine Holzhalle über dem Wasser mit offenem Tor.

Dort ist Pause: Weiterfahren, Umsteigen und Richtung wechseln gehen nicht.
Ein erneuter Druck auf `B` bzw. `A` führt zurück auf die Strecke, und zwar
gewendet, wie im echten Betrieb: Man fährt wieder an derselben
Endhaltestelle ein, jetzt in Gegenrichtung. Drückt man die falsche Taste,
mitten auf der Strecke oder auf der Ringbahn, gibt es einen Hinweis.

### Waschanlage (Taste `W`)

Steht das Fahrzeug auf dem Betriebshof, im Bootshaus oder auf dem Abstellgleis, fährt es mit `W`
(oder dem blauen Knopf „Waschanlage“ im Cockpit bzw. der unteren Hälfte der
Leuchtanzeige) einmal durch die Waschanlage. Im Cockpit sieht man das Tor
mit dem Schild „Waschanlage“, dann Wasserbogen, drehende Bürsten, Schaum und
Tropfen auf der Scheibe, Abspülen und zum Schluss Trocknen mit dem
Scheibenwischer. Die Anzeige oben sagt den jeweiligen Schritt an. In der
normalen Ansicht steigen Seifenblasen auf. Nach etwa 10 Sekunden heißt es
„Blitzblank!“, und das Fahrzeug steht wieder auf dem Betriebshof bzw.
Abstellgleis. Während der Wäsche kann man nicht losfahren. Mitten auf der
Strecke gibt `W` nur einen Hinweis.

### Eigene Endstation (Taste `E`)

Mit `E` endet die Linie an der Station, an der man gerade steht. Die Anzeige
zeigt dann „nach …“ mit dieser Station, und man kann wie an einer echten
Endhaltestelle mit `A`/`B` aufs Abstellgleis bzw. auf den Betriebshof fahren
und gewendet zurückkommen. Ein zweites `E` lässt die Linie wieder bis zur
echten Endstation fahren, in der Richtung, in der man gerade unterwegs ist.
Das gilt nur für die aktuelle Fahrt und wird nicht gespeichert. Wählt man
die Linie neu aus, fährt sie wieder ganz.

## Fahrzeit wie in echt

Normalerweise geht es schnell: Im Cockpit dauert eine Station gut
1,5 Sekunden. Mit dem **Ankreuzfeld „Fahrzeit wie in echt“** unten im
Hauptmenü (oder beim Fahren mit Taste **`Z`**) dauert jede Fahrt zwischen
zwei Stationen **so lange wie im Fahrplan**: 2 Minuten bei der S-Bahn sind
2 Minuten, und von Berlin nach Hamburg ist man mit dem ICE fast zwei Stunden
unterwegs. Steht im Fahrplan „< 1 Min.“, dauert es eine halbe Minute. Fehlt
die Fahrzeit, wird sie geschätzt (2 Minuten, Regionalbahn 6, ICE 30).

- Das Fahrzeug fährt an, rollt und bremst vor der nächsten Station. Fährt man
  mehrere Stationen weit, hält es an jeder.
- Im Cockpit ist die **Strecke entsprechend lang**: Zwischen zwei Stationen
  liegt so viel Strecke, wie das Fahrzeug in der Fahrzeit mit dem Tempo am
  Tacho schafft, z. B. gut 2 km bei der S-Bahn mit 2 Minuten oder 25 km beim
  ICE mit 8 Minuten. Die Landschaft zieht also genau so schnell vorbei, wie
  der Tacho anzeigt, und der nächste Bahnsteig taucht erst kurz vor der
  Ankunft auf.
- In der Infotafel steht statt „Du bist hier“ **„Unterwegs nach …“** mit
  einem Countdown („noch 1:23“), im Cockpit oben „Nächster Halt: … · noch
  1:23“.
- Die Einstellung wird gespeichert. Taste `Z` schaltet jederzeit zurück auf
  schnell, auch mitten in der Fahrt.
- Flugzeug und Kreuzfahrt haben ihren eigenen Ablauf und bleiben, wie sie
  sind.

## Cockpit-Ansicht

Beim Fahren schaltet `F` in den Führerstand (oder per Knopf „F Normale
Ansicht“ zurück). Man blickt nach vorn auf die Strecke, in einfachem 3D:

- **S-Bahn, Regionalbahn, ICE:** Schotter, Schwellen und Schienen, ein
  Nachbargleis, Bäume und Hügel. Regio und ICE haben eine Oberleitung, die
  Berliner S-Bahn eine Stromschiene.
- **U-Bahn:** im Tunnel mit vorbeiziehenden Lampen, an den Stationen helle,
  gekachelte Bahnhofshallen.
- **Straßenbahn:** auf der Straße zwischen Häusern, mit eingelassenen
  Schienen und Oberleitung.
- **Bus:** Straße mit Mittellinie, Gehweg, Bäumen und Häusern.
- **Bus Brandenburg:** Landstraße mit Leitpfosten, dazu Alleen,
  Rapsfelder, Wiesen und Äcker, Kiefernwald und Windräder am Horizont (siehe
  [Bus Brandenburg](#bus-brandenburg)).
- **Fähre:** über den Bug aufs Wasser, mit Wellen, Ufern voller Bäume und
  Schilf, roten und grünen Fahrwassertonnen und an jeder Station einem
  Anleger mit Wartehäuschen und „H“-Schild.

**Kurven:** Biegt die Linie im Liniennetz ab, fährt man auch im Cockpit eine
Kurve. Gleise, Straße, Bahnsteige, Tunnel, Häuser, Bäume und Oberleitung
biegen sich mit. Die Richtung kommt aus den echten Koordinaten der
Haltestellen. Weil zwischen zwei Stationen in der Szene nur 60 m liegen, sind
die Kurven etwas sanfter als in Wirklichkeit, sonst wäre jede Ecke eine
Haarnadel.

**Bergauf und bergab:** Die Strecke geht auch sanft auf und ab, mit Kuppen,
hinter denen die Straße verschwindet, und Senken. Höhenangaben gibt es in den
Fahrplandaten nicht, deshalb hat jede Haltestelle eine feste, ausgedachte
Höhe: Sie ist bei jeder Fahrt und auf jeder Linie gleich. In der Stadt geht es
nur leicht hinauf und hinunter, mit dem Bus in Brandenburg und mit Regio und
ICE etwas mehr. Auf dem Wasser bleibt die Fähre natürlich eben.

**Tunnel, ebenerdig oder auf dem Viadukt:** Bei den Bahnen liegt jeder
Bahnhof auf der richtigen Ebene, dazwischen gibt es Tunnelportale und Rampen.
Beispiele:
- Die U1/U3 fährt von Warschauer Straße bis Gleisdreieck oben auf dem
  Kreuzberger Viadukt und taucht dann in den Tunnel ab.
- Die U5 fährt bis Biesdorf-Süd draußen, ab Tierpark im Tunnel.
- Die U3 fährt durch Dahlem im offenen Einschnitt, die U2 am Olympia-Stadion
  draußen und an der Schönhauser Allee oben.
- Die S-Bahn fährt auf der Stadtbahn (Charlottenburg bis Ostbahnhof) auf dem
  Viadukt, über der Stadt.
- Die Nord-Süd-S-Bahn (Nordbahnhof bis Anhalter Bahnhof) und der Flughafen BER
  liegen unter der Erde.
- Am Hauptbahnhof halten Stadtbahn-Linien oben, Nord-Süd-Linien (z. B. ICE 11,
  S15) unten; an der Friedrichstraße genauso.

Offene Daten zur Höhenlage gibt es nicht. Die Zuordnung steht als Tabelle im
Programm (`U_ELEVATED`, `U_GROUND`, `RAIL_TUNNEL`, `STADTBAHN` in
`bahnfahren.py` und `web/app.js`). Alle übrigen Bahnhöfe gelten als
ebenerdig, bei der U-Bahn als unterirdisch.

An jeder Station steht ein Bahnsteig (bzw. eine Haltestelle mit gelbem
„H“-Schild) mit dem Namensschild, das beim Heranfahren größer wird. Das
Fahrzeug fährt sanft an, rollt und bremst vor der Station; eine Station
dauert gut 1,5 Sekunden.

Alles andere ist ins Cockpit eingebaut:
- oben die **Zielanzeige** in Leuchtschrift mit Linie, Ziel, nächstem Halt
  und den Durchsagen,
- unten auf dem Armaturenbrett ein **Bildschirm mit dem Netzplan**, der
  **Tacho** (bis zur Höchstgeschwindigkeit des Verkehrsmittels, beim ICE
  300 km/h), die **Stationsanzeige** mit Umsteigelinien (antippen springt zur
  Station) und **echte runde Knöpfe** für Zurück, Weiter, Umsteigen (leuchtet,
  wenn man umsteigen kann), Türen, Ansage und Richtung,
- oben rechts im Fenster der **Wetter-Knopf** (Taste `G`).

Alle Tasten funktionieren genauso wie in der normalen Ansicht. Die gewählte
Ansicht bleibt beim Umsteigen erhalten.

### Wetter, Weihnachten und Silvester

Bei jeder Fahrt wird das **Wetter** ausgelost:
- meist ist es klar,
- manchmal **regnet** es: grauer Himmel, Regenstreifen vor der Scheibe, und
  der **Scheibenwischer** wischt hin und her,
- bei **Gewitter** ist der Himmel dunkel, es regnet stärker, und ab und zu
  zuckt ein **Blitz**,
- bei **Schnee** fallen Flocken, im Fahren schneller.

Das Wetter passt zur Jahreszeit: Schnee nur von November bis März (im
Winter oft), Gewitter vor allem im Sommer. Im Tunnel bleibt es trocken.

**Wettertaste `G`:** Sie schaltet sofort auf ein zufälliges anderes
Wetter: **Sonnenschein** (mit Sonne am Himmel), **Regen**, **Gewitter**,
**Schnee** oder einen **Regenbogen**. Oben rechts im Fenster zeigt ein Knopf
das aktuelle Wetter mit Symbol, z. B. „G Regen“. Antippen wechselt das Wetter
ebenso. Die Anzeige an der Decke meldet „Wetter: Schnee“. In der normalen
Ansicht geht die Taste auch; zu sehen ist das Wetter aber nur im Cockpit.
Auch beim **Flugzeug** gibt es Wetter (siehe dort).

**Vom 20. bis 27. Dezember** fliegt ab und zu der **Weihnachtsmann** mit
seinem Rentierschlitten (Rudolph mit roter Nase vorneweg) über den Himmel,
und beim Einsteigen heißt es „Frohe Weihnachten!“. **Vom 30. Dezember bis
1. Januar** gibt es bei jeder Fahrt einen Abendhimmel mit Sternen und
**Feuerwerk**: Raketen steigen auf und zerplatzen in bunte Sterne. Dazu
heißt es „Guten Rutsch!“ bzw. „Frohes neues Jahr!“.

## Bus Brandenburg

Eine eigene Kategorie, getrennt von den Berliner Bussen: alle Buslinien in
Brandenburg (786 Linien). Weil das so viele sind, wählt man zuerst den
**Landkreis bzw. die kreisfreie Stadt**, erkennbar am Autokennzeichen
(z. B. BAR Barnim, MOL Märkisch-Oderland, P Potsdam, CB Cottbus, UM
Uckermark), und dann die Linie. Tippen geht auch: `U`, `M` springt zur
Uckermark. Die Linienschilder haben die Farbe ihres Landkreises, der Bus ist
weiß-rot wie die Landesfarben.

Die Linie gehört zu dem Landkreis, in dem sie die meisten Halte hat. Fährt
eine Linie über die Grenze, z. B. von Potsdam-Mittelmark nach Berlin, steht
sie trotzdem nur einmal in der Liste.

Alles andere geht wie beim Berliner Bus: Netzplan, Fahrzeiten, Umsteigen,
Türen, Ansage, Betriebshof mit Waschanlage, eigene Endstation. Im Cockpit
geht es über die **Landstraße**: Mal fährt der Bus durch eine Allee, mal
zwischen Raps- und Getreidefeldern, mal durch Kiefernwald, und am Horizont
drehen sich Windräder. An den Haltestellen steht ein Dorf mit Wartehäuschen,
manchmal auch eine Feldsteinkirche. Liegen die Haltestellen dicht beieinander
(weniger als 3 Minuten Fahrzeit), fährt der Bus durch eine längere
Häuserzeile wie in einer Kleinstadt. Der Tacho geht bis 80 km/h.

Umsteigen geht an jedem Bahnhof in Brandenburg, z. B. vom RE1 in Frankfurt
(Oder) in die Stadtbusse. Beim „Umsteigen getrennt“ gehört der Bus in
Brandenburg deshalb zu beiden Gruppen, wie die Fähre.

## Regionalbahn

Alle Regionalzüge (RE, RB, FEX), deren Strecke durch Berlin führt, z. B. der
RE1 von Frankfurt (Oder) über Alexanderplatz und Hauptbahnhof bis Magdeburg.
Sie haben alle Funktionen der anderen Verkehrsmittel: Netzplan (auf die
Strecke gezoomt), Umsteigen, Türsignal und Ansage. Die Linienschilder sind
rot auf weiß wie an den Bahnhöfen, der Zug ist ein roter Doppelstockwagen.

## ICE

Die ICE-Linien, die durch Berlin fahren: ICE 10 (nach Köln), 11 (nach
München über Frankfurt und Stuttgart), 12 (nach Basel), 13 (nach Frankfurt
Flughafen), 15 (nach Frankfurt), 18, 28 und 29 (Hamburg bzw. Berlin nach
München über Nürnberg). Der ICE ist weiß mit rotem Streifen und spitzer Nase,
die Linienschilder sind rot. Beim Türsignal gibt es zuerst den Dreiklang-Gong
vom Bahnsteig. Der Netzplan zeigt ganz Deutschland.

**Wichtig:** Die Laufwege der ICE-Linien sind **von Hand nach dem
DB-Liniennetz zusammengestellt**, in
`data/ice_lines.json`. Gezeigt wird je Linie der typische Laufweg mit den
wichtigsten Halten; einzelne Züge fahren anders (Flügelzüge, Sprinter,
Umleitungen). Die Koordinaten der Bahnhöfe stammen aus dem
DB-Stationsverzeichnis. Die Datei kannst du selbst korrigieren oder ergänzen
und danach `python3 tools/build_data.py` ausführen.

**Ankreuzfeld „Zeige ICE-Umstiege“** (unten links im Hauptmenü,
standardmäßig angehakt): Ohne Haken werden ICE-Linien nie als Umstieg
gezeigt, angeboten oder angesagt. Mit Haken gehört der ICE beim „Umsteigen
getrennt“ zur Gruppe von S-Bahn, U-Bahn und Regionalbahn.

## Fähre

Die sechs Fährlinien der BVG, alle mit allen Funktionen der anderen
Verkehrsmittel (Netzplan, Fahrzeiten, Umsteigen, Cockpit, Türen auf,
Ansage, Bootshaus mit Waschanlage, eigene Endstation):

| Linie | Strecke | Fahrzeit |
|---|---|---|
| F10 | Alt-Kladow – S Wannsee, quer über den Wannsee | 20 Min. |
| F11 | Baumschulenstraße – Wilhelmstrand, über die Spree | 2 Min. |
| F12 | Wassersportallee – Müggelbergallee, über die Dahme in Grünau | 2 Min. |
| F21 | Zum Seeblick – Krampenburg, über den Seddinsee | 7 Min. |
| F23 | Kruggasse – Neu Helgoland – Müggelhort – Müggelwerderweg, auf der Müggelspree | 25 Min. |
| F24 | Kruggasse – Spreewiesen (Ruderfähre in Rahnsdorf, nur im Sommer) | 5 Min. |

Die Fähre ist gelb mit weißem Aufbau und blauem Streifen, die Linienschilder
sind blau. Statt „Zurückbleiben, bitte!“ heißt es „Leinen los!“, und mit `T`
läutet die Schiffsglocke, dann tutet das Schiffshorn. Der Tacho geht bis
25 km/h. Der Netzplan zoomt auf die Linie und zeigt zur Orientierung das
S-Bahn-Netz, denn die Fähren liegen weit auseinander am Stadtrand.

Mit der S-Bahn kommt man gut zur Fähre: An **S Wannsee** kann man mit `U`
in die F10 nach Kladow umsteigen. Deshalb gehört die Fähre beim „Umsteigen
getrennt“ zu beiden Gruppen (siehe [Umsteigen](#umsteigen)).

## Flugzeug

Vom Flughafen BER geht es zu 33 bekannten Zielen auf allen Kontinenten:

| Ziel | Wahrzeichen |
|---|---|
| Palma de Mallorca (PMI) | Kathedrale La Seu am Meer, Palmen |
| Kreta (HER) | Palast von Knossos mit roten Säulen und Stierfresko, Windmühle, Olivenbäume |
| Barcelona (BCN) | Sagrada Família, Strand |
| Teneriffa (TFS) | Vulkan Teide, Drachenbaum, schwarzer Lavastrand |
| Lissabon (LIS) | Torre de Belém im Wasser, gelbe Straßenbahn, bunte Häuser am Hang |
| Paris (CDG) | Eiffelturm |
| Amsterdam (AMS) | Grachtenhäuser, Windmühle, Tulpenfeld |
| London (LHR) | Big Ben, Parlament, London Eye, roter Doppeldeckerbus |
| Edinburgh (EDI) | Burg auf dem Vulkanfelsen, schottische Fahne, Altstadthäuser |
| Kopenhagen (CPH) | Bunte Häuser in Nyhavn, Segelboote, kleine Meerjungfrau |
| Stockholm (ARN) | Rathaus mit den drei goldenen Kronen, Häuser der Altstadt, Ausflugsdampfer |
| Zürich (ZRH) | Grossmünster und Fraumünster, Zürichsee mit Schwänen, Alpen |
| Wien (VIE) | Stephansdom mit buntem Ziegeldach, Riesenrad im Prater |
| Budapest (BUD) | Parlament mit roter Kuppel an der Donau, Burgberg |
| Venedig (VCE) | Campanile, Dogenpalast, Gondel mit Gondoliere |
| Rom (FCO) | Kolosseum, Zypressen und Pinien |
| Athen (ATH) | Akropolis mit dem Parthenon |
| Istanbul (IST) | Moschee mit Kuppeln und Minaretten am Bosporus |
| Reykjavík (KEF) | Hallgrímskirkja, rauchender Vulkan, bunte Häuser |
| Rovaniemi (RVN) | Haus des Weihnachtsmanns, Rentierschlitten, Polarlichter bei Nacht |
| Kairo (CAI) | Pyramiden von Gizeh, Sphinx, Kamel |
| Nairobi (NBO) | Savanne mit Giraffen, Elefant, Zebras, Akazien |
| Kapstadt (CPT) | Tafelberg, Leuchtturm, Pinguine |
| Dubai (DXB) | Burj Khalifa, Burj al Arab, Wüste |
| Delhi (DEL) | Taj Mahal, Elefant |
| Bangkok (BKK) | Tempel Wat Arun, Tuk-Tuk |
| New York (JFK) | Freiheitsstatue, Skyline mit Empire State Building |
| San Francisco (SFO) | Golden Gate Bridge im Nebel |
| Cancún (CUN) | Maya-Pyramide, Dschungel, türkises Meer |
| Tokio (HND) | Fuji, Pagode, Kirschblüten |
| Peking (PEK) | Chinesische Mauer |
| Sydney (SYD) | Opernhaus, Harbour Bridge |
| Rio de Janeiro (GIG) | Zuckerhut mit Seilbahn, Christusstatue |

So läuft ein Flug:

1. **Boarding** am BER: Das Flugzeug steht mit Treppe an der Startbahn, im
   Hintergrund Fernsehturm und Brandenburger Tor.
2. **Start** mit `▼`, Leertaste oder dem Knopf „Abflug!“: Die Triebwerke
   heulen auf, das Flugzeug rollt an, hebt die Nase und steigt durch die
   Wolkendecke.
3. **Reiseflug** über den Wolken, mit Höhe und Tempo oben links und
   Kondensstreifen. Auf langen Flügen (ab 8 Stunden) wird es unterwegs Nacht
   mit Mond und Sternen. `▼` fliegt schneller.
4. **Landung**: Das Flugzeug sinkt, das Wahrzeichen des Ziels kommt in Sicht,
   das Fahrwerk fährt aus, dann setzt es auf und bremst.
5. **Angekommen**: Gruß in der Landessprache (z. B. „¡Hola!“, „Grüezi!“, „Konnichiwa!“)
   und etwas Wissenswertes zum Ort, auch zum Vorlesen.

Rechts zeigt eine **Weltkarte** die Route auf dem kürzesten Weg über die
Erdkugel, deshalb fliegt man nach New York im Bogen über den Norden. Das
kleine Flugzeug wandert mit. Dazu stehen Land, Entfernung und die ungefähre
echte Flugzeit da. Die Flüge im Spiel dauern nur 25 bis 40 Sekunden.

| Taste | Knopf | |
|---|---|---|
| `▼` / Leertaste | ▼ bzw. ▶▶ | abfliegen, im Reiseflug schneller fliegen |
| `T` | Ding | „Ding-Dong“ wie in der Kabine, „Bitte anschnallen!“ |
| `V` | Ansage | Ansage des Kapitäns, z. B. „Noch etwa 2 Stunden bis Tokio“ |
| `R` | R / großer Knopf | nach der Landung zurückfliegen (bzw. noch einmal hin) |
| `U` | U | am BER am Boden: in S-Bahn, Regionalbahn oder Bus umsteigen |
| `Ö` | Ö | am Boden: Tür auf, Fluggäste steigen über die Treppe ein bzw. aus |
| `H` | H | am Boden: in den Hangar rollen und wieder hinaus |
| `W` | W | im Hangar: durch die Flugzeug-Waschanlage |

### Wetter beim Fliegen

Jeder Flughafen hat sein eigenes **Wetter**, passend zur Jahreszeit (in warmen
Ländern schneit es nicht). Oben rechts zeigt ein Knopf das Wetter, Taste `G`
wechselt es: am Gate und beim Start für den Abflughafen, ab dem Reiseflug für
das Ziel („zu sehen bei der Landung“).

- **Regen, Gewitter, Schnee** gibt es nur **unter den Wolken**: Der Himmel ist
  grau, die Wolkendecke dunkel. Beim Steigflug geht es durch die Wolken – und
  darüber heißt es „Über den Wolken scheint immer die Sonne!“.
- Bei **Gewitter** blitzt es, und in den Wolken gibt es **Turbulenzen**: Das
  Flugzeug wackelt, und der Kapitän bittet, angeschnallt zu bleiben.
- **Sonnenschein** und **Regenbogen** sieht man am Flughafen.
- Die Ansagen verraten das Wetter am Ziel („In Palma de Mallorca regnet es.“),
  und bei der Ankunft heißt es z. B. „Es regnet – Regenschirm nicht vergessen!“.

### Wetter bei der Kreuzfahrt

Auch jeder **Hafen** hat sein Wetter, passend zur Jahreszeit. Knopf und Taste
`G` funktionieren wie beim Flugzeug: im Hafen gilt das Wetter dort, ab der
Hälfte der Seefahrt das am Ziel. Über dem Meer regnet, schneit und blitzt es,
der Himmel und das Wasser werden grau. Bei **Gewitter** ist der Seegang
mindestens mäßig bis hoch, und der Kapitän bittet, sich gut festzuhalten. Bei
**Sonne** und **Regenbogen** strahlt der Himmel über dem Hafen. Beim Ablegen
verrät die Ansage das Wetter am Ziel, beim Einlaufen die Begrüßung.

### Hangar und Flugzeug-Waschanlage

Am Boden (vor dem Abflug oder nach der Landung) rollt das Flugzeug mit `H`
in einen großen **Hangar**: Die Halle schiebt sich ins Bild, das Flugzeug
rollt durch das offene Tor, und drinnen sieht man die hohe Halle mit
Dachbindern, Lampen, Fensterband und dem Schild „HANGAR BER“ (bzw. dem Code
des Zielflughafens). Ein zweites `H` rollt wieder hinaus.

Nach jedem Flug ist das Flugzeug schmutzig. Mit `W` startet im Hangar die
**Flugzeug-Waschanlage**. Die gibt es in Wirklichkeit nicht, sie ist für das
Spiel erfunden: Ein gelber Waschroboter mit freundlichem Gesicht fährt an
einer Schiene unter dem Dach entlang und hat oben und unten je eine runde,
sich drehende Bürste.

1. **Einschäumen:** Der Roboter fährt vom Heck zur Nase und sprüht Schaum.
2. **Bürsten:** Zurück zum Heck, die Bürsten drehen sich schnell, der Schmutz
   verschwindet.
3. **Abspülen:** Aus einem Rohr an der Decke regnet es, der Schaum wird weniger.
4. **Trocknen:** Zwei riesige Ventilatoren blasen Wind über das Flugzeug.
5. **Blitzblank!** Das Flugzeug glitzert.

Während der Wäsche kann man nicht hinausrollen. Im Hangar steigt niemand ein
oder aus, und abfliegen geht erst wieder draußen.

Die Flüge sind auch mit den anderen Verkehrsmitteln verbunden: Wer mit der
S-Bahn (S9, S85), dem FEX oder einem Regionalzug zum **Flughafen BER**
fährt, kann dort mit `U` in ein Flugzeug umsteigen. Nach dem Rückflug geht es
am BER mit `U` wieder in Bahn oder Bus. Die Flugzeiten sind ungefähre Werte;
nach Tokio, Peking, Kapstadt, Sydney und Rio gibt es vom BER in Wirklichkeit
keine Direktflüge, dort steigt man unterwegs um. Das gilt auch für Rovaniemi,
Nairobi, Delhi, Bangkok, San Francisco und Cancún. In Rovaniemi landet man
immer nachts, damit man die Polarlichter sieht.

### Seegang

Auf dem Wasser gibt es **zufälligen Seegang**: Für jeden Abschnitt von Anleger
zu Anleger wird neu ausgelost, ob das Wasser **ruhig**, **leicht**, **mäßig**
oder **hoch** bewegt ist. Auf Havel, Wannsee und Müggelsee ist es meist ruhig,
selten gibt es richtig Wellen. Im Cockpit steht oben links „Seegang: …“. Man
sieht Wellenkämme, die auf das Boot zulaufen, bei hohem Seegang mit
Schaumkronen. Die Fahrwassertonnen tanzen auf den Wellen, und das Boot hebt
und senkt sich und nickt mit dem Bug. Auch im Stand am Anleger schaukelt es
weiter.

## Rakete

Mit der Rakete fliegt man vom Weltraumbahnhof zu den Planeten und Monden des
Sonnensystems: Mond, Mars, Phobos, Venus, Merkur, Jupiter, Io, Europa,
Ganymed, Saturn, Titan, Enceladus, Uranus, Neptun, Triton und Pluto.

Die Rakete ist einem Starship auf einem Super-Heavy-Booster nachempfunden:

- **Startrampe mit Fangturm:** Die Rakete steht auf dem Starttisch neben dem
  Gitterturm mit seinen zwei Greifarmen. Mit `Ö` steigen die Astronauten über
  den Zugangsarm ein.
- **Countdown und Start:** `▼` startet den Countdown („Fünf, vier, drei, zwei,
  eins – Zündung!“). Rauch quillt unter der Rampe hervor, die Rakete steigt
  durch die Wolken, der Himmel wird schwarz. Oben links stehen Höhe und Tempo.
- **Stufentrennung:** Hoch über der Erde zündet das Raumschiff (heiße
  Stufentrennung), der Booster dreht um.
- **Auffangen am Fangturm:** Der Booster fliegt mit brennenden Triebwerken
  zurück, die Greifarme schließen sich und fangen ihn auf.
- **Flug durchs All:** Die Erde wird kleiner, das Ziel größer, auf dem Weg zu
  den äußeren Planeten fliegt man durch den Asteroidengürtel. `▼` macht
  schneller.
- **Landung:** Mit Atmosphäre (Mars, Venus, Titan, Erde) kommt das Raumschiff
  glühend in Bauchlage herunter, richtet sich auf und landet auf den
  Triebwerken. Auf der Erde wird es beim Rückflug ebenfalls vom Fangturm
  aufgefangen. Gasplaneten haben keinen Boden: Dort schwenkt die Rakete in eine
  Umlaufbahn ein.

Am Ziel sieht jede Welt anders aus: Krater und die Erde am schwarzen Himmel
auf dem Mond, roter Boden, der Olympus Mons und Staubteufel auf dem Mars,
feuerspeiende Schwefelvulkane auf Io, Eis mit Rissen auf Europa,
Methanseen und Nieselregen auf Titan, Eisfontänen auf Enceladus, Eisberge auf
Pluto, der riesige Jupiter oder Saturn mit seinen Ringen am Himmel.

- `Ö`: Die Astronauten fahren mit dem Aufzug hinunter und hüpfen herum – je
  kleiner die Schwerkraft, desto höher. In der Umlaufbahn gibt es einen
  Weltraumspaziergang an der Leine. Nochmal `Ö` holt alle zurück.
- `V`: sagt nacheinander an, was das Ziel ausmacht (z. B. „Der Mars ist rot,
  weil sein Boden voller Rost ist.“), dazu Schwerkraft und Temperatur.
  Unterwegs gibt es die Entfernung zur Erde, die restliche Reisezeit und
  „Wusstest du schon?“.
- `R`: zurück zur Erde. Vom Mond, Mars usw. startet das Raumschiff allein
  (ohne Booster).
- `W`: Waschanlage am Weltraumbahnhof (nur auf der Erde). Eine große
  Putzkolonne rückt mit Bussen, Schaumwagen und Hebebühnen an, Reinigungskräfte
  seilen sich vom Fangturm ab. Die Rakete wird eingeschäumt, geschrubbt und
  abgespült, bis sie blitzeblank glänzt. Nach dem nächsten Start ist sie wieder
  voller Ruß.

Rechts zeigt eine kleine Karte des Sonnensystems den Weg; darunter stehen
Entfernung, Reisezeit mit heutigen Raketen, Schwerkraft und Temperatur. Die
Ziele stehen in `data/space.json`.

## U-Boot

Mit dem gelben Forschungs-U-Boot „U-Berlin“ geht es vom U-Boot-Hafen in Kiel
zu 23 Zielen unter Wasser:

- **Nah dran:** Ostsee-Wrack, Helgoland, Fjord (Orcas jagen Heringe), Nordpol
  (unter dem Eis), Belugas in Kanada
- **Warm und bunt:** versunkene Römerstadt Baiae (Säulen, Amphoren, Kraken,
  Seepferdchen), Rotes Meer (Rotfeuerfisch), Kelpwald, Korallenriff,
  Malediven (Walhai und Mantarochen), Galápagos, Hawaii (glühende Lava fließt
  ins Meer), Sargassosee (hier werden die Aale geboren – auch die aus der
  Spree), Sardine Run (riesiger Fischschwarm, Basstölpel stürzen ins Wasser)
- **Riesen und Abenteuer:** Blauwale (fast so lang wie das ganze Bild),
  Antarktis, Great Blue Hole (Tropfsteine unter Wasser), **Atlantis** (die
  sagenhafte versunkene Insel mit goldenem Tempel und leuchtenden Kristallen –
  eine Legende!)
- **Tiefsee:** Pottwale, Tiefsee, Schwarze Raucher, Titanic und Marianengraben

- **Im Hafen:** Mit `Ö` klettert die Mannschaft über den Steg in den Turm.
  `▼` taucht ab: „Luken dicht! Fluten!“ – die Tanks füllen sich, es blubbert,
  und das U-Boot verlässt den Hafen.
- **Tauchfahrt:** Unterwegs ziehen Fischschwärme, Quallen, Delfine, Haie, Wale
  und Riesenkalmare vorbei – oben im Meer andere Tiere als in der Tiefsee.
  Je tiefer, desto dunkler wird das Wasser; ab 300 Metern gehen die
  Scheinwerfer von selbst an. `▼` fährt schneller.
- **Am Ziel:** Jedes Ziel sieht anders aus – Korallen und Clownfische, Kelp
  mit Seeottern, Narwale unter dem Eis und oben ein Eisbär, Pinguine und ein
  Eisberg, rauchende Schlote mit Röhrenwürmern, das Wrack der Titanic oder die
  steilen Wände des Marianengrabens.
- `Ö`: Bis 60 Meter Tiefe schwimmen zwei Taucher durch die Taucherschleuse
  hinaus, tiefer fährt der Tauchroboter an seinem Kabel bis zum Meeresboden.
- `L`: Scheinwerfer an und aus. In der Tiefsee ist es ohne Licht stockdunkel –
  dann sieht man nur die Tiere, die selbst leuchten.
- `S`: Sonar. Es macht „Ping!“, und das Echo verrät, welches Tier in der Nähe ist.
- `V`: sagt an, was das Ziel ausmacht, wie stark das Wasser drückt und wie
  viele Berliner Fernsehtürme übereinander in die Tiefe passen würden.
- `R`: zurück nach Kiel – am Ende wird „angeblasen“, und das U-Boot taucht im
  Hafen auf.

Rechts zeigt ein Querschnitt, wie tief es unterwegs hinuntergeht. Ziele, Tiere
und Kulissen stehen in `data/sea.json` (die Tiere als Umrisse, die Python- und
Browser-Version gleichermaßen zeichnen).

## Kreuzfahrt

Große Kreuzfahrtschiffe fahren nicht durch Berlin, aber viele legen in
Deutschland ab. Im Spiel gibt es sieben Reisen ab **Hamburg**, **Kiel** und
**Warnemünde**:

| Schild | Reise | Häfen |
|---|---|---|
| Fjorde | Norwegens Fjorde | Hamburg – Stavanger – Geiranger – Bergen – Hamburg |
| Ostsee | Ostsee-Metropolen | Kiel – Kopenhagen – Stockholm – Helsinki – Tallinn – Kiel |
| Oslo | Oslo und Kopenhagen | Warnemünde – Oslo – Kopenhagen – Warnemünde |
| Städte | Metropolen Westeuropas | Hamburg – Amsterdam – London (Southampton) – Paris (Le Havre) – Hamburg |
| Atlantik | Über den Atlantik nach New York | Hamburg – London (Southampton) – New York |
| Süden | Von Hamburg ins Mittelmeer | Hamburg – Lissabon – Palma de Mallorca |
| Island | Island und zurück | Hamburg – Reykjavík – Hamburg |

Man fährt Hafen für Hafen, ähnlich wie beim Fliegen:

1. **Im Hafen** liegt das Schiff am Kai, dahinter das Wahrzeichen der Stadt,
   z. B. Elbphilharmonie, Containerbrücken und Michel in Hamburg, der
   Preikestolen bei Stavanger, die Sieben-Schwestern-Wasserfälle in
   Geiranger, Bryggen in Bergen, der Dom von Helsinki, die Stadtmauer von
   Tallinn, die Oper in Oslo, der Leuchtturm mit Strandkörben in Warnemünde
   oder das Marine-Ehrenmal in Kiel. Die übrigen Häfen haben dieselben
   Wahrzeichen wie die Flugziele.
2. **Ablegen** mit `▼`, Leertaste oder dem großen Knopf „Leinen los“: Das
   Schiffshorn tutet, das Schiff fährt an, der Hafen gleitet aus dem Bild.
3. **Auf hoher See** ziehen Wellen, Inseln und andere Schiffe vorbei,
   manchmal springen Delfine. Auf langen Strecken (ab 20 Stunden) wird es
   Nacht, dann leuchten die Fenster des Schiffs. `▼` fährt schneller.
4. **Einlaufen**: Der nächste Hafen kommt in Sicht, das Schiff legt an. Es
   gibt einen Gruß in der Landessprache und etwas Wissenswertes zum Vorlesen.

Rechts zeigt eine Karte die ganze Route mit allen Häfen; das kleine Schiff
fährt mit. Die Seewege sind von Hand eingezeichnet, damit das Schiff nicht
über Land fährt. Die Fahrzeit auf See ergibt sich aus der Länge der Route bei
etwa 17 Knoten (31 km/h); im Spiel dauert eine Strecke nur 15 bis 30 Sekunden.

| Taste | Knopf | |
|---|---|---|
| `▼` / Leertaste | ▼ bzw. ▶▶ | ablegen, auf See schneller fahren |
| `T` | T | Schiffshorn |
| `V` | Ansage | Ansage des Kapitäns, z. B. „Noch etwa 1 Tag und 2 Stunden bis Stockholm“ |
| `Ö` | Ö | im Hafen: Gangway ausfahren, Passagiere gehen an bzw. von Bord (Landgang) |
| `U` | U | im Hafen Hamburg: in die Bahn umsteigen |
| `R` | R / großer Knopf | am Ende der Reise noch einmal (bzw. zurück, z. B. von New York) |

**Mit dem ICE zum Schiff:** Die Schiffe in Hamburg legen am
Kreuzfahrtterminal Altona ab. Wer mit dem ICE 18 oder ICE 28 nach
**Hamburg-Altona** fährt, kann dort mit `U` auf ein Kreuzfahrtschiff
umsteigen, und im Hafen Hamburg geht es mit `U` zurück in den ICE.

Die Reisen sind Beispiele nach typischen Routen der Schiffe, die in
Deutschland ablegen, kein Fahrplan einer bestimmten Reederei.

**Seegang:** Bei jedem Ablegen wird der Seegang für die Etappe neu ausgelost:
ruhig, leicht, mäßig oder hoch. Auf dem Meer gibt es öfter Wellen als auf der
Fähre. Er steht in der Anzeige oben links („18 Knoten · 33 km/h · Seegang:
mäßig“) und wird beim Auslaufen angesagt. Je höher die See, desto größer die
Wellen und desto stärker hebt und senkt sich das Schiff und stampft mit dem
Bug. Bei hohem Seegang gibt es Schaumkronen, Gischt spritzt am Bug, und die
Durchsage heißt „Hoher Seegang! Bitte gut festhalten!“. Im Hafen ist das
Wasser glatt.

## Reisebus

Der **Reisebus** fährt vom **Berliner ZOB** (am Funkturm) zu 16 Reisezielen. Anders als der Linienbus hält er nicht an jeder Ecke: Er fährt stundenlang über die Autobahn, und **die Landschaft draußen ändert sich** je nach Gegend.

| Ziel | Land / Gegend | Strecke | Fahrt ca. |
|---|---|---|---|
| Spreewald | Kähne, Kanäle und Gurken | 100 km | 1½ Std. |
| Müritz | Seenland mit Segelbooten | 150 km | 2 Std. |
| Dresden | Frauenkirche an der Elbe | 190 km | 2½ Std. |
| Leipzig | Völkerschlachtdenkmal | 190 km | 2½ Std. |
| Usedom | Ostseeinsel mit Seebrücke | 220 km | 3½ Std. |
| Bastei | Sächsische Schweiz | 230 km | 3 Std. |
| Harz | Brocken und Fachwerk | 230 km | 3 Std. |
| Hamburg | Hafen und Elbphilharmonie | 290 km | 3½ Std. |
| Rügen | Kreidefelsen an der Ostsee | 300 km | 4 Std. |
| Prag | Tschechien | 350 km | 4½ Std. |
| Breslau | Polen | 350 km | 4½ Std. |
| Kopenhagen | Dänemark, mit der Fähre | 440 km | 7½ Std. |
| München | Bayern | 590 km | 7½ Std. |
| Amsterdam | Niederlande | 650 km | 8½ Std. |
| Wien | Österreich | 680 km | 9½ Std. |
| Neuschwanstein | Märchenschloss in den Alpen | 700 km | 9 Std. |

**Landschaften unterwegs:** Stadt, Kiefernwald, Felder mit Windrädern, Rapsfelder, Seenland, Ostseeküste mit Leuchtturm, Heide mit Schafen, Mittelgebirge mit Fachwerk und Burg, Sandsteinfelsen, Weinberge, Alpenvorland mit Zwiebeltürmen, Alpen mit Schneegipfeln, Polder mit Windmühlen und Tulpen, Spreewald mit Kähnen und die Fähre über die Ostsee. Berge, Mittelgrund und Straßenrand ziehen unterschiedlich schnell vorbei. Wo zwei Landschaften aufeinandertreffen, gehen sie ineinander über. Oben links stehen Tempo, Restkilometer und die aktuelle Landschaft. Rechts zeigen eine Karte und ein farbiger Streifen die ganze Strecke.

**Unterwegs** gibt es blaue Entfernungstafeln, braune Schilder zu Sehenswürdigkeiten, „Willkommen in …“-Schilder an Landesgrenzen und das blaue Europa-Schild an Staatsgrenzen. An der Grenze sagt die Reiseleitung an, wie man im Nachbarland „Guten Tag“ sagt. Nach Kopenhagen rollt der Bus auf die Fähre.

| Taste | Was passiert |
|---|---|
| `Enter` / `↓` | Losfahren, auf der Autobahn kurz schneller, nach der Pause weiter |
| `Ö` | Gepäckklappe auf: Der Fahrer lädt die Koffer ein (am ZOB) oder aus (am Ziel). Nochmal `Ö`: Klappe zu |
| `P` | Blinker rechts: Pause an der Raststätte. Fahrgäste steigen aus und essen Eis |
| `V` | Die Reiseleitung erzählt etwas über die Landschaft oder das Ziel |
| `G` | Wetter wechseln |
| `R` | Am Ziel: Rückfahrt nach Berlin (bzw. nochmal hin) |

Das Wetter kommt wie beim Fliegen vom echten Datum. Bis zur Hälfte der Strecke gilt das Wetter am Start, danach das am Ziel. Die Ziele stehen in `data/coach.json`.

## Fahrt nach …

Im Hauptmenü plant der orangefarbene Knopf **„Fahrt nach …“** eine Fahrt
zu einem Ziel:

1. **Ziel suchen:** Im Suchfeld den Namen einer Haltestelle oder eines
   Bahnhofs tippen, z. B. `Hönow`, `Müllrose` oder `München`, und auswählen.
2. **Route wählen:** Das Programm sucht ab dem Startbahnhof bis zu drei
   Verbindungen nach verschiedenen Kriterien und zeigt sie als Karten
   nebeneinander, jeweils mit Dauer, Zahl der Umstiege und Linienschildern:
   - **Schnellste:** kommt am frühesten an.
   - **Wenig umsteigen:** lieber etwas länger fahren, dafür seltener umsteigen.
   - **Ohne RE und ICE:** nur S-Bahn, U-Bahn, Tram, Bus und Fähre.

   Ergeben zwei Kriterien dieselbe Route, steht sie nur einmal da, z. B.
   „Schnellste · Wenig umsteigen“. Auswählen per Klick, mit `←`/`→` oder den
   Tasten `1`–`3`.
3. **Übersicht:** Darunter steht die gewählte Route: Gesamtdauer, wie oft
   umgestiegen wird und jede Teilstrecke mit Linienschild, Richtung, Ein- und
   Ausstieg, Zahl der Stationen und Minuten. Dazwischen stehen die Umstiege und
   kurze Fußwege (z. B. „Zu Fuß 185 m nach S+U Rathaus Spandau“). Mit „Start
   ändern“ (`S`) und „Ziel ändern“ (`Z`) lässt sich beides anpassen.
4. **Los geht's!** (Enter): Man steigt in die erste Linie und fährt wie gewohnt
   Station für Station, in der normalen Ansicht oder im Cockpit.

Unterwegs ist die geplante Fahrt **immer zu sehen**: In der normalen Ansicht
steht unten eine Routenleiste, im Cockpit oben im Fenster. Sie zeigt das Ziel
und die Linienschilder aller Teilstrecken. Die aktuelle ist gelb umrandet, die
geschafften sind grau. Dazu kommen ein Fortschrittsbalken, die Restzeit und ein
Hinweis wie „Umsteigen in 3 Stationen“.

- **Kurz vor dem Umsteigen** steht „Nächster Halt: S Südkreuz – Umsteigen!“.
- **An der Umsteigestelle** heißt es „Hier umsteigen in S42 Richtung S
  Beusselstr.!“, auch als Ansage. In der Routenleiste erscheint der Knopf
  „Umsteigen in S42“. Taste `U` (oder der Knopf) steigt direkt in die richtige
  Linie und Richtung um.
- **Am Ziel** heißt es „Ziel erreicht! Gut gemacht!“. Der Knopf „Geschafft!“
  führt zurück ins Hauptmenü.
- **Vom Weg abgekommen** (falsche Linie, falsche Richtung, Ausstieg
  verpasst)? Die Leiste zeigt „Nicht auf deiner Route“. Mit `P` (oder dem
  Knopf) plant das Programm von der aktuellen Haltestelle aus neu.
- „Zurück“ führt zur Übersicht. Dort sieht man, welche Teilstrecken schon
  geschafft sind, und kann mit „Weiterfahren“ zurück in die Fahrt.

### Nach Hause von …

Der türkisfarbene Knopf **„Nach Hause von …“** daneben macht es umgekehrt:
Man sucht die Haltestelle, an der man gerade ist („Wo bist du gerade?“), z. B.
`Hönow`. Das Programm plant dann die Fahrt von dort **zurück zum
Startbahnhof** (dem Bahnhof aus „Starte in …“). Übersicht, Routenwahl,
Routenleiste, Umsteigen und Neuplanen funktionieren genauso wie bei
„Fahrt nach …“. Die Überschrift heißt „Nach Hause von U Hönow“ und zeigt ein
Häuschen. „Zurück“ und „Geschafft!“ führen wieder zu diesem Knopf im
Hauptmenü.

Geplant wird über alle Linien in Berlin und Brandenburg: S-Bahn, U-Bahn,
Tram, Bus, Bus Brandenburg, Regionalbahn, Fähre und ICE. ICE nur, wenn
„Zeige ICE-Umstiege“ angehakt ist, deshalb geht auch Berlin → München.
Nachtbusse plant das Programm nicht ein. Die Fahrzeiten stammen aus dem
Fahrplan. Für jedes Umsteigen rechnet es pauschal 5 Minuten (Umsteigen und
Warten), für Fußwege bis 400 m die Gehzeit. Eine echte Abfahrtszeit gibt es im
Spiel nicht, die Dauer ist also ein Richtwert.

## Suchen

Bei über 1000 Linien hilft die Suche: im Hauptmenü der blaue Knopf
**„Suchen“** neben „Starte in …“. Man kann auch einfach lostippen: Jeder
Buchstabe öffnet die Suche (Ziffern wählen im Hauptmenü weiterhin das
Verkehrsmittel).

Gefunden wird gleichzeitig:
- **Linien** nach ihrer Nummer, z. B. `100`, `M10`, `U8`, `RE1`, `ICE 10`,
  `F10` oder `873`. Genaue Treffer kommen zuerst, dann alle, die so anfangen.
- **Haltestellen**, z. B. `Alexanderplatz`, `Wannsee` oder `Strausberg`.
  Große Umsteigebahnhöfe (viele Linien) stehen oben. Wählt man eine
  Haltestelle, erscheinen alle Linien dort, wie beim Startbahnhof.
- **Flugziele und Kreuzfahrten**, z. B. `Tokio`, `Fjorde` oder `Bergen`.

Groß- und Kleinschreibung, Leerzeichen, Bindestriche und Umlaute spielen
keine Rolle („fahre“ findet auch „Fähre“, „ice10“ auch „ICE 10“). Bei
Brandenburger Bussen steht der Landkreis dabei, denn dieselbe Nummer gibt es
oft mehrmals. Mit ↑/↓ und Enter wählt man aus, `Esc` führt zurück. Aus einer
Linie geht es mit „Zurück“ wieder zur Trefferliste.

In der Browser-Version ist das Suchfeld ein echtes Eingabefeld, damit am
Tablet und Handy die Bildschirmtastatur erscheint.

## Startbahnhof

Unter den vier Verkehrsmitteln steht im Hauptmenü der grüne Knopf **„Starte
in S Lichterfelde Ost“**. Damit fährt man direkt an diesem Bahnhof los: Es
erscheint dieselbe Auswahl wie beim Umsteigen, also alle Linien, die dort
abfahren.

**Elterntaste `F10`** (auf Mac-Tastaturen meist `fn` + `F10`):
- **Beim Fahren:** Die aktuelle Haltestelle wird nach Rückfrage zum neuen
  Startbahnhof.
- **Im Hauptmenü**, wenn der Start-Knopf ausgewählt ist: Der Startbahnhof
  wird nach Rückfrage wieder auf Lichterfelde Ost gesetzt.

In der Rückfrage ist „Abbrechen“ vorausgewählt. Speichern geht nur mit
Pfeiltaste und Enter oder per Klick auf „Ja, speichern“, ein Kind kann also
nicht aus Versehen mit Enter bestätigen.

Gespeichert wird pro Benutzer, die Einstellung bleibt also auch bei einer
neuen Programmversion erhalten:
- macOS: `~/Library/Application Support/Berlin faehrt/settings.json`
- Windows: `%APPDATA%\Berlin faehrt\settings.json`
- Linux: `~/.config/Berlin faehrt/settings.json`

## Netzplan

Beim Fahren zeigt oben rechts ein kleiner Netzplan, wo man gerade ist: Der
rote Punkt wandert mit. Die eigene Linie ist kräftig hervorgehoben, die
anderen Linien desselben Verkehrsmittels sind blass gezeichnet. Als
Orientierung ist die Ringbahn grau eingezeichnet. Beim Bus zoomt die Karte
auf die gefahrene Linie, weil das ganze Busnetz zu groß wäre.

Die Pläne sind **aus den Fahrplandaten gezeichnet**, mit den echten
Koordinaten der Haltestellen. Es sind nicht die offiziellen Netzpläne von
BVG und S-Bahn, denn die sind urheberrechtlich geschützt.

## Umsteigen

Neben jeder Station stehen die Linien, in die man dort umsteigen kann: S-Bahn,
U-Bahn, Tram und Bus. Mit `U` steigt man um und landet in der neuen Linie
an der passenden Haltestelle. Gibt es mehrere Möglichkeiten, erscheint eine
Auswahl mit den Linienschildern (Pfeiltasten + Enter, `Esc` = doch nicht).
Man kann auch auf die Linienschilder der aktuellen Station klicken.

**Ankreuzfeld „Umsteigen getrennt“** (unten links im Hauptmenü,
standardmäßig angehakt): Beim Fahren mit S-Bahn, U-Bahn, Regionalbahn oder
ICE werden nur Umstiege in diese Bahnen sowie Flugzeug und Kreuzfahrt
gezeigt, angeboten und angesagt. Beim Tram- oder
Busfahren gilt das Gleiche für Tram und Bus. Die Fähre und der Bus in
Brandenburg gehören zu beiden Gruppen: Sie werden überall angeboten, und von
dort aus sieht man alle Umstiege. Das macht die Liste deutlich
übersichtlicher. Ohne Haken sieht man wieder alle Umstiege. Die Einstellung
wird gespeichert. Der Start-Knopf im Hauptmenü zeigt immer alle Linien am
Startbahnhof, weil man dort ja erst das Verkehrsmittel wählt.

Bus- und Tramhaltestellen haben oft eigene Namen, z. B. „S+U
Alexanderplatz/Gontardstr.“. Deshalb zählen alle Haltestellen im Umkreis von
200 m dazu, gleichnamige Bahnhöfe auch bis 400 m. Nach dem Umsteigen fährt
man in die Richtung, in der noch die meisten Stationen vor einem liegen.

## Türwarntöne

Mit `T` ertönt beim Fahren das Türsignal des jeweiligen Verkehrsmittels.
Beim Bus zischt stattdessen die Druckluft, wenn die Türen aufgehen. Auf dem Mac sagt eine deutsche Systemstimme bei S-
und U-Bahn vorher noch „Zurückbleiben, bitte!“.

Die Töne in `sounds/` sind **nachgebaut**, es sind keine Originalaufnahmen.
Die Aufnahmen von BVG und S-Bahn sind nicht frei verfügbar.
`tools/make_sounds.py` erzeugt sie neu. Eigene Aufnahmen kannst du einfach
als `sounds/sbahn.wav`, `sounds/ubahn.wav`, `sounds/tram.wav`,
`sounds/bus.wav`, `sounds/regio.wav`, `sounds/ice.wav` oder
`sounds/faehre.wav` (Schiffsglocke und Schiffshorn) ablegen. Das tiefe Horn
des Kreuzfahrtschiffs ist `sounds/schiff.wav`. Im
Flugzeug gibt es den Kabinengong `sounds/flug.wav` und beim Start das
Triebwerksgeräusch `sounds/jet.wav`.

## Stationsansage

Mit `V` sagt eine Computerstimme die aktuelle Station an, mit den
Umsteigemöglichkeiten, z. B. „Gesundbrunnen. Umsteigen zu S 1, S 2, …“. An der Endstation kommt noch „Bitte alle aussteigen.“

Dafür wird die Sprachausgabe des Betriebssystems genutzt:
- **macOS:** `say` mit der deutschen Stimme „Anna“. Fehlt sie, kann man sie
  unter Systemeinstellungen → Bedienungshilfen → Gesprochene Inhalte →
  Systemstimme nachladen.
- **Windows:** die eingebaute Sprachausgabe (eine deutsche Stimme wird
  bevorzugt).
- **Linux:** `espeak-ng`, `espeak` oder `spd-say`, falls installiert.

## Starten auf macOS

1. Python 3 installieren, am besten über den Installer von
   [python.org](https://www.python.org/downloads/macos/). Tkinter ist da
   schon dabei.
   (Bei Homebrew-Python zusätzlich `brew install python-tk` ausführen.)
2. Im Finder auf **`start.command`** doppelklicken. Oder im Terminal:

   ```sh
   python3 bahnfahren.py
   ```

Beim ersten Doppelklick fragt macOS eventuell nach einer Bestätigung
(Rechtsklick → „Öffnen“).

Unter Windows und Linux geht es genauso mit `python bahnfahren.py`.

### Optional: eine eigene Mac-App bauen

```sh
pip3 install pyinstaller
pyinstaller --windowed --name "Berlin fährt" --add-data "data:data" --add-data "sounds:sounds" bahnfahren.py
```

Danach liegt die App in `dist/`.

## Woher kommen die Daten?

BVG und S-Bahn Berlin haben keine eigene öffentliche Linien-API. Es gibt aber
den kompletten **Soll-Fahrplan für ganz Deutschland** als offene Daten im
GTFS-Format: DELFI e.V. stellt ihn bereit, [gtfs.de](https://gtfs.de) bietet ihn
zum Herunterladen an (Lizenz CC BY 4.0). Er wird laufend aktualisiert und
enthält auch die Daten des Verkehrsverbunds Berlin-Brandenburg (VBB).
Gebraucht werden zwei Teile:

- **Nahverkehr** (`nv_free`, gut 280 MB): U-Bahn, Straßenbahn, Busse und Fähren,
- **Regionalverkehr** (`rv_free`, 15 MB): S-Bahn, RE und RB.

Die Haltestellen haben dort eigene Nummern und uneinheitliche Namen (z. B.
„Alexanderplatz [Bus K.-Liebknecht-Str] (S+U), Berl“). Deshalb ordnet
`tools/build_data.py` jeden Halt über seine Koordinaten dem
**VBB-Haltestellenverzeichnis** zu (npm-Paket `vbb-stations`, CC BY 4.0). So
bleiben die bekannten VBB-Namen wie „S+U Alexanderplatz“ erhalten. Meist liegen
die beiden Punkte nur wenige Meter auseinander. Bei Bahnhöfen kann es mehr
sein, weil gtfs.de die Gleise einträgt. Dort muss zusätzlich ein Teil des
Namens passen, und bei Zügen kommen nur Bahnhöfe infrage, an denen schon
früher Züge hielten (so wird aus „Berlin Spandau Gl. 4“ „S Spandau“ und nicht
„S+U Rathaus Spandau“). Halte außerhalb des VBB-Gebiets fallen weg.

`tools/build_data.py` erzeugt daraus die Datei `data/berlin_lines.json`. Die
ist bereits im Repository enthalten, du musst also nichts tun. Neu bauen
kannst du sie so:

```sh
# Standard: lädt die beiden Fahrpläne von gtfs.de (zusammen gut 300 MB, dauert ein paar Minuten)
python3 tools/build_data.py

# mit schon geladenen ZIPs von gtfs.de
python3 tools/build_data.py --nv nv_free.zip --rv rv_free.zip

# ältere Quellen: die npm-Pakete vbb-lines/vbb-trips (Stand März 2026) oder ein GTFS-ZIP des VBB
python3 tools/build_data.py --source npm
python3 tools/build_data.py --gtfs GTFS.zip
```

Die geladenen ZIPs bleiben einen Tag lang im Ordner `build/` liegen. Der ist
von Git ausgenommen.

Für jede Linie wählt das Skript die typische Hin- und Rückfahrt aus. Kurze
Fahrten, Fahrten zum Betriebshof und Ersatzverkehr lässt es weg, ebenso
Fernbusse und FlixTrain. **Weil der Fahrplan immer nur für die nächsten
Wochen gilt, enthält er auch Bauarbeiten.** Fährt eine Linie gerade
umgeleitet oder verkürzt, zeigt das Spiel sie so. Wer die Daten später neu
baut, bekommt den dann gültigen Fahrplan.

Die **Busse in Brandenburg** sind alle Buslinien der übrigen Betreiber (also
nicht BVG und S-Bahn), die in Brandenburg halten. Der Landkreis steht im
Gemeindeschlüssel der VBB-Haltestellen-Nummern („de:12064:…“ =
Märkisch-Oderland); die Tabelle `REGIONS` in `tools/build_data.py` ordnet ihm
Kennzeichen, Namen und Farbe zu. Gleiche Liniennummern gibt es oft in mehreren
Landkreisen, deshalb unterscheidet das Skript die Linien dort auch nach dem
Betreiber. Die **Prignitz** fehlt in gtfs.de fast ganz (Stand November 2026).
Für einen Landkreis, der dort weniger als halb so viele Linien hat wie im
letzten VBB-Datensatz, nimmt das Skript deshalb dessen Linien (npm-Paket
`vbb-lines`, Stand März 2026).

Die Fähren **F21, F23 und F24** fahren nur im Sommer und fehlen im
Winterfahrplan. Der **Tesla-Shuttle TES** (Ostbahnhof – Ostkreuz – Erkner –
Tesla Süd) fährt, steht aber nicht im DELFI-Fahrplan. Damit diese Linien
trotzdem im Spiel sind, übernimmt das Skript Linien
aus der Liste `KEEP_LINES` (in `tools/build_data.py`) aus dem letzten
VBB-Datensatz, in dem sie vorkommen. Weitere Linien lassen sich dort einfach
eintragen. **Neue Linien**, die im Fahrplan noch fehlen, kann man in
`data/extra_lines.json` von Hand eintragen. Dort steht noch die **S15**. Sie
ist inzwischen im Fahrplan, deshalb wird der Eintrag nicht mehr gebraucht.

Dort stehen auch zwei **ehemalige S-Bahn-Linien**, die es heute nicht mehr gibt
– eine kleine Zeitreise. In der Linienliste tragen sie das Schild „EHEMALIG“,
für „Fahrt nach …“ und beim Umsteigen werden sie nicht verwendet:

- **S45** Flughafen BER – Schöneweide – Neukölln – Südkreuz, eingestellt am
  14. Dezember 2025 (ersetzt durch S47, S85 und den FEX).
- **S6** Westkreuz – Stadtbahn – Ostkreuz – Schöneweide – Königs Wusterhausen,
  1991 bis 2002 (ersetzt durch S46 und S8). Die Farbe ist frei gewählt.

Die Bahnhöfe tragen ihre heutigen Namen (Johannisthal hieß früher
Betriebsbahnhof Schöneweide). Die Fahrzeiten kommen von heutigen Linien mit
demselben Abschnitt. Nach Änderungen an `data/extra_lines.json` übernimmt
`python3 tools/build_data.py --nur-extras` die Linien ohne neuen Download.

Ebenfalls dort steht die **U11**, die es noch gar nicht gibt. Sie ist eine
geplante, aber nicht gebaute U-Bahn-Linie: vom **Hauptbahnhof** über
Naturkundemuseum, Nordbahnhof, Rosenthaler Platz, Rosa-Luxemburg-Platz und
Mollstraße, dann die Landsberger Allee entlang (S Landsberger Allee,
Weißenseer Weg, Rhinstraße) bis **S Marzahn** und zum **Glambecker Ring**.
Das sind 21 Bahnhöfe auf ca. 15,8 km, so wie die Trasse im
Flächennutzungsplan freigehalten wird. Neue Bahnhöfe stehen mit eigenen
Koordinaten in der Datei (`{"name": …, "coords": [lat, lon]}`). Mit
`"planned": true` gilt eine Linie als geplant:

- Die Fahrzeiten werden aus der Entfernung geschätzt (gut 2 Minuten je
  Station, ca. 40 Minuten für die ganze Strecke).
- In der Linienliste trägt sie das Schild **GEPLANT**, oben in der Fahrt steht
  „(geplant)“, und beim Einsteigen heißt es „Diese Linie ist erst geplant.“
- Im Netzplan ist sie gestrichelt.
- Für „Fahrt nach …“ und „Nach Hause von …“ wird sie nicht verwendet.

Eine offizielle Linienfarbe gibt es noch nicht; im Spiel ist die U11 türkis.

Die **RE85** (Schwerin – Güstrow – Berlin) war nur ein Ersatzzug während der
Sanierung der Strecke Hamburg–Berlin und ist deshalb nicht mehr dabei.

Fahrplandaten: © DELFI e.V. (über gtfs.de) und VBB Verkehrsverbund
Berlin-Brandenburg GmbH, beide CC BY 4.0.

**Fahrzeiten zwischen den Stationen:** Sie stammen aus denselben Fahrten. Für
jeden Abschnitt nimmt das Skript die Fahrzeit (Ankunft an der nächsten
Station minus Abfahrt an der vorigen) aller Fahrten der Linie und davon den
Mittelwert (Median). So sind für fast alle Abschnitte Zeiten da: S-Bahn,
U-Bahn, Regionalbahn und Fähre zu 100 %, Tram und Bus zu 99 %. Die wenigen
Lücken, etwa bei den Sommer-Fähren, füllt `tools/build_times.py` aus älteren
VBB-Fahrplänen (npm-Paket `vbb-trips`). Der Fahrplan rechnet in ganzen Minuten.

Die **ICE-Linien** kommen aus dem Soll-Fahrplan des Fernverkehrs, ebenfalls
von DELFI über gtfs.de (`fv_free`). Die Bahnhöfe werden über ihre Koordinaten
zugeordnet. Gezählt wird die Zeit zwischen zwei Halten der Linie im Spiel,
auch wenn der Zug dazwischen noch öfter hält. Auch hier gilt: Bei Bauarbeiten
zeigt das Spiel die Fahrzeit der Umleitung. Das Skript läuft am Ende von
`tools/build_data.py` automatisch mit, einzeln geht es so:

```sh
python3 tools/build_times.py
```

**Flüge:** Ziele, Flugzeiten und die gezeichneten Wahrzeichen stehen in
`tools/make_flights.py`. Das Skript schreibt `data/flights.json`. Die
Weltkarte stammt aus [Natural Earth](https://www.naturalearthdata.com/)
(gemeinfrei, über das npm-Paket `world-atlas`) und ist stark vereinfacht. Neu
bauen:

```sh
python3 tools/make_flights.py
```

**Kreuzfahrten:** Reisen, Häfen, Seewege und die neuen Hafen-Wahrzeichen
stehen in `tools/make_cruises.py`. Das Skript schreibt `data/cruises.json`
und übernimmt die Wahrzeichen der Häfen, die auch Flugziele sind, aus
`tools/make_flights.py`. Neu bauen (danach `python3 tools/build_web.py`):

```sh
python3 tools/make_cruises.py
```
