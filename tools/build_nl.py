"""Baut die Ladesäulendaten für die Niederlande (Gespann-Lader) aus den offenen Daten der NDW.

Quelle: NDW / DOT-NL, Nationaler Zugangspunkt nach AFIR, Lizenz CC0 1.0
        https://opendata.ndw.nu/charging_point_locations_ocpi.json.gz   (OCPI 2.2.1 Locations)
        https://opendata.ndw.nu/charging_point_tariffs_ocpi.json.gz     (OCPI 2.2.1 Tariffs)
Orte:   GeoNames NL.txt (CC BY 4.0) für die Suche
Autobahnentfernung: Natural Earth 10m (wie bei AT), ohne Autobahnnummern.

Eingabe (Umgebung): NL_LOC, NL_TAR, NL_ORTE, Natural Earth in tools/ne/
Ausgabe: ../data/NL/sites.json (gleiches Format wie DE, plus Spalte 13 = Ad-hoc-Preis €/kWh inkl. MwSt.)
Aufruf:  cd tools && NL_LOC=… NL_TAR=… NL_ORTE=… python3 build_nl.py
"""
import json, math, re, collections, os, datetime, gzip

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'NL')
os.makedirs(OUT, exist_ok=True)
STAND = datetime.date.today().isoformat()
MIN_KW = 50


def load(p):
    op = gzip.open if p.endswith('.gz') else open
    with op(p, 'rt', encoding='utf-8') as f:
        d = json.load(f)
    if isinstance(d, dict):
        for k in ('data', 'locations', 'tariffs', 'items'):
            if isinstance(d.get(k), list):
                return d[k]
        return [d]
    return d


KX = 111.32 * math.cos(math.radians(52.2))
KY = 110.57
def km(a_lat, a_lon, b_lat, b_lon):
    return math.hypot((a_lat - b_lat) * KY, (a_lon - b_lon) * KX)

def clean(x):
    return re.sub(r'\s+', ' ', str(x or '')).strip()

def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None

TRUCK_RE = re.compile(r'milence|truck|\blkw\b|vrachtwagen|e-?trucks?|heavy', re.I)
REST_RE = re.compile(r'verzorgingsplaats|tankstation|rasthof|autohof|\bvzp\b', re.I)
PAY_CAPS = {'CREDIT_CARD_PAYABLE', 'DEBIT_CARD_PAYABLE', 'CONTACTLESS_CARD_SUPPORT'}
DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

# ---- Tarife: Ad-hoc-Preis je Tarif-ID (Energiepreis inkl. MwSt.)
tar_price = {}
tar_stats = collections.Counter()
if os.environ.get('NL_TAR') and os.path.exists(os.environ['NL_TAR']):
    for t in load(os.environ['NL_TAR']):
        tid = t.get('id')
        if not tid: continue
        if t.get('type') not in (None, 'AD_HOC_PAYMENT', 'REGULAR'):
            tar_stats['andere_art'] += 1; continue
        best = None
        for el in t.get('elements') or []:
            r = el.get('restrictions') or {}
            if any(k in r for k in ('start_time', 'end_time', 'day_of_week', 'min_kwh', 'max_kwh', 'min_duration', 'max_duration', 'min_current', 'min_power')):
                continue  # Zeit-/Mengenstaffel: nur der Grundpreis zählt
            for pc in el.get('price_components') or []:
                if pc.get('type') != 'ENERGY': continue
                p = num(pc.get('price'))
                if p is None: continue
                vat = num(pc.get('vat'))
                if vat is None: vat = 21.0  # OCPI-Preise sind ohne MwSt.; Standard NL
                p = p * (1 + vat / 100)
                best = p if best is None else min(best, p)
            if best is not None: break
        if best is not None and 0.10 <= best <= 2.0:
            tar_price[tid] = round(best, 2); tar_stats['ok'] += 1
        else:
            tar_stats['ohne_energiepreis'] += 1
print('Tarife', dict(tar_stats))

