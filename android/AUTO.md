# Android Auto – Regeln und Stand

Ansicht für das Autodisplay: Lader für Gespanne finden und an die Navi-App übergeben. Gebaut wird in acht Schritten,
die Anweisungen dazu stehen in `android/auto-prompts/`. Allgemeine Regeln der App: `android/CLAUDE.md`.

## Feste Grenzen
- Keine WebView im Auto, keine eigene Navigation, kein Bewerten, kein Kauf im Auto.
- Österreich (E-Control) nie speichern und im Auto nie zeigen.
- Bewertungs-, Preis- und Routenregeln nicht in Kotlin nachbauen: Die App übernimmt fertige Ergebnisse der Website.
- Kein Tracking, keine Werbung, kein Firebase, kein `ACCESS_BACKGROUND_LOCATION`.
- Telefon-App, Widget, Fahrt-Modus und Website bleiben unverändert.
- Kein Merge, Release, Play-Upload oder SQL ohne ausdrückliches OK. Jeder Schritt: Plan, OK, eigener Branch, Pull Request.

## Bauschalter `AUTO`
- Alles für das Auto liegt in `app/src/auto/` (Code, Manifest, Texte). Der Schalter steht in `app/build.gradle`.
- Debug: immer an. Release: nur mit der Umgebungsvariable `AUTO=true`, Standard aus. `AUTO` geht nur zusammen mit `PRO=true`, sonst bricht der Bau ab.
- Bei „aus“ fehlen Code, Manifest-Einträge, Texte und die Bibliothek `androidx.car.app` ganz im Paket.
  Ausnahme sind Abruf und Speichern der Liste in `MainActivity` und `WidgetStore`: Sie hängen an `BuildConfig.AUTO`, R8 entfernt sie bei „aus“.
  Code außerhalb von `src/auto` darf nichts aus `src/auto` oder `androidx.car.app` benutzen, sonst baut Release nicht mehr.
- Im Workflow „Android-App bauen“ gibt es das Häkchen „Android Auto“ (Standard aus). Dann entsteht nur die AAB als Artifact:
  kein GitHub-Release, nie in den Alpha-Test. Mit Versionshinweisen lädt der Workflow die AAB in den internen Test. Siehe „Interner Test“.

## Technik (geprüft am 31.12.2026)
- `androidx.car.app` 1.8.0 (Apache 2.0, braucht Android 6). Die Bibliothek bringt ihre R8-Regeln selbst mit.
- Kategorie `androidx.car.app.category.POI`. `CHARGING` ist seit 1.3 veraltet.
- Verbinden dürfen sich nur Googles Auto-Apps (`hosts_allowlist_sample`), auch in der Testversion.
- Nicht eingetragen, weil nicht gebraucht: `androidx.car.app.MAP_TEMPLATES` (Vorlagen mit Karte, siehe Schritt 2).
- Google: eine Aufgabe in höchstens fünf Bildschirmen. Interner Test ohne Auto-Prüfung, geschlossener Test mit Prüfung, die
  nicht blockiert. In offenem Test und Produktion blockiert ein Mangel im Auto-Teil das ganze Update.
