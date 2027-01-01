"""Trägt alle Länder mit data/<CC>/sites.json in data/countries.json ein.

Länder aus OpenStreetMap (data/<CC>/orte.json vorhanden) werden als "lazy" mit Kartenausschnitt
(bbox aus den Standorten) eingetragen: Die App lädt sie erst, wenn die Karte dorthin zeigt.
Bestehende Einträge (DE, NL, DK …) bleiben unverändert. Bei nachgeladenen Ländern stehen n (Pkw-Standorte),
stand und src mit drin, damit der Infobereich alle Länder nennen kann.
"""
import json, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
NAMES = {'PL': 'Polen', 'CZ': 'Tschechien', 'SK': 'Slowakei', 'HU': 'Ungarn', 'SI': 'Slowenien', 'HR': 'Kroatien',
         'BE': 'Belgien', 'LU': 'Luxemburg', 'IT': 'Italien', 'ES': 'Spanien', 'PT': 'Portugal', 'SE': 'Schweden',
         'NO': 'Norwegen', 'FI': 'Finnland', 'IE': 'Irland', 'GB': 'Großbritannien', 'CH': 'Schweiz', 'FR': 'Frankreich',
         'RO': 'Rumänien', 'BG': 'Bulgarien', 'GR': 'Griechenland', 'EE': 'Estland', 'LV': 'Lettland', 'LT': 'Litauen',
         'RS': 'Serbien', 'BA': 'Bosnien und Herzegowina', 'ME': 'Montenegro', 'MK': 'Nordmazedonien', 'AL': 'Albanien', 'XK': 'Kosovo'}
p = os.path.join(ROOT, 'data', 'countries.json')
cs = json.load(open(p, encoding='utf-8'))
by = {c['code']: c for c in cs}
for cc in sorted(NAMES):
    sp = os.path.join(ROOT, 'data', cc, 'sites.json')
    if not os.path.exists(sp) or not os.path.exists(os.path.join(ROOT, 'data', cc, 'orte.json')):
        continue
    if cc in by and not by[cc].get('lazy'):
        continue  # von Hand gepflegter Eintrag
    d = json.load(open(sp, encoding='utf-8'))
    rows = d['sites']
    if not rows: continue
    # für den Infobereich der App: Anzahl Pkw-Standorte, Datenstand, Quelle (ohne das Land laden zu müssen)
    meta = {'n': sum(1 for r in rows if not r[8] & 32), 'stand': d.get('stand', ''), 'src': d.get('source', 'osm')}
    ocm = sum(1 for r in rows if r[14] == 'ocm')  # ergänzt aus Open Charge Map (Quellenangabe im Infobereich)
    if ocm: meta['ocm'] = ocm
    lat = [r[0] for r in rows]; lon = [r[1] for r in rows]
    bbox = [round(min(lon) - 0.2, 2), round(min(lat) - 0.2, 2), round(max(lon) + 0.2, 2), round(max(lat) + 0.2, 2)]
    if cc in by:
        if by[cc].get('bbox') != bbox: print('Ausschnitt aktualisiert:', cc, bbox)
        by[cc]['bbox'] = bbox  # Ausschnitt bei jedem Lauf aus den Standorten neu berechnen
        by[cc].pop('ocm', None)
        by[cc].update(meta)
    else:
        cs.append({'code': cc, 'name': NAMES[cc], 'file': 'data/%s/sites.json' % cc, 'lazy': True, 'bbox': bbox, **meta})
        print('neu in countries.json:', cc, bbox)
json.dump(cs, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