# ---- Standorte
raw = load(os.environ.get('NL_LOC', 'nl_loc.json.gz'))
print('OCPI-Standorte', len(raw))
if raw:
    ex = raw[0]
    print('Beispiel-Schlüssel', sorted(ex.keys()))
    if ex.get('evses'):
        print('EVSE-Schlüssel', sorted(ex['evses'][0].keys()))
        if ex['evses'][0].get('connectors'):
            print('Connector-Schlüssel', sorted(ex['evses'][0]['connectors'][0].keys()))

seen_std = collections.Counter()
cand = []
for loc in raw:
    if loc.get('publish') is False: continue
    # OCPI: 'country' = Land des Standorts (ISO 3166 alpha-3), 'country_code' = Land des Betreibers (Tesla: US)
    if (loc.get('country') or 'NLD').upper() not in ('NLD', 'NL'): continue
    co = loc.get('coordinates') or {}
    lat, lon = num(co.get('latitude')), num(co.get('longitude'))
    if lat is None or lon is None or not (50.6 < lat < 53.7 and 3.2 < lon < 7.3): continue
    kw, n, ccs, cha, mcs, term, prices = 0.0, 0, False, False, False, False, []
    for e in loc.get('evses') or []:
        if e.get('status') == 'REMOVED': continue
        dc = False
        caps = set(e.get('capabilities') or [])
        for c in e.get('connectors') or []:
            std = str(c.get('standard') or '')
            seen_std[std + '/' + str(c.get('power_type'))] += 1
            if not str(c.get('power_type') or '').startswith('DC'): continue
            p = num(c.get('max_electric_power'))
            if not p:
                v, a = num(c.get('max_voltage')), num(c.get('max_amperage'))
                p = v * a if v and a else 0
            k = p / 1000 if p > 2000 else p
            if k > kw: kw = k
            dc = True
            if 'COMBO' in std: ccs = True
            if 'CHADEMO' in std: cha = True
            if 'MCS' in std: mcs = True
            for tid in c.get('tariff_ids') or []:
                if tid in tar_price: prices.append(tar_price[tid])
        if dc:
            n += 1
            if caps & PAY_CAPS: term = True
    if not n or kw < MIN_KW: continue
    op = clean((loc.get('operator') or {}).get('name') or (loc.get('owner') or {}).get('name') or loc.get('party_id'))
    if loc.get('party_id') == 'TSL' and 'tesla' not in op.lower(): op = 'Tesla'
    name = clean(loc.get('name'))
    text = op + ' | ' + name
    ot = loc.get('opening_times') or {}
    h24 = ot.get('twentyfourseven') is not False
    hours = ''
    if not h24:
        by = collections.defaultdict(list)
        for rh in ot.get('regular_hours') or []:
            try:
                by[(rh.get('period_begin'), rh.get('period_end'))].append(int(rh.get('weekday')))
            except (TypeError, ValueError):
                pass
        hours = '; '.join(','.join(DAYS[d - 1] for d in sorted(ds) if 1 <= d <= 7) + ' ' + b + '-' + e for (b, e), ds in by.items() if b and e)
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name, 'kw': kw, 'n': n,
        'truck': mcs or bool(TRUCK_RE.search(text)) or kw >= 600,
        'ccs': ccs, 'cha': cha, 'mcs': mcs, 'term': term, 'h24': h24, 'hours': hours,
        'street': clean(loc.get('address')), 'pc': clean(loc.get('postal_code')), 'city': clean(loc.get('city')),
        'rest': bool(REST_RE.search(text)) or 'FUEL_STATION' in (loc.get('facilities') or []) and kw >= 100,
        'price': min(prices) if prices else None, 'src': 'ndw',
    })
print('Stecker', seen_std.most_common(12))

