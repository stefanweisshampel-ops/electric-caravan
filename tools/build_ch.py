"""Baut die Ladesäulendaten für die Schweiz (Gespann-Lader) aus den Daten des Bundesamts für Energie (BFE).

Quelle:  OCPI-Schnittstelle von ich-tanke-strom.ch (ohne Schlüssel), Doku: https://github.com/SFOE/ichtankestrom_Documentation
         Die frühere OICP-Datei auf data.geo.admin.ch ist seit dem 18.12.2026 leer.
         Nutzungsbedingungen: Quellenangabe Pflicht, kommerzielle Nutzung nur mit Erlaubnis des Datenbesitzers.
Übergang: Noch melden nicht alle Betreiber an die neue Schnittstelle. Standorte aus dem letzten alten Stand
         (data/CH/alt-bfe.json, 17.12.2026), die dort fehlen, bleiben vorerst erhalten. Liegt ein neuer Standort
         höchstens 120 m neben einem alten, behält er dessen Position (Bewertungen hängen an der Position).
Preise:  nur Tarife, die ausdrücklich als Ad-hoc gemeldet sind (AD_HOC_PAYMENT), CHF → EUR mit EZB-Referenzkurs.
Orte:    data/CH/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_ch.py
Ausgabe: ../data/CH/sites.json (Spalte 14 = Quelle 'bfe')
"""
import json, os, re, sys, datetime, urllib.request, xml.etree.ElementTree as ET
from registerlib import HERE, clean, cluster, km, motorway, write, merge_hours, TRUCK_RE

API = 'https://api.emobility-prod.prometheon.bfe.admin.ch/ocpi/'
UA = 'gespann-lader.de/1.0 (info@gespann-lader.de)'
MIN_KW = 50
MIN_LOCATIONS = 1000   # weniger heißt: Quelle gestört, dann nichts überschreiben
REST_RE = re.compile(r'raststätte|rastplatz|autobahn|aire d|area di servizio|autogrill', re.I)
# Im Feld operator.name steht oft die Plattform (JOYA), daher Name nach party_id (ListofChargingPointOperators.md)
PARTY = {'EWZ': 'ewz', 'IWB': 'IWB', '360': 'Energie 360°', 'GFS': 'GOFAST', 'SUI': 'swisscharge', 'SIN': 'Sintio',
         'AVI': 'Avia', 'EPO': 'Eponet', 'EVT': 'EVTEC', 'MIG': 'Migrol', 'PAR': 'Partino', 'BCK': 'Backcharge',
         '505': '50five', 'SHE': 'Shell', '911': 'Porsche', 'PLN': 'Plenitude', 'EDH': 'naturenergie', 'LDL': 'Lidl',
         'IOY': 'IONITY', 'FAS': 'Fastned', 'ELC': 'Electra', 'CPI': 'ChargePoint', 'POW': 'PowerUp', 'EVL': 'EVLINK',
         'AGR': 'Agrola', 'ECU': 'eCarUp'}


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read(), r.headers


def pages(kind):
    url, out, total = API + kind + '?limit=1000', [], 0
    for _ in range(200):
        body, h = fetch(url)
        out += json.loads(body)['data']
        total = int(h.get('X-Total-Count') or 0)
        m = re.search(r'<([^>]+)>;\s*rel="next"', h.get('Link') or '')
        if not m:
            break
        url = m.group(1)
        if not url.startswith(API):
            raise ValueError('Folgeseite auf fremdem Server')
    print(kind, len(out), 'von', total)
    if len(out) < total * 0.98:
        raise ValueError(kind + ': unvollständig geladen')
    return out


