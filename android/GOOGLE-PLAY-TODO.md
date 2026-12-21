# Google Play – offene Punkte

Stand: 18.12.2026. Version 2.4 (versionCode 28) ist im geschlossenen Test „Alpha“ und seit 17.12.2026 bei Google in Prüfung.

## Jetzt: Prüfung abwarten

- [ ] Ergebnis der Prüfung abwarten (laut Google meist bis zu 7 Tage, Nachricht per E-Mail und in der Play Console).
- [ ] Falls abgelehnt: Grund lesen, beheben, erneut einreichen.
- [ ] Falls Google den Videolink nicht akzeptiert (Erklärung „Berechtigungen für Dienste im Vordergrund“, derzeit ein Google-Fotos-Link): Video bei YouTube als „Nicht gelistet“ hochladen und den Link austauschen.

## Nach der Freigabe: Testphase

- [ ] Mindestens 12 Tester finden. Ablauf für Tester:
  1. Der Gruppe beitreten: https://groups.google.com/g/gespann-lader-tester
  2. Test beitreten: https://play.google.com/apps/testing/de.gespannlader.app
  3. App aus Google Play installieren und 14 Tage installiert lassen.
- [ ] Selbst prüfen, ob der Opt-in-Link funktioniert und die App aus Google Play installiert werden kann.
- [ ] Feedback der Tester sammeln (geht an info@gespann-lader.de).
- [ ] Nach 14 Tagen mit mindestens 12 Testern: Zugang zur Produktion beantragen (Play Console → Dashboard). Google fragt dabei nach dem Test, z. B. wie Tester gefunden wurden und was geändert wurde.

## Produktion

- [ ] **AAB für die Produktion ohne Testmenü bauen:** im Workflow „Android-App bauen“ das Häkchen „Testmenü“ nicht setzen. Der Name des Artifacts darf nicht auf `-mit-testmenue` enden. Ein AAB aus dem geschlossenen Test mit Testmenü nicht in die Produktion übernehmen.
- [ ] Release für die Produktion erstellen (neues AAB ohne Testmenü, siehe oben), Länder wählen, einreichen.
- [ ] Website anpassen, sobald die App im Play Store ist:
  - `app/index.html`: Der Satz „Die App ist nicht im Play Store …“ stimmt dann nicht mehr. Play-Store-Link ergänzen; APK-Download und Obtainium als Alternative behalten.
  - Startseite / „Was ist neu?“ (`neu/index.html`): Hinweis auf den Play Store.
- [ ] Englischen Store-Eintrag (en-US) ergänzen, da die App in ganz Europa angeboten wird.

## Prüfkonto (Anmeldung für Prüfer)

- [ ] Prüfer-Anmeldung einmal selbst testen: gespann-lader.de → Personen-Symbol → „Anmeldung für Prüfer“.
- [ ] Konto pruefer@gespann-lader.de in Supabase nie löschen und das Passwort nicht ändern, ohne es auch in der Play Console (App-Inhalte → Anmeldedaten) zu ändern. Google prüft damit jedes Update.
- [ ] Bewertungen, die Prüfer mit diesem Konto abgeben, ab und zu kontrollieren und ggf. löschen.

## Store-Eintrag verbessern (optional)

- [ ] Echte Handy-Screenshots statt der Website-Screenshots (derzeit 3 Stück mit 742 × 1320 px). Damit Google die App bewerben kann, braucht es mindestens 4 Screenshots mit mindestens 1080 px auf jeder Seite; erlaubt sind bis zu 8. Am besten auch einer vom Widget und vom Fahrt-Modus.

## Datenschutz und Erklärungen aktuell halten

- [ ] Datenschutzerklärung prüfen: Dort steht, der Suchpunkt für E-Control (Österreich) werde auf etwa 1 km gerundet. `app.js` schickt aber 4 Nachkommastellen (etwa 11 m). Text oder Code angleichen.
- [ ] Bei jeder Änderung an Datenerhebung, Berechtigungen oder Fahrt-Modus die Erklärungen in der Play Console anpassen:
  - Datensicherheit (Standort, E-Mail, Nutzer-ID, Bewertungen)
  - Berechtigungen für Dienste im Vordergrund (Fahrt-Modus, Video zeigt den aktuellen Ablauf)
  - Anmeldedaten für Prüfer
- [ ] Bei späterer Monetarisierung (Werbung, Abo, In-App-Käufe) vorher klären: Werbe-Erklärung, Werbe-ID, Datensicherheit, Zahlungsprofil, ggf. Zielgruppe. Achtung: „Keine Werbung“ steht derzeit in der Beschreibung und in den Regeln (`android/CLAUDE.md`).

## Jedes Update über Google Play

- [ ] Nur für Tester: Mit dem Häkchen „Testmenü“ zeigt ein langer Druck auf „Navigieren“ vier Navi-Formate zum Ausprobieren. Sobald klar ist, welche Formate funktionieren, das Testmenü wieder ausbauen (`TEST_MENU`, `NavPicker.showTestMenu`).
- [ ] Release wie bisher über GitHub Actions bauen (`.github/workflows/android.yml`); der `VERSION_CODE` steigt automatisch.
- [ ] Das AAB aus dem Artifact in der Play Console hochladen (erst „Alpha“, später Produktion), Versionshinweise in de-DE eintragen, einreichen.
- [ ] Versionshinweise in der Play Console in diesem Format eintragen (jede Sprache in eigenen Zeilen):

  ```
  <de-DE>
  Text
  </de-DE>
  ```
- [ ] `targetSdk` jährlich an die Google-Play-Vorgabe anpassen (aktuell API 36).

## Neue Funktionen

- [ ] Ansicht für Android Auto entwickeln. Die FAQ (`tools/faq.html`, Frage 24) kündigt sie als „in Arbeit“ an; im Code gibt es dazu noch nichts. Welche Lader sie zeigt, regelt `android/CLAUDE.md` (Bewertungsstufen und „bevorzugte“ Lader).

## Technik (optional)

- [ ] Warnung „keine Offenlegungsdatei“ ignorieren, solange kein R8/ProGuard genutzt wird. Wird R8 später eingeschaltet, die `mapping.txt` mit hochladen.
- [ ] `androidx.webkit` aktualisieren: Seit minSdk 24 sind neuere Versionen möglich.
