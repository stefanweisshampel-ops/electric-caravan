"""Baut die Ladesäulendaten für Litauen (Gespann-Lader) aus dem Nationalen Zugangspunkt (Via Lietuva / LAKD).

Quelle:  Offene statische Daten DATEX II, frei abrufbar:
         https://ev.vialietuva.lt/publicdata/EnergyInfrastructureTablePublication
         (Beschreibung: https://ev.vialietuva.lt/en/data-provision)
Die Daten enthalten keine Adressen: Als Ortsangabe dient der nächste Ort aus data/LT/orte.json (GeoNames).
Orte:    data/LT/orte.json bleibt unverändert (aus dem OSM-Lauf).

Aufruf:  python3 build_lt.py <datei.xml>
Ausgabe: ../data/LT/sites.json (Spalte 14 = Quelle 'lakd')
"""
import json, os, re, sys, datetime
import xml.etree.ElementTree as ET
from registerlib import HERE, clean, cluster, motorway, write, merge_hours, km, TRUCK_RE

MIN_KW = 50
NS = {'egi': 'https://datex2.eu/schema/3/energyInfrastructure', 'fac': 'https://datex2.eu/schema/3/facilities',
      'com': 'https://datex2.eu/schema/3/common', 'loc': 'https://datex2.eu/schema/3/locationReferencing'}
T = lambda p, t: '{%s}%s' % (NS[p], t)
DAYNO = {'monday': 1, 'tuesday': 2, 'wednesday': 3, 'thursday': 4, 'friday': 5, 'saturday': 6, 'sunday': 7}


def text(el, path):
    x = el.find(path, NS)
    return clean(x.text) if x is not None and x.text else ''


def num(x):
    try:
        return float(str(x).replace(',', '.'))
    except (TypeError, ValueError):
        return 0.0


def mins(t):
    h, m = t[:5].split(':')
    return int(h) * 60 + int(m)


try:
    ORTE = [o for o in json.load(open(os.path.join(HERE, '..', 'data', 'LT', 'orte.json'), encoding='utf-8'))]
except OSError:
    ORTE = []


def nearest_place(lat, lon):
    best, bd = '', 25.0
    for o in ORTE:
        d = km(lat, lon, o[2], o[3])
        if d < bd:
            best, bd = o[0], d
    return best


def opname(x):
    x = clean(x)
    x = re.sub(r',?\s*\b(UAB|AB|VšĮ|MB|IĮ)\b\.?$', '', x).strip(' ,')
    x = re.sub(r'^\b(UAB|AB|VšĮ|MB)\b\s+', '', x).strip(' ,"„“')
    return x or 'unbekannter Betreiber'


STAND, cand, n_sites = '', [], 0
for ev, el in ET.iterparse(sys.argv[1], events=('end',)):
    if el.tag == T('com', 'publicationTime') and not STAND:
        STAND = (el.text or '')[:10]
    if el.tag != T('egi', 'energyInfrastructureSite'):
        continue
    n_sites += 1
    for st in el.findall('egi:energyInfrastructureStation', NS):
        try:
            lat = float(text(st, 'egi:siteLocation/loc:pointByCoordinates/loc:pointCoordinates/loc:latitude'))
            lon = float(text(st, 'egi:siteLocation/loc:pointByCoordinates/loc:pointCoordinates/loc:longitude'))
        except ValueError:
            continue
        if not (53.8 < lat < 56.5 and 20.9 < lon < 26.9):
            continue
        kw, n, ccs, cha = 0.0, 0, False, False
        for rp in st.findall('egi:refillPoint', NS):
            if text(rp, 'egi:usageType') not in ('', 'electricVehicle'):
                continue
            best = 0.0
            for c in rp.findall('egi:connector', NS):
                t = text(c, 'egi:connectorType').lower()
                p = num(text(c, 'egi:maxPowerAtSocket'))
                if p > 2000:
                    p /= 1000
                if ('ccs' in t or 'combo' in t or 'chademo' in t) and p >= MIN_KW:
                    best = max(best, p)
                    ccs |= 'ccs' in t or 'combo' in t
                    cha |= 'chademo' in t
            if best:
                n += 1
                kw = max(kw, best)
        if not n:
            continue
        op = opname(text(st, 'egi:energyProvider/fac:name/com:values/com:value'))
        iv = []
        for vp in st.findall('egi:electricEnergyMix/egi:rates/fac:overallPeriod/com:validPeriod', NS):
            day = DAYNO.get(text(vp, 'com:recurringDayWeekMonthPeriod/com:applicableDay').lower())
            a, b = text(vp, 'com:recurringTimePeriodOfDay/com:startTimeOfPeriod'), text(vp, 'com:recurringTimePeriodOfDay/com:endTimeOfPeriod')
            if day and a and b:
                try:
                    iv.append((day, mins(a), mins(b)))
                except ValueError:
                    pass
        # validPeriod gehört zu den Tarifzeiten (meist nur „Montag 00:00–23:59“), nicht zu Öffnungszeiten
        h24, hours = True, ''
        cand.append({
            'lat': lat, 'lon': lon, 'op': op, 'name': '', 'addr': nearest_place(lat, lon), 'kw': kw, 'n': n,
            'ccs': ccs, 'cha': cha, 'mcs': False, 'term': False, 'h24': h24, 'hours': hours,
            'truck': bool(TRUCK_RE.search(op)), 'rest': False, 'price': None, 'since': '',
        })
    el.clear()

STAND = STAND or datetime.date.today().isoformat()
print('LAKD: Standorte', n_sites, '· DC ab', MIN_KW, 'kW:', len(cand), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'LTU')
write('LT', sites, STAND, 'lakd', 'Via Lietuva (LAKD), Nationaler Zugangspunkt Litauen, offene Daten')