def eur_chf():
    for e in ET.fromstring(fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml')[0]).iter():
        if e.get('currency') == 'CHF':
            return float(e.get('rate'))
    raise ValueError('CHF fehlt im EZB-Kurs')


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def ad_hoc_chf(t):
    """Energiepreis inkl. MwSt. aus einem ausdrücklichen Ad-hoc-Tarif, ohne Zeit- oder Mengenstaffel."""
    if t.get('type') != 'AD_HOC_PAYMENT' or (t.get('currency') or 'CHF') != 'CHF':
        return None
    for el in t.get('elements') or []:
        if el.get('restrictions'):
            continue
        for pc in el.get('price_components') or []:
            if pc.get('type') == 'ENERGY':
                p = num(pc.get('price'))
                if str(t.get('tax_included')).upper() != 'YES':
                    p *= 1 + num(pc.get('vat')) / 100
                return p if 0.1 <= p <= 2.0 else None
    return None


def hours_of(o):
    ot = o.get('opening_times') or {}
    if not ot or ot.get('twentyfourseven'):
        return True, ''
    iv = []
    for h in ot.get('regular_hours') or []:
        try:
            hb, mb = map(int, h['period_begin'].split(':'))
            he, me = map(int, h['period_end'].split(':'))
            iv.append((int(h['weekday']), hb * 60 + mb, he * 60 + me))
        except (KeyError, ValueError, TypeError, AttributeError):
            continue
    return merge_hours(iv) if iv else (False, '')


locations = pages('locations')
if len(locations) < MIN_LOCATIONS:
    sys.exit('BFE: nur %d Standorte geliefert, Abbruch' % len(locations))
rate = eur_chf()
tariffs = {}
for t in pages('tariffs'):
    p = ad_hoc_chf(t)
    if p is not None:
        tariffs[(t.get('party_id'), t.get('id'))] = p

cand = []
for o in locations:
    if o.get('publish') is False:
        continue
    co = o.get('coordinates') or {}
    lat, lon = num(co.get('latitude')), num(co.get('longitude'))
    if not (45.7 < lat < 47.9 and 5.8 < lon < 10.6):
        continue
    kw, n, ccs, cha, term, prices = 0.0, 0, False, False, False, []
    for e in o.get('evses') or []:
        if e.get('status') == 'REMOVED':
            continue
        dc = False
        for c in e.get('connectors') or []:
            if not str(c.get('power_type') or '').startswith('DC'):
                continue
            w = num(c.get('max_electric_power')) or num(c.get('max_voltage')) * num(c.get('max_amperage'))
            kw = max(kw, w / 1000 if w > 2000 else w)
            dc = True
            std = str(c.get('standard') or '')
            ccs = ccs or 'COMBO' in std
            cha = cha or 'CHADEMO' in std
            prices += [tariffs[(o.get('party_id'), i)] for i in c.get('tariff_ids') or [] if (o.get('party_id'), i) in tariffs]
        if dc:
            n += 1
            if {'CREDIT_CARD_PAYABLE', 'DEBIT_CARD_PAYABLE'} & set(e.get('capabilities') or []):
                term = True
    if not n or kw < MIN_KW:
        continue
    op = PARTY.get(o.get('party_id')) or clean((o.get('operator') or {}).get('name')) or 'unbekannter Betreiber'
    street, name = clean(o.get('address')), clean(o.get('name'))
    addr = ', '.join(x for x in (street, (clean(o.get('postal_code')) + ' ' + clean(o.get('city'))).strip()) if x)
    if name.lower() in (op.lower(), street.lower()):
        name = ''
    h24, hours = hours_of(o)
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': addr, 'kw': kw, 'n': n,
        'ccs': ccs, 'cha': cha, 'mcs': False, 'term': term, 'h24': h24, 'hours': hours,
        'truck': bool(TRUCK_RE.search(op + ' ' + name)), 'rest': bool(REST_RE.search(name + ' ' + addr)),
        'price': round(min(prices) / rate, 2) if prices else None, 'since': '',
    })

STAND = datetime.date.today().isoformat()
print('BFE: Standorte', len(locations), '· DC ab', MIN_KW, 'kW:', len(cand), '· EUR/CHF', rate, '· Stand', STAND)
sites = cluster(cand)

# Übergang: letzten alten Stand einbeziehen
old = json.load(open(os.path.join(HERE, '..', 'data', 'CH', 'alt-bfe.json'), encoding='utf-8'))
free = list(range(len(old['sites'])))
for s in sites:
    near = [(km(s['lat'], s['lon'], old['sites'][i][0], old['sites'][i][1]), i) for i in free]
    d, i = min(near, default=(9, None))
    if d <= 0.12:
        s['lat'], s['lon'] = old['sites'][i][0], old['sites'][i][1]
        free.remove(i)
kept = []
for i in free:
    r = old['sites'][i]
    if any(km(r[0], r[1], s['lat'], s['lon']) <= 0.15 for s in sites):
        continue
    fl = r[8]
    kept.append({'lat': r[0], 'lon': r[1], 'op': old['ops'][r[2]], 'name': r[3], 'addr': r[4], 'kw': r[6], 'n': r[7],
                 'ccs': bool(fl & 1), 'cha': bool(fl & 2), 'mcs': bool(fl & 4), 'term': bool(fl & 8),
                 'h24': bool(fl & 16), 'truck': bool(fl & 32), 'rest': bool(fl & 64), 'tnear': bool(fl & 128),
                 'hours': r[9], 'since': r[10], 'mw': r[11], 'price': None})
print('neu', len(sites), '· aus altem Stand behalten', len(kept))
motorway(sites, 'CHE')
write('CH', sites + kept, STAND, 'bfe', 'Bundesamt für Energie BFE, ich-tanke-strom.ch (Quellenangabe Pflicht)')