# ---- Tesla-Supercharger aus OpenStreetMap (ODbL), weil Tesla nicht an die NDW meldet.
# Übernommen nur, wenn die NDW im Umkreis von 150 m keinen Tesla-Standort hat.
def kw_of(v):
    best = 0.0
    for part in re.split(r'[;,/]', v or ''):
        m = re.search(r'(\d+(?:[.,]\d+)?)\s*(k?W|kVA)?', part, re.I)
        if not m: continue
        x = float(m.group(1).replace(',', '.'))
        if (m.group(2) or '').lower() == 'w' or x > 2000: x /= 1000
        best = max(best, x)
    return best

def count_of(v):
    try:
        return int(str(v).split(';')[0])
    except (TypeError, ValueError):
        return 0

n_osm = 0
ndw_tesla = [c for c in cand if 'tesla' in c['op'].lower()]
print('Tesla-Standorte in den NDW-Daten:', len(ndw_tesla))
if os.environ.get('NL_OSM') and os.path.exists(os.environ['NL_OSM']):
    for e in json.load(open(os.environ['NL_OSM'], encoding='utf-8')).get('elements', []):
        t = e.get('tags', {})
        lat = e.get('lat', e.get('center', {}).get('lat')); lon = e.get('lon', e.get('center', {}).get('lon'))
        if lat is None: continue
        if t.get('access') in ('private', 'no', 'customers') or any(k.startswith(('disused', 'abandoned', 'construction')) for k in t): continue
        if t.get('motorcar') == 'no': continue
        if any(km(lat, lon, c['lat'], c['lon']) <= 0.3 for c in ndw_tesla): continue  # OSM nur als Rückfall, wo die NDW keinen Tesla-Standort hat
        socks = [x for x in ('tesla_supercharger_ccs', 'type2_combo', 'tesla_supercharger', 'chademo') if 'socket:' + x in t]
        kw = max([kw_of(t.get('socket:%s:output' % x)) for x in socks] + [kw_of(t.get('charging_station:output')), kw_of(t.get('output'))])
        if socks and not any(x in socks for x in ('tesla_supercharger_ccs', 'type2_combo')) and kw == 0:
            continue  # nur alte Tesla-Stecker ohne CCS: für andere Autos nicht nutzbar
        if 0 < kw < MIN_KW: continue  # Destination Charger
        if kw == 0 and 'supercharger' not in (t.get('name', '') + t.get('brand', '') + t.get('network', '')).lower() and not socks:
            continue
        n = count_of(t.get('capacity')) or max([count_of(t.get('socket:' + x)) for x in socks] or [0]) or 1  # Stecker je Säule nicht doppelt zählen
        pay = any(t.get(k) == 'yes' for k in ('payment:credit_cards', 'payment:debit_cards', 'payment:contactless', 'payment:cards'))
        street = clean(t.get('addr:street')) + ((' ' + clean(t.get('addr:housenumber'))) if t.get('addr:housenumber') else '')
        cand.append({
            'lat': lat, 'lon': lon, 'op': 'Tesla', 'name': clean(t.get('name')) or 'Tesla Supercharger', 'kw': kw or 150, 'n': n,
            'truck': False, 'ccs': True, 'cha': False, 'mcs': False, 'term': pay, 'h24': t.get('opening_hours', '24/7') == '24/7',
            'hours': '' if t.get('opening_hours', '24/7') == '24/7' else clean(t.get('opening_hours')),
            'street': street, 'pc': clean(t.get('addr:postcode')), 'city': clean(t.get('addr:city')),
            'rest': False, 'price': None, 'src': 'osm',
        })
        n_osm += 1
print('Tesla-Supercharger aus OSM ergänzt (nur wo NDW nichts hat):', n_osm)
print('DC-Kandidaten ab', MIN_KW, 'kW:', len(cand))

# ---- Einträge desselben Standorts zusammenfassen (gleicher Betreiber, gleicher Lkw-Status, ≤ 120 m)
parent = list(range(len(cand)))
def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]; i = parent[i]
    return i
grid = collections.defaultdict(list)
for i, c in enumerate(cand):
    grid[(round(c['lat'] / 0.002), round(c['lon'] / 0.002))].append(i)
