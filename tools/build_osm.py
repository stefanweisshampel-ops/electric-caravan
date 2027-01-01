"""Baut die Ladesäulendaten eines Landes aus OpenStreetMap (Gespann-Lader).

Für alle Länder ohne amtliche offene Daten (Dänemark eingeschlossen).
Aufruf:   python3 build_osm.py <ISO2>          (z. B. PL)
Eingabe:  OSM_FILE (Overpass: DC-Ladestationen im Land), ORTE_FILE (GeoNames <ISO2>.txt),
          ADM1_FILE (GeoNames admin1CodesASCII.txt), ne/*.geojson (Natural Earth 10m)
Ausgabe:  ../data/<ISO2>/sites.json (Format wie NL/DK; Spalte 13 = Preis (leer), 14 = 'osm')
          ../data/<ISO2>/orte.json  (Ortsverzeichnis für die Suche, wird erst bei Bedarf geladen, alle Länder)
Lizenz:   ODbL 1.0, © OpenStreetMap-Mitwirkende; Orte: GeoNames (CC BY 4.0)
"""
import json, math, re, collections, os, datetime
from shapely.geometry import shape, Point
from shapely.strtree import STRtree
import sys

CC = sys.argv[1].upper()
ISO3 = {'DK':'DNK','PL':'POL','CZ':'CZE','SK':'SVK','HU':'HUN','SI':'SVN','HR':'HRV','BE':'BEL','LU':'LUX','IT':'ITA','ES':'ESP','PT':'PRT','SE':'SWE','NO':'NOR','FI':'FIN','IE':'IRL','GB':'GBR','RO':'ROU','BG':'BGR','GR':'GRC','EE':'EST','LV':'LVA','LT':'LTU','CH':'CHE','FR':'FRA','LI':'LIE','RS':'SRB','BA':'BIH','ME':'MNE','MK':'MKD','AL':'ALB','XK':'KOS'}[CC]
LAZY = CC != 'DK'  # große Länder: Kleinstorte weglassen, Karte lädt nach Ausschnitt

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', CC)
os.makedirs(OUT, exist_ok=True)
raw = json.load(open(os.environ.get('OSM_FILE', 'osm_%s.json' % CC.lower()), encoding='utf-8'))
STAND = (raw.get('osm3s', {}).get('timestamp_osm_base') or datetime.date.today().isoformat())[:10]

