"""Baut die Ladesäulendaten für Österreich (Gespann-Lader) aus OpenStreetMap.

Das amtliche Ladestellenverzeichnis der E-Control ist nur über eine API mit
Auflagen nutzbar. Bis es offene Daten gibt, nehmen wir OpenStreetMap
(© OpenStreetMap-Mitwirkende, ODbL) – und davon nur Stationen, die sich
verifizieren lassen:

  EVSE    offizielle Ladepunkt-ID (ref:EU:EVSE = AT*…, von der E-Control vergeben)
  LS      Quelle laut OSM: ladestellen.at (amtliches Verzeichnis)
  SURVEY  vor Ort erfasst (source=survey…) oder geprüft (check_date ab 2024)

Eingabe:  osm_at.json   – Overpass-Ergebnis (amenity=charging_station in AT, out center tags meta)
          orte_at.json  – Overpass-Ergebnis (place=city/town/village/suburb/hamlet in AT)
          ne/*.geojson  – Natural Earth 10m (Autobahnen, Ländergrenzen)
Ausgabe:  ../data/AT/sites.json  (gleiches Format wie data/DE/sites.json,
          plus Spalte 13 = OSM-Objekt, Spalte 14 = Verifizierung)

Aufruf:   cd tools && python3 build_at.py
"""
import json, math, re, collections, os, datetime
from shapely.geometry import shape, Point
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'AT')
os.makedirs(OUT, exist_ok=True)
raw = json.load(open(os.environ.get('OSM_AT', 'osm_at.json'), encoding='utf-8'))
STAND = (raw.get('osm3s', {}).get('timestamp_osm_base') or datetime.date.today().isoformat())[:10]

KX = 111.32 * math.cos(math.radians(47.5))
KY = 110.57
def km(a_lat, a_lon, b_lat, b_lon):
    return math.hypot((a_lat - b_lat) * KY, (a_lon - b_lon) * KX)

def clean(x):
    return re.sub(r'\s+', ' ', str(x or '')).strip()

def kw_of(v):
    """höchste Leistung aus einem OSM-output-Wert wie '150 kW', '50;22 kW', '300kW'."""
    best = 0.0
    for part in re.split(r'[;,/]', v or ''):
        m = re.search(r'(\d+(?:[.,]\d+)?)\s*(k?W|kVA)?', part, re.I)
        if not m: continue
        x = float(m.group(1).replace(',', '.'))
        unit = (m.group(2) or '').lower()
        if unit == 'w' or x > 2000: x /= 1000
        best = max(best, x)
    return best

def count_of(v):
    try:
        return int(str(v).split(';')[0])
    except Exception:
        return 0

DC = ('type2_combo', 'chademo', 'tesla_supercharger_ccs', 'tesla_supercharger', 'mcs')
TRUCK_RE = re.compile(r'milence|truck|\blkw\b|lkw[- ]|e-?lkw|nutzfahrzeug|schwerverkehr', re.I)
REST_RE = re.compile(r'autohof|rasthof|raststation|raststätte|rastplatz|rastanlage|autobahnstation', re.I)

def verified(t):
    v = []
    if re.search(r'\bAT\*', t.get('ref:EU:EVSE', '')): v.append('EVSE')
    if 'ladestellen' in t.get('source', '').lower(): v.append('LS')
    if re.search(r'surve', t.get('source', ''), re.I) or t.get('check_date', '') >= '2024': v.append('SURVEY')
    return v

