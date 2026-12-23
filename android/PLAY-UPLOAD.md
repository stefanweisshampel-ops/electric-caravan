# Automatischer Upload in den Alpha-Test bei Google Play

Der Workflow „Android-App bauen“ kann die AAB selbst in den geschlossenen Test „Alpha“ laden und zur Überprüfung
einreichen (`tools/play_upload.py`). In die Produktion lädt er nie etwas, das geht nur von Hand in der Play Console.

## Einmalig einrichten
1. **Google-Cloud-Projekt:** <https://console.cloud.google.com> mit dem Google-Konto der Play Console öffnen, oben ein neues
   Projekt anlegen, z. B. „gespann-lader-play“. Kostet nichts, ein Zahlungskonto ist nicht nötig.
2. **Schnittstelle einschalten:** „APIs & Dienste“ → „Bibliothek“ → nach „Google Play Android Developer API“ suchen → „Aktivieren“.
3. **Dienstkonto anlegen:** „IAM & Verwaltung“ → „Dienstkonten“ → „Dienstkonto erstellen“, Name z. B. `play-upload`.
   Keine Rollen im Cloud-Projekt vergeben. Die E-Mail-Adresse des Dienstkontos kopieren (endet auf `.iam.gserviceaccount.com`).
4. **Schlüssel erstellen:** Dienstkonto öffnen → „Schlüssel“ → „Schlüssel hinzufügen“ → „Neuen Schlüssel erstellen“ → JSON.
   Die Datei wird heruntergeladen. Sie ist wie ein Passwort: nicht ins Repo legen, nicht verschicken, in keinen Chat kopieren.
5. **In der Play Console berechtigen:** „Nutzer und Berechtigungen“ → „Neue Nutzer einladen“ → Adresse des Dienstkontos.
   Unter „App-Berechtigungen“ nur Gespann-Lader hinzufügen und nur diese beiden Rechte setzen:
   App-Informationen ansehen (nur Lesezugriff) und Apps in Test-Tracks veröffentlichen.
   **Nicht** das Recht für die Produktion und keine Kontoberechtigungen.
6. **Secret in GitHub:** Repo → „Settings“ → „Secrets and variables“ → „Actions“ → „New repository secret“,
   Name `PLAY_SERVICE_ACCOUNT_JSON`, als Wert den ganzen Inhalt der JSON-Datei einfügen.
7. Die JSON-Datei auf dem PC löschen, auch aus dem Papierkorb. Bei Verlust einfach einen neuen Schlüssel erstellen.

Neue Berechtigungen wirken bei Google manchmal erst nach einiger Zeit. Kommt „HTTP 401“ oder „HTTP 403“, später noch einmal versuchen.

## Benutzen
GitHub → Actions → „Android-App bauen“ → „Run workflow“: Versionsnummer eintragen und bei „Versionshinweise für Google Play“
kurz auf Deutsch schreiben, was neu ist (höchstens 500 Zeichen). Bleibt das Feld leer, wird nur auf GitHub veröffentlicht.

## Wenn es nicht klappt
- Schlägt nur der Schritt für Google Play fehl, ist das GitHub-Release trotzdem fertig. Nach dem Beheben am selben Lauf
  „Re-run failed jobs“ wählen, dann wird dieselbe AAB hochgeladen. Nicht den ganzen Lauf neu starten.
- Läuft bei Google noch eine Überprüfung, bricht der Upload ab, statt sie zurückzuziehen. Nach der Freigabe erneut starten.
- „Version code … has already been used“: Diese AAB ist schon bei Google Play, z. B. von Hand hochgeladen.
- Schlüssel in falsche Hände geraten: in der Google Cloud beim Dienstkonto unter „Schlüssel“ sofort löschen.