for (gy, gx), idxs in grid.items():
    neigh = [j for dy in (-1, 0, 1) for dx in (-1, 0, 1) for j in grid.get((gy + dy, gx + dx), [])]
    for i in idxs:
        for j in neigh:
            if j <= i: continue
            a, b = cand[i], cand[j]
            if a['truck'] != b['truck'] or a['op'].lower() != b['op'].lower(): continue
            if km(a['lat'], a['lon'], b['lat'], b['lon']) <= 0.12:
                ra, rb = find(i), find(j)
                if ra != rb: parent[rb] = ra
clusters = collections.defaultdict(list)
for i, c in enumerate(cand):
    clusters[find(i)].append(c)

def first(members, k):
    for m in members:
        if m[k]: return m[k]
    return ''

sites = []
for members in clusters.values():
    lat = sum(m['lat'] for m in members) / len(members)
    lon = sum(m['lon'] for m in members) / len(members)
    op = first(members, 'op') or 'unbekannter Betreiber'
    name = first(members, 'name')
    if name.lower() == op.lower(): name = ''
    street, pc, city = first(members, 'street'), first(members, 'pc'), first(members, 'city')
    pr = [m['price'] for m in members if m['price'] is not None]
    sites.append({
        'lat': round(lat, 5), 'lon': round(lon, 5), 'op': op, 'name': name[:80],
        'addr': ', '.join(x for x in (street, (pc + ' ' + city).strip()) if x),
        'kw': int(round(max(m['kw'] for m in members))), 'n': sum(m['n'] for m in members),
        'ccs': any(m['ccs'] for m in members), 'cha': any(m['cha'] for m in members), 'mcs': any(m['mcs'] for m in members),
        'term': any(m['term'] for m in members), 'h24': all(m['h24'] for m in members), 'hours': first(members, 'hours'),
        'truck': members[0]['truck'], 'rest': any(m['rest'] for m in members), 'price': min(pr) if pr else None,
        'src': members[0]['src'],
    })

tsites = [s for s in sites if s['truck']]
for s in sites:
    s['tnear'] = (not s['truck']) and any(km(s['lat'], s['lon'], t['lat'], t['lon']) <= 0.4 for t in tsites)

# ---- Entfernung zur Autobahn (Natural Earth)
NE = os.path.join(HERE, 'ne')
try:
    from shapely.geometry import shape, Point, box
    from shapely.strtree import STRtree
    cs = json.load(open(os.path.join(NE, 'ne_10m_admin_0_countries.geojson')))
    NLg = shape([f for f in cs['features'] if f['properties'].get('ADM0_A3') == 'NLD'][0]['geometry']).intersection(box(3, 50.5, 7.5, 54)).buffer(0.04)
    segs = []
    for f in json.load(open(os.path.join(NE, 'ne_10m_roads.geojson')))['features']:
        if f['properties']['type'] != 'Major Highway': continue
        g = shape(f['geometry'])
        if g.intersects(NLg): segs.append(g.intersection(NLg))
    tree = STRtree(segs)
    for s in sites:
        p = Point(s['lon'], s['lat'])
        best = 99.0
        for i in tree.query(p.buffer(0.06)):
            g = segs[i]
            if g.is_empty: continue
            q = g.interpolate(g.project(p))
            best = min(best, km(s['lat'], s['lon'], q.y, q.x))
        s['mw'] = round(best, 1) if best < 99 else None
except (OSError, ImportError) as e:
    print('Autobahnentfernung übersprungen:', e)
    for s in sites: s['mw'] = None

# Rastplatz: Name/Adresse nennt eine Autobahn (A2, A12 …) und der Standort liegt direkt daran
for s in sites:
    if not s['rest'] and s['mw'] is not None and s['mw'] <= 0.5 and re.search(r'\bA\d{1,3}\b', s['addr'] + ' ' + s['name']):
        s['rest'] = True