cand = []
for e in raw['elements']:
    t = e.get('tags', {})
    lat = e.get('lat', e.get('center', {}).get('lat'))
    lon = e.get('lon', e.get('center', {}).get('lon'))
    if lat is None: continue
    if t.get('access') in ('private', 'no', 'customers_only') or t.get('motorcar') == 'no' and t.get('hgv') not in ('yes', 'designated'):
        continue
    if any(k.startswith('disused') or k.startswith('abandoned') for k in t): continue
    socks = [s for s in DC if 'socket:' + s in t]
    if not socks: continue
    kw = max([kw_of(t.get('socket:%s:output' % s)) for s in socks] + [kw_of(t.get('charging_station:output'))])
    if kw < 50: continue  # auch unbekannte Leistung fällt raus (nicht prüfbar)
    n = sum(count_of(t.get('socket:' + s)) for s in socks if s not in ('tesla_supercharger',)) or \
        count_of(t.get('socket:tesla_supercharger')) or count_of(t.get('capacity:motorcar')) or count_of(t.get('capacity')) or 1
    op = clean(t.get('operator') or t.get('brand') or t.get('network'))
    text = ' | '.join(clean(t.get(k)) for k in ('operator', 'brand', 'network', 'name', 'description'))
    truck = 'mcs' in socks or bool(TRUCK_RE.search(text)) or (t.get('hgv') == 'designated' and t.get('motorcar') in ('no', None)) \
        or t.get('motorcar') == 'no' or kw >= 600
    street = clean(t.get('addr:street') or t.get('object:street') or t.get('addr:place') or t.get('object:place'))
    hn = clean(t.get('addr:housenumber') or t.get('object:housenumber'))
    pc = clean(t.get('addr:postcode') or t.get('object:postcode'))
    city = clean(t.get('addr:city') or t.get('object:city'))
    pay = any(t.get(k) == 'yes' for k in ('payment:credit_cards', 'payment:debit_cards', 'payment:contactless', 'payment:cards',
                                          'payment:visa', 'payment:mastercard', 'payment:maestro', 'authentication:contactless'))
    cand.append({
        'id': e['type'][0] + str(e['id']), 'lat': lat, 'lon': lon, 'op': op, 'kw': kw, 'n': n, 'truck': truck,
        'ccs': any(s in socks for s in ('type2_combo', 'tesla_supercharger_ccs')), 'cha': 'chademo' in socks, 'mcs': 'mcs' in socks,
        'term': pay, 'hours': clean(t.get('opening_hours')), 'since': clean(t.get('start_date'))[:10],
        'name': clean(t.get('name')), 'street': street + ('' if not hn else ' ' + hn), 'pc': pc, 'city': city,
        'rest': bool(REST_RE.search(text)), 'ver': verified(t), 'text': text,
    })
print('DC-Kandidaten ab 50 kW', len(cand), 'davon verifizierbar', sum(1 for c in cand if c['ver']))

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
    ver = sorted({v for m in members for v in m['ver']})
    if not ver: continue  # nur verifizierbare Standorte
    lat = sum(m['lat'] for m in members) / len(members)
    lon = sum(m['lon'] for m in members) / len(members)
    op = first(members, 'op') or 'unbekannter Betreiber'
    name = first(members, 'name')
    if name.lower() == op.lower(): name = ''
    street, pc, city = first(members, 'street'), first(members, 'pc'), first(members, 'city')
    hours = first(members, 'hours')
    sites.append({
        'lat': round(lat, 5), 'lon': round(lon, 5), 'op': op, 'name': name[:80], 'street': street, 'pc': pc, 'city': city,
        'kw': int(round(max(m['kw'] for m in members))), 'n': sum(m['n'] for m in members),
        'ccs': any(m['ccs'] for m in members), 'cha': any(m['cha'] for m in members), 'mcs': any(m['mcs'] for m in members),
        'term': any(m['term'] for m in members), 'h24': hours == '24/7', 'hours': '' if hours == '24/7' else hours,
        'since': max(m['since'] for m in members), 'truck': members[0]['truck'], 'rest': any(m['rest'] for m in members),
        'osm': members[0]['id'], 'ver': ver,
    })

# Ort ergänzen, wo OSM keine Adresse hat: nächster Ort (OSM place) im Umkreis von 5 km
orte_p = os.environ.get('ORTE_AT', os.path.join(os.path.dirname(os.environ.get('OSM_AT', 'osm_at.json')) or '.', 'orte_at.json'))
orte = [e for e in json.load(open(orte_p, encoding='utf-8'))['elements'] if e.get('lat') is not None]
RANK = {'city': 1000, 'town': 100, 'village': 10, 'suburb': 3, 'hamlet': 1}
ogrid = collections.defaultdict(list)
for o in orte:
    ogrid[(round(o['lat'] / 0.05), round(o['lon'] / 0.05))].append(o)
def nearest_place(lat, lon):
    gy, gx = round(lat / 0.05), round(lon / 0.05)
    best, bd = None, 9e9
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            for o in ogrid.get((gy + dy, gx + dx), []):
                if o['tags']['place'] in ('hamlet', 'suburb'): continue
                d = km(lat, lon, o['lat'], o['lon'])
                if d < bd: best, bd = o, d
    return (best['tags']['name'], bd) if best and bd <= 5 else (None, None)
