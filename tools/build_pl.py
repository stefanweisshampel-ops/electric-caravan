"""Baut die Ladesäulendaten für Polen (Gespann-Lader) aus dem amtlichen Register EIPA.

Quelle:  EIPA – Ewidencja Infrastruktury Paliw Alternatywnych, Urząd Dozoru Technicznego (UDT)
         https://eipa.udt.gov.pl/reader/docs – Zugang mit Konto „użytkownik końcowy“ (info@gespann-lader.de).
         Der Zugangsschlüssel steht im GitHub-Secret EIPA_TOKEN, NICHT im Code (Repo ist öffentlich).
         Limit: 10 Abrufe je Datei und Stunde. Konten ohne Abruf in 30 Tagen werden gelöscht → wöchentlich abrufen.
Preise:  dynamic.json, Ad-hoc-Preis (Kunden ohne Vertrag) in PLN/kWh → EUR mit EZB-Referenzkurs (EUR_PLN).
Orte:    data/PL/orte.json bleibt unverändert (GeoNames, aus dem früheren OSM-Lauf).

Eingabe (Umgebung): EIPA_DIR (Verzeichnis mit pool/station/point/operator/dynamic.json), EUR_PLN,
                    ne/*.geojson (Natural Earth, Autobahnentfernung)
Ausgabe: ../data/PL/sites.json (Format wie NL; Spalte 13 = Ad-hoc-Preis €/kWh, 14 = Quelle 'eipa')
"""
import json, math, re, collections, os, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'PL')
os.makedirs(OUT, exist_ok=True)
D = os.environ.get('EIPA_DIR', 'eipa')
EUR_PLN = float(os.environ.get('EUR_PLN') or 4.25)
MIN_KW = 50


def load(name):
    with open(os.path.join(D, name + '.json'), encoding='utf-8') as f:
        return json.load(f)


KX = 111.32 * math.cos(math.radians(52.0))
KY = 110.57
def km(a_lat, a_lon, b_lat, b_lon):
    return math.hypot((a_lat - b_lat) * KY, (a_lon - b_lon) * KX)

def clean(x):
    return re.sub(r'\s+', ' ', str(x or '')).strip()

# Steckertypen laut dictionary.json
CCS, CHADEMO, MCS, TESLA = {29, 30}, {11}, {36}, {25}
DC_IF = CCS | CHADEMO | MCS | TESLA
TRUCK_RE = re.compile(r'ci[eę][zż]ar|\btir\b|truck|milence|\blkw\b|e-?hgv', re.I)
REST_RE = re.compile(r'\bmop\b|miejsce obs[lł]ugi|autostrad|rasthof|autohof', re.I)

ops = {o['id']: o for o in load('operator')['data']}
pools = {p['id']: p for p in load('pool')['data']}
stations = {s['id']: s for s in load('station')['data']}
dyn = {d['point_id']: d for d in load('dynamic')['data']}
generated = load('pool').get('generated', '')
STAND = (generated or datetime.date.today().isoformat())[:10]

# ---- Punkte zu Standorten (pool) zusammenfassen
acc = {}
for p in load('point')['data']:
    s = stations.get(p.get('station_id'))
    if not s or s.get('type') != 'E' or s.get('suspended'):
        continue
    pool = pools.get(s.get('pool_id'))
    if not pool or pool.get('charging') is False:
        continue
    ifs, kw = set(), 0.0
    for c in p.get('connectors') or []:
        i = set(c.get('interfaces') or [])
        if i & DC_IF:
            ifs |= i
            kw = max(kw, float(c.get('power') or 0))
    for cs in p.get('charging_solutions') or []:
        if cs.get('mode') == 7:  # Mode4-DC
            kw = max(kw, float(cs.get('power') or 0))
    if not (ifs & DC_IF) or kw < MIN_KW:
        continue
    a = acc.setdefault(pool['id'], {'kw': 0.0, 'n': 0, 'ifs': set(), 'prices': [], 'pay': set(),
                                     'lat': [], 'lon': []})
    a['kw'] = max(a['kw'], kw)
    a['n'] += 1
    a['ifs'] |= ifs
    a['pay'] |= set(s.get('payment_methods') or [])
    if s.get('latitude') and s.get('longitude'):
        a['lat'].append(float(s['latitude'])); a['lon'].append(float(s['longitude']))
    for pr in (dyn.get(p['id']) or {}).get('prices') or []:
        try:
            v = float(str(pr.get('price')).replace(',', '.'))
        except ValueError:
            continue
        if pr.get('unit') == 'kWh' and 0.5 <= v <= 8:  # Platzhalter (0, 0,01 …) und Ausreißer weglassen
            a['prices'].append(v)

DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
def hours_of(oh):
    """Leere Liste oder 7 × 00:00–23:59 = rund um die Uhr."""
    if not oh:
        return True, ''
    # Viele Betreiber melden den Tag in Stücken (00:00–06:59, 07:00–21:59, 22:00–23:59 …):
    # je Wochentag zusammenfügen, dann prüfen, ob jeder Tag lückenlos abgedeckt ist.
    def mins(t):
        h, m = (t or '')[:5].split(':')
        return int(h) * 60 + int(m)
    day = collections.defaultdict(list)
    for o in oh:
        try:
            d, b, e = int(o.get('weekday')), mins(o.get('from_time')), mins(o.get('to_time'))
        except (TypeError, ValueError):
            continue
        if not 1 <= d <= 7:
            continue
        if e == 0 or e >= 1439:
            e = 1440
        elif e % 60 == 59:
            e += 1                      # 21:59 meint „bis 22:00“
        if e > b:
            day[d].append((b, e))
    merged = {}
    for d, iv in day.items():
        out = []
        for b, e in sorted(iv):
            if out and b <= out[-1][1] + 1:
                out[-1] = (out[-1][0], max(out[-1][1], e))
            else:
                out.append((b, e))
        merged[d] = tuple(out)
    if not merged:
        return True, ''
    if all(merged.get(d) == ((0, 1440),) for d in range(1, 8)):
        return True, ''
    fmt = lambda m: '%02d:%02d' % divmod(m, 60)
    groups = collections.OrderedDict()
    for d in range(1, 8):
        if d in merged:
            groups.setdefault(merged[d], []).append(d)
    def days(ds):
        if len(ds) > 2 and ds == list(range(ds[0], ds[-1] + 1)):
            return DAYS[ds[0] - 1] + '-' + DAYS[ds[-1] - 1]
        return ','.join(DAYS[d - 1] for d in ds)
    return False, '; '.join(days(ds) + ' ' + ','.join(fmt(b) + '-' + fmt(e) for b, e in iv) for iv, ds in groups.items())

cand = []
for pid, a in acc.items():
    pool = pools[pid]
    o = ops.get(pool.get('operator_id')) or {}
    op = clean(pool.get('operator_name') or o.get('short_name') or o.get('name')) or 'unbekannter Betreiber'
    lat = float(pool.get('latitude') or (sum(a['lat']) / len(a['lat']) if a['lat'] else 0))
    lon = float(pool.get('longitude') or (sum(a['lon']) / len(a['lon']) if a['lon'] else 0))
    if not (49.0 < lat < 55.0 and 14.0 < lon < 24.2):
        continue
    name = clean(pool.get('name'))
    if name.lower() == op.lower():
        name = ''
    h24, hours = hours_of(pool.get('operating_hours'))
    street = clean(pool.get('street')) + ((' ' + clean(pool.get('house_number'))) if pool.get('house_number') else '')
    addr = ', '.join(x for x in (street, (clean(pool.get('postal_code')) + ' ' + clean(pool.get('city'))).strip()) if x)
    sq = lambda x: re.sub(r'[^0-9a-ząćęłńóśźż]', '', x.lower())
    if name and (sq(name) == sq(addr) or sq(name) == sq(street)):
        name = ''                       # „Name“ ist nur die Adresse: dann Betreiber als Titel
    text = op + ' | ' + name
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name[:80], 'kw': a['kw'], 'n': a['n'],
        'ccs': bool(a['ifs'] & CCS), 'cha': bool(a['ifs'] & CHADEMO), 'mcs': bool(a['ifs'] & MCS),
        'term': 4 in a['pay'], 'h24': h24, 'hours': hours,
        'truck': bool(a['ifs'] & MCS and not a['ifs'] & (CCS | CHADEMO)) or bool(TRUCK_RE.search(text)),
        'rest': bool(REST_RE.search(text)),
        'addr': addr,
        'price': round(min(a['prices']) / EUR_PLN, 2) if a['prices'] else None,
    })