# ---- Ortsverzeichnis für die Suche (GeoNames NL, Provinzen)
PROV = {'01': 'Drenthe', '02': 'Friesland', '03': 'Gelderland', '04': 'Groningen', '05': 'Limburg', '06': 'Noord-Brabant',
        '07': 'Noord-Holland', '09': 'Utrecht', '10': 'Zeeland', '11': 'Zuid-Holland', '15': 'Overijssel', '16': 'Flevoland'}
places = []
if os.environ.get('NL_ORTE') and os.path.exists(os.environ['NL_ORTE']):
    best = {}
    for line in open(os.environ['NL_ORTE'], encoding='utf-8'):
        f = line.rstrip('\n').split('\t')
        if len(f) < 15 or f[6] != 'P' or f[7] in ('PPLX', 'PPLH', 'PPLQ', 'PPLW'): continue
        name, la, lo, adm1, pop = f[1], float(f[4]), float(f[5]), f[10], int(f[14] or 0)
        if not (50.6 < la < 53.7): continue
        w = max(1, round(math.sqrt(pop) / 5)) if pop else 1
        if f[7] in ('PPLC', 'PPLA'): w = max(w, 60)
        k = (name, PROV.get(adm1, ''))
        if k not in best or w > best[k][4]:
            best[k] = [name, PROV.get(adm1, ''), round(la, 4), round(lo, 4), w]
    places = sorted(best.values(), key=lambda p: -p[4])
    # GeoNames führt manche Orte unter englischem Namen; niederländisch zusätzlich aufnehmen
    for p in list(places):
        if p[0] == 'The Hague': places.insert(0, ['Den Haag', p[1], p[2], p[3], p[4] + 1])

# ---- kompakt schreiben (wie DE; Spalte 13 = Ad-hoc-Preis €/kWh, Spalte 14 = Quelle ndw/osm)
ops = sorted({s['op'] for s in sites})
opi = {o: i for i, o in enumerate(ops)}
FIELDS = ['lat', 'lon', 'op', 'name', 'addr', 'extra', 'kw', 'n', 'flags', 'hours', 'since', 'mw', 'A', 'pr', 'src']
rows = []
for s in sorted(sites, key=lambda s: (s['lat'], s['lon'])):
    flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (4 if s['mcs'] else 0) | (8 if s['term'] else 0) \
        | (16 if s['h24'] else 0) | (32 if s['truck'] else 0) | (64 if s['rest'] else 0) | (128 if s['tnear'] else 0)
    rows.append([s['lat'], s['lon'], opi[s['op']], s['name'], s['addr'], '', s['kw'], s['n'], flags,
                 s['hours'], '', s['mw'], [], s['price'], s['src']])
data = {'country': 'NL', 'stand': STAND, 'source': 'ndw', 'license': 'CC0 1.0, NDW (DOT-NL)' + ('; einzelne Tesla-Supercharger: ODbL 1.0, © OpenStreetMap-Mitwirkende' if n_osm else ''),
        'fields': FIELDS, 'ops': ops, 'sites': rows, 'places': [], 'axes': {}, 'opPrice': [-1] * len(ops)}
p = os.path.join(OUT, 'sites.json')
json.dump(data, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
# Ortsverzeichnis getrennt in orte.json: die App lädt es erst, wenn jemand die Suche benutzt.
json.dump(places, open(os.path.join(OUT, 'orte.json'), 'w'), ensure_ascii=False, separators=(',', ':'))

car = [s for s in sites if not s['truck']]
print('Stand', STAND)
print('Standorte', len(sites), 'Pkw', len(car), 'Lkw', len(tsites))
print('Pkw ab 100 kW', sum(1 for s in car if s['kw'] >= 100), '· ≤ 3 km Autobahn', sum(1 for s in car if s['mw'] is not None and s['mw'] <= 3))
print('mit Preis', sum(1 for s in sites if s['price'] is not None), '· Preise', sorted(s['price'] for s in sites if s['price'] is not None)[::max(1, len(sites) // 12)])
print('Betreiber', collections.Counter(s['op'] for s in car).most_common(15))
print('Orte', len(places), '·', p, os.path.getsize(p))
