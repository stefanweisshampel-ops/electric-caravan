# Verbrauch spenden

Freiwillige Datenspende: Nach der Fahrt tragen Nutzer der App ein, wie viel ihr Gespann wirklich gebraucht hat. Später soll die
Routenplanung damit Neulingen sagen können, ob ihr angenommener Verbrauch realistisch ist. **Auswertung und Empfehlungen gibt es noch nicht.**

Stand: gebaut, **Schalter aus**. Das SQL ist seit 01.01.2027 in Supabase ausgeführt; Speichern, Ansehen und Löschen sind mit der Test-App geprüft.

## Aufbau
- `app.js`, `startSpende()`: Formular, „Meine Spenden“, Nachfrage, Einträge in „Konto & Info“. `pro.js`: Zeile unter dem Plan, Merker nach der Planung.
- Sichtbar nur mit `SPENDE_AN = true` **und** der Kennung `GespannLaderApp/`. Das blendet nur aus, es ist kein Schutz. Geprüft wird in der Datenbank.
- `supabase/verbrauch-spenden.sql`: Tabelle `verbrauchsspenden`, Funktion `verbrauch_spenden` (einziger Weg zum Speichern; Konto, Grenzen,
  höchstens 10 je Konto und Tag). Jeder sieht und löscht nur eigene Einträge. Ändern = löschen und neu eintragen. Mit dem Konto verschwinden die Spenden.
- Der Zeitpunkt steht nur als Monat in der Spende. Für das Tageslimit zählt `verbrauchsspenden_zaehler` Konto, Tag und Anzahl;
  ältere Tage werden bei der nächsten Spende gelöscht.

## Mehrere Touren
Jede Tour ist eine eigene Spende, auch mit anderem Auto oder Anhänger. Für die spätere Auswertung heißt das: Die Mindestzahl je Gruppe muss
verschiedene Konten zählen, nicht Einträge. Gespeichert ist der Monat der Spende, nicht der Monat der Fahrt.

## Nachfrage
- Oben im Formular „Route planen“, sobald man an einem anderen Tag als zuletzt wieder plant, egal wie viel später. Mehrere Planungen an einem
  Tag zählen als eine. Je Planung wird einmal gefragt: Wer die Routenplanung schließt oder neu plant, sieht die Frage zu dieser Fahrt nicht wieder.
- Nach zweimal „Nicht jetzt“ oder ✕ nie wieder; dann entfällt auch die Zeile unter dem Plan. Nach einer Spende erst wieder nach der nächsten Planung.
- Kein Merker bei einem Plan mit Lücke.

Auf dem Gerät (localStorage), nichts davon wird gesendet, außer man schickt das Formular ab:

- `gl-spende-merker`: Datum, angenommener Verbrauch (kWh/100 km), Akkugröße. Weg nach der Spende, sonst ersetzt ihn die nächste Planung.
- `gl-spende-regeln`: Zahl der Absagen, Datum der zuletzt nachgefragten Planung.
- `gl-spende-entwurf`: angefangenes Formular, falls Android die App beim Holen des Anmeldecodes beendet. Weg nach der Spende oder nach einem Tag
  (gelöscht wird beim nächsten Öffnen der App). Die Einwilligung steht nie darin.
- `gl-spende-gespann`: Auto, Anhänger (ohne Gewicht), Verbrauch ohne Anhänger, Akkugröße und Einheit der letzten Spende, zum Vorausfüllen der nächsten.
  Weg beim Abmelden und wenn die letzte eigene Spende gelöscht ist.

## Einwilligung
Jede Spende enthält die Fassung (`SPENDE_FASSUNG` und Sprache). Bei jeder Änderung am Text die Fassung erhöhen und den alten Text hier stehen lassen.

### Fassung `2027-01-de`
> Ich bin einverstanden, dass Gespann-Lader meine Angaben auswertet und daraus Empfehlungen und Übersichten erstellt, auch mit Hilfe von KI-Diensten. Zusammengefasst und ohne Bezug zu meinem Namen oder Konto dürfen die Ergebnisse an Dritte weitergegeben werden, zum Beispiel an Navi-Apps, Automobil- und Anhängerhersteller. Eine solche Weitergabe kann auch gegen Entgelt erfolgen, etwa um zum Erhalt des Projekts beizutragen.

> Gespeichert mit deinem Konto, damit du deine Einträge löschen kannst. Start, Ziel und Route fragen wir nicht ab. Unter „Meine Spenden“ kannst du löschen und damit deine Einwilligung widerrufen. Was schon in Auswertungen oder bei Dritten ist, lässt sich nicht zurückholen.

### Fassung `2027-01-en`
> I agree that Gespann-Lader may analyse my details and use them to create recommendations and overviews, also with the help of AI services. In aggregated form and without reference to my name or account, the results may be passed on to third parties, for example navigation apps and car and trailer manufacturers. This may also be done for a fee, for example to help keep the project going.

