"""Baut die Ladesäulendaten für Deutschland (Gespann-Lader).

Eingabe:  lad.json.gz  – Ladesäulenregister der Bundesnetzagentur (CC BY 4.0),
                         erzeugt von bnetza_register.py (Format wie https://github.com/ratopi/ladesaeule)
          ../data/DE/autobahnen.json – Autobahnverläufe aus OpenStreetMap (ODbL), siehe autobahn.py
Ausgabe:  ../data/DE/sites.json, ../data/mw.json

Aufruf:   cd tools && python3 build_de.py
Benötigt: pip install shapely
"""
import gzip, json, math, re, collections, os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
os.makedirs(os.path.join(OUT, 'DE'), exist_ok=True)
raw = json.load(gzip.open('lad.json.gz', 'rt', encoding='utf-8'))
rows = raw['data']
STAND = raw['meta']['source'].rsplit('_', 1)[-1].replace('.csv', '')  # 2026-09-01

KX = 111.32 * math.cos(math.radians(51.0))  # km per degree lon (approx for DE)
KY = 110.57

def km(a_lat, a_lon, b_lat, b_lon):
    return math.hypot((a_lat - b_lat) * KY, (a_lon - b_lon) * KX)

def fnum(x):
    try:
        return float(str(x).replace(',', '.'))
    except Exception:
        return 0.0

TRUCK_RE = re.compile(r'milence|daimler truck|truck|\blkw\b|lkw[- ]|nutzfahrzeug|park your truck|e-?lkw|schwerlast', re.I)
REST_RE = re.compile(r'autohof|rasthof|raststätte|rastanlage|rastplatz|\bT&R\b|tank ?& ?rast', re.I)

def dc_points(s):
    pts = []
    for p in s['charging'].get('points', []):
        best = 0.0
        plugs = set()
        for pl, pw in zip(p.get('plugs', []), p.get('power', [])):
            if pl.startswith('DC'):
                best = max(best, fnum(pw))
                if 'Combo' in pl: plugs.add('CCS')
                elif 'CHAdeMO' in pl: plugs.add('CHA')
                elif 'MCS' in pl: plugs.add('MCS')
        if best > 0:
            pts.append((best, plugs))
    return pts

# Korrekturen einzelner Registereinträge (data/DE/korrekturen.json, nur mit Quelle)
_kf = os.path.join(OUT, 'DE', 'korrekturen.json')
KORR = {str(e['id']): e for e in json.load(open(_kf, encoding='utf-8'))['eintraege']} if os.path.exists(_kf) else {}
for s in rows:
    e = KORR.get(str(s.get('id')))
    if e:
        if 'lat' in e:
            s['geo'] = {'lat': e['lat'], 'lon': e['lon']}
        if 'street' in e:
            s['addr']['street'] = e['street']
print('Korrekturen angewendet', sum(str(s.get('id')) in KORR for s in rows), 'von', len(KORR))

cand = []
for s in rows:
    if s.get('status') != 'operational':
        continue
    pts = dc_points(s)
    if not pts or max(p[0] for p in pts) < 50:
        continue
    text = ' | '.join(str(x or '') for x in (s.get('operator'), s.get('display_name'), s.get('location_name'), s.get('addr', {}).get('address_extra')))
    mcs = any('MCS' in p[1] for p in pts)
    truck = mcs or bool(TRUCK_RE.search(text)) or max(p[0] for p in pts) >= 600
    cand.append({'s': s, 'pts': pts, 'truck': truck, 'text': text})

print('candidate rows', len(cand), 'truck rows', sum(c['truck'] for c in cand))

# ---- cluster rows into sites (same operator + same truck flag, within 120 m)
# Betreiber, die im Register unter mehreren Firmennamen melden, gelten beim Zusammenfassen als einer
# (sonst stehen z. B. alte und neue E.ON-Säulen am selben Rastplatz als zwei Standorte auf der Karte).
OP_ALIAS = {
    'e.on drive infrastructure gmbh': 'e.on drive germany gmbh',
    'egt energie gmbh': 'egt energy solutions gmbh',
}
def opkey(o):
    o = re.sub(r'\s+', ' ', (o or '').strip().lower())
    return OP_ALIAS.get(o, o)
parent = list(range(len(cand)))
def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i
def union(a, b):
    ra, rb = find(a), find(b)
    if ra != rb: parent[rb] = ra

grid = collections.defaultdict(list)
CELL = 0.002
for i, c in enumerate(cand):
    g = c['s']['geo']
    grid[(round(g['lat'] / CELL), round(g['lon'] / CELL))].append(i)
