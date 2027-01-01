# Android-App – Versionen und Releases

## So wird veröffentlicht
1. Alles auf `main` pushen (startet nur einen Probebau, nichts wird veröffentlicht).
2. GitHub → Actions → „Android-App bauen“ → „Run workflow“, Versionsnummer eintragen (z. B. `2.3`).
3. Der Workflow erstellt das Release mit Tag `app-v<Version>` und der APK selbst. Tags nicht von Hand anlegen.
   Das Häkchen „Pro“ baut die Routenplanung ins AAB ein (ab 3.0 immer setzen), die GitHub-APK hat sie nie.
   Das Häkchen „Testmenü“ nur für den geschlossenen Test bei Google Play setzen; es wirkt nur auf die AAB, nie auf die APK.
4. Google Play: Sind beim Start „Versionshinweise für Google Play“ eingetragen, lädt der Workflow die AAB selbst in den
   Alpha-Test und reicht sie ein (Einrichtung und Hilfe: `android/PLAY-UPLOAD.md`). Sonst liegt sie am Workflow-Lauf („Artifacts“).
5. Neuerungen auf der Website eintragen: „Was ist neu?“ in `tools/neu.html` **und** `neu/index.html`
   (`neu/index.html` wird nachts aus `tools/neu.html` neu erzeugt), Datum in `sitemap.xml`,
   Versionsliste auf `app/index.html`.

Eine Versionsnummer gibt es nur einmal: Ist ein Release schon veröffentlicht, bekommt der nächste Stand die nächste Nummer.

## Welche Nummer? (seit 19.12.2026: langsam hochzählen)
- **Kleine Änderung** (Fehler behoben, Text, Kleinigkeit, technische Vorgabe): letzte Stelle, `2.5` → `2.5.1` → `2.5.2`.
- **Neue Funktion**, die Nutzer bemerken (z. B. neues Widget, neuer Modus): mittlere Stelle, `2.5.2` → `2.6`.
- **Große neue Version** (3.0, 4.0, …) nur, wenn der Betreiber das ausdrücklich will.
- Änderungen nur an der Website (app.js, style.css, Daten) brauchen gar kein App-Release: Die App lädt die Live-Website.

## Namen für ganz neue Versionen
Ganz neue Versionen (3.0, 4.0, …) heißen nach der Gespann-Welt, z. B. „Gespann-Lader 3.0 „Deichsel“ (Android)“.
Zwischenversionen (3.1, 3.2, …) bleiben ohne Namen. Der Workflow setzt den Titel selbst
(Schritt „Veröffentlichen“ in `.github/workflows/android.yml`); Änderungen an den Namen dort und hier eintragen.

| Version | Name | Bedeutung |
|---|---|---|
| 3.0 | Deichsel | Zugstange des Anhängers |
| 4.0 | Stützrad | Rad vorne an der Deichsel |
| 5.0 | Vorzelt | Zelt vor dem Wohnwagen |
| 6.0 | Kugelkopf | Kupplungskugel am Zugfahrzeug |
| 7.0 | Stellplatz | Platz für Wohnwagen und Wohnmobil |
| 8.0 | Rangierhilfe | Motor zum Rangieren des Wohnwagens |
| 9.0 | Schlingerkupplung | Kupplung gegen Pendeln |
| 10.0 | Weltenbummler | – |

Ab 11.0 gibt es noch keinen Namen: vorher hier und im Workflow ergänzen.

## Bisherige Versionen
| Version | Datum | Inhalt |
|---|---|---|
| 3.0.1 | 29.12.2026 | Stations-Link öffnet die Station auch, wenn Android die App im Hintergrund beendet hatte (vorher nur die Übersichtskarte); sonst wie 3.0 |
| 3.0 „Deichsel“ | 29.12.2026 | Routenplanung (Pro) mit Wahl der Navi-App und Führung Stopp für Stopp, nur im Play-AAB; die APK ist im Funktionsumfang wie 2.5.5 |
| 2.5.5 | 24.12.2026 | Neubau für Google Play mit höherem `VERSION_CODE`, App-Code wie 2.5.4 (Einreichen von 2.5.4 scheiterte mit Fehler 400) |
| 2.5.4 | 23.12.2026 | „Fahrt starten“ und „Aktualisieren“ nur noch vom eigenen Widget auslösbar, nicht mehr von anderen Apps |
| 2.5.3 | 21.12.2026 | Eigene Auswahl „Navigieren mit“, „Andere App …“ teilt nur Koordinaten, keine Navi-Apps unter „Station teilen“; Testmenü für Navi-Formate nur im Play-AAB |
| 2.5.1 | 20.12.2026 | Knopf „Navi-App“ (geo:-Link mit Auswahl der Navi-Apps), Google-Maps-Link beim Teilen einer Station |
| 2.5 | 18.12.2026 | R8 an (Google-Play-Vorgabe): Code verkleinert und verschleiert, Download unter 1 MB |
| 2.4 | 17.12.2026 | Erste Version für Google Play; braucht jetzt Android 7 oder neuer |
| 2.3 | 17.12.2026 | Neue Bewertungsstufe türkis (rangieren nötig) im Widget, mit Schalter „Ich rangiere sicher mit Anhänger“ |
| 2.2 | 17.12.2026 | Fahrt-Modus im Widget: unterwegs alle 5 Minuten oder 3 km die nächsten Lader |
| 2.1 | 14.12.2026 | Widget „Durchfahrt in der Nähe“, Teilen aus Google Maps |
| 2.0 | 14.12.2026 | Native App mit WebView, Anmeldecode einfügen |
| 1.3 | 30.11.2026 | Standort wieder über Chrome wie in 1.1 |
| 1.2 | 30.11.2026 | Standortfreigabe über die App (zurückgezogen) |
| 1.1 | 29.11.2026 | Neues App-Symbol |
| 1.0 | 29.11.2026 | Erste Version |
