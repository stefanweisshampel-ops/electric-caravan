#!/usr/bin/env python3
"""Autobahnen: Verläufe aus OpenStreetMap (ODbL) und Zuordnung der Ladestandorte.

  python3 tools/autobahn.py import osm.json   Overpass-Antwort (overpass_autobahn.sh) → data/DE/autobahnen.json
  python3 tools/autobahn.py zuordnen          Entfernung und Autobahnnummern in data/DE/sites.json und data/mw.json neu berechnen

build_de.py nutzt dieselben Funktionen beim wöchentlichen Registerlauf.
"""
import collections
import datetime
import json
import math
import os
import re
import sys

from shapely.geometry import LineString, MultiLineString, Point
from shapely.ops import linemerge, unary_union
from shapely.strtree import STRtree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
LINIEN = os.path.join(ROOT, 'data/DE/autobahnen.json')
NEAR = 3.0  # km: so weit darf ein Standort entfernt sein, um zu einer Autobahn zu zählen
KX, KY = 111.32 * math.cos(math.radians(51)), 110.57


def nr(a):
    return int(a[1:])


def teile(g):
    return [l for l in getattr(g, 'geoms', [g]) if l.geom_type == 'LineString' and l.length > 0]


def importieren(osm):
    """Beide Fahrtrichtungen zu einer Linie je Autobahn zusammenfassen und vereinfachen (etwa 20 m genau)."""
    wege = collections.defaultdict(list)
    for w in json.load(open(osm, encoding='utf-8'))['elements']:
        g = [(p['lon'], p['lat']) for p in w.get('geometry') or [] if p]
        if len(g) < 2:
            continue
        for ref in w['tags']['ref'].split(';'):
            m = re.fullmatch(r'A ?(\d{1,3})', ref.strip())
            if m:
                wege['A' + m[1]].append(LineString(g))
    linien = []
    for a in sorted(wege, key=nr):
        fertig = []
        m = linemerge(MultiLineString(teile(unary_union(wege[a]))))
        for l in sorted(teile(m), key=lambda l: -l.length):
            if fertig:  # Gegenrichtung: alles weglassen, was höchstens rund 100 m neben einer vorhandenen Linie liegt
                l = l.difference(unary_union(fertig).buffer(0.0013))
            fertig += [x for x in teile(l) if x.length > 0.003]
        if sum(l.length for l in fertig) < 0.01:  # Stummel ausländischer Autobahnen an der Grenze (A77 bei Goch)
            continue
        for l in fertig:
            linien.append([a, [[round(x, 5), round(y, 5)] for x, y in l.simplify(0.0002).coords]])
    alt = json.load(open(LINIEN, encoding='utf-8'))['linien'] if os.path.exists(LINIEN) else []
    fehlt = {a for a, _ in alt} - {a for a, _ in linien}
    laenge = lambda ls: sum(LineString([(x * KX, y * KY) for x, y in l]).length for _, l in ls)
    print(f'{len({a for a, _ in linien})} Autobahnen, {len(linien)} Linien, {laenge(linien):.0f} km')
    if alt and (len(fehlt) > 2 or not 0.95 < laenge(linien) / laenge(alt) < 1.1):
        sys.exit(f'Abgebrochen: weicht stark vom alten Stand ab (weggefallen: {sorted(fehlt, key=nr)}).')
    json.dump({'stand': datetime.date.today().isoformat(), 'quelle': '© OpenStreetMap-Mitwirkende (ODbL)', 'linien': linien},
              open(LINIEN, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))


def zuordnen(punkte):
    """punkte: [(lat, lon)]. Gibt je Punkt (Entfernung in km oder None, [[Autobahn, Kilometer]]) und die Richtung je Autobahn zurück."""
    linien = [(a, LineString([(x * KX, y * KY) for x, y in l])) for a, l in json.load(open(LINIEN, encoding='utf-8'))['linien']]
    baum = STRtree([g for _, g in linien])
    je = collections.defaultdict(list)
    for a, g in linien:
        je[a].append(g)
    achsen = {}
    for a, gs in je.items():  # Hauptrichtung, zeigt nach Norden oder Osten
        pts = [g.interpolate(d) for g in gs for d in range(0, int(g.length) + 1)]  # gleichmäßig, sonst zählen Kurven mehr
        mx, my = sum(p.x for p in pts) / len(pts), sum(p.y for p in pts) / len(pts)
        sxx, syy = sum((p.x - mx) ** 2 for p in pts), sum((p.y - my) ** 2 for p in pts)
        w = 0.5 * math.atan2(2 * sum((p.x - mx) * (p.y - my) for p in pts), sxx - syy)
        ux, uy = math.cos(w), math.sin(w)
        ns = abs(uy) >= abs(ux)
        if (uy if ns else ux) < 0:
            ux, uy = -ux, -uy
        achsen[a] = (mx, my, ux, uy, 'ns' if ns else 'ew')
    out = []
    for lat, lon in punkte:
        x, y = lon * KX, lat * KY
        p = Point(x, y)
        nah = {}
        for i in baum.query(p.buffer(10)):
            a, g = linien[i]
            nah[a] = min(nah.get(a, 99), g.distance(p))
        A = []
        for a in sorted((a for a, d in nah.items() if d <= NEAR), key=nr):
            mx, my, ux, uy, _ = achsen[a]
            A.append([a, round((x - mx) * ux + (y - my) * uy, 1)])
        d = min(nah.values(), default=99)
        out.append((round(d, 1) if d <= 10 else None, A))
    return out, {a: achsen[a][4] for a in sorted(achsen, key=nr)}


def schreibe_mw():
    """Grobe Linien für die Karte (gewählte Autobahn hervorheben)."""
    mw = [[[a], [[round(x, 4), round(y, 4)] for x, y in LineString(l).simplify(0.002).coords]]
          for a, l in json.load(open(LINIEN, encoding='utf-8'))['linien']]
    json.dump(mw, open(os.path.join(ROOT, 'data/mw.json'), 'w'), separators=(',', ':'))


if __name__ == '__main__':
    if sys.argv[1:2] == ['import'] and len(sys.argv) == 3:
        importieren(sys.argv[2])
    elif sys.argv[1:] == ['zuordnen']:
        f = os.path.join(ROOT, 'data/DE/sites.json')
        d = json.load(open(f, encoding='utf-8'))
        werte, d['axes'] = zuordnen([(r[0], r[1]) for r in d['sites']])
        for r, (r[11], r[12]) in zip(d['sites'], werte):
            pass
        json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        schreibe_mw()
    else:
        sys.exit(__doc__)
