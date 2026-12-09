"""Baut die Ladesäulendaten für Norwegen und Schweden (Gespann-Lader) aus NOBIL.

Quelle:  NOBIL-Datenexport https://nobil.no/api/server/datadump.php (API v3, JSON), Secret NOBIL_API_KEY.
         NOBIL wird von Norsk elbilforening im Auftrag von Enova betrieben, in Schweden von Energimyndigheten
         gepflegt. Lizenz CC BY 4.0.
         Nutzungsbedingungen: API nur serverseitig; Daten werden verarbeitet und zwischengespeichert ausgeliefert
         (dieser Workflow baut data/NO|SE/sites.json, die Karte ruft NOBIL nie direkt auf).
Auswahl: Stationen „Public“ oder „Visitors“, DC-Ladepunkte ab 50 kW. Keine Preise in den Daten.
Orte:    data/NO|SE/orte.json bleiben unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_nobil.py --fetch <Verzeichnis>   (Schlüssel in NOBIL_API_KEY)
         python3 build_nobil.py <Verzeichnis>
Ausgabe: ../data/NO/sites.json, ../data/SE/sites.json (Spalte 14 = Quelle 'nobil')
"""
import html, json, os, re, sys, time, datetime, urllib.parse, urllib.request
from registerlib import clean, cluster, motorway, write, TRUCK_RE

API = 'https://nobil.no/api/server/datadump.php'
LAND = {'NOR': ('NO', 'NOR'), 'SWE': ('SE', 'SWE')}   # NOBIL-Code → (unser Code, Natural-Earth-ISO3)
MIN_KW = 50
REST_RE = re.compile(r'rasteplass|rastplats|veikro|vägkrog|rastställe', re.I)
TRUCK_VEH = re.compile(r'truck|bus', re.I)
LIC = 'NOBIL (Norsk elbilforening/Enova; Energimyndigheten), CC BY 4.0'


def fetch(d):
    key = os.environ.get('NOBIL_API_KEY', '')
    if not key:
        sys.exit('NOBIL_API_KEY fehlt')
    os.makedirs(d, exist_ok=True)
    for i, cc in enumerate(LAND):
        if i:
            time.sleep(10)
        q = urllib.parse.urlencode({'apikey': key, 'countrycode': cc, 'format': 'json', 'file': 'false'})
        req = urllib.request.Request(API + '?' + q, headers={'User-Agent': 'gespann-lader.de/1.0 (info@gespann-lader.de)'})
        with urllib.request.urlopen(req, timeout=600) as r:
            b = r.read()
        n = len(json.loads(b).get('chargerstations') or [])
        if n < 1000:
            sys.exit(f'{cc}: nur {n} Stationen – Abbruch')
        open(os.path.join(d, f'nobil-{cc}.json'), 'wb').write(b)
        print(cc, n, 'Stationen')


def t(x):
    return clean(html.unescape(str(x or '')))


def nice(x):
    """GROSSSCHRIFT („LARVIK“) in normale Schreibweise."""
    if x.isupper() and len(x) > 3:
        return ' '.join(w.capitalize() if len(w) > 2 else w for w in x.split(' '))
    return x


def kw_of(cap):
    """„150 kW DC“, „50 kW - 500VDC max 100A“ → 150 / 50; Wechselstrom → 0."""
    if 'DC' not in cap.upper():
        return 0.0
    m = re.search(r'(\d+(?:[.,]\d+)?)\s*kW', cap, re.I)
    return float(m.group(1).replace(',', '.')) if m else 0.0


