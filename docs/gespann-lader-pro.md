# Gespann-Lader Pro: Konzept Routenplanung

Grundlage für alle weiteren Schritte. Stand: 27.12.2026, Schritt 2 (Oberfläche in der App).

## Ziel
Ladestopps für E-Auto mit Anhänger planen: Start, Ziel, Akku und Verbrauch eingeben, dazu Stopps bekommen, an denen man
möglichst nicht abkoppeln muss. Pro ist als Unterstützung für das Projekt gedacht. **Die freie Version behält alles, was sie
kann, und wird kein Teaser.**

## Schritte
1. Routendienst und Planungslogik mit Tests. Fertig.
2. Oberfläche in der App (siehe „Oberfläche“ und „Nur in der App sichtbar“). Erscheint mit App-Version 3.0 „Deichsel“.
3. Android Auto und Automotive.
4. Bezahlung.

## Aufbau
- `supabase/functions/_shared/planer/`: reine Logik ohne Netz und ohne Abhängigkeiten.
  `eingaben` · `einheiten` · `strecke` (Route als Linie) · `stationen` (Daten und Bewertungen) · `regeln` (Farben, Preis, Rang) ·
  `fahrtrichtung` (Gegenfahrbahn) · `planen` (Stoppwahl) · `quellen` · `routendienst` (Schnittstelle, openrouteservice).
- `supabase/functions/route-planen/`: dünne Edge Function. Telefon, Android Auto und Automotive bekommen denselben fertigen
  Plan als JSON. In Kotlin nichts nachbauen.
- `supabase/routen-limit.sql`: Zähler für das Abfragelimit. Ausgeführt am 27.12.2026.
- `tests/planer/`: `node --test "tests/planer/*.test.js"`, läuft in GitHub Actions („Planer-Tests“).
- Farb- und Preisregeln stehen in `app.js` **und** `regeln.js`. `gleichstand.test.js` vergleicht beide mit den echten Daten.

## Eingaben
| Feld | Bedeutung | Standard |
|---|---|---|
| `start`, `ziel` | `{lat, lon}` | – |
| `startSoc` | Ladestand beim Losfahren in % | 100 |
| `kapazitaetKwh` | nutzbare Akkukapazität | – |
| `verbrauch` | `{wert, einheit}`, Einheit `kwh100` oder `mikwh` (mi/kWh = 62,14 / kWh pro 100 km) | – |
| `ankunftSoc` | Ladestand bei Ankunft: 10, 15 oder 20 | 10 |
| `ladenBisStopp` | `{Stationsschlüssel: 90 oder 100}`, sonst wird bis 80 % geladen | – |
| `maxAbstandKm` | 1, 3, 5 oder 10 | 3 |
| `anbieterRang` | bevorzugte Anbieter, wichtigster zuerst: höchstens 5 Kennungen aus `MARKEN` in `regeln.js`, keine doppelt | leer |
| `rangierenOk`, `maxPreis`, `preisUnbekanntAus`, `minKw`, `tarife` | wie auf der Karte | aus, egal, aus, 100, nur ADAC |

## Regeln
- Etappe = nutzbare kWh × (Startstand − Ankunftsstand) / Verbrauch.
- Rang: Grün > Türkis > Gelb > Rot > unbewertet. Grün bleibt auch mit „Ich rangiere sicher“ vor Türkis; der Schalter wirkt
  hier nur auf den Preisfilter.
- Durchfahrt von nur einer Person (`nurEinmalGruen`): steht hinter Durchfahrt mit zwei oder mehr Stimmen oder Betreiberangabe, aber vor
  allen anderen Farben, und trägt einen Hinweis. Bevorzugte Anbieter gehen ihr vor, wenn sie
  grün, türkis oder gelb bewertet sind. Zwei Stimmen gehen immer vor die Rangliste. Farben und Stimmen auf der Karte bleiben.
- Tesla (`NUR_AUF_WUNSCH`): Gibt es eine Rangliste ohne Tesla, wird Tesla gemieden, auch mit zwei Stimmen und bei den Alternativen.
  Ein Stopp dort bleibt nur, wenn es sonst einen Stopp mehr, eine Lücke, Abkoppeln oder eine unklare Fahrtrichtung mehr gäbe.
- Unbewertet: Lkw-Parks mit Pkw-Freigabe, Fastned, EnBW, Electra, Ionity, übrige. Lkw-Parks mit Freigabe und CCS sind wie auf
  der Karte schon ohne Bewertung türkis (grün mit Betreiberangabe) und tragen den Hinweis „nicht von Nutzern bewertet“.
