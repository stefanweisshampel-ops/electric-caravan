"""Gemeinsame Bausteine für Länder aus amtlichen Registern (Tschechien, Spanien …).

Jedes Importskript liefert eine Liste von Kandidaten (dict mit lat, lon, op, name, addr, kw, n, ccs, cha, mcs,
term, h24, hours, truck, rest, price, since) und ruft dann finish(...) auf: Doppelte Einträge desselben Betreibers
werden zusammengefasst, die Entfernung zur Autobahn berechnet (Natural Earth) und data/<CC>/sites.json geschrieben.
"""
import json, math, re, collections, os

HERE = os.path.dirname(os.path.abspath(__file__))

TRUCK_RE = re.compile(r'truck|milence|\blkw\b|e-?hgv|camion|nákladn|tir\b', re.I)


def km(a_lat, a_lon, b_lat, b_lon):
    kx = 111.32 * math.cos(math.radians((a_lat + b_lat) / 2))
    return math.hypot((a_lat - b_lat) * 110.57, (a_lon - b_lon) * kx)


def clean(x):
    return re.sub(r'\s+', ' ', str(x if x is not None else '')).strip()


def cluster(cand, dist_km=0.12):
    """Standorte desselben Betreibers in ≤ dist_km zusammenfassen."""
    parent = list(range(len(cand)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    cell = 0.002
    grid = collections.defaultdict(list)
    for i, c in enumerate(cand):
        grid[(round(c['lat'] / cell), round(c['lon'] / cell))].append(i)
    for (gy, gx), idxs in grid.items():
        neigh = [j for dy in (-1, 0, 1) for dx in (-1, 0, 1) for j in grid.get((gy + dy, gx + dx), [])]
        for i in idxs:
            for j in neigh:
                if j <= i:
                    continue
                a, b = cand[i], cand[j]
                if a['truck'] != b['truck'] or a['op'].lower() != b['op'].lower():
                    continue
                if km(a['lat'], a['lon'], b['lat'], b['lon']) <= dist_km:
                    ra, rb = find(i), find(j)
                    if ra != rb:
                        parent[rb] = ra
    groups = collections.defaultdict(list)
    for i, c in enumerate(cand):
        groups[find(i)].append(c)
    sites = []
    for m in groups.values():
        s = dict(max(m, key=lambda x: (x['kw'], bool(x.get('name')))))
        s['lat'] = round(sum(x['lat'] for x in m) / len(m), 5)
        s['lon'] = round(sum(x['lon'] for x in m) / len(m), 5)
        s['kw'] = int(round(max(x['kw'] for x in m)))
        s['n'] = sum(x['n'] for x in m)
        for k in ('ccs', 'cha', 'mcs', 'term', 'rest'):
            s[k] = any(x.get(k) for x in m)
        s['h24'] = all(x.get('h24') for x in m)
        pr = [x['price'] for x in m if x.get('price') is not None]
        s['price'] = min(pr) if pr else None
        since = sorted(x['since'] for x in m if x.get('since'))
        s['since'] = since[0] if since else ''
        sites.append(s)
    tsites = [s for s in sites if s['truck']]
    for s in sites:
        s['tnear'] = (not s['truck']) and any(km(s['lat'], s['lon'], t['lat'], t['lon']) <= 0.4 for t in tsites)
    return sites


def motorway(sites, iso3):
    """Luftlinie zur nächsten Autobahn (Natural Earth „Major Highway“) im Land, in km."""
    ne = os.path.join(HERE, 'ne')
    try:
        from shapely.geometry import shape, Point
        from shapely.strtree import STRtree
        cs = json.load(open(os.path.join(ne, 'ne_10m_admin_0_countries.geojson')))
        land = shape([f for f in cs['features'] if f['properties'].get('ADM0_A3') == iso3][0]['geometry']).buffer(0.04)
        segs = []
        for f in json.load(open(os.path.join(ne, 'ne_10m_roads.geojson')))['features']:
            if f['properties']['type'] != 'Major Highway':
                continue
            g = shape(f['geometry'])
            if g.intersects(land):
                segs.append(g.intersection(land))
        tree = STRtree(segs)
        for s in sites:
            p = Point(s['lon'], s['lat'])
            best = 99.0
            for i in tree.query(p.buffer(0.06)):
                g = segs[i]
                if g.is_empty:
                    continue
                q = g.interpolate(g.project(p))
                best = min(best, km(s['lat'], s['lon'], q.y, q.x))
            s['mw'] = round(best, 1) if best < 99 else None
        return land
    except (OSError, ImportError, IndexError) as e:
        print('Autobahnentfernung übersprungen:', e)
        for s in sites:
            s['mw'] = None
        return None


FIELDS = ['lat', 'lon', 'op', 'name', 'addr', 'extra', 'kw', 'n', 'flags', 'hours', 'since', 'mw', 'A', 'pr', 'src']


def osm_fallback(cc, sites, dist_km=0.3, match=None):
    """Standorte aus OpenStreetMap (data/<CC>/osm.json, monatlich vom Europa-Workflow), die im Register fehlen
    (kein Registerstandort in dist_km), als Ergänzung mit Quelle 'osm' – z. B. Tesla oder neue Betreiber.
    match(osm_betreiber, registerstandort): Nur passende Registerstandorte ersetzen den OSM-Standort (für Länder,
    deren Daten nur einen Teil der Betreiber abdecken, z. B. GB). 'near' heißt: nur bis 80 m."""
    p = os.path.join(HERE, '..', 'data', cc, 'osm.json')
    if not os.path.exists(p):
        return []
    d = json.load(open(p, encoding='utf-8'))
    ops = d['ops']
    grid = collections.defaultdict(list)
    for s in sites:
        grid[(round(s['lat'] / 0.01), round(s['lon'] / 0.01))].append(s)
    extra = []
    for r in d.get('sites') or []:
        fl = r[8]
        if fl & 32:
            continue                    # Lkw-Parks nur aus dem Register
        gy, gx = round(r[0] / 0.01), round(r[1] / 0.01)
        covered = False
        for s in (s for dy in (-1, 0, 1) for dx in (-1, 0, 1) for s in grid.get((gy + dy, gx + dx), [])):
            dist = km(r[0], r[1], s['lat'], s['lon'])
            if dist > dist_km:
                continue
            m = True if match is None else match(ops[r[2]], s)
            if m is True or (m == 'near' and dist <= 0.08):
                covered = True
                break
        if covered:
            continue
        extra.append({'lat': r[0], 'lon': r[1], 'op': d['ops'][r[2]], 'name': r[3], 'addr': r[4], 'kw': r[6], 'n': r[7],
                      'ccs': bool(fl & 1), 'cha': bool(fl & 2), 'mcs': bool(fl & 4), 'term': bool(fl & 8),
                      'h24': bool(fl & 16), 'truck': False, 'rest': bool(fl & 64), 'tnear': bool(fl & 128),
                      'hours': r[9], 'since': r[10], 'mw': r[11], 'price': None, 'src': 'osm'})
    print('Ergänzt aus OpenStreetMap (im Register nicht vorhanden):', len(extra),
          collections.Counter(e['op'] for e in extra).most_common(8))
    return extra


def write(cc, sites, stand, src, license_txt, extra=None, fallback=True, match=None):
    if fallback:
        sites = sites + osm_fallback(cc, sites, match=match)
    out = os.path.join(HERE, '..', 'data', cc)
    os.makedirs(out, exist_ok=True)
    opsl = sorted({s['op'] for s in sites})
    opi = {o: i for i, o in enumerate(opsl)}
    rows = []
    for s in sorted(sites, key=lambda s: (s['lat'], s['lon'])):
        flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (4 if s['mcs'] else 0) | (8 if s['term'] else 0) \
            | (16 if s['h24'] else 0) | (32 if s['truck'] else 0) | (64 if s['rest'] else 0) | (128 if s['tnear'] else 0)
        rows.append([s['lat'], s['lon'], opi[s['op']], s.get('name', '')[:80], s.get('addr', ''), '', s['kw'], s['n'], flags,
                     s.get('hours', ''), s.get('since', ''), s.get('mw'), [], s.get('price'), s.get('src', src)])
    data = {'country': cc, 'stand': stand, 'source': src, 'license': license_txt, 'fields': FIELDS, 'ops': opsl,
            'sites': rows, 'places': [], 'axes': {}, 'opPrice': [-1] * len(opsl)}
    if extra:
        data.update(extra)
    p = os.path.join(out, 'sites.json')
    json.dump(data, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
    car = [s for s in sites if not s['truck']]
    print('Standorte', len(sites), 'Pkw', len(car), 'Lkw', len(sites) - len(car), '· davon aus OSM', sum(1 for s in sites if s.get('src') == 'osm'))
    print('Pkw ab 100 kW', sum(1 for s in car if s['kw'] >= 100), '· ≤ 3 km Autobahn',
          sum(1 for s in car if s.get('mw') is not None and s['mw'] <= 3))
    pr = sorted(s['price'] for s in sites if s.get('price') is not None)
    print('mit Preis', len(pr), '· Preise €/kWh', pr[::max(1, len(pr) // 10)])
    print('Betreiber', collections.Counter(s['op'] for s in car).most_common(15))
    print(p, os.path.getsize(p))


DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']


def merge_hours(intervals):
    """intervals: [(Wochentag 1–7, von Minute, bis Minute)] → (rund um die Uhr?, Text wie „Mo-Fr 06:00-22:00“).
    Stückweise gemeldete Tage (00:00–06:59, 07:00–23:59) werden zusammengefügt; 21:59 gilt als 22:00."""
    day = collections.defaultdict(list)
    for d, b, e in intervals:
        if not 1 <= d <= 7:
            continue
        if e == 0 or e >= 1439:
            e = 1440
        elif e % 60 == 59:
            e += 1
        if e > b:
            day[d].append((b, e))
    if not day:
        return False, ''
    merged = {}
    for d, iv in day.items():
        out = []
        for b, e in sorted(iv):
            if out and b <= out[-1][1] + 1:
                out[-1] = (out[-1][0], max(out[-1][1], e))
            else:
                out.append((b, e))
        merged[d] = tuple(out)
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
