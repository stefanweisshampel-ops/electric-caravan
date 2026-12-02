"""Ortsverzeichnis Österreich für die Suche (data/AT/orte.json) aus GeoNames (CC BY 4.0).

Eingabe: AT.txt aus https://download.geonames.org/export/dump/AT.zip
Ausgabe: [[name, bundesland, lat, lon, gewicht], ...], absteigend nach Gewicht.
Nur bewohnte Orte (feature class P); Gewicht wächst mit der Einwohnerzahl.
"""
import json, math, sys, os
BL = {'01': 'Burgenland', '02': 'Kärnten', '03': 'Niederösterreich', '04': 'Oberösterreich', '05': 'Salzburg',
      '06': 'Steiermark', '07': 'Tirol', '08': 'Vorarlberg', '09': 'Wien'}
src = sys.argv[1] if len(sys.argv) > 1 else 'AT.txt'
best = {}
for line in open(src, encoding='utf-8'):
    f = line.rstrip('\n').split('\t')
    if len(f) < 15 or f[6] != 'P' or f[7] in ('PPLX', 'PPLH', 'PPLQ', 'PPLW'):
        continue
    name, lat, lon, adm1, pop = f[1], float(f[4]), float(f[5]), f[10], int(f[14] or 0)
    w = max(1, round(math.sqrt(pop) / 5)) if pop else 1
    if f[7] in ('PPLC', 'PPLA'): w = max(w, 60)
    key = (name, BL.get(adm1, ''))
    if key not in best or w > best[key][4]:
        best[key] = [name, BL.get(adm1, ''), round(lat, 4), round(lon, 4), w]
out = sorted(best.values(), key=lambda p: -p[4])
# GeoNames führt die Hauptstadt unter dem englischen Namen; deutsch zusätzlich aufnehmen
for p in list(out):
    if p[0] == 'Vienna': out.insert(0, ['Wien', p[1], p[2], p[3], p[4] + 1])
os.makedirs(os.path.join(os.path.dirname(__file__), '..', 'data', 'AT'), exist_ok=True)
p = os.path.join(os.path.dirname(__file__), '..', 'data', 'AT', 'orte.json')
json.dump({'quelle': 'GeoNames (geonames.org), CC BY 4.0', 'orte': out}, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(out), 'Orte;', out[:5])