for (gy, gx), idxs in grid.items():
    neigh = []
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            neigh += grid.get((gy + dy, gx + dx), [])
    for i in idxs:
        ci = cand[i]
        for j in neigh:
            if j <= i: continue
            cj = cand[j]
            if ci['truck'] != cj['truck']: continue
            if opkey(ci['s']['operator']) != opkey(cj['s']['operator']): continue
            if km(ci['s']['geo']['lat'], ci['s']['geo']['lon'], cj['s']['geo']['lat'], cj['s']['geo']['lon']) <= 0.12:
                union(i, j)

# Zweiter Durchgang: gleiche Raststätte mit Fahrtrichtung (z. B. „Gudow Süd“ und „Raststätte Gudow Süd“) bis 300 m,
# damit alte und neue Säulen desselben Betreibers an einer Raststättenseite ein Standort bleiben.
def rastkey(c):
    a = c['s'].get('addr') or {}
    for x in (c['s'].get('location_name'), a.get('street'), a.get('address_extra')):
        k = _rastkey(x)
        if k:
            return k
    return None
def _rastkey(x):
    x = str(x or '').lower()
    x = re.sub(r'tank- und rastanlage|raststätte|rastanlage|autobahntankstelle|\bbab\s*\d+|\bufc\s*\d+|\ba\s?\d+\b|nordrhein-westfalen', ' ', x)
    x = re.sub(r'[^a-zäöüß]+', ' ', x).split()
    if not x or x[-1] not in ('nord', 'süd', 'ost', 'west'):
        return None
    return ' '.join(x)
rk = collections.defaultdict(list)
for i, c in enumerate(cand):
    k = rastkey(c)
    if k:
        rk[(opkey(c['s']['operator']), c['truck'], k)].append(i)
for idxs in rk.values():
    for a in idxs:
        for b in idxs:
            if a < b and km(cand[a]['s']['geo']['lat'], cand[a]['s']['geo']['lon'], cand[b]['s']['geo']['lat'], cand[b]['s']['geo']['lon']) <= 0.3:
                union(a, b)

clusters = collections.defaultdict(list)
for i in range(len(cand)):
    clusters[find(i)].append(cand[i])
print('sites', len(clusters))

def short_op(s):
    dn = (s.get('display_name') or '').strip()
    op = (s.get('operator') or '').strip()
    name = dn or op
    return re.sub(r'\s+', ' ', name)

def clean(x):
    return re.sub(r'\s+', ' ', str(x or '')).strip()

def human(x):
    x = clean(x)
    if not x: return ''
    if re.search(r'\d{4,}', x) or x.count('_') >= 2 or (('_' in x) and (' ' not in x)):
        return ''
    if len(x) > 80: return x[:80]
    return x

sites = []
for members in clusters.values():
    members.sort(key=lambda m: m['s']['charging'].get('commissioning_date') or '', reverse=True)
    lat = sum(m['s']['geo']['lat'] for m in members) / len(members)
    lon = sum(m['s']['geo']['lon'] for m in members) / len(members)
    # Weit auseinanderliegende Gruppen (über die Raststätten-Regel) nicht in die Mitte setzen – die läge evtl.
    # auf der Fahrbahn –, sondern an den stärksten (bei Gleichstand neuesten) Lader.
    if max(km(lat, lon, m['s']['geo']['lat'], m['s']['geo']['lon']) for m in members) > 0.12:
        best = max(members, key=lambda m: (max(p[0] for p in m['pts']), m['s']['charging'].get('commissioning_date') or ''))
        lat, lon = best['s']['geo']['lat'], best['s']['geo']['lon']
    s0 = members[0]['s']
    ops = collections.Counter(short_op(m['s']) for m in members)
    op = ops.most_common(1)[0][0]
    names = collections.Counter(human(m['s'].get('location_name')) for m in members if human(m['s'].get('location_name')))
    name = names.most_common(1)[0][0] if names else ''
    extras = collections.Counter(human(m['s']['addr'].get('address_extra')) for m in members if human(m['s']['addr'].get('address_extra')))
    extra = extras.most_common(1)[0][0] if extras else ''
    a = s0['addr']
    hn = clean(a.get('house_number'))
    street = clean(a.get('street')) + ('' if hn in ('', '0') else ' ' + hn)
    city = clean(a.get('city'))
    addr = f"{street}, {clean(a.get('postcode'))} {city}".strip(', ')
    allpts = [p for m in members for p in m['pts']]
    maxkw = int(round(max(p[0] for p in allpts)))
    n = len(allpts)
    plugs = set()
    for p in allpts: plugs |= p[1]
    pay = set()
    hours = ''
    for m in members:
        acc = m['s'].get('access', {})
        for p in acc.get('payment', []) or []:
            pay.add(p)
        if acc.get('opening_hours') and not hours:
            hours = acc['opening_hours']
    terminal = any(('credit' in p or 'debit' in p) for p in pay)
    newest = max((m['s']['charging'].get('commissioning_date') or '') for m in members)
    truck = members[0]['truck']
    text = ' '.join(m['text'] for m in members)
    rest = bool(REST_RE.search(text))
    sites.append({
        'lat': round(lat, 5), 'lon': round(lon, 5), 'op': op, 'name': name, 'addr': addr,
        'extra': extra, 'kw': maxkw, 'n': n,
        'ccs': 'CCS' in plugs, 'cha': 'CHA' in plugs, 'mcs': 'MCS' in plugs,
        'term': terminal, 'hours': '' if hours == '24/7' else hours, 'h24': hours == '24/7',
        'since': newest, 'truck': truck, 'rest': rest, 'city': city,
    })