- Rangliste (`anbieterRang`): entscheidet nur bei gleicher Lage im Suchfenster und gleicher Bewertung, nach der sicheren
  Fahrtrichtung und vor der Reichweite. Unbewertet: Lkw-Parks, sichere Fahrtrichtung, Rangliste, Fastned/EnBW/Electra/Ionity, Reichweite.
  Gerechnet wird mit und ohne sie: An jeder Stelle gilt sie nur, wenn der Rest der Fahrt keinen Stopp mehr, keine Lücke, keine
  schlechtere Bewertung und nicht öfter „Fahrtrichtung prüfen“ bringt (`nichtSchlechter`). Ohne Liste bleiben die Stopps wie bisher.
- **Schwarz wird nie ausgegeben.** Sind die Bewertungen nicht vollständig abrufbar, gibt es keinen Plan.
- Suchfenster 60–100 % der Etappe. Reihenfolge: bewertet im Fenster, unbewertet im Fenster, bewertet davor, unbewertet davor.
  Bei gleichem Rang gewinnt die spätere Station. Ein Stopp, der keinen anderen erspart, entfällt.
- 1–2 Alternativen je Stopp, soweit vorhanden. Stopp und Alternativen zusammen höchstens zweimal derselbe Anbieter,
  solange ein anderer erreichbar ist (wer z. B. Tesla meiden will, hat so immer eine Wahl; ausgeschlossen wird niemand).
  Haben beide Alternativen eine Farbe, kommt eine dritte, unbewertete dazu, damit mehr Bewertungen entstehen: nur im
  Suchfenster, ohne zusätzlichen Stopp und auch sie nie als dritte desselben Anbieters. `folge` nennt die Stopps danach, falls man sie übernimmt, `weitere` die Stationen,
  die nur dort vorkommen, und `rechnung` die Werte zum Nachrechnen der Ladestände.
- Reihenfolge der Alternativen: Bevorzugte Anbieter rücken innerhalb derselben Bewertung vor. Danach rückt je Bewertung der günstigste
  kleine Anbieter (nicht in `MARKEN`) mit seinem Preis ohne Vertrag vor alle, die mit den Tarifen des Nutzers (ADAC, IONITY-, EnBW-Abo)
  teurer sind oder keinen Preis nennen (`guenstigeVor`). Beides nur ohne zusätzlichen Stopp. Das gilt auch ohne Rangliste, die Stopps selbst ändert es nie.
- `auswege` liefert die Alternativen für jeden Stopp, der erst später in den Plan kommt (90/100 %, `mehrLaden`, nach
  „Übernehmen“): Schlüssel „Stopp davor|Ladestand dort|Stopp“, Stationen nur als Schlüssel. Passt nach mehrmaligem Tauschen
  nichts oder nur derselbe Anbieter, nimmt `angebotene()` in `pro.js` Ersatz aus den übrigen Einträgen und rechnet ihn nach.
- 90/100 % als Angebot mit neu gerechneten Folgestopps, wenn es eine Lücke schließt, einen Stopp spart oder eine besser
  bewertete Station erreichbar macht. Reicht das an einem Stopp nicht, steht unter `mehrLaden` eine Lösung mit mehreren.
- Lücke: `status: "luecke"`, kein Ziel, mit Stelle und fehlenden km.
- Österreich (E-Control) wird nie verwendet, der Abschnitt wird als „keine Daten“ gemeldet.
- Fähre und Autozug zählen nicht zum Verbrauch. Fahrzeiten werden nie ausgegeben.

## Entfernung von der Autobahn
Der Filter nimmt die Luftlinie zur berechneten Route, nicht den gespeicherten Wert `mw`. Der ist zu grob (Natural Earth): Von 243
als Raststätte markierten Standorten in Deutschland haben 106 mehr als 1 km und 18 mehr als 3 km. `mw` wird nur mit ausgegeben.
Umweg = Luftlinie × 1,3, für Hin- und Rückweg je einmal beim Verbrauch.

## Gegenfahrbahn
1. **Lage:** Die Route folgt der eigenen Fahrbahn. Die eigene Raststätte liegt rechts (Großbritannien und Irland links).
2. **Name:** „Ost“ gehört zur Fahrt nach Norden, „Nord“ zur Fahrt nach Westen.

