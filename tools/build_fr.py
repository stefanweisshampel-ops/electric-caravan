"""Baut die Ladesäulendaten für Frankreich (Gespann-Lader) aus der Base nationale consolidée IRVE.

Quelle:  Base Nationale des Points de Recharge pour Véhicules Électriques (IRVE), statische Daten,
         konsolidiert und nachts aktualisiert vom Nationalen Zugangspunkt transport.data.gouv.fr,
         Licence Ouverte / Open Licence 2.0 (Etalab):
         https://www.data.gouv.fr/datasets/685965d0ab901919e14a4a1b
         Datei: https://proxy.transport.data.gouv.fr/resource/consolidation-transport-irve-statique
Eine Zeile je Ladepunkt (pdc); zusammengefasst je Station (id_station_itinerance) und Ort.
Nur Festland und Korsika. Orte: data/FR/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).

Aufruf:  python3 build_fr.py <irve.csv>
Ausgabe: ../data/FR/sites.json (Spalte 14 = Quelle 'irve')
"""
import csv, re, sys, collections, datetime
from registerlib import clean, cluster, motorway, write, TRUCK_RE

MIN_KW = 50
REST_RE = re.compile(r"\baire d[e']|\baire de service|\bautoroute\b|\bA\d{1,3}\b", re.I)
FULLDAY = re.compile(r'^(24/7|mo-su 00:00-(23:5\d|24:00|00:00))$', re.I)


def num(x):
    try:
        return float(str(x).replace(',', '.'))
    except (TypeError, ValueError):
        return 0.0


def addrfmt(a):
    a = clean(a)
    a = re.sub(r'\s*\(\d{2,3}\).*$', '', a)
    a = re.sub(r'[,\s]+france$', '', a, flags=re.I)
    m = re.match(r'^(.*?)[,\s]+(\d{5})\s+(.+)$', a)
    if not m:
        return a
    city = m.group(3).strip(' ,')
    if city.isupper():
        city = '-'.join(' '.join(w.capitalize() for w in part.split()) for part in city.split('-'))
    street = m.group(1).strip(' ,')
    return (street + ', ' if street else '') + m.group(2) + ' ' + city


def opname(x):
    x = clean(re.sub(r'\s*\|\s*[A-Z]{2}\*\w+\s*$', '', clean(x)))
    x = re.sub(r'\s+(SAS|SA|SARL|SASU|GmbH|S\.A\.S\.?)$', '', x)
    return x or 'unbekannter Betreiber'


csv.field_size_limit(10 ** 7)
src = sys.argv[1]
st = collections.OrderedDict()
n_rows = 0
last = ''
with open(src, encoding='utf-8', newline='') as f:
    for r in csv.DictReader(f):
        n_rows += 1
        last = max(last, r.get('date_maj') or '')
        if r.get('prise_type_combo_ccs') != 'true' and r.get('prise_type_chademo') != 'true':
            continue
        kw = num(r.get('puissance_nominale'))
        if kw > 2000:
            kw /= 1000            # einzelne Meldungen in Watt
        if kw < MIN_KW:
            continue
        lat, lon = num(r.get('consolidated_latitude')), num(r.get('consolidated_longitude'))
        if not (41.2 < lat < 51.3 and -5.3 < lon < 9.8):
            continue
        key = r.get('id_station_itinerance') or ('%.5f,%.5f' % (lat, lon))
        s = st.get(key)
        if s is None:
            op = opname(r.get('nom_operateur') or r.get('nom_enseigne') or r.get('nom_amenageur'))
            name = clean(r.get('nom_station'))
            if name.lower() in (op.lower(), '') or re.fullmatch(r'[A-Z0-9*_\-]{6,}', name):
                name = ''
            h = clean(r.get('horaires'))
            h24 = not h or bool(FULLDAY.match(h))
            s = st[key] = {
                'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': addrfmt(r.get('adresse_station')),
                'kw': 0.0, 'n': 0, 'ccs': False, 'cha': False, 'mcs': False, 'term': False,
                'h24': h24, 'hours': '' if h24 else h[:80], 'truck': False, 'rest': False, 'price': None,
                'since': clean(r.get('date_mise_en_service'))[:10],
            }
            txt = op + ' | ' + name + ' | ' + s['addr']
            s['truck'] = bool(TRUCK_RE.search(op + ' ' + name))
            s['rest'] = bool(REST_RE.search(name + ' ' + clean(r.get('nom_enseigne'))))
        s['kw'] = max(s['kw'], kw)
        s['n'] += 1
        s['ccs'] |= r.get('prise_type_combo_ccs') == 'true'
        s['cha'] |= r.get('prise_type_chademo') == 'true'
        s['term'] |= r.get('paiement_cb') == 'true'
        d = clean(r.get('date_mise_en_service'))[:10]
        if d and (not s['since'] or d < s['since']):
            s['since'] = d

STAND = datetime.date.today().isoformat()
print('IRVE: Zeilen', n_rows, '· DC-Stationen ab', MIN_KW, 'kW:', len(st), '· letzte Änderung', last, '· Stand', STAND)
sites = cluster(list(st.values()))
motorway(sites, 'FRA')
write('FR', sites, STAND, 'irve', 'Licence Ouverte 2.0, Base nationale IRVE (transport.data.gouv.fr)')
