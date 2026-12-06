"""Baut die Ladesäulendaten für die Schweiz (Gespann-Lader) aus den Daten des Bundesamts für Energie (BFE).

Quelle:  Ladestationen für Elektroautos (ich-tanke-strom.ch), Bundesamt für Energie BFE, OICP-JSON:
         https://data.geo.admin.ch/ch.bfe.ladestellen-elektromobilitaet/data/oicp/ch.bfe.ladestellen-elektromobilitaet.json
         Nutzungsbedingungen opendata.swiss: freie Nutzung, Quellenangabe Pflicht; kommerzielle Nutzung nur mit
         Erlaubnis (Gespann-Lader ist nicht kommerziell).
Ein Eintrag je Ladepunkt (EVSE); Teststationen fallen weg („Restricted access“ steht auch bei öffentlichen Netzen).
Orte:    data/CH/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_ch.py <datei.json>
Ausgabe: ../data/CH/sites.json (Spalte 14 = Quelle 'bfe')
"""
import json, re, sys, datetime
from registerlib import clean, cluster, motorway, write, merge_hours, TRUCK_RE

MIN_KW = 50
DAYNO = {'monday': 1, 'tuesday': 2, 'wednesday': 3, 'thursday': 4, 'friday': 5, 'saturday': 6, 'sunday': 7}
REST_RE = re.compile(r'raststätte|rastplatz|autobahn|aire d|area di servizio|autogrill', re.I)


def num(x):
    try:
        return float(str(x).replace(',', '.'))
    except (TypeError, ValueError):
        return 0.0


def hours_of(r):
    if r.get('IsOpen24Hours') in (True, 'true', 'True'):
        return True, ''
    iv = []
    for o in r.get('OpeningTimes') or []:
        d = DAYNO.get(str(o.get('on', '')).lower())
        per = o.get('Period') or []
        if isinstance(per, dict):
            per = [per]
        for p in per:
            if not isinstance(p, dict):
                continue
            try:
                hb, mb = map(int, p['begin'].split(':'))
                he, me = map(int, p['end'].split(':'))
            except (KeyError, ValueError, AttributeError):
                continue
            if d:
                iv.append((d, hb * 60 + mb, he * 60 + me))
            elif str(o.get('on', '')).lower() in ('everyday', 'daily'):
                iv += [(x, hb * 60 + mb, he * 60 + me) for x in range(1, 8)]
    return merge_hours(iv) if iv else (False, '')


data = json.load(open(sys.argv[1], encoding='utf-8'))
cand, n = [], 0
for grp in data.get('EVSEData') or []:
    opn = clean(grp.get('OperatorName')) or 'unbekannter Betreiber'
    for r in grp.get('EVSEDataRecord') or []:
        n += 1
        if r.get('Accessibility') == 'Test Station':   # „Restricted access“ ist auch bei IONITY, Electra u. a. gesetzt
            continue
        kw = max([num(c.get('power')) for c in r.get('ChargingFacilities') or [] if c.get('powertype') == 'DC'] or [0])
        if kw < MIN_KW:
            continue
        try:
            lat, lon = map(float, str((r.get('GeoCoordinates') or {}).get('Google', '')).split())
        except ValueError:
            continue
        if not (45.7 < lat < 47.9 and 5.8 < lon < 10.6):
            continue
        plugs = ' '.join(r.get('Plugs') or []).lower()
        names = {x.get('lang'): clean(x.get('value')) for x in r.get('ChargingStationNames') or []}
        name = names.get('de') or names.get('en') or next(iter(names.values()), '')
        a = r.get('Address') or {}
        street = clean(a.get('Street')) + ((' ' + clean(a.get('HouseNum'))) if a.get('HouseNum') else '')
        addr = ', '.join(x for x in (street, (clean(a.get('PostalCode')) + ' ' + clean(a.get('City'))).strip()) if x)
        if name and (name.lower() == opn.lower() or name.lower() == street.lower()):
            name = ''
        h24, hours = hours_of(r)
        auth = set(r.get('AuthenticationModes') or [])
        cand.append({
            'lat': lat, 'lon': lon, 'op': opn, 'name': name, 'addr': addr, 'kw': kw, 'n': 1,
            'ccs': 'ccs' in plugs or not plugs, 'cha': 'chademo' in plugs, 'mcs': False,
            'term': 'Direct Payment' in auth, 'h24': h24, 'hours': hours,
            'truck': bool(TRUCK_RE.search(opn + ' ' + name)), 'rest': bool(REST_RE.search(name + ' ' + addr)),
            'price': None, 'since': '',
        })

STAND = datetime.date.today().isoformat()
print('BFE: Ladepunkte', n, '· DC ab', MIN_KW, 'kW:', len(cand), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'CHE')
write('CH', sites, STAND, 'bfe', 'Bundesamt für Energie BFE, ich-tanke-strom.ch (Quellenangabe Pflicht)')