for s in sites:
    if s['city']: continue
    n, d = nearest_place(s['lat'], s['lon'])
    if n: s['city'] = n if d <= 1.5 else 'bei ' + n
for s in sites:
    s['addr'] = ', '.join(x for x in (s['street'], (s['pc'] + ' ' + s['city']).strip()) if x)

# Lkw-Ladepark in der Nähe
tsites = [s for s in sites if s['truck']]
for s in sites:
    s['tnear'] = (not s['truck']) and any(km(s['lat'], s['lon'], t['lat'], t['lon']) <= 0.4 for t in tsites)

# ---- Entfernung zur Autobahn (Natural Earth). Autobahnnummern werden für AT nicht
# vergeben (die Namen A1, A2 … würden mit den deutschen kollidieren).
NE = os.path.join(HERE, 'ne')
cs = json.load(open(os.path.join(NE, 'ne_10m_admin_0_countries.geojson')))
AT = shape([f for f in cs['features'] if f['properties'].get('ADM0_A3') == 'AUT'][0]['geometry']).buffer(0.04)
segs = []
for f in json.load(open(os.path.join(NE, 'ne_10m_roads.geojson')))['features']:
    if f['properties']['type'] != 'Major Highway': continue
    g = shape(f['geometry'])
    if g.intersects(AT): segs.append(g.intersection(AT))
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

# ---- Ortsverzeichnis für die Suche: alle Orte aus OSM, gewichtet nach Ortsgröße
# und Zahl der Ladestationen (wie in DE wird absteigend sortiert)
nst = collections.Counter(clean(e.get('tags', {}).get('addr:city') or e.get('tags', {}).get('object:city')) for e in raw['elements'])
seen = set(); places = []
for o in sorted(orte, key=lambda o: -RANK.get(o['tags']['place'], 0)):
    n = o['tags']['name']
    if n in seen: continue
    seen.add(n)
    places.append([n, 'AT', round(o['lat'], 4), round(o['lon'], 4), RANK.get(o['tags']['place'], 1) // 10 + nst.get(n, 0)])
places.sort(key=lambda p: -p[4])

# ---- kompakt schreiben (wie DE, Spalte 13 = OSM-Objekt, 14 = Verifizierung)
ops = sorted({s['op'] for s in sites})
opi = {o: i for i, o in enumerate(ops)}
FIELDS = ['lat', 'lon', 'op', 'name', 'addr', 'extra', 'kw', 'n', 'flags', 'hours', 'since', 'mw', 'A', 'osm', 'ver']
rows = []
for s in sorted(sites, key=lambda s: (s['lat'], s['lon'])):
    flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (4 if s['mcs'] else 0) | (8 if s['term'] else 0) \
        | (16 if s['h24'] else 0) | (32 if s['truck'] else 0) | (64 if s['rest'] else 0) | (128 if s['tnear'] else 0)
    rows.append([s['lat'], s['lon'], opi[s['op']], s['name'], s['addr'], '', s['kw'], s['n'], flags,
                 s['hours'], s['since'], s['mw'], [], s['osm'], ','.join(s['ver'])])
data = {'country': 'AT', 'stand': STAND, 'source': 'osm', 'license': 'ODbL 1.0, © OpenStreetMap-Mitwirkende',
        'fields': FIELDS, 'ops': ops, 'sites': rows, 'places': places, 'axes': {}, 'opPrice': [-1] * len(ops)}
p = os.path.join(OUT, 'sites.json')
json.dump(data, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))

car = [s for s in sites if not s['truck']]
print('Stand', STAND)
print('verifizierte Standorte', len(sites), 'Pkw', len(car), 'Lkw', len(tsites))
print('Pkw ab 100 kW', sum(1 for s in car if s['kw'] >= 100), '· ≤ 3 km Autobahn', sum(1 for s in car if s['mw'] is not None and s['mw'] <= 3))
print('Verifizierung', collections.Counter(','.join(s['ver']) for s in sites).most_common())
print('ohne Ort', sum(1 for s in sites if not s['city']), '· Orte', len(places), '·', p, os.path.getsize(p))
