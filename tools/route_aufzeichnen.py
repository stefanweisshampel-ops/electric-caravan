#!/usr/bin/env python3
"""Speichert einmal eine echte Route von openrouteservice als Testdaten für tests/planer/beispielroute.test.js.

Aufruf im Hauptordner:  python tools/route_aufzeichnen.py
Der Schlüssel wird abgefragt (Eingabe bleibt unsichtbar) und nirgends gespeichert.
Start und Ziel sind feste, öffentliche Punkte. Ergebnis: © openrouteservice by HeiGIT | Data from OpenStreetMap, CC BY-SA 4.0.
"""
import getpass, json, os, sys, urllib.error, urllib.request

URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson'
ZIEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tests', 'planer', 'daten', 'hamburg-wuerzburg.json')
ANFRAGE = {
    'coordinates': [[10.0067, 53.5528], [9.9357, 49.8018]],  # Hauptbahnhöfe Hamburg und Würzburg
    'extra_info': ['waycategory', 'waytype', 'countryinfo'], 'instructions': False,
}

key = getpass.getpass('ORS-Schlüssel: ').strip()
req = urllib.request.Request(URL, json.dumps(ANFRAGE).encode(), {'Authorization': key, 'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req, timeout=60) as r:
        d = json.load(r)
except urllib.error.HTTPError as e:
    sys.exit(f'openrouteservice antwortet mit Fehler {e.code}.')
f = d['features'][0]
p = f['properties']
# Nur was der Test braucht, ohne Fahrzeit und ohne die Angaben zur Anfrage
aus = {
    '_quelle': '© openrouteservice by HeiGIT | Data from OpenStreetMap, CC BY-SA 4.0',
    'features': [{
        'geometry': {'type': 'LineString', 'coordinates': [c[:2] for c in f['geometry']['coordinates']]},
        'properties': {'summary': {'distance': p['summary']['distance']},
                       'extras': {k: {'values': v['values']} for k, v in p['extras'].items()}},
    }],
}
with open(ZIEL, 'w', encoding='utf-8', newline='\n') as out:
    json.dump(aus, out, ensure_ascii=False, separators=(',', ':'))
print(f"Gespeichert: {p['summary']['distance'] / 1000:.0f} km, {len(aus['features'][0]['geometry']['coordinates'])} Punkte, Zusatzangaben: {', '.join(p['extras'])}")