Passen beide: nehmen. Sprechen beide für die Gegenseite, oder die Lage allein, wenn der Name nichts sagt: ausschließen.
Widerspruch: „unklar“. Unklare Stationen werden mitgeplant, als Stopp und als Alternative, immer mit „Fahrtrichtung prüfen“.
Bei gleicher Bewertung geht eine sichere Station vor. Ist ein Stopp unklar, steht zuerst eine sichere Alternative dabei, wenn es eine gibt.
Raststätten mehr als 1,5 km neben der Route gehören zu einer anderen Autobahn und fallen weg.

**Autohöfe und Gewerbegebiete gelten immer als von beiden Seiten erreichbar** (`fahrtrichtung: "beide"`) und werden als Stopp
geplant, auch wenn sie auf der anderen Seite der Autobahn liegen. Bewertung, Leistung, Preis und Entfernung zählen weiter.
Erkannt werden sie an Wörtern (Autohof, Rastpark, Gewerbepark, Anschlussstelle …) oder an einer Straßenadresse, auch im Ausland.

Ausnahme näher als 200 m an der Autobahn: Heißt die Station wie eine Raststätte („Großenmoor Ost“, „Brokenlande Ost“) oder ist die
Adresse die Autobahn selbst („Autobahn A7“, „Rijksweg A59“, „Restoroute 3“), entscheiden Lage und Name. Fehlt die Adresse ganz
(oft in Dänemark, Italien, Portugal), ist sie auf der falschen Seite „unklar“. In Deutschland betrifft das alles zusammen 15 von
668 Stationen, die ohne Wort wie „Raststätte“ so nah an einer Autobahn liegen (ab 50 kW).

Geprüft an Hamburg–Würzburg (A1/A7, gespeichert am 27.12.2026): 14 Standorte auf der eigenen und 16 auf der Gegenseite, alle richtig.
Bekannte Grenze: Eine Raststätte mit normaler Straßenadresse, aber ohne jeden Hinweis im Text, gilt als von beiden Seiten erreichbar
(gefunden: Różyniec in Polen).
Später genauer: Raststättenflächen aus OpenStreetMap.

## Routendienst, Schlüssel, Limit
- openrouteservice, Basis `https://api.heigit.org/openrouteservice`, Pkw-Profil, ein Aufruf je Planung. Ausweich: Geoapify
  (gleiche Schnittstelle, noch nicht gebaut).
- `ORS_API_KEY` nur als Secret in Supabase. Nie im Repo, in der App oder in Protokollen.
- Standard-Plan: 2.000 Routen am Tag, 40 pro Minute. Eigenes Limit: 1.500 in 24 Stunden, 30 pro Minute, 20 je Konto in
  24 Stunden. Ohne Zähler keine Abfrage. Das Limit wird vor den Bewertungen geprüft, damit niemand am Limit die Datenbank belastet.
  Planung nur mit Anmeldung, es werden keine IP-Adressen gespeichert.
- openrouteservice bekommt nur Start- und Zielkoordinaten. Orte werden weder gespeichert noch protokolliert.
- Pflichtangabe: „© openrouteservice by HeiGIT | Data from OpenStreetMap“, Ergebnisse CC BY-SA 4.0. Die Liste `quellen` aus der
  Antwort muss überall sichtbar sein, wo ein Plan gezeigt wird.

## Oberfläche
- `pro.js` und `pro.css`, geladen von `startPro()` in `app.js`. Gerechnet wird nur in der Function, `pro.js` fragt und zeigt.
- Bei jeder Änderung an `pro.js` oder `pro.css`: `PRO_V` in `app.js` erhöhen, dazu wie immer `app.js?v=` in beiden `index.html`.
- Start und Ziel: Ort, Ladestation oder eigener Standort. Keine Adresssuche, keine Stationen aus Österreich (E-Control).
- Aus den Kartenfiltern gelten Leistung, Preis, Tarife und „Ich rangiere sicher“. Die übrigen Filter kennt der Planer nicht.
- „Bevorzugte Anbieter“: eigene Ansicht mit 5 Plätzen, sortieren mit Griff oder Pfeilen. Namen in `ANBIETER` (`pro.js`), Kennungen wie
  `MARKEN` in `regeln.js`; neue Marken zuerst in der Function veröffentlichen, sonst lehnt sie die Anfrage ab. Nach einer Änderung bleibt
  der Plan stehen und bietet „neu planen“ an. „Bevorzugt“ am Stopp richtet sich nach der Liste, mit der geplant wurde.
