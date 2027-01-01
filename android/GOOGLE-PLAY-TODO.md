# Google Play – offene Punkte

Stand: 31.12.2026. Im geschlossenen Test „Alpha“ ist 2.5.5 (62) live. 3.0.1 „Deichsel“ (78) wartet auf das Einreichen.

## Jetzt: 3.0.1 einreichen (blockiert)

- [ ] Einreichen scheitert mit HTTP 400 „Precondition check failed“, Ursache unbekannt. Antwort von Google auf das Support-Ticket abwarten
      (bis etwa 07.01.2027). Kein zweites Ticket, nicht wiederholt klicken. Alle Versuche: `play-submit-log.md` (nur lokal).
- [ ] Danach zusammen einreichen: 3.0.1 (78), Datensicherheit (genauer Standort ergänzt), englischer Store-Eintrag. Alle drei sind gespeichert.
- [ ] Nach der Freigabe selbst auf „Veröffentlichen“ klicken (verwaltete Veröffentlichung ist an).
- [ ] PR #48 (Versionsliste, „Was ist neu?“, nächste Version 3.0.2) erst mergen, wenn Tester 3.0.1 bei Google Play bekommen.

## Testphase

- [x] 2.4 freigegeben (18.12.2026), Erklärung „Dienste im Vordergrund“ mit Video angenommen.
- [x] Mindestens 12 Tester gefunden (27.12.2026: 12 Tester seit 7 Tagen, 14 angemeldet). Ablauf für neue Tester:
  1. Der Gruppe beitreten: https://groups.google.com/g/gespann-lader-tester
  2. Test beitreten: https://play.google.com/apps/testing/de.gespannlader.app
  3. App aus Google Play installieren und 14 Tage installiert lassen.
- [x] Opt-in-Link und Installation aus Google Play selbst geprüft.
- [ ] Feedback der Tester sammeln (geht an info@gespann-lader.de).
- [ ] **Ab 04.01.2027:** Zugang zur Produktion beantragen (Play Console → Dashboard), vorher prüfen, ob 14 Tage mit mindestens 12 Testern
      erreicht sind. Google fragt nach dem Test, z. B. wie Tester gefunden wurden und was geändert wurde.

## Routenplanung (Pro)

Am 30.12.2026 auf dem Pixel 9 mit der Test-App geprüft:

- [x] Benachrichtigung Stopp für Stopp mit Waze: weiter, „Nochmal“, Ziel, „Beenden“, auch wenn Android die App beendet hat.
- [x] Seite ohne Netz: zeigt den zuletzt geänderten Plan, „Navigieren“ öffnet die App-Auswahl. Geprüft über eine Unterseite, weil die Test-App
      die Startseite selbst mitbringt.
- [x] 90/100 % und „Übernehmen“: Hamburg–München, alle 36 Varianten nachgerechnet, in Ordnung.

Gefunden:

- [x] „An mehreren Stopps mehr laden“ stürzte ab, wenn ein Folgestopp keine Alternativen hatte (Oulu–Tromsø, 45 kWh). Behoben in `pro.js`
      am 31.12.2026, mit Test. Kommt mit dem Mergen auf die Website, kein App-Update nötig.
- [ ] Dieselbe Alternative steht doppelt da, wenn das Register eine Station zweimal führt (OKQ8 Övertorneå, Schweden).
- [ ] „Navigieren mit“ zeigt auch Apps, die nicht navigieren (Threema, Bolt, Öffi), weil sie `geo:`-Links annehmen. Entscheiden, ob ausblenden.
- [ ] Die Seite ohne Netz gibt es nur auf Deutsch (`sw.js`).

Danach:

- [ ] Vor dem Verkauf: Lizenzen klären (Routen CC BY-SA 4.0, Stationsdaten), Google Play Billing, „Kostenlos“ in beiden Store-Einträgen ändern.
      Siehe `docs/gespann-lader-pro.md`.

## Produktion

- [ ] **AAB für die Produktion ohne Testmenü bauen:** im Workflow „Android-App bauen“ das Häkchen „Testmenü“ nicht setzen. Der Name des Artifacts darf nicht auf `-mit-testmenue` enden. Ein AAB aus dem geschlossenen Test mit Testmenü nicht in die Produktion übernehmen.
- [ ] Release für die Produktion erstellen (neues AAB ohne Testmenü, siehe oben), Länder wählen, einreichen.
- [ ] Website anpassen, sobald die App im Play Store ist:
  - `app/index.html`: Der Satz „Die App ist nicht im Play Store …“ stimmt dann nicht mehr. Play-Store-Link ergänzen; APK-Download und Obtainium als Alternative behalten.
  - Startseite / „Was ist neu?“ (`neu/index.html`): Hinweis auf den Play Store.
- [x] Englischer Store-Eintrag (en-US, „Gespann-Lader: EV Towing“) am 30.12.2026 gespeichert, Texte in `android/play/store-eintrag-en-US.md`.

## Prüfkonto (Anmeldung für Prüfer)

- [ ] Prüfer-Anmeldung einmal selbst testen: gespann-lader.de → Personen-Symbol → „Anmeldung für Prüfer“.
- [ ] Konto pruefer@gespann-lader.de in Supabase nie löschen und das Passwort nicht ändern, ohne es auch in der Play Console (App-Inhalte → Anmeldedaten) zu ändern. Google prüft damit jedes Update.
- [ ] Bewertungen, die Prüfer mit diesem Konto abgeben, ab und zu kontrollieren und ggf. löschen.

## Store-Eintrag verbessern (optional)

- [ ] Echte Handy-Screenshots statt der Website-Screenshots (derzeit 3 Stück mit 742 × 1320 px). Damit Google die App bewerben kann, braucht es mindestens 4 Screenshots mit mindestens 1080 px auf jeder Seite; erlaubt sind bis zu 8. Am besten auch einer vom Widget und vom Fahrt-Modus. Dazu englische
      Screenshots, der Eintrag en-US zeigt bisher die deutschen.

## Datenschutz und Erklärungen aktuell halten

- [x] Suchpunkt für E-Control (Österreich): `app.js` rundet jetzt auf 2 Nachkommastellen (etwa 1 km), wie in der Datenschutzerklärung.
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

- [ ] Ansicht für Android Auto entwickeln (nächster großer Schritt von Pro). Die FAQ (`tools/faq.html`, Frage 24) kündigt sie als „in Arbeit“ an; im Code gibt es dazu noch nichts. Welche Lader sie zeigt, regelt `android/CLAUDE.md` (Bewertungsstufen und „bevorzugte“ Lader).
- [ ] Verbrauch spenden (freiwillig, nur App): gebaut, aber ausgeschaltet. Was vor dem Einschalten nötig ist, steht in `docs/verbrauch-spenden.md`
      (Einwilligung prüfen, Datenschutzerklärung). Die Tabelle in Supabase gibt es schon.
  - Datensicherheit in der Play Console: am 01.01.2027 geprüft, die Angaben passen schon (Bedingungen in der Doku).
  - Später: Auswertung und Vorschlag im Planer. Als Spanne und erst ab einer Mindestzahl ähnlicher Gespanne, Ausreißer aussortieren. Bis dahin
    vorsichtige Richtwerte je Anhängerart. Andere sehen nur zusammengefasste Werte, nie einzelne Spenden.

## Technik (optional)

- [ ] Warnung „keine Offenlegungsdatei“ ignorieren, solange kein R8/ProGuard genutzt wird. Wird R8 später eingeschaltet, die `mapping.txt` mit hochladen.
- [ ] `androidx.webkit` aktualisieren: Seit minSdk 24 sind neuere Versionen möglich.
