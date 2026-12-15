# Android-App Gespann-Lader – Regeln

Der Betreiber ist Einsteiger in der App-Entwicklung: kurz auf Deutsch erklären, was getan wird,
und vor größeren Änderungen nachfragen.

## Aufbau
- Modul `app/`, Kotlin, eine Activity: `app/src/main/java/de/gespannlader/app/MainActivity.kt`.
- Eine WebView zeigt immer die Live-Website `https://gespann-lader.de/?app=1`. Neuerungen der Website
  kommen ohne App-Update an. Die App hängt `GespannLaderApp/<version>` an den User-Agent.
- Nativ kommt nur dazu: Standortabfrage (nur bei Nutzung), Teilen (`navigator.share` wird über
  `GLNative` bereitgestellt, nur für gespann-lader.de), „Einfügen“ des Anmeldecodes
  (`window.glReadClipboard()`, gibt nur 6–10 Ziffern aus der Zwischenablage weiter, nur auf Knopfdruck), App-Links und „Mit Gespann-Lader öffnen“
  (ACTION_SEND), Kurzbefehle (`#nah`, `#hier`), Zurück-Taste über die WebView-Historie,
  fremde Links öffnen außerhalb der App.
- Widget „Durchfahrt in der Nähe“ (Jetpack Glance, `NearbyWidget.kt`): die 5 nächsten grünen Lader vom letzten
  Standort in der App. Die App fragt dafür die Website (`window.glNearby` in app.js, nur mit `?app=1`) und speichert
  nur diese kleine Liste lokal (`WidgetStore.kt`), nie Österreich. Standort nur bei App-Nutzung, über „Aktualisieren“
  (öffnet kurz die App) oder im Fahrmodus (siehe unten). Tipp auf einen Lader → Route in Google Maps.
  Einfache Spalte statt LazyColumn (Action Launcher zeigt Listen nicht an). Das WorkManager-Recht für den Start nach
  dem Hochfahren ist im Manifest entfernt.
- Fahrmodus (`DriveService.kt`): „Fahrt starten“ im Widget öffnet kurz die App, speichert alle grünen Lader ohne
  Österreich (`glNearby(…, true)`, Datei `fahrt.json`, wird am Ende gelöscht) und startet einen Vordergrund-Dienst
  (Typ location, mit Benachrichtigung). Regel (`DriveRules`): über 80 km/h alle 5 Minuten die 5 nächsten Lader
  (Luftlinie) ins Widget; nach 30 Minuten ohne schnelle Fahrt Ende. Nie von selbst starten. Braucht den genauen Standort.
  Testen (Debug): Fahrt starten, dann `adb shell am start -a de.gespannlader.app.DRIVE_TEST -n … --ef lat 48.1 --ef lon 11.6 --ef kmh 95`.
  `glNearby` gibt es nur auf der Karte mit `?app=1`; ist eine andere Seite offen, lädt „Aktualisieren“ erst die Karte.
  Sprache wie die Website: DE/EN-Wahl in der App (`gl-lang`), sonst Handysprache (Deutsch, alle anderen Englisch).
- Aus Google Maps teilen (`MapsLink.kt`): geteilter Text mit `geo:`, Maps-Adresse mit Koordinaten oder Kurzlink.
  Kurzlinks: nur Googles Weiterleitungen lesen, ohne Cookies. Mit Koordinaten → `#at=Breite,Länge` (Station ≤ 300 m
  öffnet direkt zum Bewerten). Ohne Koordinaten (Google zeigt ohne Cookies nur die Zustimmungsseite) →
  `#such=Adresse, Name`: Die Website sucht über Betreiber/Name + Postleitzahl/Ort. Google Maps schickt den Text als
  CharSequence (nicht String), darum `getCharSequenceExtra`.
- Nur Debug-Version: `app.js` aus dem Repo ersetzt die Live-Fassung (assets/webtest), damit Website-Änderungen vor
  dem Veröffentlichen getestet werden können. `adb shell am start -a de.gespannlader.app.PIN_WIDGET
  -n de.gespannlader.app.debug/de.gespannlader.app.MainActivity` bietet das Widget zum Hinzufügen an.
- Offline übernimmt der Service Worker der Website (`/sw.js`), nicht die App.

## Feste Regeln
- Paketname `de.gespannlader.app` und den Signaturschlüssel (Alias `gespannlader`) nie ändern,
  sonst bekommen bestehende Nutzer (ab Version 1.3, damals TWA) kein Update.
- `VERSION_CODE` muss bei jeder Veröffentlichung steigen. Der Workflow nimmt dafür `github.run_number`.
- Website immer von `https://gespann-lader.de` laden, nie als lokale Datei / Assets.
  Grund: Die E-Control-API (Österreich) prüft den Referer gespann-lader.de. Kein `no-referrer` setzen.
- E-Control-Daten (Österreich) nie speichern oder zwischenspeichern, auch nicht für offline. Nur live.
- Kein Tracking, keine Analyse-Bibliotheken, kein Firebase, keine Werbung, kein Push,
  keine Hintergrund-Ortung (`ACCESS_BACKGROUND_LOCATION` nie eintragen). Einzige Ausnahme vom „nur bei offener App“:
  der vom Nutzer gestartete Fahrmodus mit sichtbarer Benachrichtigung.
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
- Lokal: `android/` in Android Studio öffnen, Build-Variante `debug`, auf „Run“ drücken.
  Oder `gradlew assembleDebug` in `android/`.

## Technik-Stand (Dezember 2026)
- Android-Gradle-Plugin 9.5 (Kotlin ist eingebaut, kein eigenes Kotlin-Plugin), Gradle 9.9 über den
  Wrapper (`gradlew`), `compileSdk 37`, `targetSdk 36`, `minSdk 23` (wie Version 1.3 – nicht erhöhen,
  sonst verlieren Android-6-Nutzer ihre Updates; deshalb `androidx.webkit` 1.14, neuere brauchen minSdk 24).
- Android Studio bringt Java 25 mit; Gradle 8.x läuft damit nicht, Gradle 9.1+ schon.
- Der Entwicklungs-PC hat wenig freien Speicher. Lokal bauen notfalls mit
  `-Dorg.gradle.jvmargs="-Xmx1g" -Pkotlin.compiler.execution.strategy=in-process`.