- 90/100 % antippen ändert nur die Anzeige, die Folgestopps stehen schon in der Antwort.
- Alternative „Übernehmen“ ersetzt den Stopp im Plan, ohne neue Abfrage. Vom Rest bleibt so viel wie möglich, wo der
  Akku nicht reicht, kommen Stopps aus `folge`. `tausche()` in `pro.js` rechnet nur Ladestände nach und bietet nichts an, was nicht aufgeht. Zurück geht es immer.
- „Ganze Route navigieren“: Google-Maps-Link mit Start, Stopps und Ziel (`routenLinks()`), höchstens 9 Zwischenziele je Link,
  sonst mehrere Teile. Nur für fahrbare Pläne. Die App fängt den Link ab und zeigt eine Auswahl (`NavPicker.showRoute`):
  Google Maps und GPX-Apps bekommen alle Stopps. Apps mit nur einem Ziel (Waze & Co.) führt `RouteSteps.kt`
  per Benachrichtigung Stopp für Stopp. Nichts startet von selbst, kein eigener Knopf je App.
- Auf dem Gerät: Fahrzeugwerte und bevorzugte Anbieter `gl-pro-form`, letzter Plan `gl-pro-plan`, Kurzfassung für die Seite ohne Netz `gl-pro-offline` (`sw.js`).
- Liste, Alternativen, Marker und Offline-Liste zeigen die Bewertung von jetzt (`G.bewertung`, gleiche Regel wie die Karte),
  nicht die aus dem Plan. Die Stopps bleiben; bei geänderter Farbe steht am Stopp „Bewertung geändert – neu planen?“.
- Ist eine Station im gespeicherten Plan inzwischen schwarz, wird das groß gemeldet, „Navigieren“ entfällt.
- Der Server antwortet auf Deutsch, `pro.js` übersetzt Hinweise nach `typ` und Fehler nach `code`. Neue Arten dort ergänzen.

## Nur in der App sichtbar
- Im Browser ist Pro standardmäßig aus: kein Knopf, kein Schloss, kein Hinweis.
- Die App hängt `GespannLaderPro/1` an ihre Browserkennung, gesteuert über einen Bauschalter `PRO` wie heute `TEST_MENU`.
  `app.js` zeigt Pro nur mit dieser Kennung und lädt die Oberfläche erst dann aus einer eigenen Datei.
- `?app=1` reicht nicht, das kann jeder im Browser aufrufen. Ältere App-Versionen zeigen nichts Neues.
- Der Schalter ist nur im Play-Paket (AAB) an, nie in der GitHub-APK.
- Die Kennung blendet nur aus, sie schützt nicht. Das ist so gewollt: Code und Regeln sind öffentlich (GPL-3.0), Umgehen wird
  in Kauf genommen. Das Kontingent schützt allein das Limit in der Function.

## Stand auf dem Server
- Seit 27.12.2026 sind Zähler, Secret `ORS_API_KEY` und Function `route-planen` (Version 1) in Supabase eingerichtet.
- Änderungen an `_shared/planer/` oder `route-planen/` wirken erst, wenn die Function neu veröffentlicht wird. GitHub macht das nicht.
- Die Function lädt auch `data/bewertungs-korrekturen.json` von der Website. Die Datei muss live sein, bevor diese Fassung
  veröffentlicht wird, sonst schlägt jede Planung fehl.
- Im Editor von Supabase liegen alle Dateien in einem Ordner. Dafür in `handler.js` `../_shared/planer/` durch `./` ersetzen
  (nur dort, nicht im Repo). „Verify JWT“ bleibt an.
- Gemessen: 0,6 s Rechenzeit zusammen für vier Planungen, davon zwei über 1.300 km. Supabase erlaubt 2 s je Anfrage.
- Die Datenschutzerklärung nennt Routenabfrage, HeiGIT und den Zähler. Bei Änderungen am Ablauf mitziehen.

## Vor dem Verkauf
CC BY-SA 4.0 der Routen, Lizenzen der Stationsdaten und die Angabe „nicht kommerziell“ rechtlich klären. openrouteservice erlaubt
kommerzielle Nutzung im Standard-Plan, zu Lizenzfragen berät HeiGIT nicht. Käufe in der Play-App laufen in der Regel über
Google Play Billing.

## Bekannte Grenzen
Kein Einfluss von Steigung, Wind und Kälte. Das Pkw-Profil kennt keine Anhängerverbote, Höhen, Breiten oder Gewichte. Beides steht
als Hinweis in jeder Antwort. Im Ausland sind bisher nur wenige Stationen bewertet.
