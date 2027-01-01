"""Baut die Ladesäulendaten für Griechenland (Gespann-Lader) aus dem amtlichen Register M.Y.F.A.H.

Quelle:  Register der Ladeinfrastruktur M.Y.F.A.H. (griechisches Verkehrsministerium), ohne Anmeldung, CC BY 4.0:
         https://data.gov.gr/dataset/dimosios-prosvasima-simeia-fortisis
         Standorte: https://electrokinisi.yme.gov.gr/public/static_files/GR.IDRO.static.data.latest.json.zip   (täglich)
         Preise:    https://electrokinisi.yme.gov.gr/public/static_files/GR.IDRO.dynamic.data.latest.json.zip  (alle 10 Minuten)
         Beides im Format OCPI (Locations); die Tarife stehen in der zweiten Datei direkt am Stecker (_openapiTariffs).
Preise:  Energiepreis €/kWh aus dem Ad-hoc-Tarif. Die Preise sind ohne MwSt. gemeldet, der Satz steht dabei (meist 6 %).
         Ohne Satz wird kein Preis übernommen. Tarife mit Grund-, Zeit- oder Parkpreis über 0 auch nicht, sonst sähe
         die Station billiger aus, als sie ist.
Orte:    data/GR/orte.json bleibt unverändert (GeoNames, aus dem OSM-Lauf).
OSM:     Standorte, die im Register fehlen (z. B. Tesla), kommen aus data/GR/osm.json dazu.

Aufruf:  python3 build_gr.py <static.zip> [<dynamic.zip>]
Ausgabe: ../data/GR/sites.json (Spalte 14 = Quelle 'myfah')
"""
import collections, datetime, json, re, sys, zipfile
from registerlib import clean, cluster, motorway, write, merge_hours

MIN_KW = 50
REST_RE = re.compile(r'Σ\.?Ε\.?Α\b|\bS\.?E\.?A\.?\s|motorway|αυτοκινητόδρομ', re.I)
TRUCK_RE = re.compile(r'(?<![a-z])trucks?\b|milence|\be-?hgv', re.I)  # nicht „Autotruck“ (Prüfstelle)
PAY_CAPS = {'CREDIT_CARD_PAYABLE', 'DEBIT_CARD_PAYABLE', 'CONTACTLESS_CARD_SUPPORT'}


def load(p):
    with zipfile.ZipFile(p) as z:
        d = json.loads(z.read(z.infolist()[0]).decode('utf-8-sig'))
    if d.get('status') != 'ok' or not d.get('Locations'):
        raise SystemExit('Datei unvollständig: ' + clean(d.get('statusDesc')))
    return d['Locations']


def num(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def ja(x):
    return str(x).lower() == 'true'  # im Register stehen Wahrheitswerte teils als Text


def adhoc(tariffs):
    """kleinster reiner Energiepreis inkl. MwSt. aus den Ad-hoc-Tarifen eines Steckers, sonst None"""
    best = None
    for t in tariffs or []:
        if t.get('type') != 'AD_HOC_PAYMENT' or t.get('currency') != 'EUR':
            continue
        comps = [c for el in t.get('elements') or [] for c in el.get('price_components') or []]
        if any(el.get('restrictions') for el in t.get('elements') or []):
            continue
        if any(c.get('type') != 'ENERGY' and (num(c.get('price')) or 0) > 0 for c in comps):
            continue
        for c in comps:
            p, vat = num(c.get('price')), num(c.get('vat'))
            if c.get('type') == 'ENERGY' and p is not None and vat is not None:
                p *= 1 + vat / 100
                if 0.20 <= p <= 2.0:
                    best = p if best is None else min(best, p)
    return None if best is None else round(best, 2)


locs = load(sys.argv[1])
preis = {}
if len(sys.argv) > 2:
    for l in load(sys.argv[2]):
        for e in l.get('evses') or []:
            for c in e.get('connectors') or []:
                p = adhoc(c.get('_openapiTariffs'))
                if p is not None:
                    preis[l.get('id'), e.get('uid'), c.get('id')] = p

cand, stat = [], collections.Counter()
for l in locs:
    if str(l.get('publish')).lower() == 'false':
        stat['nicht öffentlich'] += 1
        continue
    co = l.get('coordinates') or {}
    lat, lon = num(co.get('latitude')), num(co.get('longitude'))
    if lat is None or lon is None or not (34.7 < lat < 41.8 and 19.2 < lon < 29.7):
        stat['ohne brauchbare Koordinaten'] += 1
        continue
    kw, n, ccs, cha, mcs, term, prices = 0.0, 0, False, False, False, False, []
    for e in l.get('evses') or []:
        if e.get('status') in ('REMOVED', 'PLANNED'):
            continue
        best = 0.0
        for c in e.get('connectors') or []:
            p = (num(c.get('max_electric_power')) or 0) / 1000
            if c.get('power_type') != 'DC' or p < MIN_KW:
                continue
            best = max(best, p)
            st = str(c.get('standard') or '')
            ccs |= 'COMBO' in st
            cha |= 'CHADEMO' in st
            mcs |= 'MCS' in st
            k = (l.get('id'), e.get('uid'), c.get('id'))
            if k in preis:
                prices.append(preis[k])
        if best:
            n += 1
            kw = max(kw, best)
            term |= bool(PAY_CAPS & set(e.get('capabilities') or []))
    if not n:
        continue
    op = next((clean((l.get(k) or {}).get('name')) for k in ('operator', 'suboperator', 'owner') if clean((l.get(k) or {}).get('name'))),
              'unbekannter Betreiber')
    op = re.sub(r'\s+Α\.Ε\.$', '', op)
    name = clean(l.get('name'))
    if op == 'unbekannter Betreiber' and re.match(r'lidl\b', name, re.I):
        op = 'Lidl'
    if name.lower() == op.lower():
        name = ''
    pc, city = re.sub(r'\D', '', clean(l.get('postal_code'))), clean(l.get('city'))
    addr = ', '.join(x for x in (clean(l.get('address')), ((pc if len(pc) == 5 else '') + ' ' + city).strip()) if x)
    ot = l.get('opening_times') or {}
    if not ot or ja(ot.get('twentyfourseven')):
        h24, hours = True, ''
    else:
        iv = []
        for rh in ot.get('regular_hours') or []:
            try:
                hb, mb = map(int, rh['period_begin'].split(':')[:2])
                he, me = map(int, rh['period_end'].split(':')[:2])
                iv.append((int(rh['weekday']), hb * 60 + mb, he * 60 + me))
            except (KeyError, ValueError, AttributeError):
                pass
        h24, hours = merge_hours(iv)
    cand.append({
        'lat': lat, 'lon': lon, 'op': op, 'name': name, 'addr': addr, 'kw': kw, 'n': n,
        'ccs': ccs, 'cha': cha, 'mcs': mcs, 'term': term, 'h24': h24, 'hours': hours,
        'truck': mcs or bool(TRUCK_RE.search(op + ' ' + name)),
        'rest': l.get('parking_type') == 'ALONG_MOTORWAY' or bool(REST_RE.search(name)),
        'price': min(prices) if prices else None, 'since': '',
    })

STAND = datetime.date.today().isoformat()
print('M.Y.F.A.H.: Standorte', len(locs), '· DC ab', MIN_KW, 'kW:', len(cand), '· Stecker mit Ad-hoc-Preis', len(preis), '·', dict(stat), '· Stand', STAND)
sites = cluster(cand)
motorway(sites, 'GRC')
write('GR', sites, STAND, 'myfah', 'CC BY 4.0, Register M.Y.F.A.H., griechisches Verkehrsministerium (data.gov.gr)')
