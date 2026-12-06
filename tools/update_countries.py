"""Trägt alle Länder mit data/<CC>/sites.json in data/countries.json ein.

Länder aus OpenStreetMap (data/<CC>/orte.json vorhanden) werden als "lazy" mit Kartenausschnitt
(bbox aus den Standorten) eingetragen: Die App lädt sie erst, wenn die Karte dorthin zeigt.
Bestehende Einträge (DE, NL, DK …) bleiben unverändert.
"""
import json, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
NAMES = {'PL': 'Polen', 'CZ': 'Tschechien', 'SK': 'Slowakei', 'HU': 'Ungarn', 'SI': 'Slowenien', 'HR': 'Kroatien',
         'BE': 'Belgien', 'LU': 'Luxemburg', 'IT': 'Italien', 'ES': 'Spanien', 'PT': 'Portugal', 'SE': 'Schweden',
         'NO': 'Norwegen', 'FI': 'Finnland', 'IE': 'Irland', 'GB': 'Großbritannien', 'CH': 'Schweiz', 'FR': 'Frankreich',
         'RO': 'Rumänien', 'BG': 'Bulgarien', 'GR': 'Griechenland', 'EE': 'Estland', 'LV': 'Lettland', 'LT': 'Litauen'}
p = os.path.join(ROOT, 'data', 'countries.json')
cs = json.load(open(p, encoding='utf-8'))
by = {c['code']: c for c in cs}
for cc in sorted(NAMES):
    sp = os.path.join(ROOT, 'data', cc, 'sites.json')
    if not os.path.exists(sp) or not os.path.exists(os.path.join(ROOT, 'data', cc, 'orte.json')):
        continue
    if cc in by and not by[cc].get('lazy'):
        continue  # von Hand gepflegter Eintrag
    rows = json.load(open(sp, encoding='utf-8'))['sites']
    if not rows: continue
    lat = [r[0] for r in rows]; lon = [r[1] for r in rows]
    bbox = [round(min(lon) - 0.2, 2), round(min(lat) - 0.2, 2), round(max(lon) + 0.2, 2), round(max(lat) + 0.2, 2)]
    if cc in by:
        if by[cc].get('bbox') != bbox: print('Ausschnitt aktualisiert:', cc, bbox)
        by[cc]['bbox'] = bbox  # Ausschnitt bei jedem Lauf aus den Standorten neu berechnen
    else:
        cs.append({'code': cc, 'name': NAMES[cc], 'file': 'data/%s/sites.json' % cc, 'lazy': True, 'bbox': bbox})
        print('neu in countries.json:', cc, bbox)
json.dump(cs, open(p, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
