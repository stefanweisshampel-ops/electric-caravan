# Stationsdaten neu bauen

Die Website braucht diese Skripte nicht – sie sind nur zum Aktualisieren von `data/DE/sites.json` und `data/mw.json`.

## Voraussetzungen

- Python 3.10 oder neuer
- `pip install shapely`
- In diesem Ordner (`tools/`):
  - `lad.json.gz` – Ladesäulenregister der Bundesnetzagentur, erzeugt mit
    `python3 tools/bnetza_register.py tools/lad.json.gz` (lädt die aktuelle CSV direkt
    bei der Bundesnetzagentur). Rückfall, gleiches Format:
    https://ratopi.github.io/ladesaeule/ladesaeulen.json.gz
  - Ordner `ne/` mit zwei Natural-Earth-Dateien (10m, als GeoJSON):
    `ne_10m_roads.geojson` und `ne_10m_admin_0_countries.geojson`
    (z. B. aus https://github.com/nvkelso/natural-earth-vector, Ordner `geojson/`)

## Bauen

```
cd tools
python3 build_de.py
```

Das Skript schreibt `../data/DE/sites.json` und `../data/mw.json` und gibt eine kurze Statistik aus.

## Automatisch

Der Workflow `.github/workflows/register.yml` macht das jeden Montag früh selbst (oder von Hand über „Run workflow“):
Register holen, `build_de.py`, dann `register_update.py` als Prüfung. Die Prüfung

- hält den Schlüssel, wenn ein Standort im Register nur leicht verschoben wurde (gleicher Betreiber, unter 150 m), damit Bewertungen erhalten bleiben,
- bricht ab, wenn sich die Zahl der Standorte ungewöhnlich stark ändert,
- legt ein Issue an, wenn bewertete Standorte aus dem Register verschwinden.

Danach stößt der Workflow die Autobahnseiten und den AFIR-Preisabgleich neu an.

## Preise pflegen

Die Betreiberpreise stehen in `prices.py` (eine Zeile pro Betreiber: Name, Suchmuster, Ad-hoc-Preis, App-Preis ohne Grundgebühr, Quelle).
Nach einer Änderung `build_de.py` erneut ausführen. Das Datum der Recherche steht in `PRICE_STAND`.

## Weitere Länder

Für ein neues Land eine `data/XX/sites.json` im selben Format erzeugen (Felder siehe `fields` in der Datei) und in `data/countries.json` eintragen. Gute Quellen sind die nationalen AFIR-Zugangspunkte (in Deutschland die Mobilithek) bzw. OpenStreetMap.

## Neues Land einbinden – Checkliste

1. **Ohne amtliche offene Daten:** Ländercode in `LAENDER` von `.github/workflows/osm-europa.yml` und in `ISO3` von `tools/build_osm.py` (plus Name in `tools/update_countries.py`) eintragen – fertig. Der monatliche Lauf baut `data/XX/sites.json` + `orte.json` und trägt das Land als nachgeladenes Land in `data/countries.json` ein.
   Sind die OSM-Daten sehr dünn: Land zusätzlich in `ISO3` von `tools/build_ocm.py` und in `OCM` von `osm-europa.yml` eintragen (ergänzt aus Open Charge Map, ohne Anmeldung). Hat OpenStreetMap dort weniger als fünf Schnelllader, auch in `OSM_LEER`, sonst bricht der Abruf ab.
   **Mit amtlichen Daten:** eigenes `tools/build_xx.py` (Vorlage `build_nl.py` für OCPI). In OCPI das Land über `country` (Standort, alpha-3) prüfen, nicht über `country_code` (Betreiber).
2. **Ortsverzeichnis für die Suche** (Deutschland: Register plus `geonames-de.tsv`, siehe `orte_de.py`) als `data/XX/orte.json` neben `sites.json` (GeoNames `XX.zip`, wie NL/DK), in `sites.json` bleibt `places` leer – die App lädt die Orte erst, wenn jemand die Suche benutzt. `register_update.py` bricht ab, wenn es fehlt.
3. Ländergrenze für die Autobahnentfernung (Natural Earth, `ADM0_A3`).
4. Workflow `.github/workflows/xx.yml` (wöchentlich, mit `register_update.py`), Eintrag in `data/countries.json`.
5. Quellenangabe in `app.js` (Detailansicht und „Quellen“), Lizenz beachten (OSM: ODbL).
6. Ortssuche testen, auch mit Ersatzschreibweisen für Sonderzeichen (`norm()` in `app.js`).
7. Eintrag in `tools/neu.html`.

## Seiten auf Deutsch und Englisch

`build_pages.py` baut alle Unterseiten in beiden Sprachen und `/en/` (die Karte auf Englisch) aus `index.html`. Der Workflow
`seiten.yml` macht das täglich und nach jeder Änderung an `index.html`, `data/` oder den Vorlagen.

- Vorlagen gibt es doppelt: `faq.html` und `faq.en.html`, `ratgeber.html` und `ratgeber.en.html`, `app.html` und `app.en.html`.
  Änderungen an der deutschen Fassung bitte in der englischen nachziehen. `neu.html` gibt es nur auf Deutsch.
- `data/bewertungs-korrekturen.json` korrigiert einzelne Bewertungen nach eigener Prüfung (Format: `_info` in der Datei). Karte, Seiten und
  Routenplaner lesen sie; die Bewertungen in Supabase bleiben unverändert.
- `en/index.html` nicht von Hand ändern, sondern `index.html` (englische Texte stehen dort in `data-en`).
