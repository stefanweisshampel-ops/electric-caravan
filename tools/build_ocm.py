"""Ergänzt Länder mit dünnen OpenStreetMap-Daten (Balkan, Rumänien, Bulgarien) um Schnelllader aus Open Charge Map.

Quelle:  öffentlicher Export ohne Anmeldung: https://github.com/openchargemap/ocm-export (eine Datei je Station)
Lizenz:  je Datenlieferant verschieden (referencedata.json). Übernommen wird nur, was unter CC BY 4.0 oder CC0 steht.
Regeln:  nur öffentliche, nicht stillgelegte oder geplante Standorte mit CCS/CHAdeMO ab 50 kW, die in den letzten
         MAX_ALTER Jahren bestätigt wurden. Standorte, die OpenStreetMap im Umkreis von 300 m schon hat, entfallen.
         Kommentare und Namen von Beitragenden werden nicht übernommen.

Aufruf:  python3 build_ocm.py --fetch <CC> <Verzeichnis>   (lädt die Dateien des Landes)
         python3 build_ocm.py <CC> <Verzeichnis>           (nach build_osm.py: ergänzt ../data/<CC>/sites.json)
Ausgabe: ../data/<CC>/sites.json, ergänzte Zeilen mit Spalte 14 = Quelle 'ocm'
"""
import collections, concurrent.futures, datetime, glob, json, os, re, sys, time, urllib.request
from registerlib import HERE, clean, cluster, km, motorway, TRUCK_RE

ISO3 = {'RO': 'ROU', 'BG': 'BGR', 'HR': 'HRV', 'SI': 'SVN', 'RS': 'SRB', 'BA': 'BIH', 'ME': 'MNE', 'MK': 'MKD', 'AL': 'ALB', 'XK': 'KOS'}
MIN_KW = 50
MAX_ALTER = 5
API = 'https://api.github.com/repos/openchargemap/ocm-export/git/trees/'
RAW = 'https://raw.githubusercontent.com/openchargemap/ocm-export/'
CCS, CHA = (33, 27), (2,)                    # Steckertypen: CCS Typ 2, Tesla Supercharger; CHAdeMO
OEFFENTLICH = (None, 0, 1, 4, 5, 7)          # UsageType: nicht 2/3/6 (privat, nur Kunden oder Personal)
AUS = (100, 150, 200, 210)                   # StatusType: außer Betrieb, geplant, entfernt, doppelt
NAMEN = {'PETROL': 'Petrol', 'Kaufland eCharge': 'Kaufland', 'ЕВН (EVN)': 'EVN', 'Eldrive Lithuania': 'Eldrive'}


def get(url, api=False):
    h = {'User-Agent': 'gespann-lader.de/1.0 (info@gespann-lader.de)'}
    if api and os.environ.get('GH_TOKEN'):
        h['Authorization'] = 'Bearer ' + os.environ['GH_TOKEN']
    for v in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=30) as r:
                return r.read()
        except OSError:
            if v == 2:
                raise
            time.sleep(2 * (v + 1))


def fetch(cc, ziel):
    os.makedirs(ziel, exist_ok=True)
    top = json.loads(get(API + 'main', True))
    stand = top['sha']                       # alle Dateien aus demselben Stand
    data = next(t['sha'] for t in top['tree'] if t['path'] == 'data')
    land = next(t['sha'] for t in json.loads(get(API + data, True))['tree'] if t['path'] == cc)
    baum = json.loads(get(API + land, True))
    if baum.get('truncated'):
        raise SystemExit('Dateiliste unvollständig')
    namen = [t['path'] for t in baum['tree'] if re.fullmatch(r'[A-Za-z0-9._-]+\.json', t['path'])]

    def eine(n):
        b = get(RAW + stand + '/data/' + (n if n == 'referencedata.json' else cc + '/' + n))
        with open(os.path.join(ziel, n if n == 'referencedata.json' else cc + '_' + n), 'wb') as f:
            f.write(b)
    with concurrent.futures.ThreadPoolExecutor(12) as ex:
        list(ex.map(eine, ['referencedata.json'] + namen))
    for f in glob.glob(os.path.join(ziel, cc + '_*.json')):   # Ordner wiederverwendet: inzwischen entfernte Standorte
        if os.path.basename(f)[len(cc) + 1:] not in namen:
            os.remove(f)
    print('Open Charge Map', cc, len(namen), 'Dateien')


def betreiber(x):
    x = clean(x)
    if x.startswith('('):                    # (Unknown Operator), (Business Owner at Location)
        return 'unbekannter Betreiber'
    if x.startswith('Tesla'):
        return 'Tesla'
    x = re.sub(r'\s*\([^()]*\)$', '', x)     # Länderzusatz: „ELMotion (Romania)“
    return NAMEN.get(x, x) or 'unbekannter Betreiber'