# truck site nearby (for car sites)
truck_sites = [s for s in sites if s['truck']]
tgrid = collections.defaultdict(list)
for t in truck_sites:
    tgrid[(round(t['lat'] / 0.01), round(t['lon'] / 0.01))].append(t)
for s in sites:
    s['tnear'] = False
    if s['truck']: continue
    gy, gx = round(s['lat'] / 0.01), round(s['lon'] / 0.01)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            for t in tgrid.get((gy + dy, gx + dx), []):
                if km(s['lat'], s['lon'], t['lat'], t['lon']) <= 0.4:
                    s['tnear'] = True

# ---- Entfernung zur Autobahn und Autobahnnummern (Verläufe aus OpenStreetMap, siehe autobahn.py)
import autobahn
werte, axes = autobahn.zuordnen([(s['lat'], s['lon']) for s in sites])
for s, (s['mw'], s['A']) in zip(sites, werte):
    pass

# ---- compact encoding
ops = sorted(set(s['op'] for s in sites))
opi = {o: i for i, o in enumerate(ops)}
cities = sorted(set(s['city'] for s in sites))
FIELDS = ['lat', 'lon', 'op', 'name', 'addr', 'extra', 'kw', 'n', 'flags', 'hours', 'since', 'mw', 'A']
out_rows = []
for s in sorted(sites, key=lambda s: (s['lat'], s['lon'])):
    flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (4 if s['mcs'] else 0) | (8 if s['term'] else 0) \
        | (16 if s['h24'] else 0) | (32 if s['truck'] else 0) | (64 if s['rest'] else 0) | (128 if s['tnear'] else 0)
    out_rows.append([s['lat'], s['lon'], opi[s['op']], s['name'], s['addr'], s['extra'], s['kw'], s['n'], flags,
                     s['hours'], s['since'], s['mw'], s['A']])

# gazetteer from the whole register (all stations); places without a charger are added from GeoNames below
# Schreibweisen, die sich nur in Groß-/Kleinschreibung (oder ß/ss) unterscheiden, zählen als ein Ort
# („hamburg“, „HEidelberg“, „Giessen“); angezeigt wird die häufigste Schreibweise.
# Ortsmitte robust gegen falsch verortete Säulen im Register: dichtester Haufen statt Mittelwert.
# Mit dem Mittelwert lag „Halle (Saale)“ bei Gröningen; mit dem Median landeten Orte, bei denen viele Säulen
# den Firmensitz des Betreibers als Ort tragen (Meßstetten, Wendlingen am Neckar), irgendwo im Land.
# Echte Säulen eines Ortes liegen eng beieinander, falsch zugeordnete verstreut.
gz = collections.defaultdict(lambda: [[], collections.Counter()])
for s in rows:
    a = s['addr']; c = clean(a.get('city'))
    if not c: continue
    k = (c.casefold(), a.get('state') or '')
    g = gz[k]; g[0].append((s['geo']['lat'], s['geo']['lon'])); g[1][c] += 1
def center(pts):
    # Kacheln von 0,1° × 0,15° (etwa 11 × 10 km); die Kachel, die mit ihren 8 Nachbarn die meisten Säulen hat,
    # gibt die Stelle vor; gemittelt werden dann alle Säulen bis 15 km um deren Schwerpunkt.
    # Rückgabe: Breite, Länge, Anteil der Säulen, die dazu zählen
    cell = collections.defaultdict(list)
    for p in pts: cell[(math.floor(p[0] / 0.1), math.floor(p[1] / 0.15))].append(p)
    block = lambda c: [p for dy in (-1, 0, 1) for dx in (-1, 0, 1) for p in cell.get((c[0] + dy, c[1] + dx), ())]
    best = block(max(cell, key=lambda c: (len(block(c)), len(cell[c]))))
    cla, clo = sum(p[0] for p in best) / len(best), sum(p[1] for p in best) / len(best)
    kx = math.cos(math.radians(cla))
    near = [p for p in pts if math.hypot(p[0] - cla, (p[1] - clo) * kx) * 111.2 <= 15] or best
    return sum(p[0] for p in near) / len(near), sum(p[1] for p in near) / len(near), len(near) / len(pts)