def land_shape(iso3):
    """Prüfung, ob ein Punkt zum Land gehört: nicht in einem Nachbarland (NOBIL führt z. B. Padborg/DK unter SWE)
    und höchstens ~25 km vor der eigenen Küste (Inseln wie Tromsø bleiben drin, Koordinatenfehler im Meer nicht)."""
    try:
        from shapely.geometry import shape
        from shapely.prepared import prep
        from shapely.ops import unary_union
        f = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ne', 'ne_10m_admin_0_countries.geojson')
        feats = {x['properties'].get('ADM0_A3'): shape(x['geometry']) for x in json.load(open(f))['features']}
        own = prep(feats[iso3].buffer(0.25))
        other = prep(unary_union([feats[k] for k in ('NOR', 'SWE', 'DNK', 'FIN', 'DEU', 'RUS', 'EST') if k != iso3 and k in feats]))
        return lambda pt: own.contains(pt) and not other.contains(pt)
    except Exception as e:
        print('Landesgrenze nicht verfügbar:', e)
        return None


def build(cc, stations):
    out_cc, iso3 = LAND[cc]
    land = land_shape(iso3)
    from shapely.geometry import Point
    cand, foreign = [], 0
    for s in stations:
        md, st = s.get('csmd') or {}, (s.get('attr') or {}).get('st') or {}
        if md.get('Station_status') not in (1, '1'):
            continue
        if (st.get('2') or {}).get('trans') not in ('Public', 'Visitors'):
            continue
        m = re.match(r'\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)', md.get('Position') or '')
        if not m:
            continue
        lat, lon = float(m.group(1)), float(m.group(2))
        if land is not None and not land(Point(lon, lat)):
            foreign += 1
            continue
        kw = n = 0
        ccs = cha = mcs = term = False
        trucks = cars = 0
        for c in ((s.get('attr') or {}).get('conn') or {}).values():
            p = kw_of((c.get('5') or {}).get('trans') or '')
            if p < MIN_KW:
                continue
            con = (c.get('4') or {}).get('trans') or ''
            veh = (c.get('17') or {}).get('trans') or ''
            n += 1
            kw = max(kw, p)
            ccs |= 'CCS' in con
            cha |= 'CHAdeMO' in con
            mcs |= con == 'MCS'
            term |= 'Bank card' in ((c.get('19') or {}).get('trans') or '')
            if TRUCK_VEH.search(veh):
                trucks += 1
            else:
                cars += 1
        if not n:
            continue
        op = t(md.get('Operator')) or t(md.get('Owned_by')) or 'unbekannter Betreiber'
        name = t(md.get('name'))
        city = nice(t(md.get('City')))
        street = nice(' '.join(x for x in (t(md.get('Street')), t(md.get('House_number'))) if x))
        addr = ', '.join(x for x in (street, (t(md.get('Zipcode')) + ' ' + city).strip()) if x)
        name = re.sub(r'^' + re.escape(op) + r'\s+(GmbH\s+)?(?=' + re.escape(op.split()[0]) + r')', '', name)  # „IONITY GmbH IONITY Lura“
        if name.lower() in (city.lower(), op.lower(), street.lower()):
            name = ''
        nm = op + ' | ' + name
        cand.append({
            'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': addr, 'kw': kw, 'n': n,
            'ccs': ccs, 'cha': cha, 'mcs': mcs, 'term': term,
            'h24': (st.get('24') or {}).get('trans') == 'Yes', 'hours': '',
            'truck': bool(mcs or (trucks and not cars) or TRUCK_RE.search(nm)),
            'rest': bool(REST_RE.search(nm)), 'price': None,
            'since': (md.get('Created') or '')[:10],
        })
    print(f'NOBIL {cc}: Stationen {len(stations)} · außerhalb des Landes {foreign} · DC ab {MIN_KW} kW (öffentlich/Besucher): {len(cand)}')
    sites = cluster(cand)
    motorway(sites, iso3)
    write(out_cc, sites, datetime.date.today().isoformat(), 'nobil', LIC)


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--fetch':
        fetch(sys.argv[2])
        sys.exit(0)
    D = sys.argv[1]
    for cc in LAND:
        f = os.path.join(D, f'nobil-{cc}.json')
        build(cc, json.load(open(f, encoding='utf-8'))['chargerstations'])