- Quellen: [Orte-Apps](https://developer.android.com/training/cars/apps/poi),
  [Qualitätsregeln](https://developer.android.com/docs/quality-guidelines/car-app-quality),
  [Veröffentlichen](https://developer.android.com/training/cars/distribute)

## Lader-Liste und Sortierung (Schritt 1)
- Quelle ist `glNearby` der Website, wie beim Fahrt-Modus: grüne Lader, türkise nur mit „Ich rangiere sicher“, nie Österreich.
  Die Telefon-App holt die Liste beim Laden der Karte, höchstens einmal am Tag und ohne Standort (`askWebForAuto` in `MainActivity`).
- Gespeichert wird nur eine vollständige Liste. Die Prüfung läuft über `GL_PRO` der Website: Fehlen Bewertungen oder ein Land,
  bleibt die alte Datei, der nächste Versuch folgt beim nächsten Laden der Karte.
- Datei `no_backup/auto-lader.json`: `v` = Fassung (`WidgetStore.AUTO_VERSION`), `t` = wann die Seite geladen wurde, `list` wie in `fahrt.json`.
- `AutoList` prüft beim Lesen noch einmal. Kaputt, andere Fassung, älter als 7 Tage oder Datum in der Zukunft = keine Daten.
- `Track` bestimmt Position und Fahrtrichtung, `AutoSort` sortiert: zuerst in Fahrtrichtung (75° links und rechts), dann der Rest,
  jeweils nach Luftlinie. Nie „erreichbar“ schreiben, die App kennt weder Akkustand noch Fahrstrecke.
- Tests: `app/src/testDebug/` (nur dort sind die Klassen aus `src/auto` immer dabei), Aufruf `gradlew testDebugUnitTest`.
- Bleibt die App tagelang offen, ohne die Karte neu zu laden, altert die Liste. Darum heißt der Hinweis im Auto
  „App am Handy schließen und neu öffnen“. Ein Wechsel bei „Ich rangiere sicher“ wirkt erst beim nächsten Tagesabruf.

## Liste „In der Nähe“ (Schritt 2)
- `NearbyScreen` zeigt höchstens 6 Lader und rechnet beim Öffnen, jede Minute und auf Knopfdruck neu, ohne Internet.
  Widget und Fahrt-Modus bleiben bei 5 Minuten oder 3 km.
- Geortet wird nur, solange die Ansicht offen ist, auch bei gesperrtem Handy. Dafür braucht es kein Recht für Hintergrund-Ortung.
- **Fünfer-Grenze:** Android Auto schließt die App nach fünf „neuen“ Bildschirmen. Als neu zählt eine andere Kopfzeile, Zeilenzahl oder
  ein anderer Zeilentitel. Der Titel ist darum immer ein Leerzeichen mit `DistanceSpan` (Entfernung). Nichts Veränderliches in den Titel schreiben.
- **Nie mehr als 6 Zeilen**, auch wenn das Auto mehr erlaubt: Mit 294 Zeilen reagierte die Ansicht nicht mehr.
- **Keine eigene Karte:** `PlaceListMapTemplate` wurde ausprobiert. Android Auto zoomt damit auf Displays mit 160 dpi so nah heran, dass die Lader
  außerhalb liegen, und die Karte bleibt nach einem App-Wechsel stehen. Von der App aus nicht zu beheben.
- Der nächste Lader überhaupt ist immer dabei, notfalls auf dem letzten Platz, auch wenn er hinter dem Auto liegt.
- Bewertung als Wort und Zeichen: Haken = „Durchfahrt“, Bogen = „Rangieren“. Farbe kommt nur dazu.
  Kein Pfeil nach oben: Der sähe im Auto wie eine Fahranweisung aus.
- Gerechnete Fahrt für Tests (nur Debug): siehe `AutoTest.kt`. Protokoll ohne Positionen: `adb logcat -s GLAuto`.

## Schritte
| Schritt | Inhalt | Stand |
|---|---|---|
| 0 | Regeln und Gerüst, leerer Bildschirm | gebaut, in der Desktop Head Unit geprüft (31.12.2026), im Auto noch nicht |
| 1 | Daten und Sortierlogik, mit Tests, ohne Oberfläche | gebaut, Tests und Pixel 9 geprüft (31.12.2026) |
| 2 | Liste „In der Nähe“ | gebaut, in der Desktop Head Unit und als Beifahrer auf der Autobahn geprüft (31.12.2026), im Autodisplay noch nicht |
| 3 | Stationsseite, Notiz, Navigieren | offen |
| 4 | Workflow für den internen Test, Fahrt im MG | Workflow gebaut (02.01.2027), Installation und Fahrt offen |
| 5 | Ansicht „Laderoute“ | offen |
| 6 | Plan B (Ausweichlader) | offen |
| 7 | Prüfung und Freigabe | offen |

## Testen am PC (Desktop Head Unit = simuliertes Autodisplay)
Einmal einrichten:
1. Android Studio → Settings → Languages & Frameworks → Android SDK → SDK Tools → „Android Auto Desktop Head Unit Emulator“ installieren.
2. Auf dem Handy die Android-Auto-Einstellungen öffnen, ganz unten auf „Version“ tippen, dann etwa zehnmal auf den Eintrag, der dort aufklappt.
   Die Frage „Entwicklereinstellungen zulassen?“ mit OK bestätigen.
3. Im Menü oben rechts → „Entwicklereinstellungen“ → „Unbekannte Quellen“ einschalten, sonst fehlt die Testversion in der Liste.

Jedes Mal:
1. Handy per USB verbinden, in Android Studio die Variante `debug` mit „Run“ installieren.
2. In den Android-Auto-Einstellungen, Menü oben rechts: „Server für Infotainmentsystem starten“. Nach jedem Schließen des Displays dort stoppen und neu starten,
   sonst bleibt das Fenster bei „Waiting for phone“ stehen oder schließt sich.
3. In PowerShell: `& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" forward tcp:5277 tcp:5277`
4. Danach: `& "$env:LOCALAPPDATA\Android\Sdk\extras\google\auto\desktop-head-unit.exe"`
5. Im simulierten Display die App-Übersicht öffnen und „Gespann-Lader (Test)“ antippen.

Ein Test in der Desktop Head Unit ist kein Test im Auto.

## Interner Test (Schritt 4)
1. GitHub → Actions → „Android-App bauen“ → „Run workflow“: Versionsnummer eintragen, Häkchen „Android Auto“ setzen,
   Mit Versionshinweisen landet die AAB direkt im internen Test, ohne sie liegt sie nur unter „Artifacts“.
2. Play Console → Testen und veröffentlichen → Tests → Interner Test: unter „Tester“ eine Liste nur mit dem eigenen Konto,
   dann neues Release mit der AAB anlegen und einführen. Im internen Test prüft Google den Auto-Teil nicht.
3. Den Link „Im Web teilnehmen“ am Handy öffnen, annehmen, die App aus Google Play aktualisieren, einmal öffnen und die Karte
   laden lassen. Dann mit dem Auto verbinden.
- Wer im internen Test ist, bekommt keine Alpha-Versionen mehr (zurück: internen Test verlassen, der Alpha neu beitreten).
  Ob das eigene Konto zu den 12 Alpha-Testern zählt, vorher in der Play Console prüfen
  ([Google-Hilfe](https://support.google.com/googleplay/android-developer/answer/9845334)).