print('EIPA: Betreiber', len(ops), '· Standorte', len(pools), '· DC ab', MIN_KW, 'kW:', len(cand), '· EUR/PLN', EUR_PLN, '· Stand', STAND)

# ---- doppelte Standorte desselben Betreibers (≤ 120 m) zusammenfassen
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
sites = []
for m in clusters.values():
    s = dict(m[0])
    s['lat'] = round(sum(x['lat'] for x in m) / len(m), 5)
    s['lon'] = round(sum(x['lon'] for x in m) / len(m), 5)
    s['kw'] = int(round(max(x['kw'] for x in m)))
    s['n'] = sum(x['n'] for x in m)
    for k in ('ccs', 'cha', 'mcs', 'term', 'rest'):
        s[k] = any(x[k] for x in m)
    s['h24'] = all(x['h24'] for x in m)
    pr = [x['price'] for x in m if x['price'] is not None]
    s['price'] = min(pr) if pr else None
    sites.append(s)
tsites = [s for s in sites if s['truck']]
for s in sites:
    s['tnear'] = (not s['truck']) and any(km(s['lat'], s['lon'], t['lat'], t['lon']) <= 0.4 for t in tsites)

# ---- Entfernung zur Autobahn (Natural Earth), wie build_osm.py
NE = os.path.join(HERE, 'ne')
try:
    from shapely.geometry import shape, Point
    from shapely.strtree import STRtree
    cs = json.load(open(os.path.join(NE, 'ne_10m_admin_0_countries.geojson')))
    PL = shape([f for f in cs['features'] if f['properties'].get('ADM0_A3') == 'POL'][0]['geometry']).buffer(0.04)
    segs = []
    for f in json.load(open(os.path.join(NE, 'ne_10m_roads.geojson')))['features']:
        if f['properties']['type'] != 'Major Highway': continue
        g = shape(f['geometry'])
        if g.intersects(PL): segs.append(g.intersection(PL))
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

# ---- im Register fehlende Standorte aus OpenStreetMap ergänzen (data/PL/osm.json, z. B. Tesla)
from registerlib import osm_fallback
for e in osm_fallback('PL', sites):
    e['mw'] = e.get('mw')
    sites.append(e)

# ---- schreiben
opsl = sorted({s['op'] for s in sites})
opi = {o: i for i, o in enumerate(opsl)}
FIELDS = ['lat', 'lon', 'op', 'name', 'addr', 'extra', 'kw', 'n', 'flags', 'hours', 'since', 'mw', 'A', 'pr', 'src']
rows = []
for s in sorted(sites, key=lambda s: (s['lat'], s['lon'])):
    flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (4 if s['mcs'] else 0) | (8 if s['term'] else 0) \
        | (16 if s['h24'] else 0) | (32 if s['truck'] else 0) | (64 if s['rest'] else 0) | (128 if s['tnear'] else 0)
    rows.append([s['lat'], s['lon'], opi[s['op']], s['name'], s['addr'], '', s['kw'], s['n'], flags,
                 s['hours'], s.get('since', ''), s['mw'], [], s['price'], s.get('src', 'eipa')])
data = {'country': 'PL', 'stand': STAND, 'source': 'eipa', 'license': 'EIPA, Urząd Dozoru Technicznego (UDT)',
        'eur_pln': EUR_PLN, 'fields': FIELDS, 'ops': opsl, 'sites': rows, 'places': [], 'axes': {},
        'opPrice': [-1] * len(opsl)}
p = os.path.join(OUT, 'sites.json')
json.dump(data, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
car = [s for s in sites if not s['truck']]
print('Standorte', len(sites), 'Pkw', len(car), 'Lkw', len(tsites))
print('Pkw ab 100 kW', sum(1 for s in car if s['kw'] >= 100), '· ≤ 3 km Autobahn', sum(1 for s in car if s['mw'] is not None and s['mw'] <= 3))
pr = sorted(s['price'] for s in sites if s['price'] is not None)
print('mit Preis', len(pr), '· Preise €/kWh', pr[::max(1, len(pr) // 10)])
print('Betreiber', collections.Counter(s['op'] for s in car).most_common(15))
print(p, os.path.getsize(p))
