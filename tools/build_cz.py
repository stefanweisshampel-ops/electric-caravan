"""Baut die Ladesäulendaten für Tschechien (Gespann-Lader) aus dem amtlichen Verzeichnis des MPO.

Quelle:  Seznam veřejně přístupných dobíjecích stanic – Ministerstvo průmyslu a obchodu (MPO),
         veröffentlicht nach § 6 Abs. 1 Gesetz Nr. 311/2006 Sb. (über Kraftstoffe), monatlich als XLSX:
         https://mpo.gov.cz/cz/energetika/statistika/statistika-a-evidence-cerpacich-a-dobijecich-stanic/seznam-verejne-pristupnych-dobijecich-stanic--280706/
         Teil 1 = Pkw und leichte Nutzfahrzeuge, Teil 2 = schwere Nutzfahrzeuge (→ Lkw).
Orte:    data/CZ/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_cz.py <Datei.xlsx>
Ausgabe: ../data/CZ/sites.json (Spalte 14 = Quelle 'mpo')
"""
import re, sys, datetime
import openpyxl
from registerlib import clean, cluster, motorway, write, TRUCK_RE

MIN_KW = 50
DAYMAP = {'po': 'Mo', 'út': 'Tu', 'ut': 'Tu', 'st': 'We', 'čt': 'Th', 'ct': 'Th', 'pá': 'Fr', 'pa': 'Fr', 'so': 'Sa', 'ne': 'Su'}


def num(x):
    try:
        return float(str(x).replace(',', '.').strip())
    except (TypeError, ValueError):
        return 0.0


def opname(x):
    x = clean(x)
    x = re.sub(r',?\s*(odštěpný závod|organizační složka)$', '', x, flags=re.I)
    x = re.sub(r',?\s*(a\.\s?s\.|s\.\s?r\.\s?o\.|spol\.\s?s\s?r\.\s?o\.|s\.\s?p\.|k\.\s?s\.|v\.\s?o\.\s?s\.|GmbH|SE|AG)$', '', x, flags=re.I)
    return x.strip(' ,') or 'unbekannter Betreiber'


def hours_of(h):
    h = clean(h)
    if not h:
        return False, ''
    low = h.lower().replace(' ', '')
    if low in ('24/7', 'nonstop', 'non-stop', '0-24', '00:00-24:00', '24h', '7/24') or low.startswith('24/7'):
        return True, ''
    out = h
    for cz, en in DAYMAP.items():
        out = re.sub(r'(?<![a-zá-ž])' + cz + r'(?![a-zá-ž])', en, out, flags=re.I)
    # 7-20 → 07:00-20:00
    out = re.sub(r'\b(\d{1,2})(?::(\d{2}))?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\b',
                 lambda m: '%02d:%s-%02d:%s' % (int(m.group(1)), m.group(2) or '00', int(m.group(3)), m.group(4) or '00'), out)
    return False, out[:80]


src = sys.argv[1]
ws = openpyxl.load_workbook(src, read_only=True, data_only=True).worksheets[0]
rows = list(ws.iter_rows(values_only=True))
m = re.search(r'stavu evidence k\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})', str(rows[0][1] or ''))
STAND = '%s-%02d-%02d' % (m.group(3), int(m.group(2)), int(m.group(1))) if m else datetime.date.today().isoformat()

cand, truck_part, n_rows = [], False, 0
for r in rows:
    r = list(r) + [None] * (29 - len(r))
    if isinstance(r[1], str) and r[1].strip().startswith('2.') and 'těžká' in r[1]:
        truck_part = True
        continue
    lat, lon = num(r[6]), num(r[7])
    if not (48.4 < lat < 51.2 and 12.0 < lon < 19.0):
        continue
    n_rows += 1
    dc = []
    for i in range(3):
        t = clean(r[12 + 5 * i]).upper()
        kw = num(r[13 + 5 * i])
        std = clean(r[14 + 5 * i]).lower()
        if t in ('DC', 'UFC') and kw >= MIN_KW:
            dc.append((kw, std, bool(clean(r[16 + 5 * i]))))
    if not dc:
        continue
    excl = sum(1 for x in dc if x[2])
    n = max(1, len(dc) - excl // 2)
    if num(r[11]) >= 1:
        n = min(n, int(num(r[11])))
    op = opname(r[9])
    h24, hours = hours_of(r[5])
    street = clean(r[1])
    city = clean(r[4])
    psc = clean(r[3])
    if re.fullmatch(r'\d{5}', psc):
        psc = psc[:3] + ' ' + psc[3:]
    since = r[27].date().isoformat() if isinstance(r[27], datetime.datetime) else ''
    stds = ' '.join(x[1] for x in dc)
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': '', 'addr': ', '.join(x for x in (street, (psc + ' ' + city).strip()) if x),
        'kw': max(x[0] for x in dc), 'n': n,
        'ccs': 'ccs' in stds or 'combo' in stds, 'cha': 'chademo' in stds, 'mcs': 'mcs' in stds,
        'term': False, 'h24': h24, 'hours': hours,
        'truck': truck_part or bool(TRUCK_RE.search(op)), 'rest': False, 'price': None, 'since': since,
    })

print('MPO: Zeilen', n_rows, '· DC ab', MIN_KW, 'kW:', len(cand), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'CZE')
write('CZ', sites, STAND, 'mpo', 'Seznam veřejně přístupných dobíjecích stanic, Ministerstvo průmyslu a obchodu (MPO)')
