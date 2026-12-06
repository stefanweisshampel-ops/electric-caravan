"""Baut die Ladesäulendaten für Finnland (Gespann-Lader) aus dem Nationalen Zugangspunkt (Digitraffic, Fintraffic).

Quelle:  Digitraffic AFIR-Daten (Ladenetz), https://www.digitraffic.fi/en/road-traffic/afir/
         Standorte:  https://afir.digitraffic.fi/api/charging-network/v1/locations   (GeoJSON, seitenweise je 500)
         Tarife:     https://afir.digitraffic.fi/api/charging-network/v1/tariffs     (OCPI-Tarife, seitenweise)
         Digitraffic-Daten sind offene Daten (CC BY 4.0, Fintraffic).
Preise:  Energiepreis €/kWh aus dem Tarif des Steckers (ohne Zeit-/Mengenstaffeln), MwSt. aufgeschlagen, wenn
         taxIncluded = NO (Finnland 25,5 %).
Orte:    data/FI/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_fi.py --fetch <Verzeichnis>   (lädt alle Seiten nach <Verzeichnis>/locations.json, tariffs.json)
         python3 build_fi.py <Verzeichnis>
Ausgabe: ../data/FI/sites.json (Spalte 14 = Quelle 'fintraffic')
"""
import gzip, json, os, re, sys, datetime, urllib.request, urllib.parse
from registerlib import clean, cluster, motorway, write, merge_hours, TRUCK_RE

API = 'https://afir.digitraffic.fi/api/charging-network/v1/'
MIN_KW = 50
DAYNO = {1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7}
REST_RE = re.compile(r'\bABC\b|levähdysalue|huoltoasema|rasthof|service area', re.I)


def get(url):
    req = urllib.request.Request(url, headers={'Accept': 'application/json', 'Accept-Encoding': 'gzip',
                                               'Digitraffic-User': 'gespann-lader.de/info@gespann-lader.de'})
    with urllib.request.urlopen(req, timeout=120) as r:
        b = r.read()
        if r.headers.get('Content-Encoding') == 'gzip' or b[:2] == b'\x1f\x8b':
            b = gzip.decompress(b)
    return json.loads(b)


def fetch_all(kind, key):
    out, cursor, pages = [], None, 0
    while pages < 200:
        d = get(API + kind + ('?cursor=' + urllib.parse.quote(cursor) if cursor else ''))
        out += d.get(key) or []
        pages += 1
        cursor = (d.get('pagination') or {}).get('nextCursor')
        if not cursor:
            break
    print(kind, len(out), 'Einträge,', pages, 'Seiten')
    return out


if sys.argv[1] == '--fetch':
    d = sys.argv[2]
    os.makedirs(d, exist_ok=True)
    json.dump(fetch_all('locations', 'features'), open(os.path.join(d, 'locations.json'), 'w'))
    json.dump(fetch_all('tariffs', 'tariffs'), open(os.path.join(d, 'tariffs.json'), 'w'))
    sys.exit(0)

D = sys.argv[1]
locs = json.load(open(os.path.join(D, 'locations.json')))
tars = json.load(open(os.path.join(D, 'tariffs.json')))


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


tar_price = {}
for t in tars:
    if t.get('type') not in (None, 'AD_HOC_PAYMENT', 'REGULAR') or (t.get('currency') or 'EUR') != 'EUR':
        continue
    best = None
    for el in t.get('elements') or []:
        r = el.get('restrictions') or {}
        if any(k in r for k in ('startTime', 'endTime', 'dayOfWeek', 'minKwh', 'maxKwh', 'minDuration', 'maxDuration',
                                'minCurrent', 'minPower', 'start_time', 'end_time', 'day_of_week')):
            continue
        for pc in el.get('priceComponents') or el.get('price_components') or []:
            if pc.get('type') != 'ENERGY':
                continue
            p = num(pc.get('price'))
            if p is None:
                continue
            if str(t.get('taxIncluded', 'NO')).upper() != 'YES':
                p *= 1 + (num(pc.get('vat')) if num(pc.get('vat')) is not None else 25.5) / 100
            best = p if best is None else min(best, p)
        if best is not None:
            break
    if best is not None and 0.20 <= best <= 2.0:  # darunter meist Zusatzpreis neben Zeitpreis
        tar_price[t['id']] = round(best, 2)

cand = []
for f in locs:
    pr_ = f.get('properties') or {}
    try:
        lon, lat = f['geometry']['coordinates'][:2]
    except (KeyError, TypeError, ValueError):
        continue
    if not (59.5 < lat < 70.2 and 19.0 < lon < 31.7):
        continue
    kw, n, ccs, cha, term, prices = 0.0, 0, False, False, False, []
    for e in pr_.get('evses') or []:
        if str(e.get('status') or '').upper() in ('REMOVED', 'OUTOFORDER_PERMANENT'):
            continue
        best = 0.0
        for c in e.get('connectors') or []:
            if c.get('powerType') != 'DC':
                continue
            p = (num(c.get('maxElectricPower')) or 0) / 1000
            if p < MIN_KW:
                continue
            best = max(best, p)
            st = str(c.get('standard') or '')
            ccs |= 'COMBO' in st
            cha |= 'CHADEMO' in st
            prices += [tar_price[x] for x in c.get('tariffIds') or [] if x in tar_price]
        if best:
            n += 1
            kw = max(kw, best)
            term |= 'CREDIT_CARD_PAYABLE' in (e.get('capabilities') or []) or 'DEBIT_CARD_PAYABLE' in (e.get('capabilities') or [])
    if not n:
        continue
    det = ((pr_.get('operator') or {}).get('details') or {})
    op = clean(det.get('name')) or clean((pr_.get('operator') or {}).get('id')) or 'unbekannter Betreiber'
    op = re.sub(r'\s+(Oy|Oyj|Ab|AB|Ltd)$', '', op)
    name = clean(pr_.get('name'))
    a = pr_.get('address') or {}
    addr = ', '.join(x for x in (clean(a.get('street')), (clean(a.get('postalCode')) + ' ' + clean(a.get('city'))).strip()) if x)
    if name.lower() == op.lower():
        name = ''
    ot = pr_.get('openingTimes') or {}
    if ot.get('twentyFourSeven') or not ot:
        h24, hours = True, ''
    else:
        iv = []
        for rh in ot.get('regularHours') or []:
            try:
                hb, mb = map(int, rh['periodBegin'].split(':'))
                he, me = map(int, rh['periodEnd'].split(':'))
                iv.append((int(rh['weekday']), hb * 60 + mb, he * 60 + me))
            except (KeyError, ValueError, AttributeError):
                pass
        h24, hours = merge_hours(iv) if iv else (False, '')
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': addr, 'kw': kw, 'n': n,
        'ccs': ccs or not cha, 'cha': cha, 'mcs': False, 'term': term, 'h24': h24, 'hours': hours,
        'truck': bool(TRUCK_RE.search(op + ' ' + name)), 'rest': bool(REST_RE.search(op + ' ' + name)),
        'price': min(prices) if prices else None, 'since': (pr_.get('createdAt') or '')[:10],
    })

STAND = datetime.date.today().isoformat()
print('Digitraffic: Standorte', len(locs), '· DC ab', MIN_KW, 'kW:', len(cand), '· Tarife mit Energiepreis', len(tar_price), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'FIN')
write('FI', sites, STAND, 'fintraffic', 'CC BY 4.0, Fintraffic / Digitraffic (Nationaler Zugangspunkt Finnland)')
