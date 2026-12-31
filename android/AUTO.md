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
- Debug: immer an. Release: nur mit der Umgebungsvariable `AUTO=true`, Standard aus.
- Bei „aus“ fehlen Code, Manifest-Einträge, Texte und die Bibliothek `androidx.car.app` ganz im Paket.
  Darum darf Code außerhalb von `src/auto` nichts aus `src/auto` oder `androidx.car.app` benutzen, sonst baut Release nicht mehr.
- Der GitHub-Workflow setzt `AUTO` nicht. **Bis Schritt 4 dort nichts mit Auto bauen:** Jeder Handstart legt ein
  GitHub-Release an, mit Versionshinweisen geht die AAB außerdem in den Alpha-Test.

## Technik (geprüft am 31.12.2026)
- `androidx.car.app` 1.8.0 (Apache 2.0, braucht Android 6). Die Bibliothek bringt ihre R8-Regeln selbst mit.
- Kategorie `androidx.car.app.category.POI`. `CHARGING` ist seit 1.3 veraltet.
- Verbinden dürfen sich nur Googles Auto-Apps (`hosts_allowlist_sample`), auch in der Testversion.
- Noch nicht eingetragen, weil noch nicht gebraucht: `androidx.car.app.MAP_TEMPLATES` (Vorlagen mit Karte).
- Google: eine Aufgabe in höchstens fünf Bildschirmen. Interner Test ohne Auto-Prüfung, geschlossener Test mit Prüfung, die
  nicht blockiert. In offenem Test und Produktion blockiert ein Mangel im Auto-Teil das ganze Update.
- Quellen: [Orte-Apps](https://developer.android.com/training/cars/apps/poi),
  [Qualitätsregeln](https://developer.android.com/docs/quality-guidelines/car-app-quality),
  [Veröffentlichen](https://developer.android.com/training/cars/distribute)

## Schritte
| Schritt | Inhalt | Stand |
|---|---|---|
| 0 | Regeln und Gerüst, leerer Bildschirm | gebaut, in der Desktop Head Unit geprüft (31.12.2026), im Auto noch nicht |
| 1 | Daten und Sortierlogik, mit Tests, ohne Oberfläche | offen |
| 2 | Liste „In der Nähe“ | offen |
| 3 | Stationsseite, Notiz, Navigieren | offen |
| 4 | Workflow für den internen Test, Fahrt im MG | offen |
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