STATE = {'Baden-Württemberg': 'BW', 'Bayern': 'BY', 'Berlin': 'BE', 'Brandenburg': 'BB', 'Bremen': 'HB', 'Hamburg': 'HH', 'Hessen': 'HE',
         'Mecklenburg-Vorpommern': 'MV', 'Niedersachsen': 'NI', 'Nordrhein-Westfalen': 'NW', 'Rheinland-Pfalz': 'RP', 'Saarland': 'SL',
         'Sachsen': 'SN', 'Sachsen-Anhalt': 'ST', 'Schleswig-Holstein': 'SH', 'Thüringen': 'TH'}
places = []
def spelling(names):  # häufigste Schreibweise, bei Gleichstand eine normal geschriebene (Großbuchstabe vorn, nicht alles groß)
    return max(names, key=lambda c: (names[c], c[:1].isupper() and not c.isupper()))
# Grober Rahmen je Bundesland (Breite von–bis, Länge von–bis, mit etwas Rand): Säulen, die laut Register in einem Land
# stehen, aber weit außerhalb liegen, zählen nicht (Meßstetten, BW: die meisten Säulen lagen in der Nordsee).
BOX = {'BW': (47.45, 49.85, 7.45, 10.55), 'BY': (47.2, 50.65, 8.9, 13.9), 'BE': (52.3, 52.7, 13.05, 13.8),
       'BB': (51.3, 53.6, 11.2, 14.8), 'HB': (52.95, 53.65, 8.45, 9.05), 'HH': (53.35, 53.8, 8.05, 10.35),
       'HE': (49.35, 51.7, 7.7, 10.3), 'MV': (53.05, 54.75, 10.55, 14.45), 'NI': (51.25, 53.95, 6.6, 11.65),
       'NW': (50.3, 52.55, 5.8, 9.5), 'RP': (48.9, 51.0, 6.05, 8.55), 'SL': (49.05, 49.7, 6.3, 7.45),
       'SN': (50.15, 51.7, 11.85, 15.05), 'ST': (50.9, 53.05, 10.5, 13.25), 'SH': (53.3, 55.1, 7.8, 11.35),
       'TH': (50.15, 51.7, 9.85, 12.7)}
unsure = []
for (_, st), (allpts, names) in gz.items():
    b = BOX.get(STATE.get(st, ''))
    pts = [p for p in allpts if not b or (b[0] <= p[0] <= b[1] and b[2] <= p[1] <= b[3])] or allpts
    la, lo, share = center(pts)
    places.append([spelling(names), STATE.get(st, ''), round(la, 4), round(lo, 4), len(allpts)])
    if share < 0.5 and len(pts) >= 5: unsure.append((len(pts), round(share * 100), spelling(names), STATE.get(st, ''), round(la, 4), round(lo, 4)))
places.sort(key=lambda p: -p[4])
# Zum Nachsehen im Lauf-Protokoll: Orte, bei denen die meisten Säulen weit verstreut liegen
print('places with scattered stations', len(unsure))
for u in sorted(unsure, reverse=True)[:25]: print('  %d Säulen, %d%% im Haufen: %s (%s) → %s, %s' % u)
# Orte ohne Ladesäule aus GeoNames ergänzen (Dranske, Raßnitz …)
from orte_de import ergaenze
places = ergaenze(places)

import prices as PR
data = {'stand': STAND, 'fields': FIELDS, 'ops': ops, 'sites': out_rows, 'places': [],
        'axes': axes,
        'prices': PR.export(), 'adac': PR.ADAC, 'motion': PR.MOTION, 'enbwm': PR.ENBW_M, 'opPrice': [PR.price_index(o) for o in ops],
        'priceStand': PR.PRICE_STAND}
data['country'] = 'DE'
json.dump(data, open(os.path.join(OUT, 'DE', 'sites.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
# Ortsverzeichnis getrennt in orte.json: die App lädt es erst, wenn jemand die Suche benutzt.
json.dump(places, open(os.path.join(OUT, 'DE', 'orte.json'), 'w'), ensure_ascii=False, separators=(',', ':'))

autobahn.schreibe_mw()

print('stand', STAND)
print('sites total', len(sites), 'truck sites', len(truck_sites), 'car sites', len(sites) - len(truck_sites))
print('car sites with truck park nearby', sum(1 for s in sites if s['tnear']))
print('car sites <=3km motorway', sum(1 for s in sites if not s['truck'] and s['mw'] is not None and s['mw'] <= 3))
print('ops', len(ops), 'places', len(places))
for f in (os.path.join(OUT, 'DE', 'sites.json'), os.path.join(OUT, 'mw.json')):
    print(f, os.path.getsize(f))