> Stored with your account so that you can delete your entries. We don’t ask for start, destination or route. Under “My donations” you can delete entries and thereby withdraw your consent. What is already part of analyses or with third parties cannot be taken back.

## Vor dem Einschalten
1. Einwilligung prüfen lassen. Offen: Ein Häkchen deckt Auswertung **und** Weitergabe gegen Entgelt ab; möglicherweise braucht es zwei.
   Bei den KI-Diensten klären, welche es sind und ob sie Angaben mit Kontobezug sehen (besser nicht).
2. Datenschutzerklärung ergänzen (Entwurf unten).
3. `SPENDE_AN = true`, Versionsnummer von `app.js` in `index.html` erhöhen.

### Google Play: „Datensicherheit“ (am 01.01.2027 geprüft, nichts zu ändern)
Die Spende fällt unter „Andere von Nutzern erstellte Inhalte“. Dort steht wegen der Bewertungen schon: erhoben, nicht geteilt, dauerhaft gespeichert,
freiwillig, Zweck „Funktionen der App“. Das passt auch für die Spende, **solange zwei Bedingungen gelten**:

- Weitergegeben werden nur Ergebnisse, die sich keiner Person mehr zuordnen lassen. Dann ist es nach Googles Regeln kein „Teilen“. Zusammenfassen allein
  reicht dafür nicht: Bei einem seltenen Gespann kann auch ein Mittelwert auf eine Person zeigen. Also Mindestzahl je Gruppe, keine Kontokennung.
  Personenbezogene Daten zu verkaufen verbietet Google Play ganz.
- KI-Dienste arbeiten nur im Auftrag von Gespann-Lader und nutzen die Daten nicht für eigene Zwecke.

Ändert sich daran etwas, muss „Geteilt“ angekreuzt werden.

### Entwurf für die Datenschutzerklärung (ungeprüft)
Abschnitt 5, neuer Punkt:

> **Verbrauch spenden (nur Android-App, freiwillig):** Wenn du uns deinen Verbrauch spendest, speichern wir die Angaben aus dem Formular (Auto, Anhänger, Verbrauch, Tempo, Gelände, Strecke in Kilometern und deine freiwilligen Angaben) mit deiner Nutzerkennung, dem Monat und der Fassung des Einwilligungstexts. Start, Ziel und Route fragen wir nicht ab. Wir werten die Angaben aus und erstellen daraus Empfehlungen und Übersichten, auch mit Hilfe von KI-Diensten [Anbieter nennen]. Zusammengefasste Ergebnisse ohne Bezug zu deinem Namen oder Konto können wir an Dritte weitergeben, auch gegen Entgelt. Rechtsgrundlage ist deine Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Du kannst sie jederzeit widerrufen, indem du den Eintrag unter „Meine Spenden“ löschst; die bis dahin erfolgte Verarbeitung bleibt rechtmäßig. Die Spenden bleiben gespeichert, bis du sie oder dein Konto löschst. Um höchstens 10 Spenden am Tag zuzulassen, zählen wir außerdem Nutzerkennung, Tag und Anzahl; ältere Tage werden bei der nächsten Spende eines beliebigen Nutzers gelöscht.

Abschnitt 6, Ergänzung:

> Nach einer Routenplanung merkt sich die App auf deinem Gerät Datum, angenommenen Verbrauch und Akkugröße, um dich bei der nächsten Planung einmal nach deinem echten Verbrauch zu fragen. Die nächste Planung ersetzt diese Angaben, eine Spende löscht sie. Außerdem merkt sie sich, ob du schon gefragt wurdest und wie oft du abgelehnt hast. Ein angefangenes Spendenformular bleibt bis zum Absenden, höchstens einen Tag, auf deinem Gerät. Nach einer Spende bleiben die Angaben zu Auto und Anhänger dort gespeichert, um das nächste Formular vorauszufüllen, bis du dich abmeldest oder deine letzte Spende löschst.

Auch der Satz „Ein Konto brauchst du nur zum Bewerten“ (Abschnitt 2) stimmt dann nicht mehr.

## Testen mit der Test-App (Debug)
Die Test-App nimmt `app.js`, `pro.js` und `style.css` aus dem Repo. Handy per USB anschließen, App öffnen, in Chrome am PC `chrome://inspect`
→ „Gespann-Lader (Test)“ → inspect → Console:

```js
localStorage.setItem('gl-spende-test', 'true'); location.reload();       // einschalten, nur auf diesem Gerät
localStorage.removeItem('gl-spende-test'); location.reload();            // wieder ausschalten

// Nachfrage sofort statt an einem anderen Tag: erst eine Route planen, dann die Planung um einen Tag zurückdatieren,
// danach in der App „Route planen“ öffnen
m = JSON.parse(localStorage['gl-spende-merker']); d = new Date(Date.parse(m.datum) - 864e5);
m.datum = d.toISOString().slice(0, 10); localStorage['gl-spende-merker'] = JSON.stringify(m); location.reload();

localStorage.removeItem('gl-spende-regeln'); location.reload();          // Absagen und „schon gefragt“ vergessen
```