_lats = [e.get('lat', e.get('center', {}).get('lat')) for e in raw.get('elements', [])]
_lats = [x for x in _lats if x is not None] or [50.0]
KX = 111.32 * math.cos(math.radians(sorted(_lats)[len(_lats) // 2]))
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
TRUCK_RE = re.compile(r'milence|lastbil|truck|\blkw\b|lkw[- ]|e-?lkw|nutzfahrzeug|schwerverkehr', re.I)
REST_RE = re.compile(r'rasteplads|motorvejsstation|serviceanl|autohof|rasthof|raststation|raststätte|rastplatz|rastanlage|autobahnstation'
                     r'|aire de |area di servizio|area de servicio|área de servi|área de serviço|rastplats|motorway services|\bservices\b|\bmop\b'
                     r'|miejsce obsługi|odpočívadlo|odpočívka|pihenő|počivališče|odmorište|autogrill|rasthaus', re.I)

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
from shapely.geometry import box as _box
AT = shape([f for f in cs['features'] if f['properties'].get('ADM0_A3') == ISO3][0]['geometry'])
AT = AT.intersection(_box(-25, 34, 45, 72)).buffer(0.04)  # nur Europa (z. B. ohne Überseegebiete von FR/PT/ES)
BB = AT.bounds
# nur Standorte im europäischen Teil des Landes (OSM-Länderfläche von FR/ES/PT/NO enthält Überseegebiete)
_n = len(sites)
sites = [x for x in sites if AT.contains(Point(x['lon'], x['lat']))]
tsites = [x for x in sites if x['truck']]
if len(sites) < _n: print('außerhalb Europas/der Landesfläche entfernt:', _n - len(sites))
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

# ---- Ortsverzeichnis für die Suche (GeoNames, Regionen aus admin1CodesASCII)
REG = {}
for line in open(os.environ.get('ADM1_FILE', 'admin1CodesASCII.txt'), encoding='utf-8'):
    f = line.rstrip('\n').split('\t')
    if f[0].startswith(CC + '.'): REG[f[0].split('.', 1)[1]] = f[1]
best, ascii_of = {}, {}
for line in open(os.environ.get('ORTE_FILE', CC + '.txt'), encoding='utf-8'):
    f = line.rstrip('\n').split('\t')
    if len(f) < 15 or f[6] != 'P' or f[7] in ('PPLX', 'PPLH', 'PPLQ', 'PPLW'): continue
    name, la, lo, adm1, pop = f[1], float(f[4]), float(f[5]), f[10], int(f[14] or 0)
    if not (BB[1] < la < BB[3] and BB[0] < lo < BB[2]): continue
    if LAZY and pop < 300 and f[7] not in ('PPLC', 'PPLA', 'PPLA2', 'PPLA3'): continue  # Kleinstorte weglassen (Dateigröße bei großen Ländern)
    w = max(1, round(math.sqrt(pop) / 5)) if pop else 1
    if f[7] in ('PPLC', 'PPLA'): w = max(w, 60)
    k = (name, REG.get(adm1, ''))
    if k not in best or w > best[k][4]:
        best[k] = [name, REG.get(adm1, ''), round(la, 4), round(lo, 4), w]
        if f[2] and f[2] != name: ascii_of[name] = f[2]  # ASCII-Name (z. B. Krakow) für die Aliasliste
places = sorted(best.values(), key=lambda p: -p[4])
# amtliche bzw. deutsche Namen zusätzlich, damit die Suche sie findet
RENAME = {'Århus': 'Aarhus'}
ALIAS = {'Copenhagen': ['København', 'Kopenhagen'], 'Helsingør': ['Helsingör'], 'Warsaw': ['Warszawa', 'Warschau'],
         'Prague': ['Praha', 'Prag'], 'Rome': ['Roma', 'Rom'], 'Milan': ['Milano', 'Mailand'], 'Naples': ['Napoli', 'Neapel'],
         'Venice': ['Venezia', 'Venedig'], 'Florence': ['Firenze', 'Florenz'], 'Turin': ['Torino'], 'Genoa': ['Genova', 'Genua'],
         'Lisbon': ['Lisboa', 'Lissabon'], 'Brussels': ['Bruxelles', 'Brüssel', 'Brussel'], 'Antwerp': ['Antwerpen'],
         'Ghent': ['Gent'], 'Bruges': ['Brugge', 'Brügge'], 'Liège': ['Lüttich'], 'Bucharest': ['București', 'Bukarest'],
         'Belgrade': ['Beograd', 'Belgrad'], 'Athens': ['Athína', 'Athen'], 'Gothenburg': ['Göteborg'],
         'Pilsen': ['Plzeň'], 'Brno': ['Brünn'], 'Wroclaw': ['Wrocław', 'Breslau'], 'Gdansk': ['Gdańsk', 'Danzig'],
         'Krakow': ['Kraków', 'Krakau'], 'Poznan': ['Poznań', 'Posen'], 'Szczecin': ['Stettin'], 'Bratislava': ['Pressburg'],
         'Ljubljana': ['Laibach'], 'Zagreb': ['Agram'], 'Venlo': [], 'Seville': ['Sevilla'], 'Zurich': ['Zürich'],
         'Geneva': ['Genève', 'Genf'], 'Lucerne': ['Luzern'], 'Bern': ['Berne'], 'Nice': ['Nizza']}
for p in places:
    if p[0] in RENAME: p[0] = RENAME[p[0]]
for p in list(places):
    for a in ALIAS.get(p[0], []) or ALIAS.get(ascii_of.get(p[0], ''), []):
        if not any(q[0] == a for q in places): places.append([a, p[1], p[2], p[3], p[4]])
places.sort(key=lambda p: -p[4])

# ---- kompakt schreiben (wie DE, Spalte 13 = OSM-Objekt, 14 = Verifizierung)
ops = sorted({s['op'] for s in sites})
opi = {o: i for i, o in enumerate(ops)}
FIELDS = ['lat', 'lon', 'op', 'name', 'addr', 'extra', 'kw', 'n', 'flags', 'hours', 'since', 'mw', 'A', 'pr', 'src']
rows = []
for s in sorted(sites, key=lambda s: (s['lat'], s['lon'])):
    flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (4 if s['mcs'] else 0) | (8 if s['term'] else 0) \
        | (16 if s['h24'] else 0) | (32 if s['truck'] else 0) | (64 if s['rest'] else 0) | (128 if s['tnear'] else 0)
    rows.append([s['lat'], s['lon'], opi[s['op']], s['name'], s['addr'], '', s['kw'], s['n'], flags,
                 s['hours'], s['since'], s['mw'], [], None, 'osm'])
data = {'country': CC, 'stand': STAND, 'source': 'osm', 'license': 'ODbL 1.0, © OpenStreetMap-Mitwirkende',
        'fields': FIELDS, 'ops': ops, 'sites': rows, 'places': [], 'axes': {}, 'opPrice': [-1] * len(ops)}
# Länder mit amtlichem Register: OSM nur als Ergänzung (osm.json), die Karte lädt weiter sites.json aus dem Register
p = os.path.join(OUT, os.environ.get('OUT_NAME') or 'sites.json')
json.dump(data, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
# Ortsverzeichnis getrennt in orte.json: die App lädt es erst, wenn jemand die Suche benutzt.
json.dump(places, open(os.path.join(OUT, 'orte.json'), 'w'), ensure_ascii=False, separators=(',', ':'))

car = [s for s in sites if not s['truck']]
print('Stand', STAND)
print('verifizierte Standorte', len(sites), 'Pkw', len(car), 'Lkw', len(tsites))
print('Pkw ab 100 kW', sum(1 for s in car if s['kw'] >= 100), '· ≤ 3 km Autobahn', sum(1 for s in car if s['mw'] is not None and s['mw'] <= 3))
print('Betreiber', collections.Counter(s['op'] for s in car).most_common(15))
print('Orte', len(places), '·', p, os.path.getsize(p))
