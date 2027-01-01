# Android-App Gespann-Lader – Regeln

Der Betreiber ist Einsteiger in der App-Entwicklung: kurz auf Deutsch erklären, was getan wird,
und vor größeren Änderungen nachfragen.

## Aufbau
- Modul `app/`, Kotlin, eine Activity: `app/src/main/java/de/gespannlader/app/MainActivity.kt`.
- Eine WebView zeigt immer die Live-Website `https://gespann-lader.de/?app=1`. Neuerungen der Website
  kommen ohne App-Update an. Die App hängt `GespannLaderApp/<version>` an den User-Agent.
- Nativ kommt nur dazu: Standortabfrage (nur bei Nutzung), Teilen (`navigator.share` wird über
  `GLNative` bereitgestellt, nur für gespann-lader.de), Auswahl „Navigieren mit“ (siehe unten), „Einfügen“ des Anmeldecodes
  (`window.glReadClipboard()`, gibt nur 6–10 Ziffern aus der Zwischenablage weiter, nur auf Knopfdruck), App-Links und „Mit Gespann-Lader öffnen“
  (ACTION_SEND), Kurzbefehle (`#nah`, `#hier`), Zurück-Taste über die WebView-Historie (die Website legt dafür einen
  Verlaufseintrag an, solange etwas offen ist, siehe „Zurück-Taste“ in app.js; neue Ansichten dort in `ebenen()` ergänzen),
  fremde Links öffnen außerhalb der App.
- Teilen und Navigieren sind getrennt. **Teilen** (für Menschen): Stationsname, bei bewerteten Stationen eine Zeile mit der Bewertung, `#s=`-Link; die App hängt nichts an
  und blendet im Teilen-Menü alles aus, was ein Navi sein kann (`NavPicker.navTargets`: geo:, Karten-, Auto-Apps, Garmin; Messenger bleiben).
  **Navigieren** (für Apps): genau eine Ortsangabe, Dezimalgrad mit Punkt, 5 Nachkommastellen, nie Grad/Minuten/Sekunden
  (OsmAnd liest sonst Unsinn). Die Website schickt `geo:LAT,LNG?q=LAT,LNG(Name)`, die App zeigt eine eigene Liste
  (`NavPicker.kt`, Formate in `NavLinks.kt`, Tests in `NavLinksTest.kt`): Apps mit `geo:` bekommen diesen Link; Karten- und
  Auto-Apps, die nur Geteiltes annehmen (z. B. VW), nur den Google-Maps-Link `search`; „Andere App …“ = Teilen-Menü nur mit den
  Koordinaten als Text, ohne die geo:-Apps von oben (OsmAnd liest geteilte Google-Links falsch, Koordinaten richtig). Eigene Liste, weil Android 16 Zusatzeinträge (EXTRA_INITIAL_INTENTS) in seiner Auswahl nicht anzeigt.
  Testmenü mit vier Formaten: langer Druck auf „Navigieren“, nur in Debug und im Play-AAB mit Häkchen „Testmenü“
  (`BuildConfig.TEST_MENU`), nie in der GitHub-APK und nie in der Produktion.
- Widget „Durchfahrt in der Nähe“ (Jetpack Glance, `NearbyWidget.kt`): die 5 nächsten grünen (siehe unten: ggf. auch türkisen) Lader vom letzten
  Standort in der App. Die App fragt dafür die Website (`window.glNearby` in app.js, nur mit `?app=1`) und speichert
  nur diese kleine Liste lokal (`WidgetStore.kt`), nie Österreich. Standort nur bei App-Nutzung, über „Aktualisieren“
  (öffnet kurz die App) oder im Fahrt-Modus (siehe unten). Tipp auf einen Lader → Route in Google Maps.
  „Aktualisieren“ und „Fahrt starten“ laufen über den nicht exportierten Eingang `.WidgetEntry` (activity-alias);
  direkt an `MainActivity` geschickt werden beide Aktionen ignoriert, damit keine andere App eine Fahrt startet.
  Einfache Spalte statt LazyColumn (Action Launcher zeigt Listen nicht an). Das WorkManager-Recht für den Start nach
  dem Hochfahren ist im Manifest entfernt.
- Bewertungsstufen und „bevorzugte“ Lader (gilt für Widget, Fahrt-Modus und eine spätere Auto-Ansicht gleich):
  Grün `ja` (Durchfahrt) → Türkis `rangieren` (ohne Abkoppeln, rein-/rausrangieren, Symbol ↩) → Gelb `eng` →
  Rot `nein` → Schwarz `ungeeignet`. Lkw-Parks mit Pkw-Freigabe ohne Bewertung sind türkis, grün nur mit Betreiberangabe.
  Bevorzugt (Liste, über der Preisgrenze sichtbar) ist Grün; ist auf der Website „Ich rangiere sicher mit Anhänger“ an
  (localStorage `gl-rangier-ok`, Standard aus), zählt Türkis gleichrangig wie Grün, sortiert nur nach Entfernung.
  Die Regel steckt allein in app.js (`isGood`, `glNearby`); die App übernimmt die Liste und färbt nur den Punkt
  (Feld `g` = `ja`/`rangieren`, `WidgetStore.Station.rang`). Nichts davon in Kotlin nachbauen. Nach dem Umschalten
  ändert sich das Widget erst beim nächsten „Aktualisieren“, im Fahrt-Modus erst bei der nächsten Fahrt.
  Farben: Grün #1F8F4E, Türkis #17A7B5 (nachts #3CC6D3).