def kandidaten(cc, ordner):
    ref = json.load(open(os.path.join(ordner, 'referencedata.json'), encoding='utf-8'))
    offen = {p['ID'] for p in ref['DataProviders'] if p.get('IsOpenDataLicensed') and re.search(r'CC BY 4\.0|\bCC0\b', p.get('License') or '')}
    ops = {o['ID']: o['Title'] for o in ref['Operators']}
    heute = datetime.date.today()
    grenze = '%d-%s' % (heute.year - MAX_ALTER, heute.strftime('%m-%d'))
    out, raus = [], collections.Counter()
    for f in sorted(glob.glob(os.path.join(ordner, cc + '_*.json'))):
        x = json.load(open(f, encoding='utf-8'))
        ccs = cha = 0
        kw = 0.0
        for c in x.get('Connections') or []:
            p = float(c.get('PowerKW') or 0)
            if p < MIN_KW or c.get('CurrentTypeID') not in (None, 30) or c.get('StatusTypeID') in AUS:
                continue
            m = max(1, int(c.get('Quantity') or 1))
            if c.get('ConnectionTypeID') in CCS:
                ccs += m
            elif c.get('ConnectionTypeID') in CHA:
                cha += m
            else:
                continue
            kw = max(kw, p)
        if not kw:
            continue
        a = x.get('AddressInfo') or {}
        geprueft = max((x.get('DateLastVerified') or '')[:10], (x.get('DateLastStatusUpdate') or '')[:10])
        grund = ('Lizenz' if x.get('DataProviderID') not in offen else
                 'nicht öffentlich' if x.get('UsageTypeID') not in OEFFENTLICH else
                 'außer Betrieb/geplant' if x.get('StatusTypeID') in AUS else
                 'nicht veröffentlicht' if x.get('SubmissionStatusTypeID') not in (100, 200) else
                 'zu lange nicht bestätigt' if geprueft < grenze else
                 'ohne Koordinaten' if not a.get('Latitude') or not a.get('Longitude') else '')
        if grund:
            raus[grund] += 1
            continue
        op, name = betreiber(ops.get(x.get('OperatorID')) or '('), clean(a.get('Title'))
        ort = (clean(a.get('Postcode')) + ' ' + clean(a.get('Town'))).strip()
        out.append({
            'lat': float(a['Latitude']), 'lon': float(a['Longitude']), 'op': op, 'name': '' if name.lower() == op.lower() else name,
            'addr': ', '.join(t for t in (clean(a.get('AddressLine1')), ort) if t), 'kw': kw,
            'n': max(ccs, cha),              # Säulen mit CCS und CHAdeMO nicht doppelt zählen
            'ccs': ccs > 0, 'cha': cha > 0, 'mcs': False, 'term': x.get('UsageTypeID') == 5, 'h24': False, 'hours': '',
            'truck': bool(TRUCK_RE.search(op + ' ' + name)), 'rest': False, 'price': None, 'since': '',
        })
    print('Open Charge Map', cc, '· DC ab', MIN_KW, 'kW:', len(out), '· nicht übernommen:', dict(raus))
    return out


def main(cc, ordner):
    p = os.path.join(HERE, '..', 'data', cc, 'sites.json')
    d = json.load(open(p, encoding='utf-8'))
    alt = [(d['ops'][r[2]], r) for r in d['sites'] if r[14] != 'ocm']
    neu = cluster(kandidaten(cc, ordner))
    land = motorway(neu, ISO3[cc])
    if land is not None:
        from shapely.geometry import Point
        neu = [s for s in neu if land.contains(Point(s['lon'], s['lat']))]
    neu = [s for s in neu if not any(km(s['lat'], s['lon'], r[0], r[1]) <= 0.3 for _, r in alt)]
    # gleiche Schreibweise wie in OpenStreetMap, und jede Position nur einmal (sie ist der Schlüssel der Bewertungen)
    schreibweise = {o.casefold(): o for o, _ in alt}
    belegt, einmal = set(), []
    for s in neu:
        k = '%.4f_%.4f' % (s['lat'], s['lon'])
        if k not in belegt:
            belegt.add(k)
            einmal.append(s)
    neu = einmal
    zeilen = list(alt)
    for s in neu:
        s['op'] = schreibweise.get(s['op'].casefold(), s['op'])
        flags = (1 if s['ccs'] else 0) | (2 if s['cha'] else 0) | (8 if s['term'] else 0) | (32 if s['truck'] else 0) | (128 if s['tnear'] else 0)
        zeilen.append((s['op'], [s['lat'], s['lon'], 0, s['name'][:80], s['addr'], '', s['kw'], s['n'], flags, '', '', s['mw'], [], None, 'ocm']))
    ops = sorted({o for o, _ in zeilen})
    nr = {o: i for i, o in enumerate(ops)}
    for o, r in zeilen:
        r[2] = nr[o]
    d['ops'], d['opPrice'] = ops, [-1] * len(ops)
    d['sites'] = sorted((r for _, r in zeilen), key=lambda r: (r[0], r[1]))
    if neu:
        d['license'] = 'ODbL 1.0, © OpenStreetMap-Mitwirkende; ergänzte Standorte: Open Charge Map (CC BY 4.0, teils CC0)'
    json.dump(d, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
    print('Standorte', len(d['sites']), '· davon neu aus Open Charge Map', len(neu), collections.Counter(s['op'] for s in neu).most_common(8))


if __name__ == '__main__':
    if sys.argv[1] == '--fetch':
        fetch(sys.argv[2], sys.argv[3])
    else:
        main(sys.argv[1], sys.argv[2])