- Fahrt-Modus (`DriveService.kt`, Regeln in `DriveRules.kt`, Tests in `DriveRulesTest.kt`): „Fahrt starten“ im Widget
  (nur dort, bewusst kein Knopf in der App) öffnet kurz die App und startet sofort einen Vordergrund-Dienst
  (Typ location, Benachrichtigung „Fahrt aktiv“ mit „Beenden“). Danach speichert die App alle grünen Lader ohne
  Österreich (`glNearby(…, true)`, Datei `fahrt.json`, wird am Ende gelöscht); wird das Laden unterbrochen, holt sie es
  beim nächsten Öffnen nach. Den Standort liefert nur der Dienst. Während der Fahrt (Lader geladen) öffnen
  „Aktualisieren“ und „Fahrt beenden“ die App nicht: Der Dienst rechnet sofort mit dem neuesten Standort.
  Zurück zum Startbildschirm so früh wie möglich (`goHome`): bei „Fahrt starten“ gleich nach dem Start des Dienstes
  (die Lader laden im Hintergrund weiter), bei „Aktualisieren“ sobald der Standort da und die Karte geladen ist.
  Widget aktualisieren: nach 5 Minuten oder 3 km (Luftlinie), **ohne Mindesttempo** (an einer Grenze von 80 km/h ist die
  erste Fassung in der Stadt gescheitert). Ende: 20 Minuten nicht schneller als 25 km/h, spätestens nach 6 Stunden.
  Akku: eine Abfrage pro Minute, ausgewogene Genauigkeit; GPS nur einmalig, wenn 5 Minuten nichts Brauchbares kam.
  Braucht den genauen Standort und erlaubte Benachrichtigungen. Positionen nur im Arbeitsspeicher, nie senden.
  Testen (Debug, `src/debug/AndroidManifest.xml`), bei laufender Fahrt: `adb shell am start-foreground-service
  -a de.gespannlader.app.DRIVE_TEST -n de.gespannlader.app.debug/de.gespannlader.app.DriveService --ez schnell true`
  (kurze Zeiten) und `--ef lat 48.1 --ef lon 11.6 --ef kmh 30` (Position vorgeben, echte Ortung ist dann aus).
  Protokoll ohne Positionen: `adb shell run-as de.gespannlader.app.debug cat no_backup/fahrt-log.txt`.
  `glNearby` gibt es nur auf der Karte mit `?app=1`; ist eine andere Seite offen, lädt „Aktualisieren“ erst die Karte.
  Sprache wie die Website: DE/EN-Wahl in der App (`gl-lang`), sonst Handysprache (Deutsch, alle anderen Englisch).
- Aus Google Maps teilen (`MapsLink.kt`): geteilter Text mit `geo:`, Maps-Adresse mit Koordinaten oder Kurzlink.
  Kurzlinks: nur Googles Weiterleitungen lesen, ohne Cookies. Mit Koordinaten → `#at=Breite,Länge` (Station ≤ 300 m
  öffnet direkt zum Bewerten). Ohne Koordinaten (Google zeigt ohne Cookies nur die Zustimmungsseite) →
  `#such=Adresse, Name`: Die Website sucht über Betreiber/Name + Postleitzahl/Ort. Google Maps schickt den Text als
  CharSequence (nicht String), darum `getCharSequenceExtra`.
- Routenplanung (Gespann-Lader Pro, `docs/gespann-lader-pro.md`): Oberfläche in `pro.js`/`pro.css` der Website, gerechnet wird in der
  Edge Function `route-planen`. Die App hängt dafür nur `GespannLaderPro/1` an den User-Agent (`BuildConfig.PRO`): in Debug an, im
  Play-AAB mit Häkchen „Pro“ im Workflow, nie in der GitHub-APK. Ohne die Kennung zeigt die Website nichts davon.
- Verbrauch spenden (`docs/verbrauch-spenden.md`): `startSpende` in app.js, nur mit der Kennung `GespannLaderApp/`, hinter dem Schalter `SPENDE_AN` (aus,
  bis Datenschutz und Einwilligung geprüft sind). Nichts davon in Kotlin. Texte der Einwilligung nur mit neuer `SPENDE_FASSUNG` ändern.
- Nur Debug-Version: `app.js`, `index.html` (Startseite), `style.css`, `pro.js` und `pro.css` aus dem Repo ersetzen die Live-Fassung (assets/webtest), damit Website-Änderungen vor
  dem Veröffentlichen getestet werden können. `adb shell am start -a de.gespannlader.app.PIN_WIDGET
  -n de.gespannlader.app.debug/de.gespannlader.app.MainActivity` bietet das Widget zum Hinzufügen an.
- Android Auto (im Aufbau, Regeln und Stand: `android/AUTO.md`): alles in `app/src/auto/`, nur mit dem Bauschalter `AUTO` in der App
  (Debug immer an, Release Standard aus). Code außerhalb davon darf nichts aus `src/auto` oder `androidx.car.app` benutzen.
- Offline übernimmt der Service Worker der Website (`/sw.js`), nicht die App.

## Feste Regeln
- Paketname `de.gespannlader.app` und den Signaturschlüssel (Alias `gespannlader`) nie ändern,
  sonst bekommen bestehende Nutzer (ab Version 1.3, damals TWA) kein Update.
- Google Play: App in der Play Console (erst geschlossener Test „Alpha“, später Produktion). Play signiert mit
  demselben Schlüssel (`gespannlader`, einmalig über `.github/workflows/play-schluessel.yml` hochgeladen), darum
  gehen Updates zwischen GitHub-APK und Play-Version. Der automatische Schutz von Google Play ist an (braucht minSdk 24).
- Upload in den Alpha-Test: `tools/play_upload.py` über den Workflow (`android/PLAY-UPLOAD.md`). Track fest auf `alpha`,
  nie automatisch in die Produktion. Das Dienstkonto hat nur Rechte für Test-Tracks.
- `VERSION_CODE` muss bei jeder Veröffentlichung steigen. Der Workflow nimmt dafür `github.run_number`.
- Versionsnummer (`versionName`) langsam hochzählen: kleine Änderungen `2.5.1`, `2.5.2`, …; neue Funktion `2.6`;
  3.0 nur auf ausdrücklichen Wunsch. Details: `android/RELEASES.md`. Website-Änderungen brauchen kein App-Release.
- Website immer von `https://gespann-lader.de` laden, nie als lokale Datei / Assets.
  Grund: Die E-Control-API (Österreich) prüft den Referer gespann-lader.de. Kein `no-referrer` setzen.
- E-Control-Daten (Österreich) nie speichern oder zwischenspeichern, auch nicht für offline. Nur live.
- Kein Tracking, keine Analyse-Bibliotheken, kein Firebase, keine Werbung, kein Push,
  keine Hintergrund-Ortung (`ACCESS_BACKGROUND_LOCATION` nie eintragen). Einzige Ausnahme von „keine
  Hintergrund-Ortung“: der vom Nutzer gestartete Fahrt-Modus mit sichtbarer Benachrichtigung und automatischem Ende.
  Nur Bibliotheken von AndroidX/Google mit freier Lizenz.
- Schlüssel, Passwörter und Secrets nie ins Repo und nie ausgeben.
- Debug-Builds haben `applicationIdSuffix ".debug"` und heißen „Gespann-Lader (Test)“,
  damit sie neben der installierten App laufen.
- `targetSdk` an die aktuelle Google-Play-Vorgabe anpassen (seit 31.08.2026: API 36).

## Bauen
- Release (signiert) nur in GitHub Actions: `.github/workflows/android.yml` mit den Secrets
  `ANDROID_KEYSTORE_B64` und `ANDROID_KEYSTORE_PASSWORD`. Er baut eine APK (→ GitHub Release)
  und ein AAB (→ Artifact, für die Play Console). Den Workflow nur so ändern, dass er weiter
  dieselben Secrets nutzt.
- Release-Titel: Ganz neue Versionen (3.0, 4.0, …) heißen nach der Gespann-Welt, z. B. „Gespann-Lader 3.0 „Deichsel““.
  Ablauf, Namensliste und bisherige Versionen: `android/RELEASES.md` (Namen dort und im Workflow gleich halten).
- Release-Version mit R8 (verkleinert und verschleiert, seit 2.5; Google Play verlangt das). Regeln in
  `app/proguard-rules.pro`. Neue Bibliotheken, Reflection oder `@JavascriptInterface` → vor dem Veröffentlichen eine
  Release-Version auf dem Handy testen (eine fehlende Regel lässt die App sonst erst beim Start abstürzen).
- Lokal: `android/` in Android Studio öffnen, Build-Variante `debug`, auf „Run“ drücken.
  Oder `gradlew assembleDebug` in `android/`.

## Technik-Stand (Dezember 2026)
- Android-Gradle-Plugin 9.5 (Kotlin ist eingebaut, kein eigenes Kotlin-Plugin), Gradle 9.9 über den
  Wrapper (`gradlew`), `compileSdk 37`, `targetSdk 36`, `minSdk 24` (Android 7, seit Version 2.4;
  vorher 23). Grund: Der automatische Schutz von Google Play braucht mindestens SDK 24. Android 6 bekommt ab 2.4
  keine Updates mehr. `androidx.webkit` ist noch 1.14, neuere Versionen wären jetzt möglich.
- Android Studio bringt Java 25 mit; Gradle 8.x läuft damit nicht, Gradle 9.1+ schon.
- Der Entwicklungs-PC hat wenig freien Speicher. Lokal bauen notfalls mit
  `-Dorg.gradle.jvmargs="-Xmx1g" -Pkotlin.compiler.execution.strategy=in-process`.
